#if !UNITY_5_3_OR_NEWER
using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeCurrency
    {
        internal static double ExplainMean(NativeWorld world,int nation)=>Mean(world,nation);
        internal static JObject ExplainPremium(NativeWorld world,int nation)
        {
            var parts=new JObject();
            Premium(world,nation,0,parts);
            return parts;
        }
    }

    public static partial class NativeFinance
    {
        sealed partial class Book
        {
            public double PositiveCash(int n)
            {
                double positive=0;
                foreach(var h in Holders(n))positive+=Math.Max(0,Cash(h.type,h.id));
                return positive;
            }
        }
        internal static double ExplainCash(NativeWorld world,int n)=>new Book(world,null,null).PositiveCash(n);
    }

    public sealed partial class ExplanationViews
    {
        JArray MoneyHistory(string kind,JToken actor,string[] acts,string target=null)=>
            Journal?.Reasons(new[]{kind},limit:target==null?1:200,actor:actor==null?null:new JObject{["id"]=actor},
                target:target==null?null:new JObject{["id"]=target},acts:acts)??new JArray();

        partial void Money(string kind,string[] args,string id,ref JObject entry)
        {
            if(kind is not ("gdp" or "bond" or "debt" or "conf" or "phase" or "health" or "crisis" or "gold" or "coming" or "project" or "pool"))return;
            var lines=new JArray();
            void Add(string key,string label,string icon,JToken x,string unit="money")=>
                lines.Add(Info(key,label,icon,x,unit=="word"?MoneyWord():unit==null?null:MoneyUnit(unit)));
            void Factors(JToken record)
            {
                if(record?["because"] is JArray factors)foreach(var factor in factors)
                {
                    string key=(string)factor["factor"];
                    Add(key,key.Replace('_',' '),"info",factor["value"],null);
                }
            }
            if(kind=="project")
            {
                int k=int.Parse(args[0]);
                var site=w["sites"]?.FirstOrDefault(s=>(int?)s["id"]==k)??At(w["sites"],k);
                if(site==null)throw new ArgumentException("explain project: unknown site "+args[0]);
                var state=Row("states",(int)site["state"]);
                string sid=(string)state["id"],type=(string)site["type"];
                var rec=MoneyHistory("invest",null,new[]{"build"},type).FirstOrDefault(r=>(string)r["where"]?["state"]==sid);
                Factors(rec);
                var ret=rec?["because"]?.FirstOrDefault(f=>(string)f["factor"]=="expected_return")?["value"];
                string label=(string)Row("buildings",(int?)t["buildings"]?["index"]?[type]??-1)?["name"]??type;
                entry=MoneyEntry(id,$"Project: {label} in {(string)state["name"]??sid}","crane","pct",ret,false,lines,rec!=null?
                    $"From the investors' decision in week {rec["week"]}.":(string)site["purpose"]=="state"?"Government Construction. The treasury pays for this project as work proceeds.":
                    "The decision record is older than this session (history is not saved).");
                return;
            }
            if(kind=="coming")
            {
                int g=Idx("goods",args[1]),ng=(int)w["dims"]["nGoods"];
                if(w["invest"]?["pipeline"]==null)throw new ArgumentException("explain coming: finance is off in this game");
                double pipe=0,made=0;
                string place;
                void Include(int s)
                {
                    pipe+=Get(w["invest"],"pipeline",s*ng+g);
                    made+=Get(w["flows"],"made",s*ng+g);
                }
                if(t["nations"]["index"][args[0]] is JToken nation)
                {
                    for(int s=0;s<(int)w["dims"]["nStates"];s++)if(Get(w["states"],"nation",s)==(int)nation)Include(s);
                    place=(string)Row("nations",(int)nation)["name"]??args[0];
                }
                else
                {
                    int s=Idx("states",args[0]);
                    Include(s);
                    place=(string)Row("states",s)["name"]??args[0];
                }
                string gid=(string)Row("goods",g)["id"];
                double v=made>0?pipe/made:pipe>0?-1:0;
                Add("pipeline","Output a week being built","crane",pipe,null);
                Add("made","÷ output a week now","g-"+gid,made,null);
                Add("mark","Demand growth expected over a build","trend",.03,"pct");
                entry=MoneyEntry(id,$"Being built: {(string)Row("goods",g)["name"]??gid} in {place}","crane","pct",v,false,lines,
                    v==-1?"A new good here: none made yet.":v>.03?"More is coming than demand is expected to grow.":null);
                return;
            }
            int n=Idx("nations",args[0]),week=(int)w["week"];
            string nid=(string)Row("nations",n)["id"],name=(string)Row("nations",n)["name"]??nid;
            var banks=w["banks"];var nat=w["nations"];var central=w["central"] as JObject;
            if(kind is "phase" or "health" or "bond" or "conf" or "crisis" && !(banks is JObject))
                throw new ArgumentException("explain: finance is off in this game");
            double B(string key)=>Get(banks,key,n);
            double N(string key)=>Get(nat,key,n);
            double capital=B("capital"),deposits=B("deposits"),loans=B("loans"),output=N("outputYear");
            if(kind=="gold")
            {
                var net=At(nat["goldNet"],n);
                Add("net","Gold in from trade this week","gold",net);
                entry=MoneyEntry(id,"Gold: "+name,"gold","money",net,false,lines,"The 13-week metal ledger (mined, LOLR) needs a metal history: owed.");
                entry["pendingParts"]=true;
            }
            if(kind=="bond")
            {
                double rate=NativeFinance.BankRateOf(world,n),prem=N("premium"),mult=NativeCurrency.LoanRateMult(world,n);
                lines.Add(Line("bank_rate",Get(central,"on",n)!=0?"Bank rate":"Continent rate","bank",rate,MoneyLink("conf:"+nid)));
                foreach(var p in NativeCurrency.ExplainPremium(world,n).Properties())
                {
                    string key=p.Name.Substring(8);
                    var (label,icon)=key switch {
                        "base"=>("Base","coin"),"debt_level"=>("Debt level (against revenue)","treasury"),
                        "past_default"=>("Past defaults","broken-bank"),"low_conf"=>("Low confidence","gauge"),
                        "standard"=>("Monetary standard","gold"),"politics"=>("Politics (exchange approval)","ig"),
                        "debt_step"=>("Debt step (1 point per 0.1 × output above the credit limit: 0.5 × output + building reserves)","warning"),
                        _=>(key,"coin")};
                    lines.Add(Line(key,label,icon,(double)p.Value));
                }
                if(mult!=1)lines.Add(Line("law",$"Economic System law: loan interest {(mult<1?"−":"+")}{JsRound(Math.Abs(1-mult)*100)}%","scroll",(rate+prem)*(mult-1)));
                double value=(rate+prem)*mult;
                lines=Ledger(value,lines,JObject.FromObject(new{key="since_refresh",label="Change since the month-end refresh",icon="timer"}));
                entry=MoneyEntry(id,"Rate of a new bond: "+name,"scroll","pct",value,true,lines,null,"debt:"+nid);
            }
            if(kind=="debt")
            {
                double reserves=NativeCurrency.ExplainMean(world,n),lo=output>0?Bonds.CreditLimit(output,reserves)/output:.5;
                double? x=output>0?N("debt")/output:(double?)null;
                Add("debt","Debt (bonds outstanding)","scroll",N("debt"));
                Add("output","÷ yearly output","gdp",output);
                Add("reserves","Building reserves, mean of a year (raise the credit limit)","coin",reserves);
                entry=MoneyEntry(id,"Debt against output: "+name,"treasury","ratio",x,false,lines,
                    x==null?"No output recorded yet.":x>=.8?"Tax crisis risk.":x>=lo?"Bonds get dearer.":null,"bond:"+nid);
                entry["bandBar"]=JObject.FromObject(new{lo,hi=Math.Max(lo,.8),at=x});
                entry["spark"]=MoneySpark("debtRatio",n);
            }
            if(kind=="health")
            {
                int h=capital<0?0:B("freezeUntil")>week?1:capital<.016*deposits?2:capital<.08*loans||B("room")<0?3:4;
                double loss=0;
                for(int i=0;i<12;i++)loss+=Get(banks,"lossRing",n*12+i);
                Add("capital","Capital","bank",capital);
                Add("ratio","÷ loans (yardstick 8%)","bank",loans>0?(double?)(capital/loans):null,"pct");
                Add("min","Minimum: 1.6% of deposits","bank",.016*deposits);
                Add("bad","Bad loans, 12 months","broken-bank",loss);
                entry=MoneyEntry(id,"Banks of "+name,"bank","word",new[]{"failing","rebuilding","weak","stretched","sound"}[h],false,lines,null,"conf:"+nid);
                entry["cracks"]=4-h;
            }
            if(kind=="conf")
            {
                var rec=MoneyHistory("bank",n,new[]{"phase","panic","calm"}).FirstOrDefault();
                Add("conf","Confidence","gauge",B("conf"),null);
                Add("target","Where it is heading (target)","gauge",B("confTarget"),null);
                if(banks["profitRing"]!=null)
                {
                    double old=0,recent=0;
                    for(int i=0;i<36;i++){double x=Get(banks,"profitRing",n*36+i);if(i<33)old+=x;else recent+=x;}
                    double exp=old/33*3,sur=(recent-exp)/Math.Max(Math.Abs(exp),1);
                    double norm=Math.Max(capital,.08*(loans+B("foreign")+B("bondsHeld")+B("foreignBonds")));
                    Add("part_start","Target: starting level","gauge",60,null);
                    Add("part_profit","Target: bank profits against their trend","coin",100*sur,null);
                    Add("part_loss","Target: bad loans of the last 12 months","broken-bank",-300*B("loss12")/Math.Max(norm,1),null);
                    Add("part_politics","Target: politics (approvals, turmoil)","ig",Get(w["politics"],"confAdd",n),null);
                }
                Factors(rec);
                Add("bank_rate","Bank rate","bank",NativeFinance.BankRateOf(world,n),"pct");
                if(central?["rateRule"]!=null)Add("rule","Rule of thumb","bank",Get(central,"rateRule",n),"pct");
                if(B("panic")==0)Add("floor","Floor outside a Panic","gauge",20,null);
                double pw=Get(w["continent"]?["crisis"],"panicWeek",n,-1);
                if(pw>=0&&pw<=week)Add("since_panic","Weeks since its last Panic","timer",week-pw,"weeks");
                else Add("since_panic","No Panic since the game began","timer",null,"word");
                entry=MoneyEntry(id,"Credit confidence: "+name,"gauge","qty",B("conf"),false,lines,
                    "It moves toward the target each week. Bank profits above their trend raise the target; bad loans, unhappy groups and turmoil lower it. Below 40 and not rising means Depression.","phase:"+nid);
                entry["spark"]=MoneySpark("conf",n);
                entry["fromRecord"]=rec?["week"];
            }
            if(kind=="phase")
            {
                int ph=(int)B("phase"),head=(int?)central?["ringHead"]??0;
                string phase=ph>=0&&ph<5?new[]{"recovery","expansion","overheating","panic","depression"}[ph]:"?";
                double growth=CentralBank.LendGrowth(Get(central,"loansRing",13*n+head),Get(central,"loansRing",13*n+(head+1)%13));
                Add("rule","Panic while losses are high; Depression while confidence < 40 and not rising; Overheating when lending grows > 15% a year; Recovery after a Depression while growth < 5%; Expansion 5–15%","info",null,"word");
                Add("conf","Confidence","gauge",B("conf"),null);
                Add("growth","Lending growth over 12 months","trend",central==null?(double?)null:growth,"pct");
                entry=MoneyEntry(id,"Credit phase: "+name,"ph-"+phase,"word",phase,false,lines,phase switch {
                    "overheating"=>"Ends when lending grows less than 15% a year.",
                    "depression"=>"Ends when confidence is back above 40 or rising.",
                    "panic"=>"Lasts while bad loans stay high against normal capital.",
                    _=>"Lending growth above 15% a year turns it to Overheating; confidence below 40 and falling turns it to Depression."},"conf:"+nid);
            }
            if(kind=="crisis")
            {
                string card=args[1];
                if(card=="fail"||card=="bailout")
                {
                    bool bailout=card=="bailout";
                    double d=Math.Max(0,deposits),until=B("noFailUntil");
                    double need=capital<0&&week>=until?(.016*d-capital)/(1+.016):0;
                    double recap=Math.Min(need,Math.Min(Math.Max(0,N("ownersCash")),d));
                    double rescued=bailout?Math.Min(need-recap,Math.Min(Math.Max(0,N("treasury")),d-recap)):0;
                    double gap=need-recap-rescued,eligible=need>0?Math.Max(0,NativeFinance.ExplainCash(world,n)-recap-rescued):0;
                    double cut=Math.Min(gap,.30*Math.Min(d-recap-rescued,eligible)),share=eligible>0?cut/eligible:0;
                    double treasuryLoss=Math.Max(0,N("treasury")-rescued)*share,shortfall=(gap-cut)*1.016;
                    Add("recap","Private owners pay","coin",recap);
                    Add("rescue","Treasury bailout","treasury",rescued);
                    Add("loss","Treasury deposits lost","broken-bank",treasuryLoss);
                    Add("cut","All deposit losses","coin",cut);
                    Add("share","Share lost per holder","coin",share,"pct");
                    if(week<until)Add("protected","Weeks until another failure is possible","timer",until-week,"qty");
                    if(shortfall>0)Add("gap","Capital still needed","warning",shortfall);
                    entry=MoneyEntry(id,bailout?"Bail the banks out":"Let the banks fail",bailout?"treasury":"broken-bank","money",rescued+treasuryLoss,false,lines,null);
                    return;
                }
                double reserves=(B("gold")+B("silver")*((double?)w["continent"]?["bullion"]?["silverPrice"]??1/15.5))/Get(nat,"par",n,1);
                if(card=="lend")
                {
                    double need=CentralBank.LolrNeed(reserves,deposits,N("banking") switch{0=>0,1=>.15,_=>.25},capital);
                    Add("need","Reserves to 1.2 × the requirement","life-ring",need);
                    Add("held","Central bank gold","gold",Get(central,"gold",n));
                    entry=MoneyEntry(id,"Lend as last resort","life-ring","money",need,false,lines,null);
                }
                else if(card=="suspend_gold")
                {
                    Add("kept","Vault metal kept","gold",reserves);
                    entry=MoneyEntry(id,"Suspend gold payments","gold","money",reserves,false,lines,null);
                }
                else throw new ArgumentException($"explain crisis: unknown card \"{card}\" (fail, bailout, lend, suspend_gold)");
            }
            if(kind=="pool")
            {
                double cash=N("ownersCash"),pos=Math.Max(0,cash),mult=Get(w["politics"],"investMult",n,1);
                Add("cash","Cash the owners hold","money",cash);
                Add("build",mult<1?$"New buildings: up to {JsRound(mult*100)}% of it, best return first":"New buildings: all of it, best return first","crane",Math.Min(1,mult)*pos);
                Add("bonds","State bonds: up to 15% of it a month","scroll",.15*pos);
                Add("reinvest","Dividends reinvested last week","coin",Get(w["flows"],"divPool",n));
                Add("paid","Dividends paid to the owners' households last week","people",Get(w["flows"],"divHH",n));
                Add("trade_in","Trade: sales of landed goods last week","ship",Get(w["trade"],"weekIn",n));
                Add("trade_out","Trade: goods, freight and duties paid last week","ship",Get(w["trade"],"weekOut",n));
                entry=MoneyEntry(id,"Investment Pool: "+name,"money","money",cash,false,lines,
                    "The reinvested share of dividends and trade sales fill it; buildings, losing buildings' cover, bonds, its income tax and trade purchases draw it down. The rest of the dividends is the owners' own income.");
            }
            if(kind=="gdp")
            {
                double avg=N("outAvg");
                lines.Add(Line("avg","Value added a week, averaged over 13 weeks","gdp",avg));
                lines.Add(Line("scale","Times 52 weeks","calendar",output-avg));
                lines=Ledger(output,lines,JObject.FromObject(new{key="rounding",label="rounding",icon="info"}));
                int first=lines.Count;
                var totals=new Dictionary<int,double>();
                foreach(var b in w["buildings"])
                {
                    int s=(int)b["state"];
                    if(Get(w["states"],"nation",s)!=n||!(WeeklyAccount.View(b["acct"]) is JObject a))continue;
                    totals.TryGetValue(s,out double prior);
                    totals[s]=prior+((double)a["revenue"]-(double)a["inputs"]);
                }
                int slot=-1,age=0;
                if(output>0&&nat["wkQ"]!=null)for(int i=n*5;i<n*5+5;i++)
                {
                    int wk=(int)Get(nat,"wkQ",i),a=week-wk;
                    if(wk>=0&&a>=13&&a<=52&&a>age&&Get(nat,"gdpQ",i)>0){slot=i;age=a;}
                }
                if(slot<0)Add("growth","Growth a year: shows once a quarter has passed","trend",null,null);
                else
                {
                    double exp=52d/age,r=output/Get(nat,"gdpQ",slot),prior=Get(nat,"pxQ",slot);
                    double pr=prior>0?MoneyPrice(n)/prior:double.NaN;
                    bool known=pr>0&&!double.IsInfinity(pr);
                    Add("real",$"Growth a year, prices taken out (over {age} weeks)","trend",known?(double?)(Math.Pow(r/pr,exp)-1):null,"pct");
                    Add("nominal","Growth a year, in money","money",Math.Pow(r,exp)-1,"pct");
                    Add("prices","Prices over the same span, a year","market",known?(double?)(Math.Pow(pr,exp)-1):null,"pct");
                }
                foreach(var row in totals.OrderByDescending(x=>x.Value).Take(6))
                {
                    var state=Row("states",row.Key);
                    string sid=(string)state["id"];
                    lines.Add(Info("s_"+sid,"This week in "+((string)state["name"]??sid),"state",row.Value,new JObject{["unit"]="money",["link"]="output:"+sid}));
                }
                entry=MoneyEntry(id,"Output a year: "+name,"gdp","money",output,true,lines,
                    "Value added: what buildings sold less the goods they used up. subsistence farming and pops' own work are not in it.","debt:"+nid);
                entry["extraInfo"]=lines.Count-first;
                entry["spark"]=MoneySpark("outputYear",n);
            }
        }

        double MoneyPrice(int n)
        {
            string capital=(string)Row("nations",n)["capital"];
            var m=w["markets"];
            if(capital==null||t["states"]["index"][capital]==null||m?["base"]==null)return double.NaN;
            int cs=(int)t["states"]["index"][capital],ng=(int)w["dims"]["nGoods"];
            var want=new double[ng];
            for(int s=0;s<(int)w["dims"]["nStates"];s++)if(Get(w["states"],"nation",s)==n)
                for(int g=0;g<ng;g++)want[g]+=Get(m,"demand",s*ng+g);
            double cost=0,basis=0;
            for(int g=0;g<ng;g++)
            {
                if(!(want[g]>0)||t["services"]==null && (string)Row("goods",g)["kind"] is "freight" or "service")continue;
                double price=Get(m,"price",cs*ng+g),initial=Get(m,"base",cs*ng+g);
                if(price<=0||initial<=0)continue;
                cost+=price*want[g];basis+=initial*want[g];
            }
            return basis>0?cost/basis:double.NaN;
        }
    }
}
#endif
