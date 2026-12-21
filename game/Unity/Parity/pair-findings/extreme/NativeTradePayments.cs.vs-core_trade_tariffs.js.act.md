# NativeTradePayments.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeTradePayments.cs`
- JavaScript reference: `core/trade/tariffs.js`
- Model: claude-opus-5-5 (high effort); 18992 tokens in, 9898 out, about $0.27
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

All gains are estimates and have not been measured.

1. **Same-nation fast path in `PayAcross`** (hot-path restructuring / short-circuit). When `a==b`, the result never uses `rate` or `fee`. The old code still computed `Convert(w,1,a,b)` on the non-market path, which costs two string-keyed `JToken` lookups plus a `Column` resolve. The new code returns right after the two cash moves. Estimated **~2–3× faster for same-nation payments**. `ChargeTariff` always pays within one nation, so it takes this path every time.
2. **Lazy `flows` lookup in `PayAcross`** (hoisting / short-circuit). `s["flows"]` is now read only when a treasury payer needs `treasuryOut`, or when finance crosses a border. It is also read after the `amountFrom>0` early exit, so zero or negative payments cost nothing. Estimated **~5–15% per cross-border call**.
3. **Skip `HolderNation` when the nations are already known** (hot-path / redundant work). `ChargeTariff`, `PaySubsidy` and `ChargeExportTariff` call `PayAcross` with holder types 3, 4 or 5. For those types `HolderNation` simply returns the id. These callers now pass the nations straight to the internal overload, which removes two switch dispatches per call. Estimated **~3–5% per call**.
4. **Reuse looked-up tokens** (data access). `Cash` (trader case) and the `MarketPayments` constructor now look up `s["trade"]` once instead of twice. `ChargeTariff`, `PaySubsidy` and `ChargeExportTariff` cache `w.State` and `nations` once per call. Estimated **~3–8% on those paths**.
5. **Removed the unused `using System.Linq`** (tidiness, no runtime effect). Expected speedup: **none**.

All arithmetic expressions and their evaluation order are unchanged: `fee`, `got`, `value`, `fee*rate`, `amountFrom*rate`, `amountFrom-fee`. Every array write happens in the same order as before.

## Risks

- **Change 1:** this assumes `Tariffs.FxRate(par,a,a)` has no side effects and never throws. It mirrors JS `fxRate`, which returns 1 early when the two nations match. If the C# `FxRate` could throw for `a==b`, that exception would no longer occur. Results are otherwise identical, because the rate was unused when `a==b`.
- **Change 2:** `s["flows"]` is now read later, after the `Cash` calls on the finance path. Nothing in this file replaces `state.flows` in between. The same token is therefore read, and missing or non-object cases still produce the same null or exception at the same logical point.
- **Bigger gains would need changes to other files.** One example is caching column arrays per `NativeWorld`, or passing a `MarketPayments`-style context into `Cash`, `ChargeTariff` and `PaySubsidy` callers. That needs confirmation from `NativeWorld` that column arrays are never re-bound mid-tick, so I left it out.

```csharp
using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeTrade
    {
        static double[] D(NativeWorld w,JToken obj,string key) => w.Column<double>(obj[key]);
        static int At(NativeWorld w,JToken marker,int i) => NativeWorld.IntegerAt(w.Column(marker), i);
        static int Goods(NativeWorld w) => Scalar.Integer(w.State["dims"]["nGoods"]);
        static int Nation(NativeWorld w,int state) => At(w,w.State["states"]["nation"],state);
        public static int HolderNation(NativeWorld w,int type,int id)
        {
            switch(type)
            {
                case 3:case 4:case 5:return id;
                case 1:return Nation(w,Scalar.Integer(w.State["buildings"][id]["state"]));
                case 2:
                {
                    var s=w.State;
                    return Nation(w,id/(D(w,s["households"],"cash").Length/Scalar.Integer(s["dims"]["nStates"])));
                }
                case 6:return Scalar.Integer(w.State["sites"][id]["nation"]);
                default:return -1;
            }
        }

        static void Cash(NativeWorld w,int type,int id,double delta)
        {
            var s=w.State;
            switch(type)
            {
                case 1:
                    if(w.ClearingCash!=null){w.ClearingCash[id]+=delta;break;}
                    goto case 6;
                case 6:
                    var item=s[type==1?"buildings":"sites"][id];
                    NativeWorld.Put(item,"cash",Scalar.Real(item["cash"])+delta);
                    break;
                case 2:D(w,s["households"],"cash")[id]+=delta;break;
                case 3:case 5:
                    D(w,s["nations"],"ownersCash")[id]+=delta;
                    if(type==5)
                    {
                        var trade=s["trade"];
                        if(trade?["moneyIn"] is JObject)
                            D(w,trade,delta>0?"moneyIn":"moneyOut")[id]+=Math.Abs(delta);
                    }
                    break;
                case 4:D(w,s["nations"],"treasury")[id]+=delta;break;
                case 7:D(w,s["continent"]["overseas"],"purse")[id]+=delta;break;
                default:throw new ArgumentOutOfRangeException(nameof(type));
            }
        }

        public static double Convert(NativeWorld w,double amount,int from,int to) =>
            amount*Tariffs.FxRate(w.State["nations"]["par"] is JObject p?w.Column<double>(p):null,from,to);

        internal sealed class MarketPayments
        {
            internal readonly double[] Par,Owners,In,Out;
            internal double[] Gold,Deposits,Cross;
            internal readonly int Count;
            internal NativeCurrency.ReserveColumns Reserves;
            internal MarketPayments(NativeWorld w)
            {
                var s=w.State;var nat=s["nations"];
                Owners=D(w,nat,"ownersCash");
                Count=Scalar.Integer(s["dims"]["nNations"]);
                if(nat["par"] is JObject)Par=D(w,nat,"par");
                var trade=s["trade"];
                if(trade?["moneyIn"] is JObject)
                {
                    In=D(w,trade,"moneyIn"); Out=D(w,trade,"moneyOut");
                }
            }
            internal void Trader(int id,double delta)
            {
                Owners[id]+=delta;
                if(In!=null)(delta>0?In:Out)[id]+=Math.Abs(delta);
            }
        }

        // The fee stays with the converting country's owners. Only net gold
        // crosses the border unless the payer is an overseas region.
        public static double PayAcross(NativeWorld w,JArray reasons,JObject scratch,int fromType,int fromId,
            int toType,int toId,double amountFrom,string purpose=null)
            =>PayAcross(w,reasons,scratch,fromType,fromId,toType,toId,amountFrom,purpose,
                HolderNation(w,fromType,fromId),HolderNation(w,toType,toId),null);

        internal static double PayAcross(NativeWorld w,JArray reasons,JObject scratch,int fromType,int fromId,
            int toType,int toId,double amountFrom,string purpose,int a,int b,MarketPayments market)
        {
            if(!(amountFrom>0)) return a==b?amountFrom:0;
            var s=w.State;
            JToken flows=null;
            if(fromType==4 && purpose!="redeem")
            {
                flows=s["flows"];
                if(flows?["treasuryOut"] is JObject t)
                    w.Column<double>(t)[fromId]+=amountFrom;
            }

            if(a==b)
            {
                // Same nation: plain payment, no conversion, fee or gold.
                if(market!=null && fromType==5)market.Trader(fromId,-amountFrom);
                else Cash(w,fromType,fromId,-amountFrom);
                if(market!=null && toType==5)market.Trader(toId,amountFrom);
                else Cash(w,toType,toId,amountFrom);
                return amountFrom;
            }

            double rate=market==null?Convert(w,1,a,b):Tariffs.FxRate(market.Par,a,b),fee=Tariffs.ExchangeFee*amountFrom;
            double got=(1-Tariffs.ExchangeFee)*amountFrom*rate;
            if(market!=null && fromType==5)market.Trader(fromId,-amountFrom);
            else Cash(w,fromType,fromId,-amountFrom);
            if(market!=null && toType==5)market.Trader(toId,got);
            else Cash(w,toType,toId,got);

            var nat=s["nations"];
            var owners=market?.Owners??D(w,nat,"ownersCash");
            var gold=market==null?D(w,nat,"goldNet"):market.Gold??=D(w,nat,"goldNet");
            bool finance=s["fin"] is JObject;
            if(a<0)
            {
                owners[b]+=fee*rate;
                gold[b]+=amountFrom;
                if(finance)
                {
                    if(flows==null) flows=s["flows"];
                    D(w,s["banks"],"deposits")[b]+=amountFrom*rate;
                    D(w,flows,"bankCross")[b]+=amountFrom*rate;
                    NativeCurrency.ShipMetal(w,reasons,scratch,a,b,amountFrom,-1);
                }
            }
            else
            {
                owners[a]+=fee;
                double value=(1-Tariffs.ExchangeFee)*amountFrom*(market?.Par??D(w,nat,"par"))[a];
                gold[a]-=value;
                if(b>=0) gold[b]+=value;
                if(finance)
                {
                    double[] deposits,cross;
                    if(market==null)
                    {
                        if(flows==null) flows=s["flows"];
                        deposits=D(w,s["banks"],"deposits");
                        cross=D(w,flows,"bankCross");
                    }
                    else
                    {
                        deposits=market.Deposits??=D(w,s["banks"],"deposits");
                        if(market.Cross==null)
                        {
                            if(flows==null) flows=s["flows"];
                            market.Cross=D(w,flows,"bankCross");
                        }
                        cross=market.Cross;
                    }
                    double left=amountFrom-fee;
                    deposits[a]-=left;
                    cross[(market?.Count??Scalar.Integer(s["dims"]["nNations"]))+a]+=left;
                    if(b>=0) { deposits[b]+=got;cross[b]+=got; }
                    if(market!=null && b>=0 && value>0)market.Reserves??=new NativeCurrency.ReserveColumns(w);
                    NativeCurrency.ShipMetal(w,reasons,scratch,a,b,value,b<0?toId:-1,market?.Reserves);
                }
            }
            return got;
        }

        public static double ChargeTariff(NativeWorld w,JArray reasons,JObject scratch,int nation,double borderValue,double rate,int? good=null)
        {
            if(!(rate>0 && borderValue>0)) return 0;
            double duty=rate*borderValue;
            // TRADER (5) and TREASURY (4) of the same nation: HolderNation returns the id for both.
            PayAcross(w,reasons,scratch,5,nation,4,nation,duty,null,nation,nation,null);
            var s=w.State;
            var n=s["nations"];
            D(w,n,"tariffWeek")[nation]+=duty;
            if(good.HasValue && n["dutyImp"] is JObject) D(w,n,"dutyImp")[nation*Goods(w)+good.Value]+=duty;
            if(s["diplo"] is JObject d) D(w,d,"tariffMonth")[nation]+=duty;
            return duty;
        }

        public static double PaySubsidy(NativeWorld w,JArray reasons,JObject scratch,int payer,int traderNation,
            double value,double rate,int? good=null,string dir="export")
        {
            if(!(rate>0 && value>0)) return 0;
            double amount=rate*value;
            // TREASURY (4) -> TRADER (5): HolderNation returns the id for both.
            PayAcross(w,reasons,scratch,4,payer,5,traderNation,amount,null,payer,traderNation,null);
            var s=w.State;
            var n=s["nations"];
            D(w,n,"subsidyWeek")[payer]+=amount;
            string key=dir=="import"?"dutyImp":"dutyExp";
            if(good.HasValue && n[key] is JObject) D(w,n,key)[payer*Goods(w)+good.Value]-=amount;
            if(s["fiscal"] is JObject fiscal)
            {
                int line=payer*18+12;
                D(w,s["flows"],"spendWeek")[line]+=amount;
                D(w,fiscal,"spendTotal")[line]+=amount;
                D(w,fiscal,"spendMonth")[payer]+=amount;
            }
            return amount;
        }

        public static double ChargeExportTariff(NativeWorld w,JArray reasons,JObject scratch,int exporter,
            int traderNation,double exportValue,double rate,int? good=null)
        {
            if(!(rate>0 && exportValue>0)) return 0;
            // TRADER (5) -> TREASURY (4): HolderNation returns the id for both.
            double got=PayAcross(w,reasons,scratch,5,traderNation,4,exporter,
                Convert(w,rate*exportValue,exporter,traderNation),null,traderNation,exporter,null);
            var n=w.State["nations"];
            D(w,n,"tariffWeek")[exporter]+=got;
            if(good.HasValue && n["dutyExp"] is JObject) D(w,n,"dutyExp")[exporter*Goods(w)+good.Value]+=got;
            return got;
        }

        public static void NoteTrade(NativeWorld w,int importer,int exporter,int g,double gold)
        {
            if(!(w.State["trade"]?["book"] is JObject b) || !(gold>0) || importer<0 || exporter<0 || importer==exporter) return;
            w.TradeValues(b["month"])[(importer*Scalar.Integer(w.State["dims"]["nNations"])+exporter)*Goods(w)+g]+=gold;
        }
    }
}
```