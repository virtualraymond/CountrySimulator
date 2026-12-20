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
        static double Workers(NativeWorld w,int s,int p)
        {
            if (p < 0) return 0;
            var t = NativeData.Tables(w.Data);
            var h = w.State["households"];
            int i = s * HouseholdBudget.PricesFor(t).NP + p;
            var heads = Values(w,h["heads"]);
            var ages = Values(w,h["startAges"]);
            var pop = w.State["pop"] as JObject;
            var n = Scalar.OptionalFlag(pop?["on"]) == true ? Values(w,pop["n"]) : null;
            return GroupsFor(t).Workers(p,heads[i],n?.Length == heads.Length*3 ? n[3*i+1] : (double?)null,
                ages?[3*i+1] ?? 0, ages == null ? 0 : ages[3*i]+ages[3*i+1]+ages[3*i+2]);
        }

        static double Free(NativeWorld w,int s,double? own = null)
        {
            var l = w.State["labour"];
            var needs = HouseholdBudget.PricesFor(NativeData.Tables(w.Data));
            return Math.Max(0,Workers(w,s,needs.Co) - (own ?? Values(w,l["coOwnS"])?[s] ?? 0) - (Values(w,l["crewPeas"])?[s] ?? 0));
        }

        public static double[] PlotShares(NativeWorld w,int s,double? coOwn = null)
        {
            var tables = NativeData.Tables(w.Data);
            var needs = HouseholdBudget.PricesFor(tables);
            var l = w.State["labour"];
            return GroupsFor(tables).PlotShares(Workers(w,s,needs.Co), coOwn ?? Values(w,l["coOwnS"])?[s] ?? 0,
                Values(w,l["crewPeas"])?[s] ?? 0, Values(w,w.State["households"]["onPlot"]), s*needs.NP);
        }

        public static double PlotWorkers(NativeWorld w,int s,double coOwn)
        {
            double total = Free(w,s,coOwn);
            var on = Values(w,w.State["households"]["onPlot"]);
            int np = HouseholdBudget.PricesFor(NativeData.Tables(w.Data)).NP;
            if (on != null) for (int p=0;p<np;p++) total += on[s*np+p];
            return total;
        }

        public static double PlotMade(NativeWorld w,JObject bd)
        {
            var t = NativeData.Tables(w.Data);
            var needs = HouseholdBudget.PricesFor(t);
            if (needs.StapleGood < 0) return 0;
            int s = Scalar.Integer(bd["state"]);
            var l = w.State["labour"];
            return GroupsFor(t).PlotMade(s,Scalar.Real(bd["capacity"]),BuildingMetrics.Read(bd,BuildingMetrics.Field.Run) ?? 0,
                Values(w,l["plotYield"])[s],Values(w,l["plotP0"])[s],Workers(w,s,needs.Co),
                Values(w,w.State["states"]["fertility"])?[s], Values(w,w.State["mods"]["output"])[s*t["goods"].Count+needs.StapleGood]);
        }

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

        public static (double q,double made,double cash,double price,double wool) CottageOf(NativeWorld w,int s,int plotIndex)
        {
            var t = NativeData.Tables(w.Data);
            var needs = HouseholdBudget.PricesFor(t);
            var goods = t["goods"];
            int g = goods.IndexOf("fabric"), wool = goods.IndexOf("wool");
            if (needs.Test || needs.Co < 0 || g < 0) return default;
            var m = w.State["markets"];
            var pe = Values(w,m["pe"]);
            var basis = Values(w,m["base"]);
            double price = pe[s*goods.Count+g], b = basis?[s*goods.Count+g] ?? Scalar.OptionalReal(goods[g]["basePrice"]) ?? 1;
            if (!(price > 0 && b > 0)) return default;
            var delta = t.Find("methodsteps","plots.secondary.cottage_spinning")?["delta"];
            double Qty(string key,string id,string name="good") =>
                Scalar.OptionalReal(delta?[key]?.FirstOrDefault(x => Scalar.Text(x[name]) == id)?["qty"]) ?? 0;
            double cloth = Qty("outputs","fabric"), staff = Qty("staff","cottagers","profession"), input = Qty("inputs","wool");
            double per = wool >= 0 && cloth > 0 && input > 0 ? input/cloth : 0;
            double margin = price - per*(per > 0 ? pe[s*goods.Count+wool] : 0);
            double normal = b - per*(per > 0 ? basis?[s*goods.Count+wool] ?? Scalar.OptionalReal(goods[wool]["basePrice"]) ?? 0 : 0);
            if (!(normal > 0)) return default;
            double free = Free(w,s), rate = cloth > 0 && staff > 0 ? cloth/staff*12/52 : .1*PiWeek(t,s)/normal;
            double made = rate*free;
            var plot = plotIndex >= 0 ? w.State["buildings"][plotIndex] : null;
            if (made > 0 && NativeWorld.Shelf.Read(plot?["soldAvg"],"fabric") is double sold)
            {
                double cover = Scalar.OptionalReal(goods[g]["cover"]) ?? 0;
                if (!(cover > 0)) cover = Scalar.Text(goods[g]["spoil"]) == "Never stored" ? .2 :
                    Scalar.Text(goods[g]["spoil"]) == "Fast" || Scalar.OptionalReal(goods[g]["spoilWeek"]) >= .03 ? 2 : 6;
                made = Math.Max(0,Math.Min(made,sold+(cover*sold-(NativeWorld.Shelf.Read(plot["held"],"fabric") ?? 0))/4));
            }
            double q = free > 0 ? made/free : rate;
            return (q,made,q*Math.Max(0,margin),price,q*per);
        }
    }
}
