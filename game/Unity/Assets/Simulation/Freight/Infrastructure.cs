using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // One infrastructure number and one fee per state. Goods leaving and goods
    // entering use it; states in between are not used.
    internal sealed class Infrastructure
    {
        internal const double Fee=.24, PerInfra=1, Rise=.5, Fall=.25;
        // Victoria 3: each motorcar households buy adds this much, and as much again with paved roads.
        const double PerCar=.25;
        internal double[] Basic,Rail,Port;   // supply by source
        internal double[] Supply,Used;       // bulk units a week
        internal double[] Half;              // this week's fee per bulk at this state
        internal double[] Rest;              // where that fee settles: Fee/2 of gold in the owner's money
        internal double[] Refused;           // best earnings per bulk turned away

        internal static double BasicFor(double people,bool coastal,bool capital,bool townPlanning)
        {
            double rate=townPlanning ? 3 : 2;
            double limit=40+(coastal?10:0)+(capital?20:0)+(townPlanning?20:0);
            return 3+Math.Min(limit,rate*people/100000)*(1+(coastal?.05:0)+(capital?.10:0));
        }

        static Infrastructure Make(int states) => new Infrastructure { Basic=new double[states],Rail=new double[states],
            Port=new double[states],Supply=new double[states],Used=new double[states],Half=new double[states],
            Rest=new double[states],Refused=new double[states] };

        // The weekly planner's own numbers, kept on its world.
        internal static Infrastructure Read(NativeWorld w)
        {
            int states=Scalar.Integer(w.State["dims"]["nStates"]);
            if(w.Infra==null || w.Infra.Basic.Length!=states)w.Infra=Make(states);
            Fill(w,w.Infra);
            return w.Infra;
        }

        static void Fill(NativeWorld w,Infrastructure infra)
        {
            var t=NativeData.Tables(w.Data);
            var s=w.State;
            int S=Scalar.Integer(s["dims"]["nStates"]), N=Scalar.Integer(s["dims"]["nNations"]);
            Array.Clear(infra.Rail,0,S); Array.Clear(infra.Port,0,S);
            Array.Clear(infra.Used,0,S); Array.Clear(infra.Refused,0,S);
            var owner=w.Column<int>(s["states"]["nation"]);
            var people=w.Column<double>(s["households"]["pop"]);
            int ages=people.Length/S;
            var tech=s["nations"]["tech"] is JObject known ? w.Column(known) : null;
            int planning=t.Has("techs") ? t["techs"].IndexOf("S-AD8") : -1;
            var cars=s["infra"]?["autos"] is JObject bought ? w.Column<double>(bought) : null;
            int lorries=t.Has("techs") ? t["techs"].IndexOf("T-24") : -1;
            bool Knows(int nation,int id) => id>=0 && tech!=null &&
                Convert.ToDouble(tech.GetValue(nation*t["techs"].Count+id))==1;
            var capital=new int[N];
            for(int n=0;n<N;n++)capital[n]=t["states"].IndexOf((string)t["nations"][n]["capital"]??"");
            for(int i=0;i<S;i++)
            {
                double pop=0;
                // Household population is counted in thousands.
                for(int k=i*ages;k<(i+1)*ages;k++)pop+=people[k]*1000;
                var zone=t["states"][i]["seaZone"];
                int n=owner[i];
                bool owned=(uint)n<(uint)N;
                infra.Basic[i]=BasicFor(pop,zone!=null && zone.Type!=JTokenType.Null,owned && capital[n]==i,
                    owned && Knows(n,planning));
                // Last week's household motorcars, outside the population limit and percentages.
                if(cars!=null && i<cars.Length)infra.Basic[i]+=cars[i]*(owned && Knows(n,lorries) ? 2*PerCar : PerCar);
            }
            var perLevel=Levels(t);
            var bonus=NativeCarriers.RailBonus(w,N);
            var transport=NativeCarriers.Transport(w);
            foreach(var (state,b) in transport.Ports)
                infra.Port[state]+=NativeCarriers.Open(b)*PerLevel(perLevel,b,"port");
            foreach(var (state,b) in transport.Railways)
            {
                int n=owner[state];
                infra.Rail[state]+=NativeCarriers.Open(b)*PerLevel(perLevel,b,"railway")*(1+((uint)n<(uint)N ? bonus[n] : 0));
            }
            var saved=s["infra"]?["half"] is JObject h ? w.Column<double>(h) : null;
            var par=Par(w);
            for(int i=0;i<S;i++)
            {
                infra.Basic[i]*=PerInfra; infra.Rail[i]*=PerInfra; infra.Port[i]*=PerInfra;
                infra.Supply[i]=infra.Basic[i]+infra.Rail[i]+infra.Port[i];
                double local=Local(par,owner[i]);
                infra.Rest[i]=Fee/2*local;
                infra.Half[i]=saved!=null && saved.Length==S ? saved[i]*local : infra.Rest[i];
            }
        }

        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,Dictionary<string,double>> levels=new();
        static Dictionary<string,double> Levels(GameTables t) => levels.GetValue(t,tables=>
        {
            var all=new Dictionary<string,double>();
            foreach(var row in tables.Rows("methods"))
                if(row["infra"]!=null)
                {
                    all[(string)row["id"]]=(double)row["infra"];
                    // The first technique stands for a building with no method of its own.
                    if((int?)row["order"]==1)all[(string)row["building"]]=(double)row["infra"];
                }
            return all;
        });
        static double PerLevel(Dictionary<string,double> all,JToken building,string type) =>
            building["method"]?.Type==JTokenType.String && all.TryGetValue(Scalar.Text(building["method"]),out double v) ? v :
                all.TryGetValue(type,out double first) ? first : 0;

        static double Saved(NativeWorld w,string key,int s) =>
            w.State["infra"]?[key] is JObject column && w.Column<double>(column) is var values && s<values.Length ? values[s] : 0;

        // Fees are saved in gold, so a devaluation or a new owner leaves no stale
        // amount. In memory they are in the money of the state's owner.
        static double[] Par(NativeWorld w) => w.State["nations"]["par"] is JObject rates ? w.Column<double>(rates) : null;
        // One gold unit in the owner's money. An unowned state keeps gold.
        static double Local(double[] par,int owner) => par!=null && (uint)owner<(uint)par.Length ? Tariffs.FxRate(par,Tariffs.Gold,owner) : 1;

        // What reports and forecasts read: this week's use and the fee now quoted.
        // A campaign that has not planned a week yet is measured here.
        internal sealed class Reading
        {
            internal double[] Basic,Rail,Port,Used,Half;
            internal double Supply(int s) => Basic[s]+Rail[s]+Port[s];
            internal bool Full(int s) => Used[s]>0 && Used[s]>=Supply(s)-1e-6;
        }
        internal static Reading Report(NativeWorld w)
        {
            int states=Scalar.Integer(w.State["dims"]["nStates"]);
            double[] Get(string key) => w.State["infra"]?[key] is JObject column && w.Column<double>(column) is var values &&
                values.Length==states ? values : null;
            var gold=Get("half");
            var r=new Reading { Basic=Get("basic"),Rail=Get("rail"),Port=Get("port"),Used=Get("used") };
            if(r.Basic!=null && r.Rail!=null && r.Port!=null && r.Used!=null && gold!=null)
            {
                var owner=w.Column<int>(w.State["states"]["nation"]);
                var par=Par(w);
                r.Half=new double[states];
                for(int s=0;s<states;s++)r.Half[s]=gold[s]*Local(par,owner[s]);
                return r;
            }
            // A reader fills its own copy and leaves the planner's alone.
            var live=Make(states);
            Fill(w,live);
            return new Reading { Basic=live.Basic,Rail=live.Rail,Port=live.Port,Used=live.Used,Half=live.Half };
        }

        // Public works order more infrastructure when a fifth more cargo would not fit.
        internal static double Cover(NativeWorld w,int s)
        {
            double used=Saved(w,"used",s),supply=Saved(w,"basic",s)+Saved(w,"rail",s)+Saved(w,"port",s);
            return used>0 ? supply/(1.2*used) : double.PositiveInfinity;
        }

        internal static double Missing(NativeWorld w,int s) =>
            Math.Max(0,1.2*Saved(w,"used",s)-Saved(w,"basic",s)-Saved(w,"rail",s)-Saved(w,"port",s));
        internal static double LevelSupply(NativeWorld w,string type) =>
            (Levels(NativeData.Tables(w.Data)).TryGetValue(type,out double v) ? v : 0)*PerInfra;

        // What one new level of this building adds in this state, for build orders.
        internal static double LevelAdds(NativeWorld w,int n,int s,string type)
        {
            if(type!="railway" && type!="port")return 0;
            var all=Levels(NativeData.Tables(w.Data));
            string method=NativeInvestment.OpeningMethod(w,n,type,s);
            if((method==null || !all.TryGetValue(method,out double v)) && !all.TryGetValue(type,out v))return 0;
            if(type=="railway")v*=1+NativeCarriers.RailBonus(w,Scalar.Integer(w.State["dims"]["nNations"]))[n];
            return v*PerInfra;
        }

        // Fees one more railway or port level would earn a week. Carriers split a
        // state's fees by the space each supplies.
        internal static double LevelFees(NativeWorld w,int s,string type)
        {
            if(type!="railway" && type!="port" || w.State["infra"]==null)return 0;
            var all=Levels(NativeData.Tables(w.Data));
            double level=(all.TryGetValue(type,out double v) ? v : 0)*PerInfra;
            double supply=Saved(w,"basic",s)+Saved(w,"rail",s)+Saved(w,"port",s);
            double half=Saved(w,"half",s)*Local(Par(w),w.Column<int>(w.State["states"]["nation"])[s]);
            return supply+level>0 ? 2*half*Saved(w,"used",s)*level/(supply+level) : 0;
        }

        // Ends below zero are overseas and use no space here.
        internal bool Fits(int src,int dst,double bulk) =>
            (src<0 || Used[src]+bulk<=Supply[src]+1e-9) && (dst<0 || Used[dst]+bulk<=Supply[dst]+1e-9);

        internal void Take(int src,int dst,double bulk)
        {
            if(src>=0)Used[src]+=bulk;
            if(dst>=0)Used[dst]+=bulk;
        }

        // A fee rises after cargo was turned away. Otherwise it falls back in
        // proportion to the free share, so a full state holds it.
        internal void SetNextFee()
        {
            for(int s=0;s<Half.Length;s++)
            {
                if(Refused[s]>0)Half[s]+=Rise*Refused[s];
                else Half[s]+=Fall*(Supply[s]>0 ? Math.Max(0,1-Used[s]/Supply[s]) : 1)*(Rest[s]-Half[s]);
            }
        }

        internal void Save(NativeWorld w,double[] next)
        {
            var row=w.State["infra"] as JObject;
            if(row==null)w.State["infra"]=row=new JObject();
            void Put(string key,double[] values)
            {
                if(row[key] is JObject marker && w.Column(marker) is double[] old && old.Length==values.Length)
                    Array.Copy(values,old,values.Length);
                else row[key]=w.AddColumn((double[])values.Clone());
            }
            var owner=w.Column<int>(w.State["states"]["nation"]);
            var par=Par(w);
            var gold=new double[next.Length];
            for(int s=0;s<gold.Length;s++)gold[s]=next[s]/Local(par,owner[s]);
            Put("basic",Basic); Put("rail",Rail); Put("port",Port); Put("used",Used); Put("half",gold);
            // The goods markets that follow count this week's household motorcars here.
            if(row["autos"] is JObject cars && w.Column(cars) is double[] count && count.Length==next.Length)
                Array.Clear(count,0,count.Length);
            else row["autos"]=w.AddColumn(new double[next.Length]);
        }
    }
}
