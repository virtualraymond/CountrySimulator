using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeConstruction
    {
        static double HostRate(NativeWorld w,int n,int h)=>n==h?1:NativeTrade.Convert(w,1,n,h)*(1-.005);
        public static double OwnersToSite(NativeWorld w,JArray reasons,JObject scratch,int n,int i,double amount){
            double rate=HostRate(w,n,(int)w.State["sites"][i]["nation"]);
            double from=Math.Min(amount/rate,Math.Max(0,At(w,w.State["nations"]["ownersCash"],n)));
            if(from<=0)return 0;
            if(rate!=1)return NativeTrade.PayAcross(w,reasons,scratch,3,n,6,i,from);
            NativeMoney.Pay(w,3,n,6,i,from);
            return from;
        }
        public static int StartSite(NativeWorld w,JArray reasons,JObject scratch,JObject spec){
            var sites=(JArray)w.State["sites"];
            int i=sites.Count,s=(int)spec["state"],owner=(int)spec["owner"],host=Host(w,s);
            string type=(string)spec["type"];
            var row=Row(w,"buildings",type);
            bool test=row["output"]?.Type==JTokenType.String;
            var rt=spec["retool"] as JObject;
            double size=(double)spec["size"],cost=(double)spec["cost"],equity=(double?)spec["equity"]??0,loan=(double?)spec["loan"]??0;
            if(rt==null&&!test&&!((int?)spec["leg"]>=0)&&size>0){
                double levels=Math.Max(1,Math.Floor(size+.5)),k=levels/size;
                size=levels;cost*=k;equity*=k;loan*=k;
            }
            double mult=rt==null?BuildMult(w,type,s):1;
            var mat=new JObject();var got=new JObject();var want=new JObject();
            if(rt!=null)mat=(JObject)rt["mats"].DeepClone();
            else if(test){
                if((double?)row["buildIron"]>0&&Id(w,"goods","iron")>=0)mat["iron"]=(double)row["buildIron"]*size*mult;
            }else foreach(var m in row["build"]?["materials"]??new JArray()){
                string good=(string)m["good"];
                if(Id(w,"goods",good)>=0&&(double)m["qty"]>0)mat[good]=(double)m["qty"]*size*mult;
            }
            double points=rt!=null?0:((double?)(test?row["buildLabourWeeks"]:row["build"]?["crewWeeks"])??0)*mult*size;
            double rate=NativeServices.ProjectRate(w,s),weeks=rt!=null?1:Math.Max(1,Math.Ceiling(points/rate));
            double frac=points>0?Math.Min(1,Math.Min(rate,points)/points):Math.Min(1,1/weeks);
            foreach(var prop in mat.Properties()){got[prop.Name]=0;want[prop.Name]=Math.Max(0,(double)prop.Value*frac);}
            var site=new JObject{["id"]=i,["type"]=type,["state"]=s,["nation"]=host,["owner"]=owner,["size"]=size,["cost"]=cost,
                ["crewWeeks"]=points,["workDone"]=0,["mat"]=mat,["got"]=got,["want"]=want,["gotWeek"]=got.DeepClone(),["fb"]=new JObject(),
                ["cpWk"]=0,["cpLast"]=0,["ownLast"]=0,["cpSector"]=0,["cpOwn"]=0,["rate"]=rate,["weeks"]=weeks,
                ["age"]=0,["stall"]=0,["stuck"]=0,["cash"]=0,["loanId"]=-1,["credit"]=0,["priority"]=Yes(spec["priority"]),
                ["done"]=false,["abandoned"]=false};
            if(rt!=null)site["retool"]=new JObject{["b"]=rt["b"],["method"]=rt["method"]};
            if((int?)spec["leg"]>=0){site["leg"]=spec["leg"];site["end"]=Yes(spec["end"])?1:0;}
            int holder=(int?)spec["ownerType"]??3;
            if(w.State["fiscal"] is JObject||spec["ownerType"]!=null){site["ownerType"]=holder;site["purpose"]=(string)spec["purpose"]??"private";}
            sites.Add(site);
            if(equity>0){
                if(holder==3)OwnersToSite(w,reasons,scratch,owner,i,equity);
                else NativeMoney.Pay(w,holder,owner,6,i,equity);
            }
            if(loan>0&&(int?)spec["bank"]>=0){
                int bank=(int)spec["bank"];
                double interest=(double?)spec["rate"]??NativeFinance.LoanRate(NativeFinance.BankRateOf(w,bank),At(w,w.State["banks"]?["conf"],bank,60),bank!=host);
                var rec=NativeFinance.NewLoan(w,reasons,scratch,new JObject{["bank"]=bank,["kind"]="site",["bType"]=6,["bId"]=i,["principal"]=0,["rate"]=interest});
                if(rec!=null){site["loanId"]=rec["id"];site["credit"]=loan;}
            }
            return i;
        }
        static JObject Inputs(NativeWorld w){
            var rows=new JArray();
            var sites=(JArray)w.State["sites"];
            int hands=Id(w,"professions","hands"),count=Math.Max(1,(w.Data["professions"]?["rows"] as JArray)?.Count??0);
            for(int i=0;i<sites.Count;i++){
                var a=sites[i];
                if(!Live(a))continue;
                int s=(int)a["state"];
                var materials=new JArray();var deliveries=new JArray();
                foreach(var m in ((JObject)a["mat"]).Properties()){
                    string id=m.Name;
                    int j=s*(int)w.State["dims"]["nGoods"]+Id(w,"goods",id);
                    materials.Add(new JArray(id,m.Value,a["got"][id],(double?)a["skip"]?[id]??0,(double?)a["fb"]?[id]??0,At(w,w.State["markets"]["price"],j)));
                }
                foreach(var d in ((JObject)a["gotWeek"]).Properties())deliveries.Add(new JArray(d.Value,(double?)a["want"][d.Name]??0));
                var row=new JObject{["i"]=i,["work"]=a["workDone"],["total"]=a["crewWeeks"],
                    ["wage"]=At(w,w.State["labour"]["wage"],s*count+Math.Max(0,hands)),["price"]=NativeServices.CpPrice(w,s),["speed"]=NativeServices.SiteSpeed(w,s),
                    ["private"]=!Yes(a["foreclosed"])&&((int?)a["ownerType"]??3)==3,["ask"]=a["cpAsk"],["post"]=a["cpPost"],["cp"]=a["cpWk"],
                    ["sector"]=a["cpSector"],["pay"]=a["payWk"],["stall"]=(int?)a["stall"]==1,["retool"]=Yes(a["retool"]),
                    ["rail"]=(string)a["type"]=="railway"||(int?)a["leg"]>=0,["all"]=a["sizeAll"],["materials"]=materials,["deliveries"]=deliveries};
                foreach(var key in new[]{"age","weeks","rate","cash","credit","stuck","size"})row[key]=a[key];
                rows.Add(row);
            }
            return new JObject{["rows"]=rows,["crew"]=hands<0||w.Data["methods"]==null?1:13};
        }
        public static void Run(NativeWorld w,JArray reasons,JObject scratch){
            var result=Sites.Run(Inputs(w),NativeData.Tables(w.Data));
            var receipts=new JArray();
            if(w.State["invest"] is JObject inv)inv["constructionReceipts"]=receipts;
            foreach(var r in result["rows"]){
                int i=(int)r["i"];
                var a=(JObject)w.State["sites"][i];
                int n=(int)a["owner"];
                JObject Reason(string act,double value)=>new JObject{["kind"]="invest",["actor"]=new JObject{["type"]="owners",["id"]=n},
                    ["act"]=act,["target"]=new JObject{["type"]="site",["id"]=i},["amount"]=value};
                a["age"]=r["age"];
                if((double?)r["topup"]>0&&At(w,w.State["nations"]["ownersCash"],n)*HostRate(w,n,(int)a["nation"])>(double)r["cover"])
                    OwnersToSite(w,reasons,scratch,n,i,(double)r["topup"]);
                a["cpWk"]=0;
                if(r["sector"]!=null){NativeWorld.Put(a,"workDone",(double)r["work"]);NativeWorld.Put(a,"cpSector",(double)r["sector"]);}
                NativeWorld.Put(a,"cpLast",(double)r["bought"]);a["ownLast"]=0;NativeWorld.Put(a,"payLast",(double)r["pay"]);a["payWk"]=0;a["payLastG"]=a["payWkG"];a["payWkG"]=null;
                if(Yes(r["receipt"])){
                    var receipt=new JObject();
                    foreach(var k in new[]{"state","ownerType","purpose","payLast","payLastG"})if(a[k]!=null)receipt[k]=a[k];
                    receipts.Add(receipt);
                }
                foreach(var prop in ((JObject)a["gotWeek"]).Properties())prop.Value=0;
                if(r["fill"]!=null)NativeWorld.Put(a,"matFill",(double)r["fill"]);
                if(r["skip"] is JObject skip){a["skip"]??=new JObject();foreach(var p in skip.Properties())a["skip"][p.Name]=p.Value;}
                if(r["stall"]!=null){a["stall"]=r["stall"];Emit(w,reasons,Reason(Yes(a["stall"])?"stall":"resume",(double)r["fraction"]));}
                NativeWorld.Put(a,"cpPostLast",(double)r["post"]);a["cpAsk"]=0;a["cpPost"]=0;a["stuck"]=r["stuck"];
                if(r["foreclose"] is JObject fc)NativeFirms.Foreclose(w,reasons,scratch,i,new JArray(fc));
                if(Yes(a["foreclosed"])){
                    double need=(double)r["bill"]-(double)a["cash"]-(double)a["credit"];
                    if(need>0)NativeWorld.Put(a,"credit",(double)a["credit"]+need);
                }
                void Finish(double amount,bool last){
                    int b=OpenLevels(w,reasons,scratch,i,amount,last);
                    var reason=Reason("finish",amount);reason["building"]=b;Emit(w,reasons,reason);
                    if(last&&Yes(a["foreclosed"]))NativeFirms.SellHeld(w,reasons,scratch,b);
                }
                if(!Yes(a["foreclosed"])&&(double?)r["levels"]>0)Finish((double)r["levels"],false);
                if(Yes(r["finish"])){
                    if(a["retool"] is JObject)FinishRetool(w,reasons,scratch,i);
                    else Finish((double)a["size"],true);
                }else foreach(var p in ((JObject)r["want"]).Properties())a["want"][p.Name]=p.Value;
            }
            Drain(w,reasons,scratch,false);
        }
    }
}
