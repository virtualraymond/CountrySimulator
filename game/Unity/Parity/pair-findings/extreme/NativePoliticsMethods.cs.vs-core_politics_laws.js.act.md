# NativePoliticsMethods.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePoliticsMethods.cs`
- JavaScript reference: `core/politics/laws.js`
- Model: claude-opus-5-5 (high effort); 10581 tokens in, 22340 out, about $0.49
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes (largest expected gain first, all estimates unmeasured)

1. **Memoise the law check inside `Forbidden`** (caching / hash lookup). The result for each law id is computed once per nation per call. Previously every slot of every building, and every alternative row, repeated `t.Find("laws",id)`, `Array.IndexOf(LawKeys,…)`, `LawRow` and `t["laws"].IndexOf(id)`; the last may be a linear scan. Estimated 3–10× on the forbidden-check path.
2. **Stop deep-cloning to test candidates** (allocations / hot path). In the "allows" branch, and for rejected forced candidates, `Valid` and `Id` now read `p` with a one-slot override instead of `DeepClone()`. A clone is made only when a forced candidate is accepted, which is the object the original kept. Estimated 1.5–3× per candidate, excluding `MixLock`.
3. **Replace the all-nations `hosts` ToLookup** (data layout / single pass). One pass over buildings fills plain `List<int>`s only for the nations being processed. Every building's owner is still evaluated, in the same order. Estimated about 2× on setup and much less garbage.
4. **Sort each `(type, group)` alternatives list once** (sort once, then cache). The sorted list is built lazily, at the same point the original first enumerated it. The original re-ran `OrderBy` for each building and forbidden slot. Estimated 1.5–3× on that path.
5. **Remove LINQ, iterators and throwaway objects** (allocations). This covers:
   - `gated` and `alternatives` as dictionaries;
   - `busy` built with a loop;
   - slot keys collected into a reusable buffer instead of `Skip`/`Select`/`ToArray`;
   - `Id` built with a reused `StringBuilder` instead of `Join`/`Where`/`Select`;
   - no `new JArray()` fallbacks;
   - the `ids` array created only when needed.
   
   Estimated 1.2–1.5× overall from lower GC pressure.

## 2. Risks

- **Change 1:** assumes the laws table, `LawRow` and the captured `laws` column do not change during a single call. `SwitchNow` and `UpgradeOnUnlock` do not enact laws, so results are identical. The original also read these once per check, from unchanged data.
- **Change 2:** assumes `Scalar.Text` gives the same text for a `JValue` and for its clone, which `candidate[key]=row["id"]` produces. When `row["id"]` is missing or not a `JValue`, the code falls back to the original clone path. Iteration order and the appended-key case match the clone's property order.
- **Not done:** caching `gated`/`alternatives` across calls would need a guarantee from `NativeData` that tables are immutable, so it was left out. The same applies to an incrementally maintained `busy` set, which would need a hook in the sites code.

## 3. Optimised file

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

        static void ApplyMethods(NativeWorld w,JArray reasons,JObject scratch,int first,int nations)
        {
            if(w.Data["methods"]==null || w.Data["methodsteps"]==null)return;
            var t=NativeData.Tables(w.Data);
            var steps=t.Rows("methodsteps").ToArray();

            // gated: building type -> rows with a non-empty forbiddenBy (source order; null key kept separately like Lookup)
            var gatedByType=new Dictionary<string,List<JObject>>();
            List<JObject> gatedNull=null;
            bool anyGated=false;
            for(int i=0;i<steps.Length;i++)
            {
                var x=steps[i];
                if(x["forbiddenBy"] is JArray a && a.Count>0)
                {
                    string k=Scalar.Text(x["building"]);
                    List<JObject> list;
                    if(k==null){ if(gatedNull==null)gatedNull=new List<JObject>(); list=gatedNull; }
                    else if(!gatedByType.TryGetValue(k,out list)){ list=new List<JObject>(); gatedByType.Add(k,list); }
                    list.Add(x); anyGated=true;
                }
            }
            if(!anyGated)return;

            var busy=new HashSet<int>();
            if(w.State["sites"] is JArray sites)
                foreach(var s in sites)
                    if(s["retool"] is JObject &&
                        Scalar.OptionalFlag(s["done"])!=true&&Scalar.OptionalFlag(s["abandoned"])!=true)
                        busy.Add(Scalar.Integer(s["retool"]["b"]));

            var buildings=(JArray)w.State["buildings"];
            var owner=w.Column(w.State["states"]["nation"]);
            var hosts=new List<int>[nations>0?nations:0];
            for(int i=0;i<hosts.Length;i++)hosts[i]=new List<int>();
            int nb=buildings.Count;
            for(int i=0;i<nb;i++)
            {
                long o=NativeWorld.IntegerAt(owner,Scalar.Integer(buildings[i]["state"]));
                long slot=o-first;
                if(slot>=0&&slot<hosts.Length)hosts[(int)slot].Add(i);
            }

            var alternatives=new Dictionary<(string,string),List<JObject>>();
            for(int i=0;i<steps.Length;i++)
            {
                var r=steps[i];
                var k=(Scalar.Text(r["building"]),Scalar.Text(r["group"]));
                if(!alternatives.TryGetValue(k,out var list)){ list=new List<JObject>(); alternatives.Add(k,list); }
                list.Add(r);
            }
            var laws=w.Column<byte>(w.State["politics"]["law"]);

            var sortedAlt=new Dictionary<(string,string),JObject[]>();
            var sb=new StringBuilder();
            var keyBuf=new List<string>();

            for (int n=first;n<first+nations;n++) Apply(n,hosts[n-first]);

            bool TryGated(string type,out List<JObject> rows)
            {
                if(type==null){ rows=gatedNull; return rows!=null; }
                return gatedByType.TryGetValue(type,out rows);
            }

            JObject[] Sorted(string type,string key)
            {
                var k=(type,key);
                if(!sortedAlt.TryGetValue(k,out var arr))
                {
                    arr=alternatives.TryGetValue(k,out var list)
                        ? list.OrderBy(r=>Scalar.Integer(r["step"])).ToArray()
                        : Array.Empty<JObject>();
                    sortedAlt[k]=arr;
                }
                return arr;
            }

            // p[group] as seen on a candidate where `key` was set to `over` (key==null: no override)
            JToken Part(JObject p,string group,string key,JToken over)=>key!=null&&group==key?over:p[group];

            JObject Row(JObject p,string group,string key,JToken over)=>
                t.Find(group=="technique"?"methods":"methodsteps",Scalar.Text(Part(p,group,key,over)));

            bool SlotOk(JObject p,string slotName,string key,JToken over)
            {
                var gates=Row(p,slotName,key,over)["gates"] as JArray;
                if(gates==null)return true;
                foreach(var gate in gates)
                {
                    string group=Scalar.Text(gate["group"]);
                    if((Scalar.OptionalInteger(Row(p,group,key,over)?[group=="technique"?"order":"step"])??0)<Scalar.Integer(gate["min"]))return false;
                }
                return true;
            }

            bool Valid(JObject p,string key,JToken over)
            {
                bool isFirst=true,seen=false;
                foreach(var slot in p.Properties())
                {
                    string name=slot.Name;
                    if(key!=null&&name==key)seen=true;
                    if(isFirst){isFirst=false;continue;}
                    if(!SlotOk(p,name,key,over))return false;
                }
                // a key absent from p is appended last on the candidate (skipped only if it would be the first property)
                if(key!=null&&!seen&&!isFirst&&!SlotOk(p,key,key,over))return false;
                return true;
            }

            string Id(JObject p,string key,JToken over)
            {
                sb.Clear();
                bool isFirst=true,seen=false,any=false;
                foreach(var x in p.Properties())
                {
                    string name=x.Name;JToken v=x.Value;
                    if(key!=null&&name==key){seen=true;v=over;}
                    if(isFirst){isFirst=false;continue;}
                    if(name=="technique"||Scalar.Integer(Row(p,name,key,over)["step"])>0)
                    {
                        if(any)sb.Append('+');
                        sb.Append(Scalar.Text(v));any=true;
                    }
                }
                if(key!=null&&!seen&&!isFirst)
                {
                    if(key=="technique"||Scalar.Integer(Row(p,key,key,over)["step"])>0)
                    {
                        if(any)sb.Append('+');
                        sb.Append(Scalar.Text(over));
                    }
                }
                return sb.ToString();
            }

            void Apply(int n,List<int> mine)
            {
                var lawForbids=new Dictionary<string,bool>();
                bool LawInForce(string id)
                {
                    var law=t.Find("laws",id);int lg=Array.IndexOf(LawKeys,Scalar.Text(law?["group"]));
                    return lg>=0&&LawRow(w,lg,laws[n*21+lg])==t["laws"].IndexOf(id);
                }
                bool Forbidden(JObject row)
                {
                    var list=row["forbiddenBy"] as JArray;
                    if(list==null)return false;
                    foreach(string id in list)
                    {
                        bool hit;
                        if(id==null)hit=LawInForce(id);
                        else if(!lawForbids.TryGetValue(id,out hit)){hit=LawInForce(id);lawForbids[id]=hit;}
                        if(hit)return true;
                    }
                    return false;
                }
                string nation=Scalar.Text(t["nations"][n]["id"]);int week=Scalar.Integer(w.State["week"]),count=0;
                for(int bi=0;bi<mine.Count;bi++)
                {
                    int b=mine[bi];
                    var bd=buildings[b];int state=Scalar.Integer(bd["state"]);string type=Scalar.Text(bd["type"]);
                    if(!TryGated(type,out var gatedRows)||busy.Contains(b)||
                        Scalar.OptionalFlag(bd["closed"])==true||Scalar.OptionalFlag(bd["plot"])==true)continue;
                    JObject p=NativeMethodGates.Parts(t,Scalar.Text(bd["method"]));if(p==null)continue;
                    bool forced=false;
                    keyBuf.Clear();
                    int pi=0;
                    foreach(var prop in p.Properties()){ if(pi++>=2)keyBuf.Add(prop.Name); }
                    for(int ki=0;ki<keyBuf.Count;ki++)
                    {
                        string key=keyBuf[ki];
                        if(!Forbidden(Row(p,key,null,null)))continue;
                        var alts=Sorted(type,key);
                        for(int ai=0;ai<alts.Length;ai++)
                        {
                            var row=alts[ai];
                            if(Forbidden(row))continue;
                            var over=row["id"];
                            if(key!=null&&over is JValue)
                            {
                                if(!Valid(p,key,over))continue;
                                var candidate=(JObject)p.DeepClone();candidate[key]=over;
                                p=candidate;forced=true;break;
                            }
                            else
                            {
                                var candidate=(JObject)p.DeepClone();candidate[key]=row["id"];
                                if(!Valid(candidate,null,null))continue;
                                p=candidate;forced=true;break;
                            }
                        }
                    }
                    if(forced)
                    {
                        NativeFirms.SwitchNow(w,reasons,scratch,b,Id(p,null,null));count++;
                        reasons.Add(new JObject { ["week"]=week, ["kind"]="invest", ["actor"]=new JObject { ["type"]="nation",
                            ["id"]=nation }, ["act"]="retool", ["target"]=new JObject { ["type"]="building", ["id"]=type },
                            ["where"]=new JObject { ["state"]=state }, ["amount"]=0,
                            ["because"]=new JArray { new JObject { ["factor"]="law_forbids", ["value"]=1 } } });
                    }
                    else if(Scalar.OptionalFlag(bd["playerMethod"])!=true&&Scalar.OptionalFlag(bd["bankHeld"])!=true)
                    {
                        JArray ids=null;
                        for(int gi=0;gi<gatedRows.Count;gi++)
                        {
                            var row=gatedRows[gi];
                            string key=Scalar.Text(row["group"]);
                            var over=row["id"];
                            if(Scalar.Text(p[key])==Scalar.Text(over))continue;
                            string id;
                            if(key!=null&&over is JValue)id=Id(p,key,over);
                            else
                            {
                                var candidate=(JObject)p.DeepClone();candidate[key]=row["id"];id=Id(candidate,null,null);
                            }
                            if(NativeMethodGates.MixLock(w,t,n,id,state)==null)
                            {
                                if(ids==null)ids=new JArray();
                                ids.Add(id);
                            }
                        }
                        if(ids!=null&&ids.Count>0)NativeInvestment.UpgradeOnUnlock(w,reasons,scratch,n,b,ids,"law_allows");
                    }
                }
                if(count>0)((JArray)w.State["alerts"]).Add(new JObject { ["week"]=week, ["kind"]="methods-law", ["nation"]=nation,
                    ["count"]=count });
            }
        }
    }
}
```