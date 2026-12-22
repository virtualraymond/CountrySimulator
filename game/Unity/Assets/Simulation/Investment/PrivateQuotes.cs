using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class PrivateQuotes
    {
        internal const double PoolHurdle=0;
        internal struct Project
        {
            public bool Whole, Local, Moth, Hired;
            public double Cost, Time, Exp, Own, Scale, Employment;
            public double? Room, Free, Max;
        }
        internal struct Quote
        {
            public string Why;
            public double Size, Planned, Cost, Equity, K, Available, Return, Own, Hurdle;
            public bool Missing;

            public JObject Report()
            {
                return new JObject { ["why"]=Why,["size"]=Size,["planned"]=Planned,["cost"]=Cost,
                    ["equity"]=Equity,["loan"]=0d,["lender"]=null,["k"]=K };
            }
        }

        internal static Quote Calculate(Project row,double budget,double k)
        {
            double available=Math.Max(0,budget)*k;
            bool whole=row.Whole;
            double min=whole?1:.5, unit=row.Cost;
            double room=row.Room??double.PositiveInfinity;
            double free=row.Free??double.PositiveInfinity;
            const double hurdle=PoolHurdle;
            double ret=row.Exp/unit,own=row.Own/unit;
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
            double target=Size(),planned=Math.Max(min,Math.Min(free,target));
            double size=planned,cost=size*unit;
            // Divisible projects can use the remaining pool down to half a unit.
            if(!whole && cost>available && available>=min*unit)
            {
                size=available/unit;
                cost=available;
            }
            bool missing=cost>available;
            var why=Hold()??(free<min?"no_staff":target<min?"minimum_size":missing?"owners_cash":null);
            return new Quote { Why=why,Size=size,Planned=planned,Cost=cost,Equity=Math.Min(cost,available),
                K=k,Available=available,Missing=missing,Return=ret,Own=own,Hurdle=hurdle };
        }

        public static JObject Run(JObject packet)
        {
            var results=new JArray();
            foreach(var r in packet["rows"])
            {
                var project=new Project { Whole=(bool)r["whole"],Cost=(double)r["cost"],Time=(double)r["time"],
                    Exp=(double)r["exp"],Own=(double)r["own"],Local=(bool)r["local"],Room=(double?)r["room"],
                    Scale=(double)r["scale"],Max=(double?)r["max"],Moth=(bool)r["moth"],
                    Employment=(double)r["employment"],Hired=(bool)r["hired"],Free=(double?)r["free"] };
                var q=Calculate(project,(double)packet["budget"],(double)packet["k"]);
                var result=q.Report();
                result["available"]=q.Available; result["missing"]=q.Missing;
                result["ret"]=q.Return; result["own"]=q.Own; result["hurdle"]=q.Hurdle;
                results.Add(result);
            }
            return new JObject { ["quotes"]=results };
        }
    }
}
