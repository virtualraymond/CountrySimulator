#if !UNITY_5_3_OR_NEWER
using System;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        JObject PolCampaign(string id,string kind,int n)
        {
            string nation=PolNation(n);
            bool overview=kind=="campaign",success=kind=="enactsuccess";
            var c=Pol["campaign"][n] as JObject;var lines=new JArray();
            string title=overview?"Enactment: "+PolName("nations",n):success?"Success chance":"Stall chance";
            string icon=overview?"scales":success?"check":"warning";
            if(c==null)return PolEntry(id,title,icon,"pct",null,false,lines,"No enactment is running.");
            var lg=c["lg"];int step=(int)c["target"];
            var o=NativePolitics.Odds(world,n,lg,step,c);
            double pass=(double)o["pass"],adv=(double)o["adv"],stall=(double)o["stall"];
            var settings=PolC["CAMPAIGN"];
            int failures=(int)settings["SETBACKS"];
            if(overview)
            {
                bool tax=lg.Type==JTokenType.String;
                string what=tax?"Budget act: "+((string)lg).Substring(4)+" tax":PolLaw(NativePolitics.LawRow(world,(int)lg,step));
                void Add(string key,string text,string symbol,JToken value,string unit="pct")=>lines.Add(PolInfo(key,text,symbol,value,unit));
                Add("support","Support −1..+1 (clout × stance change of each group)","ig",o["S"],"ratio");
                Add("phase","Phase reached (of "+settings["PHASES"]+"; the last one passes the law)","up",(int?)c["phase"]??0,"qty");
                Add("setbacks","Setbacks ("+failures+" fail the enactment)","down",(int?)c["setbacks"]??0,"qty");
                Add("next","Paid weeks to the next checkpoint","timer",(int?)c["next"]??(int)o["interval"],"weeks");
                double speed=(double)o["mSpeed"];
                if(speed!=0)
                {
                    var mods=string.Join(", ",o["mods"].Where(m=>((double?)m["speed"]??0)!=0).Select(m=>(string)m["name"]));
                    Add("speed","Checkpoints "+PolPct(Math.Abs(speed))+(speed>0?" faster":" slower")+" ("+mods+")","timer",o["interval"],"weeks");
                }
                Add("pass","At a checkpoint: chance the law passes","check",pass);
                Add("adv","At a checkpoint: chance it advances a phase","up",adv);
                Add("stall","At a checkpoint: chance of a setback (opposing clout by mood)","down",stall);
                Add("debate","At a checkpoint: chance nothing changes","scales",o["debate"]);
                Add("win","Chance the law passes in the end","check",o["win"]);
                Add("W","Expected weeks left","timer",o["W"],"weeks");
                Add("cost","Cost a week (0.6% of weekly output)","coin",(double)settings["COST"]*(double)NativePolitics.Gather(world)["weekOutput"][n]*PolGet("campaignCostMult",n),"money");
                Add("unpaid","Weeks the treasury could not pay","warning",(int?)c["unpaid"]??0,"weeks");
                return PolEntry(id,"Enactment: "+what,icon,"pct",c["progress"],false,lines,
                    "Odds are recomputed every week from clout and moods; a concession halves one opponent's setback weight, patronage removes it.",
                    tax?Array.Empty<string>():new[]{"lawstep:"+nation+":"+PolC["LG_IDS"][(int)lg]});
            }
            double k=1+(double)settings["ADVANCE"],sup=(double)o["sup"],scale=sup>1?1/sup:1;
            if(success)lines.Add(Line("base","Base chance","scales",k*(double)settings["PASS0"]));
            for(int g=0;g<8;g++)
            {
                if(!success&&(int)o["pat"][g]!=0){lines.Add(Line("p_"+PolG(g),PolGroup(g)+": silenced by patronage","coin",0));continue;}
                double weight=(double)o[success?"supG":"stallG"][g];
                if(!(weight>0))continue;
                int i=n*8+g;
                string label=PolGroup(g)+": clout "+PolPct(PolGet("clout",i));
                if(success)label+=" × stance"+(PolGet("mood",i)==1?" (×1.25 from Happy)":"");
                else label+=" (×"+PolNum((double)o["stallM"][g])+" from "+PolMood(i)+((int)o["conc"][g]!=0?", ×0.5 conceded":"")+")";
                lines.Add(Line("g_"+PolG(g),label,"ig",success?k*(double)settings["PASS_S"]*weight*scale:weight,
                    new JObject{["link"]="mood:"+nation+":"+PolG(g)}));
            }
            foreach(var m in o[success?"movP":"movS"])
            {
                double v=(double)m["value"];
                lines.Add(Line("mv_"+m["id"],m["name"]+": support "+PolPct(v)+" (it "+(success?"backs":"opposes")+" this law, Activism over 25%)",
                    "people",success?k*(double)settings["PASS_S"]*v*scale:v));
            }
            if(success)
            {
                int i=0;
                foreach(var mod in c["mods"] as JArray??new JArray())
                {
                    if(((double?)mod["success"]??0)!=0)lines.Add(Line("m_"+i,"From past checkpoints: "+mod["name"],"scroll",(double)mod["success"]));
                    i++;
                }
            }
            double value=success?pass+adv:stall;
            lines=Ledger(value,lines,PolResidual("rounding","Rounding",success?"down":"lock",success?"Scaled down to leave room for the stall chance":
                "Capped at "+PolPct((double)settings["STALL_MAX"])));
            return PolEntry(id,title,icon,"pct",value,true,lines,success?
                "From supporting Interest Groups. Of this, "+PolPct(pass)+" passes the law at once and "+PolPct(adv)+" advances it a phase.":
                "From opposing Interest Groups by approval; marginalized groups do not count. "+failures+" setbacks fail the enactment; a concession halves one group, patronage silences one.",
                (success?"enactstall:":"enactsuccess:")+nation,"campaign:"+nation);
        }
    }
}
#endif
