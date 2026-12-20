using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class Leadership
    {
        static bool Number(JToken t) => t?.Type == JTokenType.Integer || t?.Type == JTokenType.Float;
        static double Clamp(double x, double lo, double hi) => Math.Min(hi, Math.Max(lo, x));
        static double Multiplier(JToken t) => Clamp((double?)t ?? 1, .75, 1.25);

        static JObject Dials(GameTables tables, JObject packet, string arch, string group, JToken diff)
        {
            var row = tables.Find("archetypes", arch) ?? (JObject)packet["fallback"][arch];
            var t = group == null ? null : packet["temper"][group];
            string crisis = ((string)row["crisisDefault"] ?? "").ToLowerInvariant();
            string appetite = ((string)row["pactAppetite"] ?? "").ToLowerInvariant();
            string slump = (string)row["slumpResponse"];
            return new JObject {
                ["arch"] = arch,
                ["H"] = (double)row["horizonYears"] * Multiplier(t?["H"]),
                ["B"] = (double)row["cashBand"] * Multiplier(t?["B"]),
                ["C"] = (double)row["debtCeiling"] * Multiplier(t?["C"]),
                ["r"] = Clamp(((double?)row["rateShift"] ?? 0) * .01 + ((double?)t?["r"] ?? 0), -.01, .01),
                ["repay"] = (double?)t?["repay"] ?? .015, ["worksOn"] = (double?)t?["worksOn"] ?? .07,
                ["k"] = slump == "moderate" ? .25 : slump == "strong" ? .4 : .1,
                ["stance"] = (string)row["centralBankStance"] == "growth" ? "growth" : "guardian",
                ["crisis"] = crisis.StartsWith("lend first", StringComparison.Ordinal) ? "lend_then_suspend" :
                    crisis.StartsWith("lend", StringComparison.Ordinal) ? "lend" :
                    crisis.StartsWith("bail", StringComparison.Ordinal) ? "bailout" : "fail",
                ["pacts"] = appetite.StartsWith("high", StringComparison.Ordinal) ? 4 :
                    appetite.StartsWith("low", StringComparison.Ordinal) ? 1 : 2,
                ["Hf"] = diff["Hf"], ["K"] = diff["K"], ["lag"] = diff["lag"],
                ["a"] = diff["a"], ["v"] = diff["v"]
            };
        }

        static JToken At(JArray a, int i) => a != null && i >= 0 && i < a.Count ? a[i] : null;
        static string Group(GameTables tables, double g) =>
            g >= 0 && g == Math.Truncate(g) && tables.Has("interest_groups") && g < tables["interest_groups"].Count
                ? (string)tables["interest_groups"][(int)g]["id"] : null;

        public static JObject Run(JObject packet, GameTables tables)
        {
            var nations = tables["nations"];
            var ai = new int[nations.Count];
            if (packet["nations"] is JArray chosen)
            {
                foreach (var value in chosen)
                    if (int.TryParse((string)value, out int n) && n >= 0 && n < ai.Length) ai[n] = 1;
            }
            else
            {
                double player = Number(packet["player"]) ? (double)packet["player"] : -1;
                for (int n = 0; n < ai.Length; n++) ai[n] = n == player ? 0 : 1;
            }
            var d = Number(packet["forcedDifficulty"]) ? packet["forcedDifficulty"] : packet["difficulty"];
            int difficulty = Number(d) && Math.Truncate((double)d) == (double)d ? (int)Clamp((double)d, 0, 2) : 1;
            var changes = new JArray();
            var dials = new JArray();
            var index = new int[ai.Length];
            var seen = new Dictionary<(string, string), int>();
            for (int n = 0; n < ai.Length; n++)
            {
                if (nations[n]["playable"]?.Type == JTokenType.Boolean && !(bool)nations[n]["playable"]) ai[n] = 0;
                int lead = (int)packet["lead"][n];
                if (ai[n] != 0)
                {
                    var forced = At(packet["forcedLead"] as JArray, n);
                    var ruling = At(packet["ruling"] as JArray, n);
                    double g = Number(forced) ? (double)forced : Number(ruling) && (double)ruling >= 0 ? (double)ruling : -1;
                    if (g != lead)
                    {
                        var id = Group(tables, g);
                        var alert = new JObject { ["kind"] = "ai-lead", ["nation"] = nations[n]["id"],
                            ["group"] = g < 0 ? JValue.CreateNull() : id != null ? new JValue(id) : new JValue(g) };
                        changes.Add(new JObject { ["n"] = n, ["group"] = g, ["alert"] = alert });
                        lead = unchecked((sbyte)(int)g); // ai.lead is an Int8Array
                    }
                }
                string arch = (string)At((JArray)packet["ids"], (int)packet["arch"][n]) ?? (string)packet["defaultArch"];
                string group = Group(tables, lead);
                if (!seen.TryGetValue((arch, group), out int slot))
                {
                    slot = dials.Count;
                    seen.Add((arch, group), slot);
                    dials.Add(Dials(tables, packet, arch, group, packet["diff"][difficulty]));
                }
                index[n] = slot;
            }
            return new JObject { ["isAI"] = new JArray(ai), ["difficulty"] = difficulty, ["changes"] = changes,
                ["index"] = new JArray(index), ["dials"] = dials };
        }
    }
}
