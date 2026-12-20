using System;
using System.Linq;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeDiplomacy
    {
        bool Organized(int n)=>n>=0 && n<N && Scalar.OptionalFlag(tables["nations"][n]["playable"])!=false && Id(n)!="unclaimed";
        (double avg,double top) Field()
        {
            double sum=0,top=0;
            int count=0;
            for(int n=0;n<N;n++) if(Organized(n))
            {
                double p=3*GdpGold(w,n)/1e6;
                sum+=p;top=Math.Max(top,p);count++;
            }
            return (count>0?sum/count:0,top);
        }
        int Earned(int n,(double avg,double top) field,double k=1)
        {
            double p=3*GdpGold(w,n)/1e6;
            bool Meets(double avg,double top) =>
                field.avg>0 && p>=k*avg*field.avg || field.top>0 && p>=k*top*field.top;
            return Meets(5,.75)?7:Meets(2.5,.5)?6:Meets(.6,.15)?4:2;
        }
        public static int RankOf(NativeWorld w,int n)
        {
            var ctx=new NativeDiplomacy(w);
            if(!ctx.Organized(n)) return 0;
            int rank=(int)ctx.Read(ctx.d?["rank"],n);
            return rank>0?rank:ctx.Earned(n,ctx.Field());
        }
        public static void UpdateRanks(NativeWorld w)
        {
            if(!(w.State["diplo"] is JObject d)) return;
            var ctx=new NativeDiplomacy(w);
            int n=ctx.N;
            if(!(d["rank"] is JObject r) || w.Column(r).Length!=n)
            {
                d["rank"]=w.AddColumn(new sbyte[n]);
                d["rankLow"]=w.AddColumn(Enumerable.Repeat(-1,n).ToArray());
            }
            var ranks=w.Column<sbyte>(d["rank"]);
            var low=w.Column<int>(d["rankLow"]);
            var field=ctx.Field();
            for(int i=0;i<n;i++)
            {
                if(!ctx.Organized(i)){ranks[i]=0;low[i]=-1;continue;}
                int e=ctx.Earned(i,field);
                if(e>=ranks[i]){ranks[i]=(sbyte)e;low[i]=-1;continue;}
                if(ctx.Earned(i,field,.9)>=ranks[i]){low[i]=-1;continue;}
                if(low[i]<0) low[i]=ctx.week;
                if(ctx.week-low[i]>=26){ranks[i]=(sbyte)e;low[i]=-1;}
            }
        }
    }
}
