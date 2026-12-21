using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePublicFinance
    {
        sealed partial class Week
        {
            static JArray Carriers()=>new JArray("wagonyard","railway","port");
            void Levies()
            {
                if(D(f,"stamp")?.Length!=2*nn)
                {
                    var stamp=D(f,"stamp",2*nn);
                    for(int n=0;n<nn;n++) stamp[2*n]=.01;
                }
                if(!(f["stampQ"] is JObject q) || w.Column(q).Length!=nn*2)
                    f["stampQ"]=w.AddColumn(Enumerable.Repeat(-1,nn*2).ToArray());
                var levy=D(f,"levyTotal",nn*3);
                var subsidy=D(f,"subsidyTotal",nn);
                var nudges=f["nudges"] as JArray??(JArray)(f["nudges"]=new JArray());
                f["nudgeId"]??=1;
                if(f["invited"]!=null)
                {
                    ((JObject)f).Remove("invited");
                    foreach(var x in nudges.Where(x=>Scalar.Text(x["kind"])=="invite").ToArray()) x.Remove();
                    if(pol?["mods"] is JArray mods)
                        foreach(var m in mods.Where(x=>Scalar.Text(x["code"])=="invite").ToArray()) m.Remove();
                }
                var weekly=D(fl,"levyWeek",nn);
                int tech=tables.Has("techs")?tables["techs"].IndexOf("T-36"):-1;
                var sites=state["sites"] as JArray??new JArray();
                for(int i=0;i<sites.Count;i++)
                {
                    var site=sites[i];
                    if(On(site["stamp"])||On(site["done"])||On(site["abandoned"])) continue;
                    site["stamp"]=1;
                    if((Scalar.OptionalInteger(site["ownerType"])??3)!=3 || (Scalar.Text(site["purpose"])??"private")!="private" || Scalar.OptionalInteger(site["age"])>1) continue;
                    int s=Scalar.Integer(site["state"]),n=Nation(s),owner=Scalar.Integer(site["owner"]);
                    if(tables.Has("techs") && (tech<0 || V(nat,"tech",n*tables["techs"].Count+tech)!=1)) continue;
                    double rate=V(f,"stamp",2*n+1),cost=Scalar.OptionalReal(site["cost"])??0;
                    double paid=Math.Min(rate*cost*V(f,"collect",s,1),Math.Max(0,V(nat,"ownersCash",owner)));
                    if(!(paid>0)) continue;
                    double got=NativeTrade.PayAcross(w,reasons,scratch,3,owner,4,n,paid);
                    levy[3*n+1]+=got; weekly[n]+=got;
                    Reason(n,"stamp",got,("rate",rate),("cost",cost))["target"]=new JObject{["type"]="site",["id"]=i};
                }
                foreach(var x in nudges.Where(x=>Scalar.Text(x["kind"])=="subsidy").ToArray())
                {
                    int n=Scalar.Integer(x["nation"]);
                    if(!(f["fullSubsidy"] is JArray)) f["fullSubsidy"]=new JArray(Enumerable.Range(0,nn).Select(_=>Carriers()));
                    var lists=(JArray)f["fullSubsidy"];
                    if(!(lists[n] is JArray)) lists[n]=Carriers();
                    if(!lists[n].Values<string>().Contains(Scalar.Text(x["type"]))) ((JArray)lists[n]).Add(x["type"]);
                    x.Remove();
                }
                void Subsidize(int n,int b,double value)
                {
                    var bd=buildings[b];
                    NativeMoney.Pay(w,4,n,1,b,value);
                    BookSpend(w,n,4,value,BuildingMetrics.StateOf(bd));
                    subsidy[n]+=value;
                    if(bd["acct"] is JObject a) WeeklyAccount.Put(a,WeeklyAccount.Field.Profit,WeeklyAccount.Read(a,WeeklyAccount.Field.Profit)+value);
                }
                Dictionary<(int,string),List<int>> licences=null;
                int guarantees=0;
                foreach(var order in nudges)
                {
                    if(!(Scalar.OptionalInteger(order["until"])>week)) continue;
                    string kind=Scalar.Text(order["kind"]);
                    if(kind=="guarantee") guarantees++;
                    if(kind!="licence") continue;
                    licences??=new Dictionary<(int,string),List<int>>();
                    var key=(Scalar.Integer(order["nation"]),Scalar.Text(order["type"]));
                    if(!licences.ContainsKey(key)) licences.Add(key,new List<int>());
                }
                // Index exact scalar IDs only. Complex or floating tokens retain DeepEquals scans.
                var ids=guarantees>1 ? new Dictionary<JToken,int>(JToken.EqualityComparer) : null;
                int missing=buildings.Count;
                var defaults=new HashSet<string>(Carriers().Values<string>());
                var byNation=new HashSet<string>[nn];
                var orders=f["fullSubsidy"] as JArray;
                for(int n=0;n<nn;n++)
                    byNation[n]=orders!=null && n<orders.Count && orders[n] is JArray types
                        ? new HashSet<string>(types.Values<string>()) : defaults;
                for(int b=0;b<buildings.Count;b++)
                {
                    var bd=buildings[b];
                    int n=Nation(BuildingMetrics.StateOf(bd));
                    string type=BuildingMetrics.KindOf(bd);
                    if(licences!=null && licences.TryGetValue((n,type),out var matches) &&
                        (Scalar.OptionalInteger(bd["ownerType"])??3)==3 && !On(bd["closed"])) matches.Add(b);
                    if(ids!=null)
                    {
                        var id=bd["id"];
                        if(id==null) missing=Math.Min(missing,b);
                        else if((id.Type==JTokenType.String || id.Type==JTokenType.Integer) && !ids.ContainsKey(id))
                            ids.Add(id,b);
                    }
                    bool enabled=!On(bd["plot"]) && !On(bd["closed"]) && type!="construction" &&
                        (Scalar.OptionalFlag(bd["subsidyOrder"])??byNation[n].Contains(type));
                    if(!enabled)
                    {
                        if(On(bd["subsidised"])) { bd["subsidised"]=false; bd["subsidyWeek"]=0; }
                        continue;
                    }
                    bd["subsidised"]=true;
                    double loss=-(WeeklyAccount.Optional(bd["acct"],WeeklyAccount.Field.Profit)??0);
                    NativeWorld.Put(bd,"subsidyWeek",loss>0?loss:0);
                    if(loss>0) Subsidize(n,b,loss);
                }
                foreach(var x in nudges.ToArray())
                {
                    if(!(Scalar.OptionalInteger(x["until"])>week)) { x.Remove(); continue; }
                    int n=Scalar.Integer(x["nation"]);
                    if(Scalar.Text(x["kind"])=="licence")
                    {
                        foreach(int b in licences[(n,Scalar.Text(x["type"]))])
                        {
                            var bd=buildings[b];
                            double amount=Scalar.Real(x["rate"])*Math.Max(0,WeeklyAccount.Optional(bd["acct"],WeeklyAccount.Field.Revenue)??0);
                            if(!(amount>0)) continue;
                            NativeMoney.Pay(w,1,b,4,n,amount);
                            levy[n*3+2]+=amount; weekly[n]+=amount;
                            WeeklyAccount.Put(bd["acct"],WeeklyAccount.Field.Profit,WeeklyAccount.Read(bd["acct"],WeeklyAccount.Field.Profit)-amount);
                        }
                    }
                    else if(Scalar.Text(x["kind"])=="guarantee")
                    {
                        int b=0;
                        var target=x["building"];
                        if(ids!=null && target==null) b=missing;
                        else if(ids!=null && (target.Type==JTokenType.String || target.Type==JTokenType.Integer))
                        {
                            if(!ids.TryGetValue(target,out b)) b=buildings.Count;
                        }
                        else while(b<buildings.Count && !JToken.DeepEquals(buildings[b]["id"],target)) b++;
                        if(b==buildings.Count || Nation(Scalar.Integer(buildings[b]["state"]))!=n) { x["until"]=week; continue; }
                        double gap=.05/52*(Scalar.OptionalReal(buildings[b]["book"])??0)-(WeeklyAccount.Optional(buildings[b]["acct"],WeeklyAccount.Field.Profit)??0);
                        if(gap>0) Subsidize(n,b,gap);
                    }
                }
            }
        }
    }
}
