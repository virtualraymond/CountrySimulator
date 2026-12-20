using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeBlocs
    {
        public static JArray Choices(NativeWorld w,JObject card)
        {
            if((string)card["event"]!="BLOC_IMPOSE") return new JArray("C","A","B");
            var choices=new JArray("defer");
            int n=(int)card["nation"];
            if(w.State["diplo"]?["impose"]?.Any(x=>(int)x["target"]==n)==true)
            {
                var options=NativeImposition.AskOptions(w,n);
                if((bool)options["enact"]) choices.Add("enact");
                if((bool)options["enact_cancel"]) choices.Add("enact_cancel");
            }
            choices.Add("refuse");
            return choices;
        }
        public static bool Stale(NativeWorld w,JObject card)
        {
            int from=(int)card["unit"]["from"],n=(int)card["nation"];
            if((string)card["event"]=="BLOC_IMPOSE")
                return w.State["diplo"]?["impose"]?.Any(x=>(int)x["target"]==n&&(string)x["stage"]=="ask")!=true;
            bool invite=(string)card["event"]=="BLOC_INVITE";
            return Check(w,invite?"inviteToBloc":"askToJoin",from,n,new JObject{[invite?"target":"leader"]=Id(w,n)},NativeData.Tables(w.Data))!=null;
        }
        public static void ApplyCard(NativeWorld w,JArray reasons,JObject scratch,JObject card,string choice)
        {
            if(Stale(w,card)) return;
            int from=(int)card["unit"]["from"],n=(int)card["nation"];
            if((string)card["event"]=="BLOC_IMPOSE")
            {
                if(w.State["diplo"]["impose"].Any(x=>(int)x["target"]==n&&(int)x["leader"]==from))
                    NativeImposition.Answer(w,n,choice,reasons,scratch);
                return;
            }
            bool invite=(string)card["event"]=="BLOC_INVITE";
            int l=invite?from:n,t=invite?n:from;
            double score=choice=="A"?0:invite?(double)Invite(w,l,t)["score"]:Ask(w,l,t);
            Resolve(w,reasons,l,t,invite,choice,score);
        }

        public static int PrincipleMethods(NativeWorld w,JArray reasons,JObject scratch)
        {
            var tables=NativeData.Tables(w.Data);
            if(!tables.Has("methods")) return 0;
            var rows=tables.Rows("methods").Concat(tables.Rows("methodsteps").Where(x=>(string)x["group"]!="alias"&&(string)x["group"]!="retired"))
                .Where(x=>x["principle"] is JObject).ToLookup(x=>(string)x["building"]);
            if(rows.Count==0) return 0;
            var busy=(w.State["sites"] as JArray??new JArray()).Where(s=>s["retool"] is JObject&&(bool?)s["done"]!=true&&(bool?)s["abandoned"]!=true)
                .Select(s=>(int)s["retool"]["b"]).ToHashSet();
            int moved=0;
            string Mix(JObject p)=>string.Join("+",p.Properties().Skip(1).Where(x=>x.Name=="technique"||
                (int?)tables.Find("methodsteps",(string)x.Value)?["step"]>0).Select(x=>(string)x.Value));
            var buildings=(JArray)w.State["buildings"];
            for(int i=0;i<buildings.Count;i++)
            {
                var b=buildings[i];
                string type=(string)b["type"];
                if(!rows.Contains(type)||(bool?)b["closed"]==true||(bool?)b["plot"]==true||busy.Contains(i)) continue;
                int s=(int)b["state"],n=At(w,w.State["states"]["nation"],s);
                var p=NativeMethodGates.Parts(tables,(string)b["method"]);
                if(n<0||p==null) continue;
                bool Open(JObject row)
                {
                    if(!tables.Has("techs")) return true;
                    if((bool?)row["openTech"]==true) return false;
                    if((bool?)row["start"]==true||!(row["needs"] is JArray needs)) return true;
                    var tech=tables["techs"];
                    return needs.Values<string>().All(id=>tech.IndexOf(id)>=0&&w.State["nations"]["tech"] is JObject mark&&
                        At(w,mark,n*tech.Count+tech.IndexOf(id))==1);
                }
                string before=Mix(p);
                foreach(var row in rows[type])
                {
                    string group=(string)row["group"]??"technique",cur=(string)p[group],replacement=(string)row["replaces"];
                    var pr=row["principle"];
                    bool held=(int?)Active(w,n)?["principles"]?[(string)pr["group"]]>=(int)pr["level"];
                    if(cur==(string)row["id"]&&!held)
                    {
                        if(replacement!=null) p[group]=replacement;
                        else
                        {
                            var steps=tables.Rows("methodsteps").Where(r=>(string)r["building"]==type&&(string)r["group"]==group);
                            var below=steps.Where(r=>!(r["principle"] is JObject)&&(int)r["step"]<(int)row["step"]&&Open(r))
                                .OrderByDescending(r=>(int)r["step"]).FirstOrDefault()??steps.FirstOrDefault(r=>(int)r["step"]==0);
                            p[group]=below?["id"];
                        }
                    }
                    else if(replacement!=null&&cur==replacement&&held&&Open(row)) p[group]=row["id"];
                }
                string id=Mix(p);
                if(id==before||NativeMethodGates.MixLock(w,tables,n,id,s)!=null) continue;
                NativeFirms.SwitchNow(w,reasons,scratch,i,id);
                reasons.Add(new JObject{["week"]=Week(w),["kind"]="invest",["actor"]=Actor(w,n),["act"]="retool",
                    ["target"]=new JObject{["type"]="building",["id"]=type},["where"]=new JObject{["state"]=s},
                    ["amount"]=0,["because"]=new JArray(Factor("principle",1))});
                moved++;
            }
            return moved;
        }
    }
}
