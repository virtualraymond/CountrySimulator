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
        public static string Check(NativeWorld w,int n,JObject args) => Decide(w,new JObject {["kind"]="state_build",["nation"]=w.Data["nations"]["rows"][n]["id"],["args"]=args},null,NativeData.Tables(w.Data));
        public static void Command(NativeWorld w,JObject cmd,JArray reasons,GameTables tables) => Decide(w,cmd,reasons,tables);
        static string Decide(NativeWorld w,JObject cmd,JArray reasons,GameTables tables) {
            var f=w.State["fiscal"] as JObject;
            var args=cmd["args"] as JObject??new JObject();
            var sites=w.State["sites"] as JArray??new JArray();
            string kind=Scalar.Text(cmd["kind"]),type=Scalar.Text(args["type"]);
            int n=Id(w,"nations",Scalar.Text(cmd["nation"]));
            var p=new JObject{["kind"]=kind,["nation"]=cmd["nation"],["week"]=w.State["week"],["fiscal"]=f!=null};
            foreach(string key in new[]{"state","type","site","started","size","index","dir"})
                if(args[key]!=null)p[key]=args[key];
            var own=new JArray();
            if(f!=null&&n>=0) {
                if(kind=="state_build_move" && args["site"]!=null){
                    // Preserve site IDs (including loan references). Match the service auction's stable order.
                    var projects=sites.OfType<JObject>().Where(x=>Live(x) && (int?)x["ownerType"]==4 &&
                        (string)x["purpose"]=="state" && (int?)x["owner"]==n && Host(w,(int)x["state"])==n)
                        .OrderByDescending(x=>Scalar.OptionalReal(x["front"])??0).ThenByDescending(x=>Yes(x["priority"]));
                    p["index"]=-1;
                    foreach(var x in projects){
                        if(JToken.DeepEquals(args["site"],x["id"]))p["index"]=own.Count;
                        own.Add(new JObject {["i"]=x["id"],["state"]=x["state"],["type"]=x["type"],["age"]=x["age"]});
                    }
                    p["own"]=own;
                } else if(kind=="state_site_cancel"){
                    JObject Site(int i){
                        var x=(JObject)sites[i].DeepClone();
                        x["i"]=i;x["nation"]=Host(w,Scalar.Integer(x["state"]));x["treasury"]=Scalar.OptionalInteger(x["ownerType"])==4;
                        x["gone"]=!Live(x);x["retool"]=Yes(x["retool"]);
                        return x;
                    }
                    p["all"]=Yes(args["all"]);
                    if(args["site"]?.Type is JTokenType.Integer or JTokenType.Float && Scalar.Real(args["site"])%1==0 && Scalar.Real(args["site"])>=0 && Scalar.Real(args["site"])<sites.Count){
                        var selected=Site(Scalar.Integer(args["site"]));
                        p["selected"]=selected;
                        if(Scalar.Flag(p["all"]))p["related"]=new JArray(Enumerable.Range(0,sites.Count)
                            .Where(i=>Scalar.Integer(sites[i]["state"])==Scalar.Integer(selected["state"])&&Scalar.Text(sites[i]["type"])==Scalar.Text(selected["type"])).Select(Site));
                    }
                } else {
                    // Validation discards the insertion index. Capacity checks read the live queue separately.
                    if(reasons!=null || kind!="state_build"){
                        var queue=f["queue"] as JArray??new JArray();
                        for(int i=0;i<queue.Count;i++){
                            var q=queue[i];
                            if(Scalar.Integer(q["nation"])==n)own.Add(new JObject{["i"]=i,["state"]=q["state"],["type"]=q["type"],["size"]=q["size"],["front"]=Yes(q["front"])});
                        }
                    }
                    p["own"]=own;
                    if(kind=="state_build"){
                        var id=args["state"];
                        double index=id?.Type is JTokenType.Integer or JTokenType.Float?Scalar.Real(id):Id(w,"states",Scalar.Text(id));
                        int s=(int)index,count=Scalar.Integer(w.State["dims"]["nStates"]);
                        p["states"]=count;p["ai"]=Scalar.Text(cmd["src"])=="ai";p["serial"]=Scalar.OptionalReal(f["frontSerial"])??0;p["defaultSize"]=1;
                        foreach(string k in new[]{"front","priority","freight"})p[k]=Yes(args[k]);
                        if(index==s&&s>=0&&s<count)p["owner"]=Host(w,s);
                        if(Scalar.OptionalInteger(p["owner"])==n&&tables.Find("buildings",type)!=null){
                            p["fixed"]=type=="trade_centre"||type=="school";
                            p["open"]=BuildingOpen(w,n,type);
                            if(Scalar.Flag(p["open"])&&!Scalar.Flag(p["fixed"])){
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
            if(reasons==null)return Scalar.Text(r["alert"]?["code"]);
            if(Yes(r["ensure"]))EnsureState(w);
            if(r["alert"] is JObject alert){ Emit(w,(JArray)w.State["alerts"],alert);return Scalar.Text(alert["code"]); }
            var list=(JArray)f["queue"];
            if(r["remove"]!=null)list.RemoveAt(Scalar.Integer(r["remove"]));
            if(r["reorder"] is JArray order){
                if(kind=="state_build_move" && args["site"]!=null){
                    // Promote only the prefix needed to establish this order. Leave bids and work untouched.
                    int count=1+Math.Max((int)p["index"],(int)r["destination"]);
                    double serial=Scalar.OptionalReal(f["frontSerial"])??0;
                    for(int i=count-1;i>=0;i--)sites[(int)order[i]]["front"]=++serial;
                    f["frontSerial"]=serial;
                    return null;
                }
                var entries=order.Select(i=>list[Scalar.Integer(i)]).ToArray();
                for(int i=0;i<own.Count;i++)list[Scalar.Integer(own[i]["i"])]=entries[i];
            }
            if(r["item"] is JObject item){
                if(item["front"]!=null)f["frontSerial"]=item["front"];
                list.Insert(Scalar.OptionalInteger(r["before"])??list.Count,item);
            }
            foreach(var refund in r["cancel"]??new JArray()){
                var site=sites[Scalar.Integer(refund[0])];
                double back=Scalar.Real(refund[1]);
                if(back>0)NativeMoney.Pay(w,6,Scalar.Integer(refund[0]),4,n,back);
                site["cancelled"]=true;site["abandoned"]=true;site["done"]=true;
            }
            if(r["reason"] is JObject reason)Emit(w,reasons,reason);
            return null;
        }
    }
}
