using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeConstruction
    {
        static JObject NewBuilding(NativeWorld w,JObject site,double size,double book,int? held) {
            int s=Scalar.Integer(site["state"]),week=Scalar.Integer(w.State["week"]);
            string type=Scalar.Text(site["type"]),state=Scalar.Text(w.Data["states"]["rows"][s]["id"]);
            string method=NativeInvestment.OpeningMethod(w,Host(w,s),type,s);
            if(method==null)method=Scalar.Text((w.Data["methods"]?["rows"]??new JArray()).Where(m=>Scalar.Text(m["building"])==type)
                .OrderByDescending(m=>Yes(m["start"])).ThenBy(m=>Scalar.OptionalInteger(m["order"])??0).FirstOrDefault()?["id"]);
            var acct=new JObject();
            foreach(string field in new[]{"made","sold","mainSold","revenue","wages","inputs","profit","dividend","retained","svc"})acct[field]=0;
            var b=new JObject{
                ["id"]=type+"."+state+".v"+week+"."+site["id"],["type"]=type,["method"]=method,["state"]=s,["capacity"]=size,
                ["built"]=size,["levels"]=Math.Max(1,Math.Ceiling(size-1e-6)),["run"]=1,["cash"]=0,["held"]=new JObject(),
                ["outAvg"]=new JObject(),["soldAvg"]=new JObject(),["inStock"]=new JObject(),["inFill"]=new JArray(),["short"]=false,
                ["emptyMonths"]=0,["sales"]=null,["runNoted"]=1,["coverMonth"]=0,["lossMonth"]=0,["acct"]=acct,
                ["vintage"]=week,["ownerNation"]=site["owner"],["ownerType"]=Scalar.OptionalInteger(site["ownerType"])??3,["book"]=book,["loanIds"]=new JArray(),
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
            loan["weekly"]=Scalar.Real(loan["principal"])/520;
            if(!(Scalar.Real(loan["principal"])>0||Scalar.OptionalReal(loan["arrears"])>0))return;
            var b=(JObject)w.State["buildings"][index];
            var shares=NativeFirms.NormShares(w,b);
            var share=shares.FirstOrDefault(sh=>Scalar.Integer(sh["type"])==ownerType&&Scalar.Integer(sh["id"])==Scalar.Integer(site["owner"])&&Scalar.OptionalInteger(sh["heldBy"])==held)
                ??shares.OrderByDescending(sh=>Scalar.Real(sh["lv"])).First();
            loan["lv"]=Math.Max(1,Math.Min(levels??Scalar.Real(share["lv"]),Scalar.Real(share["lv"])));
            if(shares.Count>1){((JArray)share["loanIds"]).Add(loan["id"]);NativeFirms.SyncOwner(b,Scalar.Integer(w.State["week"]));}
            else ((JArray)(b["loanIds"]??=new JArray())).Add(loan["id"]);
        }
        // A completion can append a building. Resume the ordered search at
        // the first unseen row and keep the earliest match for every key.
        sealed class OpenBuildings
        {
            readonly Dictionary<(int,string),int> first=new();
            int next;
            internal int Find(JArray rows,int state,string type)
            {
                if(first.TryGetValue((state,type),out int found))return found;
                while(next<rows.Count)
                {
                    int id=next++;
                    var b=rows[id];
                    if(Yes(b["closed"])||Yes(b["plot"])||Scalar.OptionalInteger(b["into"])!=null)continue;
                    var key=(Scalar.Integer(b["state"]),Scalar.Text(b["type"]));
                    if(!first.ContainsKey(key))first.Add(key,id);
                    if(key==(state,type))return id;
                }
                return rows.Count;
            }
        }

        static int OpenLevels(NativeWorld w,JArray reasons,JObject scratch,int i,double size,bool last,OpenBuildings open){
            var buildings=(JArray)w.State["buildings"];
            var site=(JObject)w.State["sites"][i];
            if(!last)site["sizeAll"]??=site["size"];
            string type=Scalar.Text(site["type"]);
            int s=Scalar.Integer(site["state"]),week=Scalar.Integer(w.State["week"]),owner=Scalar.Integer(site["owner"]);
            int holder=Public(w,type)?4:Scalar.OptionalInteger(site["ownerType"])??3;
            int? held=holder==3&&Yes(site["foreclosed"])&&Scalar.OptionalInteger(site["bank"])>=0?Scalar.OptionalInteger(site["bank"]):null;
            double all=Scalar.OptionalReal(site["sizeAll"])??Scalar.Real(site["size"]),book=Scalar.Real(site["cost"])*size/all;
            bool Match(int j)=>j>=0&&j<buildings.Count&&!Yes(buildings[j]["closed"])&&!Yes(buildings[j]["plot"])&&
                Scalar.OptionalInteger(buildings[j]["into"])==null&&Scalar.Text(buildings[j]["type"])==type&&Scalar.Integer(buildings[j]["state"])==s;
            int index=Scalar.OptionalInteger(site["bOpen"])??-1;
            if(!Match(index))
            {
                if(open!=null)index=open.Find(buildings,s,type);
                else {index=0;while(index<buildings.Count&&!Match(index))index++;}
            }
            if(index==buildings.Count)NewBuilding(w,site,size,book,held);
            else {
                var b=(JObject)buildings[index];
                var shares=NativeFirms.NormShares(w,b);
                foreach(var sh in shares)foreach(var id in sh["loanIds"]){
                    var loan=NativeFirms.LoanById(w,id);
                    if(loan!=null&&Scalar.OptionalReal(loan["lv"])==null)loan["lv"]=sh["lv"];
                }
                b["capacity"]=Scalar.Real(b["capacity"])+size;b["built"]=(Scalar.OptionalReal(b["built"])??Scalar.Real(b["capacity"])-size)+size;
                b["levels"]=(Scalar.OptionalReal(b["levels"])>0?Scalar.Real(b["levels"]):Math.Max(1,Math.Ceiling(Math.Max(Scalar.Real(b["built"]),Scalar.Real(b["capacity"]))-1e-6)))+size;
                var share=shares.FirstOrDefault(x=>Scalar.Integer(x["type"])==holder&&Scalar.Integer(x["id"])==owner&&Scalar.OptionalInteger(x["heldBy"])==held);
                if(share==null){
                    share=NativeFirms.NewShare(holder,owner,0);
                    if(held.HasValue){share["heldBy"]=held.Value;share["heldSince"]=week;}
                    shares.Add(share);
                }
                share["lv"]=Scalar.Real(share["lv"])+size;share["book"]=Scalar.Real(share["book"])+book;
                if(shares.Count==1)b["book"]=share["book"];
                b["grewLv"]=(week-Scalar.OptionalInteger(b["grewWeek"])<13?Scalar.OptionalReal(b["grewLv"])??0:0)+size;b["grewWeek"]=week;
                if(shares.Count>1)NativeFirms.SyncOwner(b,week);
                else if(held.HasValue){b["bankHeld"]=true;b["heldBy"]=held.Value;b["heldSince"]=week;}
            }
            site["bOpen"]=index;
            scratch.RemoveAnnotations<ProductionPlan>();
            if(!last){site["size"]=Scalar.Real(site["size"])-size;return index;}
            TransferLoan(w,site,index,holder,held,all);
            if(Scalar.Real(site["cash"])>0)NativeMoney.Pay(w,6,i,1,index,Scalar.Real(site["cash"]));
            site["done"]=true;
            if(type=="railway"&&Scalar.OptionalInteger(site["leg"])>=0){
                var t=NativeData.Tables(w.Data);
                var legs=w.State["legs"];
                int l=Scalar.Integer(site["leg"]);
                double length=LegSize(w,t,RouteUnits.For(t),l);
                if(length>0){
                    EnsureRail(w,t,RouteUnits.For(t));
                    w.Column<double>(legs["railOwn"])[2*l+(Yes(site["end"])?1:0)]+=size/length;
                    legs["railVer"]=(Scalar.OptionalInteger(legs["railVer"])??0)+1;
                }
            }
            return index;
        }
        sealed class RetoolRows
        {
            readonly Dictionary<(int,string),List<JObject>> groups=new();
            int next;
            internal IEnumerable<JObject> Peers(NativeWorld w,JArray buildings,JToken source)
            {
                (int,string) Key(JToken b)=>(Host(w,Scalar.Integer(b["state"])),Scalar.Text(b["type"]));
                while(next<buildings.Count)
                {
                    var b=(JObject)buildings[next++];
                    var key=Key(b);
                    if(!groups.TryGetValue(key,out var rows))groups.Add(key,rows=new List<JObject>());
                    rows.Add(b);
                }
                return groups[Key(source)];
            }
        }

        static void FinishRetool(NativeWorld w,JArray reasons,JObject scratch,int i,RetoolRows rows){
            var site=(JObject)w.State["sites"][i];
            var buildings=(JArray)w.State["buildings"];
            int b=Scalar.Integer(site["retool"]["b"]);
            string method=Scalar.Text(site["retool"]["method"]);
            double weeks=1;
            if(b>=0&&b<buildings.Count){
                var source=buildings[b];
                var recipes=Recipes.Shared(NativeData.Tables(w.Data));
                double total=Scalar.Real(source["capacity"]),on=0;
                foreach(JObject other in rows.Peers(w,buildings,source)){
                    if(other==source||Yes(other["closed"])||Yes(other["plot"])||Scalar.Real(other["capacity"])<=0||
                        Scalar.Text(other["type"])!=Scalar.Text(source["type"])||Host(w,Scalar.Integer(source["state"]))!=Host(w,Scalar.Integer(other["state"])))continue;
                    total+=Scalar.Real(other["capacity"]);
                    if(recipes.ForBuilding(other).Id==method)on+=Scalar.Real(other["capacity"]);
                }
                weeks=(3+9*(1-(total>0?on/total:0)))*52/12;
            }
            while(b>=0&&b<buildings.Count&&Scalar.OptionalInteger(buildings[b]["into"])!=null)b=Scalar.Integer(buildings[b]["into"]);
            if(b<0||b>=buildings.Count||Yes(buildings[b]["closed"])){NativeFirms.AbandonSite(w,reasons,scratch,i);return;}
            var bd=(JObject)buildings[b];
            bool staffed=Yes(w.State["labour"]?["p10"])&&bd["emp"] is JArray&&!Yes(bd["plot"]);
            if(staffed&&bd["empP"]==null)NativeLabour.EnsureStaff(w,bd);
            RecipeSlot.Change(bd,method);
            if(staffed)NativeLabour.EnsureStaff(w,bd,null,true);
            bd["ramp"]=null;bd["retool"]=0;bd["methodWeek"]=w.State["week"];
            int owner=Scalar.Integer(site["owner"]),holder=Scalar.OptionalInteger(site["ownerType"])??3;
            TransferLoan(w,site,b,holder,null,null);
            if(Scalar.Real(site["cash"])>0)NativeTrade.PayAcross(w,reasons,scratch,6,i,holder,owner,Scalar.Real(site["cash"]));
            site["done"]=true;scratch.RemoveAnnotations<ProductionPlan>();
            Emit(w,reasons,new JObject{["kind"]="invest",["actor"]=new JObject{["type"]="owners",["id"]=owner},
                ["act"]="method",["target"]=new JObject{["type"]="building",["id"]=site["type"]},["where"]=new JObject{["state"]=site["state"]},["amount"]=weeks/(52.0/12)});
        }
    }
}
