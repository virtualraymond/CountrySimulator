using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeConstruction
    {
        internal static double HostRate(NativeWorld w,int n,int h)=>n==h?1:NativeTrade.Convert(w,1,n,h)*(1-.005);
        public static double OwnersToSite(NativeWorld w,JArray reasons,JObject scratch,int n,int i,double amount){
            double rate=HostRate(w,n,Scalar.Integer(w.State["sites"][i]["nation"]));
            double from=Math.Min(amount/rate,Math.Max(0,At(w,w.State["nations"]["ownersCash"],n)));
            if(from<=0)return 0;
            if(rate!=1)return NativeTrade.PayAcross(w,reasons,scratch,3,n,6,i,from);
            NativeMoney.Pay(w,3,n,6,i,from);
            return from;
        }
        public static int StartSite(NativeWorld w,JArray reasons,JObject scratch,JObject spec){
            var sites=(JArray)w.State["sites"];
            int i=sites.Count,s=Scalar.Integer(spec["state"]),owner=Scalar.Integer(spec["owner"]),host=Host(w,s);
            string type=Scalar.Text(spec["type"]);
            var row=Row(w,"buildings",type);
            bool test=row["output"]?.Type==JTokenType.String;
            var rt=spec["retool"] as JObject;
            double size=Scalar.Real(spec["size"]),cost=Scalar.Real(spec["cost"]),equity=Scalar.OptionalReal(spec["equity"])??0,loan=Scalar.OptionalReal(spec["loan"])??0;
            int holder=Scalar.OptionalInteger(spec["ownerType"])??3;
            if(holder==3 && loan>0) throw new InvalidOperationException("New private sites require investment pool funding");
            if(rt==null&&!test&&!(Scalar.OptionalInteger(spec["leg"])>=0)&&size>0){
                double levels=Math.Max(1,Math.Floor(size+.5)),k=levels/size;
                size=levels;cost*=k;equity*=k;loan*=k;
            }
            double mult=rt==null?BuildMult(w,type,s):1;
            var mat=new JObject();var got=new JObject();var want=new JObject();
            if(rt!=null)mat=(JObject)rt["mats"].DeepClone();
            else if(test){
                if(Scalar.OptionalReal(row["buildIron"])>0&&Id(w,"goods","iron")>=0)mat["iron"]=Scalar.Real(row["buildIron"])*size*mult;
            }else foreach(var m in row["build"]?["materials"]??new JArray()){
                string good=Scalar.Text(m["good"]);
                if(Id(w,"goods",good)>=0&&Scalar.Real(m["qty"])>0)mat[good]=Scalar.Real(m["qty"])*size*mult;
            }
            double points=rt!=null?0:(Scalar.OptionalReal((test?row["buildLabourWeeks"]:row["build"]?["crewWeeks"]))??0)*mult*size;
            double rate=NativeServices.ProjectRate(w,s),weeks=rt!=null?1:Math.Max(1,Math.Ceiling(points/rate));
            double frac=points>0?Math.Min(1,Math.Min(rate,points)/points):Math.Min(1,1/weeks);
            foreach(var prop in mat.Properties()){got[prop.Name]=0;want[prop.Name]=Math.Max(0,Scalar.Real(prop.Value)*frac);}
            var site=new JObject{["id"]=i,["type"]=type,["state"]=s,["nation"]=host,["owner"]=owner,["size"]=size,["cost"]=cost,
                ["crewWeeks"]=points,["workDone"]=0,["mat"]=mat,["got"]=got,["want"]=want,["gotWeek"]=got.DeepClone(),["fb"]=new JObject(),
                ["cpWk"]=0,["cpLast"]=0,["ownLast"]=0,["cpSector"]=0,["cpOwn"]=0,["rate"]=rate,["weeks"]=weeks,
                ["age"]=0,["stall"]=0,["stuck"]=0,["cash"]=0,["loanId"]=-1,["credit"]=0,["priority"]=Yes(spec["priority"]),
                ["done"]=false,["abandoned"]=false};
            if(rt!=null)site["retool"]=new JObject{["b"]=rt["b"],["method"]=rt["method"]};
            if(Scalar.OptionalInteger(spec["leg"])>=0){site["leg"]=spec["leg"];site["end"]=Yes(spec["end"])?1:0;}
            if(w.State["fiscal"] is JObject||spec["ownerType"]!=null){site["ownerType"]=holder;site["purpose"]=Scalar.Text(spec["purpose"])??"private";}
            sites.Add(site);
            if(equity>0){
                if(holder==3)OwnersToSite(w,reasons,scratch,owner,i,equity);
                else NativeMoney.Pay(w,holder,owner,6,i,equity);
            }
            if(loan>0&&Scalar.OptionalInteger(spec["bank"])>=0){
                int bank=Scalar.Integer(spec["bank"]);
                double interest=Scalar.OptionalReal(spec["rate"])??NativeFinance.LoanRate(NativeFinance.BankRateOf(w,bank),At(w,w.State["banks"]?["conf"],bank,60),bank!=host);
                var rec=NativeFinance.NewLoan(w,reasons,scratch,new JObject{["bank"]=bank,["kind"]="site",["bType"]=6,["bId"]=i,["principal"]=0,["rate"]=interest});
                if(rec!=null){site["loanId"]=rec["id"];site["credit"]=loan;}
            }
            return i;
        }
        // Evaluate all sites against opening prices before applying any
        // funding, foreclosure or completion. Preserve site and material order.
        static System.Collections.Generic.List<Sites.Result> Evaluate(NativeWorld w,out Sites.Material[] materials,out int used)
        {
            var sites=(JArray)w.State["sites"];
            var pool=w.InvestmentBuffers;
            var results=pool?.Construction??new System.Collections.Generic.List<Sites.Result>();
            if(pool!=null)pool.Construction=null;
            used=0;
            materials=pool?.Materials??Array.Empty<Sites.Material>();
            if(pool!=null)pool.Materials=null;
            if(sites.Count==0)return results;
            int hands=Id(w,"professions","hands"),count=Math.Max(1,(w.Data["professions"]?["rows"] as JArray)?.Count??0);
            int crew=hands<0||w.Data["methods"]==null?1:13;
            int goods=Scalar.Integer(w.State["dims"]["nGoods"]);
            var prices=new NativeWorld.NumericColumn(w,w.State["markets"]["price"]);
            var wages=new NativeWorld.NumericColumn(w,w.State["labour"]["wage"]);
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.ConstructionSites, sites.Count);
            for(int i=0;i<sites.Count;i++)
            {
                var a=sites[i];
                if(!Live(a))continue;
                int s=Scalar.Integer(a["state"]);
                var mat=(JObject)a["mat"];
                // Existing results hold their original segments when the
                // current block fills. No material references need copying.
                if(mat.Count>materials.Length-used)
                {
                    materials=new Sites.Material[Math.Max(mat.Count,Math.Max(32,materials.Length*2))];
                    used=0;
                }
                double Read(string key,double fallback=0)=>Scalar.OptionalReal(a[key])??fallback;
                var input=new Sites.Input {
                    Id=i,Age=Read("age"),Work=Read("workDone"),Total=Read("crewWeeks"),
                    Wage=wages.At(s*count+Math.Max(0,hands)),Price=NativeServices.CpPrice(w,s),Speed=NativeServices.SiteSpeed(w,s),
                    Private=!Yes(a["foreclosed"])&&(Scalar.OptionalInteger(a["ownerType"])??3)==3,
                    Ask=Read("cpAsk"),Post=Read("cpPost"),Cp=Read("cpWk"),Sector=Read("cpSector"),Pay=Read("payWk"),
                    Stall=Scalar.OptionalInteger(a["stall"])==1,Retool=Yes(a["retool"]),
                    Rail=Scalar.Text(a["type"])=="railway",
                    All=Read("sizeAll",Read("size")),Size=Read("size"),Weeks=Read("weeks"),Rate=Read("rate",20),
                    Cash=Read("cash"),Credit=Read("credit"),Stuck=Read("stuck"),Fill=1,Materials=new ArraySegment<Sites.Material>(materials,used,mat.Count)
                };
                used+=mat.Count;
                int index=0;
                foreach(var m in mat.Properties())
                {
                    string id=m.Name;
                    input.Materials[index++]=new Sites.Material { Id=id,Required=Scalar.Real(m.Value),Got=Scalar.Real(a["got"][id]),
                        Skip=Scalar.OptionalReal(a["skip"]?[id])??0,Fallback=Scalar.OptionalReal(a["fb"]?[id])??0,
                        Price=prices.At(s*goods+Id(w,"goods",id)) };
                }
                foreach(var d in ((JObject)a["gotWeek"]).Properties())
                    input.Delivery(Scalar.Real(d.Value),Scalar.OptionalReal(a["want"][d.Name])??0);
                results.Add(Sites.Progress(input,crew));
            }
            return results;
        }
        static readonly string[] ReceiptFields={"state","ownerType","purpose","payLast","payLastG"};
        public static void Run(NativeWorld w,JArray reasons,JObject scratch){
            var result=Evaluate(w,out var materials,out int used);
            var receipts=new JArray();
            if(w.State["invest"] is JObject inv)inv["constructionReceipts"]=receipts;
            RetoolRows retools=null;
            OpenBuildings open=null;
            int finishes=0;
            foreach(var r in result){
                int i=r.Id;
                var a=(JObject)w.State["sites"][i];
                int n=Scalar.Integer(a["owner"]);
                JObject Reason(string act,double value)=>new JObject{["kind"]="invest",["actor"]=new JObject{["type"]="owners",["id"]=n},
                    ["act"]=act,["target"]=new JObject{["type"]="site",["id"]=i},["amount"]=value};
                a["age"]=r.Age;
                if(r.Topup>0&&At(w,w.State["nations"]["ownersCash"],n)*HostRate(w,n,Scalar.Integer(a["nation"]))>r.Cover)
                    OwnersToSite(w,reasons,scratch,n,i,r.Topup);
                a["cpWk"]=0;
                if(r.Bought>0){NativeWorld.Put(a,"workDone",r.Work);NativeWorld.Put(a,"cpSector",r.Sector);}
                NativeWorld.Put(a,"cpLast",r.Bought);a["ownLast"]=0;NativeWorld.Put(a,"payLast",r.Pay);a["payWk"]=0;a["payLastG"]=a["payWkG"];a["payWkG"]=null;
                if(r.Receipt){
                    var receipt=new JObject();
                    foreach(var k in ReceiptFields)if(a[k]!=null)receipt[k]=a[k];
                    receipts.Add(receipt);
                }
                foreach(var prop in ((JObject)a["gotWeek"]).Properties())prop.Value=0;
                if(r.Fill.HasValue)NativeWorld.Put(a,"matFill",r.Fill.Value);
                foreach(var m in r.Materials)if(m.Waived.HasValue)(a["skip"]??=new JObject())[m.Id]=m.Waived.Value;
                if(r.Stall.HasValue){a["stall"]=r.Stall.Value;Emit(w,reasons,Reason(Yes(a["stall"])?"stall":"resume",r.Fraction));}
                NativeWorld.Put(a,"cpPostLast",r.Post);a["cpAsk"]=0;a["cpPost"]=0;a["stuck"]=r.Stuck;
                if(r.Foreclose!=null)NativeFirms.Foreclose(w,reasons,scratch,i,new JArray(r.Failure()));
                if(Yes(a["foreclosed"])){
                    double need=r.Bill-Scalar.Real(a["cash"])-Scalar.Real(a["credit"]);
                    if(need>0)NativeWorld.Put(a,"credit",Scalar.Real(a["credit"])+need);
                }
                void Finish(double amount,bool last){
                    if(++finishes==2)open=new OpenBuildings();
                    int b=OpenLevels(w,reasons,scratch,i,amount,last,open);
                    var reason=Reason("finish",amount);reason["building"]=b;Emit(w,reasons,reason);
                    if(last&&Yes(a["foreclosed"]))NativeFirms.SellHeld(w,reasons,scratch,b);
                }
                if(!Yes(a["foreclosed"])&&r.Levels>0)Finish(r.Levels,false);
                if(r.Finish){
                    if(a["retool"] is JObject)FinishRetool(w,reasons,scratch,i,retools??=new RetoolRows());
                    else Finish(Scalar.Real(a["size"]),true);
                }else foreach(var m in r.Materials)NativeWorld.Put(a["want"],m.Id,m.Want);
            }
            if(w.InvestmentBuffers!=null && materials.Length<=16384)
            {
                Array.Clear(materials,0,used);
                w.InvestmentBuffers.Materials=materials;
            }
            if(w.InvestmentBuffers!=null && result.Capacity<=4096)
            {
                result.Clear();
                w.InvestmentBuffers.Construction=result;
            }
            Drain(w,reasons,scratch,false);
        }
    }
}
