using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeHouseholds
    {
        static int Pressure(NativeWorld w,int n,int ng)
        {
            if (!(w.State["fiscal"] is JObject f) || f["on"] == null || n < 0) return 2;
            var on=w.Column<byte>(f["on"]);
            return GovernmentRefresh.FiscalTier(n,ng,on,Values(w,f["rate"]),
                on[5*n+4]==0?null:Values(w,f["band"]),on[5*n+2]==0?null:Values(w,f["duty"]));
        }

        static IEnumerable<JObject> ActiveTypes(NativeWorld w)
        {
            var seen=new HashSet<(string,string)>();
            foreach(JObject b in w.State["buildings"])
                if(Scalar.OptionalReal(b["capacity"])>0 && seen.Add((Scalar.Text(b["type"]),Scalar.Text(b["method"]))))
                    yield return b;
        }

        static readonly Lazy<double[]> PackageValues=new Lazy<double[]>(()=>Package.ToObject<double[]>());

        static JArray Principles(NativeWorld w)
        {
            var d = w.State["diplo"] as JObject;
            var union = Values(w,d?["union"]);
            var result = new JArray();
            for (int n=0;n<Scalar.Integer(w.State["dims"]["nNations"]);n++)
            {
                int leader = (int)(union?[n] ?? -1);
                var bloc = leader < 0 ? null : d["blocs"].FirstOrDefault(b => Scalar.Integer(b["leader"]) == leader);
                result.Add(bloc?["principles"] ?? JValue.CreateNull());
            }
            return result;
        }

        static byte[] Tech(NativeWorld w) => Values(w,w.State["nations"]["tech"])?.Select(x => (byte)x).ToArray() ?? Array.Empty<byte>();

        public static byte[] Makeable(NativeWorld w,GameTables t,HouseholdPrices needs) =>
            needs.Makeable(Tech(w),Principles(w),ActiveTypes(w).Select(Recipes.Shared(t).ForBuilding));

        // Owner decisions can switch a method between two country reviews.
        // Keep the technology floor fixed and count the live producers separately.
        internal sealed class PlanningSupply
        {
            public readonly HouseholdPrices Prices;
            readonly byte[] unlocked;
            readonly int[] producers;
            byte[] snapshot;

            public PlanningSupply(NativeWorld w,GameTables t,Recipes recipes)
            {
                // Only the immutable table definitions are shared. Unlocks and
                // producer counts still reflect this review's current buildings.
                Prices=w.LiveAccounts && ReferenceEquals(recipes,Recipes.Shared(t))
                    ? HouseholdBudget.PricesFor(t) : new HouseholdPrices(t,recipes);
                unlocked=Prices.Makeable(Tech(w),Principles(w),null);
                producers=new int[unlocked.Length];
                foreach(JObject b in w.State["buildings"])
                    if(Scalar.OptionalReal(b["capacity"])>0) Change(recipes.ForBuilding(b),1);
            }

            public void Change(Recipe recipe,int delta)
            {
                foreach(var output in recipe.Outputs)
                {
                    if(output.IsService) continue;
                    int g=output.Index;
                    bool present=producers[g]>0;
                    producers[g]+=delta;
                    if(unlocked[g]==0 && present!=(producers[g]>0)) snapshot=null;
                }
            }

            public byte[] Available()
            {
                if(snapshot!=null) return snapshot;
                snapshot=(byte[])unlocked.Clone();
                for(int g=0;g<producers.Length;g++) if(producers[g]>0) snapshot[g]=1;
                return snapshot;
            }
        }

        public static void SetBudgets(NativeWorld w,JArray reasons,JObject scratch)
        {
            var t = NativeData.Tables(w.Data);
            var needs = HouseholdBudget.PricesFor(t);
            var groups = GroupsFor(t);
            var state = w.State;
            var h = state["households"];
            var l = state["labour"];
            var pop = state["pop"] as JObject;
            if (Scalar.OptionalFlag(pop?["on"]) != true) pop = null;
            int ns = t["states"].Count, ng = t["goods"].Count, np = needs.NP, count = ns*np;
            var heads = Values(w,h["heads"]);
            var ages = Values(w,h["startAges"]);
            var n = Values(w,pop?["n"]);
            var city = Values(w,pop?["city"]);
            var lit = Values(w,pop?["lit"]);
            var initial = Values(w,h["lit0"]);
            var owners = w.Column<int>(state["states"]["nation"]);
            var phases = Values(w,(state["banks"] as JObject)?["phase"]);
            var revenue = Values(w,l["plotRev"]);
            var fertility = Values(w,state["states"]["fertility"]);
            var yields = Values(w,l["plotYield"]);
            var output = Values(w,state["mods"]["output"]);
            var plots = Enumerable.Repeat(-1,ns).ToArray();
            var buildings = (JArray)state["buildings"];
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.BudgetGroups, count);
            for (int i=0;i<buildings.Count;i++)
            {
                var b = buildings[i];
                if (Scalar.OptionalFlag(b["plot"]) == true && plots[Scalar.Integer(b["state"])] < 0) plots[Scalar.Integer(b["state"])] = i;
            }
            var pressure=new int?[t["nations"].Count];
            var plotInputs=needs.Co<0?null:new PlotInputs(w);
            var buffers=w.BudgetBuffers??new HouseholdBudget.Workspace();
            if(w.LiveAccounts)w.BudgetBuffers=buffers;
            var dues = HouseholdBudget.Workspace.Reset(ref buffers.Dues,ns); var tax = HouseholdBudget.Workspace.Reset(ref buffers.Tax,ns); var fear = HouseholdBudget.Workspace.Reset(ref buffers.Fear,ns);
            var sold = HouseholdBudget.Workspace.Reset(ref buffers.Sold,ns); var subsist = HouseholdBudget.Workspace.Reset(ref buffers.Subsist,ns); var cottage = HouseholdBudget.Workspace.Reset(ref buffers.Cottage,ns);
            var grain = HouseholdBudget.Workspace.Reset(ref buffers.Grain,ns); var literacy = HouseholdBudget.Workspace.Reset(ref buffers.Literacy,count); var pins = new JObject();
            for (int s=0;s<ns;s++)
            {
                int nation = owners[s];
                var row = t["states"][s];
                tax[s]=nation<0?2:(pressure[nation]??=Pressure(w,nation,ng));
                fear[s] = state["fin"] is JObject && (phases?[nation] == 3 || phases?[nation] == 4) ? 1.5 : 1;
                sold[s] = plots[s] >= 0 && Scalar.Real(buildings[plots[s]]["capacity"]) > 0 && revenue?[s] >= 0 ? revenue[s] : -1;
                if (needs.Co >= 0)
                {
                    dues[s] = Dues(w,s);
                    subsist[s] = SubsistOf(w,s);
                    cottage[s] = plotInputs.Cottage(s,plots[s]).cash;
                    if (needs.StapleGood >= 0) grain[s] = yields[s] * (fertility?[s] ?? Scalar.OptionalReal(row["farmYield"]) ??
                        Scalar.OptionalReal(row["fertility"]) ?? 1) * output[s*ng+needs.StapleGood];
                }
                for (int p=0;p<np;p++)
                {
                    int g = s*np+p;
                    literacy[g] = lit?.Length == count ? lit[g] : initial?[s] ?? .30;
                    if (!(l["pins"] is JArray active) || active.Count == 0) continue;
                    foreach (var pin in active)
                    {
                        if (Scalar.Text(pin["group"]) != Scalar.Text(row["id"])+":"+groups.Ids[p]) continue;
                        int elapsed = Scalar.Integer(state["week"]) - (Scalar.OptionalInteger(pin["from"]) ?? 0);
                        if (elapsed >= 0 && !(elapsed >= Scalar.OptionalInteger(pin["weeks"]))) { pins[g.ToString()] = pin; break; }
                    }
                }
            }
            var dv = (state["warm"] as JObject)?["dissave"];
            var lab = scratch["lab"] as JObject;
            var inputs=new HouseholdBudget.Inputs {
                Buffers=buffers,
                // Existing private columns preserve nonworkers and level zero. A
                // missing column is still installed in its original marker order.
                PayDestination=needs.Packages!=null && h["payC"]!=null && h["payPackages"] is JObject payMarker
                    && w.LiveAccounts ? w.Column<double>(payMarker) : null,
                Tech=Tech(w), Types=ActiveTypes(w), Pins=pins, Principles=Principles(w),
                Package=PackageValues.Value, Rate=dv?.Type==JTokenType.Boolean && !Scalar.Flag(dv) ? 0 : Scalar.OptionalReal((dv as JObject)?["rate"])??.05,
                Weeks=Scalar.OptionalReal((dv as JObject)?["weeks"])??8,
                Legacy=needs.Packages==null ? needs.List.Select(x=>(Legacy[x.Id]??new JArray()).ToObject<double[][]>()).ToArray() : null
            };
            var columns=inputs.Columns;
            columns["svcPaid"]=Values(w,lab?["svcPaid"])??new double[count];
            columns["coOwn"]=Values(w,lab?["coOwn"])??new double[ns];
            // Detach only mutated inputs and the accumulator reset before incomeLast is posted.
            columns["wages"]=(double[])Values(w,l["wage"]).Clone();
            columns["pAvg"]=(double[])Values(w,l["pAvg"])?.Clone();
            columns["dues"]=dues; columns["pressure"]=tax; columns["fear"]=fear; columns["literacy"]=literacy;
            columns["sold"]=sold; columns["subsist"]=subsist; columns["cottage"]=cottage; columns["yield"]=grain;
            if (city?.Length == count) columns["city"] = city;
            if(n?.Length==3*count)
            {
                var adults=columns["adults"]=HouseholdBudget.Workspace.Reset(ref buffers.Adults,count);
                for(int i=0;i<count;i++) adults[i]=n[3*i+1];
            }
            else if(ages!=null)
            {
                var adult=columns["startAdult"]=HouseholdBudget.Workspace.Reset(ref buffers.StartAdult,count);
                var total=columns["startTotal"]=HouseholdBudget.Workspace.Reset(ref buffers.StartTotal,count);
                for(int i=0;i<count;i++)
                {
                    adult[i]=ages[3*i+1];
                    total[i]=ages[3*i]+adult[i]+ages[3*i+2];
                }
            }
            foreach (var market in new[]{"markets","services"})
            {
                var m = state[market];
                string key = market == "markets" ? "goods" : market;
                columns[key] = Values(w,m["pe"] ?? m["price"]);
                columns[key+"Base"] = Values(w,m["base"]);
            }
            foreach (var key in new[]{"heads","cash","incomeAcc","incomeLast","employed","svcHired","onPlot","tier","wl","incE","lvlNote","mix"})
            {
                var values=Values(w,h[key]);
                columns[key]=key is "incomeAcc" or "tier" or "wl" or "incE" or "lvlNote" ? (double[])values?.Clone() : values;
            }
            if(needs.Packages!=null && h["payC"]!=null && w.LiveAccounts && h["payPackages"]==null)
                inputs.PayDestination=new double[count*100];
            if(w.LiveAccounts && np<=32)buffers.Masks??=new HouseholdBudget.OrderMasks();
            else buffers.Masks=null;
            var result = HouseholdBudget.Run(inputs,t,reasons,(id,up,level,income,basket) =>
                new ReportEvent { Kind="needs", Actor=id, Act=up?"up":"down", Amount=level,
                    A=income, B=basket }.Emit(reasons),out var can);
            if(!ReferenceEquals(buffers.OwnerGroups,groups))
            {
                buffers.Owners=groups.Owner.Select(x=>(byte)(x?1:0)).ToArray();
                buffers.OwnerGroups=groups;
            }
            var hh = new JObject {
                ["can"]=w.AddColumn(can),
                ["owners"]=w.AddColumn(buffers.Owners),
                ["spent"]=w.AddColumn(new double[count]), ["got"]=w.AddColumn(HouseholdBudget.Workspace.Reset(ref buffers.Filled,count*ng)),
                ["stapleGot"]=w.AddColumn(new double[count]), ["services"]=false
            };
            if(buffers.Masks!=null)hh.AddAnnotation(buffers.Masks);
            scratch["hh"] = hh;
            foreach (var key in new[]{"qSlot","qG","qK","C","stapleQ","homeValue","eatG","stapleNeed","ds","plotPrice","dues"})
                hh[key] = w.AddColumn(result[key]);
            void Reset(string key,int size)
            {
                if (h[key] == null) h[key] = w.AddColumn(new double[size]);
                else Array.Clear(w.Column(h[key]),0,size);
            }
            Reset("needSpend",ns*needs.NN); Reset("buyG",count*ng); Reset("buyK",count*needs.NK); Reset("incomeAcc",count);
            foreach (var key in new[]{"budget","spendPlan","basicCost","cpi","incomeLast","tier","wl","incE","lvlNote","payC"})
                Copy(w,h[key],result[key]);
            Copy(w,l["wage"],result["wages"]);
            Copy(w,l["pAvg"],result["pAvg"]);
            if (needs.Co >= 0) Copy(w,l["plotWage"],result["plotWage"]);
            foreach (var key in new[]{"payS","payB","rho","wlE"})
            {
                if (h[key] == null || (h["payC"] == null && (key == "payS" || key == "payB"))) continue;
                var dest = w.Column<double>(h[key]);
                var values = result[key];
                for (int g=0;g<count;g++) if (heads[g]>0) dest[g] = values[g];
            }
            if (needs.Packages != null)
            {
                hh["curves"] = w.AddColumn(result["curves"]);
                hh["mask"] = w.AddColumn(heads.Select(x => (byte)(x>0 ? 1 : 0)).ToArray());
                h["payPackages"] ??= w.AddColumn(inputs.PayDestination??new double[count*100]);
                var pay = result["payPackages"];
                var dest = w.Column<double>(h["payPackages"]);
                if (!ReferenceEquals(pay,dest) && h["payC"] != null) for (int i=0;i<count;i++)
                {
                    if(!(heads[i]>0))continue;
                    double workers=groups.Workers(i%np,heads[i],n?.Length==heads.Length*3?n[3*i+1]:(double?)null,
                        ages?[3*i+1]??0,ages==null?0:ages[3*i]+ages[3*i+1]+ages[3*i+2]);
                    if(workers>0)Array.Copy(pay,100*i+1,dest,100*i+1,99);
                }
            }
        }
    }
}
