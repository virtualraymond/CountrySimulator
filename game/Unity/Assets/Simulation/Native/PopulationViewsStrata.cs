using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class PopulationViews
    {
        JArray Strata()
        {
            var rows=new JArray();
            void Add(string id,string name,string icon,string[] ids)
            {
                var ps=Enumerable.Range(0,np).Where(p=>ids.Contains((string)tables["professions"][p]["id"])).ToArray();
                double people=0,wages=0,earners=0,levels=0,food=0;
                var profs=new List<JObject>();
                foreach(int p in ps)
                {
                    double heads=0,wn=0,wd=0,ln=0,fn=0;
                    foreach(int s in own)
                    {
                        int i=s*np+p;
                        double h=Num(H,"heads",i),wage=Num(L,"wage",i);
                        if(h<=0) continue;
                        heads+=h;ln+=h*Living(i);fn+=h*Num(H,"foodFill",i);
                        if(wage>0) {wn+=h*wage;wd+=h;}
                    }
                    people+=heads;wages+=wn;earners+=wd;levels+=ln;food+=fn;
                    if(heads<=0) continue;
                    var prof=Profession(p);
                    prof["heads"]=heads;
                    if(wd>0) prof["wage"]=wn/wd;
                    profs.Add(prof);
                }
                var row=JObject.FromObject(new {id,name,icon,people,books=Books(ps,id=="upper"),
                    profs=profs.OrderByDescending(x=>(double)x["heads"])});
                if(earners>0) row["wage"]=wages/earners;
                if(people>0) {row["living"]=levels/people;row["fed"]=food/people;}
                row["standard"]=Standard((double?)row["living"]);
                rows.Add(row);
            }
            Add("lower","Lower","worker",new[]{"cottagers","servants","hands","operatives"});
            Add("middle","Middle","book",new[]{"farmers","mechanics","bookkeepers","bureaucrats","clergymen","officers","merchants","professionals"});
            Add("upper","Upper","crown",new[]{"proprietors","gentry"});
            return rows;
        }

        JObject Books(int[] ps,bool upper)
        {
            if(H["incomeLast"]==null || np==0) return null;
            var dues=new double[ns];
            if(upper) foreach(var b in world.State["buildings"])
                if((bool?)b["plot"]==true && WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.RevDues)>0) dues[(int)b["state"]]+=WeeklyAccount.Read(b["acct"],WeeklyAccount.Field.RevDues);
            int ge=tables.Has("methods")?tables["professions"].IndexOf("gentry"):-1;
            var services=tables.Has("services")?tables.Rows("services").ToArray():
                tables.Rows("goods").Where((_,i)=>MarketOrder.ServiceSlot(tables,i)).ToArray();
            var tax=new double[5];
            var products=new Dictionary<string,JObject>();
            double income=0;
            foreach(int p in ps)
            {
                double inc=0;
                var tx=new double[5];
                foreach(int s in own)
                {
                    int i=s*np+p;
                    inc+=Num(H,"incomeLast",i);
                    if(p==ge) inc+=dues[s];
                    for(int k=0;k<5;k++) tx[k]+=Num(H,"taxG",i*5+k);
                }
                income+=inc;
                for(int k=0;k<5;k++) tax[k]+=tx[k];
                foreach(bool service in new[]{false,true})
                {
                    int width=service?services.Length:ng;
                    var m=world.State[service?"services":"markets"];
                    for(int j=0;j<width;j++)
                    {
                        var r=service?services[j]:tables["goods"][j];
                        double cost=0,px=0;
                        foreach(int s in own)
                        {
                            double c=Num(H,service?"buyK":"buyG",(s*np+p)*width+j);
                            if(c<=0) continue;
                            double b=Num(m,"base",s*width+j,service?0:(double?)r["basePrice"]??1);
                            cost+=c;
                            if(b>0) px+=c*Num(m,"pe",s*width+j)/b;
                        }
                        if(cost<=0) continue;
                        string kind=service?"service":"good",id=(string)r["id"],key=kind+":"+id;
                        if(!products.TryGetValue(key,out var item))
                            products[key]=item=JObject.FromObject(new {kind,id,name=service&&!tables.Has("services")?id:(string)r["name"]??id,cost=0,pw=0,pc=0});
                        item["cost"]=(double)item["cost"]+cost;
                        if(px>0) {item["pw"]=(double)item["pw"]+cost*(px/cost);item["pc"]=(double)item["pc"]+cost;}
                    }
                }
            }
            if(upper) tax[4]+=Num(H,"ownTax",me);
            var goods=products.Values.OrderByDescending(x=>(double)x["cost"]).ToArray();
            foreach(var x in goods)
            {
                x["px"]=(double)x["pc"]>0?(double)x["pw"]/(double)x["pc"]:(double?)null;
                x.Remove("pw");x.Remove("pc");
            }
            return JObject.FromObject(new {income,spend=goods.Sum(x=>(double)x["cost"]),tax=new {head=tax[0],land=tax[1],duty=tax[2],income=tax[4]},goods});
        }
    }
}
