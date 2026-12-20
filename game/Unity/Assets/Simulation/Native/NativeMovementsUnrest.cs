using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMovements
    {
        static readonly string[] Causes="sol_fall below_expected hunger fired events cooled diluted legitimacy movements moves revolution".Split(' ');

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
        static void StateShares(NativeWorld w,int s,int np,double[] heads)
        {
            var p=w.State["politics"];
            var rad=w.Column<double>(p["rad"]);
            var loy=w.Column<double>(p["loy"]);
            double h=0,r=0,l=0;
            for(int g=s*np;g<(s+1)*np;g++)
            {
                double x=heads[g]>0?heads[g]:0;
                h+=x;r+=x*rad[g];l+=x*loy[g];
            }
            if(!(h>0))
            {
                h=np;r=l=0;
                for(int g=s*np;g<(s+1)*np;g++){r+=rad[g];l+=loy[g];}
            }
            double u=w.Column<double>(p["unrest"])[s]=Math.Max(0,Math.Min(100,100*r/h));
            w.Column<double>(p["loyal"])[s]=Math.Max(0,Math.Min(100,100*l/h));
            double Reduce(double x)=>x+(1-x)*At(w,p["policeRelief"],s);
            w.Column<double>(p["turmoilTax"])[s]=u<25?1:Reduce(u<50?.75:u<75?.5:.25);
            w.Column<double>(p["buildMult"])[s]=u<25?1:Reduce(u<50?.67:u<75?.5:.25);
            w.Column<double>(p["pullMult"])[s]=u<25?1:Reduce(u<50?.85:u<75?.75:.5);
        }
        static void EnsureTurmoil(NativeWorld w,int ns,int np)
        {
            var p=w.State["politics"];
            void EnsureFields(string fields,int count,double initial=0)
            {
                foreach(string name in fields.Split(' '))
                    if(!(p[name] is JObject marker) || !(w.Column(marker) is double[] a) || a.Length!=count)
                        p[name]=w.AddColumn(Enumerable.Repeat(initial,count).ToArray());
            }
            EnsureFields("rad loy solPrev headsPrev fired expected",ns*np);
            EnsureFields("loyal unrest revAcc monthHeads",ns);
            EnsureFields("gainR",ns*11);
            EnsureFields("gainL",ns*7);
            EnsureFields("evAcc eventsByHead movementAcc",ns*4);
            EnsureFields("previousMood",ns*2);
            EnsureFields("moodHistory",ns*106);
            EnsureFields("turmoilTax buildMult pullMult",ns,1);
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
            for(int i=0;i<np;i++) h+=heads[state*np+i];
            bool toRad=amount>0,byHead=Scalar.OptionalInteger(p["historyStart"])!=null && p["eventsByHead"] is JObject;
            var acc=w.Column<double>(p[byHead?"eventsByHead":"evAcc"]);
            for(int i=0;i<np;i++)
            {
                int g=state*np+i;
                var (gain,lost)=Push(rad,loy,g,Math.Abs(amount)/100*(fractions!=null&&i<fractions.Length?fractions[i]:1),toRad);
                double weight=byHead?heads[g]:100*(h>0?heads[g]/h:1.0/np);
                acc[state*4+(toRad?0:2)]+=weight*gain;
                acc[state*4+(toRad?3:1)]+=weight*lost;
            }
            StateShares(w,state,np,heads);
        }
        public static void Unrest(NativeWorld w,JArray reasons,JObject scratch)
        {
            var p=w.State["politics"];
            var pin=scratch["politicsPin"];
            var heads=Numbers(w,pin["heads"]);
            var owners=Numbers(w,w.State["states"]["nation"]);
            int ns=owners.Length,np=heads.Length/ns,peasant=Scalar.OptionalInteger(w.Data["professions"]["index"]["cottagers"])??-1;
            EnsureTurmoil(w,ns,np);
            double[] Col(string key)=>w.Column<double>(p[key]);
            var tax=Col("stateTaxMult");
            var standards=new LivingStandards(w);
            var foodFill=new NativeWorld.NumericColumn(w,w.State["households"]?["fE"]);
            var police=Col("policeRelief");
            var gr=new double[11];var gl=new double[7];
            int[] crossings={25,50,75};
            var solPrev=Col("solPrev");
            var headsPrev=Col("headsPrev");
            var fired=Col("fired");
            var unrest=Col("unrest");
            var loyal=Col("loyal");
            var monthHeads=Col("monthHeads");
            var revAcc=Col("revAcc");
            var gainR=Col("gainR");
            var gainL=Col("gainL");
            var turmoilTax=Col("turmoilTax");
            var evAcc=Col("evAcc");
            var eventsByHead=Col("eventsByHead");
            var movementAcc=Col("movementAcc");
            for(int s=0;s<ns;s++)
            {
                police[s]=PoliceRelief(w,(int)owners[s]);
                tax[s]=1;
            }
            foreach(var mod in p["mods"])
                if(Scalar.Text(mod["field"])=="stateTaxMult" && Scalar.Integer(mod["until"])>Scalar.Integer(w.State["week"]) && Scalar.Integer(mod["state"])>=0)
                    tax[Scalar.Integer(mod["state"])]*=Scalar.Real(mod["mult"]);
            var rad=Col("rad");var loy=Col("loy");var prior=(double[])solPrev.Clone();
            var expected=Numbers(w,pin["expected"]);expected.CopyTo(Col("expected"),0);
            var members=Numbers(w,scratch["localSupport"]);
            for(int s=0;s<ns;s++)
            {
                int n=(int)owners[s];
                if(n<0) continue;
                double level=At(w,w.State["socsec"]?["size"],n,2);
                level=level<=0?0:Math.Max(1,Math.Min(5,level));
                int step=Math.Max(0,Math.Min(3,(int)At(w,w.State["nations"]["poorRelief"],n)));
                double relief=step==0?1:Math.Max(0,1-(.2+(step==3?.1:0))*level/2);
                double food=At(w,w.State["health"]?["food"],n)+(step==0?0:level*(step==3?.03:.02));
                double points=At(w,p["legitimacy"],n,50);
                double rate=At(w,p["governance"],n)==4?0:points<50?(points-50)*.0006:points>=75?(points-74)*.0005:0;
                double total=0;
                for(int i=0;i<np;i++) total+=heads[s*np+i];
                double scale=total>0?100/total:0;
                Array.Clear(gr,0,gr.Length);Array.Clear(gl,0,gl.Length);
                double Take(double[] a,int i)
                {
                    double v=a[s*4+i];a[s*4+i]=0;return v;
                }
                monthHeads[s]=total;
                gr[4]=Take(evAcc,0)+Take(eventsByHead,0)*scale;
                gr[5]=-Take(evAcc,1)-Take(eventsByHead,1)*scale;
                gl[1]=Take(evAcc,2)+Take(eventsByHead,2)*scale;
                gl[2]=-Take(evAcc,3)-Take(eventsByHead,3)*scale;
                gr[8]=Take(movementAcc,0)*scale;
                gr[5]-=Take(movementAcc,1)*scale;
                gl[5]=Take(movementAcc,2)*scale;
                gl[2]-=Take(movementAcc,3)*scale;
                gr[10]=-revAcc[s]*scale;revAcc[s]=0;
                double before=unrest[s];
                for(int i=0;i<np;i++)
                {
                    int g=s*np+i;
                    double h=heads[g],wt=total>0?100*h/total:0,hp=headsPrev[g];
                    void Move(int src,double x,bool toRad=true)
                    {
                        var (gain,lost)=Push(rad,loy,g,x,toRad);
                        if(toRad){gr[src]+=wt*gain;gl[2]-=wt*lost;}
                        else {gl[src]+=wt*gain;gr[5]-=wt*lost;}
                    }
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
                        void Compare(int origin,double share)
                        {
                            double d=(sol-prior[origin])*impact*share;
                            if(d<0) Move(origin==g?0:9,-d);
                            if(d>0) Move(origin==g?0:6,d,false);
                        }
                        if(w.Origins?.Rows[g] is NativeMigration.OriginBook.Row row)
                        {
                            for(int kOrigin=0;kOrigin<row.Count;kOrigin++)Compare(row.Keys[kOrigin],row.Values[kOrigin]/h);
                        }
                        else if(w.Origins==null && p["origins"]?[g.ToString()] is JObject origins)
                            foreach(var pair in origins.Properties().OrderBy(x=>int.Parse(x.Name))) Compare(int.Parse(pair.Name),Scalar.Real(pair.Value)/h);
                        else Compare(g,Math.Min(hp/h,1));
                    }
                    solPrev[g]=sol;
                    if(!(h>0)){fired[g]=rad[g]=loy[g]=0;continue;}
                    if(members.Length!=0 && rate!=0)
                    {
                        double share=0;
                        for(int k=0;k<8;k++) share+=members[g*8+k];
                        Move(rate>0?4:7,Math.Abs(rate)*share,rate<0);
                    }
                    double gap=Math.Max(0,expected[g]-sol),cap=.075*gap;
                    if(rad[g]<cap) Move(1,Math.Min(.003*gap,cap-rad[g]));
                    double f=foodFill.At(g,1)+food;
                    if(f<.4)
                    {
                        double t=(Math.Max(0,f)-(f>=.2?.2:0))/.2;
                        double hunger=f<.2?.02+(.008-.02)*t:.008+(.002-.008)*t;
                        double limit=f<.2?.75+(.5-.75)*t:.5+(.15-.5)*t;
                        if(rad[g]<limit) Move(2,Math.Min(hunger,limit-rad[g]));
                    }
                    if(fired[g]>0){Move(3,.1*fired[g]/h*relief);fired[g]=0;}
                }
                StateShares(w,s,np,heads);
                if(Scalar.OptionalInteger(p["historyStart"])!=null)
                {
                    gr[6]=gl[3]=0;
                    double r=unrest[s]*total/100,l=loyal[s]*total/100;
                    var prev=Col("previousMood");
                    gr[6]=(r-prev[2*s])*scale-gr.Aggregate(0d,(a,b)=>a+b);
                    gl[3]=(l-prev[2*s+1])*scale-gl.Aggregate(0d,(a,b)=>a+b);
                    prev[2*s]=r;prev[2*s+1]=l;
                }
                gr.CopyTo(gainR,s*11);gl.CopyTo(gainL,s*7);
                double fix=Scalar.OptionalReal(pin["unrestFix"]?[s])??double.NaN;
                if(!double.IsNaN(fix))
                {
                    for(int i=0;i<np;i++){rad[s*np+i]=Math.Max(0,Math.Min(100,fix))/100;loy[s*np+i]=0;}
                    StateShares(w,s,np,heads);
                }
                double after=unrest[s];
                foreach(int c in crossings)
                    if((before<c)!=(after<c))
                        Record(w,reasons,new JObject {["kind"]="unrest",["actor"]=new JObject {["type"]="state",["id"]=w.Data["states"]["rows"][s]["id"]},
                            ["act"]=after>before?"rise":"fall",["amount"]=after,["because"]=new JArray(Enumerable.Range(0,11)
                                .OrderByDescending(i=>gr[i]).Take(3).Select(i=>Line(Causes[i],gr[i])))});
            }
            p["origins"]=new JObject();
            if(w.Origins!=null)Array.Clear(w.Origins.Rows,0,w.Origins.Rows.Length);
            for(int s=0;s<ns;s++) tax[s]*=turmoilTax[s];
        }
    }
}
