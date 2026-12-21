#if !UNITY_5_3_OR_NEWER
using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        static bool StaffArable(string type) => type is "farm" or "opiump" or "orchard" or "cottonp" or "sugarp"
            or "tobaccop" or "teap" or "coffeep" or "silkp" or "vineyard" or "stock";

        JObject StaffPlots(string key,string id)
        {
            var h=w["households"] as JObject;
            var l=w["labour"] as JObject;
            int state=StaffTables["states"].IndexOf(key);
            int nation=state<0 ? StaffTables["nations"].IndexOf(key) : -1;
            if(state<0 && nation<0) state=Idx("states",key);
            if(!(h?["onPlot"] is JObject))
                return StaffEntry(id,"In Subsistence Farming","plot","qty",0,new JArray(),new JArray(),
                    "Subsistence farming for unemployed workers is not in this game.");
            var parts=new JArray();var extra=new JArray();
            var lp=NativeLabour.Parameters(world);
            double total=0;
            if(state>=0)
            {
                int np=(int)lp["nP"];
                for(int p=0;p<np;p++)
                {
                    double v=Get(h,"onPlot",state*np+p);
                    if(!(v>0)) continue;
                    parts.Add(Line("p_"+((string)lp["ids"]?[p]??p.ToString()),StaffProf(p),"worker",v));
                    total+=v;
                }
                total=Get(h,"onPlotS",state,total);
                bool rural=Get(h,"rural",state)!=0;
                double land=rural?Get(l,"plotP0",state):0;
                if(rural && StaffYes(lp["test"]) && (int)lp["co"]>=0)
                    land=Math.Max(land,NativeLabour.Workers(world,state,(int)lp["co"]));
                extra.Add(Info("rural",rural?"Rural state: the unemployed may take up subsistence farming":"Not rural: no subsistence farming for the unemployed","state",null,StaffWord()));
                if((Row("states",state)["slots"] as JObject)?["arable"] is JValue arable && arable.Type is JTokenType.Float or JTokenType.Integer)
                {
                    double used=0;
                    foreach(var b in w["buildings"]) if((int)b["state"]==state && !StaffYes(b["plot"]) && !StaffYes(b["closed"]) &&
                        (double)b["capacity"]>0 && StaffArable((string)b["type"])) used+=(double)b["capacity"];
                    foreach(var site in w["sites"]) if((int)site["state"]==state && !StaffYes(site["done"]) && !StaffYes(site["abandoned"]) &&
                        !(site["retool"] is JObject) && StaffArable((string)site["type"])) used+=(double)site["size"];
                    extra.Add(StaffFact("arable","Arable land (levels)","plot",arable,"qty"));
                    extra.Add(StaffFact("farmed","Held by farms, plantations and livestock, sites included (levels)","lock",used,"qty"));
                }
                extra.Add(StaffFact("land","Plot jobs: free arable land × half a farm level's staff","plot",land,"qty"));
                extra.Add(StaffFact("income","Food a plot worker eats a week (valued at the staple price)","grain",At(l?["plotWage"],state),"money"));
                extra.Add(Info("rule","They take a wage job paying 10% more than the plot","hire",null,StaffWord()));
            }
            else
            {
                double workers=0;
                for(int s=0;s<(int)w["dims"]["nStates"];s++)
                {
                    if((int)Get(w["states"],"nation",s)!=nation) continue;
                    workers+=Get(h,"labour",s);
                    double v=Get(h,"onPlotS",s);
                    if(!(v>0)) continue;
                    string sid=(string)Row("states",s)["id"];
                    parts.Add(Line("s_"+sid,(string)Row("states",s)["name"]??sid,"state",v,StaffLink("plots:"+sid)));
                    total+=v;
                }
                extra.Add(StaffFact("share","Share of workers","worker",workers>0?total/workers:0,"pct"));
            }
            var row=state>=0?Row("states",state):Row("nations",nation);
            var lines=Ledger(total,parts,new JObject {["key"]="other",["label"]="Other",["icon"]="info"});
            StaffAppend(lines,extra);
            var entry=StaffEntry(id,"In Subsistence Farming in "+((string)row["name"]??(string)row["id"]),"plot","qty",total,lines,
                new JArray("jobless:"+row["id"]),"At work on the family land, not counted as unemployed."+(state>=0?" They eat what they grow; nothing is sold.":""),true);
            entry["extraInfo"]=extra.Count;
            return entry;
        }

        static string StaffHold(string code) => code switch {
            "owners_cash"=>"insufficient pool cash and bank credit", "minimum_size"=>"below the minimum project size",
            "below_hurdle"=>"return not above the hurdle","no_imports"=>"new line: buyers here order no more than the state already makes",
            "state_return"=>"it does not pay in this state","mothballed"=>"idle levels reopen first",
            "limit"=>"no room left (land, deposits or harbour)","no_staff"=>"too few local workers for a new level",
            "low_employment"=>"its levels here are under 80% employed and stopped hiring", _=>code
        };

        JObject StaffReturn(string[] args,string id)
        {
            int n=Idx("nations",args[0]);string type=args[1];
            if(StaffTables.Find("buildings",type)==null) throw new ArgumentException($"explain: unknown building type \"{type}\"");
            bool active=(w["invest"] as JObject)?["profitRing"] is JObject;
            var lines=new JArray();
            var entry=StaffEntry(id,"Return: "+StaffType(type),"trend","pct",null,lines,new JArray(),
                active?"Investors of this nation cannot build this type now (law, technology or resource).":"Investment is not in this game.");
            if(!active) return entry;
            int s=args.Length>2 && args[2]!="" ? Idx("states",args[2]) : -1;
            var candidates=NativeInvestment.Candidates(world,new JArray(),new JObject(),n,n,reportType:type).OfType<JObject>()
                .Where(x=>(string)x["type"]==type).ToArray();
            foreach(var x in candidates) NativeInvestment.PrivateQuote(world,n,x);
            var c=s>=0 ? candidates.FirstOrDefault(x=>(int)x["state"]==s) :
                candidates.OrderByDescending(x=>(double)x["perUnit"]["ret"]-(double)x["perUnit"]["hurdle"]).FirstOrDefault();
            if(c==null) return entry;
            string hold=(string)NativeInvestment.PrivateQuote(world,n,c)["why"];
            var u=c["perUnit"];
            lines.Add(StaffFact("exp","Expected annual profit per unit","coin",u["exp"],"money"));
            lines.Add(StaffFact("cost","Cost to build a unit (construction and materials, + 10%)","crane",u["cost"],"money"));
            lines.Add(StaffFact("raw","Return = profit ÷ cost","trend",u["raw"],"pct"));
            lines.Add(StaffFact("short","Construction time adjustment","warning",(double)u["ret"]-(double)u["raw"],"pct"));
            lines.Add(StaffFact("ret","Return","trend",u["ret"],"pct"));
            lines.Add(StaffFact("hurdle","Required return from borrowing share × loan rate","hurdle",u["hurdle"],"pct"));
            lines.Add(StaffFact("coming","Share of supply already being built (taken off the profit)","crane",u["coming"],"pct"));
            lines.Add(Info("place","Best place: "+Row("states",(int)c["state"])["id"]+(StaffYes(c["place"]?["newLine"])?" (a new line there)":""),"state",null,StaffWord()));
            lines.Add(Info("verdict",hold!=null?"Held: "+StaffHold(hold):"Investors would build it",hold!=null?"warning":"check",null,StaffWord()));
            entry["value"]=u["ret"];
            entry["hint"]="A type is judged by its return across the nation; it grows only where it pays in the state itself and workers are free.";
            return entry;
        }
    }
}
#endif
