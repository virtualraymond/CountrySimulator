# NativeMigrationMoves.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeMigrationMoves.cs`
- JavaScript reference: `core/pop/migration.js`
- Model: claude-opus-5-5 (high effort); 15278 tokens in, 16586 out, about $0.39
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

There is little to gain in this file on its own. Its cost comes from binding columns through `JToken` lookups and `NativeWorld.Column` calls, and from allocations on the JSON fallback path. The structural fixes need other files (see Risks). The safe changes, largest expected gain first:

1. **Hoisting / caching: `states.nation` and `flows.pop` bound once per `Transfers` pass, lazily.** `MoveGroup` used to repeat 4–6 JSON lookups and 1–2 `Column` calls on every move. Each column is now read at the same point it was first read before, then reused. Gain applies only to multi-move passes (`Transfers.Family`/`Move` from other files). Estimate (unmeasured): about 1.2–1.5x on the `MoveGroup` body for those callers, roughly 0 for the public single-move `MoveGroup`.
2. **Allocations: cached decimal id strings.** `Origin`, `Export` and the JSON fallback in `ResizeMood`/`MoveLivingConditions` no longer allocate a new string through `int.ToString()` on each call. `Id()` returns identical strings, and negative values still go through `ToString()`. Estimate (unmeasured): about 1.1–1.3x on the JSON-origins fallback path, and about half the allocations in `Export`.
3. **Data access: `Origin()` looks up the `politics["origins"]` container once instead of up to three times.** Estimate (unmeasured): about 1.05–1.1x on the fallback path.
4. **Hot path: in the `MoveLivingConditions` JSON fallback, each property value is parsed once when the two rows are distinct objects.** When they are the same object (only possible if the public overload is called with `from==to`), it keeps the original two reads. Estimate (unmeasured): about 1.05x on that path.
5. **Hot path: `Blend` inlined, population loop unrolled, `to*count` hoisted in `Qualifications`.** The arithmetic and the write and exception order are unchanged. Estimate (unmeasured): 2–5% on `MoveGroup`.
6. **Data access: `TakeOut`/`AddIn` reuse the `pop` token instead of re-walking `State["pop"]`.** Estimate (unmeasured): about 1–3%.

## Risks

- **Change 1:** if something inside one pass swaps the `flows.pop` or `states.nation` column for a new array, the cached reference would go stale. One example is the `across` payment callback.
  - This is the same contract the pass already relies on for cash, population and the other columns it caches.
  - The public `MoveGroup` builds a fresh pass per call, so it is unaffected.
- **Not done (would change error behaviour):** checking for an empty clamped move before binding `Transfers` in the public `MoveGroup`. It would skip about 13 lookups per empty move. However, on a malformed save it would suppress exceptions the original throws, for example from `nP` or the households and politics markers.
- **Not done (needs other files):**
  - Caching `Transfers` across public `MoveGroup` calls. This needs `NativeWorld.Column` to expose a version or invalidation signal.
  - Passing one pass object through `run` from the migration stage. That would remove per-move rebinding entirely and is likely the largest real gain, probably 2–5x on move application.
  - Making `ResizeMood` callers in `TakeOut`/`AddIn` share bound columns. That needs a pass object owned by the callers.

## Optimised file

```csharp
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

        // Decimal ids for group and origin keys (same text as int.ToString()).
        static string[] ids=Array.Empty<string>();
        static readonly object idLock=new object();
        static string Id(int g)
        {
            var a=ids;
            if((uint)g<(uint)a.Length)return a[g];
            if(g<0)return g.ToString();
            return GrowIds(g);
        }
        static string GrowIds(int g)
        {
            lock(idLock)
            {
                var a=ids;
                if(g<a.Length)return a[g];
                int size=Math.Max(64,Math.Max(g+1,a.Length*2));
                var next=new string[size];
                Array.Copy(a,next,a.Length);
                for(int i=a.Length;i<size;i++)next[i]=i.ToString();
                ids=next;
                return next[g];
            }
        }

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
            Array owners;
            double[] flows;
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

            // Bound on first use within the pass (same point as before), then reused.
            internal Array Owners()=>owners??=world.Column(world.State["states"]["nation"]);
            internal double[] Flows()=>flows??=D(world,"flows","pop");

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
            int src=from*count,dst=to*count;
            for(int j=0;j<count;j++)
            {
                int i=src+j;
                if(j==target) stock[i]=Math.Max(0,stock[i]-adults);
                else
                {
                    double moved=stock[i]*f;
                    stock[i]-=moved;
                    if(to>=0)stock[dst+j]+=moved;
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
                    var keys=row.Keys;
                    var values=row.Values;
                    for(int i=0;i<row.Count;i++)fields[Id(keys[i])]=values[i];
                    result[Id(g)]=fields;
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
            if (!(politics["origins"] is JObject origins))
            {
                origins=new JObject();
                politics["origins"]=origins;
            }
            string id=Id(g);
            return (JObject)(origins[id]??=new JObject{[id]=initial});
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
                var props=outgoing.Properties().ToArray();
                if(!ReferenceEquals(outgoing,incoming))
                {
                    for(int k=0;k<props.Length;k++)
                    {
                        var prop=props[k];
                        string name=prop.Name;
                        double value=Scalar.Real(prop.Value);
                        double amount=value*f;
                        NativeWorld.Put(incoming,name,(Scalar.OptionalReal(incoming[name])??0)+amount);
                        NativeWorld.Put(outgoing,name,value-amount);
                    }
                }
                else
                {
                    for(int k=0;k<props.Length;k++)
                    {
                        var prop=props[k];
                        double amount=Scalar.Real(prop.Value)*f;
                        NativeWorld.Put(incoming,prop.Name,(Scalar.OptionalReal(incoming[prop.Name])??0)+amount);
                        NativeWorld.Put(outgoing,prop.Name,Scalar.Real(prop.Value)-amount);
                    }
                }
            }
            double total=dest+count;
            bool all=count>=source;
            var rad=pass.Rad;
            rad[to]=(rad[to]*dest+rad[from]*count)/total;
            if(all) rad[from]=0;
            var loy=pass.Loy;
            loy[to]=(loy[to]*dest+loy[from]*count)/total;
            if(all) loy[from]=0;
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
                var values=row.Values;
                for(int i=0;i<row.Count;i++)values[i]*=f;
            }
            else
            {
                var origins=Origin(p,g,before);
                var props=origins.Properties().ToArray();
                for(int k=0;k<props.Length;k++)
                {
                    var prop=props[k];
                    NativeWorld.Put(origins,prop.Name,Scalar.Real(prop.Value)*f);
                }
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
                    var owners=pass.Owners();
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
            n[a]-=young; n[b]+=young;
            if(n[a]<1e-12) n[a]=0;
            n[a+1]-=workers; n[b+1]+=workers;
            if(n[a+1]<1e-12) n[a+1]=0;
            n[a+2]-=old; n[b+2]+=old;
            if(n[a+2]<1e-12) n[a+2]=0;
            int sf=from/P,st=to/P;
            if(sf!=st)
            {
                var flow=pass.Flows();
                flow[sf*8+4]+=m;
                flow[st*8+3]+=m;
            }
            var heads=pass.Heads;
            heads[from]=Total(n,from); heads[to]=Total(n,to);
            return m;
        }

        public static double[] TakeOut(NativeWorld w,int g,double[] take)
        {
            var pop=w.State["pop"];
            var n=w.Column<double>(pop["n"]);
            var t=new double[3];
            if(pop["qualifications"] is JObject q)
                Qualifications(w.Column<double>(q),n,Scalar.Integer(pop["nP"]),g,-1,Math.Min(take[1],n[g*3+1]));
            int k=g*3;
            for(int i=0;i<3;i++,k++)
            {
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
            var pop=w.State["pop"];
            var n=w.Column<double>(pop["n"]);
            int o=g*3;
            double adults=n[o+1]+n[o+2], arriving=add[1]+add[2], added=0;
            if(lit.HasValue && adults+arriving>0)
            {
                var l=w.Column<double>(pop["lit"]);
                l[g]=(l[g]*adults+lit.Value*arriving)/(adults+arriving);
            }
            for(int i=0;i<3;i++) {double amount=Math.Max(0,add[i]); n[o+i]+=amount; added+=amount;}
            double total=Total(n,g);
            ResizeMood(w,g,total-added,total,added);
            D(w,"households","heads")[g]=total;
            return add[0]+add[1]+add[2];
        }
    }
}
```