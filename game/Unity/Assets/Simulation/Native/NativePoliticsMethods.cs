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
            var gated=steps.Where(x=>x["forbiddenBy"] is JArray a && a.Count>0).ToLookup(x=>(string)x["building"]);
            if(gated.Count==0)return;
            var busy=(w.State["sites"] as JArray??new JArray()).Where(s=>s["retool"] is JObject &&
                (bool?)s["done"]!=true&&(bool?)s["abandoned"]!=true).Select(s=>(int)s["retool"]["b"]).ToHashSet();
            var buildings=(JArray)w.State["buildings"];
            var owner=w.Column(w.State["states"]["nation"]);
            var hosts=Enumerable.Range(0,buildings.Count)
                .ToLookup(i=>NativeWorld.IntegerAt(owner,(int)buildings[i]["state"]));
            var alternatives=steps.ToLookup(r=>((string)r["building"],(string)r["group"]));
            var laws=w.Column<byte>(w.State["politics"]["law"]);
            for (int n=first;n<first+nations;n++) Apply(n);

            void Apply(int n)
            {
                bool Forbidden(JObject row)
                {
                    foreach(string id in row["forbiddenBy"] as JArray??new JArray())
                    {
                        var law=t.Find("laws",id);int lg=Array.IndexOf(LawKeys,(string)law?["group"]);
                        if(lg>=0&&LawRow(w,lg,laws[n*21+lg])==t["laws"].IndexOf(id))return true;
                    }
                    return false;
                }
                JObject Row(JObject p,string group)=>t.Find(group=="technique"?"methods":"methodsteps",(string)p[group]);
                bool Valid(JObject p)
                {
                    foreach(var slot in p.Properties().Skip(1))
                        foreach(var gate in Row(p,slot.Name)["gates"] as JArray??new JArray())
                        {
                            string group=(string)gate["group"];
                            if(((int?)Row(p,group)?[group=="technique"?"order":"step"]??0)<(int)gate["min"])return false;
                        }
                    return true;
                }
                string Id(JObject p)=>string.Join("+",p.Properties().Skip(1).Where(x=>x.Name=="technique"||(int)Row(p,x.Name)["step"]>0).Select(x=>(string)x.Value));
                string nation=(string)t["nations"][n]["id"];int week=(int)w.State["week"],count=0;
                foreach(int b in hosts[n])
                {
                    var bd=buildings[b];int state=(int)bd["state"];string type=(string)bd["type"];
                    if(!gated.Contains(type)||busy.Contains(b)||
                        (bool?)bd["closed"]==true||(bool?)bd["plot"]==true)continue;
                    var p=NativeMethodGates.Parts(t,(string)bd["method"]);if(p==null)continue;
                    bool forced=false;
                    foreach(var key in p.Properties().Skip(2).Select(a=>a.Name).ToArray())
                    {
                        if(!Forbidden(Row(p,key)))continue;
                        foreach(var row in alternatives[(type,key)].OrderBy(r=>(int)r["step"]))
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
                        reasons.Add(JObject.FromObject(new{week,kind="invest",actor=new{type="nation",id=nation},act="retool",
                            target=new{type="building",id=type},where=new{state},amount=0,because=new[]{new{factor="law_forbids",value=1}}}));
                    }
                    else if((bool?)bd["playerMethod"]!=true&&(bool?)bd["bankHeld"]!=true)
                    {
                        var ids=new JArray();
                        foreach(var row in gated[type])
                        {
                            string key=(string)row["group"];
                            if((string)p[key]==(string)row["id"])continue;
                            var candidate=(JObject)p.DeepClone();candidate[key]=row["id"];string id=Id(candidate);
                            if(NativeMethodGates.MixLock(w,t,n,id,state)==null)ids.Add(id);
                        }
                        if(ids.Count>0)NativeInvestment.UpgradeOnUnlock(w,reasons,scratch,n,b,ids,"law_allows");
                    }
                }
                if(count>0)((JArray)w.State["alerts"]).Add(JObject.FromObject(new{week,kind="methods-law",nation,count}));
            }
        }
    }
}
