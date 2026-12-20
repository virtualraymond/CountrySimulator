# LawPreviews.cs (act)

- C# file: `Unity/Assets/Simulation/Native/LawPreviews.cs`
- JavaScript reference: `ui/screens/laws.js`
- Model: claude-opus-5-5 (high effort); 36066 tokens in, 33207 out, about $0.81
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked by expected gain. All speedups are estimates and unmeasured.

1. **Welfare preview reuses its work between the "now" and "step" calculations.** Area: algorithmic, caching. In the welfare case (case 6) the bill used to be worked out twice, from the same data, once for the law in force and once for the proposed step. The first pass now records everything that does not depend on the payment rate: each state's labourer wage, the jobless count per profession, the jobless total, and the buildings that pass the filter with their staff. The worker lines of a building are only built the first time they are actually needed, as before. The second pass just multiplies by the new rate and adds up. The same numbers are multiplied in the same order, so results are bit-identical. Estimated ~1.8–2× for case 6 (unmeasured).

2. **JSON lookups moved out of the inner loops of the welfare calculation.** Area: hot-path hoisting. Values such as `l["wage"]`, `l["wp"]`, `l["supply"]`, `h["employed"]`, `h["onPlot"]` and `state["states"]["nation"]` were looked up by name on every pass of the per-state × per-profession and per-building loops. Each is now looked up once, at its first use (`x ??= ...`), so a missing container still throws at the same moment as before. Estimated ~1.3–2× on those loops (unmeasured).

3. **Customs duty basis (`Tariff`, zero-tariff branch).** Area: hot-path hoisting. `b["year"]` and `b["month"]` are read once instead of 2× per entry over nNations×nGoods entries. Estimated ~1.5–3× on that loop (unmeasured).

4. **`Nationalisation`.** Area: lookup caching.
   - The "is this building type public?" lookup (`tables.Find`) is cached per building type.
   - The state-to-nation table is looked up once.
   - Each share's `lv` value is converted once instead of twice.
   - Estimated ~1.1–2×, depending on what `Find` costs (unmeasured).

5. **`MethodChanges`.** Area: allocations and LINQ.
   - Whether each row bans the target method is computed once and reused in the fallback branch.
   - The ordered de-duplication of names uses a `HashSet` instead of `Distinct`.
   - The skip-first-part loop is written by hand instead of `Skip(1)`.
   - The state-to-nation table is looked up once.
   - Estimated ~1.1–1.3× (unmeasured).

6. **`Preview`.** Area: allocations and LINQ.
   - LINQ is removed from the budget-cuts list (case 11), the basket average and the net total. Each is now a plain loop that adds in the same order.
   - `Security()` is computed once per preview.
   - The enactment keys are a static array.
   - The `nat[field]` check is done once.
   - Small gain, ~1.05–1.2× on the preview tail (unmeasured).

7. **Micro-tidy-ups.** Area: micro.
   - `One()` computes `value%1` once.
   - `Land` reads the building's weekly account once per plot.
   - Negligible gain (unmeasured).

## Risks

- **Change 1:** `Employment.View` and `NativeLabour.Lines` are now called at most once per building per preview instead of once per welfare calculation. This assumes both are side-effect-free and give the same result for the same input. They appear to be read-only views. If either has side effects, behaviour could differ.
- **Change 4:** `tables.Find("buildings", type)` is now called once per distinct building type. This assumes it is a pure lookup on an unchanging table. Null types are not cached.
- **Everything else:** none. The order of evaluation, floating-point operations and the point at which an exception is thrown are all preserved. The original private `Relief(int,double)` is kept as an overload in case other partial files call it.

## Optimised file

```csharp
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
            static readonly string[] EnactKeys={"W","pass","adv","stall","debate","win","interval"};

            static string Count(double value) => Math.Floor(value+.5).ToString(CultureInfo.InvariantCulture);
            // JavaScript rounds exact halfway cases away from zero. For a
            // single decimal place only .25 and .75 are binary-exact ties.
            static string One(double value)
            {
                double f=value%1;
                if(f==.25||f==.75)value=Math.Round(value,1,MidpointRounding.AwayFromZero);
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

            // Rate-independent part of the welfare bill, shared between the two Relief calls of one preview.
            sealed class ReliefScratch
            {
                public bool Ready;
                public int Prof;
                public JToken Labour,Wp;
                public double[] Payments,StateWage,Jobs;
                public bool[] Paid;
                public double Jobless;
                public List<ReliefWorks> Works;
            }
            sealed class ReliefWorks
            {
                public int State;
                public JObject Building;
                public JArray Staff;
                public double Wage;
                public int[] P;
                public double[] Pay,Heads;
                public bool[] Open;
            }

            void ReliefLines(ReliefWorks e,double rate,double[] payments,ReliefScratch d)
            {
                int prof=d.Prof,s=e.State;
                if(e.P==null)
                {
                    var b=e.Building;
                    var staff=e.Staff;
                    var lines=NativeLabour.Lines(w,b);
                    int m=Math.Min(staff.Count,lines.Count);
                    var P=new int[m];
                    var Pay=new double[m];
                    var Heads=new double[m];
                    var Open=new bool[m];
                    double bw=0;
                    for(int i=0;i<m;i++)
                    {
                        int p=(int)lines[i]["p"];
                        if(i==0)bw=(double?)b["wage"]??0;
                        double wage=bw*(double)lines[i]["lad"];
                        double st=(double)staff[i];
                        bool open=st>0&&At(d.Wp??=d.Labour["wp"],p)!=0;
                        P[i]=p;Pay[i]=wage;Heads[i]=st;Open[i]=open;
                        if(open&&wage<rate)payments[s*prof+p]+=(rate-wage)*st;
                    }
                    e.P=P;e.Pay=Pay;e.Heads=Heads;e.Open=Open;
                }
                else
                {
                    var P=e.P;var Pay=e.Pay;var Heads=e.Heads;var Open=e.Open;
                    for(int i=0;i<P.Length;i++)
                        if(Open[i]&&Pay[i]<rate)payments[s*prof+P[i]]+=(rate-Pay[i])*Heads[i];
                }
            }

            (double total,double jobless) Relief(int step,double level) => Relief(step,level,null);

            (double total,double jobless) Relief(int step,double level,ReliefScratch d)
            {
                if(step<=0)return (0,0);
                if(d==null)d=new ReliefScratch();
                double total=0;
                if(!d.Ready)
                {
                    var h=state["households"];
                    var l=state["labour"];
                    var lp=w.Data["labourParams"];
                    int prof=(int)lp["nP"], laborer=tables.Has("methods")?tables["professions"].IndexOf("hands"):-1;
                    if(laborer<0)laborer=(int)lp["generic"];
                    double k=(double)ui["welfare"][step]*level;
                    var payments=new double[(int)state["dims"]["nStates"]*prof];
                    d.Prof=prof;d.Labour=l;d.Payments=payments;
                    int pc=Math.Max(0,prof);
                    int mc=mine.Length;
                    var stateWage=new double[mc];
                    var jobs=new double[mc*pc];
                    var paid=new bool[mc*pc];
                    JToken wageT=null,supplyT=null,employedT=null,onPlotT=null;
                    double jobless=0;
                    int mi=0;
                    foreach(int s in mine)
                    {
                        double count=0;
                        double wage=At(wageT??=l["wage"],s*prof+laborer);
                        double rate=k*wage;
                        stateWage[mi]=wage;
                        for(int i=0;i<prof;i++)
                        {
                            if(At(d.Wp??=l["wp"],i)==0)continue;
                            int g=s*prof+i;
                            double j=Math.Max(0,At(supplyT??=l["supply"],g)-At(employedT??=h["employed"],g)-At(onPlotT??=h["onPlot"],g));
                            count+=j;
                            payments[g]=rate*j;
                            jobs[mi*pc+i]=j;
                            paid[mi*pc+i]=true;
                        }
                        jobless+=count;
                        mi++;
                    }
                    var works=new List<ReliefWorks>();
                    JToken nationT=null;
                    foreach(JObject b in state["buildings"])
                    {
                        int s=(int)b["state"];
                        if(At(nationT??=state["states"]["nation"],s)!=n||Flag(b["plot"])||Flag(b["mothballed"])||
                            Flag(b["closed"])||!((double?)b["capacity"]>0)||Employment.View(b["emp"]) is not JArray staff)continue;
                        var e=new ReliefWorks{State=s,Building=b,Staff=staff,Wage=At(wageT??=l["wage"],s*prof+laborer)};
                        works.Add(e);
                        double rate=k*e.Wage;
                        if(!(rate>0))continue;
                        ReliefLines(e,rate,payments,d);
                    }
                    d.StateWage=stateWage;d.Jobs=jobs;d.Paid=paid;d.Jobless=jobless;d.Works=works;d.Ready=true;
                    foreach(int s in mine)for(int i=0;i<prof;i++)total+=payments[s*prof+i];
                    return (total,jobless);
                }
                else
                {
                    double k=(double)ui["welfare"][step]*level;
                    var payments=d.Payments;
                    Array.Clear(payments,0,payments.Length);
                    int prof=d.Prof,pc=Math.Max(0,prof);
                    var stateWage=d.StateWage;var jobs=d.Jobs;var paid=d.Paid;
                    int mi=0;
                    foreach(int s in mine)
                    {
                        double rate=k*stateWage[mi];
                        int baseIdx=mi*pc;
                        for(int i=0;i<prof;i++)
                        {
                            if(!paid[baseIdx+i])continue;
                            payments[s*prof+i]=rate*jobs[baseIdx+i];
                        }
                        mi++;
                    }
                    var works=d.Works;
                    for(int x=0;x<works.Count;x++)
                    {
                        var e=works[x];
                        double rate=k*e.Wage;
                        if(!(rate>0))continue;
                        ReliefLines(e,rate,payments,d);
                    }
                    foreach(int s in mine)for(int i=0;i<prof;i++)total+=payments[s*prof+i];
                    return (total,d.Jobless);
                }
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
                    var year=b?["year"];
                    if(year==null||par<=0)return;
                    var dims=state["dims"];
                    int width=(int)dims["nNations"]*(int)dims["nGoods"];
                    var month=b["month"];
                    double gold=0;
                    for(int i=n*width;i<(n+1)*width;i++)gold+=At(year,i)+At(month,i);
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
                JToken nationT=null;
                Dictionary<string,bool> publicByType=null;
                bool IsPublic(string t)
                {
                    if(t==null)return (bool?)tables.Find("buildings",t)?["public"]==true;
                    publicByType??=new Dictionary<string,bool>();
                    if(!publicByType.TryGetValue(t,out var v))
                    {
                        v=(bool?)tables.Find("buildings",t)?["public"]==true;
                        publicByType[t]=v;
                    }
                    return v;
                }
                foreach(JObject b in state["buildings"])
                {
                    string type=(string)b["type"];
                    if(Flag(b["plot"])||Flag(b["closed"])||(int?)b["into"]!=null||At(nationT??=state["states"]["nation"],(int)b["state"])!=n||
                       IsPublic(type)||type is "trade_centre" or "school")continue;
                    double lv=0;
                    if(b["shares"] is JArray shares&&shares.Count>1)
                    {
                        foreach(var sh in shares)
                            if((int)sh["type"]==3&&(int?)sh["heldBy"]==null)
                            {
                                double v=(double)sh["lv"];
                                if(v>0)lv+=v;
                            }
                    }
                    else if(((int?)b["ownerType"]??3)==3&&(!Flag(b["bankHeld"])||(int?)b["heldBy"]==null))
                    {
                        double? lvTok=(double?)b["levels"];
                        lv=lvTok>0?lvTok.Value:Math.Max(1,Math.Ceiling(Math.Max((double?)b["built"]??0,(double?)b["capacity"]??0)-1e-6));
                    }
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
                foreach(var b in state["buildings"])
                {
                    if(!Flag(b["plot"]))continue;
                    var acct=b["acct"];
                    if(WeeklyAccount.Optional(acct,WeeklyAccount.Field.RevDues)>0)dues[(int)b["state"]]+=WeeklyAccount.Read(acct,WeeklyAccount.Field.RevDues);
                }
                foreach(int s in mine)
                    if(dues[s]>0&&old>0){before+=dues[s];after+=dues[s]*rate/old;}
                if(before>0)
                    lines.Add(Cash("coin",after<before?"warn":"info",$"Dues and rent to the Landowners: {Count(rate*100)}% of the plot product"+
                        (redeeming&&rate>0?" (with the 20-year redemption)":""),after,"at this week’s plot product and grain price, before people react",before));
                else if(rate>0)lines.Add(Line("coin","info",$"Peasants would owe {Count(rate*100)}% of the plot product to the Landowners"));
            }

            void MethodChanges(int lg,int now,int step,JArray lines)
            {
                string from=(string)Row(lg,now)["id"],to=(string)Row(lg,step)["id"];
                var rows=tables.Rows("methodsteps").Where(r=>r["forbiddenBy"] is JArray a&&a.HasValues).ToArray();
                if(rows.Length==0)return;
                bool Bans(JToken r,string id)=>r["forbiddenBy"].Values<string>().Contains(id);
                var bansTo=new bool[rows.Length];
                var banned=new Dictionary<string,JToken>();
                for(int i=0;i<rows.Length;i++)
                {
                    JToken r=rows[i];
                    if(!Bans(r,to))continue;
                    bansTo[i]=true;
                    banned.Add((string)r["id"],r);
                }
                double levels=0,sales=0;
                int count=0;
                List<string> names=null;
                HashSet<string> seen=null;
                if(banned.Count>0)
                {
                    names=new List<string>();
                    seen=new HashSet<string>();
                    JToken nationT=null;
                    foreach(var b in state["buildings"])
                    {
                        if(Flag(b["closed"])||At(nationT??=state["states"]["nation"],(int)b["state"])!=n||b["method"]?.Type!=JTokenType.String)continue;
                        var parts=NativeMethodGates.Parts(tables,(string)b["method"]);
                        if(parts==null)continue;
                        bool first=true;
                        foreach(var part in parts.Properties())
                        {
                            if(first){first=false;continue;}
                            var id=(string)part.Value;
                            if(id==null||!banned.TryGetValue(id,out var r))continue;
                            count++;
                            levels+=(double?)b["levels"]??Math.Max(1,Math.Ceiling(((double?)b["built"]??(double?)b["capacity"]??0)-1e-6));
                            sales+=Math.Max(0,BuildingMetrics.Read(b,BuildingMetrics.Field.Revenue)??0);
                            var name=(string)(r["name"]??r["id"]);
                            if(seen.Add(name))names.Add(name);
                        }
                    }
                }
                if(count>0)
                    lines.Add(Cash("building","warn",$"{count} building{(count>1?"s":"")} ({(levels<10?One(levels):Count(levels))} levels) running "+
                        string.Join(", ",names)+" switch back at once",sales,"their sales a week now, before the switch"));
                else
                {
                    var allowed=new List<string>();
                    var allowedSeen=new HashSet<string>();
                    for(int i=0;i<rows.Length;i++)
                    {
                        JToken r=rows[i];
                        if(Bans(r,from)&&!bansTo[i])
                        {
                            var name=(string)(r["name"]??r["id"]);
                            if(allowedSeen.Add(name))allowed.Add(name);
                        }
                    }
                    if(allowed.Count>0)lines.Add(Line("building","info","Owners may take up "+string.Join(", ",allowed)+" again"));
                }
            }

            JObject Preview(int lg,int step,JObject odds,double[] votes)
            {
                string field=(string)constants["MIRROR"][lg];
                bool mirrored=nat[field]!=null;
                int now=mirrored?(int)At(nat[field],n):Current(lg);
                var lines=new JArray();
                var output=new JObject { ["group"]=NativePolitics.LawKeys[lg],["step"]=step,
                    ["now"]=mirrored?new JValue(now):JValue.CreateNull(),["lines"]=lines };
                if(mirrored&&step==now)return output;
                double? security=null;
                double Sec()=>security??=Security();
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
                        double level=Sec();
                        var scratch=new ReliefScratch();
                        var a=Relief(now,level,scratch);
                        var b=Relief(step,step>0?Math.Max(1,level):0,scratch);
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
                        var fiscalLevel=state["fiscal"]["level"];
                        var cuts=new List<string>(8);
                        for(int i=0;i<8;i++)
                            if(At(fiscalLevel,n*18+i)>cap+1e-9)cuts.Add(((string)ui["lines"][i]).Replace('_',' '));
                        lines.Add(cuts.Count==0?Line("treasury","info",$"Budget lines may run up to {Count(cap*100)}% of need"):
                            Line("treasury","warn",$"{cuts.Count} budget line{(cuts.Count>1?"s":"")} above {Count(cap*100)}% would be cut to it ({string.Join(", ",cuts)})"));
                        break;
                }
                MethodChanges(lg,now,step,lines);
                if(lg==4||lg==6)
                {
                    double Floor(int h,int r)
                    {
                        double workplace=h>0?Math.Max(1,Math.Min(5,(double?)state["workplace"]?["size"]?[n]??0)):0;
                        double welfare=r>0?Math.Max(1,Sec()):0;
                        double x=workplace*(double)ui["minimum"][h]+welfare*(double)constants["WAGE_TARGET"]["RELIEF"][r];
                        return x>0?1+x:0;
                    }
                    double before=Floor(Current(4),Current(6)),after=Floor(lg==4?step:Current(4),lg==6?step:Current(6));
                    double price=0;
                    if(mine.Length>0)
                    {
                        double sum=0;
                        JToken basic=null;
                        foreach(int s in mine)sum+=At(basic??=state["households"]["basicCost"],s);
                        price=sum/mine.Length;
                    }
                    if(before!=after)lines.Add(Cash("coin",after>before?"warn":"info",after>0?
                        $"Wage floor: {One(after)}× the Basic basket in every works (Servants and Cottagers not covered)":"No wage floor",
                        after*price,"a worker a week, at this week’s basket (average of your states)",before*price));
                }
                double net=0;
                bool anyDelta=false;
                foreach(var x in lines)
                {
                    var d=x["delta"];
                    if(d==null)continue;
                    net+=(double)d;
                    anyDelta=true;
                }
                output["net"]=anyDelta?new JValue(net):JValue.CreateNull();
                var enact=new JObject();
                foreach(string key in EnactKeys)enact[key]=odds[key];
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
```