# NativePoliticsCampaignsImposition.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePoliticsCampaignsImposition.cs`
- JavaScript reference: `core/politics/imposition.js`
- Model: claude-opus-5-5 (high effort); 11013 tokens in, 12953 out, about $0.30
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

1. **`Impose` AI answer: no throwaway objects** (allocations / hot path). `Weight` used to allocate a `double[]` and run a LINQ `Count` with a closure on every call. It now uses a static array and a counting loop. The weights `Sum()` is a plain loop, and the choice names come from a static array. The `AskOptions` JObject plus its `Scalar.Flag` reads is replaced by a private two-bool helper with the same call order. Estimate: about 2–4× on this code path. Unmeasured.
2. **`Rights` bloc-membership test: fast path** (data layout / allocations). `x["members"].Values<int>().Contains(t)` went through a generic converter and a LINQ enumerator for each bloc. It now does a direct scan of the `JArray` for in-range `long` values, which gives the same result as `Convert.ChangeType(long→int)`. Anything unusual (non-array, non-`long`, out of range) falls back to the original expression. `Rights` runs on every `Month` entry and every `Check`. Estimate: about 2–3× on this check. Unmeasured.
3. **`Month`: fewer repeated lookups** (hot-path restructuring / allocations).
   - `list.OfType<JObject>().ToArray()` is now a single manual copy.
   - `Enacting` was evaluated twice in a row (directly, then inside `CanEnact`) with no state change between the two calls. It is now computed once and passed into `CanEnact`.
   - The `IMPOSE` rules token is cached lazily on first use, so it is still only read when that point is reached.
   - Estimate: about 1.3–1.8× per open entry. Unmeasured.
4. **`Pending`, `Check` cooldown lookup and `Bump` bloc lookup: LINQ removed** (allocations). `OfType`/`FirstOrDefault` closures and enumerators are replaced with indexed loops that keep the same first-match order. `Pending` is called by every `Answer`, `AskOptions` and `CheckAnswer`. Estimate: about 1.5–2× on these lookups. Unmeasured.
5. **`imposeCool` filtering without LINQ** (allocations). `Where` plus a closure is replaced by a loop that `Add`s into a new `JArray`. Newtonsoft still clones parented tokens on `Add`, exactly as the original constructor did. Estimate: about 1.2×. Unmeasured.
6. **`Bump` notices** (allocations). The two-element `string[]` loop is unrolled. Calls stay in the same order with the same field values. Estimate: small. Unmeasured.

## 2. Risks

None. Each change keeps evaluation order, exception behaviour and outputs the same:
- When `blocs` is null, `Bump` still throws `ArgumentNullException`, as `FirstOrDefault` did.
- The membership fallback reuses the original `Values<int>().Contains` expression.
- The weights sum cannot overflow at these sizes, so dropping LINQ's checked `Sum` changes nothing.

A larger possible gain would be to pass the pending entry `x` directly into `Answer` instead of re-scanning with `Pending`, as the JS reference does. I left this out: it would change which entry is answered if duplicate targets ever exist, and it would need an internal overload agreed with other callers.

## 3. Optimised file

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using static Ledger.Simulation.CampaignFields;

namespace Ledger.Simulation
{
    public static class NativeImposition
    {
        static readonly double[] AskSteps={.1,.15,.2,.25,.3,.35,.4};
        static readonly string[] AskChoices={"enact","enact_cancel","defer","refuse"};

        internal static JObject Pending(NativeWorld w,int n)
        {
            if(!(w.State["diplo"]?["impose"] is JArray list))return null;
            for(int i=0;i<list.Count;i++)
                if(list[i] is JObject x&&Scalar.Integer(x["target"])==n)return x;
            return null;
        }
        static int Edu(NativeWorld w,int n)=>(int)PVal(w,"law",21*n+9);
        static JObject Current(NativeWorld w,int n)=>w.State["politics"]["campaign"][n] as JObject;
        static bool Enacting(NativeWorld w,int n,int step)
        {
            var c=Current(w,n);
            return c?["lg"]?.Type==JTokenType.Integer&&Scalar.Integer(c["lg"])==9&&Scalar.Integer(c["target"])==step;
        }
        public static double Chance(NativeWorld w,int t,int lg,int step)
        {
            var o=NativePolitics.Odds(w,t,lg,step);
            return Scalar.Real(o["pass"])+Scalar.Real(o["adv"]);
        }
        static bool HasMember(JToken bloc,int t)
        {
            var members=bloc["members"];
            if(members is JArray arr)
            {
                bool simple=true;
                for(int i=0;i<arr.Count;i++)
                {
                    if(arr[i] is JValue v&&v.Value is long l&&l>=int.MinValue&&l<=int.MaxValue)
                    {
                        if((int)l==t)return true;
                    }
                    else{simple=false;break;}
                }
                if(simple)return false;
            }
            return members.Values<int>().Contains(t);
        }
        static string Rights(NativeWorld w,int leader,int t,int step)
        {
            if(leader==t)return "self";
            var d=w.State["diplo"];
            JToken bloc=null;
            if(d?["blocs"] is JArray blocs)
                for(int i=0;i<blocs.Count;i++)
                {
                    var b=blocs[i];
                    if(HasMember(b,t)){bloc=b;break;}
                }
            if(Scalar.OptionalInteger(bloc?["leader"])!=leader||Read(w,d["union"],t,-1)!=leader)return "not_leader";
            if(!(NativeBlocs.Fx(w,leader,"imposeEdu")>0))return "principle";
            return Edu(w,leader)!=step?"leader_law":null;
        }
        public static string Check(NativeWorld w,int n,int m)
        {
            int step=Edu(w,n);
            var why=Rights(w,n,m,step);
            if(why!=null)return why;
            if(Edu(w,m)==step)return "same_law";
            if(Pending(w,m)!=null)return "pending";
            JToken cool=null;
            if(w.State["diplo"]["imposeCool"] is JArray cools)
                for(int i=0;i<cools.Count;i++)
                {
                    var k=cools[i];
                    if(Scalar.Integer(k["nation"])==m){cool=k;break;}
                }
            if(Scalar.OptionalInteger(cool?["until"])>Scalar.Integer(w.State["week"]))return "cooldown";
            return NativePolitics.CampaignGate(w,m,9,step)!=null?"gate":null;
        }
        public static string CanEnact(NativeWorld w,int n,int step)=>CanEnact(w,n,step,Enacting(w,n,step));
        static string CanEnact(NativeWorld w,int n,int step,bool enacting)
        {
            if(enacting)return "enacting";
            if(NativePolitics.RetryWeek(w,n,9,step)>Scalar.Integer(w.State["week"]))return "locked";
            return NativePolitics.CampaignGate(w,n,9,step)!=null?"gate":null;
        }
        public static string CheckAnswer(NativeWorld w,int n,string choice)
        {
            var x=Pending(w,n);
            if(Scalar.Text(x?["stage"])!="open")return "none";
            return choice=="refuse"?null:choice=="enact"?CanEnact(w,n,Scalar.Integer(x["step"])):"bad_args";
        }
        static void AskFlags(NativeWorld w,int n,out bool enact,out bool enactCancel)
        {
            var x=Pending(w,n);
            bool ok=x!=null&&CanEnact(w,n,Scalar.Integer(x["step"]))==null,busy=Current(w,n)!=null;
            enact=ok&&!busy;enactCancel=ok&&busy;
        }
        public static JObject AskOptions(NativeWorld w,int n)
        {
            AskFlags(w,n,out bool enact,out bool enactCancel);
            return new JObject{["enact"]=enact,["enact_cancel"]=enactCancel,["defer"]=true,["refuse"]=true};
        }
        static JArray WithoutNation(JArray src,int nation)
        {
            var res=new JArray();
            for(int i=0;i<src.Count;i++)
            {
                var k=src[i];
                if(Scalar.Integer(k["nation"])!=nation)res.Add(k);
            }
            return res;
        }
        static void Bump(NativeWorld w,JArray reasons,JObject x,int rel,int coh,string act)
        {
            int a=Scalar.Integer(x["target"]),b=Scalar.Integer(x["leader"]),count=Scalar.Integer(w.State["dims"]["nNations"]);
            var d=w.State["diplo"];
            if(rel!=0)
            {
                double value=Math.Max(-100,Math.Min(100,Read(w,d["rel"],a*count+b)+rel));
                Put(w,d["rel"],a*count+b,value);Put(w,d["rel"],b*count+a,value);
            }
            if(coh!=0)
            {
                var blocs=d["blocs"];
                if(blocs==null)throw new ArgumentNullException("source");
                JToken found=null;
                foreach(var k in blocs)
                    if(Scalar.Integer(k["leader"])==b){found=k;break;}
                if(found is JObject bloc)
                    bloc["cohesion"]=Math.Max(0,Math.Min(100,Scalar.Real(bloc["cohesion"])+coh));
            }
            var row=w.Data["laws"]["rows"][NativePolitics.LawRow(w,9,Scalar.Integer(x["step"]))];
            string law=Scalar.Text(row["id"]),lawName=Scalar.Text(row["name"])??law,target=Country(w,a),leader=Country(w,b);
            reasons.Add(new JObject { ["week"]=w.State["week"], ["kind"]="diplo", ["actor"]=new JObject { ["type"]="nation",
                ["id"]=target }, ["act"]=act, ["target"]=new JObject { ["type"]="nation", ["id"]=leader }, ["amount"]=rel,
                ["because"]=new JArray { new JObject { ["factor"]="law", ["value"]=law }, new JObject { ["factor"]="relations",
                ["value"]=rel }, new JObject { ["factor"]="cohesion", ["value"]=coh } } });
            Notice(w,new JObject { ["kind"]="bloc", ["nation"]=target, ["with"]=leader, ["act"]=act,
                ["target"]=target, ["leader"]=leader, ["law"]=law, ["lawName"]=lawName, ["rel"]=rel, ["coh"]=coh });
            Notice(w,new JObject { ["kind"]="bloc", ["nation"]=leader, ["with"]=leader==target?leader:target, ["act"]=act,
                ["target"]=target, ["leader"]=leader, ["law"]=law, ["lawName"]=lawName, ["rel"]=rel, ["coh"]=coh });
        }
        public static void Answer(NativeWorld w,int n,string choice,JArray reasons,JObject scratch)
        {
            var x=Pending(w,n);if(x==null)return;
            var d=w.State["diplo"];var p=w.State["politics"];
            bool ask=Scalar.Text(x["stage"])=="ask";
            if(!(d["imposeCool"] is JArray))d["imposeCool"]=new JArray();
            if(ask&&choice!="refuse")d["imposeCool"]=WithoutNation((JArray)d["imposeCool"],n);
            if(choice=="enact"||choice=="enact_cancel")
            {
                var c=Current(w,n);
                if(Scalar.OptionalInteger(c?["checks"])>0)NativePolitics.CampaignRetry(w,n,c);
                var imposed=NativePolitics.NewCampaign(w,n,9,Scalar.Integer(x["step"]));
                imposed["imposed"]=true;
                ((JArray)imposed["mods"]).Add(new JObject{["name"]="agreeable_to_imposition",["success"]=.1});
                x["stage"]="open";x["enacted"]=1;Bump(w,reasons,x,0,0,"impose_enact");
            }
            else if(choice=="defer")
            {
                x["stage"]="open";x["enacted"]=0;Bump(w,reasons,x,0,0,"impose_defer");
            }
            else if(choice=="refuse")
            {
                if(!ask&&Enacting(w,n,Scalar.Integer(x["step"])))p["campaign"][n]=null;
                x.Remove();Bump(w,reasons,x,ask?-30:-50,ask?-5:-10,"impose_refused");
            }
        }
        static int Weight(double v)
        {
            int k=0;
            var s=AskSteps;
            for(int i=0;i<s.Length;i++)if(v>s[i])k++;
            return 10*k;
        }
        public static void Impose(NativeWorld w,int n,int m,JArray reasons,JObject scratch)
        {
            var d=w.State["diplo"];int step=Edu(w,n),week=Scalar.Integer(w.State["week"]);
            if(!(d["impose"] is JArray))d["impose"]=new JArray();
            d["imposeCool"]=WithoutNation(d["imposeCool"] as JArray??new JArray(),m);
            ((JArray)d["imposeCool"]).Add(new JObject{["nation"]=m,["until"]=week+52});
            var x=new JObject { ["leader"]=n, ["target"]=m, ["lg"]=9, ["step"]=step, ["start"]=week, ["stage"]="ask", ["enacted"]=0 };
            ((JArray)d["impose"]).Add(x);Bump(w,reasons,x,0,0,"impose_demand");
            if(Scalar.OptionalInteger(w.State["setup"]?["player"])==m)
            {
                NativeEvents.Open(w,reasons,scratch,new JObject { ["event"]="BLOC_IMPOSE", ["nation"]=m,
                    ["unit"]=new JObject { ["from"]=n }, ["kind"]="diplo" });return;
            }
            AskFlags(w,m,out bool optEnact,out bool optEnactCancel);
            var c=Current(w,m);
            double ch=Chance(w,m,9,step),cur=c?["lg"]?.Type==JTokenType.Integer?Chance(w,m,Scalar.Integer(c["lg"]),Scalar.Integer(c["target"])):0;
            double rel=Read(w,d["rel"],n*Scalar.Integer(w.State["dims"]["nNations"])+m);
            int w0=optEnact?10+Weight(ch):0;
            int w1=optEnactCancel?Math.Max(0,10+Weight(ch)-Weight(cur)):0;
            int w2=c==null?5:10;
            int w3=1+(ch<.1&&rel<20?10:0)+(ch<.1&&rel<=-20?20:0)+(ch<.1&&rel<=-50?50:0);
            double roll=w.Random["politics"].Next()*(w0+w1+w2+w3);
            string choice="defer";
            if((roll-=w0)<0)choice=AskChoices[0];
            else if((roll-=w1)<0)choice=AskChoices[1];
            else if((roll-=w2)<0)choice=AskChoices[2];
            else if((roll-=w3)<0)choice=AskChoices[3];
            Answer(w,m,choice,reasons,scratch);
        }
        internal static void Month(NativeWorld w,JArray reasons,JObject scratch)
        {
            if(!(w.State["diplo"]?["impose"] is JArray list)||list.Count==0)return;
            int week=Scalar.Integer(w.State["week"]);var rng=w.Random["politics"];
            var items=new JObject[list.Count];int cnt=0;
            for(int i=0;i<list.Count;i++)if(list[i] is JObject o)items[cnt++]=o;
            JToken rules=null;
            for(int i=0;i<cnt;i++)
            {
                var x=items[i];
                int n=Scalar.Integer(x["target"]),step=Scalar.Integer(x["step"]);
                if(Edu(w,n)==step)
                {
                    if(w.State["politics"]["impositionUntil"] is JObject until)Put(w,until,n,week+260);
                    x.Remove();Bump(w,reasons,x,20,0,"impose_done");continue;
                }
                if(Rights(w,Scalar.Integer(x["leader"]),n,step)!=null)
                {
                    if(Enacting(w,n,step))w.State["politics"]["campaign"][n]=null;
                    x.Remove();Bump(w,reasons,x,0,0,"impose_ended");continue;
                }
                if(Scalar.Text(x["stage"])!="open"||Scalar.OptionalInteger(w.State["setup"]?["player"])==n)continue;
                if(rules==null)rules=w.Data["politicsConstants"]["IMPOSE"];
                double chance=Chance(w,n,9,step);
                int age=week-Scalar.Integer(x["start"]);
                bool enacting=Enacting(w,n,step);
                bool eligible=CanEnact(w,n,step,enacting)==null;
                var result=Impositions.Run(new JObject { ["chance"]=chance, ["age"]=age,
                    ["enacting"]=enacting, ["eligible"]=eligible, ["steps"]=rules["BUTTON_STEPS"],
                    ["ages"]=rules["AGE_WEEKS"] });
                while(Scalar.Text(result["act"])=="draw"){result["roll"]=rng.Next();result=Impositions.Run(result);}
                if(Scalar.Text(result["act"])!="skip")Answer(w,n,Scalar.Text(result["act"]),reasons,scratch);
            }
        }
    }
}
```