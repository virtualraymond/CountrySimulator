using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class PopulationViews
    {
        readonly Queue<(int week,float[] heads,float[] wages)> samples = new Queue<(int,float[],float[])>(52);
        int lastWeek;
        double[] strength;
        int strengthNation=-1;
        double[][] stateStrength;
        int stateStrengthNation=-1;
        HashSet<string> farms;
        readonly SortedDictionary<int,double?[]> years = new SortedDictionary<int,double?[]>();
        readonly Dictionary<int,Queue<(int week,double price)>> channels = new Dictionary<int,Queue<(int,double)>>();
        Dictionary<string,double[]> purchases;
        public Dictionary<string,double[]> Purchases => purchases;
        NativeWorld world;
        GameTables tables;
        Recipes recipes;
        int[] owners, own;
        int me, week, np, ng, ns;
        JToken H,L,Pop;
        readonly Dictionary<JToken,double[]> values = new Dictionary<JToken,double[]>();

        double[] Column(JToken field)
        {
            if(field == null || field.Type == JTokenType.Null) return null;
            if(values.TryGetValue(field,out var numbers)) return numbers;
            if(field is JArray a) return values[field] = a.ToObject<double[]>();
            var data = world.Column(field);
            return values[field] = NativeWorld.Numbers(data);
        }

        double Num(JToken o,string key,int i,double fallback=0) =>
            o is JObject && Column(o[key]) is double[] a && i>=0 && i<a.Length ? a[i] : fallback;

        void Bind(NativeWorld w,int n)
        {
            world=w;
            me=n;
            values.Clear();
            var t=NativeData.Tables(w.Data);
            if(t!=tables) {tables=t;recipes=Recipes.Shared(t);farms=null;}
            np=t.Rows("professions").Count(); ng=t["goods"].Count; ns=t["states"].Count;
            owners=w.Column<int>(w.State["states"]["nation"]);
            H=w.State["households"]; L=w.State["labour"]; Pop=w.State["pop"] as JObject;
            week=(int)w.State["week"];
        }

        double?[] FarmShares()
        {
            var labour=new double[tables["nations"].Count];
            var farm=new double[labour.Length];
            for(int s=0;s<ns;s++) if(owners[s]>=0)
            {
                labour[owners[s]]+=Math.Max(0,Num(H,"labour",s));
                farm[owners[s]]+=Num(H,"onPlotS",s);
            }
            if(farms==null)
            {
                farms=new HashSet<string>(StringComparer.Ordinal);
                foreach(var type in tables.Rows("buildings"))
                    if(System.Text.RegularExpressions.Regex.IsMatch(Scalar.Text(type["group"])??"", @"^Land\b"))
                        farms.Add(Scalar.Text(type["id"]));
            }
            foreach(var b in world.State["buildings"])
            {
                if(BuildingMetrics.Plot(b) || !farms.Contains(BuildingMetrics.KindOf(b)) ||
                    Scalar.OptionalFlag(b["closed"])==true || !(b["emp"] is JArray emp))continue;
                int n=owners[BuildingMetrics.StateOf(b)];
                if(n>=0)for(int i=0,size=Employment.Count(emp);i<size;i++)farm[n]+=Employment.At(emp,i);
            }
            return farm.Select((f,n)=>labour[n]>0 ? f/labour[n] : (double?)null).ToArray();
        }

        public void Record(NativeWorld w,int n,JObject scratch,JArray reasons)
        {
            Bind(w,n);
            if(scratch?["hh"]==null||lastWeek>week||stateStrengthNation!=n)stateStrength=null;
            // Local clout is published independently of the national totals. Never apportion the latter.
            var local=scratch?["politicsWSPG"];
            if(local!=null&&local.Type!=JTokenType.Null)
            {
                var source=local is JArray rows?rows.ToObject<double[]>():w.Column<double>(local);
                if(source.Length!=ns*np*8)stateStrength=null;
                else
                {
                    stateStrengthNation=n;
                    stateStrength??=new double[ns][];
                    for(int s=0;s<ns;s++)
                    {
                        if(owners[s]!=n){stateStrength[s]=null;continue;}
                        var totals=stateStrength[s]??=new double[np];
                        for(int p=0;p<np;p++)
                        {
                            int offset=(s*np+p)*8;
                            double total=0;
                            for(int g=0;g<8;g++)total+=source[offset+g];
                            totals[p]=total;
                        }
                    }
                }
            }
            else if(stateStrength!=null)
                for(int s=0;s<ns;s++)if(owners[s]!=n)stateStrength[s]=null;
            if(scratch?["hh"]==null||lastWeek>week||strengthNation!=n)strength=null;
            // The clout pass publishes nation × profession × interest group only on political updates.
            // Keep the player's totals, never the scratch array or a new save field.
            if(scratch?["politicsWPG"] is JToken weights&&weights.Type!=JTokenType.Null)
            {
                var source=weights is JArray array?array.ToObject<double[]>():w.Column<double>(weights);
                if(source.Length!=tables["nations"].Count*np*8)throw new InvalidOperationException("Unexpected political strength dimensions");
                if(strength==null||strength.Length!=np)strength=new double[np];
                for(int p=0;p<np;p++)
                {
                    int offset=(n*np+p)*8;
                    double total=0;
                    for(int g=0;g<8;g++)total+=source[offset+g];
                    strength[p]=total;
                }
                strengthNation=n;
            }
            if(scratch?["hh"] == null || samples.Count>0 && lastWeek>week)
            {
                samples.Clear(); years.Clear(); channels.Clear(); purchases=null;
            }
            if(samples.Count>0 && lastWeek==week) return;
            purchases=Summarise(scratch?["hh"] as JObject);
            int start=(int?)w.State["startYear"] ?? 1836;
            if(samples.Count==0 || new GameDate(week-1,start).MonthEnd)
            {
                years[new GameDate(week,start).Year]=FarmShares();
                if(years.Count>64) years.Remove(years.First().Key);
            }
            var slot=samples.Count==52?samples.Dequeue():default;
            static float[] Copy(double[] source,float[] target)
            {
                if(target==null || target.Length!=source.Length) target=new float[source.Length];
                for(int i=0;i<source.Length;i++) target[i]=(float)source[i];
                return target;
            }
            samples.Enqueue((week,Copy(Column(H["heads"]),slot.heads),Copy(Column(L["wage"]),slot.wages)));
            lastWeek=week;
        }

        Dictionary<string,double[]> Summarise(JObject hh)
        {
            if(hh?["got"]==null) return null;
            // Campaign panels read only the latest summary. Standalone readers
            // can retain earlier snapshots and therefore get independent arrays.
            var data=world.LiveAccounts && purchases!=null?purchases:new Dictionary<string,double[]>(10);
            void Reset(string key,int size)
            {
                if(!data.TryGetValue(key,out var row) || row.Length!=size)data[key]=new double[size];
                else Array.Clear(row,0,size);
            }
            int count=tables["nations"].Count*np*ng;
            Reset("qty",count); Reset("val",count); Reset("want",count);
            Reset("stapleShort",ns); Reset("stapleNeed",ns); Reset("stapleGot",ns);
            Reset("stapleOrd",ns); Reset("plotEat",ns);
            Reset("qtyS",ns*ng); Reset("stapleShortG",ns*np);
            var got=Column(hh["got"]); var want=Column(hh["qG"]); var price=Column(world.State["markets"]["price"]);
            var eatG=Column(hh["eatG"]); var stapleQ=Column(hh["stapleQ"]);
            var stapleNeed=Column(hh["stapleNeed"]); var stapleGot=Column(hh["stapleGot"]);
            var shortState=data["stapleShort"]; var shortGroup=data["stapleShortG"];
            var needed=data["stapleNeed"]; var eaten=data["plotEat"];
            var received=data["stapleGot"]; var ordered=data["stapleOrd"];
            var qty=data["qty"];var val=data["val"];var stateQty=data["qtyS"];var wanted=data["want"];
            static double At(double[] values,int i)=>values!=null && i<values.Length ? values[i] : 0;
            for(int s=0;s<ns;s++) for(int p=0;p<np;p++)
            {
                int i=s*np+p;
                double eat=At(eatG,i),ord=At(stapleQ,i)+eat;
                double need=At(stapleNeed,i),fed=At(stapleGot,i);
                shortState[s]+=shortGroup[i]=Math.Max(0,Math.Max(ord,need)-(fed+eat));
                needed[s]+=need; received[s]+=fed; ordered[s]+=ord; eaten[s]+=eat;
                if(owners[s]<0)continue;
                int origin=i*ng,destination=(owners[s]*np+p)*ng,local=s*ng;
                for(int g=0;g<ng;g++)
                {
                    double q=got[origin+g];
                    if(q>0)
                    {
                        qty[destination+g]+=q;
                        val[destination+g]+=q*price[local+g];
                        stateQty[local+g]+=q;
                    }
                    if(want?[origin+g]>0)wanted[destination+g]+=want[origin+g];
                }
            }
            return data;
        }

        double Living(int i) => Math.Max(0,Math.Min(99,Num(H,"wl",i)+Num(world.State["health"],"solAdd",i)));
        double Jobless(int i) => Math.Max(0,Num(L,"supply",i)-Num(H,"employed",i)-Num(H,"onPlot",i));
        string StateName(int s) => (string)(tables["states"][s]["name"] ?? tables["states"][s]["id"]);

        internal void ReadCore(NativeWorld w,int n,string panel,JObject view,bool omitHouseholds=false)
        {
            if(panel!="workforce" && panel!="population" && panel?.StartsWith("population|",StringComparison.Ordinal)!=true) return;
            Bind(w,n);
            own=Enumerable.Range(0,ns).Where(s=>owners[s]==n).ToArray();
            if(panel=="workforce") {view["workforce"]=Workforce(); return;}
            view["report"]=Report(panel);
            double jobs=own.Sum(s=>Num(H,"labour",s));
            view["unemployment"]=jobs>0 ? own.Sum(s=>Num(H,"jobless",s))/jobs : 0;
            // The plain Population screen uses the report rows, not the parallel per-profession ledger.
            if(omitHouseholds && panel=="population")return;
            view["households"]=new JArray(own.Select(s=>new JArray(Enumerable.Range(0,np).Select(p=>{
                int g=s*np+p;
                var x=JObject.FromObject(new {heads=Num(H,"heads",g),employed=Num(H,"employed",g),plots=Num(H,"onPlot",g),
                    unemployed=Num(L,"wp",p)>0 ? Jobless(g) : 0,vacancies=Num(L,"vacant",g),wage=Num(L,"wage",g),
                    living=Living(g),food=Num(H,"foodFill",g),cash=Num(H,"cash",g)});
                if(Pop?["lit"]!=null) x["literacy"]=Num(Pop,"lit",g);
                return x;
            }))));
        }
    }
}
