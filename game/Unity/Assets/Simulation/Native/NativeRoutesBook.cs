using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeRoutes
    {
        static T[] Values<T>(NativeWorld w, JToken field) =>
            field is JObject ? w.Column<T>(field) : (field as JArray)?.ToObject<T[]>();

        public static RouteUnits.Route Path(NativeWorld w, JObject route)
        {
            int[] Ints(string key)
            {
                var field = route[key];
                if (field is JArray items)
                {
                    var result = new int[items.Count];
                    for (int i = 0; i < result.Length; i++) result[i] = (int)items[i];
                    return result;
                }
                if (!(field is JObject column)) return null;
                var values = w.Column(column);
                if (values.GetType() == typeof(int[]) && values is int[] ids) return (int[])ids.Clone();
                var copy = new int[values.Length];
                // Widen packed direction and mode columns without boxing each leg.
                if (values.GetType() == typeof(sbyte[]) && values is sbyte[] signs)
                    for (int i = 0; i < signs.Length; i++) copy[i] = signs[i];
                else if (values is byte[] modes)
                    for (int i = 0; i < modes.Length; i++) copy[i] = modes[i];
                else if (values.GetType() == typeof(short[]) && values is short[] legs)
                    for (int i = 0; i < legs.Length; i++) copy[i] = legs[i];
                else
                    for (int i = 0; i < values.Length; i++) copy[i] = NativeWorld.IntegerAt(values, i);
                return copy;
            }
            var sea = route["sea"] as JObject;
            return new RouteUnits.Route {
                Good = (int)route["good"], Legs = Ints("legs"), Dir = Ints("dir"), Modes = Ints("modes"),
                LegMode = Ints("legMode"), LegShare = Values<double>(w, route["legShare"]),
                Sea = sea == null ? null : new RouteUnits.Voyage { Port = (int)sea["port"], Region = (int?)sea["region"],
                    SailWeeks = (double)sea["sailWeeks"], Steam = (bool?)sea["steam"] == true }
            };
        }

        public static string End(GameTables t, int x) => x >= 0 ? (string)t["states"][x]["id"] :
            t.Has("overseas_regions") && ~x < t["overseas_regions"].Count ? (string)t["overseas_regions"][~x]["id"] : "region" + ~x;

        public static string Key(GameTables t, int n, int src, int dst, int g) =>
            (string)t["nations"][n]["id"] + ":" + End(t, src) + ">" + End(t, dst) + ":" + (string)t["goods"][g]["id"];

        public static void StoreCosts(JObject r, RouteCosts.Breakdown c, double destinationPrice)
        {
            NativeWorld.Put(r,"landed",c.Landed); NativeWorld.Put(r,"costUnit",c.CostUnit); NativeWorld.Put(r,"costN",c.CostN);
            NativeWorld.Put(r,"border",c.Border); NativeWorld.Put(r,"srcPrice",c.SrcPrice); NativeWorld.Put(r,"tariff",c.Tariff); NativeWorld.Put(r,"subsidy",c.Subsidy);
            if (c.ExpTariff != 0) NativeWorld.Put(r,"expTariff",c.ExpTariff); else r.Remove("expTariff");
            if (c.ImpSub != 0) NativeWorld.Put(r,"impSub",c.ImpSub); else r.Remove("impSub");
            NativeWorld.Put(r,"seaUnits",c.SeaUnits); NativeWorld.Put(r,"freightUnit",c.Before * c.Fx + c.After);
            NativeWorld.Put(r,"margin",destinationPrice - c.Landed);
        }

        public static double Bid(NativeWorld w, int region, int good) => RegionPrice(w, region, good, false);
        public static double PlanBid(NativeWorld w, int region, int good) => RegionPrice(w, region, good, true);
        static double RegionPrice(NativeWorld w, int region, int good, bool plan)
        {
            var o = (w.State["continent"] as JObject)?["overseas"] as JObject;
            int i = region * (int)w.State["dims"]["nGoods"] + good;
            if (o == null || w.Column<sbyte>(o["side"])[i] != 1) return 0;
            var bullion = w.State["continent"]["bullion"] as JObject;
            double start = (double?)bullion?["goldStock0"] ?? 0, gold = (double?)bullion?["goldStock"] ?? 0;
            double[] Field(string name) => w.Column<double>(o[name]);
            double yard = Field("normalPurse")[region] * (start > 0 && gold > 0 ? gold / start : 1);
            double factor = Overseas.PurseFactor(Field("purse")[region], yard);
            if (factor == 0) return 0;
            if (!plan) return Field("price")[i];
            var shipped = Field("shipped");
            double sum = 0;
            for (int j = 0; j < 52; j++) sum += shipped[i * 52 + j];
            return Field("ref")[i] * Field("cycle")[i] * Overseas.DepthFactor(sum + Math.Max(0, Field("inbound")[i]), Field("normal")[i]) * factor;
        }

        static double Open(JToken b) => (bool?)b["closed"] == true || (bool?)b["mothballed"] == true ?
            0 : Math.Max(0, (double)b["capacity"] - Math.Max(0, (double?)b["moth"] ?? 0));

        public static double[] Ports(NativeWorld w)
        {
            var levels = new double[(int)w.State["dims"]["nStates"]];
            foreach (var b in w.State["buildings"]) if ((string)b["type"] == "port") levels[(int)b["state"]] += Open(b);
            return levels;
        }

        public static RouteCosts.Book Book(NativeWorld w)
        {
            var t = NativeData.Tables(w.Data);
            var state = w.State;
            var nations = state["nations"];
            var diplo = state["diplo"] as JObject;
            var ocean = (state["continent"] as JObject)?["overseas"] as JObject;
            var book = new RouteCosts.Book {
                Nation = Values<int>(w, state["states"]["nation"]), Expected = Values<double>(w, state["markets"]["pe"]),
                ServicePrice = Values<double>(w, state["services"]["price"]), Par = Values<double>(w, nations["par"]),
                Steam = new byte[t["states"].Count], Free = (bool?)state["trade"]["freeFreight"] == true,
                OverseasSide = Values<sbyte>(w, ocean?["side"]), OverseasPrice = Values<double>(w, ocean?["price"]),
                Law = Values<sbyte>(w, nations["tariffLevel"]), ImportLevel = Values<sbyte>(w, nations["tariffImp"]),
                ExportLevel = Values<sbyte>(w, nations["tariffExp"]), Union = Values<sbyte>(w, diplo?["union"]),
                Agreements = Values<byte>(w, diplo?["agree"]), TradeAdvantage = new double[t["nations"].Count]
            };
            if (state["trade"]["exceptions"] is JArray exceptions)
                foreach (var e in exceptions)
                    if ((string)e["kind"] == "embargo")
                        book.Embargoes.Add((t["nations"].IndexOf((string)e["nation"]), t["goods"].IndexOf((string)e["good"])));
            if (diplo?["warPts"] is JArray points)
                foreach (var e in points) book.WarPoints.Add(((int)e["importer"], (int)e["exporter"], (int)e["good"]));

            var infra = new double[book.TradeAdvantage.Length];
            if (diplo?["blocs"] is JArray blocs && book.Union != null)
                for (int n = 0; n < infra.Length; n++)
                {
                    if (book.Union[n] < 0) continue;
                    var active = blocs.FirstOrDefault(b => (int)b["leader"] == book.Union[n]);
                    if (!(active?["principles"] is JObject principles)) continue;
                    if ((int?)principles["external_trade"] > 0) book.TradeAdvantage[n] = .25;
                    foreach (var group in new[] { "internal_trade", "market_unification", "transport" })
                        if ((int?)principles[group] > 0) infra[n] += .1;
                }
            var output = new double[book.Nation.Length];
            Recipes recipes = null;
            foreach (JObject b in state["buildings"])
            {
                int s = (int)b["state"];
                if ((string)b["type"] == "port" && Open(b) > 0 && b["method"]?.Type == JTokenType.String &&
                    ((string)b["method"]).IndexOf("sail", StringComparison.OrdinalIgnoreCase) < 0) book.Steam[s] = 1;
                if ((string)b["type"] != "railway" || Open(b) <= 0) continue;
                recipes ??= new Recipes(t);
                var flow = recipes.ForBuilding(b).Outputs.FirstOrDefault(x => x.IsService && x.Index == recipes.ServiceIndex("railfreight"));
                output[s] += Open(b) * (flow?.PerCapacity ?? 0) * (1 + infra[book.Nation[s]]);
            }
            if (!(state["legs"] is JObject legs) || !t.Has("legs")) return book;
            var graph = new RouteUnits(t);
            int count = t["legs"].Count;
            var own = Values<double>(w, legs["railOwn"]) ?? new double[count * 2];
            var pass = Values<byte>(w, legs["passBuilt"]);
            var levels = Values<double>(w, legs["railLevels"]);
            var total = new double[output.Length];
            book.RailWeight = new double[2 * count]; book.RailCapacity = new double[count]; book.LegacyRail = new byte[count];
            for (int l = 0; l < count; l++)
            {
                var edge = graph.GetLeg(l);
                double terrain = pass?[l] > 0 && (bool?)t["legs"][l]["needsPass"] == true ? 3.5 : edge.Rail;
                double size = terrain > 0 ? edge.Length * terrain : 0;
                total[edge.From] += own[2*l] * size; total[edge.To] += own[2*l+1] * size;
            }
            for (int l = 0; l < count; l++)
            {
                var edge = graph.GetLeg(l);
                double a = own[2*l], b = own[2*l+1];
                if (a+b <= 0)
                {
                    if (levels?[l] > 0) { book.LegacyRail[l] = 1; book.RailCapacity[l] = 1000 * levels[l]; }
                    continue;
                }
                double Cap(int s, double share) => share > 0 && total[s] > 0 ? output[s] * share / (total[s] * .0125) : 0;
                double left = Cap(edge.From, a), right = Cap(edge.To, b);
                double capacity = book.RailCapacity[l] = left + right;
                if (capacity > 0) { book.RailWeight[2*l] = left / capacity; book.RailWeight[2*l+1] = right / capacity; }
            }
            return book;
        }
    }
}
