using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeConstruction
    {
        static JObject NewBuilding(NativeWorld w,JObject site,double size,double book,int? held) {
            int s=(int)site["state"],week=(int)w.State["week"];
            string type=(string)site["type"],state=(string)w.Data["states"]["rows"][s]["id"];
            string method=NativeInvestment.OpeningMethod(w,Host(w,s),type,s);
            if(method==null)method=(string)(w.Data["methods"]?["rows"]??new JArray()).Where(m=>(string)m["building"]==type)
                .OrderByDescending(m=>Yes(m["start"])).ThenBy(m=>(int?)m["order"]??0).FirstOrDefault()?["id"];
            var acct=new JObject();
            foreach(string field in new[]{"made","sold","mainSold","revenue","wages","inputs","profit","dividend","retained","svc"})acct[field]=0;
            var b=new JObject{
                ["id"]=type+"."+state+".v"+week+"."+site["id"],["type"]=type,["method"]=method,["state"]=s,["capacity"]=size,
                ["built"]=size,["levels"]=Math.Max(1,Math.Ceiling(size-1e-6)),["run"]=1,["cash"]=0,["held"]=new JObject(),
                ["outAvg"]=new JObject(),["soldAvg"]=new JObject(),["inStock"]=new JObject(),["inFill"]=new JArray(),["short"]=false,
                ["emptyMonths"]=0,["sales"]=null,["runNoted"]=1,["coverMonth"]=0,["lossMonth"]=0,["acct"]=acct,
                ["vintage"]=week,["ownerNation"]=site["owner"],["ownerType"]=(int?)site["ownerType"]??3,["book"]=book,["loanIds"]=new JArray(),
                ["arrearsWeek"]=-1,["missedMonths"]=0,["lossWeeks"]=0,["mothballed"]=false,["closed"]=false
            };
            ((JArray)w.State["buildings"]).Add(b);
            if(site["ownerType"]!=null)b["purpose"]=site["purpose"];
            if(w.State["fiscal"] is JObject){b["runCap"]=1;b["profitMonth"]=0;if(Public(w,type))b["ownerType"]=4;}
            if(held.HasValue){b["bankHeld"]=true;b["heldBy"]=held.Value;b["heldSince"]=week;}
            if(w.State["labour"]?["wage"]!=null)NativeLabour.EnsureStaff(w,b,week);
            NativeFirms.NormShares(w,b);
            return b;
        }
        static void TransferLoan(NativeWorld w,JObject site,int index,int ownerType,int? held,double? levels) {
            var loan=NativeFirms.LoanById(w,site["loanId"]);
            if(loan==null)return;
            loan["kind"]="term";loan["bType"]=1;loan["bId"]=index;loan["start"]=w.State["week"];
            loan["weekly"]=(double)loan["principal"]/520;
            if(!((double)loan["principal"]>0||(double?)loan["arrears"]>0))return;
            var b=(JObject)w.State["buildings"][index];
            var shares=NativeFirms.NormShares(w,b);
            var share=shares.FirstOrDefault(sh=>(int)sh["type"]==ownerType&&(int)sh["id"]==(int)site["owner"]&&(int?)sh["heldBy"]==held)
                ??shares.OrderByDescending(sh=>(double)sh["lv"]).First();
            loan["lv"]=Math.Max(1,Math.Min(levels??(double)share["lv"],(double)share["lv"]));
            if(shares.Count>1){((JArray)share["loanIds"]).Add(loan["id"]);NativeFirms.SyncOwner(b,(int)w.State["week"]);}
            else ((JArray)(b["loanIds"]??=new JArray())).Add(loan["id"]);
        }
        static int OpenLevels(NativeWorld w,JArray reasons,JObject scratch,int i,double size,bool last){
            var buildings=(JArray)w.State["buildings"];
            var site=(JObject)w.State["sites"][i];
            if(!last)site["sizeAll"]??=site["size"];
            string type=(string)site["type"];
            int s=(int)site["state"],week=(int)w.State["week"],owner=(int)site["owner"];
            int holder=Public(w,type)?4:(int?)site["ownerType"]??3;
            int? held=holder==3&&Yes(site["foreclosed"])&&(int?)site["bank"]>=0?(int?)site["bank"]:null;
            double all=(double?)site["sizeAll"]??(double)site["size"],book=(double)site["cost"]*size/all;
            bool Match(int j)=>j>=0&&j<buildings.Count&&!Yes(buildings[j]["closed"])&&!Yes(buildings[j]["plot"])&&
                (int?)buildings[j]["into"]==null&&(string)buildings[j]["type"]==type&&(int)buildings[j]["state"]==s;
            int index=(int?)site["bOpen"]??-1;
            if(!Match(index)){index=0;while(index<buildings.Count&&!Match(index))index++;}
            if(index==buildings.Count)NewBuilding(w,site,size,book,held);
            else {
                var b=(JObject)buildings[index];
                var shares=NativeFirms.NormShares(w,b);
                foreach(var sh in shares)foreach(var id in sh["loanIds"]){
                    var loan=NativeFirms.LoanById(w,id);
                    if(loan!=null&&(double?)loan["lv"]==null)loan["lv"]=sh["lv"];
                }
                b["capacity"]=(double)b["capacity"]+size;b["built"]=((double?)b["built"]??(double)b["capacity"]-size)+size;
                b["levels"]=((double?)b["levels"]>0?(double)b["levels"]:Math.Max(1,Math.Ceiling(Math.Max((double)b["built"],(double)b["capacity"])-1e-6)))+size;
                var share=shares.FirstOrDefault(x=>(int)x["type"]==holder&&(int)x["id"]==owner&&(int?)x["heldBy"]==held);
                if(share==null){
                    share=NativeFirms.NewShare(holder,owner,0);
                    if(held.HasValue){share["heldBy"]=held.Value;share["heldSince"]=week;}
                    shares.Add(share);
                }
                share["lv"]=(double)share["lv"]+size;share["book"]=(double)share["book"]+book;
                if(shares.Count==1)b["book"]=share["book"];
                b["grewLv"]=(week-(int?)b["grewWeek"]<13?(double?)b["grewLv"]??0:0)+size;b["grewWeek"]=week;
                if(shares.Count>1)NativeFirms.SyncOwner(b,week);
                else if(held.HasValue){b["bankHeld"]=true;b["heldBy"]=held.Value;b["heldSince"]=week;}
            }
            site["bOpen"]=index;
            scratch.RemoveAnnotations<ProductionPlan>();
            if(!last){site["size"]=(double)site["size"]-size;return index;}
            TransferLoan(w,site,index,holder,held,all);
            if((double)site["cash"]>0)NativeMoney.Pay(w,6,i,1,index,(double)site["cash"]);
            site["done"]=true;
            if(type=="railway"&&(int?)site["leg"]>=0){
                var t=NativeData.Tables(w.Data);
                var legs=w.State["legs"];
                int l=(int)site["leg"];
                double length=LegSize(w,t,new RouteUnits(t),l);
                if(length>0){
                    legs["railOwn"]??=w.AddColumn(new double[2*t["legs"].Count]);
                    w.Column<double>(legs["railOwn"])[2*l+(Yes(site["end"])?1:0)]+=size/length;
                    legs["railVer"]=((int?)legs["railVer"]??0)+1;
                }
            }
            return index;
        }
        static void FinishRetool(NativeWorld w,JArray reasons,JObject scratch,int i){
            var site=(JObject)w.State["sites"][i];
            var buildings=(JArray)w.State["buildings"];
            int b=(int)site["retool"]["b"];
            string method=(string)site["retool"]["method"];
            double weeks=1;
            if(b>=0&&b<buildings.Count){
                var source=buildings[b];
                var recipes=new Recipes(NativeData.Tables(w.Data));
                double total=(double)source["capacity"],on=0;
                foreach(JObject other in buildings){
                    if(other==source||Yes(other["closed"])||Yes(other["plot"])||(double)other["capacity"]<=0||
                        (string)other["type"]!=(string)source["type"]||Host(w,(int)source["state"])!=Host(w,(int)other["state"]))continue;
                    total+=(double)other["capacity"];
                    if(recipes.ForBuilding(other).Id==method)on+=(double)other["capacity"];
                }
                weeks=(3+9*(1-(total>0?on/total:0)))*52/12;
            }
            while(b>=0&&b<buildings.Count&&(int?)buildings[b]["into"]!=null)b=(int)buildings[b]["into"];
            if(b<0||b>=buildings.Count||Yes(buildings[b]["closed"])){NativeFirms.AbandonSite(w,reasons,scratch,i);return;}
            var bd=(JObject)buildings[b];
            bool staffed=Yes(w.State["labour"]?["p10"])&&bd["emp"] is JArray&&!Yes(bd["plot"]);
            if(staffed&&bd["empP"]==null)NativeLabour.EnsureStaff(w,bd);
            bd["method"]=method;
            if(staffed)NativeLabour.EnsureStaff(w,bd,null,true);
            bd["ramp"]=null;bd["retool"]=0;bd["methodWeek"]=w.State["week"];
            int owner=(int)site["owner"],holder=(int?)site["ownerType"]??3;
            TransferLoan(w,site,b,holder,null,null);
            if((double)site["cash"]>0)NativeTrade.PayAcross(w,reasons,scratch,6,i,holder,owner,(double)site["cash"]);
            site["done"]=true;scratch.RemoveAnnotations<ProductionPlan>();
            Emit(w,reasons,new JObject{["kind"]="invest",["actor"]=new JObject{["type"]="owners",["id"]=owner},
                ["act"]="method",["target"]=new JObject{["type"]="building",["id"]=site["type"]},["where"]=new JObject{["state"]=site["state"]},["amount"]=weeks/(52.0/12)});
        }
    }
}
