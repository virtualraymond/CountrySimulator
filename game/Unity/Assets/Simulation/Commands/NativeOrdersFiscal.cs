using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeOrders
    {
        static void EnsureOrderColumn(NativeWorld w,JToken parent,string key,int size,Func<Array> create)
        {
            if (!(parent[key] is JObject col) || w.Column(col).Length!=size) parent[key]=w.AddColumn(create());
        }

        static void Works(NativeWorld w, JObject cmd, JArray reasons, JObject scratch, GameTables tables)
        {
            var s=w.State;
            var f=s["fiscal"];
            var ai=s["ai"];
            var p=OrderPacket(cmd);
            int n=OrderNation(tables,cmd), count=Scalar.Integer(s["dims"]["nNations"]), states=Scalar.Integer(s["dims"]["nStates"]);
            foreach (var key in new[]{"on","paused"}) p[key]=Truthy(p["args"][key]);
            foreach (var key in new[]{"level","pace","keep"}) if (p["args"][key]!=null) p[key]=p["args"][key];
            foreach (var key in new[]{"fiscal","invest","ai"}) p[key]=Truthy(s[key]);
            foreach (var key in new[]{"autoBudget","autoBuild"}) p[key]=Truthy(ai?[key]);
            p["forced"]=Truthy(At(w,f?["forced"],n));
            p["spending"]=At(w,s["nations"]["publicSpending"],n)??0;
            p["previous"]=f?["worksPaused"] is JObject flags && w.Column(flags).Length==count ? At(w,flags,n)??0 : 0;
            p["treasury"]=At(w,s["nations"]["treasury"],n)??0;
            p["caps"]=new JArray(1,1.25,1.5);
            p["paceMax"]=.03;
            p["bufferWeeks"]=13;
            var r=WorksPolicies.Run(p,tables);
            if (r["alert"]!=null) { OrderAlert(w,r["alert"]); return; }
            if (r["banPrivate"]!=null) s["invest"]["banPrivate"]=r["banPrivate"];
            if (r["worksPaused"]!=null || r["worksAutoPause"]!=null)
            {
                f["queue"] ??= new JArray();
                f["projects"] ??= new JArray();
                EnsureOrderColumn(w,f,"statePaid",count,()=>new double[count]);
                EnsureOrderColumn(w,f,"stateStarted",count,()=>new int[count]);
                foreach (var key in new[]{"levee","irrigation"}) EnsureOrderColumn(w,f,key,states,()=>new byte[states]);
                foreach (var key in new[]{"worksPaused","worksAutoPause"}) EnsureOrderColumn(w,f,key,count,()=>new byte[count]);
            }
            foreach (var key in new[]{"worksPaused","worksAutoPause","works","pace","keep"})
                if (r[key]!=null) Put(w,f[key],n,r[key]);
            if (r["level"]!=null) Put(w,f["level"],18*n+8,r["level"]);
            foreach (var key in new[]{"autoBudget","autoBuild"})
                if (r[key]!=null)
                {
                    ai[key] ??= w.AddColumn(new byte[count]);
                    Put(w,ai[key],n,r[key]);
                }
            OrderRecord(w,reasons,r["reason"]);
        }

        static void OrderLevies(NativeWorld w)
        {
            var s=w.State;
            var f=s["fiscal"];
            int count=Scalar.Integer(s["dims"]["nNations"]);
            EnsureOrderColumn(w,f,"stamp",count*2,()=>Enumerable.Range(0,count*2).Select(i=>i%2==0?.01:0).ToArray());
            EnsureOrderColumn(w,f,"stampQ",count*2,()=>Enumerable.Repeat(-1,count*2).ToArray());
            EnsureOrderColumn(w,f,"levyTotal",count*3,()=>new double[count*3]);
            EnsureOrderColumn(w,f,"subsidyTotal",count,()=>new double[count]);
            EnsureOrderColumn(w,s["flows"],"levyWeek",count,()=>new double[count]);
            f["nudges"] ??= new JArray();
            f["nudgeId"] ??= 1;
            if (Truthy(f["invited"]))
            {
                ((JObject)f).Remove("invited");
                f["nudges"]=new JArray(f["nudges"].Where(x=>Scalar.Text(x["kind"])!="invite"));
                if (s["politics"]?["mods"] is JArray mods)
                    s["politics"]["mods"]=new JArray(mods.Where(x=>Scalar.Text(x["code"])!="invite"));
            }
        }

        static void Tax(NativeWorld w, JObject cmd, JArray reasons, JObject scratch, GameTables tables)
        {
            var s=w.State;
            var f=s["fiscal"];
            var p=OrderPacket(cmd);
            var a=p["args"];
            int n=OrderNation(tables,cmd);
            p["fiscal"]=Truthy(f);
            p["rate"]=a["rate"];
            bool Open(int i) => tables.Has("techs")
                ? Known(w,tables,n,new[]{"S-AD1","S-AD1","T-28","T-36","T-42"}[i])==1
                : f["testTech"]!=null ? Scalar.OptionalInteger(At(w,f["testTech"],5*n+i))==1 : i<3;
            if (Truthy(f) && n>=0)
            {
                var date=new GameDate(Scalar.Integer(s["week"]),Scalar.Integer(s["startYear"]));
                p["quarter"]=date.Year*4+date.Month/3;
                switch (Scalar.Text(cmd["kind"]))
                {
                    case "set_tax":
                    case "set_tax_on":
                        p["tax"]=a["tax"];
                        p["ids"]=new JArray("head","land","duty","profit","income");
                        p["active"]=new JArray(Enumerable.Range(0,5).Select(i=>At(w,f["on"],n*5+i)));
                        p["on"]=Truthy(a["on"]);
                        p["passed"]=new JArray(Enumerable.Range(0,5).Select(i=>At(w,f["passed"],n*5+i)));
                        p["open"]=new JArray(Enumerable.Range(0,5).Select(Open));
                        p["band"]=a["band"];
                        p["bands"]=new JArray("lower","middle","upper");
                        p["min"]=new JArray(0,0,0,0,0);
                        p["max"]=new JArray(1.5,1,.5,.2,0);
                        p["bandMin"]=new JArray(0,.03,.05);
                        p["bandMax"]=new JArray(.05,.1,.2);
                        break;
                    case "set_spending":
                        p["line"]=a["line"];
                        p["level"]=a["level"];
                        p["ids"]=new JArray("admin","education","health","police","subsidies","infra","state_works","relief");
                        p["relief"]=7;
                        p["stateWorks"]=6;
                        p["step"]=At(w,s["nations"]["publicSpending"],n);
                        p["caps"]=new JArray(1,1.25,1.5);
                        p["forced"]=Truthy(At(w,f["forced"],n));
                        p["forcedCap"]=.8;
                        break;
                    case "set_duty":
                        p["good"]=a["good"];
                        p["goods"]=new JArray("sugar","tea","coffee","tobacco","liquor","wine");
                        p["open"]=Open(2);
                        p["min"]=0;
                        p["max"]=.5;
                        break;
                    case "set_stamp":
                        p["stamp"]=a["kind"];
                        p["ids"]=new JArray("shares","building");
                        p["max"]=new JArray(.05,.1);
                        p["open"]=new JArray(Known(w,tables,n,"T-31")==1,!tables.Has("techs")||Known(w,tables,n,"T-36")==1);
                        break;
                }
            }
            var r=TaxOrders.Run(p,tables);
            if (Truthy(r["levies"])) OrderLevies(w);
            if (r["alert"]!=null) { OrderAlert(w,r["alert"]); return; }
            if (r["stamp"]!=null)
            {
                int j=2*n+Scalar.Integer(r["stamp"]);
                Put(w,f["stampQ"],j,r["quarter"]);
                Put(w,f["stamp"],j,r["rate"]);
            }
            if (r["line"]!=null && Scalar.Real(r["line"])%1==0) Put(w,f["level"],18*n+Scalar.Integer(r["line"]),r["level"]);
            if (r["tax"]==null) return;
            int t=Scalar.Integer(r["tax"]), index=n*5+t;
            Put(w,f["lastQ"],index,r["quarter"]);
            if (r["on"]!=null)
            {
                if (r["campaign"]!=null && NativePolitics.BudgetAct(w,reasons,scratch,n,t)=="campaign")
                {
                    OrderAlert(w,r["campaign"]);
                    return;
                }
                Put(w,f["on"],index,r["on"]);
                if (Truthy(r["on"]) && !Truthy(At(w,f["passed"],index)))
                {
                    Put(w,f["passed"],index,1);
                    Put(w,f["onWeek"],index,s["week"]);
                }
            }
            else if (r["good"]!=null) Put(w,f["duty"],n*Scalar.Integer(s["dims"]["nGoods"])+Scalar.Integer(r["good"]),r["rate"]);
            else if (r["band"]!=null)
            {
                if (Scalar.Real(r["band"])%1==0) Put(w,f["band"],n*3+Scalar.Integer(r["band"]),r["rate"]);
            }
            else Put(w,f["rate"],index,r["rate"]);
        }
    }
}
