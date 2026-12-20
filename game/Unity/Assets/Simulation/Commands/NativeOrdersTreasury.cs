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

        static JObject ValidateTreasury(NativeWorld w, JObject cmd, GameTables tables, out JObject b, JObject scratch=null)
        {
            var s=w.State;
            var f=s["fiscal"];
            var p=OrderPacket(cmd);
            var a=p["args"];
            int n=OrderNation(tables,cmd);
            p["fiscal"]=Truthy(f);
            p["repay"]=At(w,f?["repayOrder"],n);
            var targets=scratch?.Annotation<Targets>();
            JObject Find(JToken id)
            {
                var buildings=(JArray)s["buildings"];
                int i=(targets??=new Targets()).Find(buildings,id);
                return i<0 ? null : (JObject)buildings[i];
            }
            int Host(JToken building) => Scalar.Integer(At(w,s["states"]["nation"],Scalar.Integer(building["state"])));
            b=null;
            if (Truthy(f) && n>=0 && Scalar.Text(cmd["kind"])=="nudge")
            {
                OrderLevies(w);
                var mine=new JArray();
                foreach (JObject item in f["nudges"])
                {
                    if (Scalar.Integer(item["nation"])!=n) continue;
                    var copy=(JObject)item.DeepClone();
                    copy["book"]=Scalar.Text(item["kind"])=="guarantee"?Find(item["building"])?["book"]??0:0;
                    mine.Add(copy);
                }
                p["nudges"]=mine;
                p["rateMax"]=.1;
                p["licences"]=1;
                p["years"]=2;
                p["revenue"]=At(w,f["taxYear"]??s["nations"]["revenueYear"],n)??0;
                if (a["building"]!=null || Scalar.Text(a["kind"]) is not ("licence" or "subsidy"))
                    b=Find(a["building"]);
                if (b!=null)
                {
                    string type=Scalar.Text(b["type"]);
                    p["building"]=new JObject { ["host"]=Host(b),["type"]=type,["plot"]=Truthy(b["plot"]),
                        ["closed"]=Truthy(b["closed"]),["private"]=(Scalar.OptionalInteger(b["ownerType"])??3)==3,["book"]=b["book"]??0 };
                    // saleOffer excludes fixed and infrastructure buildings before
                    // calculating price. Zero levels still permit a standing order.
                    p["offer"]=!Truthy(b["closed"]) && !Truthy(b["plot"]) && (b["into"]==null || b["into"].Type==JTokenType.Null)
                        && Scalar.OptionalReal(b["capacity"])>0 && type is not ("trade_centre" or "school" or "construction" or "railway"
                            or "port" or "wagons" or "wagonyard" or "canal" or "levee" or "harbour")
                        && Scalar.OptionalFlag(tables.Find("buildings",type)?["public"])!=true;
                    p["forced"]=Scalar.OptionalReal(At(w,s["lawFx"]?["privatize"],n))>0;
                    p["blocked"]=!Truthy(s["politics"]) || Scalar.OptionalReal(At(w,s["lawFx"]?["privateInvest"],n))==0;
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
            int Host(JToken building) => Scalar.Integer(At(w,s["states"]["nation"],Scalar.Integer(building["state"])));
            var r=ValidateTreasury(w,cmd,tables,out var b,scratch);
            if (r["code"]!=null) OrderReject(w,cmd,r["code"]);
            else if (r["issue"]!=null) ((JArray)f["issueOrders"]).Add(r["issue"]);
            else if (r["repay"]!=null) Put(w,f["repayOrder"],n,r["repay"]);
            else if (a["cancel"]!=null)
                f["nudges"]=new JArray(f["nudges"].Where(x=>Scalar.Integer(x["nation"])!=n || !JToken.DeepEquals(x["id"],a["cancel"])));
            else if (Scalar.Text(a["kind"])=="privatize")
            {
                if (Scalar.Flag(a["on"])) b["saleNation"]=n;
                else b.Remove("saleNation");
            }
            else if (Scalar.Text(a["kind"])=="subsidy")
            {
                JArray Carriers() => new JArray("wagonyard","railway","port");
                var current=f["fullSubsidy"]?[n] as JArray ?? Carriers();
                if (a["building"]!=null)
                {
                    bool previous=Scalar.OptionalFlag(b["subsidyOrder"])??current.Any(x=>Scalar.Text(x)==Scalar.Text(b["type"]));
                    b["subsidyOrder"]=Scalar.OptionalFlag(a["on"])??!previous;
                }
                else
                {
                    var old=current.FirstOrDefault(x=>Scalar.Text(x)==Scalar.Text(a["type"]));
                    bool on=Scalar.OptionalFlag(a["on"])??(old==null);
                    if (on && old==null) current.Add(a["type"]);
                    else if (!on) old?.Remove();
                    f["fullSubsidy"] ??= new JArray(Enumerable.Range(0,Scalar.Integer(s["dims"]["nNations"])).Select(_=>Carriers()));
                    f["fullSubsidy"][n]=current;
                    foreach (JObject row in s["buildings"])
                        if (Scalar.Text(row["type"])==Scalar.Text(a["type"]) && Host(row)==n) row["subsidyOrder"]=on;
                }
            }
            else
            {
                int id=Scalar.Integer(f["nudgeId"]);
                f["nudgeId"]=id+1;
                double duration=Scalar.Text(a["kind"])=="guarantee"?1040:Scalar.OptionalReal(a["weeks"])>0?Scalar.Real(a["weeks"]):1e9;
                ((JArray)f["nudges"]).Add(new JObject { ["id"]=id,["nation"]=n,["kind"]=a["kind"],["type"]=a["type"],
                    ["state"]=-1,["building"]=a["building"],["rate"]=a["rate"]??0,["until"]=Scalar.Integer(s["week"])+duration });
            }
        }
    }
}
