using System;
using System.Linq;
using System.Collections.Generic;
using System.Globalization;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class PopulationViews
    {
        JArray Channels(int s,double people,double capacity,double price)
        {
            if(!channels.TryGetValue(s,out var q)) channels[s]=q=new Queue<(int,double)>();
            if(q.Count==0 || week-q.Last().week>=4) q.Enqueue((week,price));
            if(q.Count>5) q.Dequeue();
            var old=q.Peek();
            int span=week-old.week;
            double ratio=old.price>0 && price>0?price/old.price:1;
            double food=.9*Math.Log(ratio);
            var list=new List<JObject>();
            if(span>=4 && food>.02)
            {
                string pct=((ratio-1)*100).ToString("F1",CultureInfo.InvariantCulture);
                list.Add(JObject.FromObject(new {id="food",label="Food price",value=food,
                    note=$"the staple price is up {pct}% in {span} weeks; about 90% of peasant income is grain"}));
            }
            if(capacity>0 && people/capacity<.3)
                list.Add(JObject.FromObject(new {id="pool",label="Pool running out",value=1-people/(.3*capacity),
                    note="few peasants are left on the plot: labour turns scarce and wages must rise"}));
            return new JArray(list.OrderByDescending(x=>(double)x["value"]));
        }

        JObject Pool()
        {
            var lp=HouseholdBudget.PricesFor(tables);
            int hands=tables["professions"].IndexOf("hands");
            var states=new JArray();
            double people=0,capacity=0,inc=0,pay=0;
            int quotaStates=0;
            foreach(int s in own)
            {
                if(Num(L,"quotaHit",s)!=0) quotaStates++;
                if(lp.Co<0) continue;
                double peasants=NativeHouseholds.PlotWorkers(world,s,0), P0=Num(L,"plotP0",s);
                if(!(peasants>0 || P0>0)) continue;
                double income=Num(L,"plotWage",s),threshold=1.1*income,wage=hands<0?0:Num(L,"wage",s*np+hands);
                double price=lp.StapleGood>=0?Num(world.State["markets"],"price",s*ng+lp.StapleGood):0;
                states.Add(JObject.FromObject(new {s,id=(string)tables["states"][s]["id"],name=StateName(s),peasants,
                    heads=Num(H,"heads",s*np+lp.Co),P0,crowd=P0>0?peasants/P0:0,income,threshold,wage,gap=wage-threshold,
                    channels=Channels(s,peasants,P0,price),quota=Num(L,"quotaHit",s)==1}));
                people+=peasants;capacity+=P0;inc+=income*peasants;pay+=wage*peasants;
            }
            var top=states.SelectMany(x=>x["channels"]).OrderByDescending(x=>(double)x["value"]).FirstOrDefault();
            double average=people>0?inc/people:0;
            double unf=Num(world.State["invest"],"unfunded",me),cost=Num(world.State["invest"],"unfundedCost",me);
            int vac=0,shortage=0,loss=0;
            foreach(var b in world.State["buildings"])
            {
                if((bool?)b["plot"]==true || (bool?)b["closed"]==true || owners[(int)b["state"]]!=me) continue;
                if((BuildingMetrics.Read(b,BuildingMetrics.Field.Vacancies)??0)>=4) vac++;
                if((bool?)b["short"]==true) shortage++;
                else if(WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Profit)<0 && WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Revenue)>0) loss++;
            }
            return JObject.FromObject(new {week,states,nation=new {peasants=people,P0=capacity,crowd=capacity>0?people/capacity:0,
                income=average,threshold=1.1*average,wage=people>0?pay/people:0,channel=top},
                binding=new {kind=unf>0?"capital":vac>0?"labour":"resources",capital=new {count=unf,cost},
                    labour=new {count=vac,quotaStates},resources=new {@short=shortage,loss}}});
        }
    }
}
