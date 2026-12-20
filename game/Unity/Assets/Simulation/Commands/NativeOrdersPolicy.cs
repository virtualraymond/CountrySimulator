using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeOrders
    {
        static void Currency(NativeWorld w, JObject cmd, JArray reasons, JObject scratch, GameTables tables)
        {
            var s=w.State;
            var nat=s["nations"];
            int n=cmd["nation"]?.Type is JTokenType.Integer or JTokenType.Float ? Scalar.Integer(cmd["nation"]) : OrderNation(tables,cmd);
            var arg=(cmd["args"] as JObject)?["standard"];
            var p=new JObject { ["valid"]=n>=0 && n<Scalar.Integer(s["dims"]["nNations"]),
                ["suspend"]=Scalar.Text(cmd["kind"])=="suspendGold",
                ["requested"]=arg?.Type==JTokenType.Null ? cmd["standard"] : arg ?? cmd["standard"],
                ["ids"]=new JArray("monetary_standard.silver","monetary_standard.bimetallic",
                    "monetary_standard.gold_standard","monetary_standard.paper_money") };
            if (Scalar.Flag(p["valid"]))
            {
                p["current"]=At(w,nat["standard"],n);
                p["par"]=At(w,nat["par"],n);
                p["silverPrice"]=s["continent"]["bullion"]["silverPrice"];
                foreach (var field in new[]{"gold","silver","deposits","hoard"}) p[field]=At(w,s["banks"]?[field],n);
                p["centralGold"]=At(w,s["central"]?["gold"],n) ?? 0;
                p["centralSilver"]=At(w,s["central"]?["silver"],n) ?? 0;
                p["paper"]=Known(w,tables,n,"T-29")==1;
            }
            var r=CurrencyOrders.Run(p);
            if (r["code"]!=null) OrderReject(w,cmd,r["code"]);
            else if (r["standard"]!=null)
            {
                if (r["peg"]!=null) Put(w,nat["metalPar"],n,r["peg"]);
                Put(w,nat["standard"],n,r["standard"]);
                Put(w,s["continent"]["bullion"]["parNoted"],n,r["noted"]);
            }
        }

        static void Bank(NativeWorld w, JObject cmd, JArray reasons, JObject scratch, GameTables tables)
        {
            var s=w.State;
            var c=s["central"];
            var p=OrderPacket(cmd);
            int n=OrderNation(tables,cmd);
            p["finance"]=Truthy(c);
            p["auto"]=Truthy(p["args"]["auto"]);
            if (Truthy(c) && n>=0)
            {
                foreach (var field in new[]{"manual","card"}) p[field]=At(w,c[field],n);
                foreach (var field in new[]{"standard","banking"}) p[field]=At(w,s["nations"][field],n);
                p["panic"]=At(w,s["banks"]?["panic"],n);
                p["inspection"]=Known(w,tables,n,"T-44");
                p["lastResort"]=Known(w,tables,n,"T-38");
            }
            var r=BankOrders.Run(p,tables);
            foreach (var key in new[]{"rateTarget","limitFactor","manual","card"})
                if (r[key]!=null) Put(w,c[key],n,r[key]);
            if (r["foreignLimit"]!=null) Put(w,s["credit"]["foreignLimit"],n,p["args"]["share"]);
            if (r["controls"]!=null) Put(w,s["credit"]["controls"],n,r["controls"]);
            if (r["standard"]!=null)
            {
                Put(w,s["nations"]["standard"],n,r["standard"]);
                Put(w,s["continent"]["bullion"]["parNoted"],n,At(w,s["nations"]["par"],n));
            }
            OrderAlert(w,r["alert"]);
        }

        static void Research(NativeWorld w, JObject cmd, JArray reasons, JObject scratch, GameTables tables)
        {
            var s=w.State;
            var research=s["research"];
            var p=OrderPacket(cmd);
            int n=OrderNation(tables,cmd);
            p["research"]=Truthy(research);
            if (Truthy(research))
            {
                if (n>=0 && Scalar.Text(cmd["kind"])=="researchQueue" && tables.Has("techs") && s["nations"]["tech"]!=null)
                {
                    int width=tables["techs"].Count;
                    p["known"]=w.Column<byte>(s["nations"]["tech"]).AsSpan(n*width,width).ToArray();
                }
                p["hasAutoPM"]=Truthy(research["autoPM"]);
                p["seq"]=research["orderSeq"];
            }
            var r=ResearchOrders.Run(p,tables);
            if (r["alert"]!=null) { OrderAlert(w,r["alert"]); return; }
            if (r["queue"] is JArray q)
            {
                for (int i=0;i<q.Count;i++) Put(w,research["queue"],n*q.Count+i,q[i]);
                Put(w,research["idle"],n,0);
            }
            if (r["auto"]!=null) Put(w,research["auto"],n,r["auto"]);
            if (r["autoPM"]!=null)
            {
                research["autoPM"] ??= w.AddColumn(new byte[Scalar.Integer(s["dims"]["nNations"])]);
                Put(w,research["autoPM"],n,r["autoPM"]);
            }
            if (r["order"]!=null)
            {
                research["orderSeq"]=r["next"];
                ((JArray)research["orders"]).Add(r["order"]);
            }
        }

        static void Institution(NativeWorld w, JObject cmd, JArray reasons, JObject scratch, GameTables tables)
        {
            var s=w.State;
            var p=OrderPacket(cmd);
            int count=Scalar.Integer(s["dims"]["nNations"]);
            var (key,mirror,ids)=Scalar.Text(cmd["kind"]) switch
            {
                "set_schools"=>("schools","education",Array.Empty<string>()),
                "set_workplace_safety"=>("workplace",null,Array.Empty<string>()),
                "set_health"=>("health","healthSystem",new[]{"S-HE2","S-HE4","S-HE6","S-HE8","S-HE9"}),
                "set_social_security"=>("socsec","poorRelief",new[]{"S-PT3","S-PT4","S-ID7","S-PT11"}),
                "set_police"=>("police","policing",new[]{"S-SEC1","S-SEC2"}),
                _=>("home_affairs","internalSecurity",new[]{"S-AD7","S-AD8","S-SEC3","S-ST6","S-SEC4"})
            };
            bool security=key is "police" or "home_affairs";
            var prior=security?s["security"]?[key]:s[key];
            var law=mirror==null?s["politics"]?["law"]:s["nations"][mirror] ?? (key=="schools"?s["progress"]?["eduLaw"]:null);
            p["level"]=p["args"]["level"];
            p["laws"]=new JArray(Enumerable.Range(0,count).Select(i=>At(w,law,mirror==null?i*21+4:i)??0));
            if (ids.Length>0)
            {
                p["add"]=new JArray(ids.Select((id,i)=>i==0 && (key=="police" || key=="socsec") ? 2 : 1));
                if (tables.Has("techs") && s["nations"]["tech"]!=null)
                    p["tech"]=Enumerable.Range(0,count).SelectMany(i=>ids.Select(id=>Known(w,tables,i,id))).ToArray();
            }
            int Size(JToken a)=>a is JArray list?list.Count:a is JObject?w.Column(a).Length:0;
            if (!security && Size(prior?["level"])==count && Size(prior?["size"])==count)
                p["levels"]=new JArray(Enumerable.Range(0,count).Select(i=>At(w,prior["level"],i)));
            var r=InstitutionOrders.Run(p,tables);
            if (r["init"]!=null) s[key]=r["init"];
            if (r["changes"] is JArray changes)
            {
                if (security)
                {
                    s["security"] ??= new JObject();
                    s["security"][key] ??= new JObject { ["level"]=new JArray(new int[count]),["size"]=new JArray(new int[count]) };
                    prior=s["security"][key];
                }
                foreach (var item in changes)
                {
                    Put(w,prior["level"],Scalar.Integer(item[0]),item[1]);
                    if (Scalar.Flag(item[2])) Put(w,prior["size"],Scalar.Integer(item[0]),0);
                }
            }
            OrderAlert(w,r["alert"]);
        }
    }
}
