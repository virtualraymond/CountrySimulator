using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class EventTriggers
    {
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
                bool active=(int)row[1]!=0;
                bool held;
                if(closing)
                {
                    if(!active){counts.Add(row[0]); n++; continue;}
                    held=id switch {
                        "M04" => finance&&(int)row[4]==0&&(double)row[5]>20,
                        "M06" => !(finance&&(int)row[3]==4)&&(double)row[6]<.055,
                        _ => throw new ArgumentException(id)
                    };
                }
                else held=id switch {
                    "M01" => finance&&(int)row[3]==2,
                    "M03" => finance&&(int)row[4]==1&&(double)row[7]>.5*(double)row[8]&&(double)row[5]<40&&(int)row[9]==0,
                    "M04" => finance&&(int)row[4]==1,
                    "M06" => finance&&(int)row[3]==4||(double)row[6]>.07,
                    "M07" => finance&&(int)row[10]==2&&(int)row[11]==1,
                    _ => throw new ArgumentException(id)
                };
                int count=held?Math.Min(32767,(int)row[0]+1):0;
                if(closing?count>=threshold:count==threshold&&!active&&(int)p["week"]-(int)row[2]>=(int)p["cooldown"])
                {
                    actions.Add(n);
                    if(closing)count=0;
                }
                counts.Add(count);
                n++;
            }
            return new JObject { ["counts"]=counts,["actions"]=actions };
        }
    }
}
