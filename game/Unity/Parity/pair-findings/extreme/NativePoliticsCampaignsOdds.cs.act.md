# NativePoliticsCampaignsOdds.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePoliticsCampaignsOdds.cs`
- JavaScript reference: `core/politics/campaigns.js`
- Model: claude-opus-5-5 (high effort); 11407 tokens in, 15965 out, about $0.36
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

1. **Changes** (largest expected gain first; all estimates are unmeasured)

1. **CampaignMovements: per-movement work hoisted.** *Area: hoisting / repeated parsing.* Each qualifying movement used to repeat, twice, a `LawRow` call, a laws-table lookup, `Scalar.Text` and a `Substring`. Those law-id suffix keys are now computed lazily once per call. The movement-rows table lookup is also hoisted. Expect about 2–4× on this function when many movements exist.

2. **Odds group loop: column lookups hoisted.** *Area: data layout / hoisting.* The loop used to do 16 × (`State["politics"]` → key lookup → `w.Column`). It now resolves the clout and mood columns once and indexes them directly. When either column is not a `JObject`, the original per-element `Read` path is kept. Expect about 1.5–2× on the loop.

3. **Odds patron/conceded checks without LINQ.** *Area: allocations / LINQ.* `Values<int>().Contains(g)` allocated enumerators for every opposing group. The lists are now pre-converted once to `int[]` and searched with a plain loop. This fast path is used only when every element is a plain integer `JValue` (long within int range). Otherwise the original expression runs per group, so conversion exceptions and short-circuiting stay the same. Expect about 1.3× on `Odds` when patrons or concessions exist.

4. **Outlook: recursion replaced by a bottom-up 3×3 table.** *Area: algorithmic.* About 39 recursive calls become 9 evaluations held in scalar locals. The arithmetic expressions are unchanged, including `stall*0` at the boundary. Phases or setbacks outside 0..2 fall back to the original recursion. Expect about 3–4× on `Outlook`.

5. **CampaignGains: `Enumerable.Range().Select().ToArray()` replaced by a direct loop.** *Area: allocations / LINQ.* The `Stance` calls keep the same order and expression. Expect about 1.2× on that path.

6. **MovementRequired: `.Any(lambda)` replaced by a foreach loop.** *Area: allocations / LINQ.* Removes the delegate and enumerator allocations. Small gain.

7. **Odds: `w.State["politics"]` fetched once for lead and legitimacy.** *Area: hoisting.* Small gain.

2. **Risks**

- **Change 2:** in `Odds`, all eight groups' clout and mood values are read before the patron/conceded lookups run. Results only differ if both a column read throws (out-of-range index) and a patron/conceded lookup throws; then a different exception surfaces first. Normal results are identical.
- **Changes 1, 3, 4, 5, 6:** none. Lazy evaluation and fallback paths keep evaluation order, null-conditional short-circuiting and exceptions identical.

3. **Optimised file**

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using static Ledger.Simulation.CampaignFields;

namespace Ledger.Simulation
{
    internal static class CampaignFields
    {
        internal static double Read(NativeWorld w, JToken col, int i, double fallback=0) =>
            col is JObject ? NativeWorld.NumberAt(w.Column(col), i) : fallback;
        internal static void Put(NativeWorld w,JToken col,int i,double value)
        {
            var a=w.Column(col);
            NativeWorld.SetNumber(a, i, value);
        }
        internal static double PVal(NativeWorld w,string key,int i,double fallback=0) =>
            Read(w,w.State["politics"][key],i,fallback);
        internal static string Country(NativeWorld w,int n) => Scalar.Text(w.Data["nations"]["rows"][n]["id"]);
        internal static void Notice(NativeWorld w,JObject alert)
        {
            alert["week"]=w.State["week"];
            ((JArray)w.State["alerts"]).Add(alert);
        }
        internal static string[] Taxes={"head","land","duty","profit","income"};
    }

    public static partial class NativePolitics
    {
        static readonly int[] NoInts=new int[0];

        public static bool WindowOpen(NativeWorld w,int n,int lg) => PVal(w,"window",21*n+lg)>Scalar.Integer(w.State["week"]);
        public static bool ReservesOk(NativeWorld w,int n)
        {
            var s=w.State; var b=s["banks"]; var c=s["central"]; var nat=s["nations"];
            if(!(b is JObject)||!(nat["par"] is JObject))return true;
            double price=Scalar.Real(s["continent"]["bullion"]["silverPrice"]);
            double vault(JToken x)=>Read(w,x["gold"],n)+Read(w,x["silver"],n)*price;
            return vault(b)+(c is JObject&&c["gold"] is JObject?vault(c):0)>=
                (1d/3)*((Read(w,b["deposits"],n)+Read(w,b["hoard"],n))*Read(w,nat["par"],n));
        }
        static double[] CampaignGains(NativeWorld w,int n,JToken lg,int step)
        {
            if(lg.Type==JTokenType.String)
            {
                int t=Array.IndexOf(Taxes,(Scalar.Text(lg)).Substring(4));
                return t<0?new double[8]:w.Data["politicsConstants"]["TAX_STANCE"][t].Values<double>().ToArray();
            }
            int dest=LawRow(w,Scalar.Integer(lg),step),src=LawRow(w,Scalar.Integer(lg),(int)PVal(w,"law",n*21+Scalar.Integer(lg)));
            var r=new double[8];
            for(int g=0;g<8;g++) r[g]=(double)Stance(w,n,g,dest)-Stance(w,n,g,src);
            return r;
        }
        public static double[] CabinetVotes(NativeWorld w,int n,JToken lg,int step)
        {
            var v=CampaignGains(w,n,lg,step);
            int mask=(int)PVal(w,"cabinet",n);
            for(int g=0;g<8;g++) if((mask&(1<<g))==0)v[g]=0;
            return v;
        }
        static string LawKey(NativeWorld w,int group,int k,string name) =>
            (Scalar.Text(w.Data["laws"]["rows"][LawRow(w,group,k)]["id"])).Substring(name.Length+1);
        static (JArray pass,JArray stall) CampaignMovements(NativeWorld w,int n,JToken lg,int step)
        {
            var pass=new JArray(); var stall=new JArray();
            if(lg.Type!=JTokenType.Integer||!(w.State["politics"]["mov"] is JObject mov))return(pass,stall);
            int group=Scalar.Integer(lg),cur=(int)PVal(w,"law",21*n+group);
            string name=Scalar.Text(w.Data["politicsConstants"]["LG_IDS"][group]);
            JToken movRows=null; string stepKey=null,curKey=null;
            foreach(var m in mov["list"])
            {
                if(Scalar.Integer(m["nation"])!=n||Scalar.Real(m["activism"])<.25)continue;
                if(movRows==null)movRows=w.Data["movements"]["rows"];
                var row=movRows[Scalar.Integer(m["type"])];
                var sn=row["stances"]?[name];
                JToken tv=null;
                if(sn!=null){ if(stepKey==null)stepKey=LawKey(w,group,step,name); tv=sn[stepKey]; }
                int vs=Scalar.OptionalInteger(tv)??0;
                tv=null;
                if(sn!=null){ if(curKey==null)curKey=LawKey(w,group,cur,name); tv=sn[curKey]; }
                int vc=Scalar.OptionalInteger(tv)??0;
                int d=vs-vc;
                if(d!=0)(d>0?pass:stall).Add(new JObject{["id"]=m["typeId"],["name"]=row["name"],["value"]=Scalar.Real(m["support"])*Math.Min(1,Math.Abs(d)/2d)});
            }
            return(pass,stall);
        }
        public static string CampaignOpen(NativeWorld w,int n,int lg,int step)
        {
            var gate=CampaignGate(w,n,lg,step);
            return gate??(MovementRequired(w,n,lg,step)?"movement_required":null);
        }
        internal static string CampaignGate(NativeWorld w,int n,int lg,int step)
        {
            int row=LawRow(w,lg,step);
            if(row<0)return "unknown_law";
            if(!LawOpen(w,n,Scalar.Text(w.Data["laws"]["rows"][row]["id"]))||
                (lg==20&&step==3&&Read(w,w.State["nations"]["press"],n)<2))return "gate";
            return lg==9&&step==0&&NativeBlocs.Fx(w,n,"noSchools")>0?"bloc_schools":null;
        }
        public static bool MovementRequired(NativeWorld w,int n,JToken lg,int step)
        {
            if(!(PVal(w,"cabinet",n)!=0&&PVal(w,"legitimacy",n,50)<25&&lg.Type==JTokenType.Integer))return false;
            foreach(var x in CampaignMovements(w,n,lg,step).pass)
                if(Scalar.Real(x["value"])>0)return false;
            return true;
        }

        public static (double win,double checks) Outlook(double pass,double adv,double stall,int phase=0,int setbacks=0)
        {
            double go=pass+adv+stall;
            if(!(go>0))return (0,double.PositiveInfinity);
            if(phase>=3)return(1,0);
            if(setbacks>=3)return(0,0);
            if(phase<0||setbacks<0)
            {
                (double win,double checks) Solve(int p,int s)
                {
                    if(p>=3)return(1,0);
                    if(s>=3)return(0,0);
                    var a=Solve(p+1,s);var b=Solve(p,s+1);
                    return((pass+adv*a.win+stall*b.win)/go,(1+adv*a.checks+stall*b.checks)/go);
                }
                return Solve(phase,setbacks);
            }
            // bottom-up over the 3x3 grid; row p=3 is (1,0), column s=3 is (0,0)
            double aw0=1,aw1=1,aw2=1,ac0=0,ac1=0,ac2=0;
            const double bz=0;
            for(int p=2;p>=phase;p--)
            {
                double w2=(pass+adv*aw2+stall*bz)/go, c2=(1+adv*ac2+stall*bz)/go;
                double w1=(pass+adv*aw1+stall*w2)/go, c1=(1+adv*ac1+stall*c2)/go;
                double w0=(pass+adv*aw0+stall*w1)/go, c0=(1+adv*ac0+stall*c1)/go;
                aw0=w0;aw1=w1;aw2=w2;ac0=c0;ac1=c1;ac2=c2;
            }
            return setbacks==0?(aw0,ac0):setbacks==1?(aw1,ac1):(aw2,ac2);
        }

        // Pre-converts a JArray of plain integers; null when any element needs the generic conversion path.
        static int[] IntsOrNull(JToken t)
        {
            if(!(t is JArray a))return null;
            int cnt=a.Count;
            if(cnt==0)return NoInts;
            var r=new int[cnt];
            for(int i=0;i<cnt;i++)
            {
                if(!(a[i] is JValue v)||v.Type!=JTokenType.Integer||!(v.Value is long l)||l<int.MinValue||l>int.MaxValue)return null;
                r[i]=(int)l;
            }
            return r;
        }
        static bool InList(JToken tok,int[] ints,int g)
        {
            if(ints!=null)
            {
                for(int i=0;i<ints.Length;i++) if(ints[i]==g)return true;
                return false;
            }
            return tok?.Values<int>().Contains(g)==true;
        }

        public static JObject Odds(NativeWorld w,int n,JToken lg,int step,JObject campaign=null)
        {
            var st=CabinetVotes(w,n,lg,step);
            var supG=new double[8];var stallG=new double[8];var stallM=new double[8];
            var conc=new int[8];var pat=new int[8];
            double S=0,sup=0,stall=0;
            var pol=w.State["politics"];
            JToken cloutTok=pol["clout"],moodTok=pol["mood"];
            JToken patronTok=campaign?["patron"],concTok=campaign?["conceded"];
            int[] patronIds=IntsOrNull(patronTok),concIds=IntsOrNull(concTok);
            void Body(int g,double c,double md)
            {
                double weight=Math.Max(-1,Math.Min(1,st[g]/2));
                S+=c*weight*((st[g]>0&&md==1)||(st[g]<0&&md<0)?1.25:1);
                if(st[g]>0)sup+=supG[g]=c*weight*(md==1?1.25:1);
                else if(st[g]<0)
                {
                    if(InList(patronTok,patronIds,g)){pat[g]=1;return;}
                    conc[g]=InList(concTok,concIds,g)?1:0;
                    stallM[g]=md==-2?1.5:md==-1?1:.5;
                    stall+=stallG[g]=c*stallM[g]*(conc[g]!=0?.5:1);
                }
            }
            if(cloutTok is JObject&&moodTok is JObject)
            {
                var ca=w.Column(cloutTok);
                var ma=w.Column(moodTok);
                for(int g=0;g<8;g++)
                {
                    int k=n*8+g;
                    double c=NativeWorld.NumberAt(ca,k);
                    double md=NativeWorld.NumberAt(ma,k);
                    Body(g,c,md);
                }
            }
            else
            {
                for(int g=0;g<8;g++)
                {
                    int k=n*8+g;
                    double c=Read(w,cloutTok,k);
                    double md=Read(w,moodTok,k);
                    Body(g,c,md);
                }
            }
            var mv=CampaignMovements(w,n,lg,step);
            foreach(var x in mv.pass)sup+=Scalar.Real(x["value"]);
            foreach(var x in mv.stall)stall+=Scalar.Real(x["value"]);
            int lead=(int)Read(w,pol["lead"],n,-1);
            bool boost=lead>=0&&st[lead]>0&&Read(w,pol["mood"],n*8+lead)==1;
            bool half=lg.Type==JTokenType.String||WindowOpen(w,n,Scalar.Integer(lg));
            var mods=campaign?["mods"] as JArray??new JArray();
            double legit=Read(w,pol["legitimacy"],n,50),speed=legit>=90?.25:legit>=25&&legit<50?-.25:0,success=0;
            foreach(var m in mods){success+=Scalar.OptionalReal(m["success"])??0;speed+=Scalar.OptionalReal(m["speed"])??0;}
            double duration=14*(half?.5:1)*(boost?.8:1)/Math.Max(.1,1+speed);
            int interval=Math.Max(1,(int)Math.Floor(duration)+(duration-Math.Floor(duration)>=.5?1:0));
            stall=Math.Max(0,Math.Min(.75,stall));
            double pass=.05+.25*Math.Max(0,Math.Min(1,sup)),adv=2*pass,f=1;
            if(success!=0){pass=Math.Max(0,pass+success/3);adv=Math.Max(0,adv+2*success/3);}
            if(pass+adv>1-stall){f=(1-stall)/(pass+adv);pass*=f;adv*=f;}
            var o=Outlook(pass,adv,stall,Scalar.OptionalInteger(campaign?["phase"])??0,Scalar.OptionalInteger(campaign?["setbacks"])??0);
            return new JObject { ["S"]=Math.Max(-1,Math.Min(1,S)), ["interval"]=interval, ["pass"]=pass, ["adv"]=adv,
                ["stall"]=stall, ["debate"]=Math.Max(0,1-pass-adv-stall), ["win"]=o.win, ["W"]=o.checks*interval,
                ["st"]=new JArray(st), ["supG"]=new JArray(supG), ["stallG"]=new JArray(stallG), ["stallM"]=new JArray(stallM),
                ["conc"]=new JArray(conc), ["pat"]=new JArray(pat), ["sup"]=sup, ["f"]=f, ["mods"]=mods, ["mSucc"]=success,
                ["mSpeed"]=speed, ["movP"]=mv.pass, ["movS"]=mv.stall };
        }
    }
}
```