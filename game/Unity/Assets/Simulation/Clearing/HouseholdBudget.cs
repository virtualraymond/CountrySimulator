using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Weekly household planning. The opening scenario already contains the
    // start pass, which uses different income estimates and spending limits.
    public sealed class HouseholdBudget
    {
        static readonly ConditionalWeakTable<GameTables,HouseholdBudget> Cache =
            new ConditionalWeakTable<GameTables,HouseholdBudget>();
        readonly HouseholdPrices needs;
        readonly HouseholdGroups groups;
        readonly Recipes recipes;
        readonly GameTables tables;
        readonly int hired, goods;
        readonly double[] food;
        static readonly double[][] Tax = {
            new double[]{-1,-.5,0,1.5,3}, new double[]{-2,-1,0,2.5,5}, new double[]{-3,-1.5,0,3.5,7}
        };

        HouseholdBudget(GameTables t)
        {
            tables=t;
            recipes=Recipes.Shared(t);
            needs=new HouseholdPrices(t,recipes);
            groups=new HouseholdGroups(t,needs);
            goods=t["goods"].Count;
            hired=Array.IndexOf(groups.Ids,"hands");
            food=new double[goods];
            if (needs.Packages!=null && needs.Staple>=0)
            {
                var row=t["goods"][needs.List[needs.Staple].Items[0].Index];
                for(int i=0;i<goods;i++)
                    food[i]=((double?)t["goods"][i]["basePrice"]??0)/(double)row["basePrice"];
            }
        }

        public static HouseholdPrices PricesFor(GameTables tables) =>
            Cache.GetValue(tables,t=>new HouseholdBudget(t)).needs;

        public static JObject Run(JObject packet,GameTables tables) =>
            Project(packet,tables);

        static JObject Project(JObject packet,GameTables tables)
        {
            var reasons=new JArray();
            var data=new Inputs {
                Tech=(packet["tech"]?.Type is null or JTokenType.Null ? null : (byte[])packet["tech"])??Array.Empty<byte>(), Types=packet["types"].Cast<JObject>(),
                Principles=packet["principles"] as JArray, Pins=packet["pins"] as JObject,
                Package=packet["v3Pkg"].ToObject<double[]>(), Legacy=packet["v3Needs"]?.ToObject<double[][][]>(),
                Rate=(double?)packet["disRate"]??.05, Weeks=(double?)packet["disWeeks"]??8
            };
            foreach (var field in packet.Properties())
            {
                if (field.Name=="tech" || field.Value.Type!=JTokenType.String && field.Value.Type!=JTokenType.Bytes) continue;
                var bytes=(byte[])field.Value;
                var values=new double[bytes.Length/8];
                Buffer.BlockCopy(bytes,0,values,0,bytes.Length);
                data.Columns[field.Name]=values;
            }
            var result=Run(data,tables,reasons,null,out var can);
            var output=new JObject { ["can"]=Convert.ToBase64String(can) };
            foreach (var column in result) output[column.Key]=column.Value==null ? null : Encode(column.Value);
            output["reasons"]=reasons;
            return output;
        }

        static string Encode(double[] data)
        {
            var bytes=new byte[data.Length*8];
            Buffer.BlockCopy(data,0,bytes,0,bytes.Length);
            return Convert.ToBase64String(bytes);
        }

        // Six dense temporary grids dominate the budget pass. A workspace
        // belongs to a single retired week, never the current publication.
        // One bit per profession. Workers own complete state ranges and the
        // posting pass reads only after every range has finished.
        internal sealed class OrderMasks
        {
            internal uint[] Goods,Services;
            internal void Begin(int goods,int services)
            {
                if(Goods?.Length!=goods)Goods=new uint[goods];
                else Array.Clear(Goods,0,goods);
                if(Services?.Length!=services)Services=new uint[services];
                else Array.Clear(Services,0,services);
            }
        }

        internal sealed class Workspace
        {
            internal OrderMasks Masks;
            internal HouseholdGroups OwnerGroups;
            internal byte[] Owners;
            internal double[] Dues,Tax,Fear,Sold,Subsist,Cottage,Grain,Literacy,Adults,StartAdult,StartTotal;
            internal double[] Pay,Curves,Slots,Goods,Services,Filled;
            // SetBudgets copies these outputs into owned columns before return.
            internal double[] Budget,Spend,Basic,Cpi,PlotWage,PayC,PayS,PayB,Rho,ExpectedLevel;
            internal static double[] Reset(ref double[] array,int size)
            {
                if(array==null || array.Length!=size)array=new double[size];
                else Array.Clear(array,0,size);
                return array;
            }
        }

        internal sealed class Inputs
        {
            internal readonly Dictionary<string,double[]> Columns=new Dictionary<string,double[]>(36);
            internal Workspace Buffers;
            internal double[] PayDestination;
            internal byte[] Tech;
            internal IEnumerable<JObject> Types;
            internal JArray Principles;
            internal JObject Pins;
            internal double[] Package;
            internal double[][][] Legacy;
            internal double Rate,Weeks;
        }

        internal static Dictionary<string,double[]> Run(Inputs data,GameTables tables,JArray reasons,
            Action<string,bool,double,double,double> emit,out byte[] can) =>
            Cache.GetValue(tables,t=>new HouseholdBudget(t)).Compute(data,reasons,emit,out can);

        Dictionary<string,double[]> Compute(Inputs data,JArray reasons,Action<string,bool,double,double,double> emit,out byte[] can)
        {
            double[] Read(string field) => data.Columns.TryGetValue(field,out var values) ? values : null;
            var h=Read("heads");
            int count=h.Length, np=needs.NP, ns=count/np, nk=needs.NK;
            int co=needs.Co, sv=needs.Sv, g0=needs.StapleGood;
            can=needs.Makeable(data.Tech,data.Principles,data.Types.Select(recipes.ForBuilding));
            var pkg=data.Package;
            var legacy=data.Legacy;
            var pins=data.Pins;
            double disRate=data.Rate, disWeeks=data.Weeks;
            var price=Read("goods"); var local=Read("services"); var mix=Read("mix");
            var gb=Read("goodsBase"); var sb=Read("servicesBase");
            var wages=Read("wages"); var cash=Read("cash"); var income=Read("incomeAcc");
            var employed=Read("employed"); var servants=Read("svcHired"); var onPlot=Read("onPlot");
            var paid=Read("svcPaid"); var coOwn=Read("coOwn"); var fear=Read("fear");
            var tier=Read("tier"); var average=Read("pAvg"); var levels=Read("wl");
            var expected=Read("incE"); var notes=Read("lvlNote"); var dues=Read("dues");
            var pressure=Read("pressure"); var literacy=Read("literacy"); var sold=Read("sold");
            var yield=Read("yield"); var cottage=Read("cottage"); var subsist=Read("subsist");
            var adults=Read("adults"); var startAdult=Read("startAdult"); var startTotal=Read("startTotal");
            var city=Read("city");
            var work=data.Buffers??new Workspace();
            var budget=Workspace.Reset(ref work.Budget,count);
            var spend=Workspace.Reset(ref work.Spend,count);
            var basic=Workspace.Reset(ref work.Basic,ns);
            var cpi=Workspace.Reset(ref work.Cpi,ns);
            var plotPrice=new double[ns];
            var plotWage=Workspace.Reset(ref work.PlotWage,ns);
            var payC=Workspace.Reset(ref work.PayC,count*4);
            var payS=Workspace.Reset(ref work.PayS,count);
            var payB=Workspace.Reset(ref work.PayB,count);
            var payPackages=needs.Packages==null?null:data.PayDestination??Workspace.Reset(ref work.Pay,count*100);
            // Every active group overwrites levels 1..99. Level zero stays zero.
            if(needs.Packages!=null && work.Curves?.Length!=count*100)work.Curves=new double[count*100];
            var curves=needs.Packages==null?null:work.Curves;
            var rho=Workspace.Reset(ref work.Rho,count); var wlE=Workspace.Reset(ref work.ExpectedLevel,count); var costs=new double[count*4];
            var slots=Workspace.Reset(ref work.Slots,count*needs.NSlots);
            var masks=work.Masks;
            masks?.Begin(ns*goods,ns*nk);
            var qG=Workspace.Reset(ref work.Goods,count*goods);
            var qK=Workspace.Reset(ref work.Services,count*nk);
            var staple=new double[count]; var home=new double[count]; var eat=new double[count];
            var stapleNeed=new double[count]; var ds=new double[count];
            double Workers(int i) => groups.Workers(i%np,h[i],adults?[i],startAdult?[i]??0,startTotal?[i]??0);
            // State budgets only write their own slices. Each worker reuses the
            // current household's vectors and stages notices for ordered delivery.
            var makeable=can;
            int blocks=ns<256 || data.Buffers==null?1:Math.Min(6,Math.Max(1,Environment.ProcessorCount/2));
            var notices=new List<(int Group,bool Tier,bool Rise,double Value,double A,double B)>[blocks];
            void Calculate(int block)
            {
                int first=ns*block/blocks,end=ns*(block+1)/blocks;
                var events=notices[block]=new List<(int,bool,bool,double,double,double)>();
                // The package path consumes only Dc and Market from GroupQ.
                // Staple demand comes directly from the wealth-one package.
                var quantities=needs.Packages==null ? new double[needs.NN*4] : Array.Empty<double>();
                var service=new double[4];
                var values=new double[4];
                var unit=needs.Packages==null?null:new double[100];
                var plannedGoods=new double[needs.NN];
                HouseholdPrices.Prices pr=null;
                for(int s=first;s<end;s++)
                {
                    int o=s*np;
                    pr=needs.StatePrices(s,makeable,mix,price,local,gb,sb,wages,pr);
                    var planner=new HouseholdPlan(pr.Pn,pr.Psv,needs.Hps,pkg,needs.Packages,needs.Fine,legacy,unit);
                    double current=0, baseline=0;
                    for(int j=0;j<needs.NN;j++)
                    {
                        double units=needs.Packages!=null?1:needs.List[j].Lodging?needs.RuLodging:needs.RuGood;
                        current+=needs.Bq[4*j+1]*units*pr.Pn[j];
                        baseline+=needs.Bq[4*j+1]*units*pr.Pb[j];
                    }
                    cpi[s]=baseline>0?current/baseline:1;
                    double domestic=sv>=0?Workers(o+sv):0, eSv=domestic>0?Math.Min(1,employed[o+sv]/domestic):0;
                    double coWorkers=co>=0?Workers(o+co):0;
                    plotPrice[s]=g0>=0?price[s*goods+g0]:0;
                    if(average!=null) average[s]+=(plotPrice[s]-average[s])/13;
                    double basketSum=0, workerSum=0;
                    for(int p=0;p<np;p++)
                    {
                        int i=o+p;
                        double heads=h[i], earned=income[i];
                        if(p==co) wages[i]=coWorkers>0?earned/coWorkers:0;
                        if(!(heads>0))
                        {
                            if(curves!=null)Array.Clear(curves,100*i,100);
                            continue;
                        }
                        if(p==co)
                        {
                            double wage=hired>=0?wages[o+hired]:0;
                            double ratio=coWorkers>0 && wage>0?(earned/coWorkers)/wage:0;
                            int next=ratio<.9?0:ratio<1.3?1:2;
                            if(next!=tier[s]) events.Add((i,true,false,ratio,tier[s],next));
                            tier[s]=next;
                        }
                        double workers=Workers(i);
                        var q=groups.GroupQ(p,(int)tier[s],heads,workers,eSv,city?[i],quantities,service);
                        var c=planner.Costs(q,heads,values,curves,100*i);
                        Array.Copy(c.Values,0,costs,4*i,4);
                        if(needs.Packages==null)stapleNeed[i]=needs.Staple>=0?heads*q.Q[needs.Staple*4]:0;
                        double rate=p==co?(tier[s]==0?0:tier[s]==1?.03:.08):groups.Rate[p];
                        double line=(groups.Bline[p]==1?c[0]:groups.Bline[p]==2?c[1]:0)*q.Market;
                        double saving=rate*fear[s]*Math.Max(0,earned-line);
                        if(workers>0)
                        {
                            for(int a=0;a<4;a++) payC[4*i+a]=c[a]/workers;
                            if(c.Curve!=null) for(int l=1;l<=99;l++) payPackages[i*100+l]=c.Curve[c.Offset+l]/workers;
                            if(groups.WP[p]) {basketSum+=c[1];workerSum+=workers;}
                        }
                        payS[i]=rate*fear[s]; payB[i]=workers>0?line/workers:0;
                        double available=Math.Max(0,cash[i])+paid[i], f=groups.Owner[p]?1:.5;
                        double draw=disRate*Math.Max(0,cash[i]-disWeeks*Math.Max(0,earned));
                        double net=(earned-saving+draw)/q.Market;
                        expected[i]+=.25*(net-expected[i]);
                        var pin=pins!=null && pins.Count>0?pins[i.ToString()]:null;
                        int level=planner.LevelStep((int)levels[i],expected[i],c,(double?)pin?["target"],(bool?)pin?["deep"]??false);
                        levels[i]=level;
                        double basket=c.Curve!=null && (uint)level<=99 ? c.Curve[c.Offset+level] : planner.BasketAt(c,level);
                        double want=basket+(needs.Packages==null && level>=99?f*Math.Max(0,expected[i]-basket):0);
                        if(needs.Packages!=null)
                        {
                            want=basket*q.Market;
                            if(q.Market<1)
                            {
                                home[i]=basket*(1-q.Market);
                                int pos=level*needs.NN;
                                eat[i]=heads*q.Dc*(1-q.Market)*(needs.Packages[pos+needs.Staple]+
                                    needs.Packages[pos+needs.LuxuryFood]*food[needs.List[needs.LuxuryFood].Items[0].Index]);
                            }
                            stapleNeed[i]=heads*needs.Packages[needs.NN+needs.Staple]*q.Dc;
                        }
                        spend[i]=Math.Max(0,Math.Min(available,want));
                        var planned=planner.Plan(q,c,heads,spend[i],f,level,plannedGoods);
                        ds[i]=planned.Ds;
                        double sub=p==co?(coWorkers>0?Math.Max(0,coWorkers-coOwn[s])/coWorkers:0)
                            :groups.WP[p] && workers>0 && onPlot!=null?Math.Min(1,onPlot[i]/workers):0;
                        int tax=(int)pressure[s];
                        double adjustment=tax>=0 && tax<5?Tax[groups.Strata[p]=="upper"?2:groups.Strata[p]=="middle"?1:0][tax]:0;
                        double target=groups.ExpectedWl(p,literacy[i],sub)+adjustment;
                        rho[i]=target>0?levels[i]/(.67*target):1;
                        wlE[i]=sub==0 ? target : groups.ExpectedWl(p,literacy[i])+adjustment;
                        for(int j=0;j<needs.NN;j++)
                        {
                            var need=needs.List[j];
                            double qty=heads*planned.Qh[j];
                            if(needs.Packages==null && j==needs.Staple) qty+=servants[i]*needs.Hps*(12.0/52)*1.1*needs.RuGood;
                            if(need.Lodging) qty+=servants[i]*needs.Hps*(12.0/52)*.5*needs.RuLodging;
                            if(!(qty>0)) continue;
                            foreach(var item in need.Items)
                            {
                                double share=pr.Share[item.Slot];
                                if(!(share>0)) continue;
                                double part=qty*share;
                                if(item.IsService)
                                {
                                    qK[i*nk+item.Index]+=part;
                                    if(masks!=null)masks.Services[s*nk+item.Index]|=1u<<p;
                                }
                                else
                                {
                                    slots[i*needs.NSlots+item.Slot]=part;
                                    qG[i*goods+item.Index]+=part;
                                    if(masks!=null)masks.Goods[s*goods+item.Index]|=1u<<p;
                                    if(j==needs.Staple || j==needs.LuxuryFood) staple[i]+=needs.Packages!=null?part*food[item.Index]:part;
                                }
                            }
                        }
                        budget[i]=Math.Min(Math.Max(0,cash[i]),Math.Max(0,planned.Spend-paid[i]));
                        double lam=needs.Packages!=null && spend[i]>0 ? planned.Lam : planner.LamOfWl(level), floor=Math.Floor(lam);
                        if(floor!=notes[i])
                        {
                            events.Add((i,false,floor>notes[i],lam,expected[i],basket));
                            notes[i]=floor;
                        }
                    }
                    basic[s]=workerSum>0?basketSum/workerSum:0;
                    if(co>=0) plotWage[s]=(sold[s]>=0?sold[s]:(1-dues[s])*yield[s]*(average?[s]??plotPrice[s])+cottage[s])+subsist[s];
                }
            }
            if(blocks==1)Calculate(0);
            else System.Threading.Tasks.Parallel.For(0,blocks,Calculate);
            foreach(var events in notices)
                foreach(var note in events)
                {
                    int s=note.Group/np,p=note.Group%np;
                    string id=(string)tables["states"][s]["id"]+":"+(note.Tier?"cottagers":groups.Ids[p]);
                    if(note.Tier) reasons.Add(new JObject { ["kind"]="cottagers", ["actor"]=new JObject { ["type"]="group",
                        ["id"]=id }, ["act"]="tier", ["amount"]=note.Value,
                        ["because"]=new JArray { new JObject { ["factor"]="tier_from", ["value"]=note.A },
                        new JObject { ["factor"]="tier_to", ["value"]=note.B } } });
                    else if(emit!=null)emit(id,note.Rise,note.Value,note.A,note.B);
                    else reasons.Add(new JObject { ["kind"]="needs", ["actor"]=new JObject { ["type"]="group", ["id"]=id },
                        ["act"]=note.Rise?"up":"down", ["amount"]=note.Value,
                        ["because"]=new JArray { new JObject { ["factor"]="income", ["value"]=note.A },
                        new JObject { ["factor"]="basket_cost", ["value"]=note.B } } });
                }
            return new Dictionary<string,double[]>(32) {
                ["budget"]=budget, ["spendPlan"]=spend, ["basicCost"]=basic,
                ["cpi"]=cpi, ["incomeLast"]=income, ["wages"]=wages,
                ["plotWage"]=plotWage, ["tier"]=tier, ["pAvg"]=average,
                ["wl"]=levels, ["incE"]=expected, ["lvlNote"]=notes,
                ["payC"]=payC, ["payS"]=payS, ["payB"]=payB,
                ["payPackages"]=payPackages, ["rho"]=rho, ["wlE"]=wlE,
                ["qSlot"]=slots, ["qG"]=qG, ["qK"]=qK, ["C"]=costs,
                ["stapleQ"]=staple, ["homeValue"]=home, ["eatG"]=eat,
                ["stapleNeed"]=stapleNeed, ["ds"]=ds, ["plotPrice"]=plotPrice,
                ["dues"]=dues, ["curves"]=curves
            };
        }
    }
}
