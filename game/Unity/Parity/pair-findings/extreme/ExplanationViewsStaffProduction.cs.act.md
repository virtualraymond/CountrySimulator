# ExplanationViewsStaffProduction.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsStaffProduction.cs`
- JavaScript reference: `worker/explain/production.js`
- Model: claude-opus-5-5 (high effort); 8045 tokens in, 39676 out, about $0.83
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

All speedups are estimates and have not been measured.

1. **Hot-path restructuring / allocations: `output` and `sprofit` no longer use LINQ.**
   - Before: `OfType`, `Where`, `GroupBy`, `Select`, `OrderByDescending`, `Take`, `Skip` and several `Sum` passes, each with closures, iterators and boxed tuples.
   - After: one indexed pass over the buildings array. Grouping uses a `Dictionary` with a separate slot for `null` types, in first-seen order, exactly like `GroupBy`.
   - Ordering is one `Array.Sort` of an index array. The comparer breaks ties by original index, so the order matches the stable LINQ sort, including where NaN lands.
   - Totals and the "rest" figures are still summed sequentially from 0 in sorted order.
   - Estimated 3–6× on these two entries.
2. **Allocations: no more deep clones of bloc lines.**
   - `StaffAppend(lines, BlocInfo(...))` added tokens that already belonged to another `JArray`. Newtonsoft then deep-clones every one of them.
   - Bloc lines and economy-of-scale cap lines are now written straight into `lines`. The `eos` line is inserted at its original position afterwards, so the JSON order is unchanged.
   - Estimated 1.5–2× on bloc and economy-of-scale output.
3. **Algorithmic: `BlocInfo` is restructured.**
   - The properties are snapshotted once.
   - `(int)prop.Value` and `GROUPS[name]` are computed in the first key pass and reused for later keys. `output` asks for 4 keys, so this matters there.
   - `TOP`, `EFFECTS` and each key's `fmt` are looked up lazily, at exactly the point where they were first evaluated before, then cached.
   - Estimated 2–3× for multi-key calls.
4. **Algorithmic: `StaffBloc` runs once per `StaffScale` instead of up to 3 times.**
   - Each run was a linear scan with a LINQ closure. It now runs lazily at its first original call site, and the scan is a plain loop.
   - Estimated 2–3× on the bloc lookups.
5. **Caching: `StaffTables` is resolved once per call path.**
   - It was resolved up to roughly 15 times through `NativeData.Tables`.
   - New private overloads of `StaffType` and `StaffName` take the tables directly. The first resolution happens at the same point as before.
   - Estimated 1.1–1.3×.
6. **Allocations / algorithmic: short-input checks in `buse` are cached.**
   - Before, every input re-enumerated `shortInputs.Values<int>()`, which is O(inputs × slots) plus an allocation each time.
   - Now a prefix of converted values is extended lazily. Elements are converted at exactly the moment they first were before, so any conversion error is raised identically.
   - Small gain.
7. **Allocations: smaller removals.**
   - Static key arrays replace `params` allocations.
   - A static tech array replaces `new[]{…}` on every call.
   - A loop replaces `shares.Any(...)`.
   - `BuildingMetrics.Read(Run)` is read once.
   - `Row("states", s)` is looked up once.
   - Small gain.

## Risks

- None, provided the existing helpers have no side effects, as their usage implies: `NativeData.Tables`, `Row`, `Get`, `Idx`, `Info`, `Line`, `BuildingMetrics.Read`, `WeeklyAccount.Optional` and `StaffBloc`.
- Every evaluation that could throw still happens in its original order, so errors are unchanged.
- **Left out on purpose: building the `services` list lazily.** Skipping it when a recipe has no service inputs could hide an exception from a malformed goods `kind`.
- **Bigger win needing other files:** a per-state building index maintained in the world or simulation code. That would make `output` and `sprofit` O(buildings in the state) instead of O(all buildings).

```csharp
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        static readonly string[] StaffKeyPort={"port"};
        static readonly string[] StaffKeyInfra={"infra"};
        static readonly string[] StaffKeyAgri={"agri"};
        static readonly string[] StaffKeyCompany={"company"};
        static readonly string[] StaffKeyEos={"eosCap"};
        static readonly string[] StaffOutputKeys={"agri","company","port","infra"};
        static readonly string[] StaffEosTechs={"P-45","P-51"};

        /// <summary>Descending by key, ties by original index: identical to a stable OrderByDescending.</summary>
        sealed class StaffDescOrder : IComparer<int>
        {
            readonly double[] keys;
            public StaffDescOrder(double[] keys){this.keys=keys;}
            public int Compare(int a,int b)
            {
                int c=keys[b].CompareTo(keys[a]);
                return c!=0?c:a.CompareTo(b);
            }
        }

        static int[] StaffSortDesc(double[] keys)
        {
            var order=new int[keys.Length];
            for(int i=0;i<order.Length;i++) order[i]=i;
            if(order.Length>1) Array.Sort(order,new StaffDescOrder(keys));
            return order;
        }

        static bool StaffYes(JToken v) => (bool?)v==true;
        static JObject StaffUnit(string unit) => new JObject {["unit"]=unit};
        static JObject StaffLink(string link) => new JObject {["link"]=link};
        static JObject StaffWord() => new JObject {["word"]=true};
        static JObject StaffEntry(string id,string title,string icon,string unit,JToken value,JArray lines,JArray links,string hint=null,bool sum=false)
        {
            var result=new JObject {["id"]=id,["title"]=title,["icon"]=icon,["unit"]=unit,["value"]=value,
                ["sum"]=sum,["lines"]=lines,["links"]=links};
            if(hint!=null) result["hint"]=hint;
            return result;
        }
        GameTables StaffTables => NativeData.Tables(world.Data);
        string StaffType(string type) => StaffType(StaffTables,type);
        static string StaffType(GameTables tables,string type) => (string)tables.Find("buildings",type)?["name"]??type;
        string StaffName(JObject b) => StaffName(StaffTables,b);
        string StaffName(GameTables tables,JObject b) => StaffType(tables,(string)b["type"])+" in "+((string)Row("states",(int)b["state"])["name"]??b["state"].ToString());
        static string StaffNum(double v) => v.ToString("R",CultureInfo.InvariantCulture);
        static void StaffAppend(JArray list,JArray extra)
        {
            foreach(var item in extra) list.Add(item);
        }
        JObject StaffBloc(int n)
        {
            var d=w["diplo"] as JObject;
            if(!(d?["blocs"] is JArray blocs) || blocs.Count==0 || n<0) return null;
            int leader=(int)Get(d,"union",n,-1);
            if(leader<0) return null;
            for(int i=0;i<blocs.Count;i++)
            {
                var b=blocs[i];
                if((int)b["leader"]==leader) return b["principles"] as JObject;
            }
            return null;
        }
        JArray BlocInfo(int n,params string[] keys)
        {
            var list=new JArray();
            BlocInfoInto(list,StaffBloc(n),keys);
            return list;
        }
        /// <summary>Appends the bloc lines for <paramref name="held"/> directly to <paramref name="list"/>; returns how many were added.</summary>
        int BlocInfoInto(JArray list,JObject held,string[] keys)
        {
            if(held==null) return 0;
            var defs=t["politicsConstants"]["PRINCIPLES"];
            int nk=keys.Length;
            if(nk==0) return 0;
            int pc=held.Count;
            if(pc==0) return 0;
            int start=list.Count;
            var props=new JProperty[pc];
            int fill=0;
            foreach(var p in held.Properties()) props[fill++]=p;
            pc=fill;
            int[] levels=nk>1?new int[pc]:null;
            JToken[] pdefs=nk>1?new JToken[pc]:null;
            JToken groups=null, effects=null;
            bool effectsDone=false, topDone=false;
            int top=0;
            for(int k=0;k<nk;k++)
            {
                string key=keys[k];
                string fmt=null; bool fmtDone=false;
                for(int j=0;j<pc;j++)
                {
                    int level; JToken def;
                    if(k==0)
                    {
                        level=(int)props[j].Value;
                        if(groups==null) groups=defs["GROUPS"];
                        def=groups[props[j].Name];
                        if(levels!=null){levels[j]=level;pdefs[j]=def;}
                    }
                    else {level=levels[j];def=pdefs[j];}
                    if(level<=0 || def==null) continue;
                    var levelTable=def["levels"];
                    if(!topDone){top=(int)defs["TOP"];topDone=true;}
                    double value=(double?)levelTable[Math.Min(level,top)-1][key]??0;
                    if(value==0) continue;
                    if(!fmtDone)
                    {
                        if(!effectsDone){effects=defs["EFFECTS"];effectsDone=true;}
                        fmt=(string)effects[key]?["fmt"];
                        fmtDone=true;
                    }
                    double p=Math.Floor(value*(fmt=="add"?10:1000)+.5)/10;
                    string label=fmt=="flag"?"yes":(p>0 || (fmt=="add" && value>=0)?"+":"")+StaffNum(p)+(fmt=="add"?"":"%");
                    list.Add(Info($"bloc:{key}:{props[j].Name}",$"Trade League principle: {def["name"]} {label}","crown",value,StaffUnit("pct")));
                }
            }
            return list.Count-start;
        }
        void StaffScale(JObject b,JArray lines)
        {
            string type=(string)b["type"];
            int n=(int)Get(w["states"],"nation",(int)b["state"]);
            var tables=StaffTables;
            var row=tables.Find("buildings",type);
            string group=(string)row?["group"]??"";
            bool land=group.StartsWith("Land",StringComparison.Ordinal);
            bool works=group.StartsWith("Works",StringComparison.Ordinal);
            string[] keys=type=="port"?StaffKeyPort:type is "wagonyard" or "railway"?StaffKeyInfra:
                land && type!="timbercamp" && type!="fishery" && type!="rubberp"?StaffKeyAgri:works?StaffKeyCompany:null;
            if(keys==StaffKeyCompany)
            {
                bool owned;
                if(b["shares"] is JArray shares && shares.Count>1)
                {
                    owned=false;
                    for(int i=0;i<shares.Count;i++)
                    {
                        var x=shares[i];
                        if((int?)x["type"]!=4 && (int?)x["heldBy"]==null && (double?)x["lv"]>0){owned=true;break;}
                    }
                }
                else owned=(int?)b["ownerType"]!=4;
                if(!owned || StaffYes(row?["public"]) || StaffYes(b["closed"])) keys=null;
            }
            JObject held=null; bool heldDone=false;
            if(keys!=null)
            {
                held=StaffBloc(n); heldDone=true;
                BlocInfoInto(lines,held,keys);
            }
            if(StaffYes(b["plot"]) || type=="construction" ||
                !(type is "tenements" or "university" or "government_offices" || land || group.StartsWith("Mines",StringComparison.Ordinal) || works)) return;
            int cap=0;
            int at=lines.Count;
            void Cap(string label,int add)
            {
                cap+=add;
                lines.Add(Info("eos_cap_"+label,"· Level cap: "+label,"gear-run",add));
            }
            Cap("Base level cap",20);
            if(n>=0 && tables.Has("techs"))
            {
                var techs=tables["techs"];
                for(int k=0;k<StaffEosTechs.Length;k++)
                {
                    string tech=StaffEosTechs[k];
                    int i=techs.IndexOf(tech);
                    if(i>=0 && Get(w["nations"],"tech",n*techs.Count+i)==1)
                        Cap("Technology: "+((string)Row("techs",i)["name"]??tech),tech=="P-45"?10:20);
                }
            }
            if(!heldDone) held=StaffBloc(n);
            if(held!=null)
            {
                var parts=new JArray();
                if(BlocInfoInto(parts,held,StaffKeyEos)>0)
                {
                    var groups=t["politicsConstants"]["PRINCIPLES"]["GROUPS"];
                    for(int k=0;k<parts.Count;k++)
                    {
                        var part=parts[k];
                        string groupId=((string)part["key"]).Split(':')[2];
                        Cap($"Trade League principle: {groups[groupId]["name"]} {held[groupId]}",(int)part["value"]);
                    }
                }
            }
            double levels=(double?)b["levels"]??0,counted=Math.Max(0,Math.Min(levels,cap)-1);
            lines.Insert(at,Info("eos",$"Economy of scale · {StaffNum(counted)} of {StaffNum(levels)} levels count (cap level {cap})","gear-run",.01*counted,StaffUnit("pct")));
        }

        partial void Production(string kind,string[] args,string id,ref JObject entry)
        {
            bool isOutput=kind=="output", isSprofit=kind=="sprofit";
            if(!isOutput && !isSprofit && kind!="bprofit" && kind!="buse") return;
            var lines=new JArray(); var links=new JArray();
            if(isOutput || isSprofit)
            {
                int s=Idx("states",args[0]);
                var srow=Row("states",s);
                string sid=(string)srow["id"], name=(string)srow["name"]??sid;
                var all=w["buildings"];
                if(all==null) throw new ArgumentNullException("source");
                IList<JToken> src=all as JArray ?? (IList<JToken>)new List<JToken>(all);
                int srcCount=src.Count;
                if(isSprofit)
                {
                    var pb=new List<JObject>(); var pv=new List<double>();
                    for(int i=0;i<srcCount;i++)
                    {
                        if(src[i] is JObject b && (int)b["state"]==s)
                        {
                            double v=WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Profit)??0;
                            if(v!=0){pb.Add(b);pv.Add(v);}
                        }
                    }
                    int cnt=pb.Count;
                    var absKeys=new double[cnt];
                    for(int i=0;i<cnt;i++) absKeys[i]=Math.Abs(pv[i]);
                    var order=StaffSortDesc(absKeys);
                    int shown=Math.Min(cnt,10);
                    if(shown>0)
                    {
                        var tables=StaffTables;
                        for(int k=0;k<shown;k++)
                        {
                            var b=pb[order[k]]; double v=pv[order[k]];
                            lines.Add(Line("b:"+b["id"],StaffType(tables,(string)b["type"]),"b-"+b["type"],v,StaffLink("bprofit:"+b["id"])));
                        }
                    }
                    if(cnt>10)
                    {
                        double rest=0;
                        for(int k=10;k<cnt;k++) rest+=pv[order[k]];
                        lines.Add(Line("rest",$"{cnt-10} other buildings","building",rest));
                    }
                    double total=0;
                    for(int k=0;k<cnt;k++) total+=pv[order[k]];
                    entry=StaffEntry(id,"Building profit: "+name,"coin","money",total,lines,new JArray("output:"+sid),
                        "Sales less wages, inputs and the rest, this week. Each building opens its own ledger.",true);
                    return;
                }
                // Phase 1: group keys in first-seen order (as GroupBy builds its lookup before any sums run).
                var gIndex=new Dictionary<string,int>();
                int gNull=-1;
                var gType=new List<string>(); var gMembers=new List<List<JObject>>();
                for(int i=0;i<srcCount;i++)
                {
                    if(src[i] is JObject b && (int)b["state"]==s)
                    {
                        string ty=(string)b["type"];
                        int g;
                        if(ty==null)
                        {
                            if(gNull<0){gNull=gType.Count;gType.Add(null);gMembers.Add(new List<JObject>());}
                            g=gNull;
                        }
                        else if(!gIndex.TryGetValue(ty,out g))
                        {
                            g=gType.Count; gIndex.Add(ty,g); gType.Add(ty); gMembers.Add(new List<JObject>());
                        }
                        gMembers[g].Add(b);
                    }
                }
                // Phase 2: per-group sums in group order, element order.
                int gc=gType.Count;
                var fType=new List<string>(gc); var fCount=new List<int>(gc); var fValList=new List<double>(gc);
                for(int g=0;g<gc;g++)
                {
                    var mem=gMembers[g];
                    double sum=0;
                    for(int m=0;m<mem.Count;m++)
                    {
                        var b=mem[m];
                        sum+=(WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Revenue)??0)-(WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Inputs)??0);
                    }
                    if(sum!=0){fType.Add(gType[g]);fCount.Add(mem.Count);fValList.Add(sum);}
                }
                int tc=fType.Count;
                var fVal=fValList.ToArray();
                var tOrder=StaffSortDesc(fVal);
                int tShown=Math.Min(tc,9);
                if(tShown>0)
                {
                    var tables=StaffTables;
                    for(int k=0;k<tShown;k++)
                    {
                        int o=tOrder[k];
                        string type=fType[o]; int count=fCount[o]; double v=fVal[o];
                        lines.Add(Line("b:"+type,StaffType(tables,type)+(count>1?$" ({count})":""),"b-"+type,v));
                    }
                }
                if(tc>9)
                {
                    double rest=0;
                    for(int k=9;k<tc;k++) rest+=fVal[tOrder[k]];
                    lines.Add(Line("rest",$"{tc-9} other building types","building",rest));
                }
                int nation=(int)Get(w["states"],"nation",s);
                int extraCount=BlocInfoInto(lines,StaffBloc(nation),StaffOutputKeys);
                double tTotal=0;
                for(int k=0;k<tc;k++) tTotal+=fVal[tOrder[k]];
                entry=StaffEntry(id,"Output: "+name,"gdp","money",tTotal,lines,links,
                    "GDP this week: what the buildings here sold less the goods they used up (value added, as the nation’s Output a year). Farms in subsistence farming and pops' own work are not in it.",true);
                entry["extraInfo"]=extraCount;
                entry["spark"]=new JObject {["field"]="sOutput",["axis"]="S",["index"]=s};
                return;
            }
            var bd=(JObject)w["buildings"][Building(args)]; var acct=WeeklyAccount.View(bd["acct"]);
            var tbl=StaffTables;
            var r=Recipes.Shared(tbl).ForBuilding(bd);
            string state=(string)Row("states",(int)bd["state"])["id"];
            if(kind=="bprofit")
            {
                double profit=(double?)acct?["profit"]??0;
                lines=Ledger(profit,new JArray {
                    Line("revenue","Sales","coin",(double?)acct?["revenue"]??0),
                    Line("wages","Wages","worker",-((double?)acct?["wages"]??0)),
                    Line("inputs","Inputs","crate",-((double?)acct?["inputs"]??0))
                },new JObject {["key"]="other",["label"]="Subsidy and licence fee",["icon"]="coin"});
                foreach(var item in r.Inputs) if(!item.IsService) links.Add($"price:{state}:{Row("goods",item.Index)["id"]}");
                entry=StaffEntry(id,"Profit: "+StaffName(tbl,bd),"b-"+bd["type"],"money",profit,lines,links,"This week.",true);
                entry["spark"]=null;
                return;
            }
            double factor=BuildingMetrics.Read(bd,BuildingMetrics.Field.InputFactor)??1;
            var run=BuildingMetrics.Read(bd,BuildingMetrics.Field.Run);
            lines.Add(Info("run","Staffed run","gear-run",run,StaffUnit("pct")));
            var services=(tbl.Has("services")?tbl.Rows("services"):tbl.Rows("goods").Where(g=>(string)g["kind"] is "service" or "freight")).ToArray();
            JArray slots=null; bool slotsDone=false;
            List<int> seen=null; IEnumerator<int> slotIt=null; bool slotEnd=false;
            bool Hit(int i)
            {
                if(!slotsDone){slots=acct?["shortInputs"] is JArray sa?sa:null;slotsDone=true;}
                if(slots==null) return false;
                if(seen==null){seen=new List<int>();slotIt=slots.Values<int>().GetEnumerator();}
                for(int k=0;k<seen.Count;k++) if(seen[k]==i) return true;
                while(!slotEnd)
                {
                    if(!slotIt.MoveNext()){slotEnd=true;break;}
                    int v=slotIt.Current;
                    seen.Add(v);
                    if(v==i) return true;
                }
                return false;
            }
            var inputs=r.Inputs;
            for(int i=0;i<inputs.Length;i++)
            {
                var x=inputs[i]; string item=(string)(x.IsService?services[x.Index]:Row("goods",x.Index))["id"];
                bool hit=Hit(i);
                lines.Add(Info($"fill_{i}",item+" delivered"+(hit?" · short":""),x.IsService?"crate":"g-"+item,Get(bd,"inFill",i,1),StaffUnit("pct")));
                if(hit && !x.IsService) links.Add($"price:{state}:{item}");
            }
            lines.Add(Info("factor","Throughput · the lowest input delivered","gauge",factor,StaffUnit("pct")));
            StaffScale(bd,lines);
            entry=StaffEntry(id,"Use: "+StaffName(tbl,bd),"gauge","pct",(run??0)*factor,lines,links);
        }
    }
}
```