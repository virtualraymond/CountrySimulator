using System;
using System.Linq;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeHouseholds
    {
        static readonly ConditionalWeakTable<GameTables,HouseholdGroups> Groups = new ConditionalWeakTable<GameTables,HouseholdGroups>();
        static HouseholdGroups GroupsFor(GameTables tables) => Groups.GetValue(tables,t => new HouseholdGroups(t,HouseholdBudget.PricesFor(t)));
        // Owned by one posting pass or budget calculation. Column references
        // stay live during clearing. Never carry them across a restored world.
        internal sealed class PlotInputs
        {
            readonly NativeWorld w;
            readonly GameTables t;
            readonly HouseholdPrices needs;
            readonly HouseholdGroups groups;
            readonly int ng;
            readonly double[] heads, ages, population;
            double[] crew, own, on, plotYield, plotP0, fertility, output;

            internal PlotInputs(NativeWorld world)
            {
                w=world;
                t=NativeData.Tables(w.Data);
                needs=HouseholdBudget.PricesFor(t);
                groups=GroupsFor(t);
                ng=t["goods"].Count;
                if(needs.Co<0)return;
                var h=w.State["households"];
                heads=Values(w,h["heads"]);
                ages=Values(w,h["startAges"]);
                var pop=w.State["pop"] as JObject;
                if(Scalar.OptionalFlag(pop?["on"])==true)population=Values(w,pop["n"]);
            }

            double Workers(int s)
            {
                if(needs.Co<0)return 0;
                int i=s*needs.NP+needs.Co;
                return groups.Workers(needs.Co,heads[i],population?.Length==heads.Length*3 ? population[3*i+1] : (double?)null,
                    ages?[3*i+1]??0,ages==null?0:ages[3*i]+ages[3*i+1]+ages[3*i+2]);
            }

            double Own(int s)=>(own??=Values(w,w.State["labour"]["coOwnS"]))?[s]??0;
            double Crew(int s)=>(crew??=Values(w,w.State["labour"]["crewPeas"]))?[s]??0;
            double[] OnPlot=>on??=Values(w,w.State["households"]["onPlot"]);
            internal double Free(int s)=>Math.Max(0,Workers(s)-Own(s)-Crew(s));

            internal double[] Shares(int s,double? coOwn,out double total)
            {
                double workers=Workers(s), occupied=coOwn??Own(s), assigned=Crew(s);
                total=Count(s,workers,occupied,assigned);
                return groups.PlotShares(workers,occupied,assigned,OnPlot,s*needs.NP);
            }

            double Count(int s,double workers,double occupied,double assigned)
            {
                double total=Math.Max(0,workers-occupied-assigned);
                var plots=OnPlot;
                if(plots!=null)for(int p=0;p<needs.NP;p++)total+=plots[s*needs.NP+p];
                return total;
            }

            internal double Count(int s,double coOwn)=>Count(s,Workers(s),coOwn,Crew(s));

            internal double Made(int s,JObject bd)
            {
                if(needs.StapleGood<0)return 0;
                var l=w.State["labour"];
                plotYield??=Values(w,l["plotYield"]);
                plotP0??=Values(w,l["plotP0"]);
                fertility??=Values(w,w.State["states"]["fertility"]);
                output??=Values(w,w.State["mods"]["output"]);
                return groups.PlotMade(s,Scalar.Real(bd["capacity"]),BuildingMetrics.Read(bd,BuildingMetrics.Field.Run)??0,
                    plotYield[s],plotP0[s],Workers(s),fertility?[s],output[s*ng+needs.StapleGood]);
            }

            bool ready,enabled;
            int g,wool;
            double[] pe,basis;
            double cloth,staff,per,cover,fabricBase,woolBase;
            void PrepareCottage()
            {
                ready=true;
                var goods = t["goods"];
                g = goods.IndexOf("fabric"); wool = goods.IndexOf("wool");
                if (needs.Test || needs.Co < 0 || g < 0) return;
                var m = w.State["markets"];
                pe = Values(w,m["pe"]);
                basis = Values(w,m["base"]);
                var delta = t.Find("methodsteps","plots.secondary.cottage_spinning")?["delta"];
                double Qty(string key,string id,string name="good") =>
                    Scalar.OptionalReal(delta?[key]?.FirstOrDefault(x => Scalar.Text(x[name]) == id)?["qty"]) ?? 0;
                cloth = Qty("outputs","fabric"); staff = Qty("staff","cottagers","profession"); double input = Qty("inputs","wool");
                per = wool >= 0 && cloth > 0 && input > 0 ? input/cloth : 0;
                cover = Scalar.OptionalReal(goods[g]["cover"]) ?? 0;
                if (!(cover > 0)) cover = Scalar.Text(goods[g]["spoil"]) == "Never stored" ? .2 :
                        Scalar.Text(goods[g]["spoil"]) == "Fast" || Scalar.OptionalReal(goods[g]["spoilWeek"]) >= .03 ? 2 : 6;
                fabricBase=Scalar.OptionalReal(goods[g]["basePrice"])??1;
                if(wool>=0)woolBase=Scalar.OptionalReal(goods[wool]["basePrice"])??0;
                enabled=true;
            }

            internal (double q,double made,double cash,double price,double wool) Cottage(int s,int plotIndex)
            {
                if(!ready)PrepareCottage();
                if(!enabled)return default;
                double price = pe[s*ng+g], b = basis?[s*ng+g] ?? fabricBase;
                if (!(price > 0 && b > 0)) return default;
                double margin = price - per*(per > 0 ? pe[s*ng+wool] : 0);
                double normal = b - per*(per > 0 ? basis?[s*ng+wool] ?? woolBase : 0);
                if (!(normal > 0)) return default;
                double free = Free(s), rate = cloth > 0 && staff > 0 ? cloth/staff*12/52 : .1*PiWeek(t,s)/normal;
                double made = rate*free;
                var plot = plotIndex >= 0 ? w.State["buildings"][plotIndex] : null;
                if (made > 0 && NativeWorld.Shelf.Read(plot?["soldAvg"],"fabric") is double sold)
                {
                    made = Math.Max(0,Math.Min(made,sold+(cover*sold-(NativeWorld.Shelf.Read(plot["held"],"fabric") ?? 0))/4));
                }
                double q = free > 0 ? made/free : rate;
                return (q,made,q*Math.Max(0,margin),price,q*per);
            }
        }

        public static double[] PlotShares(NativeWorld w,int s,double? coOwn=null)=>new PlotInputs(w).Shares(s,coOwn,out _);
        public static double PlotWorkers(NativeWorld w,int s,double coOwn)=>new PlotInputs(w).Count(s,coOwn);
        public static double PlotMade(NativeWorld w,JObject bd)=>new PlotInputs(w).Made(Scalar.Integer(bd["state"]),bd);
        public static (double q,double made,double cash,double price,double wool) CottageOf(NativeWorld w,int s,int plotIndex)
            =>new PlotInputs(w).Cottage(s,plotIndex);

        static double PiWeek(GameTables t,int s)
        {
            var n = t.Find("nations",Scalar.Text(t["states"][s]["nation"]));
            double par = Scalar.OptionalReal(n?["par0"]) ?? 1;
            return .8*(2.4*(12d/52))/(par > 0 ? par : 1) *
                (Scalar.Text(n?["archetype"]) == "frontier_union" || Scalar.Text(n?["id"]) == "unclaimed" ? 1.3 : 1);
        }

        static int Reform(NativeWorld w,int n)
        {
            var step = w.State["nations"]["landReform"];
            if (w.State["politics"] is JObject && step != null && w.Column(step).Length > n)
                return NativeWorld.IntegerAt(w.Column(step), n);
            var laws = NativeData.Tables(w.Data)["nations"][n]["laws"];
            string id = (Scalar.Text((laws?["land_reform"] ?? laws?["land_tenure"])))?.Split('.').Last();
            return id switch {
                "serfdom" or "bonded_tenancy" => 0,
                "tenant_farmers" or "estates_enclosure" or "common_land" => 1,
                "homesteading" or "settlers_grants" => 3,
                _ => 2
            };
        }

        public static double Dues(NativeWorld w,int s)
        {
            int n = w.Column<int>(w.State["states"]["nation"])[s];
            double rate = Reform(w,n) switch {0 => .25, 1 => .15, _ => 0};
            var marker=w.State["labour"]["emancWeek"];
            double e=marker is JObject ? NativeWorld.NumberAt(w.Column(marker),n) : Values(w,marker)?[n]??-1;
            return e >= 0 && Scalar.Integer(w.State["week"])-e < 1040 ? Math.Min(.25,rate+.125) : rate;
        }

        public static double SubsistOf(NativeWorld w,int s)
        {
            var t = NativeData.Tables(w.Data);
            if (HouseholdBudget.PricesFor(t).Co < 0) return 0;
            return .3 * PiWeek(t,s) * (Reform(w,w.Column<int>(w.State["states"]["nation"])[s]) == 0 ? .75 : 1);
        }

    }
}
