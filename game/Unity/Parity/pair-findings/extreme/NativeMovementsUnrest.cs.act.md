# NativeMovementsUnrest.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeMovementsUnrest.cs`
- JavaScript reference: `core/politics/unrest.js`
- Model: claude-opus-5-5 (high effort); 13179 tokens in, 23578 out, about $0.52
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked by expected gain, largest first. All speedups are estimates and unmeasured.

1. **Per-group origin lookup (allocations / hot path).** When `w.Origins` is null, the original ran `p["origins"]?[g.ToString()]` for every group. That is one string allocation plus one dictionary probe per group. Now the `origins` token is fetched once per call. When the object is empty (the usual case, since it is reset to `{}` every month) the lookup is skipped. Otherwise the same indexer is called on the same token. `w.Origins` is also read once. Estimate: 2–5× on the inner group loop in that mode; about 1.1× when an origin book is used.
2. **Column lookups in `StateShares` (data layout).** Inside `Unrest`, a new overload takes the prefetched `rad/loy/unrest/loyal/turmoilTax/buildMult/pullMult` arrays and the `policeRelief` token. This removes about 8 string-keyed JToken lookups and column resolutions per call, and each state calls it once or twice. Estimate: 3–6× for that function.
3. **Per-state invariants hoisted out of the state loop (hot path).** Covers `p["legitimacy"]`, `p["governance"]`, `pin["unrestFix"]`, `w.State["week"]`, and lazy caches for `socsec.size`, `nations.poorRelief`, `health.food`, `historyStart` and `previousMood`. The lazy caches are evaluated the first time the original would have evaluated them, so exception timing is the same. Estimate: 1.3–2× on the per-state preamble.
4. **`policeRelief` read once in `StateShares` (hot path).** The `Reduce` closure called `At(policeRelief)` up to 3 times; now it is called once, and only when turmoil ≥ 25 (or NaN), exactly as before. Column fetch order in the generic version is unchanged. Estimate: about 1.2× for that function.
5. **Captured locals turned into plain locals (closures / data layout).** `Move`, `Compare` and `Take` became static helpers or inline code. The `OrderByDescending` lambda moved into a helper, so `gr`, `gl`, `rad` and `loy` are no longer fields of a heap display class. They become plain locals the JIT can keep in registers, and one display-class allocation per call is gone. Estimate: 1.1–1.3× on the group loop.
6. **`gr/gl.Aggregate` replaced by plain loops (LINQ / allocations).** Same left-to-right summation starting from `0d`, but no enumerator boxing. Estimate: small, only on the history path.
7. **`EnsureTurmoil` without `Split` and `Enumerable.Repeat().ToArray()` (allocations).** Uses static name arrays and `new double[]` with a fill loop. The resulting arrays are identical. The `crossings` array is now static. Estimate: negligible to small.

## Risks

- Changes 1, 3 and the column prefetch in change 2 assume that `w.Origins`, `p["origins"]`, `historyStart` and the politics column tokens are not replaced while the state loop runs. They are only replaced after the loop, by the method itself. The loop calls `standards.At`, `foodFill.At`, `At` and `Record`, which the visible code shows as reads and reason recording only. If one of them did mutate these, results could differ.
- The `At(policeRelief)` deduplication in change 4 assumes `At` is a pure read with no side effects.
- No other behaviour changes: arithmetic expressions, operation order, push bookkeeping (including the additions when a push returns (0,0)), sort stability of the "because" list and exception order are all preserved.

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMovements
    {
        static readonly string[] Causes="sol_fall below_expected hunger fired events cooled diluted legitimacy movements moves revolution".Split(' ');
        static readonly int[] Crossings={25,50,75};
        static readonly string[] TurmoilGroupFields={"rad","loy","solPrev","headsPrev","fired","expected"};
        static readonly string[] TurmoilStateFields={"loyal","unrest","revAcc","monthHeads"};
        static readonly string[] TurmoilGainRFields={"gainR"};
        static readonly string[] TurmoilGainLFields={"gainL"};
        static readonly string[] TurmoilAccFields={"evAcc","eventsByHead","movementAcc"};
        static readonly string[] TurmoilMoodFields={"previousMood"};
        static readonly string[] TurmoilHistoryFields={"moodHistory"};
        static readonly string[] TurmoilFxFields={"turmoilTax","buildMult","pullMult"};

        static (double,double) Push(double[] rad,double[] loy,int g,double amount,bool radical)
        {
            if(!(amount>0)) return (0,0);
            var from=radical?loy:rad;
            var to=radical?rad:loy;
            double lost=Math.Min(from[g],amount);
            from[g]-=lost;
            double gain=Math.Min(amount-lost,Math.Max(0,1-rad[g]-loy[g]));
            to[g]+=gain;
            return (gain,lost);
        }

        static void Move(double[] rad,double[] loy,double[] gr,double[] gl,int g,double wt,int src,double x,bool toRad)
        {
            var (gain,lost)=Push(rad,loy,g,x,toRad);
            if(toRad){gr[src]+=wt*gain;gl[2]-=wt*lost;}
            else {gl[src]+=wt*gain;gr[5]-=wt*lost;}
        }

        static void Compare(double[] rad,double[] loy,double[] gr,double[] gl,double[] prior,int g,double wt,double sol,double impact,int origin,double share)
        {
            double d=(sol-prior[origin])*impact*share;
            if(d<0) Move(rad,loy,gr,gl,g,wt,origin==g?0:9,-d,true);
            if(d>0) Move(rad,loy,gr,gl,g,wt,origin==g?0:6,d,false);
        }

        static double Reduce(double x,double relief)=>x+(1-x)*relief;

        static void Shares(double[] rad,double[] loy,int s,int np,double[] heads,out double h,out double r,out double l)
        {
            h=0;r=0;l=0;
            int end=(s+1)*np;
            for(int g=s*np;g<end;g++)
            {
                double x=heads[g]>0?heads[g]:0;
                h+=x;r+=x*rad[g];l+=x*loy[g];
            }
            if(!(h>0))
            {
                h=np;r=l=0;
                for(int g=s*np;g<end;g++){r+=rad[g];l+=loy[g];}
            }
        }

        static void StateShares(NativeWorld w,int s,int np,double[] heads)
        {
            var p=w.State["politics"];
            var rad=w.Column<double>(p["rad"]);
            var loy=w.Column<double>(p["loy"]);
            Shares(rad,loy,s,np,heads,out double h,out double r,out double l);
            double u=w.Column<double>(p["unrest"])[s]=Math.Max(0,Math.Min(100,100*r/h));
            w.Column<double>(p["loyal"])[s]=Math.Max(0,Math.Min(100,100*l/h));
            var taxCol=w.Column<double>(p["turmoilTax"]);
            bool calm=u<25;
            double relief=calm?0:At(w,p["policeRelief"],s);
            taxCol[s]=calm?1:Reduce(u<50?.75:u<75?.5:.25,relief);
            w.Column<double>(p["buildMult"])[s]=calm?1:Reduce(u<50?.67:u<75?.5:.25,relief);
            w.Column<double>(p["pullMult"])[s]=calm?1:Reduce(u<50?.85:u<75?.75:.5,relief);
        }

        static void StateShares(NativeWorld w,JToken policeTok,double[] rad,double[] loy,double[] unrest,double[] loyal,
            double[] turmoilTax,double[] buildMult,double[] pullMult,int s,int np,double[] heads)
        {
            Shares(rad,loy,s,np,heads,out double h,out double r,out double l);
            double u=unrest[s]=Math.Max(0,Math.Min(100,100*r/h));
            loyal[s]=Math.Max(0,Math.Min(100,100*l/h));
            bool calm=u<25;
            double relief=calm?0:At(w,policeTok,s);
            turmoilTax[s]=calm?1:Reduce(u<50?.75:u<75?.5:.25,relief);
            buildMult[s]=calm?1:Reduce(u<50?.67:u<75?.5:.25,relief);
            pullMult[s]=calm?1:Reduce(u<50?.85:u<75?.75:.5,relief);
        }

        static void EnsureTurmoil(NativeWorld w,int ns,int np)
        {
            var p=w.State["politics"];
            void EnsureFields(string[] fields,int count,double initial=0)
            {
                foreach(string name in fields)
                    if(!(p[name] is JObject marker) || !(w.Column(marker) is double[] a) || a.Length!=count)
                    {
                        var fresh=new double[count];
                        if(initial!=0) for(int i=0;i<count;i++) fresh[i]=initial;
                        p[name]=w.AddColumn(fresh);
                    }
            }
            EnsureFields(TurmoilGroupFields,ns*np);
            EnsureFields(TurmoilStateFields,ns);
            EnsureFields(TurmoilGainRFields,ns*11);
            EnsureFields(TurmoilGainLFields,ns*7);
            EnsureFields(TurmoilAccFields,ns*4);
            EnsureFields(TurmoilMoodFields,ns*2);
            EnsureFields(TurmoilHistoryFields,ns*106);
            EnsureFields(TurmoilFxFields,ns,1);
        }

        public static void AddUnrest(NativeWorld w,int state,double amount,double[] fractions=null)
        {
            var p=w.State["politics"];
            if(!(p?["unrest"] is JObject) || amount==0 || double.IsNaN(amount)) return;
            int ns=w.Column(p["unrest"]).Length;
            if(!(p["rad"] is JObject) || w.Column(p["rad"]).Length%ns!=0) EnsureTurmoil(w,ns,w.Column(p["lit0"]).Length/ns);
            var rad=w.Column<double>(p["rad"]);
            var loy=w.Column<double>(p["loy"]);
            var heads=w.Column<double>(p["headsPrev"]);
            int np=rad.Length/ns;
            double h=0;
            int baseG=state*np;
            for(int i=0;i<np;i++) h+=heads[baseG+i];
            bool toRad=amount>0,byHead=Scalar.OptionalInteger(p["historyStart"])!=null && p["eventsByHead"] is JObject;
            var acc=w.Column<double>(p[byHead?"eventsByHead":"evAcc"]);
            double x=Math.Abs(amount)/100;
            int gainSlot=state*4+(toRad?0:2),lostSlot=state*4+(toRad?3:1);
            int nf=fractions!=null?fractions.Length:0;
            for(int i=0;i<np;i++)
            {
                int g=baseG+i;
                var (gain,lost)=Push(rad,loy,g,x*(i<nf?fractions[i]:1),toRad);
                double weight=byHead?heads[g]:100*(h>0?heads[g]/h:1.0/np);
                acc[gainSlot]+=weight*gain;
                acc[lostSlot]+=weight*lost;
            }
            StateShares(w,state,np,heads);
        }

        static JArray Because(double[] gr)=>new JArray(Enumerable.Range(0,11)
            .OrderByDescending(i=>gr[i]).Take(3).Select(i=>Line(Causes[i],gr[i])));

        public static void Unrest(NativeWorld w,JArray reasons,JObject scratch)
        {
            var p=w.State["politics"];
            var pin=scratch["politicsPin"];
            var heads=Numbers(w,pin["heads"]);
            var owners=Numbers(w,w.State["states"]["nation"]);
            int ns=owners.Length,np=heads.Length/ns,peasant=Scalar.OptionalInteger(w.Data["professions"]["index"]["cottagers"])??-1;
            EnsureTurmoil(w,ns,np);
            var tax=w.Column<double>(p["stateTaxMult"]);
            var standards=new LivingStandards(w);
            var foodFill=new NativeWorld.NumericColumn(w,w.State["households"]?["fE"]);
            var policeTok=p["policeRelief"];
            var police=w.Column<double>(policeTok);
            var gr=new double[11];var gl=new double[7];
            var solPrev=w.Column<double>(p["solPrev"]);
            var headsPrev=w.Column<double>(p["headsPrev"]);
            var fired=w.Column<double>(p["fired"]);
            var unrest=w.Column<double>(p["unrest"]);
            var loyal=w.Column<double>(p["loyal"]);
            var monthHeads=w.Column<double>(p["monthHeads"]);
            var revAcc=w.Column<double>(p["revAcc"]);
            var gainR=w.Column<double>(p["gainR"]);
            var gainL=w.Column<double>(p["gainL"]);
            var turmoilTax=w.Column<double>(p["turmoilTax"]);
            var evAcc=w.Column<double>(p["evAcc"]);
            var eventsByHead=w.Column<double>(p["eventsByHead"]);
            var movementAcc=w.Column<double>(p["movementAcc"]);
            var buildMult=w.Column<double>(p["buildMult"]);
            var pullMult=w.Column<double>(p["pullMult"]);
            for(int s=0;s<ns;s++)
            {
                police[s]=PoliceRelief(w,(int)owners[s]);
                tax[s]=1;
            }
            var weekTok=w.State["week"];
            foreach(var mod in p["mods"])
                if(Scalar.Text(mod["field"])=="stateTaxMult" && Scalar.Integer(mod["until"])>Scalar.Integer(weekTok) && Scalar.Integer(mod["state"])>=0)
                    tax[Scalar.Integer(mod["state"])]*=Scalar.Real(mod["mult"]);
            var rad=w.Column<double>(p["rad"]);var loy=w.Column<double>(p["loy"]);var prior=(double[])solPrev.Clone();
            var expected=Numbers(w,pin["expected"]);expected.CopyTo(w.Column<double>(p["expected"]),0);
            var members=Numbers(w,scratch["localSupport"]);

            var legitimacyTok=p["legitimacy"];
            var governanceTok=p["governance"];
            var unrestFixTok=pin["unrestFix"];
            bool haveSize=false,havePoor=false,haveFood=false;
            JToken sizeTok=null,poorTok=null,foodTok=null;
            bool? history=null;
            double[] previousMood=null;
            var book=w.Origins;
            JToken originsTok=book==null?p["origins"]:null;
            var originsObj=originsTok as JObject;
            bool membersOn=members.Length!=0;

            for(int s=0;s<ns;s++)
            {
                int n=(int)owners[s];
                if(n<0) continue;
                if(!haveSize){sizeTok=w.State["socsec"]?["size"];haveSize=true;}
                double level=At(w,sizeTok,n,2);
                level=level<=0?0:Math.Max(1,Math.Min(5,level));
                if(!havePoor){poorTok=w.State["nations"]["poorRelief"];havePoor=true;}
                int step=Math.Max(0,Math.Min(3,(int)At(w,poorTok,n)));
                double relief=step==0?1:Math.Max(0,1-(.2+(step==3?.1:0))*level/2);
                if(!haveFood){foodTok=w.State["health"]?["food"];haveFood=true;}
                double food=At(w,foodTok,n)+(step==0?0:level*(step==3?.03:.02));
                double points=At(w,legitimacyTok,n,50);
                double rate=At(w,governanceTok,n)==4?0:points<50?(points-50)*.0006:points>=75?(points-74)*.0005:0;
                int baseG=s*np;
                double total=0;
                for(int i=0;i<np;i++) total+=heads[baseG+i];
                double scale=total>0?100/total:0;
                Array.Clear(gr,0,gr.Length);Array.Clear(gl,0,gl.Length);
                monthHeads[s]=total;
                int a4=s*4;
                double e0=evAcc[a4];evAcc[a4]=0;
                double b0=eventsByHead[a4];eventsByHead[a4]=0;
                gr[4]=e0+b0*scale;
                double e1=evAcc[a4+1];evAcc[a4+1]=0;
                double b1=eventsByHead[a4+1];eventsByHead[a4+1]=0;
                gr[5]=-e1-b1*scale;
                double e2=evAcc[a4+2];evAcc[a4+2]=0;
                double b2=eventsByHead[a4+2];eventsByHead[a4+2]=0;
                gl[1]=e2+b2*scale;
                double e3=evAcc[a4+3];evAcc[a4+3]=0;
                double b3=eventsByHead[a4+3];eventsByHead[a4+3]=0;
                gl[2]=-e3-b3*scale;
                double m0=movementAcc[a4];movementAcc[a4]=0;
                gr[8]=m0*scale;
                double m1=movementAcc[a4+1];movementAcc[a4+1]=0;
                gr[5]-=m1*scale;
                double m2=movementAcc[a4+2];movementAcc[a4+2]=0;
                gl[5]=m2*scale;
                double m3=movementAcc[a4+3];movementAcc[a4+3]=0;
                gl[2]-=m3*scale;
                gr[10]=-revAcc[s]*scale;revAcc[s]=0;
                double before=unrest[s];
                bool rateOn=membersOn && rate!=0;
                for(int i=0;i<np;i++)
                {
                    int g=baseG+i;
                    double h=heads[g],wt=total>0?100*h/total:0,hp=headsPrev[g];
                    if(hp>0 && h>hp)
                    {
                        double k=h/hp;
                        gr[6]-=wt*rad[g]*(1-1/k);gl[3]-=wt*loy[g]*(1-1/k);
                        rad[g]/=k;loy[g]/=k;
                    }
                    headsPrev[g]=h;
                    double sol=standards.At(g);
                    if(h>0 && hp>0)
                    {
                        double impact=(i==peasant?.01:.03)/(1+9*Math.Max(0,Math.Min(1,(sol-15)/15)));
                        if(book!=null)
                        {
                            if(book.Rows[g] is NativeMigration.OriginBook.Row row)
                            {
                                for(int kOrigin=0;kOrigin<row.Count;kOrigin++)
                                    Compare(rad,loy,gr,gl,prior,g,wt,sol,impact,row.Keys[kOrigin],row.Values[kOrigin]/h);
                            }
                            else Compare(rad,loy,gr,gl,prior,g,wt,sol,impact,g,Math.Min(hp/h,1));
                        }
                        else
                        {
                            JObject origins=null;
                            if(originsObj!=null)
                            {
                                if(originsObj.Count!=0) origins=originsObj[g.ToString()] as JObject;
                            }
                            else if(originsTok!=null) origins=originsTok[g.ToString()] as JObject;
                            if(origins!=null)
                            {
                                foreach(var pair in origins.Properties().OrderBy(x=>int.Parse(x.Name)))
                                    Compare(rad,loy,gr,gl,prior,g,wt,sol,impact,int.Parse(pair.Name),Scalar.Real(pair.Value)/h);
                            }
                            else Compare(rad,loy,gr,gl,prior,g,wt,sol,impact,g,Math.Min(hp/h,1));
                        }
                    }
                    solPrev[g]=sol;
                    if(!(h>0)){fired[g]=rad[g]=loy[g]=0;continue;}
                    if(rateOn)
                    {
                        double share=0;
                        int mb=g*8;
                        for(int k=0;k<8;k++) share+=members[mb+k];
                        Move(rad,loy,gr,gl,g,wt,rate>0?4:7,Math.Abs(rate)*share,rate<0);
                    }
                    double gap=Math.Max(0,expected[g]-sol),cap=.075*gap;
                    if(rad[g]<cap) Move(rad,loy,gr,gl,g,wt,1,Math.Min(.003*gap,cap-rad[g]),true);
                    double f=foodFill.At(g,1)+food;
                    if(f<.4)
                    {
                        double t=(Math.Max(0,f)-(f>=.2?.2:0))/.2;
                        double hunger=f<.2?.02+(.008-.02)*t:.008+(.002-.008)*t;
                        double limit=f<.2?.75+(.5-.75)*t:.5+(.15-.5)*t;
                        if(rad[g]<limit) Move(rad,loy,gr,gl,g,wt,2,Math.Min(hunger,limit-rad[g]),true);
                    }
                    if(fired[g]>0){Move(rad,loy,gr,gl,g,wt,3,.1*fired[g]/h*relief,true);fired[g]=0;}
                }
                StateShares(w,policeTok,rad,loy,unrest,loyal,turmoilTax,buildMult,pullMult,s,np,heads);
                if(history==null) history=Scalar.OptionalInteger(p["historyStart"])!=null;
                if(history.Value)
                {
                    gr[6]=gl[3]=0;
                    double r=unrest[s]*total/100,l=loyal[s]*total/100;
                    if(previousMood==null) previousMood=w.Column<double>(p["previousMood"]);
                    var prev=previousMood;
                    double sumR=0;for(int k=0;k<gr.Length;k++) sumR+=gr[k];
                    gr[6]=(r-prev[2*s])*scale-sumR;
                    double sumL=0;for(int k=0;k<gl.Length;k++) sumL+=gl[k];
                    gl[3]=(l-prev[2*s+1])*scale-sumL;
                    prev[2*s]=r;prev[2*s+1]=l;
                }
                gr.CopyTo(gainR,s*11);gl.CopyTo(gainL,s*7);
                double fix=Scalar.OptionalReal(unrestFixTok?[s])??double.NaN;
                if(!double.IsNaN(fix))
                {
                    for(int i=0;i<np;i++){rad[baseG+i]=Math.Max(0,Math.Min(100,fix))/100;loy[baseG+i]=0;}
                    StateShares(w,policeTok,rad,loy,unrest,loyal,turmoilTax,buildMult,pullMult,s,np,heads);
                }
                double after=unrest[s];
                foreach(int c in Crossings)
                    if((before<c)!=(after<c))
                        Record(w,reasons,new JObject {["kind"]="unrest",["actor"]=new JObject {["type"]="state",["id"]=w.Data["states"]["rows"][s]["id"]},
                            ["act"]=after>before?"rise":"fall",["amount"]=after,["because"]=Because(gr)});
            }
            p["origins"]=new JObject();
            if(w.Origins!=null)Array.Clear(w.Origins.Rows,0,w.Origins.Rows.Length);
            for(int s=0;s<ns;s++) tax[s]*=turmoilTax[s];
        }
    }
}
```