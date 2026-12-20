using System;
using System.Linq;
using System.Collections.Generic;
using System.Collections.Concurrent;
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

        internal static JObject ReadParts(GameTables tables,string id) =>
            Methods.GetValue(tables,t=>new ProductionMethods(t)).ReadParts(id);

        sealed class Resolved
        {
            public readonly ConcurrentDictionary<string,Dictionary<string,JObject>> Rows=new();
        }
        static readonly ConditionalWeakTable<GameTables,Resolved> prepared=new();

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
            var bloc = d["blocs"].FirstOrDefault(b => Scalar.Integer(b["leader"]) == leader);
            return Scalar.OptionalInteger(bloc?["principles"]?[Scalar.Text(rule["group"])]) >= Scalar.Integer(rule["level"]);
        }

        internal static bool StepOpen(NativeWorld w, GameTables tables, int n, JObject row)
        {
            if (row["principle"] is JObject rule && !Principle(w,n,rule)) return false;
            return TechOpen(w,tables,n,row);
        }

        static bool TechOpen(NativeWorld w, GameTables tables, int n, JObject row)
        {
            if (!tables.Has("techs")) return true;
            if (Scalar.OptionalFlag(row["openTech"]) == true) return false;
            if (Scalar.OptionalFlag(row["start"]) == true || !(row["needs"] is JArray needs)) return true;
            var techs = tables["techs"];
            var known = w.State["nations"]["tech"] is JObject marker ? w.Column<byte>(marker) : null;
            foreach (string tech in needs)
            {
                int index = techs.IndexOf(tech);
                if (index < 0 || known == null || known[n * techs.Count + index] != 1) return false;
            }
            return true;
        }

        public static string MixLock(NativeWorld w, GameTables tables, int n, string id, int? state = null)
            => Inspect(w,tables,n,id,state).code;

        internal static (string code,string group,JToken cause) Inspect(NativeWorld w,GameTables tables,int n,string id,int? state)
        {
            if(id==null) return ("unknown",null,null);
            var cache=prepared.GetValue(tables,_=>new Resolved()).Rows;
            if(!cache.TryGetValue(id,out var rows))
            {
                var parts=ReadParts(tables,id);
                if(parts==null) return ("unknown",null,null);
                rows=parts.Properties().Skip(1).ToDictionary(p=>p.Name,p=>
                    tables.Find(p.Name=="technique" ? "methods":"methodsteps",Scalar.Text(p.Value)));
                rows=cache.GetOrAdd(id,rows);
            }
            foreach (var pair in rows)
                if (pair.Value["principle"] is JObject rule && !Principle(w, n, rule)) return ("principle",pair.Key,rule);
            foreach (var pair in rows)
                if (!TechOpen(w,tables,n,pair.Value)) return ("tech",pair.Key,pair.Value);
            if (n >= 0 && w.State["politics"] is JObject politics)
                foreach (var pair in rows)
                {
                    if (pair.Key == "technique" || !(pair.Value["forbiddenBy"] is JArray bans)) continue;
                    foreach (string ban in bans)
                    {
                        var law = tables.Find("laws", ban);
                        int group = Array.IndexOf(Groups, Scalar.Text(law?["group"]));
                        if (group >= 0 && NativeWorld.IntegerAt(w.Column(politics["law"]), n * Groups.Length + group) == Scalar.Integer(law["order"]) - 1)
                            return ("law",pair.Key,law);
                    }
                }
            foreach (var row in rows.Values)
                if (row["gates"] is JArray gates)
                    foreach (var gate in gates)
                    {
                        string group = Scalar.Text(gate["group"]);
                        rows.TryGetValue(group, out var other);
                        if ((Scalar.OptionalInteger(other?[group == "technique" ? "order" : "step"]) ?? 0) < Scalar.Integer(gate["min"]))
                            return ("gate",group,gate);
                    }
            if (state.HasValue && rows.Values.Any(r => Scalar.OptionalFlag(r["river"]) == true)
                && Scalar.OptionalFlag(tables["states"][state.Value]["river"]) != true) return ("river","technique",null);
            return default;
        }
    }
}
