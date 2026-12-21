using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Per-campaign memory. Browser forecasts run before the current snapshot
    // enters history. Reads and interim days never advance the warning edges.
    public sealed class NativeForecast
    {
        readonly Queue<float[]> prices = new Queue<float[]>();
        readonly HashSet<string> active = new HashSet<string>();
        readonly HashSet<int> shortages=new HashSet<int>();
        readonly (int index,double weeks)[] candidates=new (int,double)[3];
        readonly Dictionary<int,int> last = new Dictionary<int,int>();
        readonly Dictionary<string,JToken> makers=new Dictionary<string,JToken>(StringComparer.Ordinal);
        GameTables makerTables;
        readonly bool rent;

        JToken Maker(GameTables tables,string good)
        {
            if(!ReferenceEquals(makerTables,tables))
            {
                makers.Clear();
                makerTables=tables;
                foreach(var method in tables.Rows("methods"))
                    if(method["outputs"] is JArray outputs)
                        foreach(var output in outputs)
                            if(Scalar.Text(output["good"]) is string id)
                                makers.TryAdd(id,method["building"]);
            }
            return good!=null && makers.TryGetValue(good,out var building)?building:null;
        }

        public NativeForecast(bool rent = false) { this.rent = rent; }

        public void Seed(NativeWorld w,float[] marketSample=null)
        {
            active.Clear();
            shortages.Clear();
            last.Clear();
            prices.Clear();
            borrowed.Clear();
            Record(w,marketSample);
        }

        // Standalone callers own their samples. Campaign readers borrow a
        // 52-week market row only until it leaves this five-week queue.
        readonly HashSet<float[]> borrowed=new HashSet<float[]>();
        void Record(NativeWorld w,float[] marketSample)
        {
            var sample=prices.Count==5 ? prices.Dequeue() : null;
            if(sample!=null && borrowed.Remove(sample))sample=null;
            if(marketSample!=null)
            {
                prices.Enqueue(marketSample);
                borrowed.Add(marketSample);
                return;
            }
            var source=w.Column<double>(w.State["markets"]["price"]);
            if(sample?.Length!=source.Length)sample=new float[source.Length];
            for(int i=0;i<source.Length;i++)sample[i]=(float)source[i];
            prices.Enqueue(sample);
        }

        public JArray Update(NativeWorld w,int n,JObject scratch,JArray reasons,float[] marketSample=null)
        {
            var output = new JArray();
            if (n < 0) { Record(w,marketSample); return output; }
            var s=w.State;
            int week=Scalar.Integer(s["week"]);
            var tables=NativeData.Tables(w.Data);
            var owners=w.Column<int>(s["states"]["nation"]);
            var states=Enumerable.Range(0,owners.Length).Where(i=>owners[i]==n).ToArray();
            var goods=tables["goods"];
            int count=goods.Count;
            JToken nation=n<tables["nations"].Count ? tables["nations"][n]["id"] : new JValue(n);
            var m=s["markets"];
            var current=w.Column<double>(m["price"]);
            var bases=m["base"]==null ? null : w.Column<double>(m["base"]);
            double Base(int i) => bases?[i] ?? Scalar.OptionalReal(goods[i%count]["basePrice"]) ?? 1;
            bool Edge(string key,bool present)
            {
                if(present)return active.Add(key);
                active.Remove(key);
                return false;
            }
            void Emit(JObject entry)
            {
                entry.AddFirst(new JProperty("week",week));
                output.Add(entry);
            }
            int countBest=0;
            foreach (int state in states)
            for (int g=0;g<count;g++)
            {
                int i=state*count+g;
                double p=current[i], b=Base(i), ceiling=1.75*b;
                if (b>0 && p<ceiling && p>=1.1*b && prices.Count==5 && (!last.TryGetValue(i,out int raised) || week-raised>=13))
                {
                    double previous=double.NegativeInfinity;
                    bool steady=true;
                    foreach (var row in prices)
                    {
                        if (!(row[i]>previous)) { steady=false; break; }
                        previous=row[i];
                    }
                    if (steady)
                    {
                        double slope=(previous-prices.Peek()[i])/4;
                        double weeks=(ceiling-p)/slope;
                        if (weeks>=2 && weeks<=8)
                        {
                            // Strict comparison retains state/good order on ties.
                            int pos=countBest;
                            while(pos>0 && weeks<candidates[pos-1].weeks)pos--;
                            if(pos<candidates.Length)
                            {
                                if(countBest==candidates.Length)shortages.Remove(candidates[countBest-1].index);
                                else countBest++;
                                for(int j=countBest-1;j>pos;j--)candidates[j]=candidates[j-1];
                                candidates[pos]=(i,weeks);
                                continue;
                            }
                        }
                    }
                }
                shortages.Remove(i);
            }
            for(int rank=0;rank<countBest;rank++)
            {
                var (i,weeks)=candidates[rank];
                if(!shortages.Add(i))continue;
                last[i]=week;
                string id=Scalar.Text(goods[i%count]["id"]);
                Emit(new JObject { ["kind"]="shortage-forecast",["state"]=tables["states"][i/count]["id"],
                    ["good"]=id,["weeks"]=Math.Max(1,Math.Ceiling(weeks-1e-9)),["maker"]=Maker(tables,id) });
            }

            var nat=s["nations"];
            double Val(JToken col,int i) => col==null ? 0 : NativeWorld.NumberAt(w.Column(col), i);
            if (nat?["debt"]!=null && nat["outputYear"]!=null)
            {
                double debt=Val(nat["debt"],n), year=Val(nat["outputYear"],n), ratio=year>0 ? debt/year : 0;
                if(Edge("debt",ratio>=.65 && ratio<.8))Emit(new JObject { ["kind"]="debt-nearing",["nation"]=nation,["debt_output"]=ratio });
                double revenue=Val(nat["revenueYear"],n), share=revenue>0 ? Val(nat["serviceYear"],n)/revenue : 0;
                if(Edge("service",debt>0 && share>=.3 && share<=.4))Emit(new JObject { ["kind"]="service-nearing",["nation"]=nation,["service_share"]=share });
            }
            int staple=Scalar.OptionalInteger(s["households"]?["staple"])??-1;
            if (staple<0) staple=Array.FindIndex(goods.Rows.ToArray(),g=>Scalar.Text(g["category"])=="staple");
            if (staple<0) staple=goods.IndexOf("grain");
            if (staple>=0)
            {
                int dear=states.Select(x=>x*count+staple).Count(i=>Base(i)>0 && current[i]>=1.4*Base(i));
                if(Edge("bread",dear>=2))Emit(new JObject { ["kind"]="bread-dear",["nation"]=nation,["count"]=dear,["good"]=goods[staple]["id"] });
            }
            if (rent && Scalar.OptionalFlag(s["pop"]?["on"])==true && s["pop"]["rentAvg"]!=null && s["services"]?["price"]!=null)
            {
                var services=MarketViews.Services(tables);
                int k=Array.FindIndex(services,x=>Scalar.Text(x["id"])=="lodging");
                if (k>=0)
                {
                    int high=0;
                    double top=0;
                    foreach (int state in states)
                    {
                        double avg=Val(s["pop"]["rentAvg"],state), p=Val(s["services"]["price"],state*services.Length+k);
                        if (!(avg>0 && p>0)) continue;
                        if (p/avg>=1.2) high++;
                        top=Math.Max(top,p/avg);
                    }
                    if(Edge("rent",high>=Math.Min(2,Math.Max(1,states.Length-1))))Emit(new JObject
                        { ["kind"]="rent-squeeze",["nation"]=nation,["count"]=high,["ratio"]=top });
                }
            }
            var banks=s["banks"];
            if (banks?["loansRing"]!=null && banks["phase"]!=null)
            {
                var ring=w.Column<double>(banks["loansRing"]);
                int i=n*13;
                double growth=ring[i]>1 ? ring[i+12]/ring[i]-1 : 0;
                bool near=Val(banks["panic"],n)==0 && Val(banks["phase"],n)!=2 && growth>=.11 && growth<=.15 && ring[i+12]>ring[i+11];
                if(Edge("overheat",near))Emit(new JObject { ["kind"]="overheat-nearing",["nation"]=nation,["growth"]=growth });
            }
            Record(w,marketSample);
            return output;
        }

        public static JArray Alerts(NativeWorld w,int n,JArray warnings)
        {
            var result=new JArray();
            var tables=NativeData.Tables(w.Data);
            string nation=Scalar.Text(tables["nations"][n]["id"]);
            var owners=w.Column<int>(w.State["states"]["nation"]);
            var alerts=(JArray)w.State["alerts"];
            // A building id is either text or an integer. Keep those domains
            // separate without serializing every building when an alert arrives.
            Dictionary<(JTokenType Kind,string Text,long Number),int> buildings=null;
            static (JTokenType,string,long) Key(JToken id)=>id.Type switch {
                JTokenType.Integer=>(id.Type,null,Scalar.Long(id)),
                JTokenType.String=>(id.Type,Scalar.Text(id),0),
                _=>(id.Type,id.ToString(Newtonsoft.Json.Formatting.None),0)
            };
            bool Number(JToken x) => x?.Type is JTokenType.Integer or JTokenType.Float;
            // Published alerts leave the world at this boundary. Detach them
            // in one pass while retaining independent copies of caller warnings.
            var pending=alerts.ToArray();
            alerts.Clear();
            foreach (var a in pending)Append((JObject)a);
            if(warnings!=null)foreach(var warning in warnings)Append((JObject)warning.DeepClone());
            return result;

            void Append(JObject a)
            {
                bool? mine = null;
                var country=a["nation"];
                if (country!=null && country.Type!=JTokenType.Null)
                {
                    mine = Number(country) ? Scalar.Real(country)==n : Scalar.Text(country)==nation;
                }
                else
                {
                    int state=-1;
                    if (Number(a["state"])) state=Scalar.Integer(a["state"]);
                    else if (a["state"]?.Type==JTokenType.String) state=tables["states"].IndexOf(Scalar.Text(a["state"]));
                    else if (a["building"]!=null && a["building"].Type!=JTokenType.Null)
                    {
                        if (buildings==null)
                        {
                            var rows=(JArray)w.State["buildings"];
                            buildings=new Dictionary<(JTokenType,string,long),int>(rows.Count);
                            foreach (var b in rows) buildings[Key(b["id"])]=BuildingMetrics.StateOf(b);
                        }
                        if (!buildings.TryGetValue(Key(a["building"]),out state)) state=-1;
                    }
                    if (state>=0) mine = state<owners.Length && owners[state]==n;
                }
                // Keep the global history and let the player's feed filter it.
                a["mine"] = mine;
                result.Add(a);
            }
        }
    }
}
