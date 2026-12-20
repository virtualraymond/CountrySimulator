using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeResearch
    {
        JObject Row(string g, string id) => tables.Find(g=="technique"?"methods":"methodsteps",id);
        int Rank(string g, JObject row) => (int?)row?[g=="technique"?"order":"step"] ?? 0;
        string Id(JObject parts)
        {
            string id=(string)parts["technique"];
            foreach (var p in parts.Properties().Skip(2))
                if (Rank(p.Name,Row(p.Name,(string)p.Value))>0) id+="+"+(string)p.Value;
            return id;
        }
        IEnumerable<JObject> Options(string type, string g)
        {
            if (g=="technique") return tables.Rows("methods").Where(x=>(string)x["building"]==type);
            return tables.Rows("methodsteps").Where(x=>(string)x["building"]==type && (string)x["group"]==g).OrderBy(x=>Rank(g,x));
        }
        bool Open(int n, JObject row)
        {
            if ((bool?)row["openTech"]==true) return false;
            if (row["principle"] is JObject rule && ((int?)principles[n]?[(string)rule["group"]] ?? 0)<(int)rule["level"]) return false;
            return (bool?)row["start"]==true || !(row["needs"] is JArray needs) ||
                needs.All(t=>tables["techs"].IndexOf((string)t) is int i && i>=0 && known[n*nt+i]==1);
        }
        IEnumerable<JToken> Failures(JObject parts)
        {
            foreach (var part in parts.Properties().Skip(1))
                if (Row(part.Name,(string)part.Value)?["gates"] is JArray gates)
                    foreach (var gate in gates)
                    {
                        string g=(string)gate["group"];
                        if (Rank(g,Row(g,(string)parts[g]))<(int)gate["min"]) yield return gate;
                    }
        }
        void Reach(int n, int s, JObject parts, string group)
        {
            for (int i=0; i<6; i++)
            {
                var bad=Failures(parts).ToArray();
                if (bad.Length==0) return;
                foreach (var gate in bad)
                {
                    string g=(string)gate["group"];
                    if (g==group) continue;
                    var up=Options((string)parts["type"],g).FirstOrDefault(x=>Rank(g,x)>=(int)gate["min"] &&
                        Open(n,x) && ((bool?)x["river"]!=true || (bool?)tables["states"][s]["river"]==true));
                    if (up!=null) parts[g]=up["id"];
                }
            }
        }
        JArray Unlock(int n,JToken bd,string[] learned,bool auto)
        {
            var ids=new JArray();
            var parts=NativeMethodGates.Parts(tables,(string)bd["method"]);
            if (parts==null) return ids;
            string current=Id(parts);
            int s=(int)bd["state"];
            foreach (string g in parts.Properties().Skip(1).Select(p=>p.Name).ToArray())
            {
                int rank=Rank(g,Row(g,(string)parts[g]));
                var above=Options((string)parts["type"],g).Where(x=>Rank(g,x)>rank).ToArray();
                if (!above.Any(x=>x["needs"] is JArray needs && needs.Any(t=>learned.Contains((string)t)))) continue;
                IEnumerable<JObject> choices=above.Where(x=>Open(n,x));
                if (auto) choices=choices.OrderByDescending(x=>Rank(g,x));
                foreach (var choice in choices)
                {
                    var attempt=(JObject)parts.DeepClone();
                    attempt[g]=choice["id"];
                    Reach(n,s,attempt,g);
                    string id=Id(attempt);
                    if (NativeMethodGates.MixLock(w,tables,n,id,s)!=null) continue;
                    if (auto) { parts=attempt; break; }
                    if (id!=current && !ids.Values<string>().Contains(id)) ids.Add(id);
                }
            }
            if (auto && Id(parts)!=current) ids.Add(Id(parts));
            return ids;
        }

        void Upgrade(int n,string[] learned)
        {
            var buildings=(JArray)state["buildings"];
            bool Eligible(JToken bd) => owners[(int)bd["state"]]==n && (bool?)bd["closed"]!=true && (bool?)bd["plot"]!=true;
            if (Value("research","autoPM",n)>0)
            {
                var busy=new HashSet<int>();
                foreach (var site in state["sites"] as JArray ?? new JArray())
                    if (site["retool"] is JObject retool && (bool?)site["done"]!=true && (bool?)site["abandoned"]!=true)
                        busy.Add((int)retool["b"]);
                int count=0;
                for (int b=0; b<buildings.Count; b++)
                {
                    var bd=buildings[b];
                    if (!Eligible(bd) || (bool?)bd["bankHeld"]==true || busy.Contains(b)) continue;
                    var ids=Unlock(n,bd,learned,true);
                    if (ids.Count==0) continue;
                    bd["playerMethod"]=true;
                    NativeFirms.SwitchNow(w,reasons,scratch,b,(string)ids[0]);
                    reasons.Add(JObject.FromObject(new { week=Week,kind="invest",actor=new { type="nation",id=Nation(n) },act="retool",
                        target=new {type="building",id=(string)bd["type"]},where=new {state=(int)bd["state"]},amount=0,
                        because=new[]{new {factor="auto_methods",value=1}} }));
                    count++;
                }
                if (count>0) Alert(new {kind="methods-auto",nation=Nation(n),count,techs=learned});
            }
            for (int b=0; b<buildings.Count; b++)
            {
                var bd=buildings[b];
                if (!Eligible(bd) || (bool?)bd["playerMethod"]==true) continue;
                var ids=Unlock(n,bd,learned,false);
                if (ids.Count>0) NativeInvestment.UpgradeOnUnlock(w,reasons,scratch,n,b,ids,"tech_unlock");
            }
        }
    }
}
