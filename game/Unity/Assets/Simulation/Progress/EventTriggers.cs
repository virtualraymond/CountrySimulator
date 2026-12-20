using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class EventTriggers
    {
        internal static bool Advance(string id, bool closing, bool finance, int threshold, int week, int cooldown,
            ref int count, bool active, int last, int phase, int panic, double confidence,
            double unemployment, double loss, double capital, int card, int standard, int drain)
        {
            bool held;
            if(closing)
            {
                if(!active)return false;
                held=id switch {
                    "M04" => finance&&panic==0&&confidence>20,
                    "M06" => !(finance&&phase==4)&&unemployment<.055,
                    _ => throw new ArgumentException(id)
                };
            }
            else held=id switch {
                "M01" => finance&&phase==2,
                "M03" => finance&&panic==1&&loss>.5*capital&&confidence<40&&card==0,
                "M04" => finance&&panic==1,
                "M06" => finance&&phase==4||unemployment>.07,
                "M07" => finance&&standard==2&&drain==1,
                _ => throw new ArgumentException(id)
            };
            count=held?Math.Min(32767,count+1):0;
            if(closing?count>=threshold:count==threshold&&!active&&week-last>=cooldown)
            {
                if(closing)count=0;
                return true;
            }
            return false;
        }

        public static JObject Run(JObject p)
        {
            string id=(string)p["id"];
            if(id=="calendar")
            {
                var due=new JArray();
                var pending=new JArray();
                int index=0;
                foreach(var week in p["timers"])
                {
                    var list=(int)p["week"]>=(int)week?due:pending;
                    list.Add(index++);
                }
                return new JObject { ["due"]=due,["pending"]=pending,["reset"]=(int?)p["capYear"]!=(int)p["year"] };
            }
            if(id=="answer")
            {
                string action=(bool)p["stale"]?"drop":(bool)p["valid"]?"choose":
                    (int)p["week"]>=(int)p["due"]?"default":"keep";
                return new JObject { ["action"]=action };
            }
            if(id=="gold")
            {
                var drain=new JArray();
                foreach(var pair in p["values"])
                {
                    double before=(double)pair[0],now=(double)pair[1];
                    drain.Add(before>0&&(before-now)/before>.1?1:0);
                }
                return new JObject { ["drain"]=drain };
            }
            var counts=new JArray();
            var actions=new JArray();
            int n=0,threshold=(int)p["threshold"];
            bool closing=(bool)p["closing"], finance=(bool)p["finance"];
            foreach(var row in p["rows"])
            {
                int count=(int)row[0];
                if (Advance(id, closing, finance, threshold, (int)p["week"], (int)p["cooldown"],
                    ref count, (int)row[1]!=0, (int)row[2], (int)row[3], (int)row[4],
                    (double)row[5], (double)row[6], (double)row[7], (double)row[8],
                    (int)row[9], (int)row[10], (int)row[11])) actions.Add(n);
                counts.Add(count);
                n++;
            }
            return new JObject { ["counts"]=counts,["actions"]=actions };
        }
    }
}
