using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeOrders
    {
        public static void Construction(NativeWorld w,JObject cmd,JArray reasons,JObject scratch,GameTables tables) =>
            NativeConstruction.Command(w,cmd,reasons,tables);
    }

    public static partial class NativeConstruction
    {
        static double Bulk(GameTables t) {
            var recipes=new Recipes(t);
            return (recipes.ForBuilding(new JObject {["type"]="railway"}).Outputs.FirstOrDefault(x=>x.IsService&&x.Index==recipes.ServiceIndex("railfreight"))?.PerCapacity??0)/.0125;
        }
        public static double LegSize(NativeWorld w,int leg) {
            var t=NativeData.Tables(w.Data);
            return LegSize(w,t,new RouteUnits(t),leg);
        }
        public static bool LinesOn(NativeWorld w) => w.State["legs"] is JObject && Bulk(NativeData.Tables(w.Data))>0;
        static double LegSize(NativeWorld w,GameTables t,RouteUnits graph,int l) {
            var e=graph.GetLeg(l);
            double factor=At(w,w.State["legs"]["passBuilt"],l)>0&&Yes(t["legs"][l]["needsPass"])?3.5:e.Rail;
            return factor>0?factor*e.Length:0;
        }
        static void EnsureRail(NativeWorld w,GameTables t,RouteUnits graph) {
            var a=w.State["legs"];
            if(a["railOwn"] is JObject)return;
            int count=t["legs"].Count;
            var own=new double[count*2];
            a["railOwn"]=w.AddColumn(own);
            foreach(var key in new[]{"want","railBulk"})
                if(!(a[key] is JObject marker)||w.Column(marker).Length!=count)a[key]=w.AddColumn(new double[count]);
            var has=new bool[(int)w.State["dims"]["nStates"]];
            foreach(var b in w.State["buildings"])
                if((string)b["type"]=="railway"&&!Yes(b["closed"])&&(double)b["capacity"]>0)has[(int)b["state"]]=true;
            for(int i=0;i<count;i++){
                double lv=At(w,a["railLevels"],i);
                var edge=graph.GetLeg(i);
                if(lv<=0)continue;
                if(has[edge.From])own[2*i]=lv;
                else if(has[edge.To])own[2*i+1]=lv;
            }
            a["railVer"]=((int?)a["railVer"]??0)+1;
        }
        public static JArray LegsAt(NativeWorld w,GameTables t,int state) {
            var graph=new RouteUnits(t);
            var legs=new JArray();
            var a=w.State["legs"];
            double[] caps=null;
            double bulk=Bulk(t);
            for(int l=0;l<t["legs"].Count;l++){
                var e=graph.GetLeg(l);
                if((e.From!=state&&e.To!=state)||At(w,a["closed"],l)>0)continue;
                double size=LegSize(w,t,graph,l);
                if(size<=0)continue;
                EnsureRail(w,t,graph);
                caps??=NativeRoutes.Book(w).RailCapacity;
                double want=At(w,a["want"],l),pipeline=0;
                foreach(var site in w.State["sites"]??new JArray())
                    if(Live(site)&&(string)site["type"]=="railway"&&(int?)site["leg"]==l)pipeline+=(double)site["size"]/size*bulk;
                legs.Add(new JObject{["leg"]=l,["end"]=e.From==state?0:1,["size"]=size,["want"]=want,["gap"]=Math.Max(0,want-caps[l]-pipeline)});
            }
            return legs;
        }
        public static string Check(NativeWorld w,int n,JObject args) => Decide(w,new JObject {["kind"]="state_build",["nation"]=w.Data["nations"]["rows"][n]["id"],["args"]=args},null,NativeData.Tables(w.Data));
        public static void Command(NativeWorld w,JObject cmd,JArray reasons,GameTables tables) => Decide(w,cmd,reasons,tables);
        static string Decide(NativeWorld w,JObject cmd,JArray reasons,GameTables tables) {
            var f=w.State["fiscal"] as JObject;
            var args=cmd["args"] as JObject??new JObject();
            var sites=w.State["sites"] as JArray??new JArray();
            string kind=(string)cmd["kind"],type=(string)args["type"];
            int n=Id(w,"nations",(string)cmd["nation"]);
            var p=new JObject{["kind"]=kind,["nation"]=cmd["nation"],["week"]=w.State["week"],["fiscal"]=f!=null};
            foreach(string key in new[]{"state","type","site","started","size","leg","index","dir"})
                if(args[key]!=null)p[key]=args[key];
            var own=new JArray();
            if(f!=null&&n>=0) {
                if(kind=="state_site_cancel"){
                    JObject Site(int i){
                        var x=(JObject)sites[i].DeepClone();
                        x["i"]=i;x["nation"]=Host(w,(int)x["state"]);x["treasury"]=(int?)x["ownerType"]==4;
                        x["gone"]=!Live(x);x["retool"]=Yes(x["retool"]);
                        return x;
                    }
                    p["all"]=Yes(args["all"]);
                    if(args["site"]?.Type is JTokenType.Integer or JTokenType.Float && (double)args["site"]%1==0 && (double)args["site"]>=0 && (double)args["site"]<sites.Count){
                        var selected=Site((int)args["site"]);
                        p["selected"]=selected;
                        if((bool)p["all"])p["related"]=new JArray(Enumerable.Range(0,sites.Count)
                            .Where(i=>(int)sites[i]["state"]==(int)selected["state"]&&(string)sites[i]["type"]==(string)selected["type"]).Select(Site));
                    }
                } else {
                    var queue=f["queue"] as JArray??new JArray();
                    for(int i=0;i<queue.Count;i++){
                        var q=queue[i];
                        if((int)q["nation"]==n)own.Add(new JObject{["i"]=i,["state"]=q["state"],["type"]=q["type"],["size"]=q["size"],["front"]=Yes(q["front"])});
                    }
                    p["own"]=own;
                    if(kind=="state_build"){
                        var id=args["state"];
                        double index=id?.Type is JTokenType.Integer or JTokenType.Float?(double)id:Id(w,"states",(string)id);
                        int s=(int)index,count=(int)w.State["dims"]["nStates"];
                        p["states"]=count;p["ai"]=(string)cmd["src"]=="ai";p["serial"]=(double?)f["frontSerial"]??0;p["defaultSize"]=1;
                        foreach(string k in new[]{"front","priority","freight"})p[k]=Yes(args[k]);
                        if(index==s&&s>=0&&s<count)p["owner"]=Host(w,s);
                        if((int?)p["owner"]==n&&tables.Find("buildings",type)!=null){
                            p["fixed"]=type=="trade_centre"||type=="school";
                            p["open"]=BuildingOpen(w,n,type);
                            p["rail"]=type=="railway"&&w.State["legs"] is JObject&&Bulk(tables)>0;
                            if(!(bool)p["rail"]&&(bool)p["open"]&&!(bool)p["fixed"]){
                                double room=LimitRoom(w,s,type);
                                if(!double.IsInfinity(room)){
                                    p["room"]=room;p["private"]=PrivateLevels(w,s,type);
                                    p["queued"]=QueuedLevels(w,s,type);
                                }
                            }
                        }
                    }
                }
            }
            var r=ConstructionOrders.Run(p,tables);
            if(r["observeRail"]!=null){ p["legs"]=LegsAt(reasons==null && !(w.State["legs"]["railOwn"] is JObject)?w.Fork():w,tables,(int)r["observeRail"]);r=ConstructionOrders.Run(p,tables); }
            if(reasons==null)return (string)r["alert"]?["code"];
            if(Yes(r["ensure"]))EnsureState(w);
            if(r["alert"] is JObject alert){ Emit(w,(JArray)w.State["alerts"],alert);return (string)alert["code"]; }
            var list=(JArray)f["queue"];
            if(r["remove"]!=null)list.RemoveAt((int)r["remove"]);
            if(r["reorder"] is JArray order){
                var entries=order.Select(i=>list[(int)i]).ToArray();
                for(int i=0;i<own.Count;i++)list[(int)own[i]["i"]]=entries[i];
            }
            if(r["item"] is JObject item){
                if(item["front"]!=null)f["frontSerial"]=item["front"];
                list.Insert((int?)r["before"]??list.Count,item);
            }
            foreach(var refund in r["cancel"]??new JArray()){
                var site=sites[(int)refund[0]];
                double back=(double)refund[1];
                if(back>0)NativeMoney.Pay(w,6,(int)refund[0],4,n,back);
                site["cancelled"]=true;site["abandoned"]=true;site["done"]=true;
            }
            if(r["reason"] is JObject reason)Emit(w,reasons,reason);
            return null;
        }
    }
}
