# NativeMethodGates.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeMethodGates.cs`
- JavaScript reference: `core/research/gates.js`
- Model: claude-opus-5-5 (high effort); 7846 tokens in, 9610 out, about $0.22
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Principle gate: one bloc lookup per `Inspect`, and no LINQ or closure.** *Areas: hot-path restructuring, allocations.*
   - Before, every principle check re-read `State["diplo"]`, `["union"]` and the union column.
   - It then ran `blocs.FirstOrDefault(b => …)`, which allocates a closure and an enumerator on each call.
   - Now the active bloc is resolved once per `Inspect` call and shared by all of that mix's principle rules. For a `JArray` of blocs the lookup is an indexed `for` loop.
   - `StepOpen` uses the same allocation-free lookup.
   - Expected speedup (unmeasured): about 2–5× for the principle phase of principle-gated mixes, and no garbage-collector work per call.
2. **Fast path for the per-tables cache.** *Area: caching.*
   - `ConditionalWeakTable.GetValue` takes a lock on Mono/Unity.
   - The last `(tables → Resolved)` pair is now kept in a weak-referenced holder, read with a volatile read, and checked by reference. The table is consulted only when the `tables` instance changes.
   - Expected speedup (unmeasured): about 10–30% of fixed `Inspect` overhead for ungated mixes, which are the common case.
3. **Minor tidy-ups.** *Area: hot path.*
   - `requirements` arrays are hoisted into locals.
   - The tech column is resolved only when there are tech requirements, as before.
   - Expected speedup (unmeasured): under 5%.

Considered but left out:
- **Caching "unknown id" results.** This would avoid repeated `ReadParts` calls for unknown ids. It depends on how `ProductionMethods` behaves, and that is not visible in this file.
- **Caching tech indices per row in `TechOpen`.** Rows passed to `StepOpen` may not come from `tables`. `IndexOf` is likely already a hashed lookup.

## Risks
none
- Non-`JArray` `blocs` values, including `null`, fall back to the original `FirstOrDefault` call, so the exceptions are unchanged.
- The bloc is still found by evaluating each `Scalar.Integer(b["leader"])` in the original order.
- Each rule's `group` and `level` are evaluated with the original null-conditional short-circuiting.
- Hoisting the bloc lookup is equivalent: within one call no state changes, and the first failing principle returns, just as before.

```csharp
using System;
using System.Linq;
using System.Collections.Generic;
using System.Collections.Concurrent;
using System.Runtime.CompilerServices;
using System.Threading;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class NativeMethodGates
    {
        public static JObject Parts(GameTables tables, string id) =>
            ProductionMethods.Shared(tables).Parts(id);

        internal static JObject ReadParts(GameTables tables,string id) =>
            ProductionMethods.Shared(tables).ReadParts(id);

        sealed class Resolved
        {
            public readonly ConcurrentDictionary<string,Requirements> Rows=new();
        }
        static readonly ConditionalWeakTable<GameTables,Resolved> prepared=new();

        // Last (tables -> Resolved) hit; avoids the ConditionalWeakTable lock on the hot path.
        sealed class LastHit
        {
            internal readonly WeakReference<GameTables> Tables;
            internal readonly Resolved Value;
            internal LastHit(GameTables tables,Resolved value)
            {
                Tables=new WeakReference<GameTables>(tables);
                Value=value;
            }
        }
        static LastHit last;

        static Resolved ResolvedFor(GameTables tables)
        {
            var hit=Volatile.Read(ref last);
            if(hit!=null && tables!=null && hit.Tables.TryGetTarget(out var known) && ReferenceEquals(known,tables))
                return hit.Value;
            var value=prepared.GetValue(tables,_=>new Resolved());
            Volatile.Write(ref last,new LastHit(tables,value));
            return value;
        }

        // Dense order in politics.law (core/politics/consts.js).
        static readonly string[] Groups = {
            "economic_system", "tariff", "monetary_standard", "banking", "working_hours",
            "combination", "poor_relief", "land_reform", "immigration", "education", "press",
            "public_spending", "factory_smoke", "franchise", "patents", "housing", "health_system",
            "bureaucracy", "church_and_state", "policing", "internal_security"
        };

        // false: no diplo/union or no active leader (every principle fails). true: bloc found or null.
        static bool ActiveBloc(NativeWorld w, int n, out JToken bloc)
        {
            bloc = null;
            if (!(w.State["diplo"] is JObject d) || !(d["union"] is JObject union)) return false;
            int leader = w.Column<sbyte>(union)[n];
            if (leader < 0) return false;
            bloc = FindBloc(d["blocs"], leader);
            return true;
        }

        static JToken FindBloc(JToken blocs, int leader)
        {
            if (blocs is JArray array)
            {
                for (int i = 0; i < array.Count; i++)
                {
                    var b = array[i];
                    if (Scalar.Integer(b["leader"]) == leader) return b;
                }
                return null;
            }
            // Non-array (or null) blocs: keep the original semantics, including its exceptions.
            return blocs.FirstOrDefault(b => Scalar.Integer(b["leader"]) == leader);
        }

        static bool Held(JToken bloc, JObject rule) =>
            Scalar.OptionalInteger(bloc?["principles"]?[Scalar.Text(rule["group"])]) >= Scalar.Integer(rule["level"]);

        static bool Principle(NativeWorld w, int n, JObject rule) =>
            ActiveBloc(w, n, out var bloc) && Held(bloc, rule);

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

        // Only table-derived requirements are shared. Nation, bloc, law and
        // river values are read at evaluation time, including after a reform.
        sealed class Requirements
        {
            internal readonly (string Part,JObject Rule)[] Principles;
            internal readonly (string Part,JObject Row,int Tech)[] Technologies;
            internal readonly (string Part,JObject Law,int Group,int Level)[] Bans;
            internal readonly int Width;
            internal readonly string LockedGroup;
            internal readonly JToken LockedGate;
            internal readonly bool River;

            internal Requirements(GameTables tables,JObject parts)
            {
                var rows=parts.Properties().Skip(1).ToDictionary(p=>p.Name,p=>
                    tables.Find(p.Name=="technique"?"methods":"methodsteps",Scalar.Text(p.Value)));
                var principles=new List<(string,JObject)>();
                var tech=new List<(string,JObject,int)>();
                var bans=new List<(string,JObject,int,int)>();
                bool hasTech=tables.Has("techs");
                Width=hasTech?tables["techs"].Count:0;
                foreach(var pair in rows)
                {
                    var row=pair.Value;
                    if(row["principle"] is JObject rule)principles.Add((pair.Key,rule));
                    if(hasTech)
                    {
                        if(Scalar.OptionalFlag(row["openTech"])==true)tech.Add((pair.Key,row,-1));
                        else if(Scalar.OptionalFlag(row["start"])!=true && row["needs"] is JArray needs)
                            foreach(string id in needs)tech.Add((pair.Key,row,tables["techs"].IndexOf(id)));
                    }
                    if(pair.Key!="technique" && row["forbiddenBy"] is JArray laws && tables.Has("laws"))
                        foreach(string id in laws)
                        {
                            var law=tables.Find("laws",id);
                            int group=Array.IndexOf(Groups,Scalar.Text(law?["group"]));
                            if(group>=0)bans.Add((pair.Key,law,group,Scalar.Integer(law["order"])-1));
                        }
                    if(Scalar.OptionalFlag(row["river"])==true)River=true;
                    if(LockedGate==null && row["gates"] is JArray gates)
                        foreach(var gate in gates)
                        {
                            string group=Scalar.Text(gate["group"]);
                            rows.TryGetValue(group,out var other);
                            if((Scalar.OptionalInteger(other?[group=="technique"?"order":"step"])??0)>=Scalar.Integer(gate["min"]))continue;
                            LockedGroup=group;
                            LockedGate=gate;
                            break;
                        }
                }
                Principles=principles.ToArray();
                Technologies=tech.ToArray();
                Bans=bans.ToArray();
            }
        }

        internal static (string code,string group,JToken cause) Inspect(NativeWorld w,GameTables tables,int n,string id,int? state)
        {
            if(id==null)return ("unknown",null,null);
            var cache=ResolvedFor(tables).Rows;
            if(!cache.TryGetValue(id,out var requirements))
            {
                var parts=ReadParts(tables,id);
                if(parts==null)return ("unknown",null,null);
                requirements=cache.GetOrAdd(id,new Requirements(tables,parts));
            }

            var principles=requirements.Principles;
            if(principles.Length>0)
            {
                // The bloc depends only on (w, n): resolve it once for every rule.
                bool active=ActiveBloc(w,n,out var bloc);
                for(int i=0;i<principles.Length;i++)
                {
                    var test=principles[i];
                    if(!active || !Held(bloc,test.Rule))return ("principle",test.Part,test.Rule);
                }
            }

            var technologies=requirements.Technologies;
            if(technologies.Length>0)
            {
                var known=w.State["nations"]?["tech"] is JObject marker?w.Column<byte>(marker):null;
                int baseIndex=n*requirements.Width;
                for(int i=0;i<technologies.Length;i++)
                {
                    var test=technologies[i];
                    if(test.Tech<0 || known==null || known[baseIndex+test.Tech]!=1)
                        return ("tech",test.Part,test.Row);
                }
            }

            var bans=requirements.Bans;
            if(n>=0 && bans.Length>0 && w.State["politics"] is JObject politics)
            {
                var laws=w.Column(politics["law"]);
                int baseIndex=n*Groups.Length;
                for(int i=0;i<bans.Length;i++)
                {
                    var ban=bans[i];
                    if(NativeWorld.IntegerAt(laws,baseIndex+ban.Group)==ban.Level)return ("law",ban.Part,ban.Law);
                }
            }
            if(requirements.LockedGate!=null)return ("gate",requirements.LockedGroup,requirements.LockedGate);
            if(state.HasValue && requirements.River && Scalar.OptionalFlag(tables["states"][state.Value]["river"])!=true)
                return ("river","technique",null);
            return default;
        }
    }
}
```