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

        // The fee stays with the converting country's owners. Only net gold
        // crosses the border unless the payer is an overseas region.
        public static double PayAcross(NativeWorld w,JArray reasons,JObject scratch,int fromType,int fromId,
            int toType,int toId,double amountFrom,string purpose=null)
        {
            int a=HolderNation(w,fromType,fromId),b=HolderNation(w,toType,toId);
            var s=w.State;
            var flows=s["flows"];
            if(!(amountFrom>0)) return a==b?amountFrom:0;
            if(fromType==4 && purpose!="redeem" && flows?["treasuryOut"] is JObject t)
                w.Column<double>(t)[fromId]+=amountFrom;
            double rate=Convert(w,1,a,b),fee=Tariffs.ExchangeFee*amountFrom;
            double got=a==b?amountFrom:(1-Tariffs.ExchangeFee)*amountFrom*rate;
            Cash(w,fromType,fromId,-amountFrom);
            Cash(w,toType,toId,got);
            if(a==b) return got;
            var nat=s["nations"];
            var owners=D(w,nat,"ownersCash");
            var gold=D(w,nat,"goldNet");
            bool finance=s["fin"] is JObject;
            if(a<0)
            {
                owners[b]+=fee*rate;
                gold[b]+=amountFrom;
                if(finance)
                {
                    D(w,s["banks"],"deposits")[b]+=amountFrom*rate;
                    D(w,flows,"bankCross")[b]+=amountFrom*rate;
                    NativeCurrency.ShipMetal(w,reasons,scratch,a,b,amountFrom,-1);
                }
            }
            else
            {
                owners[a]+=fee;
                double value=(1-Tariffs.ExchangeFee)*amountFrom*D(w,nat,"par")[a];
                gold[a]-=value;
                if(b>=0) gold[b]+=value;
                if(finance)
                {
                    var deposits=D(w,s["banks"],"deposits");
                    var cross=D(w,flows,"bankCross");
                    deposits[a]-=amountFrom-fee;
                    cross[Scalar.Integer(s["dims"]["nNations"])+a]+=amountFrom-fee;
                    if(b>=0) { deposits[b]+=got;cross[b]+=got; }
                    NativeCurrency.ShipMetal(w,reasons,scratch,a,b,value,b<0?toId:-1);
                }
            }
            return got;
        }

        public static double ChargeTariff(NativeWorld w,JArray reasons,JObject scratch,int nation,double borderValue,double rate,int? good=null)
        {
            if(!(rate>0 && borderValue>0)) return 0;
            double duty=rate*borderValue;
            PayAcross(w,reasons,scratch,5,nation,4,nation,duty);
            var n=w.State["nations"];
            D(w,n,"tariffWeek")[nation]+=duty;
            if(good.HasValue && n["dutyImp"] is JObject) D(w,n,"dutyImp")[nation*Goods(w)+good.Value]+=duty;
            if(w.State["diplo"] is JObject d) D(w,d,"tariffMonth")[nation]+=duty;
            return duty;
        }

        public static double PaySubsidy(NativeWorld w,JArray reasons,JObject scratch,int payer,int traderNation,
            double value,double rate,int? good=null,string dir="export")
        {
            if(!(rate>0 && value>0)) return 0;
            double amount=rate*value;
            PayAcross(w,reasons,scratch,4,payer,5,traderNation,amount);
            var n=w.State["nations"];
            D(w,n,"subsidyWeek")[payer]+=amount;
            string key=dir=="import"?"dutyImp":"dutyExp";
            if(good.HasValue && n[key] is JObject) D(w,n,key)[payer*Goods(w)+good.Value]-=amount;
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
        {
            if(!(rate>0 && exportValue>0)) return 0;
            double got=PayAcross(w,reasons,scratch,5,traderNation,4,exporter,Convert(w,rate*exportValue,exporter,traderNation));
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
