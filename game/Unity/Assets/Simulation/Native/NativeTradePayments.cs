using System;
using System.Linq;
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
                    if(type==5 && s["trade"]?["moneyIn"] is JObject)
                        D(w,s["trade"],delta>0?"moneyIn":"moneyOut")[id]+=Math.Abs(delta);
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
            readonly NativeWorld world;
            internal readonly double[] Par;
            double[] owners,moneyIn,moneyOut,households,treasury,treasuryOut;
            double[] tariffWeek,dutyImp,dutyExp,tariffMonth,subsidyWeek;
            NativeWorld.TradeColumn month;
            JObject tradeBook;
            internal JObject TradeBook=>tradeBook??=world.State["trade"]?["book"] as JObject;
            int? goods;
            internal double[] Gold,Deposits,Cross;
            internal double[] Owners=>owners??=D(world,world.State["nations"],"ownersCash");
            internal double[] Households=>households??=D(world,world.State["households"],"cash");
            internal double[] Treasury=>treasury??=D(world,world.State["nations"],"treasury");
            internal double[] TreasuryOut=>treasuryOut??=(world.State["flows"]?["treasuryOut"] is JObject t?world.Column<double>(t):null);
            internal double[] TariffWeek=>tariffWeek??=D(world,world.State["nations"],"tariffWeek");
            internal double[] SubsidyWeek=>subsidyWeek??=D(world,world.State["nations"],"subsidyWeek");
            internal double[] DutyImp=>dutyImp??=(world.State["nations"]["dutyImp"] is JObject t?world.Column<double>(t):null);
            internal double[] DutyExp=>dutyExp??=(world.State["nations"]["dutyExp"] is JObject t?world.Column<double>(t):null);
            internal double[] TariffMonth=>tariffMonth??=(world.State["diplo"] is JObject d?D(world,d,"tariffMonth"):null);
            internal int Goods=>goods??=NativeTrade.Goods(world);
            internal NativeWorld.TradeColumn Month(JObject book)=>month??=world.TradeValues(book["month"]);
            internal readonly int Count;
            internal readonly bool Finance;
            internal NativeCurrency.ReserveColumns Reserves;
            internal MarketPayments(NativeWorld w)
            {
                world=w;
                var s=w.State;var nat=s["nations"];
                Finance=s["fin"] is JObject;
                Count=Scalar.Integer(s["dims"]["nNations"]);
                if(nat["par"] is JObject)Par=D(w,nat,"par");
            }
            // One foreign trader paying a local service building. Keep
            // PayAcross's individual debits, fee, conversions and bank entries
            // in order. Its first funded payment binds every finance column.
            internal void PayCarrier(NativeWorld w,JArray reasons,JObject scratch,
                int buyer,int nation,int building,double amount)
            {
                if(!(amount>0))return;
                if(Reserves==null || Par==null || buyer<0 || nation<0)
                {
                    PayAcross(w,reasons,scratch,5,buyer,1,building,amount,null,buyer,nation,this);
                    return;
                }
                double rate=Par[buyer]/Par[nation],fee=Tariffs.ExchangeFee*amount;
                double got=(1-Tariffs.ExchangeFee)*amount*rate;
                Trader(buyer,-amount);
                w.ClearingCash[building]+=got;
                Owners[buyer]+=fee;
                double value=(1-Tariffs.ExchangeFee)*amount*Par[buyer];
                Gold[buyer]-=value;
                Gold[nation]+=value;
                Deposits[buyer]-=amount-fee;
                Cross[Count+buyer]+=amount-fee;
                Deposits[nation]+=got;
                Cross[nation]+=got;
                if(!Reserves.TryShipFirst(buyer,nation,value))
                    NativeCurrency.ShipMetal(w,reasons,scratch,buyer,nation,value,-1,Reserves);
            }

            internal void Trader(int id,double delta)
            {
                Owners[id]+=delta;
                if(moneyIn==null && moneyOut==null && !(world.State["trade"]?["moneyIn"] is JObject))return;
                var column=delta>0 ? moneyIn??=D(world,world.State["trade"],"moneyIn") : moneyOut??=D(world,world.State["trade"],"moneyOut");
                column[id]+=Math.Abs(delta);
            }

            internal void Cash(NativeWorld w,int type,int id,double delta)
            {
                switch(type)
                {
                    case 1 when w.ClearingCash!=null:w.ClearingCash[id]+=delta;break;
                    case 2:Households[id]+=delta;break;
                    case 3:Owners[id]+=delta;break;
                    case 4:Treasury[id]+=delta;break;
                    case 5:Trader(id,delta);break;
                    default:NativeTrade.Cash(w,type,id,delta);break;
                }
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
            if(!(amountFrom>0)) return a==b?amountFrom:0;
            if(market==null)
            {
                if(fromType==4 && purpose!="redeem" && s["flows"]?["treasuryOut"] is JObject t)
                    w.Column<double>(t)[fromId]+=amountFrom;
            }
            else if(fromType==4 && purpose!="redeem" && market.TreasuryOut is double[] treasuryOut)
                treasuryOut[fromId]+=amountFrom;
            double rate=market==null?Convert(w,1,a,b):Tariffs.FxRate(market.Par,a,b),fee=Tariffs.ExchangeFee*amountFrom;
            double got=a==b?amountFrom:(1-Tariffs.ExchangeFee)*amountFrom*rate;
            if(market!=null)
            {
                market.Cash(w,fromType,fromId,-amountFrom);
                market.Cash(w,toType,toId,got);
            }
            else
            {
                Cash(w,fromType,fromId,-amountFrom);
                Cash(w,toType,toId,got);
            }
            if(a==b) return got;
            // The account columns and finance mode are fixed during clearing.
            // Resolve JSON markers only on first use, even for foreign freight.
            var owners=market?.Owners??D(w,s["nations"],"ownersCash");
            var gold=market==null?D(w,s["nations"],"goldNet"):market.Gold??=D(w,s["nations"],"goldNet");
            bool finance=market?.Finance??(s["fin"] is JObject);
            if(a<0)
            {
                owners[b]+=fee*rate;
                gold[b]+=amountFrom;
                if(finance)
                {
                    D(w,s["banks"],"deposits")[b]+=amountFrom*rate;
                    D(w,s["flows"],"bankCross")[b]+=amountFrom*rate;
                    NativeCurrency.ShipMetal(w,reasons,scratch,a,b,amountFrom,-1);
                }
            }
            else
            {
                owners[a]+=fee;
                double value=(1-Tariffs.ExchangeFee)*amountFrom*(market?.Par??D(w,s["nations"],"par"))[a];
                gold[a]-=value;
                if(b>=0) gold[b]+=value;
                if(finance)
                {
                    var deposits=market==null?D(w,s["banks"],"deposits"):market.Deposits??=D(w,s["banks"],"deposits");
                    var cross=market==null?D(w,s["flows"],"bankCross"):market.Cross??=D(w,s["flows"],"bankCross");
                    deposits[a]-=amountFrom-fee;
                    cross[(market?.Count??Scalar.Integer(s["dims"]["nNations"]))+a]+=amountFrom-fee;
                    if(b>=0) { deposits[b]+=got;cross[b]+=got; }
                    if(market!=null && b>=0 && value>0)market.Reserves??=new NativeCurrency.ReserveColumns(w);
                    NativeCurrency.ShipMetal(w,reasons,scratch,a,b,value,b<0?toId:-1,market?.Reserves);
                }
            }
            return got;
        }

        public static double ChargeTariff(NativeWorld w,JArray reasons,JObject scratch,int nation,double borderValue,double rate,int? good=null)
            =>ChargeTariff(w,reasons,scratch,nation,borderValue,rate,good,null);

        internal static double ChargeTariff(NativeWorld w,JArray reasons,JObject scratch,int nation,double borderValue,double rate,int? good,MarketPayments market)
        {
            if(!(rate>0 && borderValue>0)) return 0;
            double duty=rate*borderValue;
            if(market!=null)
            {
                PayAcross(w,reasons,scratch,5,nation,4,nation,duty,null,nation,nation,market);
                market.TariffWeek[nation]+=duty;
                if(good.HasValue && market.DutyImp is double[] imp)imp[nation*market.Goods+good.Value]+=duty;
                if(market.TariffMonth is double[] monthly)monthly[nation]+=duty;
                return duty;
            }
            PayAcross(w,reasons,scratch,5,nation,4,nation,duty);
            var n=w.State["nations"];
            D(w,n,"tariffWeek")[nation]+=duty;
            if(good.HasValue && n["dutyImp"] is JObject) D(w,n,"dutyImp")[nation*Goods(w)+good.Value]+=duty;
            if(w.State["diplo"] is JObject d) D(w,d,"tariffMonth")[nation]+=duty;
            return duty;
        }

        public static double PaySubsidy(NativeWorld w,JArray reasons,JObject scratch,int payer,int traderNation,
            double value,double rate,int? good=null,string dir="export")
            =>PaySubsidy(w,reasons,scratch,payer,traderNation,value,rate,good,dir,null);

        internal static double PaySubsidy(NativeWorld w,JArray reasons,JObject scratch,int payer,int traderNation,
            double value,double rate,int? good,string dir,MarketPayments market)
        {
            if(!(rate>0 && value>0)) return 0;
            double amount=rate*value;
            if(market==null)
            {
                PayAcross(w,reasons,scratch,4,payer,5,traderNation,amount);
                var n=w.State["nations"];
                D(w,n,"subsidyWeek")[payer]+=amount;
                string key=dir=="import"?"dutyImp":"dutyExp";
                if(good.HasValue && n[key] is JObject) D(w,n,key)[payer*Goods(w)+good.Value]-=amount;
            }
            else
            {
                PayAcross(w,reasons,scratch,4,payer,5,traderNation,amount,null,payer,traderNation,market);
                market.SubsidyWeek[payer]+=amount;
                if(good.HasValue && (dir=="import"?market.DutyImp:market.DutyExp) is double[] duty)
                    duty[payer*market.Goods+good.Value]-=amount;
            }
            if(w.State["fiscal"] is JObject fiscal)
            {
                int line=payer*18+12;
                D(w,w.State["flows"],"spendWeek")[line]+=amount;
                D(w,fiscal,"spendTotal")[line]+=amount;
                D(w,fiscal,"spendMonth")[payer]+=amount;
            }
            return amount;
        }

        public static double ChargeExportTariff(NativeWorld w,JArray reasons,JObject scratch,int exporter,
            int traderNation,double exportValue,double rate,int? good=null)
            =>ChargeExportTariff(w,reasons,scratch,exporter,traderNation,exportValue,rate,good,null);

        internal static double ChargeExportTariff(NativeWorld w,JArray reasons,JObject scratch,int exporter,
            int traderNation,double exportValue,double rate,int? good,MarketPayments market)
        {
            if(!(rate>0 && exportValue>0)) return 0;
            if(market!=null)
            {
                double amount=rate*exportValue*Tariffs.FxRate(market.Par,exporter,traderNation);
                double received=PayAcross(w,reasons,scratch,5,traderNation,4,exporter,amount,null,traderNation,exporter,market);
                market.TariffWeek[exporter]+=received;
                if(good.HasValue && market.DutyExp is double[] exp)exp[exporter*market.Goods+good.Value]+=received;
                return received;
            }
            double got=PayAcross(w,reasons,scratch,5,traderNation,4,exporter,Convert(w,rate*exportValue,exporter,traderNation));
            var n=w.State["nations"];
            D(w,n,"tariffWeek")[exporter]+=got;
            if(good.HasValue && n["dutyExp"] is JObject) D(w,n,"dutyExp")[exporter*Goods(w)+good.Value]+=got;
            return got;
        }

        public static void NoteTrade(NativeWorld w,int importer,int exporter,int g,double gold)
            =>NoteTrade(w,importer,exporter,g,gold,null);

        internal static void NoteTrade(NativeWorld w,int importer,int exporter,int g,double gold,MarketPayments market)
        {
            if(market!=null)
            {
                var book=market.TradeBook;
                if(book==null || !(gold>0) || importer<0 || exporter<0 || importer==exporter)return;
                market.Month(book)[(importer*market.Count+exporter)*market.Goods+g]+=gold;
                return;
            }
            if(!(w.State["trade"]?["book"] is JObject b) || !(gold>0) || importer<0 || exporter<0 || importer==exporter) return;
            w.TradeValues(b["month"])[(importer*Scalar.Integer(w.State["dims"]["nNations"])+exporter)*Goods(w)+g]+=gold;
        }
    }
}
