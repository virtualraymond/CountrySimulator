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

        // Bound only for one transfer pass. Qualification updates replace the
        // underlying column, so a new pass must bind again after that point.
        internal sealed class Transfers
        {
            readonly NativeWorld world;
            internal readonly double[] Heads,Population,Cash,Education,Literacy,Income,Previous,Fired,Rad,Loy,Qualifications;
            internal readonly Array Wealth,Food;
            internal readonly int Professions;
            internal Transfers(NativeWorld w)
            {
                world=w;
                var h=w.State["households"];
                var p=w.State["pop"];
                var politics=w.State["politics"];
                double[] Read(JToken marker)=>marker is JObject?w.Column<double>(marker):null;
                Heads=Read(h?["heads"]);
                Population=Read(p?["n"]);
                Cash=Read(h?["cash"]);
                Education=Read(p?["E"]);
                Literacy=Read(p?["lit"]);
                Qualifications=Read(p?["qualifications"]);
                Professions=Scalar.OptionalInteger(p?["nP"])??0;
                Income=Read(h?["incE"]);
                Wealth=h?["wl"] is JObject wl?w.Column(wl):null;
                Food=h?["fE"] is JObject food?w.Column(food):null;
                Previous=Read(politics?["headsPrev"]);
                if(Previous!=null)
                {
                    Fired=Read(politics["fired"]);
                    Rad=Read(politics["rad"]);
                    Loy=Read(politics["loy"]);
                }
            }

            internal double Family(int from,int to,double work)
            {
                int i=from*3;
                var n=Population;
                if(!(work>0 && n[i+1]>0))return 0;
                double f=Math.Min(1,work/n[i+1]);
                return Move(from,to,f*n[i],f*n[i+1],.25*f*n[i+2]);
            }

            internal double Move(int from,int to,double young,double workers,double old,bool litOne=false,Action<int,int,double> across=null)
                => MoveGroup(world,this,from,to,young,workers,old,litOne,across);
        }

        static void Qualifications(double[] stock,double[] n,int count,int from,int to,double adults)
        {
            if(stock==null || adults<=0)return;
            double f=adults/n[from*3+1];
            int target=to>=0?to%count:-1;
            for(int j=0;j<count;j++)
            {
                int i=from*count+j;
                if(j==target) stock[i]=Math.Max(0,stock[i]-adults);
                else
                {
                    double moved=stock[i]*f;
                    stock[i]-=moved;
                    if(to>=0)stock[to*count+j]+=moved;
                }
            }
        }

        // Origin fractions are accumulated between unrest updates. Keep them
        // in source order for the same comparisons as the browser's numeric keys.
        internal sealed class OriginBook
        {
            internal sealed class Row
            {
                internal int Count;
                internal int[] Keys;
                internal double[] Values;
                internal Row()
                {
                    Keys=new int[2];
                    Values=new double[2];
                }
                Row(Row source)
                {
                    Count=source.Count;
                    Keys=(int[])source.Keys.Clone();
                    Values=(double[])source.Values.Clone();
                }
                internal int Add(int key,double amount,int at=0)
                {
                    while(at<Count && Keys[at]<key)at++;
                    if(at<Count && Keys[at]==key){Values[at]+=amount;return at+1;}
                    if(Count==Keys.Length)
                    {
                        Array.Resize(ref Keys,Count*2);
                        Array.Resize(ref Values,Count*2);
                    }
                    if(at<Count)
                    {
                        Array.Copy(Keys,at,Keys,at+1,Count-at);
                        Array.Copy(Values,at,Values,at+1,Count-at);
                    }
                    Keys[at]=key;Values[at]=amount;Count++;
                    return at+1;
                }
                internal Row Copy()=>new Row(this);
            }
            internal readonly Row[] Rows;
            internal OriginBook(int groups){Rows=new Row[groups];}
            internal OriginBook Fork()
            {
                var copy=new OriginBook(Rows.Length);
                for(int i=0;i<Rows.Length;i++)copy.Rows[i]=Rows[i]?.Copy();
                return copy;
            }
            internal Row Get(int group,double initial)
            {
                var row=Rows[group];
                if(row!=null)return row;
                row=new Row();
                row.Add(group,initial);
                return Rows[group]=row;
            }
            internal JObject Export()
            {
                var result=new JObject();
                for(int g=0;g<Rows.Length;g++)
                {
                    var row=Rows[g];
                    if(row==null)continue;
                    var fields=new JObject();
                    for(int i=0;i<row.Count;i++)fields[row.Keys[i].ToString()]=row.Values[i];
                    result[g.ToString()]=fields;
                }
                return result;
            }
        }

        public static void EnableOrigins(NativeWorld w)
        {
            if(!(w.State["politics"] is JObject p) || !(p["headsPrev"] is JObject previous))return;
            var book=new OriginBook(w.Column(previous).Length);
            if(p["origins"] is JObject saved)
            {
                foreach(var field in saved.Properties())
                {
                    if(!int.TryParse(field.Name,out int g) || (uint)g>=(uint)book.Rows.Length || !(field.Value is JObject entries))return;
                    var row=book.Rows[g]=new OriginBook.Row();
                    foreach(var pair in entries.Properties())
                    {
                        if(!int.TryParse(pair.Name,out int key) || (uint)key>=(uint)book.Rows.Length)return;
                        row.Add(key,Scalar.Real(pair.Value));
                    }
                }
                p["origins"]=new JObject();
            }
            w.Origins=book;
        }

        static JObject Origin(JToken politics,int g,double initial)
        {
            if (!(politics["origins"] is JObject)) politics["origins"]=new JObject();
            string id=g.ToString();
            return (JObject)(politics["origins"][id]??=new JObject{[id]=initial});
        }

        public static void MoveLivingConditions(NativeWorld w,int from,int to,double count,double source,double dest)
            => MoveLivingConditions(w,new Transfers(w),from,to,count,source,dest);

        static void MoveLivingConditions(NativeWorld w,Transfers pass,int from,int to,double count,double source,double dest)
        {
            if (!(count>0 && source>0)) return;
            double f=Math.Min(1,count/source);
            var inc=pass.Income;
            if(inc!=null)
            {
                double amount=inc[from]*f;
                inc[from]-=amount;
                inc[to]=(dest>0?inc[to]:0)+amount;
            }
            if(dest<=0)
            {
                if(pass.Wealth!=null)Array.Copy(pass.Wealth,from,pass.Wealth,to,1);
                if(pass.Food!=null)Array.Copy(pass.Food,from,pass.Food,to,1);
            }
            var prev=pass.Previous;
            if(prev==null)return;
            if(w.Origins!=null)
            {
                var outgoing=w.Origins.Get(from,prev[from]>0?source:0);
                var incoming=w.Origins.Get(to,prev[to]>0?dest:0);
                // Each key occurs once and both lists are sorted.
                int cursor=0;
                for(int i=0;i<outgoing.Count;i++)
                {
                    double amount=outgoing.Values[i]*f;
                    cursor=incoming.Add(outgoing.Keys[i],amount,cursor);
                    outgoing.Values[i]-=amount;
                }
            }
            else
            {
                var p=w.State["politics"];
                var outgoing=Origin(p,from,prev[from]>0?source:0);
                var incoming=Origin(p,to,prev[to]>0?dest:0);
                foreach(var prop in outgoing.Properties().ToArray())
                {
                    double amount=Scalar.Real(prop.Value)*f;
                    NativeWorld.Put(incoming,prop.Name,(Scalar.OptionalReal(incoming[prop.Name])??0)+amount);
                    NativeWorld.Put(outgoing,prop.Name,Scalar.Real(prop.Value)-amount);
                }
            }
            Blend(pass.Rad);
            Blend(pass.Loy);
            void Blend(double[] a)
            {
                a[to]=(a[to]*dest+a[from]*count)/(dest+count);
                if(count>=source) a[from]=0;
            }
            var fired=pass.Fired;
            double lost=fired[from]*f;
            fired[from]-=lost;
            fired[to]+=lost;
            prev[from]=Math.Max(0,source-count);
            prev[to]=dest+count;
        }

        public static void ResizeMood(NativeWorld w,int g,double before,double after,double added=0)
        {
            ResizeMood(w,null,g,before,after,added);
        }

        internal static void ResizeMood(NativeWorld w,Transfers columns,int g,double before,double after,double added=0)
        {
            var p=w.State["politics"];
            if(p?["headsPrev"]==null) return;
            var prev=columns?.Previous??w.Column<double>(p["headsPrev"]);
            if(prev[g]<=0) return;
            double remaining=Math.Max(0,after-added), f=before>0?remaining/before:0;
            if(w.Origins!=null)
            {
                var row=w.Origins.Get(g,before);
                for(int i=0;i<row.Count;i++)row.Values[i]*=f;
            }
            else
            {
                var origins=Origin(p,g,before);
                foreach(var prop in origins.Properties().ToArray()) NativeWorld.Put(origins,prop.Name,Scalar.Real(prop.Value)*f);
            }
            double share=after>0?remaining/after:0;
            (columns?.Fired??w.Column<double>(p["fired"]))[g]*=f;
            (columns?.Rad??w.Column<double>(p["rad"]))[g]*=share;
            (columns?.Loy??w.Column<double>(p["loy"]))[g]*=share;
            prev[g]=after;
        }

        // Within-state profession changes have no currency conversion. The migration
        // stage supplies the cross-border payment hook for international moves.
        public static double MoveGroup(NativeWorld w,int from,int to,double[] take,bool litOne=false,Action<int,int,double> across=null)
        {
            if(from==to)return 0;
            return new Transfers(w).Move(from,to,take[0],take[1],take[2],litOne,across);
        }

        static double MoveGroup(NativeWorld w,Transfers pass,int from,int to,double young,double workers,double old,bool litOne,Action<int,int,double> across)
        {
            if(from==to)return 0;
            var n=pass.Population;
            int a=from*3,b=to*3,P=pass.Professions;
            young=Math.Max(0,Math.Min(young,n[a]));
            workers=Math.Max(0,Math.Min(workers,n[a+1]));
            old=Math.Max(0,Math.Min(old,n[a+2]));
            double m=young+workers+old;
            if(m<=0) return 0;
            Qualifications(pass.Qualifications,n,P,from,to,workers);
            double source=Total(n,from),dest=Total(n,to);
            MoveLivingConditions(w,pass,from,to,m,source,dest);
            var cash=pass.Cash;
            double amount=cash[from]>0 && source>0?cash[from]*m/source:0;
            if(amount>0)
            {
                bool same=from/P==to/P;
                if(!same)
                {
                    var owners=w.Column(w.State["states"]["nation"]);
                    same=NativeWorld.IntegerAt(owners,from/P)==NativeWorld.IntegerAt(owners,to/P);
                }
                if(same) {cash[from]-=amount;cash[to]+=amount;}
                else (across??throw new InvalidOperationException("Cross-border payment required"))(from,to,amount);
            }
            var lit=pass.Literacy;
            double adults=n[a+1]+n[a+2],other=n[b+1]+n[b+2],moving=workers+old,ls=lit[from];
            double literate=litOne?workers+ls*old:ls*moving;
            if(adults-moving>1e-12) lit[from]=Unit((ls*adults-literate)/(adults-moving));
            if(other+moving>0) lit[to]=Unit((lit[to]*other+literate)/(other+moving));
            var e=pass.Education;
            if(e[from]>0) e[to]=e[to]>0 && dest>0?(e[to]*dest+e[from]*m)/(dest+m):e[from];
            for(int i=0;i<3;i++)
            {
                double moved=i==0?young:i==1?workers:old;
                n[a+i]-=moved; n[b+i]+=moved;
                if(n[a+i]<1e-12) n[a+i]=0;
            }
            if(from/P!=to/P)
            {
                var flow=D(w,"flows","pop");
                flow[from/P*8+4]+=m;
                flow[to/P*8+3]+=m;
            }
            var heads=pass.Heads;
            heads[from]=Total(n,from); heads[to]=Total(n,to);
            return m;
        }

        internal static double TakeOut(NativeWorld w,int g,double child,double work,double old)
        {
            var n=D(w,"pop","n");
            double moved=0;
            if(w.State["pop"]["qualifications"] is JObject q)
                Qualifications(w.Column<double>(q),n,Scalar.Integer(w.State["pop"]["nP"]),g,-1,Math.Min(work,n[g*3+1]));
            for(int i=0;i<3;i++)
            {
                int k=g*3+i;
                double amount=Math.Max(0,Math.Min(i==0?child:i==1?work:old,n[k]));
                if(i==0) child=amount;
                else if(i==1) work=amount;
                else old=amount;
                moved+=amount;
                n[k]-=amount;
                if(n[k]<1e-12) n[k]=0;
            }
            double left=Total(n,g);
            ResizeMood(w,g,left+child+work+old,left);
            D(w,"households","heads")[g]=left;
            return moved;
        }

        static double AddIn(NativeWorld w,int g,double child,double work,double old,double? lit=null)
        {
            var n=D(w,"pop","n");
            double adults=n[g*3+1]+n[g*3+2], arriving=work+old, added=0;
            if(lit.HasValue && adults+arriving>0)
            {
                var l=D(w,"pop","lit");
                l[g]=(l[g]*adults+lit.Value*arriving)/(adults+arriving);
            }
            for(int i=0;i<3;i++) {double amount=Math.Max(0,i==0?child:i==1?work:old); n[g*3+i]+=amount; added+=amount;}
            double total=Total(n,g);
            ResizeMood(w,g,total-added,total,added);
            D(w,"households","heads")[g]=total;
            return child+work+old;
        }
    }
}
