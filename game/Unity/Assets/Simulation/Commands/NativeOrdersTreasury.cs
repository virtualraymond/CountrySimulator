using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeOrders
    {
        public static JObject CheckNudge(NativeWorld w, int n, JObject args)
        {
            var tables=NativeData.Tables(w.Data);
            var cmd=new JObject { ["kind"]="nudge", ["nation"]=tables["nations"][n]["id"], ["args"]=args };
            return ValidateTreasury(w,cmd,tables,out _);
        }

        static JObject ValidateTreasury(NativeWorld w, JObject cmd, GameTables tables, out JObject b)
        {
            var s=w.State;
            var f=s["fiscal"];
            var p=OrderPacket(cmd);
            var a=p["args"];
            int n=OrderNation(tables,cmd);
            p["fiscal"]=Truthy(f);
            p["repay"]=At(w,f?["repayOrder"],n);
            JObject Find(JToken id) => s["buildings"].OfType<JObject>().FirstOrDefault(b=>JToken.DeepEquals(b["id"],id));
            int Host(JToken building) => (int)At(w,s["states"]["nation"],(int)building["state"]);
            b=null;
            if (Truthy(f) && n>=0 && (string)cmd["kind"]=="nudge")
            {
                OrderLevies(w);
                var mine=new JArray();
                foreach (JObject item in f["nudges"])
                {
                    if ((int)item["nation"]!=n) continue;
                    var copy=(JObject)item.DeepClone();
                    copy["book"]=(string)item["kind"]=="guarantee"?Find(item["building"])?["book"]??0:0;
                    mine.Add(copy);
                }
                p["nudges"]=mine;
                p["rateMax"]=.1;
                p["licences"]=1;
                p["years"]=2;
                p["revenue"]=At(w,f["taxYear"]??s["nations"]["revenueYear"],n)??0;
                b=Find(a["building"]);
                if (b!=null)
                {
                    string type=(string)b["type"];
                    p["building"]=new JObject { ["host"]=Host(b),["type"]=type,["plot"]=Truthy(b["plot"]),
                        ["closed"]=Truthy(b["closed"]),["private"]=((int?)b["ownerType"]??3)==3,["book"]=b["book"]??0 };
                    // saleOffer excludes fixed and infrastructure buildings before
                    // calculating price. Zero levels still permit a standing order.
                    p["offer"]=!Truthy(b["closed"]) && !Truthy(b["plot"]) && (b["into"]==null || b["into"].Type==JTokenType.Null)
                        && (double?)b["capacity"]>0 && type is not ("trade_centre" or "school" or "construction" or "railway"
                            or "port" or "wagons" or "wagonyard" or "canal" or "levee" or "harbour")
                        && (bool?)tables.Find("buildings",type)?["public"]!=true;
                    p["forced"]=(double?)At(w,s["lawFx"]?["privatize"],n)>0;
                    p["blocked"]=!Truthy(s["politics"]) || (double?)At(w,s["lawFx"]?["privateInvest"],n)==0;
                }
            }
            return TreasuryOrders.Run(p,tables);
        }

        static void Treasury(NativeWorld w, JObject cmd, JArray reasons, JObject scratch, GameTables tables)
        {
            var s=w.State;
            var f=s["fiscal"];
            var a=cmd["args"] as JObject ?? new JObject();
            int n=OrderNation(tables,cmd);
            int Host(JToken building) => (int)At(w,s["states"]["nation"],(int)building["state"]);
            var r=ValidateTreasury(w,cmd,tables,out var b);
            if (r["code"]!=null) OrderReject(w,cmd,r["code"]);
            else if (r["issue"]!=null) ((JArray)f["issueOrders"]).Add(r["issue"]);
            else if (r["repay"]!=null) Put(w,f["repayOrder"],n,r["repay"]);
            else if (a["cancel"]!=null)
                f["nudges"]=new JArray(f["nudges"].Where(x=>(int)x["nation"]!=n || !JToken.DeepEquals(x["id"],a["cancel"])));
            else if ((string)a["kind"]=="privatize")
            {
                if ((bool)a["on"]) b["saleNation"]=n;
                else b.Remove("saleNation");
            }
            else if ((string)a["kind"]=="subsidy")
            {
                JArray Carriers() => new JArray("wagonyard","railway","port");
                var current=f["fullSubsidy"]?[n] as JArray ?? Carriers();
                if (a["building"]!=null)
                {
                    bool previous=(bool?)b["subsidyOrder"]??current.Any(x=>(string)x==(string)b["type"]);
                    b["subsidyOrder"]=(bool?)a["on"]??!previous;
                }
                else
                {
                    var old=current.FirstOrDefault(x=>(string)x==(string)a["type"]);
                    bool on=(bool?)a["on"]??(old==null);
                    if (on && old==null) current.Add(a["type"]);
                    else if (!on) old?.Remove();
                    f["fullSubsidy"] ??= new JArray(Enumerable.Range(0,(int)s["dims"]["nNations"]).Select(_=>Carriers()));
                    f["fullSubsidy"][n]=current;
                    foreach (JObject row in s["buildings"])
                        if ((string)row["type"]==(string)a["type"] && Host(row)==n) row["subsidyOrder"]=on;
                }
            }
            else
            {
                int id=(int)f["nudgeId"];
                f["nudgeId"]=id+1;
                double duration=(string)a["kind"]=="guarantee"?1040:(double?)a["weeks"]>0?(double)a["weeks"]:1e9;
                ((JArray)f["nudges"]).Add(new JObject { ["id"]=id,["nation"]=n,["kind"]=a["kind"],["type"]=a["type"],
                    ["state"]=-1,["building"]=a["building"],["rate"]=a["rate"]??0,["until"]=(int)s["week"]+duration });
            }
        }
    }
}
