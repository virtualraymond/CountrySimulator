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
            public readonly ConcurrentDictionary<string,Requirements> Rows=new();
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
            var cache=prepared.GetValue(tables,_=>new Resolved()).Rows;
            if(!cache.TryGetValue(id,out var requirements))
            {
                var parts=ReadParts(tables,id);
                if(parts==null)return ("unknown",null,null);
                requirements=cache.GetOrAdd(id,new Requirements(tables,parts));
            }
            foreach(var test in requirements.Principles)
                if(!Principle(w,n,test.Rule))return ("principle",test.Part,test.Rule);
            if(requirements.Technologies.Length>0)
            {
                var known=w.State["nations"]?["tech"] is JObject marker?w.Column<byte>(marker):null;
                foreach(var test in requirements.Technologies)
                    if(test.Tech<0 || known==null || known[n*requirements.Width+test.Tech]!=1)
                        return ("tech",test.Part,test.Row);
            }
            if(n>=0 && requirements.Bans.Length>0 && w.State["politics"] is JObject politics)
            {
                var laws=w.Column(politics["law"]);
                foreach(var ban in requirements.Bans)
                    if(NativeWorld.IntegerAt(laws,n*Groups.Length+ban.Group)==ban.Level)return ("law",ban.Part,ban.Law);
            }
            if(requirements.LockedGate!=null)return ("gate",requirements.LockedGroup,requirements.LockedGate);
            if(state.HasValue && requirements.River && Scalar.OptionalFlag(tables["states"][state.Value]["river"])!=true)
                return ("river","technique",null);
            return default;
        }
    }
}
