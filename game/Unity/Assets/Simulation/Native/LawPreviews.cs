using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class LawViews
    {
        sealed partial class Projection
        {
            static string Count(double value) => Math.Floor(value+.5).ToString(CultureInfo.InvariantCulture);
            // JavaScript rounds exact halfway cases away from zero. For a
            // single decimal place only .25 and .75 are binary-exact ties.
            static string One(double value)
            {
                if(value%1==.25||value%1==.75)value=Math.Round(value,1,MidpointRounding.AwayFromZero);
                return value.ToString("F1",CultureInfo.InvariantCulture);
            }
            static bool Flag(JToken token) => token?.Type!=JTokenType.Null && ((bool?)token??false);
            static JObject Line(string icon,string tone,string text,string unit=null) =>
                new JObject { ["icon"]=icon,["tone"]=tone,["text"]=text,["unit"]=unit };
            static JObject Cash(string icon,string tone,string text,double value,string note,double? was=null,double? delta=null)
            {
                var row=Line(icon,tone,text,"money_week");
                row["value"]=value;
                row["note"]=note;
                if(was.HasValue)row["was"]=was.Value;
                if(delta.HasValue)row["delta"]=delta.Value;
                return row;
            }

            double Security()
            {
                double size=(double?)state["socsec"]?["size"]?[n]??2;
                return size<=0?0:Math.Max(1,Math.Min(5,size));
            }

            (double total,double jobless) Relief(int step,double level)
            {
                if(step<=0)return (0,0);
                var h=state["households"];
                var l=state["labour"];
                var lp=w.Data["labourParams"];
                int prof=(int)lp["nP"], laborer=tables.Has("methods")?tables["professions"].IndexOf("hands"):-1;
                if(laborer<0)laborer=(int)lp["generic"];
                double k=(double)ui["welfare"][step]*level;
                var payments=new double[(int)state["dims"]["nStates"]*prof];
                double jobless=0;
                foreach(int s in mine)
                {
                    double count=0;
                    double rate=k*At(l["wage"],s*prof+laborer);
                    for(int i=0;i<prof;i++)
                    {
                        if(At(l["wp"],i)==0)continue;
                        int g=s*prof+i;
                        double j=Math.Max(0,At(l["supply"],g)-At(h["employed"],g)-At(h["onPlot"],g));
                        count+=j;
                        payments[g]=rate*j;
                    }
                    jobless+=count;
                }
                foreach(JObject b in domesticBuildings)
                {
                    int s=(int)b["state"];
                    if(Flag(b["plot"])||Flag(b["mothballed"])||
                        Flag(b["closed"])||!((double?)b["capacity"]>0)||Employment.View(b["emp"]) is not JArray staff)continue;
                    double rate=k*At(l["wage"],s*prof+laborer);
                    if(!(rate>0))continue;
                    var lines=NativeLabour.Lines(w,b);
                    for(int i=0;i<Math.Min(staff.Count,lines.Count);i++)
                    {
                        int p=(int)lines[i]["p"];
                        double wage=((double?)b["wage"]??0)*(double)lines[i]["lad"];
                        if((double)staff[i]>0&&At(l["wp"],p)!=0&&wage<rate)
                            payments[s*prof+p]+=(rate-wage)*(double)staff[i];
                    }
                }
                double total=0;
                foreach(int s in mine)for(int i=0;i<prof;i++)total+=payments[s*prof+i];
                return (total,jobless);
            }

            void Tariff(int now,int step,JArray lines)
            {
                double before=(double)ui["tariffs"][now],after=(double)ui["tariffs"][step];
                string note="at last week’s imports, before traders react";
                double basis;
                if(before>0)basis=At(nat["tariffWeek"],n)/before;
                else
                {
                    var b=state["trade"]?["book"];
                    double par=At(nat["par"],n);
                    if(b?["year"]==null||par<=0)return;
                    int width=(int)state["dims"]["nNations"]*(int)state["dims"]["nGoods"];
                    double gold=0;
                    for(int i=n*width;i<(n+1)*width;i++)gold+=At(b["year"],i)+At(b["month"],i);
                    basis=gold/Math.Max(1,Math.Min(52,week))/par;
                    note="at this year’s average imports from other nations, before traders react";
                }
                lines.Add(Cash("tax",after>before?"pos":"neg",$"Customs duty: {Count(after*100)}% instead of {Count(before*100)}%",
                    basis*after,note,basis*before,basis*(after-before)));
                lines.Add(Line("trade",after>before?"warn":"info",after>before
                    ?"Imports cost more at the border: dearer foreign goods, more room for your own makers"
                    :"Imports get cheaper at the border: cheaper foreign goods, more competition for your makers"));
            }

            void Nationalisation(JArray lines)
            {
                int count=0;
                double levels=0,total=0;
                foreach(JObject b in domesticBuildings)
                {
                    string type=(string)b["type"];
                    if(Flag(b["plot"])||Flag(b["closed"])||(int?)b["into"]!=null||
                       (bool?)tables.Find("buildings",type)?["public"]==true||type is "trade_centre" or "school")continue;
                    double lv=0;
                    if(b["shares"] is JArray shares&&shares.Count>1)
                    {
                        foreach(var sh in shares)
                            if((int)sh["type"]==3&&(int?)sh["heldBy"]==null&&(double)sh["lv"]>0)lv+=(double)sh["lv"];
                    }
                    else if(((int?)b["ownerType"]??3)==3&&(!Flag(b["bankHeld"])||(int?)b["heldBy"]==null))
                        lv=(double?)b["levels"]>0?(double)b["levels"]:Math.Max(1,Math.Ceiling(Math.Max((double?)b["built"]??0,(double?)b["capacity"]??0)-1e-6));
                    if(lv<=0)continue;
                    total+=NativeFirms.BasePrice(w,b)*.5*lv;
                    levels+=lv;count++;
                }
                var line=Line("treasury","neg",$"Nationalise {levels} private levels in {count} buildings: this much with compensation, nothing without","money");
                line["value"]=total;
                line["note"]="each building’s Owners panel; the AI takes 5 levels a building a month";
                lines.Add(line);
            }

            void Land(int now,int step,JArray lines)
            {
                double e=At(state["labour"]?["emancWeek"],n,-1);
                bool ongoing=e>=0&&week-e<(double)ui["term"],redeeming=now==0&&step>0||ongoing;
                double Rate(int k,bool redeem)=>Math.Min(.25,(double)ui["dues"][k]+(redeem?(double)ui["redemption"]:0));
                double old=Rate(now,ongoing),rate=Rate(step,redeeming),before=0,after=0;
                var dues=new double[(int)state["dims"]["nStates"]];
                foreach(var b in domesticBuildings)
                    if(Flag(b["plot"])&&WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.RevDues)>0)dues[(int)b["state"]]+=WeeklyAccount.Read(b["acct"],WeeklyAccount.Field.RevDues);
                foreach(int s in mine)
                    if(dues[s]>0&&old>0){before+=dues[s];after+=dues[s]*rate/old;}
                if(before>0)
                    lines.Add(Cash("coin",after<before?"warn":"info",$"Dues and rent to the Landowners: {Count(rate*100)}% of the plot product"+
                        (redeeming&&rate>0?" (with the 20-year redemption)":""),after,"at this week’s plot product and grain price, before people react",before));
                else if(rate>0)lines.Add(Line("coin","info",$"Peasants would owe {Count(rate*100)}% of the plot product to the Landowners"));
            }

            // One projection covers every proposed law. Keep building and part order
            // so repeated matches, sales sums and first-seen names stay identical.
            List<(JObject building,string id)> activeRestrictions;
            List<(JObject building,string id)> ActiveRestrictions()
            {
                if(activeRestrictions!=null)return activeRestrictions;
                var restricted=new HashSet<string>(restrictedMethods.Select(r=>(string)r["id"]));
                var matches=new List<(JObject building,string id)>();
                foreach(var b in domesticBuildings)
                {
                    if(Flag(b["closed"])||b["method"]?.Type!=JTokenType.String)continue;
                    var parts=NativeMethodGates.ReadParts(tables,(string)b["method"]);
                    if(parts==null)continue;
                    foreach(var part in parts.Properties().Skip(1))
                    {
                        var id=(string)part.Value;
                        if(id!=null&&restricted.Contains(id))matches.Add((b,id));
                    }
                }
                return activeRestrictions=matches;
            }

            void MethodChanges(int lg,int now,int step,JArray lines)
            {
                string from=(string)Row(lg,now)["id"],to=(string)Row(lg,step)["id"];
                var rows=restrictedMethods;
                if(rows.Length==0)return;
                bool Bans(JToken r,string id)=>r["forbiddenBy"].Values<string>().Contains(id);
                var banned=rows.Where(r=>Bans(r,to)).ToDictionary(r=>(string)r["id"]);
                double levels=0,sales=0;
                int count=0;
                var names=new List<string>();
                if(banned.Count>0)foreach(var (b,id) in ActiveRestrictions())
                {
                    if(!banned.TryGetValue(id,out var r))continue;
                    count++;
                    levels+=(double?)b["levels"]??Math.Max(1,Math.Ceiling(((double?)b["built"]??(double?)b["capacity"]??0)-1e-6));
                    sales+=Math.Max(0,BuildingMetrics.Read(b,BuildingMetrics.Field.Revenue)??0);
                    names.Add((string)(r["name"]??r["id"]));
                }
                if(count>0)
                    lines.Add(Cash("building","warn",$"{count} building{(count>1?"s":"")} ({(levels<10?One(levels):Count(levels))} levels) running "+
                        string.Join(", ",names.Distinct())+" switch back at once",sales,"their sales a week now, before the switch"));
                else
                {
                    var allowed=rows.Where(r=>Bans(r,from)&&!Bans(r,to)).Select(r=>(string)(r["name"]??r["id"])).Distinct().ToArray();
                    if(allowed.Length>0)lines.Add(Line("building","info","Owners may take up "+string.Join(", ",allowed)+" again"));
                }
            }

            JObject Preview(int lg,int step,JObject odds,double[] votes)
            {
                string field=(string)constants["MIRROR"][lg];
                int now=nat[field]!=null?(int)At(nat[field],n):Current(lg);
                var lines=new JArray();
                var output=new JObject { ["group"]=NativePolitics.LawKeys[lg],["step"]=step,
                    ["now"]=nat[field]!=null?new JValue(now):JValue.CreateNull(),["lines"]=lines };
                if(nat[field]!=null&&step==now)return output;
                switch(lg)
                {
                    case 0 when step==3:Nationalisation(lines);break;
                    case 1:Tariff(now,step,lines);break;
                    case 2:
                        double dp=(double)ui["premium"][step]-(double)ui["premium"][now],debt=At(nat["debt"],n);
                        if(dp==0)break;
                        var bond=Cash("treasury",dp>0?"neg":"pos","Bond premium "+(dp>0?"+":"−")+One(Math.Abs(dp*100))+" points on new bonds",
                            debt*dp/52,debt>0?"on today’s debt once it is all refinanced":"you have no debt now");
                        if(debt>0)bond["delta"]=-debt*dp/52;
                        else bond["unit"]=null;
                        lines.Add(bond);
                        break;
                    case 6:
                        double level=Security();
                        var a=Relief(now,level);
                        var b=Relief(step,step>0?Math.Max(1,level):0);
                        string people=b.jobless>=1?(b.jobless<10?One(b.jobless):Count(b.jobless))+"k":Count(b.jobless*1000);
                        lines.Add(Cash("treasury",b.total>a.total?"neg":"pos",$"Welfare bill this week: the jobless (about {people} people covered) and workers paid under the share",
                            b.total,"at this week’s unemployed and wages, before people react",a.total,-(b.total-a.total)));
                        break;
                    case 7:Land(now,step,lines);break;
                    case 10:
                        double up=(double)constants["LAW"]["PRESS_UPKEEP"]*At(p["weekOutput"],n,At(nat["outputYear"],n)/52);
                        double old=now<=1?up:0,next=step<=1?up:0;
                        if(old!=next)lines.Add(Cash("treasury",next>old?"neg":"pos","Censors’ upkeep",next,"paid to Professionals, outside the budget lines",old,old-next));
                        break;
                    case 11 when state["fiscal"] is JObject:
                        double cap=(double)ui["caps"][step];
                        var cuts=Enumerable.Range(0,8).Where(i=>At(state["fiscal"]["level"],n*18+i)>cap+1e-9)
                            .Select(i=>((string)ui["lines"][i]).Replace('_',' ')).ToArray();
                        lines.Add(cuts.Length==0?Line("treasury","info",$"Budget lines may run up to {Count(cap*100)}% of need"):
                            Line("treasury","warn",$"{cuts.Length} budget line{(cuts.Length>1?"s":"")} above {Count(cap*100)}% would be cut to it ({string.Join(", ",cuts)})"));
                        break;
                }
                MethodChanges(lg,now,step,lines);
                if(lg==4||lg==6)
                {
                    double Floor(int h,int r)
                    {
                        double workplace=h>0?Math.Max(1,Math.Min(5,(double?)state["workplace"]?["size"]?[n]??0)):0;
                        double welfare=r>0?Math.Max(1,Security()):0;
                        double x=workplace*(double)ui["minimum"][h]+welfare*(double)constants["WAGE_TARGET"]["RELIEF"][r];
                        return x>0?1+x:0;
                    }
                    double before=Floor(Current(4),Current(6)),after=Floor(lg==4?step:Current(4),lg==6?step:Current(6));
                    double price=mine.Length>0?mine.Sum(s=>At(state["households"]["basicCost"],s))/mine.Length:0;
                    if(before!=after)lines.Add(Cash("coin",after>before?"warn":"info",after>0?
                        $"Wage floor: {One(after)}× the Basic basket in every works (Servants and Cottagers not covered)":"No wage floor",
                        after*price,"a worker a week, at this week’s basket (average of your states)",before*price));
                }
                var deltas=lines.Where(x=>x["delta"]!=null).Select(x=>(double)x["delta"]).ToArray();
                output["net"]=deltas.Length==0?JValue.CreateNull():new JValue(deltas.Sum());
                var enact=new JObject();
                foreach(string key in new[]{"W","pass","adv","stall","debate","win","interval"})enact[key]=odds[key];
                enact["cost"]=cost;
                output["enact"]=enact;
                var approval=new JObject();
                for(int g=0;g<votes.Length;g++)approval[NativePolitics.GroupKeys[g]]=votes[g];
                output["approval"]=approval;
                return output;
            }
        }
    }
}
