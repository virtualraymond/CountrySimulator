# NativePoliticsMethods.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePoliticsMethods.cs`
- JavaScript reference: `core/pm.js`
- Model: claude-opus-5-5 (high effort); 11033 tokens in, 17579 out, about $0.40
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Allocations and hot-path restructuring: no more `DeepClone` per candidate mix.** In the non-forced branch, every gated step row used to clone the whole parts `JObject` just to build one id string. In the forced branch, every alternative was cloned before it was validated. Now `MixId` and `Valid` read the parts record with a single (key, value) override in place, and walk properties exactly as the clone would expose them: an existing key is replaced in place, a missing key is appended last, and the first property is skipped. A clone is made only when a forced alternative is accepted, so `p` gets the same object shape as before. Estimated 3–10× on the per-building candidate loop (unmeasured).
2. **Allocations: `Id` without LINQ.** The `Properties().Skip().Where().Select()` chain plus `string.Join` is replaced by a linked-sibling walk (`First`/`Next`) and one reused `StringBuilder`. Separators are placed exactly as `string.Join` places them, and null text appends nothing, as before. Estimated 2–3× per id built (unmeasured).
3. **Caching and indexes: law-group cache in `Forbidden`.** `t.Find("laws", id)`, `Scalar.Text` and `Array.IndexOf(LawKeys, …)` depend only on the tables, so they are computed once per law id per call. `LawRow` and `t["laws"].IndexOf` are still evaluated live, in the original order. The `new JArray()` fallback and the enumerator are gone, replaced by indexed access. Estimated 2–4× per `Forbidden` call (unmeasured).
4. **Caching: sorted alternatives per (type, group).** `OrderBy(step)` used to rebuild its sort buffer and re-parse every step for every forbidden key of every building. It now runs once per key per call. The sort is the same stable sort, and all keys are evaluated at first use, just as `OrderBy` evaluated them on its first `MoveNext`. Estimated 1.5–3× on the forced path (unmeasured).
5. **Data layout and allocations: host lists instead of `Enumerable.Range().ToLookup()`.** All buildings are still evaluated in index order, so any errors surface identically. Only the nations in range are kept, in ascending building order, matching the lookup's element order. Estimated 1.3–2× on setup (unmeasured).
6. **Allocations: busy set and key list.** The busy set is built with a plain loop, which removes LINQ, the closures and the fallback `new JArray()`. The forced-key snapshot uses one reused list instead of `Skip(2).Select().ToArray()` per building. Estimated 1.1–1.3× overall (unmeasured).

## Risks

- **None for the changes made.** Values, iteration order, call order of `SwitchNow` / `UpgradeOnUnlock` / `MixLock`, saved output and exception points are unchanged. A null `row["id"]` is represented by a JSON null value, which is exactly what `candidate[key] = null` stores.
- **Left out: memoising `Forbidden(row)` per nation.** It would be a larger gain, but it assumes `LawRow` and the law column do not change during `SwitchNow` / `UpgradeOnUnlock`. That is not provable from this file.
- **Left out: caching `t["laws"].IndexOf(id)`.** Its return type and cost are not visible here.
- **Left out: caching `gated` / `alternatives` / `busy` across calls.** That needs a table-version hook in `NativeData` (another file).

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        public static void LawMethods(NativeWorld w,JArray reasons,JObject scratch,int n) =>
            ApplyMethods(w,reasons,scratch,n,1);

        // Stand-in for what `candidate[key]=null` stores (a JSON null value); only ever read, never attached to a container.
        static readonly JValue MethodsNullValue=JValue.CreateNull();

        static void ApplyMethods(NativeWorld w,JArray reasons,JObject scratch,int first,int nations)
        {
            if(w.Data["methods"]==null || w.Data["methodsteps"]==null)return;
            var t=NativeData.Tables(w.Data);
            var steps=t.Rows("methodsteps").ToArray();
            var gated=steps.Where(x=>x["forbiddenBy"] is JArray a && a.Count>0).ToLookup(x=>Scalar.Text(x["building"]));
            if(gated.Count==0)return;

            var busy=new HashSet<int>();
            if(w.State["sites"] is JArray sites)
            {
                for(int i=0;i<sites.Count;i++)
                {
                    var s=sites[i];
                    if(s["retool"] is JObject&&Scalar.OptionalFlag(s["done"])!=true&&Scalar.OptionalFlag(s["abandoned"])!=true)
                        busy.Add(Scalar.Integer(s["retool"]["b"]));
                }
            }

            var buildings=(JArray)w.State["buildings"];
            var owner=w.Column(w.State["states"]["nation"]);
            var hostLists=new List<int>[nations];
            int last=first+nations;
            for(int i=0;i<buildings.Count;i++)
            {
                var o=NativeWorld.IntegerAt(owner,Scalar.Integer(buildings[i]["state"]));
                if(o>=first&&o<last)
                {
                    var list=hostLists[o-first];
                    if(list==null){list=new List<int>();hostLists[o-first]=list;}
                    list.Add(i);
                }
            }

            var alternatives=steps.ToLookup(r=>(Scalar.Text(r["building"]),Scalar.Text(r["group"])));
            var laws=w.Column<byte>(w.State["politics"]["law"]);

            var sortedAlternatives=new Dictionary<(string,string),JObject[]>();
            var lawGroups=new Dictionary<string,int>();
            var keyNames=new List<string>();
            var sb=new StringBuilder();

            for (int n=first;n<last;n++) Apply(n);

            int LawGroupOf(string id)
            {
                if(id==null)
                {
                    var l0=t.Find("laws",id);
                    return Array.IndexOf(LawKeys,Scalar.Text(l0?["group"]));
                }
                if(!lawGroups.TryGetValue(id,out int lg))
                {
                    var law=t.Find("laws",id);
                    lg=Array.IndexOf(LawKeys,Scalar.Text(law?["group"]));
                    lawGroups[id]=lg;
                }
                return lg;
            }

            JObject[] SortedAlternatives(string type,string key)
            {
                var k=(type,key);
                if(!sortedAlternatives.TryGetValue(k,out var arr))
                {
                    arr=alternatives[k].OrderBy(r=>Scalar.Integer(r["step"])).ToArray();
                    sortedAlternatives[k]=arr;
                }
                return arr;
            }

            // Row of `group` in parts p, as if p[key] were ov (key==null: no override).
            JObject RowOf(JObject p,string group,string key,JToken ov)=>
                t.Find(group=="technique"?"methods":"methodsteps",Scalar.Text(key!=null&&group==key?ov:p[group]));

            bool SlotValid(JObject p,string slot,string key,JToken ov)
            {
                if(!(RowOf(p,slot,key,ov)["gates"] is JArray gates))return true;
                for(int g=0;g<gates.Count;g++)
                {
                    var gate=gates[g];
                    string group=Scalar.Text(gate["group"]);
                    if((Scalar.OptionalInteger(RowOf(p,group,key,ov)?[group=="technique"?"order":"step"])??0)<Scalar.Integer(gate["min"]))return false;
                }
                return true;
            }

            // Valid(candidate) where candidate = p with [key]=ov (an existing key keeps its place, a new key goes last).
            bool Valid(JObject p,string key,JToken ov)
            {
                int i=0;bool seen=false;
                for(JToken c=p.First;c!=null;c=c.Next)
                {
                    string name=((JProperty)c).Name;
                    if(key!=null&&name==key)seen=true;
                    if(i++==0)continue;
                    if(!SlotValid(p,name,key,ov))return false;
                }
                if(key!=null&&!seen&&!SlotValid(p,key,key,ov))return false;
                return true;
            }

            // Id(candidate): same as string.Join("+", ...) over the candidate's properties after the first.
            string MixId(JObject p,string key,JToken ov)
            {
                sb.Clear();
                int i=0;bool seen=false,any=false;
                for(JToken c=p.First;c!=null;c=c.Next)
                {
                    var prop=(JProperty)c;string name=prop.Name;
                    bool over=key!=null&&name==key;
                    if(over)seen=true;
                    if(i++==0)continue;
                    JToken v=over?ov:prop.Value;
                    if(name=="technique"||Scalar.Integer(RowOf(p,name,key,ov)["step"])>0)
                    {
                        if(any)sb.Append('+');
                        sb.Append(Scalar.Text(v));
                        any=true;
                    }
                }
                if(key!=null&&!seen)
                {
                    if(key=="technique"||Scalar.Integer(RowOf(p,key,key,ov)["step"])>0)
                    {
                        if(any)sb.Append('+');
                        sb.Append(Scalar.Text(ov));
                    }
                }
                return sb.ToString();
            }

            void Apply(int n)
            {
                bool Forbidden(JObject row)
                {
                    if(!(row["forbiddenBy"] is JArray arr))return false;
                    for(int i=0;i<arr.Count;i++)
                    {
                        string id=(string)arr[i];
                        int lg=LawGroupOf(id);
                        if(lg>=0&&LawRow(w,lg,laws[n*21+lg])==t["laws"].IndexOf(id))return true;
                    }
                    return false;
                }
                string nation=Scalar.Text(t["nations"][n]["id"]);int week=Scalar.Integer(w.State["week"]),count=0;
                var hosts=hostLists[n-first];
                if(hosts!=null)
                for(int h=0;h<hosts.Count;h++)
                {
                    int b=hosts[h];
                    var bd=buildings[b];int state=Scalar.Integer(bd["state"]);string type=Scalar.Text(bd["type"]);
                    if(!gated.Contains(type)||busy.Contains(b)||
                        Scalar.OptionalFlag(bd["closed"])==true||Scalar.OptionalFlag(bd["plot"])==true)continue;
                    var p=NativeMethodGates.Parts(t,Scalar.Text(bd["method"]));if(p==null)continue;
                    bool forced=false;
                    keyNames.Clear();
                    int idx=0;
                    for(JToken c=p.First;c!=null;c=c.Next){ if(idx++>=2)keyNames.Add(((JProperty)c).Name); }
                    for(int k=0;k<keyNames.Count;k++)
                    {
                        string key=keyNames[k];
                        if(!Forbidden(RowOf(p,key,null,null)))continue;
                        var alts=SortedAlternatives(type,key);
                        for(int a=0;a<alts.Length;a++)
                        {
                            var row=alts[a];
                            if(Forbidden(row))continue;
                            if(!Valid(p,key,row["id"]??MethodsNullValue))continue;
                            var candidate=(JObject)p.DeepClone();candidate[key]=row["id"];
                            p=candidate;forced=true;break;
                        }
                    }
                    if(forced)
                    {
                        NativeFirms.SwitchNow(w,reasons,scratch,b,MixId(p,null,null));count++;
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
                            string id=MixId(p,key,row["id"]??MethodsNullValue);
                            if(NativeMethodGates.MixLock(w,t,n,id,state)==null)ids.Add(id);
                        }
                        if(ids.Count>0)NativeInvestment.UpgradeOnUnlock(w,reasons,scratch,n,b,ids,"law_allows");
                    }
                }
                if(count>0)((JArray)w.State["alerts"]).Add(new JObject { ["week"]=week, ["kind"]="methods-law", ["nation"]=nation,
                    ["count"]=count });
            }
        }
    }
}
```