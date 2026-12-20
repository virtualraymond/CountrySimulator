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
            if (marker is JArray list) return (double)list[i];
            return Convert.ToDouble(w.Column(marker).GetValue(i));
        }

        static double TreasuryLevels(JToken b)
        {
            if ((bool?)b["closed"] == true || (bool?)b["plot"] == true) return 0;
            if (b["shares"] is JArray shares && shares.Count > 1)
            {
                double levels = 0;
                foreach (var share in shares)
                    if ((int?)share["type"] == 4 && (int?)share["heldBy"] == null) levels += (double)share["lv"];
                return levels;
            }
            if ((int?)b["ownerType"] != 4) return 0;
            if ((double?)b["levels"] > 0) return (double)b["levels"];
            return Math.Max(1, Math.Ceiling(Math.Max((double?)b["built"] ?? 0, (double?)b["capacity"] ?? 0) - 1e-6));
        }

        public static double Discount(int step) => step == 1 ? -.2 : step == 2 ? -.4 : 0;

        public static double ResearchDiscount(NativeWorld w, int n)
        {
            var d = w.State["diplo"];
            if (!(d?["blocs"] is JArray blocs) || d["union"] == null) return 0;
            int leader = (int)Read(w, d["union"], n);
            if (leader < 0) return 0;
            foreach (var b in blocs)
                if ((int?)b["leader"] == leader)
                {
                    int level = (int?)b["principles"]?["advanced_research"] ?? 0;
                    return level >= 3 ? -.5 : level == 2 ? -.25 : level == 1 ? -.1 : 0;
                }
            return 0;
        }

        static string Pack(List<double> values)
        {
            byte[] bytes = new byte[values.Count * 8];
            Buffer.BlockCopy(values.ToArray(), 0, bytes, 0, bytes.Length);
            return Convert.ToBase64String(bytes);
        }

        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            var state = w.State;
            var tables = NativeData.Tables(w.Data);
            var svc = state["progress"]["svc"];
            int S = (int)state["dims"]["nStates"], N = (int)state["dims"]["nNations"];
            int Owner(int s) => (int)Read(w, state["states"]["nation"], s);
            var buildings = (JArray)state["buildings"];
            var admin = w.Column<double>(svc["adminCap"]);
            Array.Clear(admin, 0, N);
            for (int i = 0; i < buildings.Count; i++)
                if ((string)buildings[i]["type"] is "school" or "hospital" or "sanitation_works" &&
                    (bool?)buildings[i]["closed"] != true) NativeFirms.Scrap(w, reasons, scratch, i);

            var offices = new List<JToken>();
            var input = new List<double>();
            for (int s = 0; s < S; s++) input.Add(Owner(s));
            foreach (var b in buildings)
            {
                string type = (string)b["type"];
                int kind = type switch { "trade_school" => 2, "tax_offices" => 6, "government_offices" => 7, _ => 0 };
                if (kind == 0) continue;
                var row = tables.Find("buildings", type);
                if ((bool?)row?["public"] != true) continue;
                double rate = 0;
                if (kind == 7)
                {
                    offices.Add(b);
                    string id = (string)b["method"];
                    var alias = tables.Find("methodsteps", id);
                    string technique = (string)alias?["group"] == "alias" ? (string)alias["parts"][0] : id?.Split('+')[0];
                    rate = (double?)tables.Find("methods", technique)?["bureaucracy"] ?? 0;
                    if (rate == 0) rate = 10;
                }
                double unit = !tables.Has("methods") && (double?)row["jobsPerLevel"] > 0 ? (double)row["jobsPerLevel"] : 1;
                input.AddRange(new double[] { kind, (int)b["state"], unit,
                    (bool?)b["closed"] == true || (bool?)b["mothballed"] == true ? 0 : 1,
                    (double)b["capacity"], (double)b["run"], (double?)b["runPlan"] ?? (double)b["run"],
                    (double?)b["staffFill"] ?? 1, rate });
                int index = input.Count;
                input.Add(0);
                foreach (var fill in new[] { b["inFill"], b["runFill"] })
                    if (fill is JArray list)
                    {
                        foreach (var x in list) if (x.Type is JTokenType.Integer or JTokenType.Float) input.Add((double)x);
                    }
                    else if (fill is JObject) foreach (var x in w.Column(fill)) input.Add(Convert.ToDouble(x));
                input[index] = input.Count - index - 1;
            }
            var packet = new JObject { ["S"] = S, ["N"] = N };
            double[] Calculate()
            {
                packet["data"] = Pack(input);
                var bytes = Convert.FromBase64String((string)PublicServices.Run(packet)["data"]);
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
                    ["run"] = (double?)b["runPlan"] ?? (double)b["run"] };

            Transactions.AdvanceServices(w, 7 - ((int?)state["institutionDays"] ?? 0), false);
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
                    double pop = (double?)tables["states"][s]["pop"] ?? 0;
                    scale.Add(pop > 0 && total > 0 ? pop / total : 1);
                }
                state["bureau"] = bureau = new JObject { ["k"] = scale };
            }
            input.RemoveRange(S, input.Count - S);
            input.AddRange(heads);
            bool wealth = H["wl"] != null;
            if (wealth) foreach (var value in w.Column(H["wl"])) input.Add(Convert.ToDouble(value));
            input.AddRange(bureau["k"].Values<double>());
            input.AddRange(admin);
            var laws = state["nations"];
            for (int n = 0; n < N; n++)
            {
                int edu = (int)Read(w, laws["education"] ?? state["progress"]["eduLaw"], n);
                input.Add(edu);
                input.Add((double)state["schools"]["size"][n]);
                input.Add(Read(w, laws["bureaucracy"], n) == 3 ? 1 : 0);
                void Institution(JToken service, double discount = 0)
                {
                    input.Add((double?)service?["level"]?[n] ?? 0);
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
                input.Add(Owner((int)b["state"]));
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
