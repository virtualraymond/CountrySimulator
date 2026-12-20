# NativeMethodGates.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeMethodGates.cs`
- JavaScript reference: `core/politics/consts.js`
- Model: claude-opus-5-5 (high effort); 18442 tokens in, 14616 out, about $0.37
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Allocations / hot path in `Principle`.** The LINQ `FirstOrDefault` call with a capturing lambda is gone. That call allocated a closure, a delegate and a boxed enumerator, and ran an interface-dispatched scan, on every call. When `blocs` is a `JArray` it is now scanned by index with no allocations. The LINQ fallback is kept in a separate method, so its closure is only allocated on that path. Estimated 2–4× faster per principle check (unmeasured).
2. **Algorithmic / hoisting in `Inspect`.** The diplo/union/leader/bloc lookup depends only on `(w, n)`, so it now runs once per `Inspect` call instead of once per principle requirement. Nothing between the checks mutates state, so the result is identical, and the first check still raises any exception at the same point. Gain is about k× on the principle phase for k principle parts (unmeasured).
3. **Caching (lookup of the per-tables cache).** A `[ThreadStatic]` last-`GameTables` → `Resolved` memo skips the `ConditionalWeakTable` lookup, which takes a lock on Unity/Mono. Estimated 10–30% on cheap `Inspect` calls (unmeasured).
4. **Data layout: principle rules pre-resolved.** `Scalar.Text(rule["group"])` and `Scalar.Integer(rule["level"])` are computed once when `Requirements` is built. If that throws, the row is marked not ready and falls back to the original per-call evaluation, so exceptions still surface exactly where they did. Estimated 1.2–1.5× on each principle comparison (unmeasured).
5. **Allocations in `TechOpen`.** `foreach (string tech in needs)` over a `JArray` allocated an interface enumerator. It is now an indexed loop using the same explicit `(string)` conversion. Small gain, roughly 5–15% of `TechOpen` (unmeasured).
6. **Hot path in the `Inspect` loops.** The loops now index arrays that are read once into locals, so the fields are not re-read. Negligible gain, under 5% (unmeasured).

## Risks

- **Change 3:** the thread-static memo keeps a strong reference to the most recently used `GameTables` per thread until another tables instance is used on that thread. This affects memory lifetime only, not results.
- **Change 2:** this assumes `w.Column<sbyte>` and the `Scalar.*` helpers have no side effects. The original code relies on the same assumption, since it called them repeatedly with identical results. No behavioural change is expected.
- **Not done:** caching tech indices or decoded `StepOpen` rows by row identity, or memoising `techs.IndexOf`. Doing this safely needs knowledge of whether `GameTables.IndexOf` is already a hash lookup, and a guarantee that rows passed to `StepOpen` are immutable table rows. That would have to be confirmed in `GameTables`/callers first.

```csharp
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
        public static JObject Parts(GameTables tables, string id) =>
            ProductionMethods.Shared(tables).Parts(id);

        internal static JObject ReadParts(GameTables tables,string id) =>
            ProductionMethods.Shared(tables).ReadParts(id);

        sealed class Resolved
        {
            public readonly ConcurrentDictionary<string,Requirements> Rows=new();
        }
        static readonly ConditionalWeakTable<GameTables,Resolved> prepared=new();

        // Per-thread memo of the last tables -> cache pair (skips the ConditionalWeakTable lookup/lock).
        [ThreadStatic] static GameTables lastTables;
        [ThreadStatic] static Resolved lastResolved;

        static Resolved For(GameTables tables)
        {
            var r=lastResolved;
            if(r!=null && ReferenceEquals(tables,lastTables))return r;
            r=prepared.GetValue(tables,_=>new Resolved());
            lastTables=tables;
            lastResolved=r;
            return r;
        }

        // Dense order in politics.law (core/politics/consts.js).
        static readonly string[] Groups = {
            "economic_system", "tariff", "monetary_standard", "banking", "working_hours",
            "combination", "poor_relief", "land_reform", "immigration", "education", "press",
            "public_spending", "factory_smoke", "franchise", "patents", "housing", "health_system",
            "bureaucracy", "church_and_state", "policing", "internal_security"
        };

        // Resolves the nation's bloc. Returns false where the original Principle returned false early.
        static bool ResolveBloc(NativeWorld w, int n, out JToken bloc)
        {
            bloc = null;
            if (!(w.State["diplo"] is JObject d) || !(d["union"] is JObject union)) return false;
            int leader = w.Column<sbyte>(union)[n];
            if (leader < 0) return false;
            var blocs = d["blocs"];
            if (blocs is JArray list)
            {
                for (int i = 0; i < list.Count; i++)
                {
                    JToken b = list[i];
                    if (Scalar.Integer(b["leader"]) == leader) { bloc = b; return true; }
                }
                return true;
            }
            bloc = FindBlocSlow(blocs, leader);
            return true;
        }

        // Original LINQ path for non-array (or null) blocs; kept separate so the closure is only allocated here.
        static JToken FindBlocSlow(JToken blocs, int leader) =>
            blocs.FirstOrDefault(b => Scalar.Integer(b["leader"]) == leader);

        static bool Meets(JToken bloc, JObject rule) =>
            Scalar.OptionalInteger(bloc?["principles"]?[Scalar.Text(rule["group"])]) >= Scalar.Integer(rule["level"]);

        static bool Principle(NativeWorld w, int n, JObject rule)
        {
            if (!ResolveBloc(w, n, out var bloc)) return false;
            return Meets(bloc, rule);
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
            for (int i = 0; i < needs.Count; i++)
            {
                string tech = (string)needs[i];
                int index = techs.IndexOf(tech);
                if (index < 0 || known == null || known[n * techs.Count + index] != 1) return false;
            }
            return true;
        }

        public static string MixLock(NativeWorld w, GameTables tables, int n, string id, int? state = null)
            => Inspect(w,tables,n,id,state).code;

        sealed class PrincipleTest
        {
            internal readonly string Part;
            internal readonly JObject Rule;
            readonly bool ready;
            readonly string group;
            readonly int level;

            internal PrincipleTest(string part, JObject rule)
            {
                Part = part;
                Rule = rule;
                try
                {
                    group = Scalar.Text(rule["group"]);
                    level = Scalar.Integer(rule["level"]);
                    ready = true;
                }
                catch (Exception)
                {
                    // Fall back to per-call evaluation so any error surfaces exactly as before.
                    ready = false;
                }
            }

            internal bool Meets(JToken bloc)
            {
                if (!ready) return NativeMethodGates.Meets(bloc, Rule);
                return Scalar.OptionalInteger(bloc?["principles"]?[group]) >= level;
            }
        }

        // Only table-derived requirements are shared. Nation, bloc, law and
        // river values are read at evaluation time, including after a reform.
        sealed class Requirements
        {
            internal readonly PrincipleTest[] Principles;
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
                Principles=new PrincipleTest[principles.Count];
                for(int i=0;i<principles.Count;i++)Principles[i]=new PrincipleTest(principles[i].Item1,principles[i].Item2);
                Technologies=tech.ToArray();
                Bans=bans.ToArray();
            }
        }

        internal static (string code,string group,JToken cause) Inspect(NativeWorld w,GameTables tables,int n,string id,int? state)
        {
            if(id==null)return ("unknown",null,null);
            var cache=For(tables).Rows;
            if(!cache.TryGetValue(id,out var requirements))
            {
                var parts=ReadParts(tables,id);
                if(parts==null)return ("unknown",null,null);
                requirements=cache.GetOrAdd(id,new Requirements(tables,parts));
            }
            var principles=requirements.Principles;
            if(principles.Length>0)
            {
                // The bloc depends only on (w, n): resolve once for all principle parts.
                bool open=ResolveBloc(w,n,out var bloc);
                for(int i=0;i<principles.Length;i++)
                {
                    var test=principles[i];
                    if(!open || !test.Meets(bloc))return ("principle",test.Part,test.Rule);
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