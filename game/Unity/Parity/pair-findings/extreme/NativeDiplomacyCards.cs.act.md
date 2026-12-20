# NativeDiplomacyCards.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeDiplomacyCards.cs`
- JavaScript reference: `core/politics/diplomacy.js`
- Model: claude-opus-5-5 (high effort); 22142 tokens in, 13023 out, about $0.35
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Bucketed `stanceMods` (algorithmic complexity).** The original `Stance` walked the whole `politics["stanceMods"]` list on each of up to 16 calls. Every visit did string-keyed `JToken` lookups and `Scalar.Integer` parsing. Now one pass, made lazily at the point where the original first enumerated the list, keeps only nation `b`'s mods and buckets them by group, in their original order. Each `Stance` call then scans only its own group's mods. The `step`/`until`/`add` checks and the `+=` order per call are unchanged. Cost goes from O(16·M) to O(M + mods of b). Estimated speedup on `Answer`: 5–20× when the mod list is large (unmeasured).

2. **Score-only path for `Accepts` (allocations / hot-path specialisation).** `Accepts` used to build the whole `Answer` `JObject` just to read `["score"]` back out. That meant 4 `JObject`s, about 20 `JValue`s, a `JArray` of 8 objects, `ToArray` of interest groups and 8 `Scalar.Text` calls. Now `Answer` and `Accepts` share `AnswerCore`, which computes the same doubles in the same order. Only `Answer` builds the JSON, and `Accepts` gets the score as a plain double. Estimated speedup on `Accepts`: 1.5–3× (unmeasured).

3. **Free-trade case computes `Stance` once (redundant work).** When `own==0`, `Stance(g,0)` and `Stance(g,own)` are the same deterministic, side-effect-free call. It is now computed once and used as `s0-s1` with `s1=s0`, so NaN still propagates as before. This halves stance work for free-trade nations, about 2× on that loop (unmeasured).

4. **Score summed from locals (allocations / conversion).** `give`/`receive` are no longer read back through `Scalar.Real(JObject[...])`. The sum uses the same doubles in the same left-to-right order, so the value is bit-identical. Small gain, about 1.1× on `Answer` (unmeasured).

5. **Invariant lookups cached (hoisting).** The `politics["calc"]` and `politics["leader"]` tokens are fetched once, and the bank-phase `Read(state["banks"]?["phase"],b)==4` is computed once. Each is cached lazily at its first original use. Small gain, about 1.05–1.2× (unmeasured).

6. **`Default` allocation cleanup (allocations).** It no longer allocates `new JArray()` when there are no bonds, and the `new[]{1,3,4}` loop is unrolled. The gain is negligible (unmeasured).

## Risks

- **Bucketing (change 1), malformed data only:** `nation`/`group` for all mods are now parsed in one up-front pass instead of interleaved with `step`/`until`. If a malformed mod makes `Scalar.Integer` throw, a different malformed mod could be the one that raises the exception. With valid data the results are identical.
- **Score-only path (change 2), malformed data only:** `Accepts` no longer enumerates `interest_groups` or reads their ids. If those rows are malformed enough that `ids[g]["id"]` throws, `Accepts` will no longer throw. `Answer` still behaves exactly as before.
- **Thread-static bucket buffer:** it is reused per thread. `AnswerCore` is not re-entrant, so this is safe. It may hold references to mod tokens until the next call.
- **Everything else:** no behavioural change.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeDiplomacy
    {
        void Card(string name,int nation,JObject unit,string kind="diplo") =>
            NativeEvents.Open(w,reasons,scratch,new JObject{["event"]=name,["nation"]=nation,["unit"]=unit,["kind"]=kind});
        void Propose(int a,int b,string kind)
        {
            if(player==b) Card("P5_AGREE",b,new JObject{["from"]=a,["kind"]=kind});
            else if(Accepts(b,a,kind)) Agreement(a,b,kind,"sign");
            else Reason(b,"refuse",a,0);
        }

        static readonly string[] Groups={"millmasters","squires","devout","leagues","grange","reform_clubs","petty_bourgeoisie","armed_forces"};
        bool Accepts(int b,int a,string kind)
        {
            if(D("rel",b*N+a)<Scalar.Integer(Thresholds[kind])) return false;
            if((kind!="treaty" && kind!="pact") || !tables.Rows("laws").Any()) return true;
            AnswerResult r;
            return AnswerCore(b,a,null,out r)>=0;
        }

        struct AnswerResult
        {
            public double GiveBase,GiveGdp,GiveTrade,RecvBase,RecvGdp,RecvTrade,Econ,Groups,Score;
            public bool FreeTrade;
        }

        [ThreadStatic] static List<JToken>[] modBuckets;

        double AnswerCore(int b,int a,JArray parts,out AnswerResult r)
        {
            double ga=GdpGold(w,a),gb=GdpGold(w,b);
            double cmp=5*(ga-gb)/Math.Max(Math.Max(ga,gb),1e-9);
            double min=Math.Max(30000,Math.Min(ga,gb)),trade=Mutual(a,b)/52;
            var laws=tables.Has("laws")?tables["laws"]:null;
            var economy=laws==null ? Array.Empty<int>() : NativePolitics.Ordered(w,0);
            var tariffs=laws==null ? Array.Empty<int>() : NativePolitics.Ordered(w,1);
            bool Planned(int n)=>Scalar.Text(laws[economy[(int)Read(politics["law"],n*21)]]["id"])=="economic_system.planned_economy";
            int own=(int)Read(politics?["law"],b*21+1);

            JToken calcTok=null,leaderTok=null;
            bool tokensDone=false,phaseDone=false,phase4=false;
            List<JToken>[] buckets=null;

            double Stance(int group,int step)
            {
                int row=tariffs[step],i=b*8+group;
                if(!tokensDone){calcTok=politics["calc"];leaderTok=politics["leader"];tokensDone=true;}
                double s=Read(calcTok,i*laws.Count+row);
                if(s==127) s=Scalar.OptionalInteger(laws[row]["stances"]?[Groups[group]]) ?? 0;
                double leader=Read(leaderTok,i);
                if((group==0 || group==6) && leader==0 && step==2 || group==0 && leader==1 && step==0) s++;
                if(buckets==null)
                {
                    var bk=modBuckets;
                    if(bk==null){bk=new List<JToken>[8];modBuckets=bk;}
                    for(int k=0;k<8;k++){if(bk[k]==null) bk[k]=new List<JToken>(); else bk[k].Clear();}
                    foreach(var mod in politics["stanceMods"])
                        if(Scalar.Integer(mod["nation"])==b)
                        {
                            int gg=Scalar.Integer(mod["group"]);
                            if(gg>=0 && gg<8) bk[gg].Add(mod);
                        }
                    buckets=bk;
                }
                var list=buckets[group];
                for(int k=0;k<list.Count;k++)
                {
                    var mod=list[k];
                    if(Scalar.Integer(mod["step"])==row && Scalar.Integer(mod["until"])>week) s+=Scalar.Real(mod["add"]);
                }
                if(group==0 && step==2)
                {
                    if(!phaseDone){phase4=Read(state["banks"]?["phase"],b)==4;phaseDone=true;}
                    if(phase4) s++;
                }
                return Math.Max(-2,Math.Min(2,s));
            }

            double groups=0;
            var ids=parts!=null ? tables.Rows("interest_groups").ToArray() : null;
            bool useStances=politics!=null && tariffs.Length>0;
            for(int g=0;g<8;g++)
            {
                double v;
                if(useStances)
                {
                    double clout=Read(politics["clout"],b*8+g);
                    double s0=Stance(g,0);
                    double s1=own==0 ? s0 : Stance(g,own);
                    v=12.5*clout*(s0-s1);
                }
                else v=0;
                groups+=v;
                if(parts!=null)
                    parts.Add(new JObject{["id"]=g<ids.Length?Scalar.Text(ids[g]["id"]):g.ToString(),["v"]=v});
            }
            if(buckets!=null) for(int k=0;k<8;k++) buckets[k].Clear();

            double econ=politics!=null && economy.Length>0 && Planned(a)!=Planned(b)?-50:0;
            // give: Side(-25,2,50000,10); receive: Side(-5,4,100000,25)
            double giveBase=-25,giveGdp=Math.Max(-10,Math.Min(10,2*cmp)),giveTrade=Math.Max(1,Math.Min(10,50000*trade/min));
            double recvBase=-5,recvGdp=Math.Max(-10,Math.Min(10,4*cmp)),recvTrade=Math.Max(1,Math.Min(25,100000*trade/min));
            double score=giveBase+giveGdp+giveTrade+recvBase+recvGdp+recvTrade+econ+groups;
            r.GiveBase=giveBase;r.GiveGdp=giveGdp;r.GiveTrade=giveTrade;
            r.RecvBase=recvBase;r.RecvGdp=recvGdp;r.RecvTrade=recvTrade;
            r.Econ=econ;r.Groups=groups;r.Score=score;
            r.FreeTrade=own==0 || tariffs.Length==0;
            return score;
        }

        JObject Answer(int b,int a)
        {
            var parts=new JArray();
            AnswerResult r;
            double score=AnswerCore(b,a,parts,out r);
            var give=new JObject{["base"]=r.GiveBase,["gdp"]=r.GiveGdp,["trade"]=r.GiveTrade};
            var receive=new JObject{["base"]=r.RecvBase,["gdp"]=r.RecvGdp,["trade"]=r.RecvTrade};
            return new JObject{["score"]=score,["freeTrade"]=r.FreeTrade,
                ["give"]=give,["receive"]=receive,["econ"]=r.Econ,["groups"]=r.Groups,["parts"]=parts};
        }
        internal JArray ResolveCard(JObject card,string choice)
        {
            int n=Scalar.Integer(card["nation"]);
            var unit=card["unit"];var options=new JArray();
            switch(Scalar.Text(card["event"]))
            {
                case "P5_AGREE":
                    int from=Scalar.Integer(unit["from"]);string kind=Scalar.Text(unit["kind"]);
                    if(player==n || Accepts(n,from,kind)) options.Add("A");
                    options.Add("B");
                    if(choice=="A" && CheckPropose(w,from,n,kind)==null) Agreement(from,n,kind,"sign");
                    else if(choice!=null) Reason(n,"refuse",from,0);
                    break;
                case "T03":
                    int other=Scalar.Integer(unit["with"]);
                    options=new JArray("A","B","C");
                    if(choice=="B") Retaliate(n,other);
                    if(choice=="C" && CheckPropose(w,n,other,"treaty")==null) Propose(n,other,"treaty");
                    break;
                case "P5_DEFAULT":
                    int debtor=Scalar.Integer(unit["debtor"]);
                    if(player==n || Read(politics["ruling"],n)==0) options.Add("C");
                    options.Add("B");
                    if(player==n) options.Add("A");
                    if(LandState(n,debtor)>=0) options.Add("D");
                    if(choice!=null) Default(n,debtor,choice);
                    break;
            }
            return options;
        }
        void Default(int m,int n,string choice)
        {
            void Mood(int nation,int g,int value,int weeks,string code) => ((JArray)politics["memory"]).Add(
                new JObject{["nation"]=nation,["group"]=g,["value"]=value,["until"]=week+weeks,["code"]=code});
            if(choice=="A"){Memory(m,n,20,260,"forgive");Mood(m,0,-3,104,"forgive");}
            else if(choice=="B")
            {
                if(state["credit"]?["bonds"] is JArray bonds)
                    foreach(var b in bonds)
                        if(Scalar.Integer(b["issuer"])==n && Scalar.Text(b["holderType"])=="bank" && Scalar.Integer(b["holder"])==m)
                        {b["term"]=Scalar.Real(b["term"])*2;b["rate"]=Scalar.Real(b["rate"])*.5;}
            }
            else if(choice=="D") LandForDebt(m,n);
            else
            {
                int until=week+520;
                if(state["progress"]?["commissionUntil"] is JObject col)
                {
                    var ends=w.Column<int>(col); ends[n]=Math.Max(ends[n],until);
                }
                ((JArray)d["commissions"]).Add(new JObject{["debtor"]=n,["creditor"]=m,["until"]=until});
                Mood(n,1,-2,520,"commission");
                Mood(n,3,-2,520,"commission");
                Mood(n,4,-2,520,"commission");
                Reason(m,"commission",n,until);
            }
        }
    }
    public static partial class NativeEvents
    {
        static partial void DiplomaticCards(NativeWorld w,JObject card,ref JArray choices,ref bool stale,JArray reasons,JObject scratch,string choice)
        {
            string id=Scalar.Text(card["event"]);
            if(id=="P5_AGREE" || id=="T03" || id=="P5_DEFAULT")
                choices=new NativeDiplomacy(w,reasons,scratch).ResolveCard(card,choice);
            else if(id=="BLOC_INVITE" || id=="BLOC_ASK" || id=="BLOC_IMPOSE")
            {
                stale=NativeBlocs.Stale(w,card);
                choices=stale?new JArray():NativeBlocs.Choices(w,card);
                if(!stale && choice!=null) NativeBlocs.ApplyCard(w,reasons,scratch,card,choice);
            }
        }
    }
}
```