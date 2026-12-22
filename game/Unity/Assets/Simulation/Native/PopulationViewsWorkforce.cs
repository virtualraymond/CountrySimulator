using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class PopulationViews
    {
        static readonly Dictionary<string,string> Qualifications = new Dictionary<string,string>
        {
            ["hands"]="No qualification required.",
            ["farmers"]="Wealth up to 30 counts. Peasants and Laborers qualify 2× faster.",
            ["operatives"]="Literacy above 10%. Laborers qualify 2× faster.",
            ["bookkeepers"]="Literacy increases qualifications. Laborers qualify 2× faster.",
            ["mechanics"]="Literacy above 20%. Wealth helps. Machinists qualify 5× faster and Clerks 4×.",
            ["professionals"]="Literacy above 20%. Wealth helps. Clerks and Aristocrats qualify 5× faster.",
            ["bureaucrats"]="Literacy above 20%. Clerks and Clergymen qualify 5× faster.",
            ["clergymen"]="Literacy above 20%. Academics and Aristocrats qualify 5× faster. Total Separation halves growth.",
            ["officers"]="Literacy above 20%. Aristocrats qualify 5× faster.",
            ["merchants"]="Wealth above 5. Clerks qualify 5× faster and Farmers 4×.",
            ["proprietors"]="Wealth above 10 and a Financial District vacancy. Literacy helps. Shopkeepers and Engineers qualify 5× faster.",
            ["gentry"]="Wealth of at least 15 and a Manor House vacancy. Farmers and Clergymen qualify 5× faster, Officers 3× and Bureaucrats 2×.",
        };

        static double? Change(IEnumerable<double> source)
        {
            var a=source.Where(x=>x>0 && !double.IsInfinity(x)).ToArray();
            return a.Length>=2 ? a.Last()/a[0]-1 : (double?)null;
        }

        double Open(int g) => Num(L,"vacant",g,Num(L,"openProd",g)*(1-Num(L,"fillProd",g,1)));

        JObject Workforce()
        {
            var states=new JArray(own.Select(s=>JObject.FromObject(new {s,id=(string)tables["states"][s]["id"],name=StateName(s)})));
            var cap=tables["states"].IndexOf((string)tables["nations"][me]["capital"] ?? "");
            var rows=new JArray();
            var result=new JObject{["states"]=states,["initial"]=Math.Max(0,Array.IndexOf(own,cap)),["rows"]=rows};
            if(np==0 || own.Length==0) return result;
            double wages=0,earners=0,hireable=0;
            var employers=Employers();
            for(int p=0;p<np;p++)
            {
                var prof=tables["professions"][p];
                string id=(string)prof["id"],education=(string)prof["education"];
                bool owner=education?.StartsWith("by ownership",StringComparison.Ordinal)==true;
                var byState=new JArray();
                foreach(int s in own)
                {
                    int i=s*np+p;
                    double heads=Num(H,"heads",i),wage=Num(L,"wage",i),cpi=Num(H,"cpi",s);
                    if(!owner && heads>0 && wage>0) {wages+=heads*wage;earners+=heads;}
                    var item=JObject.FromObject(new {s,heads,wageChange=Change(samples.Select(x=>(double)x.wages[i])),
                        open=Open(i),jobless=Jobless(i),onPlot=Num(H,"onPlot",i),wage,real=cpi>0?wage/cpi:0,
                        living=H["wl"]!=null?Living(i):Num(H,"level",i),fed=Num(H,"foodFill",i)});
                    if(Pop?["lit"]!=null) item["literacy"]=Num(Pop,"lit",i);
                    byState.Add(item);
                }
                double Sum(string key)=>byState.Sum(x=>(double)x[key]);
                hireable+=Sum("onPlot");
                var row=JObject.FromObject(new {id,p,headChange=Change(samples.Select(x=>own.Sum(s=>(double)x.heads[s*np+p]))),
                    name=(string)prof["name"]??id,owner,byState,heads=Sum("heads"),jobless=Sum("jobless"),onPlot=Sum("onPlot"),
                    open=Sum("open"),detail=Detail(p,id,employers[p])});
                if(education!=null) row["education"]=education;
                if(Qualifications.TryGetValue(id,out var note)) row["qualification"]=note;
                rows.Add(row);
            }
            result["levels"]=H["wl"]!=null;
            result["farmShare"]=FarmShares()[me];
            result["landYears"]=new JArray(years.Where(x=>x.Value[me].HasValue).Select(x=>new JObject{["year"]=x.Key,["v"]=x.Value[me]}));
            result["weeks"]=samples.Count;
            result["wage"]=earners>0 ? wages/earners : (double?)null;
            result["pool"]=Pool();
            Shortages(rows,hireable,result);
            return result;
        }

        // Prices belong to the state. Share one immutable snapshot across its professions.
        public sealed class WorkforcePrices
        {
            readonly double[] quotes;
            internal WorkforcePrices(double[] prices,double[] bases,int s,int count,int width)
            {
                quotes=new double[2*width];
                if(prices?.Length==count*width)Array.Copy(prices,s*width,quotes,0,width);
                if(bases?.Length==count*width)Array.Copy(bases,s*width,quotes,width,width);
            }
            static double? Valid(double v)=>v>0&&!double.IsInfinity(v)?v:(double?)null;
            public (double? Price,double? BasePrice) For(CensusPurchase item)=>
                (Valid(quotes[item.Index]),Valid(quotes[quotes.Length/2+item.Index]));
        }

        // Workforce serializes byState into each profession. Annotate only the final report tokens.
        void WorkforcePurchases(JToken rows)
        {
            var attach=PurchaseReader();
            if(attach==null)return;
            var markets=world.State["markets"];
            var prices=Column(markets?["price"]);
            var bases=Column(markets?["base"]);
            for(int i=0;i<own.Length;i++)
            {
                var snapshot=new WorkforcePrices(prices,bases,own[i],ns,ng);
                foreach(var row in rows)
                {
                    var state=row["byState"][i];
                    attach(state,own[i],(int)row["p"]);
                    state.AddAnnotation(snapshot);
                }
            }
        }

        void Shortages(JArray rows,double hireable,JObject result)
        {
            var adj=Enumerable.Range(0,ns).Select(_=>new List<int>()).ToArray();
            foreach(var leg in tables.Rows("legs"))
            {
                int a=tables["states"].IndexOf((string)leg["from"]), b=tables["states"].IndexOf((string)leg["to"]);
                if(a>=0 && b>=0) {adj[a].Add(b);adj[b].Add(a);}
            }
            var gaps=new List<JObject>();
            foreach(var r in rows)
            {
                double gap=(double)r["open"]-(double)r["jobless"];
                if(gap<1 || (string)r["id"] is "gentry" or "proprietors") continue;
                int p=(int)r["p"], at=own.OrderByDescending(s=>Open(s*np+p)).First();
                var seen=new HashSet<int>{at};
                var q=new Queue<(int,int)>();
                q.Enqueue((at,0));
                JObject near=null;
                while(q.Count>0)
                {
                    var (s,hops)=q.Dequeue();
                    if(s!=at && Jobless(s*np+p)>=1)
                    {
                        near=JObject.FromObject(new {s,name=StateName(s),hops,jobless=Jobless(s*np+p)});
                        break;
                    }
                    foreach(int to in adj[s]) if(seen.Add(to)) q.Enqueue((to,hops+1));
                }
                gaps.Add(new JObject{["p"]=p,["id"]=r["id"],["name"]=r["name"],["education"]=(string)r["education"]??"",
                    ["open"]=r["open"],["jobless"]=r["jobless"],["gap"]=gap,["at"]=at,["atName"]=StateName(at),["near"]=near});
            }
            var shortage=new JArray(); var covered=new JArray();
            foreach(var x in gaps.OrderByDescending(g=>(double)g["gap"]))
            {
                if((string)x["id"]=="hands" && hireable>0)
                {
                    double take=Math.Min(hireable,(double)x["gap"]);hireable-=take;
                    if((double)x["gap"]-take<1) {covered.Add(x);continue;}
                    x["jobless"]=(double)x["jobless"]+take;x["gap"]=(double)x["gap"]-take;x["peasants"]=take;
                }
                if(shortage.Count<3) shortage.Add(x);
            }
            result["short"]=shortage;result["covered"]=covered;
        }

        JArray[] Employers()
        {
            var by=Enumerable.Range(0,np).Select(_=>new Dictionary<string,JObject>()).ToArray();
            foreach(var b in world.State["buildings"].OfType<JObject>())
            {
                if((bool?)b["plot"]==true || owners[(int)b["state"]]!=me || !(b["emp"] is JArray emp)) continue;
                var staff=recipes.ForBuilding(b).Staff;
                string type=(string)b["type"];
                foreach(var group in staff.Select((job,i)=>(job,i)).GroupBy(x=>x.job.Profession))
                {
                    int p=group.Key;
                    if(p<0) continue;
                    double full=group.Sum(x=>x.job.PerCapacity*Math.Max(0,(double)b["capacity"]));
                    if(!(full>0)) continue;
                    if(!by[p].TryGetValue(type,out var r)) by[p][type]=r=JObject.FromObject(new {type,employed=0,full=0,sites=0});
                    r["employed"]=(double)r["employed"]+group.Sum(x=>Employment.OrZero(emp,x.i));
                    r["full"]=(double)r["full"]+full;
                    r["sites"]=(int)r["sites"]+1;
                }
            }
            return by.Select(dict=>new JArray(dict.Values.OrderByDescending(x=>(double)x["employed"]).ThenByDescending(x=>(double)x["full"]))).ToArray();
        }

        JObject Detail(int p,string prof,JArray employers)
        {
            double value=0;
            var rows=new List<JObject>();
            var needs=new JArray();
            if(purchases!=null)
            {
                int offset=(me*np+p)*ng;
                var qty=purchases["qty"];
                var val=purchases["val"];
                for(int g=0;g<ng;g++)
                {
                    value+=val[offset+g];
                    if(qty[offset+g]>0) rows.Add(new JObject{["good"]=tables["goods"][g]["id"],["qty"]=qty[offset+g],["value"]=val[offset+g]});
                }
                foreach(var r in rows) r["share"]=value>0?(double)r["value"]/value:0;
                foreach(var need in tables.Rows("needs"))
                {
                    var goods=new List<JObject>();
                    var prices=new JArray();
                    double got=0,want=0;
                    foreach(var x in need["goods"] as JArray ?? new JArray())
                    {
                        int g=tables["goods"].IndexOf((string)x["good"]);
                        if(g<0) continue;
                        got+=qty[offset+g];want+=purchases["want"][offset+g];
                        if(qty[offset+g]>0) goods.Add(new JObject{["good"]=x["good"],["qty"]=qty[offset+g]});
                        double sum=0;int count=0;
                        foreach(int s in own)
                        {
                            var m=world.State["markets"];
                            double b=Num(m,"base",s*ng+g,(double?)tables["goods"][g]["basePrice"]??1);
                            if(b>0) {sum+=Num(m,"price",s*ng+g)/b;count++;}
                        }
                        if(count>0) prices.Add(new JObject{["good"]=x["good"],["ratio"]=sum/count,["share"]=qty[offset+g]});
                    }
                    if(want<=0) continue;
                    foreach(var x in goods) x["share"]=got>0?(double)x["qty"]/got:0;
                    foreach(var x in prices) x["share"]=got>0?(double)x["share"]/got:0;
                    var item=new JObject{["need"]=need["id"],["fill"]=Math.Min(1,got/want),["goods"]=new JArray(goods.OrderByDescending(x=>(double)x["qty"])),["prices"]=prices};
                    if(need["name"]!=null) item["name"]=need["name"];
                    needs.Add(item);
                }
            }
            return new JObject{["week"]=purchases==null?(int?)null:week,["prof"]=prof,["nation"]=me,["value"]=value,
                ["rows"]=new JArray(rows.OrderByDescending(x=>(double)x["value"])),["employers"]=employers,["needs"]=needs};
        }
    }
}
