using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class PopulationViews
    {
        internal static JObject CensusRow(NativeWorld w,int nation,int state)
        {
            var report=new PopulationViews();
            report.Bind(w,nation);
            return report.Row(state);
        }
    }

    public sealed partial class IndustryViews
    {
        sealed partial class Projection
        {
            static readonly string[] Rad={"sol_fall","below_expected",null,"fired","events","cooled","diluted","legitimacy","movements","moves","revolution"};
            static readonly string[] Loy={"sol_rise","events","turned","diluted","legitimacy","movements","moves"};
            internal static readonly HashSet<string> Farms=new HashSet<string> {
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
                        if(names[j]!=null) result[names[j]]=active ? At(politics[key],state*names.Length+j)*At(politics["monthHeads"],state,pop)/100 : 0;
                    return result;
                }
                var sr=Causes("gainR",Rad); var sl=Causes("gainL",Loy);
                return new JObject { ["ready"]=ready,["people"]=pop,["rad"]=r,["loy"]=l,["neutral"]=Math.Max(0,pop-r-l),
                    ["srcR"]=sr,["srcL"]=sl,["dRad"]=sr.Properties().Sum(x=>(double)x.Value),["dLoy"]=sl.Properties().Sum(x=>(double)x.Value) };
            }

            void StateDetails(JObject view,int i)
            {
                var row=PopulationViews.CensusRow(w,n,i);
                var census=new JObject { ["hhCash"]=Enumerable.Range(0,P).Sum(p=>At(h["cash"],i*P+p)) };
                Copy(census,row,"onPlot","literacy","births","deaths","migIn","migOut","rent","housing","jobless","fed");
                if(row["city"]!=null) census["cityShare"]=row["city"];
                view["census"]=census;
                var goods=Enumerable.Range(0,G).Select(g=>(id:(string)t["goods"][g]["id"],k:i*G+g)).ToArray();
                view["top"]=new JArray(goods.Select(x=>(x.id,value:At(m["price"],x.k)*(At(m["demand"],x.k)+At(m["supply"],x.k))))
                    .Where(x=>x.value>0).OrderByDescending(x=>x.value).ThenBy(x=>x.id,StringComparer.Ordinal).Take(5).Select(x=>x.id));
                view["short"]=new JArray(goods.Where(x=>At(m["band"],x.k)>0).Select(x=>x.id));
                var services=MarketViews.Services(t);
                var sv=s["services"];
                var rows=new JArray();
                for(int k=0;k<services.Length;k++)
                {
                    int j=i*services.Length+k;
                    var def=services[k];
                    double band=At(sv["band"],j);
                    rows.Add(new JObject { ["id"]=def["id"],["name"]=def["name"]??t.Find("goods",(string)def["id"])?["name"]??def["id"],
                        ["service"]=true,["price"]=At(sv["price"],j),["base"]=At(sv["base"],j),["supply"]=At(sv["supply"],j),
                        ["demand"]=At(sv["demand"],j),["band"]=band>0?"At ceiling":band<0?"Below cost":"" });
                }
                view["services"]=rows;
                view["staple"]=(t.Rows("goods").FirstOrDefault(g=>(string)g["category"]=="staple")??t["goods"][0])["id"];
                view["buildingCount"]=buildings.Count(b=>(int)b["state"]==i && b["into"]?.Type is null or JTokenType.Null);
            }

            double Worked(int i)
            {
                if(At(h["rural"],i)<=0) return 0;
                int co=(int?)w.Data["labourParams"]?["co"]??-1;
                double plots=co<0 ? 0 : Math.Max(0,NativeLabour.Workers(w,i,co)-At(labour?["coOwnS"],i)-At(labour?["crewPeas"],i));
                for(int p=0;p<P;p++) plots+=At(h["onPlot"],i*P+p);
                return plots;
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
                    row["retool"]=x["retool"] is JObject?1:0;
                    Copy(row,x,"id","type","size","weeks","stall"); projects.Add(row);
                }
                int place=0;
                foreach (var q in s["fiscal"]?["queue"] as JArray??new JArray())
                {
                    place++;
                    if ((int)q["state"]!=i) continue;
                    var row=new JObject { ["place"]=place };
                    row["id"]="q"+(place-1);
                    Copy(row,q,"type","size","week"); waiting.Add(row);
                }
                var land=new JObject { ["farmed"]=t["states"][i]["slots"]?["arable"]?.Type is JTokenType.Integer or JTokenType.Float ? farmed : (double?)null,
                    ["projects"]=projects,["waiting"]=waiting,["harvest"]=Flag(hv,"on") ? new JObject {
                        ["year"]=hv["year"],["q"]=At(hv["q"],i),["outlook"]=At(hv["outlook"],i),["disaster"]=At(hv["disaster"],i) } : null };
                if (labour?["plotP0"] is JObject jobs) { land["jobs"]=At(jobs,i); land["worked"]=Worked(i); }
                int country=nations[i];
                if(country>=0 && s["fiscal"]?["works"]!=null) land["works"]=At(s["fiscal"]["works"],country);
                if(!own.Contains(i) && s["diplo"]?["rel"] is JObject rel) land["relations"]=At(rel,n*t["nations"].Count+country);
                return land;
            }

            // A full state offers one building that would make room.
            void Relieve(JObject view,int i)
            {
                if(!(view["books"]?[State(i)]?["infra"] is JObject infra) || !(bool)infra["full"])return;
                string build=new Shortage(w).Relief(i);
                if(build!=null){infra["relief"]=build;return;}
                var method=t.Rows("methods").FirstOrDefault(m=>(string)m["building"]=="railway" && m["needs"]?.First!=null);
                string tech=(string)method?["needs"].First;
                infra["railTech"]=(string)t.Find("techs",tech)?["name"]??tech;
            }

            JObject Books(double[] totals,int selected)
            {
                var result=new JObject();
                var use=Infrastructure.Report(w);
                foreach (int i in states)
                {
                    if(selected>=0 && i!=selected) continue;
                    var profs=new JArray(); var workforce=new JArray();
                    bool headsAvailable=P>0;
                    double heads=0, living=0, fed=0;
                    double plots=Worked(i);
                    for (int p=0;p<P;p++)
                    {
                        int k=i*P+p;
                        // A missing profession must not turn a partial sum into a current state total.
                        double count=At(h["heads"],k,double.NaN), plot=At(h["onPlot"],k);
                        if(!double.IsFinite(count)){headsAvailable=false;count=0;}

                        var def=t["professions"][p];
                        double sol=Math.Max(0,Math.Min(99,At(h["wl"],k)+At(s["health"]?["solAdd"],k)));
                        double food=At(h["foodFill"],k), employed=At(h["employed"],k);
                        double unemployed=At(labour["wp"],p)>0 ? Math.Max(0,At(labour["supply"],k)-employed-plot) : 0;
                        var row=new JObject { ["id"]=def["id"],["name"]=string.IsNullOrEmpty((string)def["name"])?def["id"]:def["name"],
                            ["heads"]=count,["living"]=sol,["food"]=food,["employed"]=employed,["jobless"]=unemployed };
                        if (h["onPlot"] is JObject) row["plots"]=plot;
                        if (s["pop"]?["lit"] is JObject lit) row["literacy"]=At(lit,k);
                        if(labour["wage"]!=null) row["wage"]=At(labour["wage"],k);
                        if(labour["vacant"]!=null) row["vacant"]=At(labour["vacant"],k);
                        double cpi=At(h["cpi"],i);
                        row["real"]=cpi>0 && row["wage"]!=null?(double)row["wage"]/cpi:(double?)null;
                        workforce.Add(row);
                        if(count<=0) continue;
                        profs.Add(row); heads+=count; living+=count*sol; fed+=count*food;
                    }
                    double basePlots=At(labour?["plotP0"],i);
                    double output=totals[i];
                    var book=new JObject { ["id"]=State(i),["professions"]=profs,["workforce"]=workforce,["heads"]=heads,["output"]=output,
                        ["headsAvailable"]=headsAvailable,
                        ["history"]=new JArray(owner.history.Select(x=>x.output[i])),["jobless"]=At(h["jobless"],i),
                        ["crowd"]=basePlots>0 ? (At(h["rural"],i)>0?plots:0)/basePlots : (double?)null,
                        ["fed"]=heads>0 ? fed/heads : 1,["living"]=heads>0?living/heads:(double?)null,
                        ["infra"]=new JObject { ["used"]=use.Used[i],["supply"]=use.Supply(i),["roads"]=use.Basic[i],
                            ["rail"]=use.Rail[i],["port"]=use.Port[i],["fee"]=use.Half[i],["full"]=use.Full(i) } };
                    if (flows["taxState"] is JObject taxes) book["taxes"]=At(taxes,i);
                    result[State(i)]=book;
                }
                return result;
            }
        }
    }
}
