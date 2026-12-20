# ExplanationViewsWhy.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsWhy.cs`
- JavaScript reference: `worker/why.js`
- Model: claude-opus-5-5 (high effort); 16333 tokens in, 18863 out, about $0.44
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Every gain below is an unmeasured estimate. This file builds UI explanation views. It is not a per-tick simulation path, so most of the remaining cost is in other files: `Explain`, the walks and Newtonsoft itself. Changing the data layout (JToken → arrays or ids) would need changes to `WhyLinks`, `WhyLink`, `Journal`, the walks and the serialized output, so it is not done here (see Risks). The changes below remove LINQ, iterators, closures, boxing comparers and repeated conversions on the paths this file owns. They are ranked by expected gain.

1. **Allocations / algorithmic, "why" attention block.** The `Where → GroupBy → Select(Last)` chain is replaced by one pass that keeps a key→slot dictionary and a list of slots in first-seen order. This keeps GroupBy's group order, its last element per group, its handling of a `null` kind, and the rule that all predicates and keys run before any `WhyTrail` call. It removes the Lookup, the Grouping objects, three iterators and the closures. Expected ~3–6× on this block.
2. **Hot-path restructuring / allocations, `WhyWatch`.** The `Take/Where/ToList/Sum/OrderByDescending` chain becomes a single filtered pass. Each part's `value` is converted from JToken once instead of four times. Sorting is a stable descending sort over indices using the same `double.CompareTo` semantics and the same `value/total` key, so ties and NaN order exactly as `OrderByDescending` does. Summing is sequential, as in `Sum`. Expected ~2–4× on the WhyWatch bookkeeping.
3. **Allocations, `WhyRaw` link reorder.** The `Take(1).Concat(Skip(1).Take(4).OrderByDescending)` chain is replaced by direct indexing and a stable insertion sort of at most 4 int keys. `acts` is filtered with a plain loop instead of `OfType`. Clone-on-add behaviour of `JArray` is unchanged. Expected ~2–3× on this tail.
4. **Allocations, `WhyBuilding`.** The `OfType().FirstOrDefault(lambda)` linear scan becomes a direct loop with no iterator or closure. The `ArgumentNullException` for a missing `buildings` key is kept. Expected ~1.5–2× per lookup.
5. **Allocations, `WhyRecord`.** The 8-field name array is now `static readonly`. The `because` filter is a manual loop with the same `Take(6)` early stop, so the predicate is never evaluated on later elements. The `kind+"."+act` string concatenation is replaced by equivalent component comparisons: the target strings contain exactly one dot, so the only match is the same `kind`/`act` split. Expected ~1.5–2× on this function's overhead.
6. **Allocations, `WhyDisplay`.** The `Concat` iterator becomes two loops, with Concat's eager null check on `also` reproduced before any side effects. The empty-`JArray` fallback for `because` is removed. Expected small, ~1.2×.
7. **Allocations, `WhyRaw` digit test.** `id.All(char.IsDigit)` becomes a loop with the same Unicode `char.IsDigit` test, removing the delegate and enumerator. Expected small.

## Risks

- **Name collisions:** the new private helpers (`WhyAllDigits`, `WhySortDescStable`, `WhyRecordFields`) could clash with members in other parts of the partial class. If one does, rename it; behaviour is unaffected.
- **Exception types on malformed input:** where LINQ threw `ArgumentNullException` (null `buildings`, null `acts`, null `also`), the same exception type is thrown at the same point before any side effects. No other behaviour changes are intended.
- **Not done, needs other files:** caching a building-id index, or replacing JToken trails with typed structs, would need `w`/world mutation notifications and changes to `WhyLinks`, `WhyLink`, the walks and the serialized output.
- **Not done, could change object identity:** removing the old link tokens instead of cloning them into the new `links` array would save deep clones. It was left out because other code might hold references to the original tokens.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        static readonly string[] WhyRecordFields={"week","kind","act","actor","target","amount","where","because"};

        partial void Why(string route,string id,ref JObject result)
        {
            if(route=="problems" || route=="why")
            {
                result=Problems();
                if(route=="why")
                {
                    foreach(var group in result["groups"])
                        foreach(var row in group["rows"])
                        {
                            row["formattedSize"]=Fmt((string)row["unit"],(double)row["size"]);
                            if(row["trail"]?["links"] is JArray links)
                                foreach(var link in links) DisplayLink(link,true);
                        }
                    var attention=new JObject();
                    var notes=Journal?.Notes;
                    if(notes!=null)
                    {
                        // single pass equivalent of Where(...).GroupBy(kind).Select(g=>g.Last()):
                        // groups in order of first appearance, last element of each group (null kind is its own group)
                        var slots=new List<JToken>();
                        Dictionary<string,int> slotOf=null;
                        int nullSlot=-1;
                        foreach(var x in notes)
                        {
                            if(!((bool?)x["mine"]!=false &&
                                (bool?)(x["info"] as JObject)?["bar"]==true && WhyWeek-((int?)x["week"]??0)<=13)) continue;
                            string kind=(string)x["kind"];
                            if(kind==null)
                            {
                                if(nullSlot<0){nullSlot=slots.Count;slots.Add(x);}
                                else slots[nullSlot]=x;
                            }
                            else
                            {
                                if(slotOf==null)slotOf=new Dictionary<string,int>(StringComparer.Ordinal);
                                if(slotOf.TryGetValue(kind,out int si))slots[si]=x;
                                else {slotOf[kind]=slots.Count;slots.Add(x);}
                            }
                        }
                        for(int k=0;k<slots.Count;k++)
                        {
                            var note=slots[k];
                            string index=(string)note["index"];
                            attention[index]=WhyTrail((string)note["whyRef"]??"alert:"+index);
                        }
                    }
                    result["attention"]=attention;
                }
                return;
            }
            if(route!="drawer")return;
            result=WhyRaw(id);
            if(result["trail"] is JObject viewed)WhyDisplay(viewed);
        }

        static bool WhyAllDigits(string s)
        {
            for(int i=0;i<s.Length;i++) if(!char.IsDigit(s[i]))return false;
            return true;
        }

        JObject WhyRaw(string id)
        {
            JObject result;
            var trail=new JObject {["links"]=new JArray(),["also"]=new JArray(),["stop"]="start",["acts"]=new JArray()};
            if(id.StartsWith("explain:",StringComparison.Ordinal)) WhyExplain(id.Substring(8),trail);
            else if(id.StartsWith("reason:",StringComparison.Ordinal))
            {
                var parts=id.Split(':');
                if(parts.Length<3 || !int.TryParse(parts[1],out int week) || !int.TryParse(parts[2],out int i) ||
                    !(Journal?.ReasonAt(week,i) is JObject rec)) {result=new JObject {["expired"]=true};return result;}
                WhyRecord(rec,i,trail);
            }
            else if(id.StartsWith("alert:",StringComparison.Ordinal) || id.Length>0 && WhyAllDigits(id))
            {
                if(!int.TryParse(id.Replace("alert:",""),out int i) || !(Journal?.Note(i) is JObject alert))
                    {result=new JObject {["expired"]=true};return result;}
                WhyAlert(alert,trail);
            }
            else throw new ArgumentException($"why: ref \"{id}\" (use an alert index, explain:<id> or reason:<week>:<i>)");
            var links=WhyLinks(trail);
            int linkCount=links.Count;
            var ordered=new JArray();
            if(linkCount>0)
            {
                ordered.Add(links[0]);
                int m=Math.Min(4,linkCount-1);
                if(m>0)
                {
                    var items=new JToken[m];
                    var keys=new int[m];
                    for(int k=0;k<m;k++){items[k]=links[k+1];keys[k]=(int?)items[k]["week"]??0;}
                    // stable descending insertion sort (same order as OrderByDescending)
                    for(int k=1;k<m;k++)
                    {
                        var it=items[k];int key=keys[k];int j=k;
                        while(j>0 && keys[j-1]<key){items[j]=items[j-1];keys[j]=keys[j-1];j--;}
                        items[j]=it;keys[j]=key;
                    }
                    for(int k=0;k<m;k++)ordered.Add(items[k]);
                }
            }
            trail["links"]=ordered;
            if(linkCount>=5 && (string)trail["stop"]=="start") trail["stop"]="depth";
            var actsSrc=trail["acts"];
            if(actsSrc==null)throw new ArgumentNullException("source");
            var acts=new JArray();
            foreach(var a in actsSrc) if(a is JObject ao) acts.Add(ao);
            trail["acts"]=acts;
            trail.Remove("_seen");
            return new JObject {["trail"]=trail};
        }

        void DisplayLink(JToken link,bool humanize)
        {
            if(humanize && link["label"]?.Type==JTokenType.String) link["label"]=Humanize((string)link["label"]);
            if(link["value"] is JValue v && v.Type!=JTokenType.Null && (string)link["unit"]!="word")
                link["formatted"]=Fmt((string)link["unit"],(double)v);
        }

        JObject WhyDisplay(JObject trail)
        {
            if(trail==null)return null;
            foreach(var link in trail["links"])
            {
                if(link["alert"] is JObject alert)
                    link["label"]=Journal?.Note((int)alert["index"])?["info"]?["text"]??link["label"];
                else if(link["rec"] is JObject record)
                {
                    link["value"]=null;
                    link["label"]=ProgressText.Format(world,record)["text"];
                    link["why"]=ProgressText.Why(record["because"]);
                }
            }
            var linksTok=trail["links"];
            var alsoTok=trail["also"];
            if(linksTok==null)throw new ArgumentNullException("first");
            if(alsoTok==null)throw new ArgumentNullException("second");
            foreach(var link in linksTok)
                DisplayLink(link,!(link["rec"] is JObject || link["alert"] is JObject));
            foreach(var link in alsoTok)
                DisplayLink(link,!(link["rec"] is JObject || link["alert"] is JObject));
            if(trail["because"] is JArray becauseArr)
                foreach(var b in becauseArr)
                {
                    b["label"]=ProgressText.FactorLabel((string)b["factor"]);
                    double v=(double?)b["value"]??double.NaN;
                    string text=!FiniteNumber(v)?"":Math.Abs(v)>=100?JsRound(v).ToString(System.Globalization.CultureInfo.InvariantCulture):
                        Math.Abs(v)>=1?Fixed(v,1):v==0?"0":Fixed(v,3);
                    b["text"]=text.Replace('-','−');
                }
            return trail;
        }

        JObject WhyBuilding(string id)
        {
            var src=w["buildings"];
            if(src==null)throw new ArgumentNullException("source");
            foreach(var tok in src)
                if(tok is JObject b && (string)b["id"]==id)return b;
            return null;
        }

        void WhyExplain(string id,JObject trail)
        {
            int split=id.IndexOf(':');
            string kind=split<0?id:id.Substring(0,split), args=split<0?"":id.Substring(split+1);
            string[] keys=args.Split(':');
            if(WhyWatch(kind,keys[0],id,trail))return;
            if(kind=="price" && keys.Length>=2)
            {
                int s=WhyIndex("states",keys[0]),g=WhyIndex("goods",keys[1]);
                if(s>=0 && g>=0)WalkPrice(s,g,trail);
                else WalkService(s,keys[1],trail,Recipes.Shared(NativeData.Tables(t)).ServiceIndex(keys[1])>=0);
                return;
            }
            if(kind=="bprofit" && WhyBuilding(args) is JObject firm) {WalkBuilding(firm,trail);return;}
            if(kind=="conf" && w["banks"] is JObject && WhyIndex("nations",keys[0])>=0)
            {WhyConf(WhyIndex("nations",keys[0]),trail);return;}
            if(kind=="fed" && WhyFed(WhyIndex("states",keys[0]),null,trail)) return;
            if(kind=="unrest" && WhyUnrest(WhyIndex("nations",keys[0]),trail))return;
            if(kind=="buse")
            {
                var b=WhyBuilding(args)??(int.TryParse(keys[0],out int i)?At(w["buildings"],i) as JObject:null);
                if(b!=null)
                {
                    double use=Math.Min(1,Math.Max(0,(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0)*(BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1)));
                    string label="Use of "+WhyName("buildings",(string)b["type"])+" in "+WhyState((int)b["state"]);
                    WhyLinks(trail).Add(WhyLink(WhyWeek,"gauge",label,use,"pct","explain:buse:"+b["id"]));
                    CauseStep(b,trail);return;
                }
            }
            WhyLinks(trail).Add(WhyLink(WhyWeek,"info",id,null,"word","explain:"+id));
            trail["stop"]="start";
        }

        void WhyRecord(JObject rec,int index,JObject trail)
        {
            string kind=(string)rec["kind"],act=(string)rec["act"];
            var link=WhyRec(rec,"info",kind+" "+act);
            link["ref"]=$"reason:{rec["week"]}:{index}";
            var data=new JObject();
            var fields=WhyRecordFields;
            for(int f=0;f<fields.Length;f++)data[fields[f]]=rec[fields[f]];
            link["rec"]=data;WhyLinks(trail).Add(link);
            var because=new JArray();
            if(rec["because"] is JArray becauseSrc)
            {
                int taken=0;
                foreach(var tok in becauseSrc)
                {
                    if(!(tok is JObject factor))continue;
                    if((string)factor["factor"]==null)continue;
                    var value=factor["value"];
                    because.Add(new JObject {["factor"]=(string)factor["factor"],
                        ["value"]=value?.Type==JTokenType.Integer||value?.Type==JTokenType.Float?value:null});
                    if(++taken==6)break;
                }
            }
            trail["because"]=because;
            // (kind+"."+act) matched against single-dot strings == component-wise comparison
            bool decision=kind is "central" or "bond" or "ai" or "law" or "politics" ||
                (kind=="invest" && (act=="build" || act=="hold")) ||
                (kind=="trade" && (act=="route" || act=="blocked")) ||
                (kind=="crisis" && act=="card");
            trail["stop"]=decision?"decision":"event";
            if(decision){if(because.Count==0)trail["leaf"]=true;return;}
            var actor=rec["actor"] as JObject;var target=rec["target"] as JObject;
            string a=(string)actor?["type"],k=(string)target?["type"];
            if(kind is "finance" or "produce" or "default")
            {
                string bid=a=="building"?(string)actor["id"]:k=="building"?(string)target["id"]:null;
                if(bid!=null && WhyBuilding(bid) is JObject b)
                {
                    int g=kind=="produce" && act=="short" && k=="good"?WhyIndex("goods",target["id"]):-1;
                    if(g<0)WalkBuilding(b,trail);
                    else if(RunLink(b,trail,null,false))WalkPrice((int)b["state"],g,trail);
                    return;
                }
            }
            int s=a=="state"?WhyIndex("states",actor["id"]):-1;
            if((kind=="ration"||kind=="price") && s>=0 && (k=="good"||k=="service"))
            {
                if(k=="good")WalkPrice(s,WhyIndex("goods",target["id"]),trail);
                else WalkService(s,(string)target["id"]??"",trail,true);
                return;
            }
            if(kind=="pop" && WhyFed(s,null,trail))return;
            if(kind=="bank" && (a=="bank"||a=="nation") && w["banks"] is JObject)
            {
                int n=WhyIndex("nations",actor["id"]);
                if(Row("nations",n)!=null){WhyConf(n,trail);return;}
            }
            trail["leaf"]=true;
        }

        // Stable descending order of idx[0..n) by keys (Comparer<double>.Default semantics, ties keep index order),
        // identical to Enumerable.OrderByDescending.
        static void WhySortDescStable(int[] idx,double[] keys,int n)
        {
            if(n<=32)
            {
                for(int i=1;i<n;i++)
                {
                    int cur=idx[i];double key=keys[cur];int j=i;
                    while(j>0 && keys[idx[j-1]].CompareTo(key)<0){idx[j]=idx[j-1];j--;}
                    idx[j]=cur;
                }
                return;
            }
            Array.Sort(idx,0,n,Comparer<int>.Create((x,y)=>
            {
                int c=keys[y].CompareTo(keys[x]);
                return c!=0?c:x.CompareTo(y);
            }));
        }

        bool WhyWatch(string kind,string key,string id,JObject trail)
        {
            if(kind=="unrest" && WhyIndex("states",key)<0)return false;
            if(!(kind is "unrest" or "mood" or "jobless" or "balance" or "voice" or "relations" or "rp" or "deaths" or "migration" or "literacy" or "verdict"))return false;
            JObject entry;
            try { entry=Explain(id); } catch(ArgumentException){return false;}
            string unit=(string)entry["unit"];
            WhyLinks(trail).Add(WhyLink(WhyWeek,(string)entry["icon"],(string)entry["title"],entry["value"],unit,"explain:"+id));
            var lines=entry["lines"] as JArray;
            int lineCount=lines?.Count??0;
            int take=lineCount-((int?)entry["extraInfo"]??0);
            int limit=Math.Min(lineCount,take);
            int n=0;
            JToken[] parts=limit>0?new JToken[limit]:Array.Empty<JToken>();
            double[] vals=limit>0?new double[limit]:Array.Empty<double>();
            for(int i=0;i<limit;i++)
            {
                var x=lines[i];
                if((double?)x["value"]>0){parts[n]=x;vals[n]=(double)x["value"];n++;}
            }
            double total=0;
            for(int i=0;i<n;i++)total+=vals[i];
            var shares=new double[n];
            var order=new int[n];
            for(int i=0;i<n;i++){shares[i]=vals[i]/total;order[i]=i;}
            WhySortDescStable(order,shares,n);
            bool top=true;
            for(int r=0;r<n;r++)
            {
                int p=order[r];
                var part=parts[p];
                double share=shares[p];
                if(!top && share<.2)break;
                string reference=string.IsNullOrEmpty((string)part["link"])?null:"explain:"+part["link"];
                string label=part["label"]+" ("+JsRound(share*100)+"%)",term=(string)part["key"];
                JObject record=null;
                if(top && kind=="unrest")
                {
                    if(term=="fired")reference="explain:jobless:"+key;
                    if(term=="hunger")reference="explain:fed:"+key;
                    if(term=="events")record=Journal?.Reasons(new[]{"politics","bank","law"},WhyWeek-26,1).First as JObject;
                }
                if(top && kind=="mood")
                {
                    if(term=="tax"||term=="budget")reference="explain:balance:"+key;
                    if(term=="phase")reference="explain:phase:"+key;
                    if(term is "law" or "memory" or "custom")record=Journal?.Reasons(new[]{"law","politics"},WhyWeek-52,1).First as JObject;
                }
                (top?WhyLinks(trail):WhyAlso(trail)).Add(WhyLink(WhyWeek,(string)part["icon"],label,
                    (double)part["sign"]*vals[p],unit,record==null?reference:null));
                if(record!=null)
                {
                    WhyLinks(trail).Add(WhyRec(record,"scroll",record["kind"]+" "+record["act"]));
                    trail["stop"]=kind=="unrest"?"event":(string)record["kind"]=="law"?"law":"decision";
                }
                top=false;
            }
            return true;
        }
    }
}
```