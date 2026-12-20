using System;
using System.Linq;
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
                    foreach(var x in nudges.Where(x=>(string)x["kind"]=="invite").ToArray()) x.Remove();
                    if(pol?["mods"] is JArray mods)
                        foreach(var m in mods.Where(x=>(string)x["code"]=="invite").ToArray()) m.Remove();
                }
                var weekly=D(fl,"levyWeek",nn);
                int tech=tables.Has("techs")?tables["techs"].IndexOf("T-36"):-1;
                var sites=state["sites"] as JArray??new JArray();
                for(int i=0;i<sites.Count;i++)
                {
                    var site=sites[i];
                    if(On(site["stamp"])||On(site["done"])||On(site["abandoned"])) continue;
                    site["stamp"]=1;
                    if(((int?)site["ownerType"]??3)!=3 || ((string)site["purpose"]??"private")!="private" || (int?)site["age"]>1) continue;
                    int s=(int)site["state"],n=Nation(s),owner=(int)site["owner"];
                    if(tables.Has("techs") && (tech<0 || V(nat,"tech",n*tables["techs"].Count+tech)!=1)) continue;
                    double rate=V(f,"stamp",2*n+1),cost=(double?)site["cost"]??0;
                    double paid=Math.Min(rate*cost*V(f,"collect",s,1),Math.Max(0,V(nat,"ownersCash",owner)));
                    if(!(paid>0)) continue;
                    double got=NativeTrade.PayAcross(w,reasons,scratch,3,owner,4,n,paid);
                    levy[3*n+1]+=got; weekly[n]+=got;
                    Reason(n,"stamp",got,("rate",rate),("cost",cost))["target"]=new JObject{["type"]="site",["id"]=i};
                }
                foreach(var x in nudges.Where(x=>(string)x["kind"]=="subsidy").ToArray())
                {
                    int n=(int)x["nation"];
                    if(!(f["fullSubsidy"] is JArray)) f["fullSubsidy"]=new JArray(Enumerable.Range(0,nn).Select(_=>Carriers()));
                    var lists=(JArray)f["fullSubsidy"];
                    if(!(lists[n] is JArray)) lists[n]=Carriers();
                    if(!lists[n].Values<string>().Contains((string)x["type"])) ((JArray)lists[n]).Add(x["type"]);
                    x.Remove();
                }
                void Subsidize(int n,int b,double value)
                {
                    var bd=buildings[b];
                    NativeMoney.Pay(w,4,n,1,b,value);
                    BookSpend(w,n,4,value,(int)bd["state"]);
                    subsidy[n]+=value;
                    if(bd["acct"] is JObject a) NativeWorld.Put(a,"profit",(double)a["profit"]+value);
                }
                var defaults=Carriers();
                for(int b=0;b<buildings.Count;b++)
                {
                    var bd=buildings[b];
                    int n=Nation((int)bd["state"]);
                    var list=f["fullSubsidy"]?[n] as JArray??defaults;
                    bool enabled=!On(bd["plot"]) && !On(bd["closed"]) && (string)bd["type"]!="construction" &&
                        ((bool?)bd["subsidyOrder"]??list.Values<string>().Contains((string)bd["type"]));
                    if(!enabled)
                    {
                        if(On(bd["subsidised"])) { bd["subsidised"]=false; bd["subsidyWeek"]=0; }
                        continue;
                    }
                    bd["subsidised"]=true;
                    double loss=-((double?)bd["acct"]?["profit"]??0);
                    NativeWorld.Put(bd,"subsidyWeek",loss>0?loss:0);
                    if(loss>0) Subsidize(n,b,loss);
                }
                foreach(var x in nudges.ToArray())
                {
                    if(!((int?)x["until"]>week)) { x.Remove(); continue; }
                    int n=(int)x["nation"];
                    if((string)x["kind"]=="licence")
                    {
                        for(int b=0;b<buildings.Count;b++)
                        {
                            var bd=buildings[b];
                            if((string)bd["type"]!=(string)x["type"] || Nation((int)bd["state"])!=n ||
                                ((int?)bd["ownerType"]??3)!=3 || On(bd["closed"])) continue;
                            double amount=(double)x["rate"]*Math.Max(0,(double?)bd["acct"]?["revenue"]??0);
                            if(!(amount>0)) continue;
                            NativeMoney.Pay(w,1,b,4,n,amount);
                            levy[n*3+2]+=amount; weekly[n]+=amount;
                            NativeWorld.Put(bd["acct"],"profit",(double)bd["acct"]["profit"]-amount);
                        }
                    }
                    else if((string)x["kind"]=="guarantee")
                    {
                        int b=0;
                        while(b<buildings.Count && !JToken.DeepEquals(buildings[b]["id"],x["building"])) b++;
                        if(b==buildings.Count || Nation((int)buildings[b]["state"])!=n) { x["until"]=week; continue; }
                        double gap=.05/52*((double?)buildings[b]["book"]??0)-((double?)buildings[b]["acct"]?["profit"]??0);
                        if(gap>0) Subsidize(n,b,gap);
                    }
                }
            }
        }
    }
}
