using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        public static void LawMethods(NativeWorld w,JArray reasons,JObject scratch,int n) =>
            ApplyMethods(w,reasons,scratch,n,1);

        static void ApplyMethods(NativeWorld w,JArray reasons,JObject scratch,int first,int nations)
        {
            if(w.Data["methods"]==null || w.Data["methodsteps"]==null)return;
            var t=NativeData.Tables(w.Data);
            var steps=t.Rows("methodsteps").ToArray();
            var gated=steps.Where(x=>x["forbiddenBy"] is JArray a && a.Count>0).ToLookup(x=>Scalar.Text(x["building"]));
            if(gated.Count==0)return;
            var busy=(w.State["sites"] as JArray??new JArray()).Where(s=>s["retool"] is JObject &&
                Scalar.OptionalFlag(s["done"])!=true&&Scalar.OptionalFlag(s["abandoned"])!=true).Select(s=>Scalar.Integer(s["retool"]["b"])).ToHashSet();
            var buildings=(JArray)w.State["buildings"];
            var owner=w.Column(w.State["states"]["nation"]);
            var hosts=Enumerable.Range(0,buildings.Count)
                .ToLookup(i=>NativeWorld.IntegerAt(owner,Scalar.Integer(buildings[i]["state"])));
            var alternatives=steps.ToLookup(r=>(Scalar.Text(r["building"]),Scalar.Text(r["group"])));
            var laws=w.Column<byte>(w.State["politics"]["law"]);
            for (int n=first;n<first+nations;n++) Apply(n);

            void Apply(int n)
            {
                bool Forbidden(JObject row)
                {
                    foreach(string id in row["forbiddenBy"] as JArray??new JArray())
                    {
                        var law=t.Find("laws",id);int lg=Array.IndexOf(LawKeys,Scalar.Text(law?["group"]));
                        if(lg>=0&&LawRow(w,lg,laws[n*21+lg])==t["laws"].IndexOf(id))return true;
                    }
                    return false;
                }
                JObject Row(JObject p,string group)=>t.Find(group=="technique"?"methods":"methodsteps",Scalar.Text(p[group]));
                bool Valid(JObject p)
                {
                    foreach(var slot in p.Properties().Skip(1))
                        foreach(var gate in Row(p,slot.Name)["gates"] as JArray??new JArray())
                        {
                            string group=Scalar.Text(gate["group"]);
                            if((Scalar.OptionalInteger(Row(p,group)?[group=="technique"?"order":"step"])??0)<Scalar.Integer(gate["min"]))return false;
                        }
                    return true;
                }
                string Id(JObject p)=>string.Join("+",p.Properties().Skip(1).Where(x=>x.Name=="technique"||Scalar.Integer(Row(p,x.Name)["step"])>0).Select(x=>Scalar.Text(x.Value)));
                string nation=Scalar.Text(t["nations"][n]["id"]);int week=Scalar.Integer(w.State["week"]),count=0;
                foreach(int b in hosts[n])
                {
                    var bd=buildings[b];int state=Scalar.Integer(bd["state"]);string type=Scalar.Text(bd["type"]);
                    if(!gated.Contains(type)||busy.Contains(b)||
                        Scalar.OptionalFlag(bd["closed"])==true||Scalar.OptionalFlag(bd["plot"])==true)continue;
                    var p=NativeMethodGates.Parts(t,Scalar.Text(bd["method"]));if(p==null)continue;
                    bool forced=false;
                    foreach(var key in p.Properties().Skip(2).Select(a=>a.Name).ToArray())
                    {
                        if(!Forbidden(Row(p,key)))continue;
                        foreach(var row in alternatives[(type,key)].OrderBy(r=>Scalar.Integer(r["step"])))
                        {
                            if(Forbidden(row))continue;
                            var candidate=(JObject)p.DeepClone();candidate[key]=row["id"];
                            if(!Valid(candidate))continue;
                            p=candidate;forced=true;break;
                        }
                    }
                    if(forced)
                    {
                        NativeFirms.SwitchNow(w,reasons,scratch,b,Id(p));count++;
                        reasons.Add(new JObject { ["week"]=week, ["kind"]="invest", ["actor"]=new JObject { ["type"]="nation",
                            ["id"]=nation }, ["act"]="retool", ["target"]=new JObject { ["type"]="building", ["id"]=type },
                            ["where"]=new JObject { ["state"]=state }, ["amount"]=0,
                            ["because"]=new JArray { new JObject { ["factor"]="law_forbids", ["value"]=1 } } });
                    }
                    else if(Scalar.OptionalFlag(bd["playerMethod"])!=true&&Scalar.OptionalFlag(bd["bankHeld"])!=true)
                    {
                        var ids=new JArray();
                        foreach(var row in gated[type])
                        {
                            string key=Scalar.Text(row["group"]);
                            if(Scalar.Text(p[key])==Scalar.Text(row["id"]))continue;
                            var candidate=(JObject)p.DeepClone();candidate[key]=row["id"];string id=Id(candidate);
                            if(NativeMethodGates.MixLock(w,t,n,id,state)==null)ids.Add(id);
                        }
                        if(ids.Count>0)NativeInvestment.UpgradeOnUnlock(w,reasons,scratch,n,b,ids,"law_allows",busy);
                    }
                }
                if(count>0)((JArray)w.State["alerts"]).Add(new JObject { ["week"]=week, ["kind"]="methods-law", ["nation"]=nation,
                    ["count"]=count });
            }
        }
    }
}
