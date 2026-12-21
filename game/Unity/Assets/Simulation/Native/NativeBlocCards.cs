using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeBlocs
    {
        public static JArray Choices(NativeWorld w,JObject card)
        {
            if(Scalar.Text(card["event"])!="BLOC_IMPOSE") return new JArray("C","A","B");
            var choices=new JArray("defer");
            int n=Scalar.Integer(card["nation"]);
            if(w.State["diplo"]?["impose"]?.Any(x=>Scalar.Integer(x["target"])==n)==true)
            {
                var options=NativeImposition.AskOptions(w,n);
                if(Scalar.Flag(options["enact"])) choices.Add("enact");
                if(Scalar.Flag(options["enact_cancel"])) choices.Add("enact_cancel");
            }
            choices.Add("refuse");
            return choices;
        }
        public static bool Stale(NativeWorld w,JObject card)
        {
            int from=Scalar.Integer(card["unit"]["from"]),n=Scalar.Integer(card["nation"]);
            if(Scalar.Text(card["event"])=="BLOC_IMPOSE")
                return w.State["diplo"]?["impose"]?.Any(x=>Scalar.Integer(x["target"])==n&&Scalar.Text(x["stage"])=="ask")!=true;
            bool invite=Scalar.Text(card["event"])=="BLOC_INVITE";
            return Check(w,invite?"inviteToBloc":"askToJoin",from,n,new JObject{[invite?"target":"leader"]=Id(w,n)},NativeData.Tables(w.Data))!=null;
        }
        public static void ApplyCard(NativeWorld w,JArray reasons,JObject scratch,JObject card,string choice)
        {
            if(Stale(w,card)) return;
            int from=Scalar.Integer(card["unit"]["from"]),n=Scalar.Integer(card["nation"]);
            if(Scalar.Text(card["event"])=="BLOC_IMPOSE")
            {
                if(w.State["diplo"]["impose"].Any(x=>Scalar.Integer(x["target"])==n&&Scalar.Integer(x["leader"])==from))
                    NativeImposition.Answer(w,n,choice,reasons,scratch);
                return;
            }
            bool invite=Scalar.Text(card["event"])=="BLOC_INVITE";
            int l=invite?from:n,t=invite?n:from;
            double score=choice=="A"?0:invite?Scalar.Real(Invite(w,l,t)["score"]):Ask(w,l,t);
            Resolve(w,reasons,l,t,invite,choice,score);
        }

        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,GateIndex> GateTables=new();
        sealed class GateIndex
        {
            internal readonly ILookup<string,JObject> Rows;
            internal readonly ILookup<(string,string),JObject> Steps, Fallbacks;
            internal GateIndex(GameTables tables)
            {
                // Alias and retired records resolve old IDs but have no numeric step to rank.
                var steps=tables.Rows("methodsteps").Where(r=>Scalar.Text(r["group"]) is not ("alias" or "retired")).ToArray();
                Rows=tables.Rows("methods").Concat(steps)
                    .Where(x=>x["principle"] is JObject).ToLookup(x=>Scalar.Text(x["building"]));
                if(Rows.Count==0)return;
                Fallbacks=steps.Where(r=>!(r["principle"] is JObject))
                    .OrderByDescending(r=>Scalar.Integer(r["step"]))
                    .ToLookup(r=>(Scalar.Text(r["building"]),Scalar.Text(r["group"])));
                Steps=steps.ToLookup(r=>(Scalar.Text(r["building"]),Scalar.Text(r["group"])));
            }
        }
        public static int PrincipleMethods(NativeWorld w,JArray reasons,JObject scratch)
        {
            var tables=NativeData.Tables(w.Data);
            if(!tables.Has("methods")) return 0;
            var gates=GateTables.GetValue(tables,t=>new GateIndex(t));
            var rows=gates.Rows;
            if(rows.Count==0) return 0;
            var busy=(w.State["sites"] as JArray??new JArray()).Where(s=>s["retool"] is JObject&&Scalar.OptionalFlag(s["done"])!=true&&Scalar.OptionalFlag(s["abandoned"])!=true)
                .Select(s=>Scalar.Integer(s["retool"]["b"])).ToHashSet();
            int moved=0;
            string Mix(JObject p)=>string.Join("+",p.Properties().Skip(1).Where(x=>x.Name=="technique"||
                Scalar.OptionalInteger(tables.Find("methodsteps",Scalar.Text(x.Value))?["step"])>0).Select(x=>Scalar.Text(x.Value)));
            var buildings=(JArray)w.State["buildings"];
            for(int i=0;i<buildings.Count;i++)
            {
                var b=buildings[i];
                string type=Scalar.Text(b["type"]);
                if(!rows.Contains(type)||Scalar.OptionalFlag(b["closed"])==true||Scalar.OptionalFlag(b["plot"])==true||busy.Contains(i)) continue;
                int s=Scalar.Integer(b["state"]),n=At(w,w.State["states"]["nation"],s);
                var p=NativeMethodGates.ReadParts(tables,Scalar.Text(b["method"]));
                if(n<0||p==null) continue;
                bool Open(JObject row)
                {
                    if(!tables.Has("techs")) return true;
                    if(Scalar.OptionalFlag(row["openTech"])==true) return false;
                    if(Scalar.OptionalFlag(row["start"])==true||!(row["needs"] is JArray needs)) return true;
                    var tech=tables["techs"];
                    return needs.Values<string>().All(id=>tech.IndexOf(id)>=0&&w.State["nations"]["tech"] is JObject mark&&
                        At(w,mark,n*tech.Count+tech.IndexOf(id))==1);
                }
                string before=null;
                void Change(string key,JToken value)
                {
                    if(before==null){before=Mix(p);p=(JObject)p.DeepClone();}
                    p[key]=value;
                }
                foreach(var row in rows[type])
                {
                    string group=Scalar.Text(row["group"])??"technique",cur=Scalar.Text(p[group]),replacement=Scalar.Text(row["replaces"]);
                    var pr=row["principle"];
                    bool held=Scalar.OptionalInteger(Active(w,n)?["principles"]?[Scalar.Text(pr["group"])])>=Scalar.Integer(pr["level"]);
                    if(cur==Scalar.Text(row["id"])&&!held)
                    {
                        if(replacement!=null) Change(group,replacement);
                        else
                        {
                            var steps=gates.Steps[(type,group)];
                            var below=gates.Fallbacks[(type,group)]
                                .FirstOrDefault(r=>Scalar.Integer(r["step"])<Scalar.Integer(row["step"])&&Open(r))
                                ??steps.FirstOrDefault(r=>Scalar.Integer(r["step"])==0);
                            Change(group,below?["id"]);
                        }
                    }
                    else if(replacement!=null&&cur==replacement&&held&&Open(row)) Change(group,row["id"]);
                }
                if(before==null)continue;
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
