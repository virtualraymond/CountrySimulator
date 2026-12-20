# ExplanationViewsMoneyBudget.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsMoneyBudget.cs`
- JavaScript reference: `worker/explain/budget.js`
- Model: claude-opus-5-5 (high effort); 15308 tokens in, 17349 out, about $0.41
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **`works`: the per-state rescan of every site becomes one pass with a bucket index.**
   - Area: algorithmic complexity.
   - The original re-enumerated the whole `w["sites"]` array once per state of the nation, doing JToken lookups each time. That is O(states × sites).
   - Now the first matching state handles its sites inline while walking the list once. Every other site is put into an ordered linked bucket keyed by its state (`head`/`tail`/`next` int arrays). Later states only visit their own sites. That is O(states + sites).
   - Per-state crew sums run in the same site order, so `live` and `count` are bit-identical. The first-state pass reproduces the original's cast order, so exceptions come in the same order too.
   - Estimated ~10–100× for `works` on large maps (unmeasured).

2. **`JObject.FromObject(new{...})` replaced by direct `JObject` construction.**
   - Area: allocations and reflection.
   - Applies to the spark, `bandBar` and the ledger's "other" template.
   - `FromObject` runs the full serializer pipeline (contract lookup, `JTokenWriter`, anonymous-type allocation). Direct construction produces the same property order and the same JValue types: string, long-backed integer, double.
   - Estimated ~5–20× for those objects; roughly 10–30% of entry build time for `balance` and `cashband` (unmeasured).

3. **The lazy `Enumerable.Range(...).Where(lambda)` becomes plain index loops.**
   - Area: allocations and hot-path restructuring.
   - The original allocated a closure, delegate and LINQ iterators. It also re-evaluated `w["states"]` on every predicate call, and again on each enumeration (`foreach` in `taxrate`/`works`, `Count()` in `mint`).
   - The loops interleave the `nation` check with the body exactly as the lazy enumerable did, so evaluation and exception order are unchanged.
   - Estimated ~1.5–3× on the state loops in `taxrate` and `mint` (unmeasured).

4. **Invariant token lookups hoisted out of the per-state loop in `taxrate`.**
   - Area: hot-path hoisting.
   - Covers `w["households"]` (looked up twice per state before) and `w["politics"]`.
   - Estimated ~1.2× for that loop (unmeasured).

5. **Per-call string and array building moved to static tables.**
   - Area: allocations.
   - `MoneyTax.Take(5).ToArray()` is now a static 5-element array.
   - Line keys (`"tax_"+…`, `"spend_"+…`) and income-band key/label strings are precomputed.
   - The `new[]{"lower","middle","upper"}` array allocated per call is now a static.
   - Estimated small, a few percent per call (unmeasured).

6. **`Row("nations",n)` is fetched once instead of twice.**
   - Area: hoisting; the lookup has no side effects.
   - Estimated small (unmeasured).

## Risks

- **`FromObject` → direct `JObject` (change 2):** this is identical under Newtonsoft defaults. It would only differ if the game installs a global `JsonConvert.DefaultSettings` with a naming strategy that changes lowercase one-word names, or with custom primitive converters. The original honoured such settings; the new code ignores them.
- **All other changes:** none. Values, accumulation order, output order and exception order are preserved. The up-front `nStates` read is kept, including the `ArgumentOutOfRangeException` from `Enumerable.Range` when the count is negative.

```csharp
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        static readonly string[] MoneyTax={"head","land","duty","profit","income","tariffs"};
        static readonly string[] MoneyTaxes={"Head tax","Land tax","Duties","Profit tax","Income tax","Tariffs"};
        static readonly string[] MoneySpend={"admin","education","health","police","subsidies","infra","state_works","relief","works","interest","repay","food_guarantee","export_subsidy","politics","buyout","bank_rescue","licences","embassies"};
        static readonly string[] MoneyExpenses={"Administration","Universities and trade schools","Health","Police","Subsidies","Infrastructure","Government Construction","Relief payments","Works programme","Interest on bonds","Debt repayment","Food guarantees","Subventions","Politics: campaigns, patronage, press, settlements","Nationalisation: compensation to private owners","Bank rescues","Patent licences","Embassies"};
        static readonly string[] MoneyIcons={"scroll","book","bandage","shield","coin","rail","building","life-ring","shovel-rail","scroll","scroll","grain","push-arrow","scroll","building","broken-bank","book","diplomacy"};
        static readonly string[] MoneyTaxRates={"head","land","duty","profit","income"};
        static readonly string[] MoneyTaxKeys={"tax_head","tax_land","tax_duty","tax_profit","tax_income","tax_tariffs"};
        static readonly string[] MoneySpendKeys={"spend_admin","spend_education","spend_health","spend_police","spend_subsidies","spend_infra","spend_state_works","spend_relief","spend_works","spend_interest","spend_repay","spend_food_guarantee","spend_export_subsidy","spend_politics","spend_buyout","spend_bank_rescue","spend_licences","spend_embassies"};
        static readonly string[] MoneyBandKeys={"band_lower","band_middle","band_upper"};
        static readonly string[] MoneyBandLabels={"Income band lower","Income band middle","Income band upper"};
        static JObject MoneyUnit(string unit="money")=>new JObject{["unit"]=unit};
        static JObject MoneyWord()=>new JObject{["word"]=true};
        static JObject MoneyLink(string link)=>new JObject{["link"]=link};
        static JObject MoneySpark(string field,int n)=>new JObject{["field"]=field,["axis"]="N",["index"]=n};
        static JObject MoneyEntry(string id,string title,string icon,string unit,JToken value,bool sum,JArray lines,string hint,params string[] links)
        {
            var obj=new JObject {["id"]=id,["title"]=title,["icon"]=icon,["unit"]=unit,["value"]=value,["sum"]=sum,["lines"]=lines,["links"]=new JArray(links)};
            if(hint!=null)obj["hint"]=hint;
            return obj;
        }

        // One works site checked against the filters (state already matched); adds its live crews. Same evaluation order as before.
        static bool MoneyWorksSite(JToken site,ref double crews)
        {
            if((bool?)site["done"]==true || (bool?)site["abandoned"]==true || (int?)site["ownerType"]!=4 || (string)site["purpose"]!="works")return false;
            crews+=Math.Min((double?)site["rate"]??20,Math.Max(0,(double)site["crewWeeks"]-(double)site["workDone"]));
            return true;
        }

        partial void Budget(string kind,string[] args,string id,ref JObject entry)
        {
            if(kind is not ("balance" or "revenue" or "outgo" or "cashband" or "taxrate" or "spend" or "works" or "mint"))return;
            int n=Idx("nations",args[0]);
            var N=w["nations"];var F=w["fiscal"];var flows=w["flows"];
            if(!(F is JObject)||flows["taxWeek"]==null)throw new InvalidOperationException("explain: the budget (P5) is off in this game");
            var row=Row("nations",n);
            string nid=(string)row["id"],name=(string)row["name"]??nid;
            string balance="balance:"+nid;
            double cash=Get(N,"treasury",n),v=0;
            var lines=new JArray();
            int nStates=(int)w["dims"]["nStates"];
            if(nStates<0)Enumerable.Range(0,nStates);
            void Add(string key,string label,string icon,JToken x,string unit="money")=>lines.Add(Info(key,label,icon,x,unit=="word"?MoneyWord():MoneyUnit(unit)));
            if(kind=="balance"||kind=="revenue"||kind=="outgo")
            {
                double booked=0;
                if(kind!="outgo")
                {
                    for(int i=0;i<6;i++)
                    {
                        double x=Get(flows,"taxWeek",n*6+i); v+=x;
                        if(x!=0)lines.Add(Line(MoneyTaxKeys[i],MoneyTaxes[i],i==5?"trade":"tax",x,i<5?MoneyLink("taxrate:"+nid+":"+MoneyTax[i]):null));
                    }
                    double levy=Get(flows,"levyWeek",n),mint=Get(flows,"mintWeek",n);
                    if(levy!=0){v+=levy;lines.Add(Line("levies","Stamp duties and licence fees","scroll",levy));}
                    if(mint!=0){v+=mint;lines.Add(Line("mint","Minting","coin",mint,MoneyLink("mint:"+nid)));}
                }
                if(kind!="revenue")for(int i=0;i<18;i++)
                {
                    double x=Get(flows,"spendWeek",n*18+i);
                    booked+=x;
                    if(kind=="balance")x=-x;
                    v+=x;
                    if(x!=0)lines.Add(Line(MoneySpendKeys[i],MoneyExpenses[i],MoneyIcons[i],x,MoneyLink("spend:"+nid+":"+MoneySpend[i])));
                }
                lines=Ledger(v,lines,new JObject{["key"]="other",["label"]="Other",["icon"]="info"});
                if(kind!="balance")
                {
                    entry=MoneyEntry(id,(kind=="revenue"?"Revenue":"Spending")+" this week: "+name,kind=="revenue"?"tax":"coin","money",v,true,lines,null,balance);
                    return;
                }
                int first=lines.Count;
                Add("treasury","Cash in the treasury now","treasury",cash);
                double loss=Get(flows,"treasuryDepositLoss",n),off=Get(flows,"treasuryOut",n)-booked;
                if(loss>0)Add("deposit_loss","Bank deposit loss outside spending","broken-bank",-loss);
                if(off>.005 && off>.005*booked)Add("off_lines","Also paid this week, not on a budget line","warning",-off);
                entry=MoneyEntry(id,"This week's budget: "+name,"treasury","money",v,true,lines,
                    v<0?"Deficit: bonds are sold to cover a treasury that runs short.":v>0?"Surplus: the treasury grows.":null,"cashband:"+nid,"debt:"+nid);
                entry["extraInfo"]=lines.Count-first;
                entry["spark"]=MoneySpark("treasury",n);
            }
            if(kind=="cashband")
            {
                double spend=0,factor=1;
                string src="this week";
                if(w["ai"] is JObject ai)
                {
                    for(int i=0;i<13;i++)spend+=Get(ai,"spendRing",n*13+i);
                    int weeks=(int?)ai["spendWeeks"]??13;
                    if(weeks>0&&weeks<13)spend*=13d/weeks;
                    spend=Math.Max(spend/13,Get(N,"revenueYear",n)/52*.5);
                    if(ai["override"]?["spend"] is JToken over && At(over,n) is JValue val && val.Type!=JTokenType.Null)spend=(double)val;
                    factor=(double)NativeAi.Dials(world,n)["B"];
                    src="mean of the last 13 weeks (at least half of revenue)";
                }
                else for(int i=0;i<18;i++)spend+=Get(flows,"spendWeek",n*18+i);
                double lo=13*spend*factor,hi=26*spend*factor;
                Add("weeks","Weeks of spending in hand","timer",spend>0?(double?)(cash/spend):null,"weeks");
                Add("spend",$"Spending a week ({src})","coin",spend);
                Add("factor","Band factor (archetype × the ruling group)","scales",factor,"ratio");
                Add("lo","Band low: 13 weeks × factor","treasury",lo);
                Add("hi","Band high: 26 weeks × factor","treasury",hi);
                var rec=MoneyHistory("ai",nid,new[]{"band","freeze"}).FirstOrDefault();
                if(rec!=null)Add("last",$"Treasury desk, wk {rec["week"]}: band {(string)rec["target"]?["id"]??"?"}","scroll",rec["amount"]);
                entry=MoneyEntry(id,"Treasury: "+name,"treasury","money",cash,false,lines,cash<lo?"Below the band: spending is held back and bonds are sold.":cash>hi?"Above the band: room to repay debt or cut taxes.":"Inside the band.",balance,"debt:"+nid);
                entry["bandBar"]=new JObject{["lo"]=lo,["hi"]=hi,["at"]=cash};
                entry["spark"]=MoneySpark("treasury",n);
            }
            if(kind is "taxrate" or "spend")
            {
                var list=kind=="taxrate"?MoneyTaxRates:MoneySpend;
                int k=int.TryParse(args[1],NumberStyles.None,CultureInfo.InvariantCulture,out int slot)?slot:Array.IndexOf(list,args[1]);
                if(k<0||k>=list.Length)throw new ArgumentException($"explain: unknown {(kind=="taxrate"?"tax":"budget line")} \"{args[1]}\" ({string.Join(", ",list)})");
                int i=n*list.Length+k;
                if(kind=="spend")
                {
                    if(k<=8)
                    {
                        Add("level","Slider level (share of need)","scales",Get(F,"level",i),"pct");
                        Add("cap","Most the Public spending law allows","lock",Get(N,"publicSpending",n) switch {1=>1.25,2=>1.5,_=>1},"pct");
                    }
                    Add("need","Need this week","scroll",Get(F,"need",i));
                    Add("total","Spent on it since the start","coin",Get(F,"spendTotal",i));
                    if(k==10)Add("pace","Repayment pace (share of debt a month)","timer",Get(F,"pace",n),"pct");
                    string hint=k switch {
                        7=>"Relief = level × need; need = the law's share of a Laborer wage × the unemployed.",
                        9=>"Coupons due on bonds: fixed (skipping them is default).",
                        15=>"Cash put into a failing bank when you choose the bailout: paid at once, ahead of the sliders.",
                        17=>"The weekly upkeep of every embassy you keep (Improve relations, Diplomacy): paid as it comes, ahead of the sliders.",
                        16=>"Patent licences bought from another nation (the seller books it as income): paid at once, ahead of the sliders.",
                        13=>"Law campaigns (a weekly cost while one runs), patronage, the press bureau's upkeep, lockout mediation and garrisons: paid as they come, ahead of the sliders.",
                        14=>"Compensation paid to private owners for nationalised building levels (Victoria 3 price by law): paid when you nationalise, ahead of the sliders.",
                        <=2=>"Covers the running deficit of public buildings; a level above 1 pays their staff a bonus.",_=>null};
                    entry=MoneyEntry(id,MoneyExpenses[k]+": "+name,MoneyIcons[k],"money",Get(flows,"spendWeek",i),false,lines,hint,balance);
                    if(k>=8)((JArray)entry["links"]).Add((k==8?"works:":"debt:")+nid);
                    return;
                }
                Add("on","Switched on","check",Get(F,"on",i)!=0?"yes":"no","word");
                if(k==2)
                {
                    int ng=(int)w["dims"]["nGoods"],count=0;
                    double total=0;
                    for(int g=0;g<ng;g++){double x=Get(F,"duty",n*ng+g);if(x>0){total+=x;count++;}}
                    Add("rate",$"Duty, mean over {count} goods","tax",count>0?total/count:0,"pct");
                }
                else if(k==4)
                {
                    for(int j=0;j<3;j++)
                        Add(MoneyBandKeys[j],MoneyBandLabels[j],"tax",Get(F,"band",n*3+j),"pct");
                }
                else Add("rate",k==1?"Per Peasant or Farmer worker per year":k==0?"A head a year (against a 28.8 Laborer year)":"Rate on month profit","tax",Get(F,"rate",i),k==3?"pct":"money");
                double heads=0,collected=0,on=Get(F,"onWeek",i);
                var statesTok=w["states"];var hh=w["households"];var pol=w["politics"];
                for(int s=0;s<nStates;s++)
                {
                    if(Get(statesTok,"nation",s)!=n)continue;
                    double a=Math.Max(0,Get(hh,"adults",s,Get(hh,"pop",s)));
                    heads+=a;collected+=a*Get(F,"collect",s)*Get(pol,"stateTaxMult",s,1);
                }
                double ramp=on<0?1:Math.Min(1,.6+.4*((int)w["week"]-on)/52);
                double eff=Math.Min(heads>0?collected/heads:.6,ramp)*(1-NativePublicFinance.WasteOf(world,n));
                Add("eff","Collected share of what is due (offices, ramp)","gauge",eff,"pct");
                Add("paid","Paid since the start","coin",Get(F,"revTotal",n*6+k));
                Add("due","Due since the start","scroll",Get(F,"baseTotal",n*6+k));
                entry=MoneyEntry(id,MoneyTaxes[k]+": "+name,"tax","money",Get(flows,"taxWeek",n*6+k),false,lines,
                    k==1?"Collected weekly from Peasants and Farmers. They are exempt from head tax.":k==0?"Peasants and Farmers are exempt.":k==3?"Paid at month ends on the month's profit.":"Uncollected tax stays with the taxpayer.",balance);
            }
            if(kind=="works")
            {
                double live=0,want=0;
                int count=0;
                var statesTok=w["states"];
                bool firstState=true;
                List<JToken> siteList=null;
                List<int> next=null;
                int[] head=null,tail=null;
                for(int s=0;s<nStates;s++)
                {
                    if(Get(statesTok,"nation",s)!=n)continue;
                    want+=Get(F,"jobs",s);
                    double crews=0;
                    if(firstState)
                    {
                        // One pass over all sites: this state's sites handled in order, every later state's sites bucketed in order.
                        firstState=false;
                        siteList=new List<JToken>();
                        next=new List<int>();
                        head=new int[nStates];
                        tail=new int[nStates];
                        for(int t=0;t<nStates;t++)head[t]=-1;
                        foreach(var site in w["sites"])
                        {
                            int st=(int)site["state"];
                            if(st==s)
                            {
                                if(MoneyWorksSite(site,ref crews))count++;
                            }
                            else if(st>s&&st<nStates)
                            {
                                int idx=siteList.Count;
                                siteList.Add(site);
                                next.Add(-1);
                                if(head[st]<0)head[st]=idx;else next[tail[st]]=idx;
                                tail[st]=idx;
                            }
                        }
                    }
                    else
                    {
                        for(int j=head[s];j>=0;j=next[j])
                            if(MoneyWorksSite(siteList[j],ref crews))count++;
                    }
                    live+=crews;
                }
                Add("on","Programme on","shovel-rail",Get(F,"works",n)!=0?"yes":"no","word");
                Add("avg3","Unemployed, mean of the last 3 months","worker",NativePublicFinance.AvgU(world,n,3),"pct");
                Add("rule","Advised on above 7%, off below 5.5%","info",null,"word");
                Add("want","Construction workers wanted (ramped 25% a month)","hard-hat",want,"qty");
                Add("live",$"Construction workers at work on {count} sites","crane",live,"qty");
                Add("issued","Works bonds sold since the start","scroll",Get(F,"worksIssued",n));
                Add("paid","Paid to works sites since the start","coin",Get(F,"worksPaid",n));
                entry=MoneyEntry(id,"Works programme: "+name,"shovel-rail","money",Get(flows,"spendWeek",n*18+8),false,lines,
                    "Paid at month ends from 20-year bonds; construction workers are hired from the unemployed.","jobless:"+nid,balance);
            }
            if(kind=="mint")
            {
                int count=0;
                var statesTok=w["states"];
                for(int s=0;s<nStates;s++)if(Get(statesTok,"nation",s)==n)count++;
                double floor=count*17.5,output=Math.Max(0,Get(N,"outputYear",n)),share=Math.Min(200000*.035,output/1000);
                bool use=share>floor;
                v=Get(flows,"mintWeek",n);
                lines.Add(Line(use?"share":"floor",use?"Output a year ÷ 1,000 (larger than the floor)":$"{count} states × £17.5",use?"gdp":"state",v));
                Add("floor",$"Floor: {count} states × £17.5 a week","state",floor);
                var extra=MoneyUnit();extra["link"]="gdp:"+nid;
                string annual=JsRound(output).ToString("N0",CultureInfo.InvariantCulture);
                lines.Add(Info("share",$"Output share: £{annual} a year ÷ 1,000"+(share>=200000*.035?" (capped)":""),"gdp",share,extra));
                entry=MoneyEntry(id,"Minting this week: "+name,"coin","money",v,true,lines,
                    "New money the treasury issues each week (no gold behind it): whichever is larger, the floor per state or the output share. It grows with the economy.",balance);
                entry["extraInfo"]=2;
            }
        }
    }
}
```