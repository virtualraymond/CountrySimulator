using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeResearch
    {
        JObject Row(string g, string id) => tables.Find(g=="technique"?"methods":"methodsteps",id);
        int Rank(string g, JObject row) => Scalar.OptionalInteger(row?[g=="technique"?"order":"step"]) ?? 0;
        string Id(JObject parts)
        {
            string id=Scalar.Text(parts["technique"]);
            foreach (var p in parts.Properties().Skip(2))
                if (Rank(p.Name,Row(p.Name,Scalar.Text(p.Value)))>0) id+="+"+Scalar.Text(p.Value);
            return id;
        }
        IEnumerable<JObject> Options(string type, string g)
        {
            if (g=="technique") return tables.Rows("methods").Where(x=>Scalar.Text(x["building"])==type);
            return tables.Rows("methodsteps").Where(x=>Scalar.Text(x["building"])==type && Scalar.Text(x["group"])==g).OrderBy(x=>Rank(g,x));
        }
        bool Open(int n, JObject row)
        {
            if (Scalar.OptionalFlag(row["openTech"])==true) return false;
            if (row["principle"] is JObject rule && (Scalar.OptionalInteger(principles[n]?[Scalar.Text(rule["group"])]) ?? 0)<Scalar.Integer(rule["level"])) return false;
            return Scalar.OptionalFlag(row["start"])==true || !(row["needs"] is JArray needs) ||
                needs.All(t=>tables["techs"].IndexOf(Scalar.Text(t)) is int i && i>=0 && known[n*nt+i]==1);
        }
        IEnumerable<JToken> Failures(JObject parts)
        {
            foreach (var part in parts.Properties().Skip(1))
                if (Row(part.Name,Scalar.Text(part.Value))?["gates"] is JArray gates)
                    foreach (var gate in gates)
                    {
                        string g=Scalar.Text(gate["group"]);
                        if (Rank(g,Row(g,Scalar.Text(parts[g])))<Scalar.Integer(gate["min"])) yield return gate;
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
                    string g=Scalar.Text(gate["group"]);
                    if (g==group) continue;
                    var up=Options(Scalar.Text(parts["type"]),g).FirstOrDefault(x=>Rank(g,x)>=Scalar.Integer(gate["min"]) &&
                        Open(n,x) && (Scalar.OptionalFlag(x["river"])!=true || Scalar.OptionalFlag(tables["states"][s]["river"])==true));
                    if (up!=null) parts[g]=up["id"];
                }
            }
        }
        JArray Unlock(int n,JToken bd,string[] learned,bool auto)
        {
            var ids=new JArray();
            var parts=NativeMethodGates.Parts(tables,Scalar.Text(bd["method"]));
            if (parts==null) return ids;
            string current=Id(parts);
            int s=Scalar.Integer(bd["state"]);
            foreach (string g in parts.Properties().Skip(1).Select(p=>p.Name).ToArray())
            {
                int rank=Rank(g,Row(g,Scalar.Text(parts[g])));
                var above=Options(Scalar.Text(parts["type"]),g).Where(x=>Rank(g,x)>rank).ToArray();
                if (!above.Any(x=>x["needs"] is JArray needs && needs.Any(t=>learned.Contains(Scalar.Text(t))))) continue;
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
            bool Eligible(JToken bd) => owners[Scalar.Integer(bd["state"])]==n && Scalar.OptionalFlag(bd["closed"])!=true && Scalar.OptionalFlag(bd["plot"])!=true;
            HashSet<int> occupied=null;
            if (Value("research","autoPM",n)>0)
            {
                var busy=occupied=new HashSet<int>();
                foreach (var site in state["sites"] as JArray ?? new JArray())
                    if (site["retool"] is JObject retool && Scalar.OptionalFlag(site["done"])!=true && Scalar.OptionalFlag(site["abandoned"])!=true)
                        busy.Add(Scalar.Integer(retool["b"]));
                int count=0;
                for (int b=0; b<buildings.Count; b++)
                {
                    var bd=buildings[b];
                    if (!Eligible(bd) || Scalar.OptionalFlag(bd["bankHeld"])==true || busy.Contains(b)) continue;
                    var ids=Unlock(n,bd,learned,true);
                    if (ids.Count==0) continue;
                    bd["playerMethod"]=true;
                    NativeFirms.SwitchNow(w,reasons,scratch,b,Scalar.Text(ids[0]));
                    reasons.Add(new JObject { ["week"]=Week, ["kind"]="invest", ["actor"]=new JObject { ["type"]="nation",
                        ["id"]=Nation(n) }, ["act"]="retool", ["target"]=new JObject { ["type"]="building",
                        ["id"]=Scalar.Text(bd["type"]) }, ["where"]=new JObject { ["state"]=Scalar.Integer(bd["state"]) },
                        ["amount"]=0, ["because"]=new JArray { new JObject { ["factor"]="auto_methods", ["value"]=1 } } });
                    count++;
                }
                if (count>0) Alert(new JObject { ["kind"]="methods-auto", ["nation"]=Nation(n), ["count"]=count,
                    ["techs"]=new JArray(learned) });
            }
            for (int b=0; b<buildings.Count; b++)
            {
                var bd=buildings[b];
                if (!Eligible(bd) || Scalar.OptionalFlag(bd["playerMethod"])==true) continue;
                var ids=Unlock(n,bd,learned,false);
                if (ids.Count>0) NativeInvestment.UpgradeOnUnlock(w,reasons,scratch,n,b,ids,"tech_unlock",
                    occupied??=new HashSet<int>(NativeInvestment.Retooling(w)));
            }
        }
    }
}
