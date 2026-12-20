# NativeTradePayments.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeTradePayments.cs`
- JavaScript reference: `core/trade/traders.js`
- Model: claude-opus-5-5 (high effort); 70686 tokens in, 10442 out, about $0.49
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

All speedups below are estimates and have not been measured.

1. **`PayAcross`, called without a market, cross-border case** (hot path, data layout). The par column used to be resolved twice: once inside `Convert` for the rate and again later for `value`. It is now resolved once, reusing the same token and the same `w.Column` call. `s["nations"]` is also looked up once and passed into `Cash`, so the nations-side `ownersCash` resolution no longer repeats `s["nations"]`. About 6–8 JObject and column lookups become about 3–4. Estimated **1.3–1.6×** for this path.
2. **`PayAcross`, overseas payer (`a<0`) with finance on**:
   - `amountFrom*rate` is computed once and reused for both deposits and bank-cross. This gives the same double, because the same operands produce the same result.
   - When a market is present, the `deposits` and `bankCross` arrays come from the market's cache (resolved through `??=` in the same order) instead of fresh `D()` lookups.
   - Estimated **1.2–1.4×** for this branch.
3. **`PayAcross`, finance cross-border branch** (hot path). `amountFrom-fee` is computed once. `nNations` is parsed with `Scalar.Integer` only when there is no market, as before. Estimated **1.05–1.1×**.
4. **`ChargeTariff`, `PaySubsidy`, `ChargeExportTariff`** (hot path, call overhead). These now call the internal `PayAcross` directly with `a`/`b` set to the nation ids. This is what `HolderNation` returns for holder types 4 and 5, so two switch dispatches and one optional-argument hop are skipped per call. Estimated **~1.05×** per call.
5. **`Cash`** (hot path, data layout):
   - An optional nations token is passed in so `s["nations"]` is not looked up again.
   - `s["trade"]` is fetched once in the trader case.
   - Estimated **~1.05–1.1×** for holder types 3, 4 and 5.
6. **Removed `using System.Linq`** (allocations/hygiene). It was unused, and no runtime effect is expected.

A structural change would give larger gains: replacing the JToken and `w.Column` lookups with typed column fields cached per world. It needs `NativeWorld` to expose stable typed columns, plus an invalidation rule for when the state tree is replaced, so it is left out (see Risks).

## Risks

- **Reusing column arrays (changes 1, 2 and 5)** assumes `w.Column<double>(token)` returns the same live backing array each time for the same token. The original code depends on this too: its `D(...)[i]+=` writes would be lost otherwise. Within one call no code path replaces the `nations`, `banks` or `flows` tokens before the reuse, so results should be identical. If `Column` could ever return a fresh copy, the original would already be broken.
- **Exception points are unchanged.** For example:
  - a missing `goldNet` still throws after the cash has moved;
  - a non-JObject `par` still falls back to `D(w,nat,"par")` exactly where it did before.
- **Not done (needs other files): typed per-world column caching.** This means replacing JToken-keyed `D()` lookups with fields on `NativeWorld`, or always routing callers through `MarketPayments`. It could give 2–5× on these helpers, but needs `NativeWorld` changes and a rule for when the state tree is reloaded.

## Optimised file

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
            var s=w.State;
            switch(type)
            {
                case 1:return Nation(w,Scalar.Integer(s["buildings"][id]["state"]));
                case 2:return Nation(w,id/(D(w,s["households"],"cash").Length/Scalar.Integer(s["dims"]["nStates"])));
                case 3:case 4:case 5:return id;
                case 6:return Scalar.Integer(s["sites"][id]["nation"]);
                default:return -1;
            }
        }

        // nat: s["nations"] when the caller already holds it (the same token), else looked up here.
        static void Cash(NativeWorld w,int type,int id,double delta,JToken nat=null)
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
                    D(w,nat??s["nations"],"ownersCash")[id]+=delta;
                    if(type==5)
                    {
                        var trade=s["trade"];
                        if(trade?["moneyIn"] is JObject)
                            D(w,trade,delta>0?"moneyIn":"moneyOut")[id]+=Math.Abs(delta);
                    }
                    break;
                case 4:D(w,nat??s["nations"],"treasury")[id]+=delta;break;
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
                if(s["trade"]?["moneyIn"] is JObject)
                {
                    In=D(w,s["trade"],"moneyIn"); Out=D(w,s["trade"],"moneyOut");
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
            var s=w.State;
            var flows=s["flows"];
            if(!(amountFrom>0)) return a==b?amountFrom:0;
            if(fromType==4 && purpose!="redeem" && flows?["treasuryOut"] is JObject t)
                w.Column<double>(t)[fromId]+=amountFrom;

            JToken nat;
            double[] par;
            double rate;
            if(market==null)
            {
                // Convert(w,1,a,b): the par column resolved once and kept for the value below (same token, same column)
                nat=s["nations"];
                par=nat["par"] is JObject p?w.Column<double>(p):null;
                rate=1*Tariffs.FxRate(par,a,b);
            }
            else
            {
                nat=null;
                par=market.Par;
                rate=Tariffs.FxRate(par,a,b);
            }
            double fee=Tariffs.ExchangeFee*amountFrom;
            double got=a==b?amountFrom:(1-Tariffs.ExchangeFee)*amountFrom*rate;

            if(market!=null && fromType==5)market.Trader(fromId,-amountFrom);
            else Cash(w,fromType,fromId,-amountFrom,nat);
            if(market!=null && toType==5)market.Trader(toId,got);
            else Cash(w,toType,toId,got,nat);
            if(a==b) return got;

            if(nat==null) nat=s["nations"];
            var owners=market?.Owners??D(w,nat,"ownersCash");
            var gold=market==null?D(w,nat,"goldNet"):market.Gold??=D(w,nat,"goldNet");
            bool finance=s["fin"] is JObject;
            if(a<0)
            {
                owners[b]+=fee*rate;
                gold[b]+=amountFrom;
                if(finance)
                {
                    double inLocal=amountFrom*rate;
                    var deposits=market==null?D(w,s["banks"],"deposits"):market.Deposits??=D(w,s["banks"],"deposits");
                    deposits[b]+=inLocal;
                    var cross=market==null?D(w,flows,"bankCross"):market.Cross??=D(w,flows,"bankCross");
                    cross[b]+=inLocal;
                    NativeCurrency.ShipMetal(w,reasons,scratch,a,b,amountFrom,-1);
                }
            }
            else
            {
                owners[a]+=fee;
                double[] parCol=par??D(w,nat,"par");
                double value=(1-Tariffs.ExchangeFee)*amountFrom*parCol[a];
                gold[a]-=value;
                if(b>=0) gold[b]+=value;
                if(finance)
                {
                    double[] deposits,cross;
                    int count;
                    if(market==null)
                    {
                        deposits=D(w,s["banks"],"deposits");
                        cross=D(w,flows,"bankCross");
                        count=Scalar.Integer(s["dims"]["nNations"]);
                    }
                    else
                    {
                        deposits=market.Deposits??=D(w,s["banks"],"deposits");
                        cross=market.Cross??=D(w,flows,"bankCross");
                        count=market.Count;
                    }
                    double net=amountFrom-fee;
                    deposits[a]-=net;
                    cross[count+a]+=net;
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
            // HolderNation(5,nation) = HolderNation(4,nation) = nation
            PayAcross(w,reasons,scratch,5,nation,4,nation,duty,null,nation,nation,null);
            var st=w.State;
            var n=st["nations"];
            D(w,n,"tariffWeek")[nation]+=duty;
            if(good.HasValue && n["dutyImp"] is JObject) D(w,n,"dutyImp")[nation*Goods(w)+good.Value]+=duty;
            if(st["diplo"] is JObject d) D(w,d,"tariffMonth")[nation]+=duty;
            return duty;
        }

        public static double PaySubsidy(NativeWorld w,JArray reasons,JObject scratch,int payer,int traderNation,
            double value,double rate,int? good=null,string dir="export")
        {
            if(!(rate>0 && value>0)) return 0;
            double amount=rate*value;
            // HolderNation(4,payer) = payer, HolderNation(5,traderNation) = traderNation
            PayAcross(w,reasons,scratch,4,payer,5,traderNation,amount,null,payer,traderNation,null);
            var st=w.State;
            var n=st["nations"];
            D(w,n,"subsidyWeek")[payer]+=amount;
            string key=dir=="import"?"dutyImp":"dutyExp";
            if(good.HasValue && n[key] is JObject) D(w,n,key)[payer*Goods(w)+good.Value]-=amount;
            if(st["fiscal"] is JObject fiscal)
            {
                int line=payer*18+12;
                D(w,st["flows"],"spendWeek")[line]+=amount;
                D(w,fiscal,"spendTotal")[line]+=amount;
                D(w,fiscal,"spendMonth")[payer]+=amount;
            }
            return amount;
        }

        public static double ChargeExportTariff(NativeWorld w,JArray reasons,JObject scratch,int exporter,
            int traderNation,double exportValue,double rate,int? good=null)
        {
            if(!(rate>0 && exportValue>0)) return 0;
            // HolderNation(5,traderNation) = traderNation, HolderNation(4,exporter) = exporter
            double got=PayAcross(w,reasons,scratch,5,traderNation,4,exporter,Convert(w,rate*exportValue,exporter,traderNation),
                null,traderNation,exporter,null);
            var n=w.State["nations"];
            D(w,n,"tariffWeek")[exporter]+=got;
            if(good.HasValue && n["dutyExp"] is JObject) D(w,n,"dutyExp")[exporter*Goods(w)+good.Value]+=got;
            return got;
        }

        public static void NoteTrade(NativeWorld w,int importer,int exporter,int g,double gold)
        {
            var st=w.State;
            if(!(st["trade"]?["book"] is JObject b) || !(gold>0) || importer<0 || exporter<0 || importer==exporter) return;
            var dims=st["dims"];
            w.TradeValues(b["month"])[(importer*Scalar.Integer(dims["nNations"])+exporter)*Scalar.Integer(dims["nGoods"])+g]+=gold;
        }
    }
}
```