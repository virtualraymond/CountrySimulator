using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMigration
    {
        static double[] D(NativeWorld w, string section, string key) => w.Column<double>(w.State[section][key]);
        static double Total(double[] n, int g) => n[g*3]+n[g*3+1]+n[g*3+2];
        static double Unit(double value) => Math.Min(1,Math.Max(0,value));

        public static double[] FamilyTake(NativeWorld w, int g, double work, double oldShare=.25)
        {
            var n=D(w,"pop","n");
            int i=g*3;
            if (!(work>0 && n[i+1]>0)) return new double[3];
            double f=Math.Min(1,work/n[i+1]);
            return new[]{f*n[i],f*n[i+1],oldShare*f*n[i+2]};
        }

        static void Qualifications(NativeWorld w,int from,int to,double adults)
        {
            var p=w.State["pop"];
            if (p["qualifications"]==null || adults<=0) return;
            int count=(int)p["nP"];
            var stock=w.Column<double>(p["qualifications"]);
            double f=adults/D(w,"pop","n")[from*3+1];
            for(int j=0;j<count;j++)
            {
                int i=from*count+j;
                if (to>=0 && j==to%count) stock[i]=Math.Max(0,stock[i]-adults);
                else
                {
                    double moved=stock[i]*f;
                    stock[i]-=moved;
                    if(to>=0) stock[to*count+j]+=moved;
                }
            }
        }

        static JObject Origin(JToken politics,int g,double initial)
        {
            if (!(politics["origins"] is JObject)) politics["origins"]=new JObject();
            string id=g.ToString();
            return (JObject)(politics["origins"][id]??=new JObject{[id]=initial});
        }

        public static void MoveLivingConditions(NativeWorld w,int from,int to,double count,double source,double dest)
        {
            if (!(count>0 && source>0)) return;
            double f=Math.Min(1,count/source);
            var h=w.State["households"];
            if(h["incE"]!=null)
            {
                var inc=w.Column<double>(h["incE"]);
                double amount=inc[from]*f;
                inc[from]-=amount;
                inc[to]=(dest>0?inc[to]:0)+amount;
            }
            if(dest<=0)
                foreach(string key in new[]{"wl","fE"})
                    if(h[key]!=null) Array.Copy(w.Column(h[key]),from,w.Column(h[key]),to,1);
            var p=w.State["politics"];
            if(p?["headsPrev"]==null) return;
            var prev=w.Column<double>(p["headsPrev"]);
            var outgoing=Origin(p,from,prev[from]>0?source:0);
            var incoming=Origin(p,to,prev[to]>0?dest:0);
            foreach(var prop in outgoing.Properties().ToArray())
            {
                double amount=(double)prop.Value*f;
                if(incoming[prop.Name] is JValue previous) previous.Value=(double)previous+amount;
                else incoming[prop.Name]=amount;
                ((JValue)prop.Value).Value=(double)prop.Value-amount;
            }
            foreach(string key in new[]{"rad","loy"})
            {
                var a=w.Column<double>(p[key]);
                a[to]=(a[to]*dest+a[from]*count)/(dest+count);
                if(count>=source) a[from]=0;
            }
            var fired=w.Column<double>(p["fired"]);
            double lost=fired[from]*f;
            fired[from]-=lost;
            fired[to]+=lost;
            prev[from]=Math.Max(0,source-count);
            prev[to]=dest+count;
        }

        public static void ResizeMood(NativeWorld w,int g,double before,double after,double added=0)
        {
            var p=w.State["politics"];
            if(p?["headsPrev"]==null) return;
            var prev=w.Column<double>(p["headsPrev"]);
            if(prev[g]<=0) return;
            double remaining=Math.Max(0,after-added), f=before>0?remaining/before:0;
            foreach(var prop in Origin(p,g,before).Properties().ToArray()) ((JValue)prop.Value).Value=(double)prop.Value*f;
            w.Column<double>(p["fired"])[g]*=f;
            foreach(string key in new[]{"rad","loy"}) w.Column<double>(p[key])[g]*=after>0?remaining/after:0;
            prev[g]=after;
        }

        // Within-state profession changes have no currency conversion. The migration
        // stage supplies the cross-border payment hook for international moves.
        public static double MoveGroup(NativeWorld w,int from,int to,double[] take,bool litOne=false,Action<int,int,double> across=null)
        {
            if(from==to) return 0;
            var n=D(w,"pop","n");
            int a=from*3,b=to*3,P=(int)w.State["pop"]["nP"];
            var t=new double[3];
            for(int i=0;i<3;i++) t[i]=Math.Max(0,Math.Min(take[i],n[a+i]));
            double m=t[0]+t[1]+t[2];
            if(m<=0) return 0;
            Qualifications(w,from,to,t[1]);
            double source=Total(n,from),dest=Total(n,to);
            MoveLivingConditions(w,from,to,m,source,dest);
            var cash=D(w,"households","cash");
            double amount=cash[from]>0 && source>0?cash[from]*m/source:0;
            if(amount>0)
            {
                var owners=w.Column(w.State["states"]["nation"]);
                if(Equals(owners.GetValue(from/P),owners.GetValue(to/P))) {cash[from]-=amount;cash[to]+=amount;}
                else (across??throw new InvalidOperationException("Cross-border payment required"))(from,to,amount);
            }
            var lit=D(w,"pop","lit");
            double adults=n[a+1]+n[a+2],other=n[b+1]+n[b+2],moving=t[1]+t[2],ls=lit[from];
            double literate=litOne?t[1]+ls*t[2]:ls*moving;
            if(adults-moving>1e-12) lit[from]=Unit((ls*adults-literate)/(adults-moving));
            if(other+moving>0) lit[to]=Unit((lit[to]*other+literate)/(other+moving));
            var e=D(w,"pop","E");
            if(e[from]>0) e[to]=e[to]>0 && dest>0?(e[to]*dest+e[from]*m)/(dest+m):e[from];
            for(int i=0;i<3;i++)
            {
                n[a+i]-=t[i]; n[b+i]+=t[i];
                if(n[a+i]<1e-12) n[a+i]=0;
            }
            if(from/P!=to/P)
            {
                var flow=D(w,"flows","pop");
                flow[from/P*8+4]+=m;
                flow[to/P*8+3]+=m;
            }
            var heads=D(w,"households","heads");
            heads[from]=Total(n,from); heads[to]=Total(n,to);
            return m;
        }

        public static double[] TakeOut(NativeWorld w,int g,double[] take)
        {
            var n=D(w,"pop","n");
            var t=new double[3];
            Qualifications(w,g,-1,Math.Min(take[1],n[g*3+1]));
            for(int i=0;i<3;i++)
            {
                int k=g*3+i;
                t[i]=Math.Max(0,Math.Min(take[i],n[k]));
                n[k]-=t[i];
                if(n[k]<1e-12) n[k]=0;
            }
            double left=Total(n,g);
            ResizeMood(w,g,left+t[0]+t[1]+t[2],left);
            D(w,"households","heads")[g]=left;
            return t;
        }

        public static double AddIn(NativeWorld w,int g,double[] add,double? lit=null)
        {
            var n=D(w,"pop","n");
            double adults=n[g*3+1]+n[g*3+2], arriving=add[1]+add[2], added=0;
            if(lit.HasValue && adults+arriving>0)
            {
                var l=D(w,"pop","lit");
                l[g]=(l[g]*adults+lit.Value*arriving)/(adults+arriving);
            }
            for(int i=0;i<3;i++) {double amount=Math.Max(0,add[i]); n[g*3+i]+=amount; added+=amount;}
            double total=Total(n,g);
            ResizeMood(w,g,total-added,total,added);
            D(w,"households","heads")[g]=total;
            return add[0]+add[1]+add[2];
        }
    }
}
