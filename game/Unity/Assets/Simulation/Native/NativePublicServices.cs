using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePublicServices
    {
        static double Read(NativeWorld w, JToken marker, int i)
        {
            if (marker == null || marker.Type == JTokenType.Null) return 0;
            if (marker is JArray list) return Scalar.Real(list[i]);
            return NativeWorld.NumberAt(w.Column(marker), i);
        }

        static double TreasuryLevels(JToken b)
        {
            if (Scalar.OptionalFlag(b["closed"]) == true || BuildingMetrics.Plot(b)) return 0;
            if (b["shares"] is JArray shares && shares.Count > 1)
            {
                double levels = 0;
                foreach (var share in shares)
                    if (Scalar.OptionalInteger(share["type"]) == 4 && Scalar.OptionalInteger(share["heldBy"]) == null) levels += Scalar.Real(share["lv"]);
                return levels;
            }
            if (Scalar.OptionalInteger(b["ownerType"]) != 4) return 0;
            if (Scalar.OptionalReal(b["levels"]) is double size && size>0) return size;
            return Math.Max(1, Math.Ceiling(Math.Max(Scalar.OptionalReal(b["built"]) ?? 0, Scalar.OptionalReal(b["capacity"]) ?? 0) - 1e-6));
        }

        public static double Discount(int step) => step == 1 ? -.2 : step == 2 ? -.4 : 0;

        public static double ResearchDiscount(NativeWorld w, int n)
        {
            var d = w.State["diplo"];
            if (!(d?["blocs"] is JArray blocs) || d["union"] == null) return 0;
            int leader = (int)Read(w, d["union"], n);
            if (leader < 0) return 0;
            foreach (var b in blocs)
                if (Scalar.OptionalInteger(b["leader"]) == leader)
                {
                    int level = Scalar.OptionalInteger(b["principles"]?["advanced_research"]) ?? 0;
                    return level >= 3 ? -.5 : level == 2 ? -.25 : level == 1 ? -.1 : 0;
                }
            return 0;
        }

        static readonly double[] Rates = { 0, .10, 0, .125, .125 };
        static readonly double[] WealthRates = { 0, 0, .005, 0, 0 };

        internal static double Minimum(NativeWorld w, JToken fill, double minimum)
        {
            if (fill is JArray list)
            {
                if(list.Annotation<InputFills>() is InputFills row)return row.Minimum(minimum);
                foreach (var x in list)
                    if (x.Type is JTokenType.Integer or JTokenType.Float && Scalar.Real(x) < minimum)
                        minimum = Scalar.Real(x);
            }
            else if (fill is JObject)
            {
                var values = w.Column(fill);
                for (int i = 0; i < values.Length; i++)
                {
                    double x = NativeWorld.NumberAt(values, i);
                    if (x < minimum) minimum = x;
                }
            }
            return minimum;
        }

        public static void Run(NativeWorld w, JArray reasons, JObject scratch) =>
            Run(w,reasons,scratch,out _);

        internal static void Run(NativeWorld w,JArray reasons,JObject scratch,out bool scrapped)
        {
            scrapped=false;
            var state = w.State;
            var tables = NativeData.Tables(w.Data);
            var svc = state["progress"]["svc"];
            int S = Scalar.Integer(state["dims"]["nStates"]), N = Scalar.Integer(state["dims"]["nNations"]);
            var owner = new double[S];
            var hosts = new NativeWorld.NumericColumn(w, state["states"]["nation"]);
            for (int s = 0; s < S; s++) owner[s] = (int)hosts.At(s);
            var buildings = (JArray)state["buildings"];
            var admin = w.Column<double>(svc["adminCap"]);
            Array.Clear(admin, 0, N);
            for (int i = 0; i < buildings.Count; i++)
                if (BuildingMetrics.KindOf(buildings[i]) is "school" or "hospital" or "sanitation_works" &&
                    Scalar.OptionalFlag(buildings[i]["closed"]) != true)
                {
                    scrapped=true;
                    NativeFirms.Scrap(w, reasons, scratch, i);
                }

            var offices = new List<JToken>();
            var output = new List<double>();
            var trade = new double[S];
            var tax = new double[S];
            foreach (var b in buildings)
            {
                string type = BuildingMetrics.KindOf(b);
                int kind = type switch { "trade_school" => 2, "tax_offices" => 6, "government_offices" => 7, _ => 0 };
                if (kind == 0) continue;
                var row = tables.Find("buildings", type);
                if (Scalar.OptionalFlag(row?["public"]) != true) continue;
                double rate = 0;
                if (kind == 7)
                {
                    offices.Add(b);
                    string id = Scalar.Text(b["method"]);
                    var alias = tables.Find("methodsteps", id);
                    string technique = Scalar.Text(alias?["group"]) == "alias" ? Scalar.Text(alias["parts"][0]) : id?.Split('+')[0];
                    rate = Scalar.OptionalReal(tables.Find("methods", technique)?["bureaucracy"]) ?? 0;
                    if (rate == 0) rate = 10;
                }
                double unit = !tables.Has("methods") && Scalar.OptionalReal(row["jobsPerLevel"]) > 0 ? Scalar.Real(row["jobsPerLevel"]) : 1;
                double run = (BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0);
                double minimum = Minimum(w, b["runFill"], Minimum(w, b["inFill"], 1));
                PublicServices.Apply(kind, BuildingMetrics.StateOf(b), unit,
                    Scalar.OptionalFlag(b["closed"]) != true && Scalar.OptionalFlag(b["mothballed"]) != true,
                    Scalar.Real(b["capacity"]), run, BuildingMetrics.Read(b,BuildingMetrics.Field.RunPlan) ?? run,
                    BuildingMetrics.Read(b,BuildingMetrics.Field.StaffFill) ?? 1, rate, minimum, owner, admin, trade, tax, output);
            }
            int offset = 0;
            foreach (var b in offices)
                b["admin"] = new JObject { ["effective"] = output[offset++], ["rate"] = output[offset++],
                    ["points"] = output[offset++], ["staff"] = output[offset++], ["inputs"] = output[offset++],
                    ["run"] = BuildingMetrics.Read(b,BuildingMetrics.Field.RunPlan) ?? (BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0) };

            Transactions.AdvanceServices(w, 7 - (Scalar.OptionalInteger(state["institutionDays"]) ?? 0), false);
            NativePosting.ApplySmoke(w, scratch.Annotation<NativePosting.Week>()?.SmokeOutput);
            Array.Clear(w.Column(svc["places"]), 0, S);
            for (int s = 0; s < S; s++) trade[s] = Math.Min(2, trade[s]);
            Array.Copy(trade, w.Column(svc["tradeSchool"]), S);
            Array.Copy(tax, w.Column(svc["collectCap"]), S);
            var H = state["households"];
            var heads = w.Column<double>(H["heads"]);
            int P = heads.Length / S;
            var bureau = state["bureau"] as JObject;
            if (bureau?["produced"] is not JArray prod || prod.Count != N || bureau["k"] is not JArray scales || scales.Count != S)
            {
                var scale = new JArray();
                for (int s = 0; s < S; ++s)
                {
                    double total = 0;
                    for (int p = 0; p < P; ++p) total += heads[s * P + p];
                    double pop = Scalar.OptionalReal(tables["states"][s]["pop"]) ?? 0;
                    scale.Add(pop > 0 && total > 0 ? pop / total : 1);
                }
                state["bureau"] = bureau = new JObject { ["k"] = scale };
            }
            var wealth = H["wl"] == null ? null : w.Column(H["wl"]);
            var values = wealth as double[];
            if (wealth != null && values == null) values = NativeWorld.Numbers(wealth);
            var rows = new double[N * 15];
            int index = 0;
            var laws = state["nations"];
            for (int n = 0; n < N; n++)
            {
                int edu = (int)Read(w, laws["education"] ?? state["progress"]["eduLaw"], n);
                rows[index++] = edu;
                rows[index++] = Scalar.Real(state["schools"]["size"][n]);
                rows[index++] = Read(w, laws["bureaucracy"], n) == 3 ? 1 : 0;
                void Institution(JToken service, double discount = 0)
                {
                    rows[index++] = Scalar.OptionalReal(service?["level"]?[n]) ?? 0;
                    rows[index++] = discount;
                }
                Institution(state["schools"], Discount(edu) + ResearchDiscount(w,n));
                Institution(state["workplace"]);
                Institution(state["socsec"]);
                Institution(state["health"], Discount((int)Read(w,laws["healthSystem"],n)));
                Institution(state["security"]["police"]);
                Institution(state["security"]["home_affairs"]);
            }
            var levels = new double[N];
            foreach (var b in buildings)
            {
                double amount = TreasuryLevels(b);
                if (amount == 0) continue;
                int n = (int)owner[BuildingMetrics.StateOf(b)];
                if (n >= 0) levels[n] += amount;
            }
            PublicServices.Access(owner, P, 6, heads, values, bureau["k"].Values<double>().ToArray(),
                admin, rows, levels, Rates, WealthRates, w.Column<double>(svc["schoolRate"]),
                out var produced, out var used, out var deficit, out var surplus);
            bureau["produced"] = new JArray(produced);
            bureau["used"] = new JArray(used);
            bureau["d"] = new JArray(deficit);
            bureau["s"] = new JArray(surplus);
        }
    }
}
