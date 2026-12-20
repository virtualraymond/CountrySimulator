# ExplanationViewsPoliticsCampaign.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsPoliticsCampaign.cs`
- JavaScript reference: `worker/explain/politics.js`
- Model: claude-opus-5-5 (high effort); 15350 tokens in, 7387 out, about $0.21
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

This is a one-shot explanation view, not a simulation loop. Its cost is dominated by `NativePolitics.Odds` (called once) and `NativePolitics.Gather` (called once, only for the cost line). Both are required for the output and live in other files. No safe order-of-magnitude change exists inside this file. The gains below are constant-factor trims of the JToken work around those two calls. All estimates are unmeasured.

1. **Hot-path restructuring: hoist invariant JToken lookups out of the 8-group loop.** `o["supG"]`/`o["stallG"]`, `o["pat"]`, `o["stallM"]` and `o["conc"]` are now looked up once instead of once per group. That removes about 30 dictionary lookups and string hashes per call. Estimated ~1.2–1.5× for the loop body, unmeasured.
2. **Hot-path restructuring: compute `k × PASS_S` lazily, once.** `settings["PASS_S"]` was looked up and converted for every supporting group and every movement. It is now evaluated on first use only, so a missing `PASS_S` still throws at exactly the same point. `(k*p)*w*s` is the same left-associative product, so results are bit-identical. Estimated ~1.1×, unmeasured.
3. **Allocations: replace LINQ in the speed-mods text with a plain loop.** The `Where`/`Select`/`string.Join` chain and its iterator objects become one `foreach` plus a `StringBuilder`. A null `o["mods"]` still throws `ArgumentNullException("source")`, as LINQ did, and null names still become empty strings. Estimated ~2–3× for that line, unmeasured.
4. **Allocations: skip the throwaway `new JArray()` and the double `mod["success"]` lookup.** When `c["mods"]` is missing, the code now skips the loop instead of allocating an empty `JArray`. Each mod's `success` token is read once instead of twice, and the value is the same. Estimated small (<1.1× overall), unmeasured.
5. **Allocations: cache per-group strings.** `PolG(g)` was called twice per group and is now called once. The label is built in a single `string.Concat` instead of chained `+=` temporaries. Estimated small (<1.1×), unmeasured.

**Left out:**
- Caching or avoiding `Gather(world)`. This would need knowledge of its side effects and invalidation in other files.
- Deferring the early `PolName`/`PolNation` calls. They can throw, and the original evaluates them first.

## Risks

- Change 5 assumes `PolG(g)` is a pure lookup with no side effects, which matches its role as `G[g]`. If it had side effects, calling it once instead of twice would differ.
- All other changes keep the same values, evaluation order and exception points: none.

```csharp
using System;
using System.Globalization;
using System.Linq;
using System.Text;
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
                    var modsTok=o["mods"];
                    if(modsTok==null)throw new ArgumentNullException("source");
                    var sb=new StringBuilder();
                    bool first=true;
                    foreach(var m in modsTok)
                    {
                        if(((double?)m["speed"]??0)==0)continue;
                        if(!first)sb.Append(", ");
                        sb.Append((string)m["name"]);
                        first=false;
                    }
                    Add("speed","Checkpoints "+PolPct(Math.Abs(speed))+(speed>0?" faster":" slower")+" ("+sb.ToString()+")","timer",o["interval"],"weeks");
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
            // Invariant lookups hoisted out of the group loop (lookups have no side effects; indexing still fails at the same point).
            JToken weights=o[success?"supG":"stallG"];
            JToken pat=success?null:o["pat"];
            JToken stallM=success?null:o["stallM"];
            JToken conc=success?null:o["conc"];
            // k × PASS_S, evaluated lazily on first use (same point of failure as before; (k*p)*w*s is identical).
            double kp=0;bool haveKp=false;
            for(int g=0;g<8;g++)
            {
                if(!success&&(int)pat[g]!=0){lines.Add(Line("p_"+PolG(g),PolGroup(g)+": silenced by patronage","coin",0));continue;}
                double weight=(double)weights[g];
                if(!(weight>0))continue;
                int i=n*8+g;
                string gid=PolG(g);
                string key="g_"+gid;
                string label;
                if(success)
                    label=string.Concat(PolGroup(g),": clout ",PolPct(PolGet("clout",i))," × stance",PolGet("mood",i)==1?" (×1.25 from Happy)":"");
                else
                {
                    string head=PolGroup(g)+": clout "+PolPct(PolGet("clout",i));
                    label=string.Concat(head," (×",PolNum((double)stallM[g])," from ",PolMood(i),(int)conc[g]!=0?", ×0.5 conceded":"",")");
                }
                double val;
                if(success)
                {
                    if(!haveKp){kp=k*(double)settings["PASS_S"];haveKp=true;}
                    val=kp*weight*scale;
                }
                else val=weight;
                lines.Add(Line(key,label,"ig",val,new JObject{["link"]="mood:"+nation+":"+gid}));
            }
            foreach(var m in o[success?"movP":"movS"])
            {
                double v=(double)m["value"];
                string key="mv_"+m["id"];
                string label=m["name"]+": support "+PolPct(v)+(success?" (it backs this law, Activism over 25%)":" (it opposes this law, Activism over 25%)");
                double val;
                if(success)
                {
                    if(!haveKp){kp=k*(double)settings["PASS_S"];haveKp=true;}
                    val=kp*v*scale;
                }
                else val=v;
                lines.Add(Line(key,label,"people",val));
            }
            if(success)
            {
                if(c["mods"] is JArray cm)
                {
                    int i=0;
                    foreach(var mod in cm)
                    {
                        double? ms=(double?)mod["success"];
                        if((ms??0)!=0)lines.Add(Line("m_"+i.ToString(),"From past checkpoints: "+mod["name"],"scroll",ms.Value));
                        i++;
                    }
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
```