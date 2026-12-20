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
            if (Scalar.OptionalFlag(b["closed"]) == true || Scalar.OptionalFlag(b["plot"]) == true) return 0;
            if (b["shares"] is JArray shares && shares.Count > 1)
            {
                double levels = 0;
                foreach (var share in shares)
                    if (Scalar.OptionalInteger(share["type"]) == 4 && Scalar.OptionalInteger(share["heldBy"]) == null) levels += Scalar.Real(share["lv"]);
                return levels;
            }
            if (Scalar.OptionalInteger(b["ownerType"]) != 4) return 0;
            if (Scalar.OptionalReal(b["levels"]) > 0) return Scalar.Real(b["levels"]);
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

        static byte[] Pack(List<double> values)
        {
            byte[] bytes = new byte[values.Count * 8];
            Buffer.BlockCopy(values.ToArray(), 0, bytes, 0, bytes.Length);
            return bytes;
        }

        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            var state = w.State;
            var tables = NativeData.Tables(w.Data);
            var svc = state["progress"]["svc"];
            int S = Scalar.Integer(state["dims"]["nStates"]), N = Scalar.Integer(state["dims"]["nNations"]);
            int Owner(int s) => (int)Read(w, state["states"]["nation"], s);
            var buildings = (JArray)state["buildings"];
            var admin = w.Column<double>(svc["adminCap"]);
            Array.Clear(admin, 0, N);
            for (int i = 0; i < buildings.Count; i++)
                if (Scalar.Text(buildings[i]["type"]) is "school" or "hospital" or "sanitation_works" &&
                    Scalar.OptionalFlag(buildings[i]["closed"]) != true) NativeFirms.Scrap(w, reasons, scratch, i);

            var offices = new List<JToken>();
            var input = new List<double>();
            for (int s = 0; s < S; s++) input.Add(Owner(s));
            foreach (var b in buildings)
            {
                string type = Scalar.Text(b["type"]);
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
                input.AddRange(new double[] { kind, Scalar.Integer(b["state"]), unit,
                    Scalar.OptionalFlag(b["closed"]) == true || Scalar.OptionalFlag(b["mothballed"]) == true ? 0 : 1,
                    Scalar.Real(b["capacity"]), Scalar.Real(b["run"]), BuildingMetrics.Read(b,BuildingMetrics.Field.RunPlan) ?? Scalar.Real(b["run"]),
                    Scalar.OptionalReal(b["staffFill"]) ?? 1, rate });
                int index = input.Count;
                input.Add(0);
                foreach (var fill in new[] { b["inFill"], b["runFill"] })
                    if (fill is JArray list)
                    {
                        foreach (var x in list) if (x.Type is JTokenType.Integer or JTokenType.Float) input.Add(Scalar.Real(x));
                    }
                    else if (fill is JObject) foreach(double x in NativeWorld.Numbers(w.Column(fill))) input.Add(x);
                input[index] = input.Count - index - 1;
            }
            var packet = new JObject { ["S"] = S, ["N"] = N };
            double[] Calculate()
            {
                packet["data"] = Pack(input);
                var bytes = (byte[])PublicServices.Run(packet)["data"];
                var values = new double[bytes.Length / 8];
                Buffer.BlockCopy(bytes, 0, values, 0, bytes.Length);
                return values;
            }
            var output = Calculate();
            Array.Copy(output, admin, N);
            int offset = N;
            foreach (var b in offices)
                b["admin"] = new JObject { ["effective"] = output[offset++], ["rate"] = output[offset++],
                    ["points"] = output[offset++], ["staff"] = output[offset++], ["inputs"] = output[offset++],
                    ["run"] = BuildingMetrics.Read(b,BuildingMetrics.Field.RunPlan) ?? Scalar.Real(b["run"]) };

            Transactions.AdvanceServices(w, 7 - (Scalar.OptionalInteger(state["institutionDays"]) ?? 0), false);
            Array.Clear(w.Column(svc["places"]), 0, S);
            Array.Copy(output, offset, w.Column(svc["tradeSchool"]), 0, S);
            Array.Copy(output, offset + S, w.Column(svc["collectCap"]), 0, S);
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
            input.RemoveRange(S, input.Count - S);
            input.AddRange(heads);
            bool wealth = H["wl"] != null;
            if (wealth) foreach(double value in NativeWorld.Numbers(w.Column(H["wl"]))) input.Add(value);
            input.AddRange(bureau["k"].Values<double>());
            input.AddRange(admin);
            var laws = state["nations"];
            for (int n = 0; n < N; n++)
            {
                int edu = (int)Read(w, laws["education"] ?? state["progress"]["eduLaw"], n);
                input.Add(edu);
                input.Add(Scalar.Real(state["schools"]["size"][n]));
                input.Add(Read(w, laws["bureaucracy"], n) == 3 ? 1 : 0);
                void Institution(JToken service, double discount = 0)
                {
                    input.Add(Scalar.OptionalReal(service?["level"]?[n]) ?? 0);
                    input.Add(discount);
                }
                Institution(state["schools"], Discount(edu) + ResearchDiscount(w,n));
                Institution(state["workplace"]);
                Institution(state["socsec"]);
                Institution(state["health"], Discount((int)Read(w,laws["healthSystem"],n)));
                Institution(state["security"]["police"]);
                Institution(state["security"]["home_affairs"]);
            }
            foreach (var b in buildings)
            {
                double levels = TreasuryLevels(b);
                if (levels == 0) continue;
                input.Add(Owner(Scalar.Integer(b["state"])));
                input.Add(levels);
            }
            packet["P"] = P;
            packet["I"] = 6;
            packet["wealth"] = wealth;
            packet["access"] = true;
            packet["rates"] = new JArray(0, .10, 0, .125, .125);
            packet["wealthRates"] = new JArray(0, 0, .005, 0, 0);
            output = Calculate();
            Array.Copy(output, w.Column(svc["schoolRate"]), S);
            offset = S;
            foreach (var key in new[] { "produced", "used", "d", "s" })
            {
                bureau[key] = new JArray(output.Skip(offset).Take(N));
                offset += N;
            }
        }
    }
}
