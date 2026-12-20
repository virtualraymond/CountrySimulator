using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class PrivateQuotes
    {
        internal struct Bank
        {
            public int Id;
            public bool Foreign;
            public double Fx, Room, Abroad, Limit, Home, Rate;
        }
        internal struct Project
        {
            public bool Whole, Local, Moth, Hired;
            public double Cost, Time, Exp, Own, Scale, Employment;
            public double? Room, Free, Max;
        }
        internal struct Loan
        {
            public int Bank;
            public double Rate, Amount;
        }
        internal struct Quote
        {
            public string Why;
            public double Size, Planned, Cost, Equity, Debt, K, Available, Return, Own, Hurdle;
            public bool Missing;
            public Loan? Lender;

            public JObject Report()
            {
                JObject lender=Lender is Loan l ? new JObject { ["bank"]=l.Bank,["rate"]=l.Rate,["amt"]=l.Amount } : null;
                return new JObject { ["why"]=Why,["size"]=Size,["planned"]=Planned,["cost"]=Cost,
                    ["equity"]=Equity,["loan"]=Debt,["lender"]=lender,["k"]=K };
            }
        }

        internal static Quote Calculate(Project row,Bank[] banks,double budget,double k)
        {
            double available=Math.Max(0,budget)*k;
            Bank[] ordered=null;
            Loan? Lender(double loan)
            {
                if(loan<=1e-9) return null;
                Loan? best=null;
                foreach(var bank in ordered??banks)
                {
                    double amt=loan*bank.Fx;
                    if(!(bank.Room>=amt)) continue;
                    if(bank.Foreign)
                    {
                        double abroad=bank.Abroad;
                        if(abroad+amt>bank.Limit*(bank.Home+abroad+amt)) continue;
                    }
                    double rate=bank.Rate;
                    if(best==null||rate<best.Value.Rate)
                        best=new Loan { Bank=bank.Id, Rate=rate, Amount=amt };
                    if(ordered!=null)break;
                }
                return best;
            }
            bool whole=row.Whole;
            double min=whole?1:.5, unit=row.Cost, duration=row.Time;
            double room=row.Room??double.PositiveInfinity;
            double free=row.Free??double.PositiveInfinity;
            double hurdle=0, ret=0, own=0;
            void Price(double rate)
            {
                hurdle=rate;
                double tied=unit*(1+rate*duration);
                ret=row.Exp/tied;
                own=row.Own/tied;
            }
            double Size()
            {
                if(!(ret>hurdle)) return 0;
                if(whole) return room>=1?1:0;
                double levels=row.Scale*.02*Math.Min(5,(ret-hurdle)/.05);
                return row.Max is double max ? Math.Min(levels,max) : Math.Min(room,Math.Max(.5,levels));
            }
            string Hold()
            {
                if(!(ret>hurdle))return "below_hurdle";
                if(!(room>=min))return "limit";
                if(row.Local&&!(own>=hurdle))return "state_return";
                if(row.Moth)return "mothballed";
                if(row.Employment<.8&&!row.Hired)return "low_employment";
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
                Price(bank==null?0:bank.Value.Rate*(debt/bill));
                return Size()>=amount&&Hold()==null;
            }
            if(!whole&&lender!=null&&!Fits(size)&&Fits(min))
            {
                // Only bisection amortizes sorting. Stable ties keep the
                // original lender order. Unordered rates keep the full scan.
                if(banks.Length>1 && !Array.Exists(banks,b=>double.IsNaN(b.Rate)))
                    ordered=System.Linq.Enumerable.ToArray(System.Linq.Enumerable.OrderBy(banks,b=>b.Rate));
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
            Price(lender==null?0:lender.Value.Rate*(loan/cost));
            var why=Hold()??(free<min?"no_staff":Size()<min?"minimum_size":missing?"owners_cash":null);
            return new Quote { Why=why,Size=size,Planned=planned,Cost=cost,Equity=equity,Debt=loan,
                Lender=lender,K=k,Available=available,Missing=missing,Return=ret,Own=own,Hurdle=hurdle };
        }

        public static JObject Run(JObject packet)
        {
            var results=new JArray();
            var source=(JArray)packet["banks"];
            var banks=new Bank[source.Count];
            for(int i=0;i<banks.Length;i++)
            {
                var b=source[i];
                banks[i]=new Bank { Id=(int)b["id"], Foreign=(bool)b["foreign"], Fx=(double)b["fx"],
                    Room=(double)b["room"],Abroad=(double?)b["abroad"]??0,Home=(double?)b["home"]??0,
                    Limit=(double?)b["limit"]??0,Rate=(double)b["rate"] };
            }
            foreach(var r in packet["rows"])
            {
                var project=new Project { Whole=(bool)r["whole"],Cost=(double)r["cost"],Time=(double)r["time"],
                    Exp=(double)r["exp"],Own=(double)r["own"],Local=(bool)r["local"],Room=(double?)r["room"],
                    Scale=(double)r["scale"],Max=(double?)r["max"],Moth=(bool)r["moth"],
                    Employment=(double)r["employment"],Hired=(bool)r["hired"],Free=(double?)r["free"] };
                var q=Calculate(project,banks,(double)packet["budget"],(double)packet["k"]);
                var result=q.Report();
                result["available"]=q.Available; result["missing"]=q.Missing;
                result["ret"]=q.Return; result["own"]=q.Own; result["hurdle"]=q.Hurdle;
                results.Add(result);
            }
            return new JObject { ["quotes"]=results };
        }
    }
}
