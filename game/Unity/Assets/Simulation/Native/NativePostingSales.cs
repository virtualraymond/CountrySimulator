using System;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePosting
    {
        static double Bloc(Week p,JObject bd,int s)
        {
            var dip = p.W.State["diplo"] as JObject;
            if (!(dip?["blocs"] is JArray blocs) || blocs.Count == 0 || p.Nations[s] < 0) return 1;
            int leader = p.W.Column<sbyte>(dip["union"])[p.Nations[s]];
            if (leader < 0) return 1;
            var principles = blocs.FirstOrDefault(x => Scalar.Integer(x["leader"]) == leader)?["principles"] as JObject;
            if (principles == null) return 1;
            double Effect(string key)
            {
                var rules = p.W.Data["politicsConstants"]["PRINCIPLES"];
                double effect = 0;
                foreach (var item in principles.Properties())
                {
                    int level = Math.Min(Scalar.Integer(item.Value),Scalar.Integer(rules["TOP"]));
                    if (level > 0 && rules["GROUPS"][item.Name]?["levels"] is JArray levels)
                        effect += Scalar.OptionalReal(levels[level-1][key]) ?? 0;
                }
                return 1 + effect;
            }
            string type = BuildingMetrics.KindOf(bd);
            if (type == "port") return Effect("port");
            if (type == "wagonyard" || type == "railway") return Effect("infra");
            var row = p.T.Find("buildings",type);
            string group = Scalar.Text(row?["group"]) ?? "";
            if (group.StartsWith("Land",StringComparison.Ordinal) && type != "timbercamp" && type != "fishery" && type != "rubberp")
                return Effect("agri");
            if (!group.StartsWith("Works",StringComparison.Ordinal) || Scalar.OptionalFlag(bd["closed"]) == true || Scalar.OptionalFlag(row?["public"]) == true)
                return 1;
            bool priv = bd["shares"] is JArray shares && shares.Count > 1 ?
                shares.Any(x => Scalar.Integer(x["type"]) != NativeMoney.Treasury && Scalar.OptionalInteger(x["heldBy"]) == null && Scalar.Real(x["lv"]) > 0) :
                Scalar.OptionalInteger(bd["ownerType"]) != NativeMoney.Treasury;
            return priv ? Effect("company") : 1;
        }

        static double Dig(Week p,JObject bd,int s,int g,double planned)
        {
            var states = p.W.State["states"];
            if (!(states["reserve0"] is JObject))
            {
                if (p.NoReserves) return planned;
                var full = new double[p.Nations.Length * p.G];
                bool found = false;
                for (int t = 0; t < p.Nations.Length; ++t)
                    foreach (var d in p.T["states"][t]["deposits"] as JArray ?? new JArray())
                    {
                        int k = p.T["goods"].IndexOf(Scalar.Text(d["good"]));
                        if (!(Scalar.OptionalReal(d["reserve"]) > 0)) continue;
                        found = true;
                        if (k >= 0) full[t * p.G + k] += Scalar.Real(d["reserve"]);
                    }
                if (!found) { p.NoReserves = true; return planned; }
                states["reserve0"] = p.W.AddColumn(full);
                states["reserve"] = p.W.AddColumn((double[])full.Clone());
                states["reserveNote"] = p.W.AddColumn(new byte[full.Length]);
            }
            int i = s*p.G+g;
            double initial = p.W.Column<double>(states["reserve0"])[i];
            if (!(initial > 0)) return planned;
            var row = p.T.Find("buildings",BuildingMetrics.KindOf(bd));
            if (row == null || ((Scalar.Text(row["limit"]) ?? "").IndexOf("reserve",StringComparison.OrdinalIgnoreCase) < 0 &&
                (p.T.Has("methods") || row["output"]?.Type != JTokenType.String))) return planned;
            var remaining = p.W.Column<double>(states["reserve"]);
            double available = remaining[i];
            if (!(available > 0)) return 0;
            if (!(planned > 0)) return planned;
            double factor = Math.Min(1,2*available/initial);
            double made = Math.Min(planned*factor,available);
            if (available-made < .01*initial) made = available;
            var note = p.W.Column<byte>(states["reserveNote"]);
            string good = Scalar.Text(p.T["goods"][g]["id"]);
            void Report(string act,double amount) => new ReportEvent {
                Kind="produce",Actor=((JValue)bd["id"]).Value,Act=act,Target="good",Item=good,
                Amount=amount,A=amount/initial,Block="reserve_share"
            }.Emit(p.Reasons,Scalar.Integer(p.W.State["week"]));
            if (factor < 1 && (note[i] & 1) == 0) { note[i] |= 1; Report("depleting",available); }
            remaining[i] = Math.Max(0,available-made);
            if (remaining[i] == 0 && (note[i] & 2) == 0)
            {
                note[i] |= 2;
                Report("exhausted",0);
                p.Alert(JObject.FromObject(new {kind="mine-exhausted",state=p.T["states"][s]["id"],good}));
            }
            return made;
        }

        public static void PostSells(NativeWorld w,JArray reasons,JObject scratch,OrderBook book)
        {
            PostSells(Active(w,reasons,scratch),book);
        }

        internal static void PostSells(Week p,OrderBook book)
        {
            var w = p.W;
            int s = book.State, g = book.Item, i = s*p.G+g;
            if (p.Plan.GoodSellers[i] == null) return;
            string id = Scalar.Text(p.T["goods"][g]["id"]);
            var politics = w.State["politics"] as JObject;
            foreach (int b in p.Plan.GoodSellers[i])
            {
                var bd = p.Building(b);
                bool plot = BuildingMetrics.Plot(bd);
                int cls = s*4 + (Scalar.OptionalInteger(politics?["typeCls"]?[BuildingMetrics.KindOf(bd)]) ?? 3);
                double made;
                if (plot)
                    made = g == p.Grain ? Math.Max(0,NativeHouseholds.PlotMade(w,bd)) :
                        NativeHouseholds.CottageOf(w,s,p.Plan.Plots[s]).made;
                else
                {
                    var recipe = p.Plan.Methods[b];
                    Recipe.Flow o = null;
                    foreach(var flow in recipe.Outputs)
                        if(!flow.IsService && flow.Index==g) { o=flow; break; }
                    double factor = p.Inputs.PostingFactor(b);
                    made = o.PerCapacity * Scalar.Real(bd["capacity"]) * Scalar.Real(bd["run"]) * factor *
                        w.Column<double>(w.State["mods"]["output"])[i] * p.ScaleOf(b,bd);
                    if (recipe.YieldApplies)
                    {
                        var state = p.T["states"][s];
                        made *= w.State["states"]["fertility"] is JObject f ? w.Column<double>(f)[s] :
                            Scalar.OptionalReal(state["farmYield"]) ?? Scalar.OptionalReal(state["fertility"]) ?? 1;
                    }
                    if (politics != null) made *= w.Column<double>(politics["outMult"])[cls];
                    made *= Bloc(p,bd,s);
                    if (bd["ramp"] is JObject ramp)
                        made *= .5 + .5 * Math.Min(1,Math.Max(0,(Scalar.Real(w.State["week"]) - Scalar.Real(ramp["w0"])) / Math.Max(1,Scalar.Real(ramp["len"]))));
                    made = Dig(p,bd,s,g,made);
                    if (made > 0) WeeklyAccount.Add(bd["acct"],WeeklyAccount.Field.MadeVal,made*p.Price(s,o));
                    else made = 0;
                }
                if (made > 0)
                {
                    p.Inputs.Stocks.AddHeld(bd,g,made);
                    w.Column<double>(w.State["flows"]["made"])[i] += made;
                    WeeklyAccount.Add(bd["acct"],plot && g != p.Grain ? WeeklyAccount.Field.MadeF : WeeklyAccount.Field.Made,made);
                }
                var average = Object(bd,"outAvg");
                double output = NativeWorld.Shelf.Read(average,id) ?? made;
                NativeWorld.Shelf.Write(average,id,output + (made-output)/13);
                double qty = p.Inputs.Stocks.HeldOf(bd,g);
                if (plot && !(qty > 0)) continue;
                var sold = Object(bd,"soldAvg");
                var previous=NativeWorld.Shelf.Read(sold,id);
                double sales=previous??output;
                if (!previous.HasValue) NativeWorld.Shelf.Write(sold,id,sales);
                if (!plot && politics != null) qty *= w.Column<double>(politics["offerMult"])[cls];
                book.AddSell(Holder.Building,b,qty,-1,sales,plot ? 0 : Scalar.OptionalReal((bd["anchor"] as JObject)?[id]) ?? 0,
                    plot ? 0 : Scalar.OptionalReal((bd["trend"] as JObject)?[id]) ?? 0,output);
            }
        }

        public static void PostServiceSells(NativeWorld w,JArray reasons,JObject scratch,OrderBook book,int s,int k)
        {
            PostServiceSells(Active(w,reasons,scratch),book,s,k);
        }

        internal static void PostServiceSells(Week p,OrderBook book,int s,int k)
        {
            var sellers=p.Plan.ServiceSellers[s*p.K+k];
            if(sellers==null)return;
            foreach (int b in sellers)
            {
                var bd = p.Building(b);
                Recipe.Flow o = null;
                foreach(var flow in p.Plan.Methods[b].Outputs)
                    if(flow.IsService && flow.Index==k) { o=flow; break; }
                double factor = p.Inputs.PostingFactor(b);
                double use = p.Sector >= 0 && BuildingMetrics.KindOf(bd) == "construction" ? p.Inputs.ConstructionUse(s) : 1;
                double q = o.PerCapacity * Scalar.Real(bd["capacity"]) * Scalar.Real(bd["run"]) * factor *
                    p.ScaleOf(b,bd) * use * Bloc(p,bd,s);
                if (q > 0) WeeklyAccount.Add(bd["acct"],WeeklyAccount.Field.MadeVal,q * p.Price(s,o));
                book.AddSell(Holder.Building,b,q,-1,q);
            }
        }
    }
}
