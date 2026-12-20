using System;
using System.Linq;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class NativeMethodGates
    {
        static readonly ConditionalWeakTable<GameTables, ProductionMethods> Methods =
            new ConditionalWeakTable<GameTables, ProductionMethods>();

        public static JObject Parts(GameTables tables, string id) =>
            Methods.GetValue(tables, t => new ProductionMethods(t)).Parts(id);

        // Dense order in politics.law (core/politics/consts.js).
        static readonly string[] Groups = {
            "economic_system", "tariff", "monetary_standard", "banking", "working_hours",
            "combination", "poor_relief", "land_reform", "immigration", "education", "press",
            "public_spending", "factory_smoke", "franchise", "patents", "housing", "health_system",
            "bureaucracy", "church_and_state", "policing", "internal_security"
        };

        static bool Principle(NativeWorld w, int n, JObject rule)
        {
            if (!(w.State["diplo"] is JObject d) || !(d["union"] is JObject union)) return false;
            int leader = w.Column<sbyte>(union)[n];
            if (leader < 0) return false;
            var bloc = d["blocs"].FirstOrDefault(b => (int)b["leader"] == leader);
            return (int?)bloc?["principles"]?[(string)rule["group"]] >= (int)rule["level"];
        }

        public static string MixLock(NativeWorld w, GameTables tables, int n, string id, int? state = null)
        {
            var parts = Parts(tables, id);
            if (parts == null) return "unknown";
            var rows = parts.Properties().Skip(1).ToDictionary(p => p.Name, p =>
                tables.Find(p.Name == "technique" ? "methods" : "methodsteps", (string)p.Value));
            foreach (var row in rows.Values)
                if (row["principle"] is JObject rule && !Principle(w, n, rule)) return "principle";
            if (tables.Has("techs"))
            {
                var techs = tables["techs"];
                var known = w.State["nations"]["tech"] is JObject marker ? w.Column<byte>(marker) : null;
                foreach (var row in rows.Values)
                {
                    if ((bool?)row["openTech"] == true) return "tech";
                    if ((bool?)row["start"] == true || !(row["needs"] is JArray needs)) continue;
                    foreach (string tech in needs)
                    {
                        int index = techs.IndexOf(tech);
                        if (index < 0 || known == null || known[n * techs.Count + index] != 1) return "tech";
                    }
                }
            }
            if (n >= 0 && w.State["politics"] is JObject politics)
                foreach (var pair in rows)
                {
                    if (pair.Key == "technique" || !(pair.Value["forbiddenBy"] is JArray bans)) continue;
                    foreach (string ban in bans)
                    {
                        var law = tables.Find("laws", ban);
                        int group = Array.IndexOf(Groups, (string)law?["group"]);
                        if (group >= 0 && Convert.ToInt32(w.Column(politics["law"]).GetValue(n * Groups.Length + group)) == (int)law["order"] - 1)
                            return "law";
                    }
                }
            foreach (var row in rows.Values)
                if (row["gates"] is JArray gates)
                    foreach (var gate in gates)
                    {
                        string group = (string)gate["group"];
                        rows.TryGetValue(group, out var other);
                        if (((int?)other?[group == "technique" ? "order" : "step"] ?? 0) < (int)gate["min"]) return "gate";
                    }
            if (state.HasValue && rows.Values.Any(r => (bool?)r["river"] == true)
                && (bool?)tables["states"][state.Value]["river"] != true) return "river";
            return null;
        }
    }
}
