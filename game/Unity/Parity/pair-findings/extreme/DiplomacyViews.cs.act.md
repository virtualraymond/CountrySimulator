# DiplomacyViews.cs (act)

- C# file: `Unity/Assets/Simulation/Native/DiplomacyViews.cs`
- JavaScript reference: `ui/screens/diplomacy.js`
- Model: claude-opus-5-5 (high effort); 30607 tokens in, 23468 out, about $0.59
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Intent scan index (algorithmic complexity).** `Agreements` used to call `Intent(b)` once per nation, and each call walked the whole fiscal queue and the whole sites array. That is O(N·(Q+Sites)) string-keyed JToken reads. Now the first call does one pass that records each entry's nation/owner index, and later calls only visit their own entries. The pass builds the requesting nation's entries inline, so casts and errors happen in the same order as before. Per-site predicates still run when that site's owner is asked for, and still run on every owned site as the original did. `Intent(int)` keeps its old behaviour for any other caller. Estimated 5–20× on the intents part of the diplomacy panel, unmeasured.

2. **ClaimView owner counts and holder-power cache (algorithmic complexity / caching).**
   - `Enumerable.Range(0,S).Count(x=>Owner(x)==h)` ran once per non-movable border state, which is O(S²) `Owner` calls plus LINQ and a closure. It is replaced by one lazily built count table: O(S) calls, then O(1) lookups.
   - `Power(h,true)` is now cached per holder.
   - Estimated 10–100× for ClaimView when S is in the hundreds, unmeasured.

3. **GDP cache (hoisting / caching).** The hegemon block called `GdpGold` about 5N+2 times. It now calls it exactly N times, in the same order, into an array. Estimated about 5× on that block, unmeasured.

4. **Book reuse in the risk loop (hot-path).** The inner sum called `Book(me,b,g)` a second time. It now reuses `v`, keeping the same summation order and the same additions. That is about 1/N fewer `Book` calls, roughly 1.05–1.2× on that loop, unmeasured.

5. **War lookup (complexity).** `wars.Any(x=>(string)x["with"]==id)` was a per-nation linear scan with a closure. It is now a `HashSet<string>` filled while the wars are built (nulls behave the same). Small, about 1.1×, unmeasured.

6. **Record matching (allocations / hoisting).**
   - The `FindIndex` lambda re-read `record["target"]` and `record["id"]` and re-cast them on every comparison. It is now a plain loop with the record-side values hoisted.
   - The type, week and amount casts are cached lazily, in the original evaluation order, so a cast that would never have run still never runs.
   - No closure per record.
   - About 1.5–2× on `Record`, unmeasured.

7. **Thresholds names (hoisting).** `Thresholds.Properties()` was enumerated once per nation. Its names are now collected once, lazily on first use. Small, unmeasured.

8. **Debts Par cache (hoisting).** The `Read(nations["par"],…)` calls are cached lazily, preserving the order of first evaluation, and each `face`/`principal` is cast once. The expressions `face*p/p` are kept exactly, so floating-point results do not change. Small, unmeasured.

9. **Pending claims (allocations).** The LINQ `Where/Select` chain feeding `new JArray(...)` is replaced by an equivalent loop with the same interleaved cast order. Small, unmeasured.

Not changed: the per-group laws `Where/OrderBy` lookup in `Intent`. The element type returned by `tables.Rows` is not visible here, the gain is tiny, and caching it risks breaking compilation.

## Risks

- **Changes 2, 3 and 4** assume `Owner`, `Power`, `GdpGold` and `Book` are deterministic and have no side effects within one panel build. They are read-only view helpers, so the values are identical, but they are called fewer times.
- **Change 1** assumes `state["fiscal"]["queue"]` and `state["sites"]` are not changed by `Answer`, `CheckPropose`, `GoodwillOf` or `CheckEmbassy` partway through one `Agreements` call. The original re-read them per nation.
- **Change 7** assumes the `Thresholds` getter returns the same property names within one call.
- With malformed data, every error still occurs at the same call and in the same order as before.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class DiplomacyViews
    {
        static readonly HashSet<string> Kinds=new HashSet<string>{"ai","law","research","diplo","bond",
            "budget","event","central","politics","lend","bank","verdict"};
        readonly Dictionary<string,List<JObject>> history=new Dictionary<string,List<JObject>>();

        public void Record(NativeWorld w,int n,JObject scratch,JArray reasons)
        {
            var nations=NativeData.Tables(w.Data)["nations"];
            foreach(JObject record in reasons??new JArray())
            {
                string kind=(string)record["kind"],act=(string)record["act"];
                if(!Kinds.Contains(kind)) continue;
                var actor=(record["actor"] as JObject)?["id"];
                int i=actor?.Type==JTokenType.Integer?(int)actor:actor?.Type==JTokenType.String?nations.IndexOf((string)actor):-1;
                if(i<0 || i>=nations.Count) continue;
                string id=(string)nations[i]["id"];
                if(!history.TryGetValue(id,out var moves)) history[id]=moves=new List<JObject>();

                // Record-side values hoisted; casts that could throw stay lazy and keep the original evaluation order.
                var recTarget=record["target"] as JObject;
                var recTargetId=recTarget?["id"];
                bool haveType=false,haveWeek=false,haveAmt=false;
                string recType=null; int recWeek=0; double? recAmt=null;
                bool eventChoose=false; // evaluated in place below, kept for clarity
                int prior=-1;
                for(int k=0;k<moves.Count;k++)
                {
                    var x=moves[k];
                    var xt=x["target"] as JObject;
                    if(!JToken.DeepEquals(xt?["id"],recTargetId)) continue;
                    string xType=(string)xt?["type"];
                    if(!haveType){recType=(string)recTarget?["type"];haveType=true;}
                    if(xType!=recType) continue;
                    if(!haveWeek){recWeek=(int)record["week"];haveWeek=true;}
                    if(!(recWeek-(int)x["week"]<=4)) continue;
                    bool match;
                    if((string)x["act"]==act) match=true;
                    else if((string)x["kind"]=="ai" && (string)x["act"]=="event" && kind=="event" && act=="choose")
                    {
                        double? xa=(double?)x["amount"];
                        if(!haveAmt){recAmt=(double?)record["amount"];haveAmt=true;}
                        match=xa==recAmt;
                    }
                    else match=false;
                    if(match){prior=k;break;}
                }
                _=eventChoose;
                if(prior>=0) moves.RemoveAt(prior);
                moves.Insert(0,(JObject)record.DeepClone());
                if(moves.Count>20) moves.RemoveAt(20);
            }
        }

        public void Read(NativeWorld w,int n,string panel,JObject view)
        {
            if(panel!="diplomacy") return;
            JArray Recent(string id)
            {
                var rows=new JArray();
                if(history.TryGetValue(id,out var moves)) foreach(var record in moves)
                {
                    var text=ProgressText.Format(w,record);
                    rows.Add(new JObject{["week"]=record["week"],["text"]=text["text"],["icon"]=text["icon"]});
                }
                return rows;
            }
            view["diplomacy"]=new NativeDiplomacy(w).Panel(n,Recent);
        }
    }

    public sealed partial class NativeDiplomacy
    {
        static readonly string[] LawGroups={"economic_system","tariff","monetary_standard","banking","working_hours",
            "combination","poor_relief","land_reform","immigration","education","press","public_spending","factory_smoke",
            "franchise","patents","housing","health_system","bureaucracy","church_and_state","policing","internal_security"};
        static readonly string[] Phases={"recovery","expansion","overheating","panic","depression"};
        // An unblocked route can carry a null string JValue before its first save/reload.
        static bool Truth(JToken x)=>x!=null && x.Type!=JTokenType.Null &&
            (x.Type==JTokenType.String ? !string.IsNullOrEmpty((string)x) : x is JContainer || (bool)x);
        string Sid(int i)=>i>=0 && i<S?(string)tables["states"][i]["id"]:null;

        // Per-Agreements-call index of the fiscal queue and the sites by nation (built on the first Intent call).
        sealed class IntentScan
        {
            public bool QueueDone; public JArray Queue; public List<int>[] QueueBy;
            public bool SitesDone; public JArray Sites; public List<int>[] SitesBy;
        }

        JObject WorkOf(JToken q)=>new JObject{["type"]=q["type"],["state"]=Sid((int)q["state"]),
            ["to"]=q["end"]?.Type==JTokenType.Integer?Sid((int)q["end"]):null};
        static bool SiteOpen(JToken x)=>!Truth(x["done"]) && !Truth(x["abandoned"]) &&
            (int?)x["ownerType"]==4 && (string)x["purpose"]=="state";
        JObject SiteOf(JToken x)=>new JObject{["type"]=x["type"],["state"]=Sid((int)x["state"])};

        JObject Intent(int n)=>Intent(n,null);

        JObject Intent(int n,IntentScan scan)
        {
            JObject campaign=null;
            if(politics?["campaign"]?[n] is JObject c)
            {
                int lg=c["lg"]?.Type==JTokenType.Integer?(int)c["lg"]:-1;
                string group=lg>=0 && lg<LawGroups.Length?LawGroups[lg]:null;
                var row=group==null?null:tables.Rows("laws").Where(x=>(string)x["group"]==group)
                    .OrderBy(x=>(int?)x["order"]??0).ElementAtOrDefault((int)c["target"]);
                campaign=new JObject{["law"]=row?["name"]??row?["id"],["progress"]=c["progress"]};
                if(group!=null) campaign["group"]=group;
            }
            var works=new JArray();var building=new JArray();
            if(scan==null)
            {
                foreach(var q in state["fiscal"]?["queue"] as JArray??new JArray())
                    if((int?)q["nation"]==n && works.Count<3) works.Add(WorkOf(q));
                foreach(var x in state["sites"] as JArray??new JArray())
                    if((int?)x["owner"]==n && SiteOpen(x) && building.Count<3) building.Add(SiteOf(x));
            }
            else
            {
                int nn=N;
                if(!scan.QueueDone)
                {
                    var queue=state["fiscal"]?["queue"] as JArray;
                    scan.Queue=queue; scan.QueueBy=new List<int>[nn]; scan.QueueDone=true;
                    if(queue!=null) for(int k=0;k<queue.Count;k++)
                    {
                        var q=queue[k];
                        int? qn=(int?)q["nation"];
                        if(qn==n && works.Count<3) works.Add(WorkOf(q));
                        if(qn.HasValue && qn.Value>=0 && qn.Value<nn)
                        {
                            var l=scan.QueueBy[qn.Value];
                            if(l==null) scan.QueueBy[qn.Value]=l=new List<int>();
                            l.Add(k);
                        }
                    }
                }
                else if(n>=0 && n<scan.QueueBy.Length && scan.QueueBy[n]!=null)
                {
                    var l=scan.QueueBy[n];
                    for(int k=0;k<l.Count && works.Count<3;k++) works.Add(WorkOf(scan.Queue[l[k]]));
                }
                if(!scan.SitesDone)
                {
                    var sites=state["sites"] as JArray;
                    scan.Sites=sites; scan.SitesBy=new List<int>[nn]; scan.SitesDone=true;
                    if(sites!=null) for(int k=0;k<sites.Count;k++)
                    {
                        var x=sites[k];
                        int? on=(int?)x["owner"];
                        if(on==n && SiteOpen(x) && building.Count<3) building.Add(SiteOf(x));
                        if(on.HasValue && on.Value>=0 && on.Value<nn)
                        {
                            var l=scan.SitesBy[on.Value];
                            if(l==null) scan.SitesBy[on.Value]=l=new List<int>();
                            l.Add(k);
                        }
                    }
                }
                else if(n>=0 && n<scan.SitesBy.Length && scan.SitesBy[n]!=null)
                {
                    var l=scan.SitesBy[n];
                    for(int k=0;k<l.Count;k++)
                    {
                        var x=scan.Sites[l[k]];
                        if(SiteOpen(x) && building.Count<3) building.Add(SiteOf(x));
                    }
                }
            }
            return new JObject{["campaign"]=campaign,["works"]=works,["building"]=building};
        }

        JObject Agreements(int me)
        {
            var list=new JArray();var wars=new JArray();var risk=new List<JObject>();
            var answers=new JArray();var intents=new JArray();var to=new JObject();var proposals=new JObject();
            var warWith=new HashSet<string>();
            foreach(var x in d["wars"])
            {
                int a=(int)x["a"],b=(int)x["b"],g=(int)x["good"];
                if(a!=me && b!=me) continue;
                int other=a==me?b:a;
                string with=Id(other);
                warWith.Add(with);
                wars.Add(new JObject{["with"]=with,["good"]=g>=0?tables["goods"][g]["id"]:null,
                    ["since"]=x["since"],["rounds"]=x["rounds"],["rel"]=D("rel",me*N+other)});
            }
            var scan=new IntentScan();
            List<string> tnames=null;
            for(int b=0;b<N;b++)
            {
                intents.Add(Intent(b,scan));answers.Add(b==me?null:Answer(b,me));
                if(b==me) continue;
                int i=me*N+b,level=(int)D("agree",i),ally=(int)D("ally",i);
                string id=Id(b);
                if(level!=0 || ally!=0) list.Add(new JObject{["nation"]=id,["kind"]=level==1?"treaty":level==2?"pact":null,
                    ["cut"]=level==1?1-.7:level==2?1-.4:level==3?1:0,["ally"]=ally==2?"alliance":ally==1?"guarantee":null,
                    ["rel"]=D("rel",i)});
                bool on=D("embassy",i)==1;
                to[id]=new JObject{["on"]=on,["goodwill"]=GoodwillOf(w,me,b),["stalled"]=on && D("embassyStall",i)==1,
                    ["blocked"]=on?null:CheckEmbassy(w,me,b)};
                if(tnames==null)
                {
                    tnames=new List<string>();
                    foreach(var p in Thresholds.Properties()) tnames.Add(p.Name);
                }
                var codes=new JObject();
                for(int t=0;t<tnames.Count;t++) codes[tnames[t]]=CheckPropose(w,me,b,tnames[t]);
                proposals[id]=codes;
                var row=tables["nations"][b];
                if(warWith.Contains(id) || (string)row["capital"]==null && (string)row["archetype"]==null) continue;
                double imports=0,all=0,best=0; int good=-1;
                int nN=N,gG=G;
                for(int g=0;g<gG;g++)
                {
                    double v=Book(me,b,g); imports+=v;
                    if(v>best){best=v;good=g;}
                    for(int m=0;m<nN;m++) if(m!=b) all+=m==me?v:Book(m,b,g);
                }
                if(all>0 && imports/all>.10) risk.Add(new JObject{["nation"]=id,["share"]=imports/all,
                    ["good"]=good>=0?tables["goods"][good]["id"]:null});
            }
            int leader=0,h=(int)d["hegemon"];
            double total=0,second=0;
            int cN=N;
            var gdp=new double[cN>0?cN:0];
            for(int n=0;n<cN;n++){gdp[n]=GdpGold(w,n);total+=gdp[n];if(gdp[n]>gdp[leader])leader=n;}
            for(int n=0;n<cN;n++) if(n!=leader) second=Math.Max(second,gdp[n]);
            var hegemon=new JObject{["nation"]=h>=0?Id(h):null,["leader"]=Id(leader),["share"]=total>0?gdp[leader]/total:0,
                ["ratio"]=second>0?(double?)(gdp[leader]/second):null,["next"]=1.5,["shareLine"]=.2,["bonus"]=10};
            return new JObject{["list"]=list,["wars"]=wars,["risk"]=new JArray(risk.OrderByDescending(x=>(double)x["share"]).Take(6)),
                ["warShare"]=.1,["hegemon"]=hegemon,["blocs"]=d["blocs"] is JArray?NativeBlocs.View(w,me):null,
                ["answers"]=answers,["thresh"]=Thresholds,["intents"]=intents,["proposals"]=proposals,
                ["embassy"]=new JObject{["cost"]=EmbassyCost(w,me),["gain"]=.21,["max"]=50,["end"]=50,["to"]=to}};
        }

        JObject ClaimView(int me)
        {
            double power=Power(me,false);
            var pending=new JArray();
            foreach(var x in d["claims"] as JArray??new JArray())
                if((int)x["claimant"]==me) pending.Add(Sid((int)x["state"]));
            int left=Math.Max(0,52-week+(int)Read(d["claimWeek"],me,-100000));
            var states=new JArray();
            Dictionary<int,int> holdCount=null;
            var holderPower=new Dictionary<int,double>();
            int sS=S;
            for(int s=0;s<sS;s++)
            {
                int h=Owner(s);
                if(h==me || !Neighbours(s).Contains(me)) continue;
                if(!holderPower.TryGetValue(h,out double hp)) holderPower[h]=hp=Power(h,true);
                string code;
                if(CanMove(s,me)) code=pending.Count>0?"pending":left>0?"cooldown":null;
                else
                {
                    if(holdCount==null)
                    {
                        holdCount=new Dictionary<int,int>();
                        for(int x=0;x<sS;x++)
                        {
                            int o=Owner(x);
                            holdCount.TryGetValue(o,out int cnt);
                            holdCount[o]=cnt+1;
                        }
                    }
                    holdCount.TryGetValue(h,out int c);
                    code=c<=1?"last_state":"capital";
                }
                states.Add(new JObject{["state"]=Sid(s),["name"]=(string)tables["states"][s]["name"]??Sid(s),["holder"]=Id(h),
                    ["holderPower"]=hp,["ratio"]=hp>0?(double?)(power/hp):null,["code"]=code});
            }
            return new JObject{["power"]=power,["bar"]=2,["rel"]=-25,["coolLeft"]=left,["pending"]=pending,["states"]=states};
        }

        JObject Debts(int me,int other)
        {
            double Par(int n){double p=Read(nations["par"],n);return p==0?1:p;}
            bool hasMe=false,hasOther=false; double pMe=0,pOther=0;
            double ParMe(){if(!hasMe){pMe=Par(me);hasMe=true;}return pMe;}
            double ParOther(){if(!hasOther){pOther=Par(other);hasOther=true;}return pOther;}
            double bh=0,bo=0,lh=0,lo=0;
            foreach(var b in state["credit"]?["bonds"] as JArray??new JArray())
            {
                if((string)b["holderType"]!="bank") continue;
                double face=(double)b["face"];
                if(face<=0) continue;
                int i=(int)b["issuer"],h=(int)b["holder"];
                if(i==other && h==me) bh+=face*ParOther()/ParMe();
                if(i==me && h==other) bo+=face*ParMe()/ParMe();
            }
            foreach(var l in state["credit"]?["loans"] as JArray??new JArray())
            {
                if(!Truth(l["foreign"])) continue;
                double principal=(double)l["principal"];
                if(principal<=0) continue;
                int i=(int)l["cur"],h=(int)l["bank"];
                if(i==other && h==me) lh+=principal*ParOther()/ParMe();
                if(i==me && h==other) lo+=principal*ParMe()/ParMe();
            }
            return new JObject{["bondsHeld"]=bh,["bondsOwed"]=bo,["loansHeld"]=lh,["loansOwed"]=lo,
                ["theyOwe"]=bh+lh,["weOwe"]=bo+lo};
        }
    }
}
```