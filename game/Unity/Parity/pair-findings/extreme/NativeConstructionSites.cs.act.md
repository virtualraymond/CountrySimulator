# NativeConstructionSites.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeConstructionSites.cs`
- JavaScript reference: `core/finance/construction.js`
- Model: claude-opus-5-5 (high effort); 9205 tokens in, 10829 out, about $0.25
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

All speedups below are estimates and have not been measured.

1. **Per-state memo of `NativeServices.CpPrice` and `NativeServices.SiteSpeed` inside `Evaluate`** (area: caching / hoisting invariant work). These run once per live site, but their result only depends on the state, and `Evaluate` changes nothing in the world. Each state is now evaluated once per tick, on first use, in the same position relative to the wage read. Expected: roughly 1.5–3× on `Evaluate` when many sites share few states, and no gain when every site is in a different state.
2. **Hoist the per-material JSON lookups out of the inner loops in `Evaluate`** (area: data access / hot path). `a["got"]`, `a["skip"]`, `a["fb"]` were looked up for every material, and `a["want"]` for every delivery. Each is a Newtonsoft dictionary walk. They are now read once per site, and `null` handling is unchanged (`?[]` and an indexer on a null token still throw or short-circuit as before). Expected: about 1.3–2× on the material loop.
3. **Read `size` once and `Math.Max(0,hands)` once** (area: hot path). The original evaluated `Read("size")` twice per site: once directly and once as the fallback for `sizeAll`. Both reads are pure. Expected: under 5%.
4. **Use `Array.Empty` for sites without materials** (area: allocations). This avoids allocating a zero-length array per such site. Expected: negligible to small.
5. **Static receipt-key array in `Run`** (area: allocations). This removes one `string[]` allocation per receipt. Expected: small.
6. **Compute `OptionalInteger(spec["leg"])>=0` once in `StartSite`** (area: hot path). This removes a repeated parse on a cold path. Expected: negligible.
7. **Use a static `ReadOr` helper instead of the capturing local `Read`** (area: closures). There was no heap allocation before, because the local function was never converted to a delegate. This only removes the display struct and keeps call-site semantics identical. Expected: negligible.

## Risks

- **Change 1:** this assumes `CpPrice` and `SiteSpeed` are deterministic and side-effect-free for a given `(w, s)` during `Evaluate`. Nothing is mutated between calls, but if either one keeps call-count-dependent internal state, results could differ.
  - It also assumes both return `double`. If either returns another type, the memo arrays' element type must be changed to match.
  - Exception order is preserved: the wage is read first, then the price, then the speed.
- **Changes 2–7:** none. Read order and exceptions are unchanged.
- **Not done:** zeroing `gotWeek` by mutating the existing `JValue` objects instead of replacing them. This could alias shared tokens, so it was left out.
- **Not done:** switching `sites`, `mat` and the other `JObject` maps to typed arrays. This would need `NativeWorld` and the save format to change in other files.

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeConstruction
    {
        static readonly string[] ReceiptKeys={"state","ownerType","purpose","payLast","payLastG"};
        static double HostRate(NativeWorld w,int n,int h)=>n==h?1:NativeTrade.Convert(w,1,n,h)*(1-.005);
        static double ReadOr(JToken a,string key,double fallback=0)=>Scalar.OptionalReal(a[key])??fallback;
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
            bool isLeg=Scalar.OptionalInteger(spec["leg"])>=0;
            if(rt==null&&!test&&!isLeg&&size>0){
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
            if(isLeg){site["leg"]=spec["leg"];site["end"]=Yes(spec["end"])?1:0;}
            int holder=Scalar.OptionalInteger(spec["ownerType"])??3;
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
        static System.Collections.Generic.List<Sites.Result> Evaluate(NativeWorld w)
        {
            var sites=(JArray)w.State["sites"];
            var results=new System.Collections.Generic.List<Sites.Result>(sites.Count);
            if(sites.Count==0)return results;
            int hands=Id(w,"professions","hands"),count=Math.Max(1,(w.Data["professions"]?["rows"] as JArray)?.Count??0);
            int crew=hands<0||w.Data["methods"]==null?1:13;
            int handsCol=Math.Max(0,hands);
            int goods=Scalar.Integer(w.State["dims"]["nGoods"]);
            var prices=new NativeWorld.NumericColumn(w,w.State["markets"]["price"]);
            var wages=new NativeWorld.NumericColumn(w,w.State["labour"]["wage"]);
            // Per-state memo of CpPrice / SiteSpeed (Evaluate mutates nothing).
            double[] cpMemo=Array.Empty<double>(),speedMemo=Array.Empty<double>();
            bool[] memoHas=Array.Empty<bool>();
            int siteCount=sites.Count;
            for(int i=0;i<siteCount;i++)
            {
                var a=sites[i];
                if(!Live(a))continue;
                int s=Scalar.Integer(a["state"]);
                var mat=(JObject)a["mat"];
                double age=ReadOr(a,"age"),work=ReadOr(a,"workDone"),total=ReadOr(a,"crewWeeks");
                double wage=wages.At(s*count+handsCol);
                double cpPrice,speed;
                if(s>=0){
                    if(s>=memoHas.Length){
                        int len=Math.Max(s+1,memoHas.Length*2);
                        Array.Resize(ref memoHas,len);Array.Resize(ref cpMemo,len);Array.Resize(ref speedMemo,len);
                    }
                    if(!memoHas[s]){
                        cpMemo[s]=NativeServices.CpPrice(w,s);
                        speedMemo[s]=NativeServices.SiteSpeed(w,s);
                        memoHas[s]=true;
                    }
                    cpPrice=cpMemo[s];speed=speedMemo[s];
                }else{
                    cpPrice=NativeServices.CpPrice(w,s);speed=NativeServices.SiteSpeed(w,s);
                }
                int matCount=mat.Count;
                var input=new Sites.Input {
                    Id=i,Age=age,Work=work,Total=total,
                    Wage=wage,Price=cpPrice,Speed=speed,
                    Private=!Yes(a["foreclosed"])&&(Scalar.OptionalInteger(a["ownerType"])??3)==3,
                    Ask=ReadOr(a,"cpAsk"),Post=ReadOr(a,"cpPost"),Cp=ReadOr(a,"cpWk"),Sector=ReadOr(a,"cpSector"),Pay=ReadOr(a,"payWk"),
                    Stall=Scalar.OptionalInteger(a["stall"])==1,Retool=Yes(a["retool"]),
                    Rail=Scalar.Text(a["type"])=="railway"||Scalar.OptionalInteger(a["leg"])>=0,
                    Fill=1,Materials=matCount==0?Array.Empty<Sites.Material>():new Sites.Material[matCount]
                };
                double size=ReadOr(a,"size");
                input.All=ReadOr(a,"sizeAll",size);input.Size=size;input.Weeks=ReadOr(a,"weeks");input.Rate=ReadOr(a,"rate",20);
                input.Cash=ReadOr(a,"cash");input.Credit=ReadOr(a,"credit");input.Stuck=ReadOr(a,"stuck");
                if(matCount>0){
                    var gotTok=a["got"];var skipTok=a["skip"];var fbTok=a["fb"];
                    int index=0;
                    foreach(var m in mat.Properties())
                    {
                        string id=m.Name;
                        input.Materials[index++]=new Sites.Material { Id=id,Required=Scalar.Real(m.Value),Got=Scalar.Real(gotTok[id]),
                            Skip=Scalar.OptionalReal(skipTok?[id])??0,Fallback=Scalar.OptionalReal(fbTok?[id])??0,
                            Price=prices.At(s*goods+Id(w,"goods",id)) };
                    }
                }
                var gotWeek=(JObject)a["gotWeek"];
                if(gotWeek.Count>0){
                    var wantTok=a["want"];
                    foreach(var d in gotWeek.Properties())
                        input.Delivery(Scalar.Real(d.Value),Scalar.OptionalReal(wantTok[d.Name])??0);
                }
                results.Add(Sites.Progress(input,crew));
            }
            return results;
        }
        public static void Run(NativeWorld w,JArray reasons,JObject scratch){
            var result=Evaluate(w);
            var receipts=new JArray();
            if(w.State["invest"] is JObject inv)inv["constructionReceipts"]=receipts;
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
                    foreach(var k in ReceiptKeys)if(a[k]!=null)receipt[k]=a[k];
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
                    int b=OpenLevels(w,reasons,scratch,i,amount,last);
                    var reason=Reason("finish",amount);reason["building"]=b;Emit(w,reasons,reason);
                    if(last&&Yes(a["foreclosed"]))NativeFirms.SellHeld(w,reasons,scratch,b);
                }
                if(!Yes(a["foreclosed"])&&r.Levels>0)Finish(r.Levels,false);
                if(r.Finish){
                    if(a["retool"] is JObject)FinishRetool(w,reasons,scratch,i);
                    else Finish(Scalar.Real(a["size"]),true);
                }else foreach(var m in r.Materials)NativeWorld.Put(a["want"],m.Id,m.Want);
            }
            Drain(w,reasons,scratch,false);
        }
    }
}
```