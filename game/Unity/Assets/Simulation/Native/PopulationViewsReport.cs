using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class PopulationViews
    {
        static readonly string[] Palette={"#c9a27a","#a8d27a","#8fae5a","#8fb0cc","#6fb6de","#c8735a","#d8b45a",
            "#b994e0","#e08fa6","#b3ab9a","#e2c27c","#d9d2b0","#c7b6e8","#a9524a"};
        static readonly string[] Colors={"#6fa8d6","#e0b25a","#8fc477","#c97f6a","#a68fd0","#5fb7a8"};
        static string Standard(double? x) => x==null?"—":x>=60?"Opulent":x>=50?"Lavish":x>=40?"Wealthy":x>=30?"Affluent":
            x>=25?"Prosperous":x>=20?"Secure":x>=15?"Middling":x>=10?"Impoverished":x>=5?"Struggling":"Destitute";

        JObject Profession(int p)
        {
            var r=tables["professions"][p];
            return new JObject{["id"]=r["id"],["p"]=p,["name"]=r["name"]??r["id"]};
        }

        double FoodBonus()
        {
            int step=Math.Min(3,Math.Max(0,(int)Num(world.State["nations"],"poorRelief",me)));
            double size=Num(world.State["socsec"],"size",me,2);
            return Num(world.State["health"],"food",me)+(step==0 || size<=0 ? 0 : Math.Max(1,Math.Min(5,size))*(step==3?.03:.02));
        }

        JObject Row(int s)
        {
            var profs=new JArray();
            double people=0,fed=0,lit=0,living=0,starve=0,severe=0,slum=0,beds=0,urbanBeds=0;
            var ages=new double[3];
            double bonus=FoodBonus();
            var town=new double[np]; int sv=-1;
            bool active=(bool?)Pop?["on"]==true;
            for(int p=0;p<np;p++)
            {
                int i=s*np+p;
                var prof=Profession(p);
                string id=(string)prof["id"];
                double heads=Num(H,"heads",i);
                prof["heads"]=heads;profs.Add(prof);people+=heads;
                if(heads>0)
                {
                    fed+=heads*Num(H,"foodFill",i);
                    living+=heads*Living(i);
                    lit+=heads*(active?Num(Pop,"lit",i,Num(H,"lit0",s,.3)):Num(H,"lit0",s,.3));
                    double security=Num(H,"fE",i,1)+bonus;
                    if(security<.4) starve+=heads;
                    if(security<.2) severe+=heads;
                }
                slum+=Num(Pop,"slum",i);
                double total=0;
                for(int a=0;a<3;a++)
                {
                    double x=Num(Pop,"n",i*3+a);
                    ages[a]+=x;total+=x;
                }
                bool urban=id is "hands" or "operatives" or "bookkeepers" or "bureaucrats" or "clergymen" or "merchants" or "mechanics" or "officers" or "professionals" or "proprietors";
                double b=total*(id switch {"merchants" or "professionals"=>.04,"proprietors"=>1d/6,"gentry"=>.25,_=>0});
                beds+=b;
                if(urban) {urbanBeds+=b;town[p]=total;}
                if(id=="servants") {sv=p;town[p]=total;}
            }
            if(sv>=0) town[sv]*=beds>0 ? urbanBeds/beds : 0;
            double population=0;
            for(int p=0;p<np;p++)
            {
                int i=3*(s*np+p);
                population+=Num(Pop,"n",i)+Num(Pop,"n",i+1)+Num(Pop,"n",i+2);
            }
            bool hasAges=Pop?["n"]!=null && Pop["slum"]!=null && np>0;
            var r=JObject.FromObject(new {s,id=(string)tables["states"][s]["id"],name=StateName(s),people,profs,
                famine=new {famine=Num(Pop,"famState",s)>0,share=people>0?starve/people:0,severe=people>0?severe/people:0},
                literacy=people>0?lit/people:active?Num(Pop,"lit",s*np,.30):Num(H,"lit0",s,.30),
                outCapped=Num(Pop,"outNoted",s,1)<1,ages=hasAges?ages:null});
            if(people>0) r["living"]=living/people;
            if(world.State["markets"]["hhFill"]!=null) r["fed"]=people>0?fed/people:Num(world.State["markets"],"hhFill",s*ng+((int?)H["staple"]??0),1);
            if(Pop!=null) r["city"]=active && population>0?town.Sum()/population:0;
            if(hasAges) r["slum"]=slum;
            void Field(JToken src,string key,string dest)
            {
                if(src is JObject && src[key]!=null && Column(src[key]).Length==ns) r[dest]=Num(src,key,s);
            }
            Field(H,"jobless","jobless"); Field(H,"onPlotS","onPlot"); Field(world.State["politics"],"unrest","unrest");
            Field(Pop,"places","housing"); Field(Pop,"cholera","disease");
            int k=recipes.ServiceIndex("lodging");
            if(Pop!=null && k>=0) r["rent"]=Num(world.State["services"],"price",s*recipes.ServiceCount+k);
            if(active && Column(Pop["month"])?.Length==ns*9)
            {
                double M(int j)=>Num(Pop,"month",s*9+j);
                r["births"]=M(0);r["deaths"]=M(1)+M(2);
                r["migIn"]=M(3)+M(6)+M(7);r["migOut"]=M(4)+M(5);
            }
            return r;
        }

        JObject Report(string panel)
        {
            var rows=new JArray(own.Select(Row));
            var strata=Strata();
            var profs=new JArray(Enumerable.Range(0,np).Select(Profession));
            int staple=HouseholdBudget.PricesFor(tables).StapleGood;
            double Sum(string key)=>rows.Sum(x=>(double?)x[key]??0);
            double? Mean(string key)
            {
                var group=rows.Where(x=>x[key]!=null && (double)x["people"]>0).ToArray();
                double weight=group.Sum(x=>(double)x["people"]);
                return weight>0?group.Sum(x=>(double)x["people"]*(double)x[key])/weight:(double?)null;
            }
            double people=Sum("people"),city=rows.Sum(x=>((double?)x["city"]??0)*(double)x["people"]);
            JObject nat=null;
            if(people>0 && rows.Any(x=>x["births"]!=null))
            {
                double Rate(double x)=>x*12/people*1000;
                var ages=Enumerable.Range(0,3).Select(a=>rows.Sum(x=>(double?)(x["ages"] as JArray)?[a]??0)).ToArray();
                double total=ages.Sum();
                nat=JObject.FromObject(new {people,births=Rate(Sum("births")),deaths=Rate(Sum("deaths")),
                    natural=Rate(Sum("births")-Sum("deaths")),net=Rate(Sum("migIn")-Sum("migOut")),city=city/people,
                    ages=total>0?ages.Select(x=>x/total).ToArray():null,slum=rows.Any(x=>x["slum"]!=null)?(city>0?Sum("slum")/city:0):(double?)null});
            }
            var totals=JObject.FromObject(new {people,jobless=Sum("jobless"),fed=Mean("fed"),lit=Mean("literacy"),city=Mean("city")});
            var live=strata.Where(x=>x["living"]!=null && (double)x["people"]>0).ToArray();
            double? living=live.Length>0?live.Sum(x=>(double)x["people"]*(double)x["living"])/live.Sum(x=>(double)x["people"]):(double?)null;
            var byProf=rows.SelectMany(x=>x["profs"]).Where(x=>(double)x["heads"]>0).GroupBy(x=>(string)x["id"])
                .Select(group=>new JObject{["id"]=group.Key,["label"]=group.First()["name"],["p"]=group.First()["p"],["value"]=group.Sum(x=>(double)x["heads"])});
            var report=new JObject{["rows"]=rows,["strata"]=strata,["profList"]=profs,["staple"]=staple<0?null:tables["goods"][staple]["id"],
                ["watched"]=Pop!=null,["nat"]=nat,["nid"]=tables["nations"][me]["id"],["lit"]=Mean("literacy"),["totals"]=totals,
                ["living"]=living,["standard"]=Standard(living),["palette"]=new JArray(Palette),["byProfession"]=Composition(byProf),
                ["byState"]=Composition(rows.Select(x=>new JObject{["id"]=x["id"],["label"]=x["name"],["value"]=x["people"]}))};
            if(strength!=null&&strengthNation==me)
            {
                var positive=Enumerable.Range(0,np).Where(p=>strength[p]>0).Select(p=>new JObject{
                    ["id"]=profs[p]["id"],["label"]=profs[p]["name"],["p"]=p,["value"]=strength[p]});
                report["strengthRows"]=new JArray(positive);
                report["byStrength"]=Composition(positive);
            }
            return report;
        }

        static JArray Composition(IEnumerable<JObject> items)
        {
            var list=items.Where(x=>(double)x["value"]>0).OrderByDescending(x=>(double)x["value"]).ToList();
            var top=list.Take(5).ToList();
            for(int i=0;i<top.Count;i++) top[i]["color"]=(int?)top[i]["p"] is int p && p<Palette.Length ? Palette[p] : Colors[i];
            if(list.Count>5) top.Add(new JObject{["label"]="+"+(list.Count-5)+" more",["color"]="#7b8087",["value"]=list.Skip(5).Sum(x=>(double)x["value"])});
            top=top.OrderByDescending(x=>(double)x["value"]).ToList();
            double total=top.Sum(x=>(double)x["value"]),x0=0,y0=0,w=400,h=170;
            var area=top.Select(x=>(double)x["value"]/total*68000).ToArray();
            for(int i=0;i<top.Count;)
            {
                double side=Math.Min(w,h);
                double Worst(int end)
                {
                    var group=area.Skip(i).Take(end-i).ToArray();
                    double sum=group.Sum();
                    return Math.Max(side*side*group.Max()/(sum*sum),sum*sum/(side*side*group.Min()));
                }
                int j=i+1;
                while(j<top.Count && Worst(j+1)<=Worst(j)) j++;
                bool column=w>=h;
                double width=j==top.Count?(column?w:h):area.Skip(i).Take(j-i).Sum()/side;
                double cursor=column?y0:x0;
                for(int a=i;a<j;a++)
                {
                    double size=a==j-1?(column?y0+h:x0+w)-cursor:area[a]/width;
                    top[a]["x"]=column?x0:cursor;top[a]["y"]=column?cursor:y0;
                    top[a]["w"]=column?width:size;top[a]["h"]=column?size:width;
                    cursor+=size;
                }
                if(column) {x0+=width;w-=width;} else {y0+=width;h-=width;}
                i=j;
            }
            return new JArray(top);
        }
    }
}
