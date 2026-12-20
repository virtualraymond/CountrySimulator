using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class PopulationViews
    {
        readonly List<(int week,float[] heads,float[] wages)> samples = new List<(int,float[],float[])>();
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
            return values[field] = data as double[] ?? data.Cast<object>().Select(Convert.ToDouble).ToArray();
        }

        double Num(JToken o,string key,int i,double fallback=0) =>
            o is JObject && Column(o[key]) is double[] a && i>=0 && i<a.Length ? a[i] : fallback;

        void Bind(NativeWorld w,int n)
        {
            world=w;
            me=n;
            values.Clear();
            var t=NativeData.Tables(w.Data);
            if(t!=tables) {tables=t;recipes=new Recipes(t);}
            np=t.Rows("professions").Count(); ng=t["goods"].Count; ns=t["states"].Count;
            owners=w.Column<int>(w.State["states"]["nation"]);
            own=Enumerable.Range(0,ns).Where(s=>owners[s]==n).ToArray();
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
            foreach(var b in world.State["buildings"])
            {
                if((bool?)b["plot"]==true || (bool?)b["closed"]==true || !(Employment.View(b["emp"]) is JArray emp)) continue;
                var group=(string)tables.Find("buildings",(string)b["type"])?["group"] ?? "";
                if(!System.Text.RegularExpressions.Regex.IsMatch(group,@"^Land\b")) continue;
                int n=owners[(int)b["state"]];
                if(n>=0) foreach(double x in emp) farm[n]+=x;
            }
            return farm.Select((f,n)=>labour[n]>0 ? f/labour[n] : (double?)null).ToArray();
        }

        public void Record(NativeWorld w,int n,JObject scratch,JArray reasons)
        {
            Bind(w,n);
            if(scratch?["hh"] == null || samples.Count>0 && samples.Last().week>week)
            {
                samples.Clear(); years.Clear(); channels.Clear(); purchases=null;
            }
            if(samples.Count>0 && samples.Last().week==week) return;
            purchases=Summarise(scratch?["hh"] as JObject);
            int start=(int?)w.State["startYear"] ?? 1836;
            if(samples.Count==0 || new GameDate(week-1,start).MonthEnd)
            {
                years[new GameDate(week,start).Year]=FarmShares();
                if(years.Count>64) years.Remove(years.First().Key);
            }
            samples.Add((week,Column(H["heads"]).Select(x=>(float)x).ToArray(),Column(L["wage"]).Select(x=>(float)x).ToArray()));
            if(samples.Count>52) samples.RemoveAt(0);
        }

        Dictionary<string,double[]> Summarise(JObject hh)
        {
            if(hh?["got"]==null) return null;
            var data=new Dictionary<string,double[]>();
            int count=tables["nations"].Count*np*ng;
            foreach(var key in new[]{"qty","val","want"}) data[key]=new double[count];
            foreach(var key in new[]{"stapleShort","stapleNeed","stapleGot","stapleOrd","plotEat"}) data[key]=new double[ns];
            data["qtyS"]=new double[ns*ng]; data["stapleShortG"]=new double[ns*np];
            var got=Column(hh["got"]); var want=Column(hh["qG"]); var price=Column(world.State["markets"]["price"]);
            for(int s=0;s<ns;s++) for(int p=0;p<np;p++)
            {
                int i=s*np+p;
                double eat=Num(hh,"eatG",i), ord=Num(hh,"stapleQ",i)+eat;
                double need=Num(hh,"stapleNeed",i), fed=Num(hh,"stapleGot",i);
                data["stapleShort"][s]+=data["stapleShortG"][i]=Math.Max(0,Math.Max(ord,need)-(fed+eat));
                data["stapleNeed"][s]+=need; data["stapleGot"][s]+=fed; data["stapleOrd"][s]+=ord; data["plotEat"][s]+=eat;
                if(owners[s]<0) continue;
                for(int g=0;g<ng;g++)
                {
                    int j=(owners[s]*np+p)*ng+g;
                    double q=got[i*ng+g];
                    if(q>0)
                    {
                        data["qty"][j]+=q; data["val"][j]+=q*price[s*ng+g]; data["qtyS"][s*ng+g]+=q;
                    }
                    if(want?[i*ng+g]>0) data["want"][j]+=want[i*ng+g];
                }
            }
            return data;
        }

        double Living(int i) => Math.Max(0,Math.Min(99,Num(H,"wl",i)+Num(world.State["health"],"solAdd",i)));
        double Jobless(int i) => Math.Max(0,Num(L,"supply",i)-Num(H,"employed",i)-Num(H,"onPlot",i));
        string StateName(int s) => (string)(tables["states"][s]["name"] ?? tables["states"][s]["id"]);

        internal void ReadCore(NativeWorld w,int n,string panel,JObject view)
        {
            if(panel!="workforce" && panel!="population" && panel?.StartsWith("population|",StringComparison.Ordinal)!=true) return;
            Bind(w,n);
            if(panel=="workforce") {view["workforce"]=Workforce(); return;}
            view["report"]=Report(panel);
            double jobs=own.Sum(s=>Num(H,"labour",s));
            view["unemployment"]=jobs>0 ? own.Sum(s=>Num(H,"jobless",s))/jobs : 0;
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
