# ExplanationViewsMoney.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsMoney.cs`
- JavaScript reference: `worker/explain/money.js`
- Model: claude-opus-5-5 (high effort); 18611 tokens in, 15853 out, about $0.39
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

This is a UI explanation view that runs once per request, so the absolute savings are small. The ranking below is by relative gain on each path. All estimates are unmeasured.

1. **gdp: building totals and top-6** (algorithmic + allocations, ~2–4× on the gdp path, unmeasured)
   - The `Dictionary<int,double>` plus `OrderByDescending(...).Take(6)` is replaced by insertion-ordered parallel lists and a stable top-6 selection, O(6k).
   - The selection uses the same comparer as LINQ (`double.CompareTo`, so NaN sorts last) and breaks ties by insertion order, which is the same stable order.
   - Each state's nation is looked up once and cached in a small array, instead of a JToken `Get` per building.
   - `w["states"]` is read once.
2. **MoneyPrice: loop-invariant hoisting** (hot-path restructuring, ~1.5–2×, unmeasured)
   - `w["dims"]["nStates"]` is no longer re-read on every loop test.
   - `w["states"]` is hoisted.
   - `t["states"]["index"][capital]` is looked up once instead of twice.
   - `t["services"]==null` is computed once. Short-circuit order is kept, so `Row("goods",g)` is still only read when services are off.
3. **coming: loop-invariant hoisting** (hot-path restructuring, ~1.5–2×, unmeasured)
   - `nStates` (previously re-read each iteration), the `(int)nation` cast and `w["states"]` are hoisted.
   - `w["invest"]` and `w["flows"]` are read once.
4. **project: LINQ lambdas replaced by loops** (allocations, small constant factor, unmeasured)
   - Three `FirstOrDefault` lambdas, each with a closure and enumerator, become plain `foreach` loops.
   - They enumerate the same tokens in the same order with the same first-match semantics.
5. **Nation row read once** (hot-path, tiny, unmeasured)
   - `Row("nations",n)` was fetched twice to get id and name; it is now fetched once.

No data-layout change (typed arrays instead of JToken) is possible within this file. It would need `NativeWorld`, `Get` and `Row` to change; see Risks.

## Risks

- None for behaviour. All values, line order, floating-point addition order (`prior + x`, with first insertion `0 + x`), exceptions and their order are unchanged.
- The cached state→nation lookup assumes `Get` is a pure read, which it is everywhere it is used here. States with negative or very large indexes skip the cache and call `Get` directly.
- Bigger structural win, not done because it needs other files to change: replace JToken world fields (`states.nation`, `markets.demand/price/base`, building `acct`) with typed arrays in `NativeWorld`. This would give roughly 10× or more on the gdp and MoneyPrice loops.

```csharp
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
        const int StateCacheLimit=1<<16;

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
                var sites=w["sites"];
                JToken site=null;
                if(sites!=null)foreach(var s in sites)if((int?)s["id"]==k){site=s;break;}
                site??=At(sites,k);
                if(site==null)throw new ArgumentException("explain project: unknown site "+args[0]);
                var state=Row("states",(int)site["state"]);
                string sid=(string)state["id"],type=(string)site["type"];
                JToken rec=null;
                foreach(var r in MoneyHistory("invest",null,new[]{"build"},type))
                    if((string)r["where"]?["state"]==sid){rec=r;break;}
                Factors(rec);
                JToken ret=null;
                var because=rec?["because"];
                if(because!=null)foreach(var f in because)
                    if((string)f["factor"]=="expected_return"){ret=f["value"];break;}
                string label=(string)Row("buildings",(int?)t["buildings"]?["index"]?[type]??-1)?["name"]??type;
                entry=MoneyEntry(id,$"Project: {label} in {(string)state["name"]??sid}","crane","pct",ret,false,lines,rec!=null?
                    $"From the investors' decision in week {rec["week"]}.":(string)site["purpose"]=="state"?"Government Construction. The treasury pays for this project as work proceeds.":
                    "The decision record is older than this session (history is not saved).");
                return;
            }
            if(kind=="coming")
            {
                int g=Idx("goods",args[1]),ng=(int)w["dims"]["nGoods"];
                var invest=w["invest"];
                if(invest?["pipeline"]==null)throw new ArgumentException("explain coming: finance is off in this game");
                var flows=w["flows"];
                double pipe=0,made=0;
                string place;
                void Include(int s)
                {
                    pipe+=Get(invest,"pipeline",s*ng+g);
                    made+=Get(flows,"made",s*ng+g);
                }
                if(t["nations"]["index"][args[0]] is JToken nation)
                {
                    int nStates=(int)w["dims"]["nStates"];
                    if(nStates>0)
                    {
                        var statesTok=w["states"];
                        int nv=(int)nation;
                        for(int s=0;s<nStates;s++)if(Get(statesTok,"nation",s)==nv)Include(s);
                    }
                    place=(string)Row("nations",(int)nation)["name"]??args[0];
                }
                else
                {
                    int s=Idx("states",args[0]);
                    Include(s);
                    place=(string)Row("states",s)["name"]??args[0];
                }
                var goodRow=Row("goods",g);
                string gid=(string)goodRow["id"];
                double v=made>0?pipe/made:pipe>0?-1:0;
                Add("pipeline","Output a week being built","crane",pipe,null);
                Add("made","÷ output a week now","g-"+gid,made,null);
                Add("mark","Demand growth expected over a build","trend",.03,"pct");
                entry=MoneyEntry(id,$"Being built: {(string)Row("goods",g)["name"]??gid} in {place}","crane","pct",v,false,lines,
                    v==-1?"A new good here: none made yet.":v>.03?"More is coming than demand is expected to grow.":null);
                return;
            }
            int n=Idx("nations",args[0]),week=(int)w["week"];
            var nationRow=Row("nations",n);
            string nid=(string)nationRow["id"],name=(string)nationRow["name"]??nid;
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
                int baseIdx=n*12;
                for(int i=0;i<12;i++)loss+=Get(banks,"lossRing",baseIdx+i);
                Add("capital","Capital","bank",capital);
                Add("ratio","÷ loans (yardstick 8%)","bank",loans>0?(double?)(capital/loans):null,"pct");
                Add("min","Minimum: 1.6% of deposits","bank",.016*deposits);
                Add("bad","Bad loans, 12 months","broken-bank",loss);
                entry=MoneyEntry(id,"Banks of "+name,"bank","word",new[]{"failing","rebuilding","weak","stretched","sound"}[h],false,lines,null,"conf:"+nid);
                entry["cracks"]=4-h;
            }
            if(kind=="conf")
            {
                JToken rec=null;
                foreach(var r in MoneyHistory("bank",n,new[]{"phase","panic","calm"})){rec=r;break;}
                Add("conf","Confidence","gauge",B("conf"),null);
                Add("target","Where it is heading (target)","gauge",B("confTarget"),null);
                if(banks["profitRing"]!=null)
                {
                    double old=0,recent=0;
                    int baseIdx=n*36;
                    for(int i=0;i<36;i++){double x=Get(banks,"profitRing",baseIdx+i);if(i<33)old+=x;else recent+=x;}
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
                var flows=w["flows"];var trade=w["trade"];
                Add("reinvest","Dividends reinvested last week","coin",Get(flows,"divPool",n));
                Add("paid","Dividends paid to the owners' households last week","people",Get(flows,"divHH",n));
                Add("trade_in","Trade: sales of landed goods last week","ship",Get(trade,"weekIn",n));
                Add("trade_out","Trade: goods, freight and duties paid last week","ship",Get(trade,"weekOut",n));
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

                // per-state totals in first-seen order (same order a Dictionary without removals enumerates in)
                var statesTok=w["states"];
                var keys=new List<int>();
                var vals=new List<double>();
                var slotOf=new Dictionary<int,int>();
                sbyte[] match=Array.Empty<sbyte>();   // 0 unknown, 1 in nation, 2 not
                foreach(var b in w["buildings"])
                {
                    int s=(int)b["state"];
                    bool inNation;
                    if(s>=0&&s<StateCacheLimit)
                    {
                        if(s>=match.Length)Array.Resize(ref match,Math.Min(StateCacheLimit,Math.Max(s+1,match.Length*2)));
                        sbyte c=match[s];
                        if(c==0){c=Get(statesTok,"nation",s)==n?(sbyte)1:(sbyte)2;match[s]=c;}
                        inNation=c==1;
                    }
                    else inNation=Get(statesTok,"nation",s)==n;
                    if(!inNation||!(WeeklyAccount.View(b["acct"]) is JObject a))continue;
                    double add=(double)a["revenue"]-(double)a["inputs"];
                    if(slotOf.TryGetValue(s,out int si))vals[si]=vals[si]+add;
                    else{slotOf[s]=keys.Count;keys.Add(s);vals.Add(0d+add);}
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

                // stable descending top 6 (same as OrderByDescending(Value).Take(6): Comparer<double>.Default, ties by insertion order)
                int cnt=keys.Count,take=Math.Min(6,cnt);
                if(take>0)
                {
                    var used=new bool[cnt];
                    for(int rank=0;rank<take;rank++)
                    {
                        int best=-1;
                        for(int i=0;i<cnt;i++)
                        {
                            if(used[i])continue;
                            if(best<0||vals[i].CompareTo(vals[best])>0)best=i;
                        }
                        used[best]=true;
                        var state=Row("states",keys[best]);
                        string sid=(string)state["id"];
                        lines.Add(Info("s_"+sid,"This week in "+((string)state["name"]??sid),"state",vals[best],new JObject{["unit"]="money",["link"]="output:"+sid}));
                    }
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
            if(capital==null)return double.NaN;
            var csTok=t["states"]["index"][capital];
            if(csTok==null||m?["base"]==null)return double.NaN;
            int cs=(int)csTok,ng=(int)w["dims"]["nGoods"];
            var want=new double[ng];
            int nStates=(int)w["dims"]["nStates"];
            var statesTok=w["states"];
            for(int s=0;s<nStates;s++)if(Get(statesTok,"nation",s)==n)
            {
                int baseIdx=s*ng;
                for(int g=0;g<ng;g++)want[g]+=Get(m,"demand",baseIdx+g);
            }
            double cost=0,basis=0;
            bool noServices=t["services"]==null;
            int capBase=cs*ng;
            for(int g=0;g<ng;g++)
            {
                if(!(want[g]>0)||noServices && (string)Row("goods",g)["kind"] is "freight" or "service")continue;
                double price=Get(m,"price",capBase+g),initial=Get(m,"base",capBase+g);
                if(price<=0||initial<=0)continue;
                cost+=price*want[g];basis+=initial*want[g];
            }
            return basis>0?cost/basis:double.NaN;
        }
    }
}
```