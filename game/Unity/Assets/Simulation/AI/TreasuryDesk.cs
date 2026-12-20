using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class TreasuryDesk
    {
        const int Freeze=-2, Short=-1, In=0, Over=1, Surplus=2;
        public static JObject Run(JObject p)
        {
            double revenue=(double)p["revenue"], cash=(double)p["cash"], factor=(double)p["factor"];
            double sum=0;
            foreach(double amount in p["ring"].Values<double>()) sum+=amount;
            int weeks=(int)p["weeks"];
            if(weeks>0 && weeks<13) sum*=13.0/weeks;
            double spend=(double?)p["override"]??Math.Max(sum/13,revenue/52*.5);
            double lo=13*spend*factor, hi=26*spend*factor;
            int band=cash>1.5*hi?Surplus:cash>hi?Over:cash<4*spend&&cash< -1e-9?Freeze:cash<lo?Short:In;
            var result=new JObject { ["S"]=spend, ["lo"]=lo, ["hi"]=hi, ["st"]=band, ["cash"]=cash };
            if((bool)p["preview"]) return result;
            int? phase=(int?)p["phase"];
            double? jobless=(double?)p["jobless"];
            bool enabled=(bool)p["enabled"], on=(bool)p["on"], forced=(bool)p["forced"];
            bool good=phase!=3&&phase!=4&&!enabled&&!on&&(!jobless.HasValue||jobless<.055);
            result["good"]=good;
            result["pace"]=good?(double)p["repay"]:0;
            result["keep"]=13*factor;
            result["surplus"]=band==Surplus?Math.Min(32000,(int)p["surplus"]+1):0;
            result["short"]=band==Short||band==Freeze?Math.Min(32000,(int)p["short"]+1):0;
            if(!(bool)p["works"]) return result;
            if((bool)p["isAI"])
            {
                result["stop"]=enabled&&!forced;
                return result;
            }
            if(!jobless.HasValue) return result;
            double service=(double)p["service"];
            double ratio=revenue>0?service/revenue:service>0?double.PositiveInfinity:0;
            bool frozen=band==Freeze, broke=frozen||ratio>=.3;
            bool hold=(bool)p["hold"]&&(band==Short||frozen);
            bool trigger=on?jobless<.055||broke:jobless>(double)p["threshold"]&&ratio<.2&&!frozen&&!hold;
            int count=trigger?Math.Min(32000,(int)p["duration"]+1):0;
            result["level"]=Math.Min(1+(double)p["k"],(double)p["cap"]);
            result["restart"]=on&&!broke&&!enabled&&!forced&&jobless>=.055;
            result["hold"]=hold;
            result["duration"]=count;
            result["change"]=(count>=(int)p["lag"]||on&&broke)&&(on||!forced);
            result["ratio"]=double.IsInfinity(ratio)?JValue.CreateNull():new JValue(ratio);
            return result;
        }
    }
}
