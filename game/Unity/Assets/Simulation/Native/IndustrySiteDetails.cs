using System;
using System.Collections.Generic;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class IndustrySite
    {
        JObject Hires()
        {
            var lp=w.Data["labourParams"];
            int co=(int)lp["co"];
            if (On(b["plot"]) || On(lp["test"]) || co<0 || !(D(b["wage"])>0)) return null;
            var home=t.Find("nations",(string)t["states"][s]["nation"]);
            double par=D(home?["par0"]);
            double land=(string)home?["archetype"]=="frontier_union" || (string)home?["id"]=="unclaimed" ? 1.3 : 1;
            double cash=.1*(.8*(2.4*(12.0/52))/(par>0?par:1)*land);
            double peas=Math.Max(0,NativeLabour.Workers(w,s,co)-At(state["labour"]["crewPeas"],s));
            for (int q=0;q<P;q++) peas+=At(state["households"]["onPlot"],s*P+q);
            double staff=Staff(b), pay=0;
            var emp=List(Employment.View(b["emp"]));
            for (int i=0;i<recipe.Staff.Length;i++)
            {
                int q=recipe.Staff[i].Profession;
                if (q<0) q=(int)lp["generic"];
                pay+=D(emp.ElementAtOrDefault(i))*At(state["labour"]["wage"],s*P+q);
            }
            double wage=staff>0?pay/staff:0;
            return new JObject { ["staff"]=staff,["peasantsLeft"]=peas,["wage"]=wage,["peasantSpend"]=cash,["demand"]=staff*Math.Max(0,wage-cash) };
        }

        void Workforce(JObject output,double[] purchases)
        {
            var workforce=new JArray();
            var vacancies=new JArray();
            output["workforce"]=workforce;
            output["staffShort"]=vacancies;
            if (On(b["plot"])) return;
            var lines=NativeLabour.Lines(w,b);
            var emp=List(Employment.View(b["emp"]));
            bool active=!On(b["mothballed"]) && !On(b["closed"]);
            double utilization=Math.Max(.35,(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0));
            var h=state["households"];
            double Jobless(int st,int q) => Math.Max(0,NativeLabour.Workers(w,st,q)-At(h["employed"],st*P+q)-At(h["onPlot"],st*P+q));
            foreach (var group in lines.Select((line,i)=>(line,i)).GroupBy(x=>(int)x.line["p"]))
            {
                int q=group.Key;
                double full=0,employed=0,need=0;
                foreach (var x in group)
                {
                    double f=(double)x.line["perCap"]*cap;
                    full+=f;
                    employed+=D(emp.ElementAtOrDefault(x.i));
                    if (active) need+=f*utilization;
                }
                var prof=t.Rows("professions").ElementAtOrDefault(q);
                var spend=new JArray();
                if (purchases!=null)
                {
                    int goods=t["goods"].Count;
                    foreach (var item in Enumerable.Range(0,goods).Select(g=>(g,v:purchases[(n*P+q)*goods+g]))
                            .Where(x=>x.v>0).OrderByDescending(x=>x.v).Take(3))
                        spend.Add(new JObject { ["good"]=t["goods"][item.g]["id"],["value"]=item.v });
                }
                int g=s*P+q;
                workforce.Add(new JObject { ["prof"]=(string)prof?["id"]??q.ToString(),["name"]=(string)prof?["name"]??q.ToString(),
                    ["employed"]=employed,["need"]=need,["full"]=full,["wage"]=At(state["labour"]["wage"],g),
                    ["sol"]=Math.Max(0,Math.Min(99,At(h["wl"],g)+At((state["health"] as JObject)?["solAdd"],g))),["spend"]=spend });
                if (b["emp"] is not JArray || need<=0 || employed>=need*.95) continue;
                JObject best=null;
                double maximum=.05;
                for (int st=0;st<t["states"].Count;st++)
                {
                    if (st==s || At(state["states"]["nation"],st)!=n) continue;
                    double available=Jobless(st,q);
                    if (available<=maximum) continue;
                    maximum=available;
                    best=new JObject { ["state"]=t["states"][st]["id"],["jobless"]=available };
                }
                vacancies.Add(new JObject { ["prof"]=prof?["id"]??new JValue(q),["need"]=need,["employed"]=employed,
                    ["short"]=need-employed,["joblessHere"]=Jobless(s,q),["nearest"]=best });
            }
            output["staffShort"]=new JArray(vacancies.OrderByDescending(x=>(double)x["short"]));
        }

        JObject Stock()
        {
            if (On(b["plot"])) return null;
            double run=(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0), running=cap*(run>0?run:1);
            var inputs=new JArray();
            var outputs=new JArray();
            var services=(t.Has("services")?t.Rows("services"):t.Rows("goods").Where(row=>(string)row["kind"] is "freight" or "service")).ToArray();
            for (int k=0;k<recipe.Inputs.Length;k++)
            {
                var x=recipe.Inputs[k];
                if (!(x.PerCapacity>0)) continue;
                if (x.IsService)
                {
                    inputs.Add(new JObject { ["good"]=services[x.Index]["id"],["service"]=true,["fill"]=At(b["inFill"],k,1) });
                    continue;
                }
                var good=t["goods"][x.Index];
                string id=(string)good["id"];
                double stock=NativeWorld.Shelf.Read(b["inStock"] as JObject,id)??0, need=x.PerCapacity*running;
                inputs.Add(new JObject { ["good"]=id,["service"]=(string)good["spoil"]=="Never stored",["stock"]=stock,["need"]=need,
                    ["weeks"]=need>0 ? stock/need : (double?)null,["normal"]=4,["fill"]=need>0?Math.Min(1,stock/need):1 });
            }
            foreach (var x in recipe.Outputs)
            {
                if (x.IsService) continue;
                var good=t["goods"][x.Index];
                string id=(string)good["id"],spoil=(string)good["spoil"];
                if (spoil=="Never stored") continue;
                var curve=PriceCurve.ForGood(id,spoil,D(good["spoilWeek"]),D(good["cover"]),D(good["eta"]));
                double held=NativeWorld.Shelf.Read(b["held"] as JObject,id)??0, sales=NativeWorld.Shelf.Read(b["outAvg"] as JObject,id)??0;
                outputs.Add(new JObject { ["good"]=id,["held"]=held,["normal"]=sales,["weeks"]=sales>0?held/sales:(double?)null,
                    ["cover"]=curve.Cover,["ask"]=sales>0?curve.ShelfPrice(1,held,sales):(double?)null });
            }
            return new JObject { ["inputs"]=inputs,["outputs"]=outputs,["factor"]=(BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1),["floor"]=.5 };
        }

        JObject Office()
        {
            var row=t.Find("buildings",type);
            double level=!t.Has("methods") && D(row?["jobsPerLevel"])>0 ? D(row["jobsPerLevel"]) : 1;
            string tech=(string)ProductionMethods.Shared(t).Parts((string)b["method"])?["technique"];
            double rate=D(t.Find("methods",tech)?["bureaucracy"]);
            if (rate==0) rate=10;
            double staff=(BuildingMetrics.Read(b,BuildingMetrics.Field.StaffFill)??1), run=(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0), plan=BuildingMetrics.Read(b,BuildingMetrics.Field.RunPlan)??run;
            double low=1;
            foreach (var key in new[]{"inFill","runFill"})
                if(b[key]?.Annotation<InputFills>() is InputFills fills)low=fills.Minimum(low);
                else foreach (var f in List(b[key])) low=Math.Min(low,D(f,1));
            double inputs=.5+.5*Math.Max(0,low);
            double eff=On(row?["public"]) && !On(b["closed"]) && !On(b["mothballed"])? cap/level*Math.Min(run,plan*staff)*inputs:0;
            return new JObject { ["effective"]=eff,["rate"]=rate,["points"]=eff*rate,["staff"]=staff,["inputs"]=inputs,["run"]=plan };
        }

        JObject Trade()
        {
            var goods=new Dictionary<string,JObject>();
            var partners=new Dictionary<int,JObject>();
            double units=0;
            foreach (var route in List(NativeWorld.RouteView((state["trade"] as JObject)?["routes"],state:s)))
            {
                int src=(int)route["src"],dest=(int)route["dst"];
                double q=D(route["avg"],D(route["flow"]));
                if ((src!=s && dest!=s) || q<=0) continue;
                string dir=src==s?"out":"in";
                int other=src==s?dest:src;
                units+=q;
                string id=(string)t["goods"][(int)route["good"]]["id"];
                if (!goods.TryGetValue(id,out var g))
                    goods[id]=g=new JObject { ["good"]=id,["in"]=0,["out"]=0,["value"]=0 };
                NativeWorld.Put(g,dir,D(g[dir])+q);
                NativeWorld.Put(g,"value",D(g["value"])+q*D(route["landed"]));
                if (!partners.TryGetValue(other,out var partner))
                {
                    partner=new JObject { ["in"]=0,["out"]=0 };
                    if (other>=0)
                    {
                        var st=t["states"][other];
                        partner["state"]=st["id"];
                        partner["name"]=st["name"]??st["id"];
                    }
                    else
                    {
                        partner["region"]=-1-other;
                        partner["name"]=(string)t.Rows("overseas").ElementAtOrDefault(-1-other)?["name"]??"Overseas";
                    }
                    partners[other]=partner;
                }
                NativeWorld.Put(partner,dir,D(partner[dir])+q);
            }
            bool leader=At((state["diplo"] as JObject)?["union"],n,-1)==n;
            double bonus=NativeBlocs.Fx(w,n,"tradeCap");
            double per=4800*(1+(leader?.25:0)+bonus);
            var lines=new JArray();
            if (leader) lines.Add("Trade League leader +25%");
            if (bonus!=0) lines.Add($"Trade League principle: External trade +{Math.Floor(bonus*100+.5)}%");
            JArray Sort(IEnumerable<JObject> rows) => new JArray(rows.OrderByDescending(x=>D(x["in"])+D(x["out"])));
            return new JObject { ["units"]=units,["per"]=per,["base"]=4800,["lines"]=lines,["need"]=units/per,
                ["goods"]=Sort(goods.Values),["partners"]=Sort(partners.Values) };
        }
    }
}
