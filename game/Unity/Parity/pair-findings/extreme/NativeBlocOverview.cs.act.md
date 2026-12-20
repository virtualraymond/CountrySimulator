# NativeBlocOverview.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeBlocOverview.cs`
- JavaScript reference: `worker/blocview.js`
- Model: claude-opus-5-5 (high effort); 9140 tokens in, 18218 out, about $0.40
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Bloc output cache across all `League` calls.** Area: algorithmic complexity. `League` used to sum `GdpGold` over every other bloc's members to find its rank, and `View` calls `League` once per bloc. That made the list O(B²·M) `GdpGold` calls. Each bloc's member count and output are now computed once per `View`, so it is O(B·M). Estimated 5–50× on the bloc list when there are many blocs (unmeasured).
2. **Per-nation GDP memo shared by `Ranks` and every `League` in one `View`.** Area: caching / hot-path restructuring. `Ranks` evaluated `Prestige` (and so `GdpGold`) three times per nation: once in `Average`, once in `Max` and once in the loop. `League` then re-evaluated the same nations' GDP. Now `GdpGold` runs at most once per nation per `View`. Estimated 3–4× fewer `GdpGold` calls (unmeasured).
3. **Leader membership mask in `View`.** Area: data layout / hash-style lookup. `led["members"].Values<int>().Contains(n)` re-enumerated and converted the JSON member array for every nation, which is O(N·M). It is now a `bool[]` built once, so O(N). Estimated 2–10× on that check (unmeasured).
4. **Reuse the player's own bloc view in `list`.** Area: caching. `League(w, mine)` was computed twice, once for `me.bloc` and once inside `list`, including a full `Cohesion` evaluation. The first result is reused. `JArray` deep-clones an already-parented token, so the content is identical. Saves roughly 1/(B+1) of the `League` work (unmeasured).
5. **Invariant work hoisted out of the `Ranks` loop.** Area: hot-path hoisting / allocations. This covers:
   - the per-nation tuple array;
   - the three constant "rank bar" texts, which are now static strings built with the same `FormattableString.Invariant` expression;
   - the `rankLow` lookup, `Fx(me, "investLower")`, `RankOf(me)` and `Name(me)` (the last three computed lazily, once);
   - the nation rows token.
   
   Also removes LINQ and closures in `Ranks`, replacing `Average` and `Max` with loops that have identical semantics, including NaN handling. Estimated 1.5–2× on `Ranks` overhead apart from `RankOf` (unmeasured).
6. **LINQ and closure removal in `League` and `RoundParts`.** Area: allocations. Changes:
   - the cohesion value is read once instead of once per tier;
   - the member array is reused for the bloc's own output;
   - `Where`/`Select`/`Count` chains over ranks become one loop with the same `RankOf` call order;
   - `RoundParts` uses a plain loop.
   
   Estimated 10–30% on `League` overhead (unmeasured).

## Risks

- **Changes 1, 2, 5 (`GdpGold`, `Fx`, `RankOf`, `Size`):** these assume the functions are pure while `View` runs. `View` is read-only, so they should be. They are now evaluated fewer times, and in a slightly different order across blocs.
- **Change 4:** assumes `Cohesion` and the other `League` inputs are pure. The reused view is a deep clone with the same content. It is only used when `Member(w, me)` returns the same object that is stored in `diplo.blocs`; otherwise it is recomputed as before.
- **Change 3, malformed data only:** if the leader's `members` array held a value that is not an int, the original threw only when `Contains` reached that element. The mask throws at its first use. Well-formed int members behave identically.
- **Change 6, malformed data only:** if `b.cohesion` cannot be read and the tier table is empty, the exception is now raised before `Last` instead of by `Last`. The original also read `b.cohesion` unconditionally later, so it threw in that case too.

## Optimised file

```csharp
using System;
using System.Linq;
using System.Globalization;
using Newtonsoft.Json.Linq;
using static Ledger.Simulation.NativeDiplomacy;

namespace Ledger.Simulation
{
    public static partial class NativeBlocs
    {
        // Per-View memo: GDP per nation and, per bloc in diplo.blocs, the member count and total output.
        sealed class BlocViewCache
        {
            readonly NativeWorld w;
            readonly double[] gdp;
            readonly bool[] hasGdp;
            JToken[] blocs;
            int[] memberCount;
            double[] blocOutput;
            bool[] hasOutput;

            public BlocViewCache(NativeWorld w)
            {
                this.w=w;
                int size=Math.Max(0,Size(w));
                gdp=new double[size];
                hasGdp=new bool[size];
            }

            public double Gdp(int n)
            {
                if((uint)n>=(uint)gdp.Length) return GdpGold(w,n);
                if(!hasGdp[n]){gdp[n]=GdpGold(w,n);hasGdp[n]=true;}
                return gdp[n];
            }

            public JToken[] Blocs()
            {
                if(blocs==null)
                {
                    var all=w.State["diplo"]["blocs"].ToArray();
                    memberCount=new int[all.Length];
                    for(int i=0;i<memberCount.Length;i++) memberCount[i]=-1;
                    blocOutput=new double[all.Length];
                    hasOutput=new bool[all.Length];
                    blocs=all;
                }
                return blocs;
            }

            // Number of other blocs with >= 2 members whose output exceeds `own` (same order of checks as the original Count predicate).
            public int CountAbove(JToken b,double own)
            {
                var all=Blocs();
                int k=0;
                for(int i=0;i<all.Length;i++)
                {
                    var other=all[i];
                    if(ReferenceEquals(other,b)) continue;
                    if(memberCount[i]<0) memberCount[i]=other["members"].Count();
                    if(memberCount[i]<2) continue;
                    if(!hasOutput[i])
                    {
                        double s=0;
                        foreach(int n in other["members"].Values<int>()) s+=Gdp(n);
                        blocOutput[i]=s;
                        hasOutput[i]=true;
                    }
                    if(blocOutput[i]>own) k++;
                }
                return k;
            }
        }

        static readonly int[] BarRank={7,6,4};
        static readonly double[] BarAvg={5d,2.5,.6};
        static readonly double[] BarTop={.75,.5,.15};
        static readonly string[] BarText=BuildBarText();
        static string[] BuildBarText()
        {
            var text=new string[BarRank.Length];
            for(int i=0;i<text.Length;i++)
            {
                int r=BarRank[i];double a=BarAvg[i],b=BarTop[i];
                text[i]=FormattableString.Invariant($" {RankName(r)}: {a} x the average or {b} x the highest");
            }
            return text;
        }

        static JObject RoundParts(JObject parts)
        {
            var result=new JObject();
            foreach(var p in parts.Properties()) result.Add(new JProperty(p.Name,Hundredth(Scalar.Real(p.Value))));
            return result;
        }

        static JObject League(NativeWorld w,JObject b)=>League(w,b,new BlocViewCache(w));

        static JObject League(NativeWorld w,JObject b,BlocViewCache cache)
        {
            int leader=Scalar.Integer(b["leader"]);
            var members=b["members"].Values<int>().ToArray();
            var parts=new JObject();
            double target=Cohesion(w,b,-1,parts);
            var tiers=w.Data["politicsConstants"]["BLOC"]["COHESION_LEVELS"];
            double cohesion=Scalar.Real(b["cohesion"]);
            var tier=tiers.Last(x=>Scalar.Real(x[0])<=cohesion);
            double output=0;
            for(int i=0;i<members.Length;i++) output+=cache.Gdp(members[i]);
            int rank=1+cache.CountAbove(b,output);
            int great=0,major=0,minor=0;
            for(int i=0;i<members.Length;i++)
            {
                int n=members[i];
                if(n==leader) continue;
                int r=RankOf(w,n);
                if(r==7) great++;
                else if(r==6) major++;
                else if(r==4) minor++;
            }
            int raw=Math.Max(1,6-rank)+10*great+5*major+2*minor;
            double mult=1+Scalar.Real(tier[2]);
            var joined=new JObject();
            foreach(var p in ((JObject)b["joined"]).Properties().OrderBy(p=>int.Parse(p.Name))) joined[Id(w,int.Parse(p.Name))]=p.Value;
            var memberIds=new JArray();
            for(int i=0;i<members.Length;i++) memberIds.Add(Id(w,members[i]));
            return new JObject{["leader"]=Id(w,leader),["members"]=memberIds,["active"]=members.Length>=2,
                ["cohesion"]=Hundredth(cohesion),["target"]=Hundredth(target),["targetParts"]=parts,
                ["level"]=tier[0],["levelLeverage"]=tier[1],["levelMandate"]=tier[2],["mandates"]=b["mandates"],
                ["progress"]=Hundredth(Scalar.Real(b["mandateProgress"])),["need"]=2000,["maxMandates"]=3,
                ["rate"]=new JObject{["weekly"]=members.Length>=2?Hundredth(raw*mult):0,["raw"]=raw,["mult"]=Hundredth(mult),
                    ["rank"]=rank,["great"]=great,["major"]=major,["minor"]=minor},
                ["principles"]=b["principles"]??new JObject(),["free"]=b["free"]??0,["principleWeek"]=b["principleWeek"],
                ["rank"]=rank,["gdp"]=Hundredth(output),["formed"]=b["formed"],["joined"]=joined};
        }

        static string RankName(int value)=>value switch{7=>"Great Power",6=>"Major Power",4=>"Minor Power",2=>"Insignificant Power",_=>"Unorganised"};

        static JObject Ranks(NativeWorld w,int me)=>Ranks(w,me,new BlocViewCache(w));

        static string F2(double value)=>Hundredth(value).ToString("F2",CultureInfo.InvariantCulture);

        static JObject Ranks(NativeWorld w,int me,BlocViewCache cache)
        {
            var result=new JObject();
            int size=Size(w);
            var nations=new int[Math.Max(0,size)];
            int count=0;
            for(int n=0;n<size;n++) if(Organized(w,n)) nations[count++]=n;
            var prestige=new double[count];
            for(int i=0;i<count;i++) prestige[i]=3*cache.Gdp(nations[i])/1e6;
            double avg=0,top=0;
            if(count>0)
            {
                double sum=0;
                for(int i=0;i<count;i++) sum+=prestige[i];
                avg=sum/(long)count;
                double max=prestige[0];
                for(int i=1;i<count;i++){double x=prestige[i];if(x>max||double.IsNaN(max)) max=x;}
                top=max;
            }
            var rows=w.Data["nations"]["rows"];
            string Name(int i)=>Scalar.Text(rows[i]["name"])??Id(w,i);
            var rankLow=w.State["diplo"]["rankLow"] as JObject;
            bool fxKnown=false;bool fxOn=false;
            bool meRankKnown=false;int meRank=0;
            string meName=null;
            for(int i=0;i<count;i++)
            {
                int n=nations[i];
                int rank=RankOf(w,n);
                double p=prestige[i];
                var lines=new JArray($"Prestige {F2(p)}: 3 per million of yearly GDP in gold (Victoria 3; no army, navy or monuments here)",
                    $"{F2(avg>0?p/avg:0)} x the average of the nations, {F2(top>0?p/top:0)} x the highest");
                for(int k=0;k<BarText.Length;k++)
                {
                    double a=BarAvg[k],b=BarTop[k];
                    bool met=avg>0&&p>=a*avg||top>0&&p>=b*top;
                    lines.Add((met?"✓":"✗")+BarText[k]);
                }
                int low=rankLow!=null?At(w,rankLow,n):-1;
                if(low>=0) lines.Add($"Under 90% of the {RankName(rank)} bar since week {low}: the rank is lost after 26 weeks");
                string invest=null;
                if(me!=n)
                {
                    if(!fxKnown){fxOn=Fx(w,me,"investLower")>0;fxKnown=true;}
                    if(fxOn&&SameBloc(w,me,n))
                    {
                        if(!meRankKnown){meRank=RankOf(w,me);meRankKnown=true;}
                        if(meRank>rank)
                        {
                            if(meName==null) meName=Name(me);
                            invest=$"Trade League principle Foreign investment: {meName} ({RankName(meRank)}) invests in {Name(n)} ({RankName(rank)}), a lower rank";
                        }
                    }
                }
                result[Id(w,n)]=new JObject{["name"]=RankName(rank),["lines"]=lines,["invest"]=invest};
            }
            return result;
        }

        static JObject Offer(NativeWorld w,int l,int n)
        {
            JToken LawName(int s)=>w.Data["laws"]["rows"].First(r=>Scalar.Text(r["group"])=="education"&&Scalar.Integer(r["order"])==s+1);
            int step=Law(w,l,9);
            var law=LawName(step);
            var lines=new JArray();
            if(Effect(Led(w,l),"imposeEdu")>0) lines.Add("Trade League principle: Advanced research yes");
            return new JObject{["reason"]=NativeImposition.Check(w,l,n),["law"]=law["id"],["lawName"]=law["name"]??law["id"],
                ["cur"]=LawName(Law(w,n,9))["name"],["chance"]=Hundredth(NativeImposition.Chance(w,n,9,step)),
                ["aiMin"]=.2,["cooldown"]=52,["principle"]=lines};
        }

        static JArray BlocList(NativeWorld w,JObject mine,JObject mineView,BlocViewCache cache)
        {
            var list=new JArray();
            var all=cache.Blocs();
            for(int i=0;i<all.Length;i++)
            {
                if(!(all[i] is JObject x)) continue;
                // A parented token is deep-cloned by JArray.Add, so reusing the player's view yields identical content.
                list.Add(mineView!=null&&ReferenceEquals(x,mine)?mineView:League(w,x,cache));
            }
            return list;
        }

        public static JObject View(NativeWorld w,int me)
        {
            var tables=NativeData.Tables(w.Data);
            var mine=Member(w,me);
            var led=Led(w,me);
            var map=new JObject();
            var leverage=new JObject();
            var invite=new JObject();
            var ask=new JObject();
            var impose=new JObject();
            var d=w.State["diplo"];
            var values=w.Column<double>(d["leverage"]);
            int size=Size(w);
            var cache=new BlocViewCache(w);
            bool[] ledMembers=null;
            for(int n=0;n<size;n++)
            {
                if(!Organized(w,n)) continue;
                string id=Id(w,n);
                var b=Member(w,n);
                map[id]=b==null?null:Id(w,Scalar.Integer(b["leader"]));
                if(n==me) continue;
                if(led!=null)
                {
                    var detail=new JObject{["value"]=Hundredth(values[me*size+n]),["advantage"]=Hundredth(Advantage(w,me,n))};
                    Resistance(w,n,me,detail);
                    leverage[id]=detail;
                    var score=Invite(w,me,n);
                    invite[id]=new JObject{["reason"]=Check(w,"inviteToBloc",me,n,new JObject{["target"]=id},tables),
                        ["score"]=Hundredth(Scalar.Real(score["score"])),["parts"]=RoundParts((JObject)score["parts"]),["accept"]=10};
                    if(ledMembers==null)
                    {
                        ledMembers=new bool[size];
                        foreach(int m in led["members"].Values<int>()) if((uint)m<(uint)size) ledMembers[m]=true;
                    }
                    if(ledMembers[n]) impose[id]=Offer(w,me,n);
                }
                if(Led(w,n)!=null)
                {
                    var parts=new JObject();
                    double score=Ask(w,n,me,parts);
                    ask[id]=new JObject{["reason"]=Check(w,"askToJoin",me,n,new JObject{["leader"]=id},tables),
                        ["score"]=Hundredth(score),["parts"]=RoundParts(parts),["advantage"]=Hundredth(Advantage(w,n,me)),
                        ["leverage"]=Hundredth(values[n*size+me]),["mine"]=Hundredth(Scalar.Real(Invite(w,n,me)["score"])),["accept"]=10};
                }
            }
            JObject leave=null;
            if(mine!=null) leave=new JObject{["reason"]=Check(w,"leaveBloc",me,-1,new JObject(),tables),
                ["advantage"]=led!=null?(double?)null:Hundredth(Advantage(w,Scalar.Integer(mine["leader"]),me)),["limit"]=30,["weeks"]=26,
                ["joined"]=mine["joined"][me.ToString()]};
            JObject mineView=null;
            return new JObject{["principles"]=PrinciplesView(w,me,led,tables),["me"]=new JObject{["bloc"]=mine==null?null:(mineView=League(w,mine,cache)),
                ["leads"]=led!=null,["form"]=mine!=null?null:Check(w,"formBloc",me,-1,new JObject(),tables),
                ["major"]=RankOf(w,me)>=6,["leave"]=leave,["cooldown"]=104,["inviteAt"]=200},
                ["list"]=BlocList(w,mine,mineView,cache),["of"]=map,["ranks"]=Ranks(w,me,cache),
                ["leverage"]=leverage,["invite"]=invite,["ask"]=ask,["impose"]=impose,["imposed"]=DemandView(w,me)};
        }
    }
}
```