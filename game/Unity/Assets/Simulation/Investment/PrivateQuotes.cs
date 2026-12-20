using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class PrivateQuotes
    {
        public static JObject Run(JObject packet)
        {
            var results=new JArray();
            double k=(double)packet["k"], available=Math.Max(0,(double)packet["budget"])*k;
            var banks=(JArray)packet["banks"];
            JObject Lender(double loan)
            {
                if(loan<=1e-9) return null;
                JObject best=null;
                foreach(var bank in banks)
                {
                    double amt=loan*(double)bank["fx"];
                    if(!((double)bank["room"]>=amt)) continue;
                    if((bool)bank["foreign"])
                    {
                        double abroad=(double)bank["abroad"];
                        if(abroad+amt>(double)bank["limit"]*((double)bank["home"]+abroad+amt)) continue;
                    }
                    double rate=(double)bank["rate"];
                    if(best==null||rate<(double)best["rate"])
                        best=new JObject { ["bank"]=bank["id"],["rate"]=rate,["amt"]=amt };
                }
                return best;
            }
            foreach(var row in packet["rows"])
            {
                bool whole=(bool)row["whole"];
                double min=whole?1:.5, unit=(double)row["cost"], duration=(double)row["time"];
                double room=(double?)row["room"]??double.PositiveInfinity;
                double free=(double?)row["free"]??double.PositiveInfinity;
                double hurdle=0, ret=0, own=0;
                void Price(double rate)
                {
                    hurdle=rate;
                    double tied=unit*(1+rate*duration);
                    ret=(double)row["exp"]/tied;
                    own=(double)row["own"]/tied;
                }
                double Size()
                {
                    if(!(ret>hurdle)) return 0;
                    if(whole) return room>=1?1:0;
                    double levels=(double)row["scale"]*.02*Math.Min(5,(ret-hurdle)/.05);
                    return (double?)row["max"] is double max ? Math.Min(levels,max) : Math.Min(room,Math.Max(.5,levels));
                }
                string Hold()
                {
                    if(!(ret>hurdle))return "below_hurdle";
                    if(!(room>=min))return "limit";
                    if((bool)row["local"]&&!(own>=hurdle))return "state_return";
                    if((bool)row["moth"])return "mothballed";
                    if((double)row["employment"]<.8&&!(bool)row["hired"])return "low_employment";
                    return null;
                }
                Price(0);
                double planned=Math.Max(min,Math.Min(free,Size()));
                double size=planned,cost=size*unit,equity=Math.Min(cost,available),loan=cost-equity;
                var lender=Lender(loan);
                if(!whole&&loan>1e-9&&lender==null)
                {
                    double smaller=cost>0?size*available/cost:0;
                    if(smaller>=min) { size=smaller; cost=equity=available; loan=0; }
                }
                bool Fits(double amount)
                {
                    double bill=amount*unit,debt=Math.Max(0,bill-available);
                    var bank=Lender(debt);
                    if(debt>1e-9&&bank==null)return false;
                    Price(bank==null?0:(double)bank["rate"]*(debt/bill));
                    return Size()>=amount&&Hold()==null;
                }
                if(!whole&&lender!=null&&!Fits(size)&&Fits(min))
                {
                    double lo=min,hi=size;
                    for(int i=0;i<32;i++)
                    {
                        double mid=(lo+hi)/2;
                        if(Fits(mid))lo=mid; else hi=mid;
                    }
                    size=lo; cost=size*unit; equity=Math.Min(cost,available); loan=cost-equity;
                    lender=Lender(loan);
                }
                bool missing=loan>1e-9&&lender==null;
                Price(lender==null?0:(double)lender["rate"]*(loan/cost));
                var why=Hold()??(free<min?"no_staff":Size()<min?"minimum_size":missing?"owners_cash":null);
                results.Add(new JObject { ["why"]=why,["size"]=size,["planned"]=planned,["cost"]=cost,
                    ["equity"]=equity,["loan"]=loan,["lender"]=lender,["k"]=k,["available"]=available,
                    ["missing"]=missing,["ret"]=ret,["own"]=own,["hurdle"]=hurdle });
            }
            return new JObject { ["quotes"]=results };
        }
    }
}
