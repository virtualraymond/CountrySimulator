# NativeBlocDesk.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeBlocDesk.cs`
- JavaScript reference: `core/ai/blocs.js`
- Model: claude-opus-5-5 (high effort); 6207 tokens in, 11367 out, about $0.25
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Per-group memo of principle weights in `Pick`** (algorithmic complexity / caching). `Weight(group)` is now computed at most once per group per `Pick` call, and the original called it about H·(1+G)+G times. `Law(n,0/1/8)` and the ruling-party lookup are also read at most once per call, lazily. Estimated 3–10× on `Pick`'s own work (unmeasured).
2. **Swap/pick bests kept in typed locals in `Pick`** (allocations / data layout). The original built a temporary `JObject` for every improving candidate and re-read it with `Scalar.Real(swap["weight"])` etc. on each comparison. The result objects are now built once at the end with the same values. Estimated 1.5–2× on the candidate loops (unmeasured).
3. **Effects group names copied into a `string[]` once per `Pick`** (allocations / hoisting). The original re-ran `Effects.Properties().Select(...)` for every held principle and again for the adopt loop. The copy is taken lazily at first use, so the throw point is unchanged. Estimated 1.2–1.5× on `Pick` (unmeasured).
4. **Held principles collected in one pass** (allocations). The `Where/ToArray` plus a second `Where` re-parsed each level. Now one loop parses each level once and keeps it in a parallel list; the same `Scalar.Integer` calls run in the same order. Estimated 1.1–1.3× (unmeasured).
5. **Top-3 "because" selection without LINQ** (allocations / algorithm). `OrderByDescending().Take(3)` is replaced by a single-pass stable selection. It evaluates every key, as the original did, and uses `double.CompareTo` for identical NaN and tie ordering. Tokens are added the same way, so they are cloned identically. Estimated 2–4× on that step (unmeasured).
6. **Lazily cached `State["ai"]["isAI"]` and `State["setup"]?["player"]` tokens in `Decide`** (hoisting). This saves repeated dictionary lookups per nation in the leader and outside loops. `Scalar.OptionalInteger` is still called on each check. Estimated 1.05–1.2× on those loops (unmeasured).
7. **`gov.Values<int>().Contains(...)` replaced by a short-circuiting foreach** (allocations). It uses the same conversion and the same order: the ruling party is read before the list is enumerated. Minor gain (unmeasured).

## Risks

- **Change 1:** results stay the same only if `Weight`'s inputs do not change during one `Pick` call. Those inputs are the bloc principle levels, laws, ruling party and `Weights`. The only calls in between are `Check(...)` validations, which are expected to be read-only. If `Check` mutated any of these, results could differ.
- **Change 6:** this assumes `Check`, `Invite` and `Ask` do not replace the `State["ai"]["isAI"]` or `State["setup"]["player"]` tokens mid-loop. The values are still read on every call; only the token lookup is cached.
- **Other changes:** none.

The C# does not mirror the JS reference structurally. It delegates to `BlocDesk.Run`, and the unit counting and leave/swap logic differ. Aligning it would require changes in `BlocDesk`, `NativeBlocs` helpers and other files, so it is left untouched here.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class NativeBloc
    {
        public static int BlocCost(NativeWorld w,int n) => w.State["diplo"]?["blocs"] is JArray && w.State["politics"] is JObject ? 1+Scalar.Integer(w.State["dims"]["nNations"]):0;
        public static int Bloc(NativeWorld w,JArray reasons,JObject scratch,int n) => NativeBlocs.Decide(w,reasons,n);
    }

    public static partial class NativeBlocs
    {
        static double Weight(NativeWorld w,int n,JObject levels,string group)
        {
            var a=Weights[group];
            double value=Scalar.Real(a["base"]);
            if(a["gov"] is JArray gov && gov.Values<int>().Contains(At(w,w.State["politics"]["ruling"],n))) value+=Scalar.Real(a["govAdd"]);
            if(Scalar.OptionalInteger(a["tariffStep"])==Law(w,n,1)||(Scalar.OptionalFlag(a["planned"])==true&&Law(w,n,0)==3)) value+=Scalar.Real(a["lawAdd"]);
            if(a["halfWith"]!=null&&Scalar.OptionalInteger(levels[Scalar.Text(a["halfWith"])])>0) value*=.5;
            if(Scalar.OptionalInteger(a["halfIfImmigrationStep"])==Law(w,n,8)) value*=.5;
            return value;
        }

        // Per-Pick memo: same arithmetic as Weight, with invariant reads (laws, ruling party) and per-group results cached lazily.
        sealed class WeightMemo
        {
            readonly NativeWorld w;
            readonly int n;
            readonly JObject levels;
            readonly Dictionary<string,double> memo=new Dictionary<string,double>();
            bool hasRuling,hasL0,hasL1,hasL8;
            int ruling,l0,l1,l8;

            public WeightMemo(NativeWorld w,int n,JObject levels){this.w=w;this.n=n;this.levels=levels;}

            int Ruling(){ if(!hasRuling){ ruling=At(w,w.State["politics"]["ruling"],n); hasRuling=true; } return ruling; }
            int L0(){ if(!hasL0){ l0=Law(w,n,0); hasL0=true; } return l0; }
            int L1(){ if(!hasL1){ l1=Law(w,n,1); hasL1=true; } return l1; }
            int L8(){ if(!hasL8){ l8=Law(w,n,8); hasL8=true; } return l8; }

            public double Get(string group)
            {
                if(memo.TryGetValue(group,out var cached)) return cached;
                var a=Weights[group];
                double value=Scalar.Real(a["base"]);
                if(a["gov"] is JArray gov)
                {
                    var seq=gov.Values<int>();
                    int r=Ruling();
                    bool found=false;
                    foreach(int x in seq) if(x==r){ found=true; break; }
                    if(found) value+=Scalar.Real(a["govAdd"]);
                }
                if(Scalar.OptionalInteger(a["tariffStep"])==L1()||(Scalar.OptionalFlag(a["planned"])==true&&L0()==3)) value+=Scalar.Real(a["lawAdd"]);
                if(a["halfWith"]!=null&&Scalar.OptionalInteger(levels[Scalar.Text(a["halfWith"])])>0) value*=.5;
                if(Scalar.OptionalInteger(a["halfIfImmigrationStep"])==L8()) value*=.5;
                memo[group]=value;
                return value;
            }
        }

        static string[] GroupNames()
        {
            var list=new List<string>();
            foreach(var x in Effects.Properties()) list.Add(x.Name);
            return list.ToArray();
        }

        static JObject Pick(NativeWorld w,int n,JObject b,GameTables tables)
        {
            var levels=b["principles"] as JObject??new JObject();
            var memo=new WeightMemo(w,n,levels);
            string[] names=null;

            var held=new List<JProperty>();
            var heldLevel=new List<int>();
            foreach(var p in levels.Properties())
            {
                int lv=Scalar.Integer(p.Value);
                if(lv>0){ held.Add(p); heldLevel.Add(lv); }
            }

            bool hasSwap=false;
            string swapGroup=null,swapInto=null;
            double swapWeight=0,swapHeld=0;

            if(held.Count>=4&&Scalar.Integer(b["mandates"])>0)
            for(int h=0;h<held.Count;h++)
            {
                if(heldLevel[h]!=1) continue;
                var p=held[h];
                double value=memo.Get(p.Name);
                if(names==null) names=GroupNames();
                for(int gi=0;gi<names.Length;gi++)
                {
                    string g=names[gi];
                    var args=new JObject{["group"]=p.Name,["into"]=g};
                    if(Check(w,"changePrinciple",n,-1,args,tables)!=null) continue;
                    double weight=memo.Get(g);
                    if(weight>2*value&&(!hasSwap||weight-value>swapWeight-swapHeld))
                    {
                        hasSwap=true; swapGroup=p.Name; swapInto=g; swapWeight=weight; swapHeld=value;
                    }
                }
            }

            bool hasPick=false;
            string pickGroup=null;
            double pickWeight=0;
            if(!hasSwap)
            {
                if(names==null) names=GroupNames();
                for(int gi=0;gi<names.Length;gi++)
                {
                    string g=names[gi];
                    if(Check(w,"adoptPrinciple",n,-1,new JObject{["group"]=g},tables)!=null) continue;
                    double weight=Scalar.OptionalInteger(levels[g])>0?1000:memo.Get(g);
                    if(!hasPick||weight>pickWeight){ hasPick=true; pickGroup=g; pickWeight=weight; }
                }
            }

            JObject swap=hasSwap?new JObject{["group"]=swapGroup,["into"]=swapInto,["weight"]=swapWeight,["held"]=swapHeld}:null;
            JObject pick=hasPick?new JObject{["group"]=pickGroup,["weight"]=pickWeight}:null;
            return new JObject{["mode"]="principle",["swap"]=swap,["canSwap"]=true,["pick"]=pick};
        }

        // Stable descending top-3 by |value| (same ordering as OrderByDescending(...).Take(3) with Comparer<double>.Default).
        static JArray TopBecause(JArray because)
        {
            int i0=-1,i1=-1,i2=-1;
            double k0=0,k1=0,k2=0;
            int c=because.Count;
            for(int i=0;i<c;i++)
            {
                double k=Math.Abs(Scalar.Real(because[i]["value"]));
                if(i0<0||k.CompareTo(k0)>0)
                {
                    i2=i1;k2=k1; i1=i0;k1=k0; i0=i;k0=k;
                }
                else if(i1<0||k.CompareTo(k1)>0)
                {
                    i2=i1;k2=k1; i1=i;k1=k;
                }
                else if(i2<0||k.CompareTo(k2)>0)
                {
                    i2=i;k2=k;
                }
            }
            var res=new JArray();
            if(i0>=0) res.Add(because[i0]);
            if(i1>=0) res.Add(because[i1]);
            if(i2>=0) res.Add(because[i2]);
            return res;
        }

        internal static int Decide(NativeWorld w,JArray reasons,int n)
        {
            if(NativeBloc.BlocCost(w,n)==0||!Organized(w,n)) return 0;
            var tables=NativeData.Tables(w.Data);
            var mine=Member(w,n);
            int count=Size(w);
            int Apply(JObject packet)
            {
                var result=BlocDesk.Run(packet);
                foreach(var order in result["orders"])
                {
                    string command=Scalar.Text(order["command"]);
                    var args=order["args"];
                    w.Inbox.Add(new JObject{["kind"]=command,["nation"]=Id(w,n),["args"]=args,["src"]="ai"});
                    var because=(JArray)order["because"];
                    if(command=="adoptPrinciple") because.Add(Factor("mandates",Scalar.Real(mine["mandates"])));
                    string target=command=="leaveBloc"?Id(w,Scalar.Integer(mine["leader"])):Scalar.Text((args["target"]??args["leader"]));
                    var record=new JObject{["week"]=Week(w),["kind"]="ai",["actor"]=Actor(w,n),["desk"]="cabinet",["act"]=order["act"],
                        ["target"]=target==null?null:new JObject{["type"]="nation",["id"]=target},["amount"]=order["amount"],
                        ["because"]=TopBecause(because),["passed"]=null,["vis"]="public"};
                    reasons.Add(record);
                    var recent=(JArray)w.State["ai"]["recent"][n];
                    recent.Add(record);
                    while(recent.Count>20) recent.RemoveAt(0);
                }
                return Scalar.Integer(result["units"]);
            }
            if(mine!=null&&Scalar.Integer(mine["leader"])!=n)
            {
                var packet=Invite(w,Scalar.Integer(mine["leader"]),n);
                packet["mode"]="member";
                packet["leave"]=Check(w,"leaveBloc",n,-1,new JObject(),tables)==null;
                return Apply(packet);
            }
            if(mine==null&&Check(w,"formBloc",n,-1,new JObject(),tables)==null)
                return Apply(new JObject{["mode"]="form",["cooldown"]=104});
            bool playerKnown=false;
            JToken playerTok=null;
            bool isAIKnown=false;
            JToken isAITok=null;
            bool Human(int i)
            {
                if(!playerKnown){ playerTok=w.State["setup"]?["player"]; playerKnown=true; }
                return Scalar.OptionalInteger(playerTok)==i;
            }
            bool ActiveNation(int i)
            {
                if(!isAIKnown){ isAITok=w.State["ai"]["isAI"]; isAIKnown=true; }
                return At(w,isAITok,i)!=0||Human(i);
            }
            if(mine!=null)
            {
                if(Scalar.OptionalInteger(mine["free"])>0||Scalar.OptionalInteger(mine["mandates"])>0) Apply(Pick(w,n,mine,tables));
                var invites=new JArray();
                var laws=new JArray();
                for(int t=0;t<count;t++)
                {
                    if(!ActiveNation(t)||Check(w,"inviteToBloc",n,t,new JObject{["target"]=Id(w,t)},tables)!=null) continue;
                    var row=Invite(w,n,t);
                    row["t"]=t;
                    row["id"]=Id(w,t);
                    invites.Add(row);
                }
                foreach(int t in mine["members"])
                    if(t!=n&&Law(w,t,9)==0&&NativeImposition.Check(w,n,t)==null)
                        laws.Add(new JObject{["id"]=Id(w,t),["chance"]=NativeImposition.Chance(w,t,9,Law(w,n,9))});
                return Apply(new JObject{["mode"]="leader",["count"]=count,["invites"]=invites,["laws"]=laws,["accept"]=10,["threshold"]=.2});
            }
            var leaders=new JArray();
            for(int t=0;t<count;t++)
                if(t!=n&&ActiveNation(t)&&Led(w,t)!=null&&Check(w,"askToJoin",n,t,new JObject{["leader"]=Id(w,t)},tables)==null)
                    leaders.Add(new JObject{["id"]=Id(w,t),["ask"]=Ask(w,t,n),["invite"]=Invite(w,t,n)["score"],["human"]=Human(t)});
            return Apply(new JObject{["mode"]="outside",["count"]=count,["leaders"]=leaders,["accept"]=10});
        }
    }
}
```