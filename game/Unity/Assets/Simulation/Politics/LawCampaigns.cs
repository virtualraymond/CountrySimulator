using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class LawCampaigns
    {
        // Transfer only the live votes and modifiers. The enacted law and
        // checkpoint journal use this same support calculation.
        static JObject Odds(JObject p)
        {
            var rules=p["rules"];
            double support=0,positive=0,stall=0,success=0,speed=(double)p["speed"];
            foreach(var row in p["groups"])
            {
                double vote=(double)row[0],clout=(double)row[1];
                int mood=(int)row[2];
                double weight=Math.Max(-1,Math.Min(1,vote/2));
                double effect=(vote>0&&mood==1)||(vote<0&&mood<0)?(double)rules["PLEASED_M"]:1;
                support+=clout*weight*effect;
                if(vote>0)positive+=clout*weight*effect;
                else if(vote<0&&!(bool)row[3])
                {
                    double multiplier=(double?)rules["STALL_MOOD"][mood.ToString()]??.5;
                    stall+=clout*multiplier*((bool)row[4]?(double)rules["CONCEDE"]:1);
                }
            }
            foreach(double value in p["movementPass"].Values<double>())positive+=value;
            foreach(double value in p["movementStall"].Values<double>())stall+=value;
            foreach(var mod in p["mods"])
            {
                success+=(double?)mod["success"]??0;
                speed+=(double?)mod["speed"]??0;
            }
            double duration=(double)rules["CHECK_WEEKS"]*((bool)p["half"]?(double)rules["HALF"]:1)
                *((bool)p["boost"]?(double)rules["LEAD_PLEASED_W"]:1)/Math.Max(.1,1+speed);
            int interval=Math.Max(1,(int)Math.Floor(duration)+(duration-Math.Floor(duration)>=.5?1:0));
            stall=Math.Max(0,Math.Min((double)rules["STALL_MAX"],stall));
            double pass=(double)rules["PASS0"]+(double)rules["PASS_S"]*Math.Max(0,Math.Min(1,positive));
            double adv=(double)rules["ADVANCE"]*pass;
            if(success!=0)
            {
                pass=Math.Max(0,pass+success/3);
                adv=Math.Max(0,adv+2*success/3);
            }
            if(pass+adv>1-stall)
            {
                double scale=(1-stall)/(pass+adv);
                pass*=scale;
                adv*=scale;
            }
            return new JObject { ["S"]=Math.Max(-1,Math.Min(1,support)),["interval"]=interval,
                ["pass"]=pass,["adv"]=adv,["stall"]=stall };
        }

        public static JObject Run(JObject p)
        {
            if(p["promises"] is JArray promises)
            {
                var keep=new JArray();
                var broken=new JArray();
                int i=0;
                foreach(var row in promises)
                {
                    if((int)row[0]!=(int)row[1])
                    {
                        if((int)p["week"]>(int)row[2])broken.Add(i);
                        else keep.Add(i);
                    }
                    i++;
                }
                return new JObject { ["keep"]=keep,["broken"]=broken };
            }
            if(p["queue"] is JArray queue)
            {
                var payments=new JArray();
                for(int week=0;week<(int)p["weeks"];week++)
                {
                    int n=0;
                    foreach(var row in p["press"])
                    {
                        double cost=(double)p["upkeep"]*(double)row[2];
                        if((int)row[0]<=1&&(int)row[1]>=0&&cost>0)
                            payments.Add(new JArray("press",n,(int)row[1],cost));
                        n++;
                    }
                    foreach(var q in queue)
                    {
                        if(!((int?)q["weeks"]>0))continue;
                        string kind=(string)q["kind"];
                        if(kind=="mediate"||kind=="seedRepay")
                            payments.Add(new JArray(kind,q["nation"],q["state"],q["perWeek"]));
                        q["weeks"]=(int)q["weeks"]-1;
                    }
                }
                foreach(var q in queue)if((string)q["kind"]=="patron")
                {
                    payments.Add(new JArray("patron",q["nation"],-1,q["amount"]));
                    q["weeks"]=0;
                }
                return new JObject { ["payments"]=payments,["left"]=new JArray(queue.Select(q=>q["weeks"])) };
            }
            var state=(JObject)p["state"];
            var odds=Odds(p);
            var result=new JObject { ["odds"]=odds };
            int next=(int?)state["next"]??0;
            if(next<=0)next=(int)odds["interval"];
            var hist=(string)state["hist"];
            if((double)p["cash"]>=(double)p["cost"])
            {
                result["paid"]=true;
                state["paidWeeks"]=(int)state["paidWeeks"]+1;
                state["spent"]=(double)state["spent"]+(double)p["cost"];
                result["resume"]=(int)state["stalled"]!=0;
                state["stalled"]=0;
                if((double)state["progress"]<1&&--next<=0)
                {
                    var stream=new RandomStreams.Stream(p["rng"].Values<uint>().ToArray());
                    double draw=stream.Next(), pass=(double)odds["pass"],advance=pass+(double)odds["adv"];
                    result["rng"]=new JArray(stream.Capture());
                    state["checks"]=(int)state["checks"]+1;
                    next=(int)odds["interval"];
                    if(draw<pass){state["progress"]=1;state["last"]="pass";hist+="P";}
                    else if(draw<advance)
                    {
                        int phase=(int)state["phase"]+1;
                        state["phase"]=phase;state["last"]="advance";hist+="A";
                        state["progress"]=Math.Min(1,phase/(double)p["phases"]);
                    }
                    else if(draw<advance+(double)odds["stall"])
                    {
                        state["setbacks"]=(int)state["setbacks"]+1;state["last"]="stall";hist+="S";
                    }
                    else{state["last"]="debate";hist+="D";}
                    result["failed"]=(int)state["setbacks"]>=(int)p["max"];
                    result["event"]=(double)state["progress"]<1&&(string)state["last"]!="pass";
                }
                else if((double)state["progress"]>=1)hist+="h";
            }
            else
            {
                state["unpaid"]=(int)state["unpaid"]+1;
                hist+="u";
                result["stall"]=(int)state["stalled"]==0;
                state["stalled"]=1;
            }
            state["hist"]=hist;
            state["next"]=next;
            result["state"]=state;
            return result;
        }
    }
}
