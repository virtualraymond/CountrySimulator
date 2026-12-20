using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeTreasury
    {
        JObject TaxInputs() => new JObject {
            ["week"]=week, ["on"]=Row(f,"on",5), ["rate"]=Row(f,"rate",5),
            ["upper"]=Get(f,"band",3*n+2), ["total"]=Row(f,"revTotal",6),
            ["base"]=Row(a,"taxBaseE",5), ["ok"]=Row(a,"taxBaseOk",5),
            ["other"]=Get(a,"otherE"), ["otherOk"]=Get(a,"otherOk") };

        void Track()
        {
            if(a["taxBaseE"] is not JObject basis || w.Column(basis).Length!=count*5)
            {
                a["taxBaseE"]=w.AddColumn(new double[count*5]);
                a["taxBaseOk"]=w.AddColumn(new byte[count*5]);
                a["otherE"]=w.AddColumn(new double[count]);
                a["otherOk"]=w.AddColumn(new byte[count]);
                a["taxSeen"]=w.AddColumn(new double[count*6]);
                a["taxSeenWeek"]=w.AddColumn(Enumerable.Repeat(-1,count).ToArray());
            }
            if(!date.MonthEnd) return;
            var p=TaxInputs();
            p["track"]=true;
            p["last"]=Get(a,"taxSeenWeek");
            p["seen"]=Row(a,"taxSeen",6);
            var r=BudgetDesk.Run(p);
            for(int i=0;i<5;i++)
            {
                Set("taxBaseE",Scalar.Real(r["base"][i]),5*n+i);
                Set("taxBaseOk",Scalar.Integer(r["ok"][i]),5*n+i);
            }
            Set("otherE",Scalar.Real(r["other"]));
            Set("otherOk",Scalar.Integer(r["otherOk"]));
            for(int i=0;i<6;i++) Set("taxSeen",Scalar.Real(p["total"][i]),6*n+i);
            Set("taxSeenWeek",week);
        }

        void Orders(JObject band)
        {
            var p=TaxInputs();
            foreach(var k in new[]{"S","hi","cash","st"}) p[k]=band[k];
            p["lag"]=d["lag"];
            p["commands"]=new JArray("set_tax","set_tax_on","set_duty","set_spending","repay_now",
                "nudge","setTariff","startCampaign","setTariffLevel");
            p["debt"]=Get(nations,"debt");
            p["output"]=Get(nations,"outputYear");
            p["revenue"]=Get(nations,"revenueYear");
            p["clout"]=politics?["clout"]!=null?Row(politics,"clout",8):new JArray(Enumerable.Repeat(.125,8));
            p["stance"]=new JArray(new JArray(0,1,0,-1,-2,-1,0,0),new JArray(1,1,0,1,-2,1,0,0),
                new JArray(0,0,0,-1,-1,0,0,0),new JArray(-2,0,0,1,0,1,0,0),new JArray(-1,-1,0,2,0,1,0,0));
            p["minimum"]=new JArray(0,0,0,0,0);
            p["aiMin"]=new JArray(.6,.55,0,0,0);
            p["maximum"]=new JArray(1.5,1,.5,.2,0);
            p["upperMin"]=.05; p["upperMax"]=.2; p["dutyMin"]=0;
            p["taxIds"]=new JArray("head","land","duty","profit","income");
            p["lastQ"]=Row(f,"lastQ",5);
            var next=new GameDate(week+1,Scalar.Integer(w.State["startYear"]));
            p["quarter"]=4*next.Year+next.Month/3;
            p["lastStep"]=Get(a,"lastStep"); p["lastTax"]=Get(a,"lastTax");
            p["lastNote"]=Get(a,"lastGuaranteeNote");
            p["surplus"]=Get(a,"surplusWeeks"); p["short"]=Get(a,"shortWeeks");
            p["campaign"]=At(politics?["campaign"],n) is JObject;
            p["cap"]=cap; p["forced"]=Flag(f,"forced");
            p["lineIds"]=new JArray("admin","education","health","police","subsidies","infra","state_works",
                "relief","works","interest","repay","food_guarantee","export_subsidy","politics","buyout",
                "bank_rescue","licences","embassies");
            p["level"]=Row(f,"level",18);
            p["need"]=Row(f,"need",18);
            p["direct"]=mode=="unclaimed" || politics?["law"]==null;
            p["noTariff"]=mode=="auto";
            int leader=(int)Get(w.State["diplo"],"union",n,-1);
            p["member"]=leader>=0 && leader!=n;
            p["tariff"]=Get(nations,"tariffLevel");
            p["law"]=Get(politics,"law",21*n+1);
            p["lawGroup"]="tariff";
            p["levels"]=new JArray(0,.5,.5);
            p["tariffs"]=new JArray("tariff.free_trade_0","tariff.moderate_10","tariff.protectionist_25");
            var prepared=new BudgetDesk.Orders(p);
            while(true)
            {
                var r=prepared.Attempt();
                if(r["need"]!=null)
                {
                    string key=Scalar.Text(r["need"]);
                    p[key]=Lookup(key);
                    continue;
                }
                foreach(var e in r["effects"])
                {
                    if(Scalar.Text(e["cmd"]) is string cmd) Issue(cmd,(JObject)e["args"]);
                    if(Scalar.OptionalFlag(e["tax"])==true) Set("lastTax",week);
                    if(Scalar.OptionalFlag(e["note"])==true) Set("lastGuaranteeNote",week);
                    if(Scalar.Text(e["act"]) is string act) Reason(act,(JObject)e);
                    if(Scalar.OptionalFlag(e["step"])==true) Set("lastStep",week);
                    if(Scalar.OptionalFlag(e["reset"])==true) Set("surplusWeeks",0);
                }
                return;
            }
        }

        bool Knows(string id)
        {
            var techs=w.Data["techs"];
            int index=Scalar.OptionalInteger(techs?["index"]?[id])??-1;
            return index>=0 && Get(nations,"tech",n*((JArray)techs["rows"]).Count+index)==1;
        }
        bool Open(int tax) => w.Data["techs"]!=null
            ? Knows(tax==2?"T-28":tax==3?"T-36":"T-42")
            : Get(f,"testTech",n*5+tax,tax==2?1:0)==1;

        JToken Lookup(string key)
        {
            var rows=new JArray();
            switch(key)
            {
                case "bureau": return Bureau();
                case "duties":
                    if(Get(f,"on",n*5+2)!=0 && Open(2))
                        foreach(var id in new[]{"sugar","tea","coffee","tobacco","liquor","wine"})
                            if(Scalar.OptionalInteger(w.Data["goods"]["index"][id]) is int g)
                                rows.Add(new JObject { ["id"]=id,["g"]=g,["rate"]=Get(f,"duty",n*goods+g) });
                    return rows;
                case "adopt":
                    for(int s=0;s<Scalar.Integer(w.State["dims"]["nStates"]);s++)
                        if(Get(w.State["states"],"nation",s)==n) rows.Add(Get(f,"collect",s));
                    return new JObject { ["collect"]=rows,["profit"]=Open(3),["income"]=Open(4) };
                case "licences":
                    EnsureLevies();
                    return new JArray(f["nudges"].Where(x=>Scalar.Integer(x["nation"])==n && Scalar.Text(x["kind"])=="licence").Select(x=>x["id"]));
                case "campaignGate":
                    int step=(int)Get(politics,"law",21*n+1)-1;
                    return step>=0 && NativePolitics.RetryWeek(w,n,1,step)<=week+1 &&
                        NativePolitics.CampaignOpen(w,n,1,step)==null;
                case "subsidies": return Subsidies();
                default: throw new InvalidOperationException("Unknown budget observation "+key);
            }
        }

        void EnsureLevies()
        {
            bool Missing(JToken obj,string key,int size) => obj[key] is not JObject marker || w.Column(marker).Length!=size;
            if(Missing(f,"stamp",2*count))
            {
                var stamp=new double[2*count];
                for(int j=0;j<count;j++) stamp[2*j]=.01;
                f["stamp"]=w.AddColumn(stamp);
            }
            if(Missing(f,"stampQ",2*count)) f["stampQ"]=w.AddColumn(Enumerable.Repeat(-1,2*count).ToArray());
            if(Missing(f,"levyTotal",3*count)) f["levyTotal"]=w.AddColumn(new double[count*3]);
            if(Missing(f,"subsidyTotal",count)) f["subsidyTotal"]=w.AddColumn(new double[count]);
            f["nudges"]??=new JArray();
            f["nudgeId"]??=1;
            if(f.Remove("invited"))
            {
                f["nudges"]=new JArray(f["nudges"].Where(x=>Scalar.Text(x["kind"])!="invite"));
                if(politics?["mods"] is JArray mods)
                    politics["mods"]=new JArray(mods.Where(m=>Scalar.Text(m["code"])!="invite"));
            }
            if(Missing(w.State["flows"],"levyWeek",count)) w.State["flows"]["levyWeek"]=w.AddColumn(new double[count]);
        }

        JArray Subsidies()
        {
            var rows=new JArray();
            int law=(int)Get(nations,"tariffLevel");
            var book=(w.State["trade"] as JObject)?["book"];
            double par=Get(nations,"par");
            for(int g=0;g<goods;g++)
                foreach(bool export in new[]{true,false})
                {
                    string field=export?"tariffExp":"tariffImp";
                    int index=n*goods+g;
                    double level=Get(nations,field,index);
                    if(level>=0) continue;
                    double change=Get(nations,field+"Wk",index,-1000000);
                    if(change>-1000000 && week-change>1 && week-change<13) continue;
                    double part=(law==1 && !export?.2:.5)*(level==-1?.25:level==-2?.5:1);
                    double total=0;
                    for(int m=0;m<count;m++) if(m!=n)
                        total+=Get(book,"year",((export?m*count+n:n*count+m)*goods)+g);
                    rows.Add(new JObject { ["good"]=w.Data["goods"]["rows"][g]["id"],
                        ["dir"]=export?"export":"import",["level"]=law==0?0:1,["part"]=part,
                        ["trade"]=total/(par==0?1:par) });
                }
            return rows;
        }
    }
}
