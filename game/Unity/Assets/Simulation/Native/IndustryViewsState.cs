using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class IndustryViews
    {
        sealed partial class Projection
        {
            static readonly string[] Rad={"sol_fall","below_expected","hunger","fired","events","cooled","diluted","legitimacy","movements","moves","revolution"};
            static readonly string[] Loy={"sol_rise","events","turned","diluted","legitimacy","movements","moves"};
            static readonly HashSet<string> Farms=new HashSet<string> {
                "farm","opiump","orchard","cottonp","sugarp","tobaccop","teap","coffeep","silkp","vineyard","stock" };

            JObject Mood(int state)
            {
                var politics=s["politics"] as JObject;
                bool ready=P>0 && politics?["rad"] is JObject rad && politics["loy"] is JObject &&
                    h["heads"] is JObject heads && w.Column(rad).Length>=(state+1)*P && w.Column(heads).Length>=(state+1)*P;
                double pop=0,r=0,l=0;
                if (ready) for (int p=0;p<P;p++)
                {
                    int i=state*P+p;
                    double q=At(h["heads"],i);
                    pop+=q; r+=q*At(politics["rad"],i); l+=q*At(politics["loy"],i);
                }
                JObject Causes(string key,string[] names)
                {
                    bool active=ready && politics[key] is JObject col && w.Column(col).Length==nations.Length*names.Length;
                    var result=new JObject();
                    for (int j=0;j<names.Length;j++)
                        result[names[j]]=active ? At(politics[key],state*names.Length+j)*At(politics["monthHeads"],state,pop)/100 : 0;
                    return result;
                }
                var sr=Causes("gainR",Rad); var sl=Causes("gainL",Loy);
                return new JObject { ["ready"]=ready,["people"]=pop,["rad"]=r,["loy"]=l,["neutral"]=Math.Max(0,pop-r-l),
                    ["srcR"]=sr,["srcL"]=sl,["dRad"]=sr.Properties().Sum(x=>(double)x.Value),["dLoy"]=sl.Properties().Sum(x=>(double)x.Value) };
            }

            JObject Land(int i)
            {
                var hv=s["harvest"] as JObject;
                var projects=new JArray(); var waiting=new JArray();
                double farmed=0;
                foreach (var b in buildings)
                    if ((int)b["state"]==i && !Flag(b,"plot") && !Flag(b,"closed") && D(b,"capacity")>0 && Farms.Contains((string)b["type"]))
                        farmed+=D(b,"capacity");
                foreach (var x in s["sites"] as JArray??new JArray())
                {
                    if ((int)x["state"]!=i || Flag(x,"done") || Flag(x,"abandoned")) continue;
                    if (!(x["retool"] is JObject) && Farms.Contains((string)x["type"])) farmed+=D(x,"size");
                    var row=new JObject { ["frac"]=D(x,"crewWeeks")>0 ? D(x,"workDone")/D(x,"crewWeeks") : 1 };
                    Copy(row,x,"type","size","stall"); projects.Add(row);
                }
                int place=0;
                foreach (var q in s["fiscal"]?["queue"] as JArray??new JArray())
                {
                    place++;
                    if ((int)q["state"]!=i) continue;
                    var row=new JObject { ["place"]=place };
                    Copy(row,q,"type","size"); waiting.Add(row);
                }
                var land=new JObject { ["farmed"]=t["states"][i]["slots"]?["arable"]?.Type is JTokenType.Integer or JTokenType.Float ? farmed : (double?)null,
                    ["projects"]=projects,["waiting"]=waiting,["harvest"]=Flag(hv,"on") ? new JObject {
                        ["year"]=hv["year"],["q"]=At(hv["q"],i),["outlook"]=At(hv["outlook"],i),["disaster"]=At(hv["disaster"],i) } : null };
                if (labour?["plotP0"] is JObject jobs) land["jobs"]=At(jobs,i);
                return land;
            }

            JObject Books()
            {
                var result=new JObject();
                foreach (int i in states)
                {
                    var profs=new JArray();
                    double heads=0, living=0, fed=0;
                    int co=(int?)w.Data["labourParams"]?["co"]??-1;
                    double plots=co<0 ? 0 : Math.Max(0,NativeLabour.Workers(w,i,co)-At(labour?["coOwnS"],i)-At(labour?["crewPeas"],i));
                    for (int p=0;p<P;p++)
                    {
                        int k=i*P+p;
                        double count=At(h["heads"],k), plot=At(h["onPlot"],k);
                        plots+=plot;
                        if (count<=0) continue;
                        var def=t["professions"][p];
                        double sol=Math.Max(0,Math.Min(99,At(h["wl"],k)+At(s["health"]?["solAdd"],k)));
                        double food=At(h["foodFill"],k), employed=At(h["employed"],k);
                        double unemployed=At(labour["wp"],p)>0 ? Math.Max(0,At(labour["supply"],k)-employed-plot) : 0;
                        var row=new JObject { ["id"]=def["id"],["name"]=string.IsNullOrEmpty((string)def["name"])?def["id"]:def["name"],
                            ["heads"]=count,["living"]=sol,["food"]=food,["employed"]=employed,["jobless"]=unemployed };
                        if (h["onPlot"] is JObject) row["plots"]=plot;
                        if (s["pop"]?["lit"] is JObject lit) row["literacy"]=At(lit,k);
                        profs.Add(row); heads+=count; living+=count*sol; fed+=count*food;
                    }
                    double basePlots=At(labour?["plotP0"],i), output=0, transport=0, used=0;
                    foreach (var b in buildings)
                    {
                        if ((int)b["state"]!=i) continue;
                        var acct=b["acct"] as JObject;
                        output+=(D(acct,"revenue")-D(acct,"inputs"))*52;
                        if ((string)t.Find("buildings",(string)b["type"])?["group"]!="Transport" || D(b,"capacity")<=0) continue;
                        transport+=D(b,"capacity"); used+=D(b,"capacity")*Math.Max(0,Math.Min(1,D(b,"run",1)));
                    }
                    var book=new JObject { ["id"]=State(i),["professions"]=profs,["heads"]=heads,["output"]=output,
                        ["history"]=new JArray(owner.history.Select(x=>x.output[i])),["jobless"]=At(h["jobless"],i),
                        ["crowd"]=basePlots>0 ? (At(h["rural"],i)>0?plots:0)/basePlots : (double?)null,
                        ["fed"]=heads>0 ? fed/heads : 1,["living"]=heads>0?living/heads:(double?)null,["transport"]=transport,["used"]=used };
                    if (flows["taxState"] is JObject taxes) book["taxes"]=At(taxes,i);
                    result[State(i)]=book;
                }
                return result;
            }
        }
    }
}
