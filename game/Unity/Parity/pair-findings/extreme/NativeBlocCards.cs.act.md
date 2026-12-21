# NativeBlocCards.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeBlocCards.cs`
- JavaScript reference: `worker/blocview.js`
- Model: claude-opus-5-5 (high effort); 8168 tokens in, 12046 out, about $0.27
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

The JavaScript file (`blocview.js`) is a read-only view module. It does not contain the card choice, stale, apply or retool logic that this C# file implements. So every change below keeps the current C# results exactly: the same values, the same row order and tie-breaking, and the same writes to state.

**Changes** (largest expected gain first; all estimates are unmeasured)

1. **Algorithmic / indexing.** When a building falls back to a lower step, the original rescans the whole `methodsteps` table twice and then sorts the result. It now uses a lazily built `(building, group) → rows` dictionary and one linear max-scan. That max-scan keeps the first row with the highest step, which is what a stable `OrderByDescending().FirstOrDefault()` returns. Expected about 10–100× on that branch, depending on table size.
2. **Hoisting invariants.** `Active(w,n)?["principles"]` was called once per method row of a building. It is now called once per building, just before the row loop. Nothing in that loop touches world state. Expected about 2–10× on the row loop, depending on the cost of `Active` and rows per building.
3. **Hot path / allocations.** `Open()` called `tech.IndexOf(id)` twice per needed tech. It is now called once. The `All` lambda, which allocated a closure for every building, is replaced by a loop over the same `Values<string>()` sequence. `tables.Has("techs")` is computed once per call. Expected about 1.5–2× inside `Open`.
4. **Allocations.** `Mix()` used `Properties().Skip().Where().Select()` plus `string.Join`. It now uses one reused `StringBuilder` and a manual loop, with the same predicate order and short-circuiting, and the same empty-string handling for null values. Expected about 2–3× for `Mix` and fewer GC allocations.
5. **Allocations.** In `Choices`, `Stale` and `ApplyCard`, the LINQ `Any` lambdas over `diplo.impose` are replaced by static loops over the same `Children()` enumeration. Predicates are evaluated in the same order. Expected about 1.2–2× on those calls (they are cheap already).

**Risks**

- Change 1 assumes the `methodsteps` table does not change while `PrincipleMethods` runs (for example inside `NativeFirms.SwitchNow`). The original already relies on this, because it builds the `rows` lookup once at the start. If tables can change mid-call, drop the lazy index.
- Change 2 assumes `Active` has no side effects that depend on being called once per row. It reads state that the row loop never modifies. The call is placed where the first row would have made it, so only an exception thrown by `Active` itself could appear slightly earlier; the result is otherwise the same.
- All other changes: none.

```csharp
using System.Collections.Generic;
using System.Linq;
using System.Text;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeBlocs
    {
        static bool AnyTarget(JToken list,int n)
        {
            if(list==null) return false;
            foreach(var x in list.Children()) if(Scalar.Integer(x["target"])==n) return true;
            return false;
        }
        static bool AnyTargetAsk(JToken list,int n)
        {
            if(list==null) return false;
            foreach(var x in list.Children()) if(Scalar.Integer(x["target"])==n&&Scalar.Text(x["stage"])=="ask") return true;
            return false;
        }
        static bool AnyTargetLeader(JToken list,int n,int from)
        {
            foreach(var x in list.Children()) if(Scalar.Integer(x["target"])==n&&Scalar.Integer(x["leader"])==from) return true;
            return false;
        }

        public static JArray Choices(NativeWorld w,JObject card)
        {
            if(Scalar.Text(card["event"])!="BLOC_IMPOSE") return new JArray("C","A","B");
            var choices=new JArray("defer");
            int n=Scalar.Integer(card["nation"]);
            if(AnyTarget(w.State["diplo"]?["impose"],n))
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
                return !AnyTargetAsk(w.State["diplo"]?["impose"],n);
            bool invite=Scalar.Text(card["event"])=="BLOC_INVITE";
            return Check(w,invite?"inviteToBloc":"askToJoin",from,n,new JObject{[invite?"target":"leader"]=Id(w,n)},NativeData.Tables(w.Data))!=null;
        }
        public static void ApplyCard(NativeWorld w,JArray reasons,JObject scratch,JObject card,string choice)
        {
            if(Stale(w,card)) return;
            int from=Scalar.Integer(card["unit"]["from"]),n=Scalar.Integer(card["nation"]);
            if(Scalar.Text(card["event"])=="BLOC_IMPOSE")
            {
                if(AnyTargetLeader(w.State["diplo"]["impose"],n,from))
                    NativeImposition.Answer(w,n,choice,reasons,scratch);
                return;
            }
            bool invite=Scalar.Text(card["event"])=="BLOC_INVITE";
            int l=invite?from:n,t=invite?n:from;
            double score=choice=="A"?0:invite?Scalar.Real(Invite(w,l,t)["score"]):Ask(w,l,t);
            Resolve(w,reasons,l,t,invite,choice,score);
        }

        public static int PrincipleMethods(NativeWorld w,JArray reasons,JObject scratch)
        {
            var tables=NativeData.Tables(w.Data);
            if(!tables.Has("methods")) return 0;
            var rows=tables.Rows("methods").Concat(tables.Rows("methodsteps").Where(x=>Scalar.Text(x["group"])!="alias"&&Scalar.Text(x["group"])!="retired"))
                .Where(x=>x["principle"] is JObject).ToLookup(x=>Scalar.Text(x["building"]));
            if(rows.Count==0) return 0;
            var busy=(w.State["sites"] as JArray??new JArray()).Where(s=>s["retool"] is JObject&&Scalar.OptionalFlag(s["done"])!=true&&Scalar.OptionalFlag(s["abandoned"])!=true)
                .Select(s=>Scalar.Integer(s["retool"]["b"])).ToHashSet();
            int moved=0;
            bool hasTech=tables.Has("techs");
            Dictionary<(string,string),List<JObject>> stepIndex=null;
            var sb=new StringBuilder();
            string Mix(JObject p)
            {
                sb.Clear();
                bool first=true,any=false;
                foreach(var x in p.Properties())
                {
                    if(first){first=false;continue;}
                    if(x.Name=="technique"||Scalar.OptionalInteger(tables.Find("methodsteps",Scalar.Text(x.Value))?["step"])>0)
                    {
                        if(any) sb.Append('+');
                        sb.Append(Scalar.Text(x.Value));
                        any=true;
                    }
                }
                return sb.ToString();
            }
            var buildings=(JArray)w.State["buildings"];
            for(int i=0;i<buildings.Count;i++)
            {
                var b=buildings[i];
                string type=Scalar.Text(b["type"]);
                if(!rows.Contains(type)||Scalar.OptionalFlag(b["closed"])==true||Scalar.OptionalFlag(b["plot"])==true||busy.Contains(i)) continue;
                int s=Scalar.Integer(b["state"]),n=At(w,w.State["states"]["nation"],s);
                var p=NativeMethodGates.Parts(tables,Scalar.Text(b["method"]));
                if(n<0||p==null) continue;
                bool Open(JObject row)
                {
                    if(!hasTech) return true;
                    if(Scalar.OptionalFlag(row["openTech"])==true) return false;
                    if(Scalar.OptionalFlag(row["start"])==true||!(row["needs"] is JArray needs)) return true;
                    var tech=tables["techs"];
                    foreach(var id in needs.Values<string>())
                    {
                        int k=tech.IndexOf(id);
                        if(!(k>=0&&w.State["nations"]["tech"] is JObject mark&&At(w,mark,n*tech.Count+k)==1)) return false;
                    }
                    return true;
                }
                string before=Mix(p);
                var prin=Active(w,n)?["principles"];
                foreach(var row in rows[type])
                {
                    string group=Scalar.Text(row["group"])??"technique",cur=Scalar.Text(p[group]),replacement=Scalar.Text(row["replaces"]);
                    var pr=row["principle"];
                    bool held=Scalar.OptionalInteger(prin?[Scalar.Text(pr["group"])])>=Scalar.Integer(pr["level"]);
                    if(cur==Scalar.Text(row["id"])&&!held)
                    {
                        if(replacement!=null) p[group]=replacement;
                        else
                        {
                            if(stepIndex==null)
                            {
                                stepIndex=new Dictionary<(string,string),List<JObject>>();
                                foreach(JObject r in tables.Rows("methodsteps"))
                                {
                                    var key=(Scalar.Text(r["building"]),Scalar.Text(r["group"]));
                                    if(!stepIndex.TryGetValue(key,out var list)) stepIndex[key]=list=new List<JObject>();
                                    list.Add(r);
                                }
                            }
                            JObject below=null;
                            if(stepIndex.TryGetValue((type,group),out var steps))
                            {
                                int rowStep=Scalar.Integer(row["step"]),best=0;
                                for(int k=0;k<steps.Count;k++)
                                {
                                    var r=steps[k];
                                    if(r["principle"] is JObject) continue;
                                    int st=Scalar.Integer(r["step"]);
                                    if(st<rowStep&&Open(r)&&(below==null||st>best)){below=r;best=st;}
                                }
                                if(below==null)
                                    for(int k=0;k<steps.Count;k++)
                                        if(Scalar.Integer(steps[k]["step"])==0){below=steps[k];break;}
                            }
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
```