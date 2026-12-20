# NativePoliticsElections.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePoliticsElections.cs`
- JavaScript reference: `core/politics/elections.js`
- Model: claude-opus-5-5 (high effort); 15776 tokens in, 18086 out, about $0.42
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked from largest to smallest expected gain. All speedups are estimates and unmeasured.

1. **ChooseGovernment: precompute per-nation inputs** (algorithmic complexity / hot-path hoisting).
   - The original calls `RelevantGroup` and `Coalition` inside a loop of 255 masks × 8 groups. Each call does several string-keyed `JToken` lookups and `w.Column` resolutions.
   - These are now computed once per nation: a `relevantMask` plus `coal[8]`. Each mask is then checked with bit operations only.
   - Supporters, week, freeReform, taxPressure, reliefNow and impositionBonus are also read once, not once per mask. `CabinetScore` keeps the same logic through a private core that receives these hoisted values.
   - Estimate: about 10–30× on the non-`Score` part of this function, which is up to ~4,000 JSON lookups removed per call.
2. **ChooseGovernment: replace the LINQ sort with a streaming top-5 selection** (allocations / algorithmic complexity).
   - The original runs `OrderByDescending().ThenBy().ThenBy().Take(5).Concat(Where)` over up to 255 tuples and builds a `List`.
   - It is replaced by a single-pass insertion into a fixed 5-slot buffer. The comparator is identical: points descending, then `double.CompareTo` on cost ascending, then mask ascending.
   - The incumbent is tracked during the same pass. Masks are unique, so the order is fully determined and matches the original.
   - Estimate: about 5–10× for the selection step, and no LINQ or closure allocations.
3. **ChooseGovernment: cache stance changes per group** (caching).
   - The original calls `Stance(row) − Stance(LawRow(base))` again for every candidate and every member group, up to 6 × 8 × 2 `Stance` calls plus repeated `LawRow` lookups.
   - The result depends only on the group, so it is now cached lazily per group, at most 16 `Stance` calls. The base row is resolved once, at the same point it was first needed.
   - Estimate: 3–6× on this part.
4. **UpdateGovernment: hoist columns and remove the closure** (hot path / allocations).
   - `w.Column<double>(p["votes"])` was resolved inside a 64-iteration loop, and `Coalition` re-resolved the party column 8 times. Both are now resolved once.
   - The `Strongest` closure is replaced by a static helper, so no closure object is allocated.
   - Estimate: about 2–4× for the elected-head block.
5. **ElectionStep: remove the `Dictionary<int,double>` for rolls** (allocations).
   - The momentum for a repeated party id is now copied from an earlier group in the same pass that already has that id. The random stream is consumed in exactly the same order.
   - The party column is reused for the coalition merge instead of being re-resolved.
   - Estimate: about 1.5–2× when campaigning starts.
6. **Affiliation: hoist lookups and remove per-call allocations** (allocations / hoisting).
   - The `needs` array is now static.
   - The party column (previously resolved once per score inside the loop) and the law column (previously resolved by a local function) are read once.
   - The empty-`JArray` fallback allocation and the local function are gone.
   - Estimate: about 1.5–2×.
7. **Reform: precompute the removed-group list and hoist columns** (hot path).
   - The list of groups being dropped from the cabinet is built once, rather than re-testing all 8 groups for every pop type in every state. The summation order is unchanged.
   - The supporters column is resolved once.
   - Estimate: about 1.3–2× in the unrest loop.
8. **ClearElection: remove the temporary `string[]`** (allocations).
   - The three keys are unrolled and the party column is resolved once.
   - Estimate: negligible to 1.2×.

## Risks

- **Change 1:** This assumes `GovernmentRefresh.Score` and `GovernmentInputs` do not modify the politics columns (cabinet, ruling, party, rank, clout, supporters, freeReform, taxPressure, reliefNow, impositionBonus) during candidate scoring. The original re-read those columns for every mask, so a mutating `Score` would make the results differ. Under the reasonable assumption that scoring is read-only, behaviour is identical.
- **Change 3:** This assumes `Stance` and `LawRow` are pure, which is the same assumption the JavaScript makes. The first-call order is preserved and redundant calls are dropped. If either function had side effects, fewer calls could change results.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        static readonly string[] AffiliationNeeds={null,"S-PT1",null,"T-31",null,null,"S-PT8","S-PT4","S-PT8","S-PT12","S-PT9",null};

        public static bool LawOpen(NativeWorld w,int n,int lg,int step)
        {
            int row=LawRow(w,lg,step);
            if(row<0||!LawOpen(w,n,Scalar.Text(LawRows(w)[row]["id"])))return false;
            if(lg==20 && step==3 && NativeWorld.IntegerAt(w.Column(w.State["nations"]["press"]), n)<2)return false;
            if(lg==9 && step==0 && w.State["diplo"] is JObject d && d["union"] is JObject union)
            {
                int leader=NativeWorld.IntegerAt(w.Column(union), n);
                if(leader>=0 && d["blocs"].Any(b=>Scalar.Integer(b["leader"])==leader && Scalar.OptionalInteger(b["principles"]?["advanced_research"])>0))return false;
            }
            return true;
        }
        static int Affiliation(NativeWorld w,int n,int g)
        {
            var p=w.State["politics"];int k=8*n+g;
            var law=w.Column<byte>(p["law"]);int lb=n*21;
            bool alt=w.Column<byte>(p["leader"])[k]==1;
            var scores=new double[12];
            switch(g)
            {
                case 0:scores[1]=5;scores[3]=alt||law[lb+1]!=0?8:3;break;
                case 1:scores[0]=10;break;
                case 2:scores[0]=5;scores[4]=law[lb+9]==1?10:3;break;
                case 3:scores[1]=3;scores[6]=law[lb+5]!=0||alt?10:0;break;
                case 4:scores[2]=10;break;
                case 5:scores[1]=10;scores[7]=alt&&law[lb+13]==1?12:0;break;
                case 6:scores[0]=5;scores[1]=alt?6:2;break;
                case 7:scores[0]=4;scores[5]=alt?3:6;break;
            }
            if((p["mov"] as JObject)?["list"] is JArray list)
            foreach(var m in list)
            {
                if(Scalar.Integer(m["nation"])!=n || !m["influences"].Values<int>().Contains(g))continue;
                int a=Scalar.Text(m["typeId"]) switch {
                    "royalist_absolutist"=>0,"royalist_constitutional"=>0,"liberal"=>1,"land_reform"=>2,
                    "corporatist"=>4,"socialist"=>6,"radical"=>7,"communist"=>8,"fascist"=>9,"anarchist"=>10,"nihilist"=>10,_=>-1};
                if(a>=0)scores[a]+=10*Scalar.Real(m["igSupport"][g])+10*Scalar.Real(m["activism"]);
                if(Scalar.OptionalReal(m["revProgress"])>=1)scores[11]=10000;
            }
            int cur=w.Column<sbyte>(p["party"])[k];
            var needs=AffiliationNeeds;
            int best=-1;
            for(int i=0;i<12;i++)
                if(scores[i]>=(cur==i?.5:1) && (needs[i]==null||HasTech(w,n,needs[i])) &&
                    (best<0||scores[i]>scores[best]))best=i;
            return best;
        }
        static int CoalitionOf(sbyte[] party,int n,int g)
        {
            int id=party[n*8+g],mask=1<<g;
            if(id>=0)for(int i=0;i<8;i++)if(party[n*8+i]==id)mask|=1<<i;
            return mask;
        }
        internal static int Coalition(NativeWorld w,int n,int g)
        {
            return CoalitionOf(w.Column<sbyte>(w.State["politics"]["party"]),n,g);
        }
        internal static void ClearElection(NativeWorld w,int n)
        {
            var p=w.State["politics"];
            Array.Clear(w.Column(p["votes"]),8*n,8);
            Array.Clear(w.Column(p["elected"]),8*n,8);
            Array.Clear(w.Column(p["momentum"]),8*n,8);
            var party=w.Column<sbyte>(p["party"]);
            for(int i=0;i<8;i++)party[8*n+i]=-1;
            w.Column<int>(p["election"])[n]=w.Column<int>(p["freeReform"])[n]=-1;
            w.Column<byte>(p["campaigning"])[n]=0;
        }
        public static bool ElectionStep(NativeWorld w,JArray reasons,JObject scratch,int n,double[] ballots)
        {
            var p=w.State["politics"];int week=Scalar.Integer(w.State["week"]),start=n*8;
            if(w.Column<byte>(p["law"])[21*n+13]==0)
            {
                if(p["confidence"] is JObject)w.Column<double>(p["confidence"])[n]=1;
                ClearElection(w,n);return false;
            }
            var due=w.Column<int>(p["election"]);if(due[n]<0)due[n]=week+26;
            var party=w.Column<sbyte>(p["party"]);var rank=w.Column<byte>(p["rank"]);
            var support=w.Column<double>(p["supporters"]);var momentum=w.Column<double>(p["momentum"]);
            var cabinet=w.Column<byte>(p["cabinet"]);var running=w.Column<byte>(p["campaigning"]);
            for(int k=start;k<start+8;k++)
                if(rank[k]==0&&support[k]<.02&&(cabinet[n]&(1<<(k-start)))==0){party[k]=-1;momentum[k]=0;}
            if(running[n]==0 && week>=due[n]-26)
            {
                running[n]=1;
                for(int g=0;g<8;g++)
                {
                    int k=start+g,id=Affiliation(w,n,g);
                    bool eligible=rank[k]!=0||(cabinet[n]&(1<<g))!=0||support[k]>=(party[k]==id?.02:.03);
                    party[k]=(sbyte)(eligible?id:-1);
                    if(party[k]<0){momentum[k]=0;continue;}
                    // Reuse the roll of an earlier group in this pass that joined the same party.
                    int prior=-1;
                    for(int j=start;j<k;j++)if(party[j]==id){prior=j;break;}
                    momentum[k]=prior>=0?momentum[prior]:.5+w.Random["politics"].Next();
                }
                for(int g=0;g<8;g++)if((cabinet[n]&(1<<g))!=0)cabinet[n]|=(byte)CoalitionOf(party,n,g);
            }
            if(week<due[n])return false;
            double total=0,available=0;
            var elected=w.Column<double>(p["elected"]);var votes=w.Column<double>(p["votes"]);
            for(int k=start;k<start+8;k++)
            {
                if(party[k]>=0)available+=ballots[k];
                total+=elected[k]=ballots[k]*momentum[k];
            }
            for(int k=start;k<start+8;k++){votes[k]=total!=0?elected[k]/total:0;elected[k]=votes[k]*available;}
            running[n]=0;w.Column<int>(p["freeReform"])[n]=week+26;due[n]+=208;return true;
        }
        static int PoliticalRank(int old,double share)=>share>=.20||old==2&&share>=.18?2:share>=(old!=0?.04:.05)?1:0;
        internal static bool RelevantGroup(NativeWorld w,int n,int g)
        {
            var p=w.State["politics"];int k=n*8+g;
            return (w.Column<byte>(p["cabinet"])[n]&(1<<g))!=0 || w.Column<sbyte>(p["ruling"])[n]==g ||
                w.Column<sbyte>(p["party"])[k]>=0||PoliticalRank(w.Column<byte>(p["rank"])[k],w.Column<double>(p["clout"])[k])>0;
        }
        static int CabinetScoreCore(JToken nation,int mask,int tax,double relief,double imposition,out double incoherence)
        {
            nation["mask"]=mask;
            return GovernmentRefresh.Score(nation,null,Scalar.Integer(nation["head"]),tax,relief,imposition,out incoherence);
        }
        internal static int CabinetScore(NativeWorld w,int n,JToken nation,int mask,out double incoherence)
        {
            var p=w.State["politics"];nation["mask"]=mask;
            return GovernmentRefresh.Score(nation,null,Scalar.Integer(nation["head"]),p["taxPressure"] is JObject?w.Column<byte>(p["taxPressure"])[n]:2,
                w.Column<double>(p["reliefNow"])[n],w.Column<double>(p["impositionBonus"])[n],out incoherence);
        }
        static int Strongest(double[] clout,int n,int mask)
        {
            int best=-1;
            for(int i=0;i<8;i++)if((mask&(1<<i))!=0&&(best<0||clout[8*n+i]>clout[8*n+best]))best=i;
            return best;
        }
        public static void UpdateGovernment(NativeWorld w,JArray reasons,JObject scratch,int n,bool elected)
        {
            var p=w.State["politics"];var rank=w.Column<byte>(p["rank"]);var clout=w.Column<double>(p["clout"]);
            for(int k=n*8;k<n*8+8;k++)rank[k]=(byte)PoliticalRank(rank[k],clout[k]);
            var cabinet=w.Column<byte>(p["cabinet"]);var ruling=w.Column<sbyte>(p["ruling"]);
            if(cabinet[n]==0)
            {
                if(ruling[n]<0)ruling[n]=(sbyte)Strongest(clout,n,255);
                cabinet[n]=(byte)Coalition(w,n,ruling[n]);
            }
            if(!(p["rulers"] is JArray))InitHead(w);
            int kind=w.Column<byte>(p["governance"])[n];var head=w.Column<sbyte>(p["headGroup"]);
            if(!(p["rulers"][n] is JObject))Appoint(w,n,head[n]<0?ruling[n]:head[n]);
            if(elected && kind==2)
            {
                var party=w.Column<sbyte>(p["party"]);var votes=w.Column<double>(p["votes"]);
                int winner=-1;double high=0;
                for(int g=0;g<8;g++)
                {
                    int bloc=CoalitionOf(party,n,g);double sum=0;
                    for(int j=0;j<8;j++)if((bloc&(1<<j))!=0)sum+=votes[8*n+j];
                    if(sum>high){winner=Strongest(clout,n,bloc);high=sum;}
                }
                if(winner>=0)
                {
                    int lt=w.Column<byte>(p["leader"])[8*n+winner];
                    if(head[n]!=winner||lt>1||Scalar.Text(p["rulers"][n]["ideology"])!=LeaderNames[2*winner+lt])Appoint(w,n,winner);
                }
            }
            if(kind==3)
            {
                int s=Strongest(clout,n,cabinet[n]);
                if(head[n]!=s)Appoint(w,n,s);
            }
            RefreshGovernment(w,true,n);
            int week=Scalar.Integer(w.State["week"]);
            if(Scalar.OptionalInteger(w.State["setup"]?["player"])!=n && (elected || (w.Column<byte>(p["legitimacy"])[n]<50 &&
                week-w.Column<int>(p["rulingSince"])[n]>=130 && (!(p["nextReview"] is JObject)||week>=w.Column<int>(p["nextReview"])[n]))))
            {
                if(!(p["nextReview"] is JObject))p["nextReview"]=w.AddColumn(new int[cabinet.Length]);
                w.Column<int>(p["nextReview"])[n]=week+130;
                ChooseGovernment(w,reasons,n);
            }
        }
        static bool RanksBefore(int ap,double ac,int am,int bp,double bc,int bm)
        {
            if(ap!=bp)return ap>bp;
            int c=ac.CompareTo(bc);
            if(c!=0)return c<0;
            return am<bm;
        }
        static void ChooseGovernment(NativeWorld w,JArray reasons,int n)
        {
            var p=w.State["politics"];int current=w.Column<byte>(p["cabinet"])[n];
            int rebels=w.Column<byte>(p["insurrection"])[n];
            var nation=GovernmentInputs(w,false,n)["nations"][0];

            // Per-nation invariants: relevance and bloc of each group.
            int relevantMask=0;var coal=new int[8];
            {
                var party=w.Column<sbyte>(p["party"]);
                for(int g=0;g<8;g++)
                {
                    if(RelevantGroup(w,n,g))relevantMask|=1<<g;
                    coal[g]=CoalitionOf(party,n,g);
                }
            }
            var supporters=w.Column<double>(p["supporters"]);
            bool free=Scalar.Integer(w.State["week"])<w.Column<int>(p["freeReform"])[n];
            int tax=p["taxPressure"] is JObject?w.Column<byte>(p["taxPressure"])[n]:2;
            double relief=w.Column<double>(p["reliefNow"])[n],imposition=w.Column<double>(p["impositionBonus"])[n];

            var tm=new int[5];var tp=new int[5];var tc=new double[5];int cnt=0;
            bool hasCurrent=false;int curPts=0;double curCost=0;
            for(int mask=1;mask<256;mask++)
            {
                if((mask&~current&rebels)!=0)continue;
                if((mask&~relevantMask)!=0)continue;
                bool valid=true;
                for(int g=0;g<8;g++)
                    if((mask&(1<<g))!=0&&(coal[g]&~mask)!=0){valid=false;break;}
                if(!valid)continue;
                double removed=0;int gone=current&~mask;
                for(int g=0;g<8;g++)if((gone&(1<<g))!=0)removed+=supporters[n*8+g];
                int points=CabinetScoreCore(nation,mask,tax,relief,imposition,out _);
                double cost=free?0:removed*.25;
                if(mask==current){hasCurrent=true;curPts=points;curCost=cost;}
                int pos=cnt;
                while(pos>0&&RanksBefore(points,cost,mask,tp[pos-1],tc[pos-1],tm[pos-1]))pos--;
                if(pos<5)
                {
                    int last=cnt<5?cnt:4;
                    for(int j=last;j>pos;j--){tm[j]=tm[j-1];tp[j]=tp[j-1];tc[j]=tc[j-1];}
                    tm[pos]=mask;tp[pos]=points;tc[pos]=cost;
                    if(cnt<5)cnt++;
                }
            }
            var c=p["campaign"][n] as JObject;
            int lg=c?["lg"]?.Type==JTokenType.Integer?Scalar.Integer(c["lg"]):-1;
            int row=lg<0?-1:LawRow(w,lg,Scalar.Integer(c["target"]));
            var clout=w.Column<double>(p["clout"]);
            byte[] law=null;bool haveBase=false;int baseRow=0;
            var change=new int[8];int known=0;
            int best=current;double high=-1;
            int count=cnt+(hasCurrent?1:0);
            for(int idx=0;idx<count;idx++)
            {
                int xm,xp;double xc;
                if(idx<cnt){xm=tm[idx];xp=tp[idx];xc=tc[idx];}
                else{xm=current;xp=curPts;xc=curCost;}
                double pro=0,anti=0;
                if(row>=0)for(int g=0;g<8;g++)if((xm&(1<<g))!=0)
                {
                    if((known&(1<<g))==0)
                    {
                        int s1=Stance(w,n,g,row);
                        if(!haveBase)
                        {
                            if(law==null)law=w.Column<byte>(p["law"]);
                            baseRow=LawRow(w,lg,law[n*21+lg]);haveBase=true;
                        }
                        change[g]=s1-Stance(w,n,g,baseRow);known|=1<<g;
                    }
                    int ch=change[g];
                    if(ch>0)pro+=clout[n*8+g];
                    if(ch<0)anti+=clout[n*8+g];
                }
                double score=xp*(xp<25?.1:xp>=50?1.5:1)*(xm==current?1.25:1)*(1+pro)/(1+10*anti)*(1-xc);
                if(score>high||score==high&&xm==current){best=xm;high=score;}
            }
            if(best!=current)Reform(w,reasons,n,best);
        }
        internal static void Reform(NativeWorld w,JArray reasons,int n,int mask)
        {
            var p=w.State["politics"];int old=w.Column<byte>(p["cabinet"])[n],leader=-1,week=Scalar.Integer(w.State["week"]);
            double exposure=0;var clout=w.Column<double>(p["clout"]);
            bool charge=week>=w.Column<int>(p["freeReform"])[n]&&(old&~mask)!=0;
            var supporters=charge?w.Column<double>(p["supporters"]):null;
            for(int g=0;g<8;g++)
            {
                if((mask&(1<<g))!=0){if(leader<0||clout[n*8+g]>clout[n*8+leader])leader=g;}
                else if(charge&&(old&(1<<g))!=0)exposure+=supporters[n*8+g]*.25;
            }
            if(charge)
            {
                var lean=w.Column<double>(p["lean"]);int np=lean.Length/clout.Length;
                var shares=p["memberShares"] is JObject?w.Column<double>(p["memberShares"]):null;
                var owners=w.Column(w.State["states"]["nation"]);
                int gone=old&~mask;
                var goneGroups=new int[8];int goneCount=0;
                for(int g=0;g<8;g++)if((gone&(1<<g))!=0)goneGroups[goneCount++]=g;
                for(int s=0;s<owners.Length;s++)if(NativeWorld.IntegerAt(owners, s)==n)
                {
                    var removed=new double[np];
                    for(int i=0;i<np;i++)
                    {
                        double acc=removed[i];
                        if(shares!=null){int b=(s*np+i)*8;for(int j=0;j<goneCount;j++)acc+=shares[b+goneGroups[j]];}
                        else{int b=(n*np+i)*8;for(int j=0;j<goneCount;j++)acc+=lean[b+goneGroups[j]]/100;}
                        removed[i]=acc;
                    }
                    NativeMovements.AddUnrest(w,s,25,removed);
                }
            }
            if(w.Column<byte>(p["governance"])[n]==3 && w.Column<sbyte>(p["headGroup"])[n]!=leader)Appoint(w,n,leader);
            w.Column<int>(p["freeReform"])[n]=-1;w.Column<byte>(p["cabinet"])[n]=(byte)mask;
            w.Column<sbyte>(p["ruling"])[n]=(sbyte)leader;w.Column<int>(p["rulingSince"])[n]=week;
            int score=CabinetScore(w,n,GovernmentInputs(w,false,n)["nations"][0],mask,out double clash);
            w.Column<byte>(p["legitimacy"])[n]=(byte)score;
            reasons.Add(new JObject { ["week"]=week, ["kind"]="politics", ["actor"]=new JObject { ["type"]="nation",
                ["id"]=Scalar.Text(w.Data["nations"]["rows"][n]["id"]) }, ["act"]="reform_government",
                ["target"]=new JObject { ["type"]="group", ["id"]=GroupKeys[leader] }, ["amount"]=mask,
                ["because"]=new JArray { new JObject { ["factor"]="legitimacy", ["value"]=(double)score },
                new JObject { ["factor"]="population_exposed", ["value"]=exposure }, new JObject { ["factor"]="incoherence",
                ["value"]=clash } } });
        }
    }
}
```