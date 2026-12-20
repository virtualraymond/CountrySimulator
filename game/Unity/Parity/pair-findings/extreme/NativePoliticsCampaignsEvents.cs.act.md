# NativePoliticsCampaignsEvents.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePoliticsCampaignsEvents.cs`
- JavaScript reference: `core/politics/enactevents.js`
- Model: claude-opus-5-5 (high effort); 20659 tokens in, 32177 out, about $0.73
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

Ranked from largest to smallest expected gain. All speedups are estimates and unmeasured.

1. **Per-draw stat cache in a new `CampaignBinder`** (caching / algorithmic).
   - Previously, `CampaignStat` rescanned every state × profession for every `stat` condition of every event in a draw.
   - It now runs once per distinct stat per draw, because evaluation is read-only during the draw.
   - Estimated gain: about 10–100× on stat-heavy draws, scaling with the number of events using stats.
2. **Per-draw caches of `Stance`, `CampaignRelevant`, mood, clout, cabinet and the law rows** (caching / data layout).
   - Previously these were recomputed for each (condition, group) pair and for each event: up to 8 × conditions × events calls.
   - Now there are at most 8 `Stance` calls per draw, and `LawRow` is computed once.
   - Estimated gain: about 5–20× on role binding.
3. **`CampaignStat` inner loop** (hot-path hoisting / repeated parsing).
   - The profession id (`w.Data["professions"]["rows"][i]["id"]`) used to be looked up and string-compared for every (state, profession). It is now resolved once per profession, lazily, so error order is kept.
   - `pin["nS"]`, `w.State["states"]["nation"]` and the jobless/city column are hoisted out of the loop.
   - Estimated gain: about 3–10× for each stat computation that still runs.
4. **`Solve` rewritten with index-based recursion** (allocations).
   - It now uses an (optional head, index) representation instead of `Skip().ToArray()` / `Concat().ToArray()`.
   - Roles live on a push/pop stack instead of `DeepClone` per candidate.
   - Candidates use pooled per-depth buffers with a stable insertion sort, replacing `Where` + `OrderByDescending`. The stable sort keeps exactly the same order, including ties and NaN.
   - The roles `JObject` is built only on success, with identical property order.
   - Estimated gain: about 3–5× on the solver's own overhead, and allocations go to near zero.
5. **`DrawCampaignEvent` cooldown check** (algorithmic).
   - `fired.Any(...)` per event, which was O(E·F), is replaced by a lazily built hash set of this nation's fired ids, giving O(E+F).
   - `LawKeys[lg]` is hoisted lazily.
   - Estimated gain: about 2–10× on that check.
6. **`LawCards`: one `Gather(w)` shared across all options** (caching).
   - Previously each option with a payment re-gathered all inputs. Nothing mutates the world between the option checks when `choice==null`.
   - This uses a new internal `OptionOpen(..., ref JObject pin)` overload; the public `OptionOpen` is unchanged.
   - Estimated gain: about N× for cards with N paying options.
7. **`CampaignPay`** (hot-path hoisting).
   - `PVal("lean")` does not depend on the state, so it is now read once per profession instead of once per (state, profession).
   - `nS` and the nation column are hoisted. The arithmetic expression `x*lean/100` is unchanged.
   - Estimated gain: about 2–4×.
8. **Small allocation cuts** (allocations).
   - `WhoGroups`: LINQ `Range`/`Where`/`ToArray` replaced by loops, and the double `Array.IndexOf` call reduced to one.
   - `LawCards`: cached option letters, and the event lookup no longer uses a closure.
   - Estimated gain: about 1.1–1.5× locally.

## 2. Risks

- **Caches (changes 1, 2, 6)** assume that `Stance`, `CampaignRelevant`, `PVal`, `LawRow`, `CampaignStat`, `Gather` and `WeeklyCost` are pure reads (deterministic, no side effects) within one draw or one card view. Nothing in this file mutates state during those phases. If any of those functions has hidden side effects, results could differ.
- **Fired-id hash set (change 5)** evaluates the `nation` field of every fired entry, and the `ev` field of this nation's entries, up front. A malformed saved entry that the old short-circuiting scan never reached could now throw. Entries written by this code are always well-formed.
- **The C# is kept identical to its current behaviour; no attempt is made to "fix" it towards the JS.** Existing C#/JS differences are left untouched:
  - `literacy` and `jobless` stats are computed differently.
  - Condition checks are evaluated in a different order.
  - There is no `alive()` check inside `CampaignEffects`.
  - Aligning these would change results and may need other files.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;
using static Ledger.Simulation.CampaignFields;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        public static double[] StanceGains(NativeWorld w,int n,JToken lg,int step)=>CampaignGains(w,n,lg,step);
        public static JObject NewCampaign(NativeWorld w,int n,JToken lg,int target)
        {
            var c=new JObject { ["lg"]=lg, ["target"]=target, ["progress"]=0, ["start"]=w.State["week"], ["paidWeeks"]=0,
                ["unpaid"]=0, ["half"]=0, ["conceded"]=new JArray(), ["patron"]=new JArray(), ["hist"]="", ["spent"]=0,
                ["stalled"]=0, ["held"]=0, ["phase"]=0, ["setbacks"]=0, ["checks"]=0, ["next"]=(int?)null, ["last"]=(string)null,
                ["mods"]=new JArray(), ["fired"]=new JArray() };
            w.State["politics"]["campaign"][n]=c;
            return c;
        }
        static bool CampaignRelevant(NativeWorld w,int n,int g)
        {
            int k=8*n+g;
            return ((int)PVal(w,"cabinet",n)&(1<<g))!=0||PVal(w,"ruling",n,-1)==g||PVal(w,"party",k,-1)>=0||
                PVal(w,"clout",k)>=(PVal(w,"rank",k)!=0?.04:.05);
        }
        static double CampaignStat(NativeWorld w,JObject pin,int n,string stat)
        {
            var headCounts=new NativeWorld.NumericColumn(w,pin["heads"]);
            var literacy=new NativeWorld.NumericColumn(w,pin["lit"]);
            int np=Scalar.Integer(pin["nP"]);double h=0,u=0,pe=0,weighted=0;
            bool isLit=stat=="literacy";
            int nS=Scalar.Integer(pin["nS"]);
            JToken nationCol=null;bool haveNationCol=false;
            JToken profRows=null;bool haveProfRows=false;
            JToken shareCol=null;bool haveShareCol=false;
            sbyte[] peasant=null;
            for(int s=0;s<nS;s++)
            {
                if(!haveNationCol){nationCol=w.State["states"]["nation"];haveNationCol=true;}
                if(Read(w,nationCol,s)!=n)continue;
                u=Math.Max(u,PVal(w,"unrest",s));
                int b=s*np;
                if(isLit)
                {
                    for(int i=0;i<np;i++)
                    {
                        int k=b+i;
                        double x=headCounts.At(k);
                        h+=x;weighted+=x*literacy.At(k);
                    }
                    continue;
                }
                double hs=0;
                for(int i=0;i<np;i++)
                {
                    double x=headCounts.At(b+i);
                    hs+=x;
                    if(peasant==null)peasant=new sbyte[np];
                    sbyte f=peasant[i];
                    if(f==0)
                    {
                        if(!haveProfRows){profRows=w.Data["professions"]["rows"];haveProfRows=true;}
                        var id=Scalar.Text(profRows[i]["id"]);
                        f=(id=="cottagers"||id=="farmers")?(sbyte)1:(sbyte)2;
                        peasant[i]=f;
                    }
                    if(f==1)pe+=x;
                }
                h+=hs;
                if(!haveShareCol){shareCol=pin[stat=="jobless"?"jobless":"city"];haveShareCol=true;}
                weighted+=hs*Scalar.Real(shareCol[s]);
            }
            return stat=="turmoil"?u:h>0?(stat=="peasants"?pe:weighted)/h:0;
        }

        /// <summary>Role binder with per-draw caches; evaluation is read-only so values are shared between events.</summary>
        sealed class CampaignBinder
        {
            readonly NativeWorld w;readonly JObject pin;readonly int n;readonly JObject c;
            readonly int dest,cur;readonly JToken rows;
            readonly int[] stance=new int[8];readonly bool[] stanceKnown=new bool[8];
            readonly sbyte[] relevant=new sbyte[8];
            readonly double[] mood=new double[8];readonly bool[] moodKnown=new bool[8];
            readonly double[] clout=new double[8];readonly bool[] cloutKnown=new bool[8];
            int cabinet;bool cabinetKnown;
            Dictionary<string,double> stats;
            readonly List<string> roleNames=new List<string>(2);
            readonly List<int> roleVals=new List<int>(2);
            readonly List<int[]> candBufs=new List<int[]>();
            JArray needs;

            public CampaignBinder(NativeWorld w,JObject pin,int n,JObject c)
            {
                this.w=w;this.pin=pin;this.n=n;this.c=c;
                int lg=Scalar.Integer(c["lg"]);
                dest=LawRow(w,lg,Scalar.Integer(c["target"]));
                cur=LawRow(w,lg,(int)PVal(w,"law",n*21+lg));
                rows=w.Data["laws"]["rows"];
            }

            static int MoodValue(string key)=>key switch{"happy"=>1,"neutral"=>0,"unhappy"=>-1,_=>-2};

            int StanceOf(int g)
            {
                if(!stanceKnown[g]){stance[g]=Stance(w,n,g,dest);stanceKnown[g]=true;}
                return stance[g];
            }
            bool RelevantOf(int g)
            {
                if(relevant[g]==0)relevant[g]=CampaignRelevant(w,n,g)?(sbyte)1:(sbyte)2;
                return relevant[g]==1;
            }
            double MoodOf(int g)
            {
                if(!moodKnown[g]){mood[g]=PVal(w,"mood",n*8+g);moodKnown[g]=true;}
                return mood[g];
            }
            double CloutOf(int g)
            {
                if(!cloutKnown[g]){clout[g]=PVal(w,"clout",n*8+g);cloutKnown[g]=true;}
                return clout[g];
            }
            int Cabinet()
            {
                if(!cabinetKnown){cabinet=(int)PVal(w,"cabinet",n);cabinetKnown=true;}
                return cabinet;
            }
            double Stat(string stat)
            {
                if(stat==null)return CampaignStat(w,pin,n,stat);
                stats??=new Dictionary<string,double>();
                if(stats.TryGetValue(stat,out var v))return v;
                v=CampaignStat(w,pin,n,stat);
                stats[stat]=v;
                return v;
            }

            bool Match(JToken cd,int g)
            {
                if(cd["group"]!=null&&Scalar.Text(cd["group"])!=GroupKeys[g])return false;
                if(cd["stance"]!=null)
                {
                    if(cd["group"]==null&&!RelevantOf(g))return false;
                    int st=StanceOf(g);
                    string want=Scalar.Text(cd["stance"]);
                    if(want=="support"?st<=0:want=="oppose"?st>=0:st!=0)return false;
                }
                double md=MoodOf(g);
                if(cd["mood"]!=null&&md!=MoodValue(Scalar.Text(cd["mood"])))return false;
                if(cd["moodAtMost"]!=null&&md>MoodValue(Scalar.Text(cd["moodAtMost"])))return false;
                if(cd["moodAtLeast"]!=null&&md<MoodValue(Scalar.Text(cd["moodAtLeast"])))return false;
                if(cd["ruling"]!=null&&((Cabinet()&(1<<g))!=0)!=Scalar.Flag(cd["ruling"]))return false;
                return !(CloutOf(g)<Scalar.OptionalReal(cd["cloutAtLeast"]));
            }

            bool Holds(JToken cd)
            {
                if(cd["not"]!=null)return !Holds(cd["not"]);
                if(cd["any"]!=null)
                {
                    foreach(var x in (IEnumerable<JToken>)cd["any"])if(Holds(x))return true;
                    return false;
                }
                if(cd["group"]!=null||cd["stance"]!=null)
                {
                    for(int g=0;g<8;g++)if(Match(cd,g))return true;
                    return false;
                }
                if(cd["enacting"]!=null)return cd["enacting"].Values<string>().Contains(Scalar.Text(rows[dest]["id"]));
                if(cd["has"]!=null)return cd["has"].Values<string>().Contains(Scalar.Text(rows[cur]["id"]));
                if(cd["direction"]!=null)return (Scalar.Integer(rows[dest]["order"])>Scalar.Integer(rows[cur]["order"]))==(Scalar.Text(cd["direction"])=="up");
                if(cd["phaseAtLeast"]!=null)return Scalar.Integer(c["phase"])>=Scalar.Integer(cd["phaseAtLeast"]);
                if(cd["setbacksAtLeast"]!=null)return Scalar.Integer(c["setbacks"])>=Scalar.Integer(cd["setbacksAtLeast"]);
                if(cd["stat"]==null)return false;
                double stat=Stat(Scalar.Text(cd["stat"]));
                return !(stat<Scalar.OptionalReal(cd["atLeast"])||stat>Scalar.OptionalReal(cd["atMost"]));
            }

            int[] Buf(int depth)
            {
                while(candBufs.Count<=depth)candBufs.Add(new int[8]);
                return candBufs[depth];
            }

            JObject BuildRoles()
            {
                var o=new JObject();
                for(int k=0;k<roleNames.Count;k++)o[roleNames[k]]=roleVals[k];
                return o;
            }

            // rest = [head] ++ needs[i..] when head != null, else needs[i..]
            JObject Solve(JToken head,int i,int depth)
            {
                if(head==null&&i==needs.Count)return BuildRoles();
                var cd=head??needs[i];
                int ti=head!=null?i:i+1;
                if(cd["any"] is JArray branches)
                {
                    foreach(var b in branches)if(Solve(b,ti,depth+1) is JObject match)return match;
                    return null;
                }
                if(cd["group"]==null&&cd["stance"]==null)return Holds(cd)?Solve(null,ti,depth+1):null;
                string role=Scalar.Text(cd["as"]);
                var cand=Buf(depth);int cnt=0;
                for(int g=0;g<8;g++)if(Match(cd,g))cand[cnt++]=g;
                // stable sort, descending by clout (same as OrderByDescending)
                for(int a=1;a<cnt;a++)
                {
                    int x=cand[a];double kx=CloutOf(x);int b=a-1;
                    while(b>=0&&CloutOf(cand[b]).CompareTo(kx)<0){cand[b+1]=cand[b];b--;}
                    cand[b+1]=x;
                }
                for(int j=0;j<cnt;j++)
                {
                    int g=cand[j];bool pushed=false;
                    if(role!=null)
                    {
                        int idx=roleNames.IndexOf(role);
                        if(idx>=0){if(roleVals[idx]!=g)continue;}
                        else
                        {
                            if(roleVals.Contains(g))continue;
                            roleNames.Add(role);roleVals.Add(g);pushed=true;
                        }
                    }
                    var match=Solve(null,ti,depth+1);
                    if(pushed){roleNames.RemoveAt(roleNames.Count-1);roleVals.RemoveAt(roleVals.Count-1);}
                    if(match!=null)return match;
                }
                return null;
            }

            public JObject Bind(JArray needs)
            {
                if(needs==null)throw new ArgumentNullException("source");
                this.needs=needs;
                roleNames.Clear();roleVals.Clear();
                return Solve(null,0,0);
            }
        }

        static JObject BindCampaignRoles(NativeWorld w,JObject pin,int n,JObject c,JArray needs)
        {
            return new CampaignBinder(w,pin,n,c).Bind(needs);
        }
        static void DrawCampaignEvent(NativeWorld w,JArray reasons,JObject scratch,JObject pin,int n,JObject c,string result)
        {
            var p=w.State["politics"];
            if((Scalar.OptionalInteger(p["eventsOff"])??1)==1||c["lg"].Type!=JTokenType.Integer||
                !(w.Data["enact_events"]?["rows"] is JArray events)||events.Count==0)return;
            int week=Scalar.Integer(w.State["week"]);
            var fired=new JArray((p["enactFired"] as JArray??new JArray()).Where(x=>week-Scalar.Integer(x["week"])<260));
            p["enactFired"]=fired;
            var list=new List<(string id,JObject roles,double weight)>();
            double total=0;
            CampaignBinder binder=null;
            HashSet<string> firedHere=null;
            string lawKey=null;bool lawKeyKnown=false;
            foreach(var ev in events)
            {
                string id=Scalar.Text(ev["id"]),group=Scalar.Text(ev["group"]);
                double weight=Scalar.OptionalReal(ev["when"][result])??0;
                if(weight<=0)continue;
                if(group!="any")
                {
                    if(!lawKeyKnown){lawKey=LawKeys[Scalar.Integer(c["lg"])];lawKeyKnown=true;}
                    if(group!=lawKey)continue;
                }
                if(c["fired"].Values<string>().Contains(id))continue;
                if(firedHere==null)
                {
                    firedHere=new HashSet<string>();
                    foreach(var x in fired)if(Scalar.Integer(x["nation"])==n)firedHere.Add(Scalar.Text(x["ev"]));
                }
                if(firedHere.Contains(id))continue;
                var needs=(JArray)ev["needs"];
                binder??=new CampaignBinder(w,pin,n,c);
                var roles=binder.Bind(needs);
                if(roles!=null){list.Add((id,roles,weight));total+=weight;}
            }
            if(list.Count==0)return;
            double roll=w.Random["politics"].Next()*total;
            var pick=list[list.Count-1];
            for(int i=0;i<list.Count;i++){var item=list[i];if(roll<item.weight){pick=item;break;}roll-=item.weight;}
            ((JArray)c["fired"]).Add(pick.id);
            fired.Add(new JObject { ["nation"]=n, ["ev"]=pick.id, ["week"]=week });
            var unit=new JObject { ["ev"]=pick.id, ["roles"]=pick.roles, ["lg"]=c["lg"], ["target"]=c["target"],
                ["start"]=c["start"], ["result"]=result };
            NativeEvents.Open(w,reasons,scratch,new JObject { ["event"]=pick.id, ["nation"]=n, ["unit"]=unit, ["kind"]="enactment" });
        }
        internal static bool CampaignMatches(JObject c,JToken unit)=>c!=null&&unit is JObject&&
            JToken.DeepEquals(c["lg"],unit["lg"])&&JToken.DeepEquals(c["target"],unit["target"])&&JToken.DeepEquals(c["start"],unit["start"]);
        public static int[] WhoGroups(NativeWorld w,int n,JObject c,JObject roles,JToken who)
        {
            string key=Scalar.Text(who);
            if(key=="A"||key=="B")return roles?[key]!=null?new[]{Scalar.Integer(roles[key])}:Array.Empty<int>();
            if(key=="all")return new[]{0,1,2,3,4,5,6,7};
            int gi=Array.IndexOf(GroupKeys,key);
            if(gi>=0)return new[]{gi};
            var st=CampaignGains(w,n,c["lg"],Scalar.Integer(c["target"]));
            bool sup=key=="supporters";
            Span<int> buf=stackalloc int[8];int cnt=0;
            for(int g=0;g<8;g++)if(CampaignRelevant(w,n,g)&&(sup?st[g]>0:st[g]<0))buf[cnt++]=g;
            if(cnt==0)return Array.Empty<int>();
            var res=new int[cnt];
            for(int i=0;i<cnt;i++)res[i]=buf[i];
            return res;
        }
        public static bool OptionOpen(NativeWorld w,JObject ev,JObject option,JObject card)
        {
            JObject pin=null;
            return OptionOpen(w,ev,option,card,ref pin);
        }
        internal static bool OptionOpen(NativeWorld w,JObject ev,JObject option,JObject card,ref JObject pin)
        {
            if(!option["effects"].Any(x=>x["pay"]!=null))return true;
            int n=Scalar.Integer(card["nation"]);var c=w.State["politics"]["campaign"][n] as JObject;
            if(!CampaignMatches(c,card["unit"]))return false;
            double k=0;
            foreach(var ef in option["effects"])if(ef["pay"] is JObject pay)
                k+=Scalar.Real(pay["k"])*WhoGroups(w,n,c,card["unit"]["roles"] as JObject,pay["who"]).Length;
            return Read(w,w.State["nations"]["treasury"],n)>=k*WeeklyCost(w,pin??=Gather(w),n);
        }
        static void CampaignPay(NativeWorld w,JObject pin,int n,int g,double amount)
        {
            var headCounts=new NativeWorld.NumericColumn(w,pin["heads"]);
            int cap=CampaignCapital(w,n),np=Scalar.Integer(pin["nP"]);
            if(amount<=0||cap<0)return;
            var weights=new double[np];double total=0,paid=0;
            int nS=Scalar.Integer(pin["nS"]);
            JToken nationCol=null;bool haveNationCol=false;
            double[] lean=null;
            for(int s=0;s<nS;s++)
            {
                if(!haveNationCol){nationCol=w.State["states"]["nation"];haveNationCol=true;}
                if(Read(w,nationCol,s)!=n)continue;
                if(lean==null)
                {
                    lean=new double[np];
                    for(int i=0;i<np;i++)lean[i]=PVal(w,"lean",(n*np+i)*8+g);
                }
                int b=s*np;
                for(int i=0;i<np;i++)weights[i]+=headCounts.At(b+i)*lean[i]/100;
            }
            for(int i=0;i<np;i++)total+=weights[i];
            if(total>0)
            {
                for(int i=0;i<np;i++)if(weights[i]>0)paid+=NativeMoney.HhPayIn(w,4,n,cap,amount*weights[i]/total,i);
            }
            else paid=NativeMoney.HhPayIn(w,4,n,cap,amount,"heads");
            if(w.State["fiscal"] is JObject)NativePublicFinance.BookSpend(w,n,13,paid);
        }
        internal static void CampaignEffects(NativeWorld w,JArray reasons,int n,JObject c,JObject roles,JArray effects,string code)
        {
            var p=w.State["politics"];int week=Scalar.Integer(w.State["week"]);JObject pin=null;
            foreach(var ef in effects)
            {
                if(ef["enact"] is JObject mod)
                {
                    var mods=(JArray)(c["mods"]??=new JArray());
                    var value=new JObject{["name"]=mod["name"],["success"]=mod["success"]??0,["speed"]=mod["speed"]??0,["ev"]=code};
                    var old=mods.FirstOrDefault(x=>Scalar.Text(x["name"])==Scalar.Text(mod["name"]));
                    if(old==null)mods.Add(value);else old.Replace(value);
                }
                else if(ef["approval"] is JObject a)
                {
                    foreach(int g in WhoGroups(w,n,c,roles,a["who"]))((JArray)p["memory"]).Add(new JObject{["nation"]=n,["group"]=g,
                        ["value"]=a["value"],["until"]=week+Scalar.Integer(a["weeks"]),["code"]=code});
                }
                else if(ef["org"] is JObject org)
                {
                    var mult=(JArray)(p["orgMult"]??=new JArray());
                    foreach(int g in WhoGroups(w,n,c,roles,org["who"]))mult.Add(new JObject{["nation"]=n,["group"]=g,["mult"]=org["mult"],
                        ["until"]=week+Scalar.Integer(org["weeks"]),["code"]=code});
                }
                else if(ef["turmoil"]!=null)
                {
                    for(int s=0;s<Scalar.Integer(w.State["dims"]["nStates"]);s++)if(Read(w,w.State["states"]["nation"],s)==n)
                        NativeMovements.AddUnrest(w,s,Scalar.Real(ef["turmoil"]));
                }
                else if(ef["pay"] is JObject pay)
                {
                    pin??=Gather(w);
                    double each=Scalar.Real(pay["k"])*WeeklyCost(w,pin,n);
                    foreach(int g in WhoGroups(w,n,c,roles,pay["who"]))CampaignPay(w,pin,n,g,Math.Min(each,Read(w,w.State["nations"]["treasury"],n)));
                }
            }
            foreach(var ef in effects)if(ef["phase"]!=null)
            {
                int phase=Math.Max(0,Math.Min(3,(Scalar.OptionalInteger(c["phase"])??0)+Scalar.Integer(ef["phase"])));
                c["phase"]=phase;c["progress"]=phase/3d;
            }
            foreach(var ef in effects)if(ef["setback"]!=null)
            {
                c["setbacks"]=Math.Max(0,(Scalar.OptionalInteger(c["setbacks"])??0)+Scalar.Integer(ef["setback"]));
                if(Scalar.Integer(c["setbacks"])>=3){CampaignFail(w,reasons,n,c);break;}
            }
        }
    }

    public static partial class NativeEvents
    {
        static readonly string[] LawCardLetters=
            {"A","B","C","D","E","F","G","H","I","J","K","L","M","N","O","P","Q","R","S","T","U","V","W","X","Y","Z"};

        static partial void LawCards(NativeWorld w,JObject card,ref JArray choices,ref bool stale,JArray reasons,JObject scratch,string choice)
        {
            var rowsTok=w.Data["enact_events"]?["rows"];
            if(rowsTok==null)return;
            JToken found=null;string eventId=null;bool haveEventId=false;
            foreach(var x in (IEnumerable<JToken>)rowsTok)
            {
                string xid=Scalar.Text(x["id"]);
                if(!haveEventId){eventId=Scalar.Text(card["event"]);haveEventId=true;}
                if(xid==eventId){found=x;break;}
            }
            if(!(found is JObject ev))return;
            int n=Scalar.Integer(card["nation"]);var c=w.State["politics"]["campaign"][n] as JObject;
            stale=!NativePolitics.CampaignMatches(c,card["unit"]);
            choices=new JArray();
            int i=0;
            JObject pin=null;
            foreach(JObject option in ev["options"])
            {
                string id=i<LawCardLetters.Length?LawCardLetters[i]:((char)('A'+i)).ToString();
                i++;
                if(choice==null&&NativePolitics.OptionOpen(w,ev,option,card,ref pin))choices.Add(id);
                if(choice==id&&!stale)NativePolitics.CampaignEffects(w,reasons,n,c,card["unit"]["roles"] as JObject,(JArray)option["effects"],Scalar.Text(ev["id"]));
            }
        }
    }
}
```