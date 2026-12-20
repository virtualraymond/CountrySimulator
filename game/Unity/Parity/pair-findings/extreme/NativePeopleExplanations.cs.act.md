# NativePeopleExplanations.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePeopleExplanations.cs`
- JavaScript reference: `core/people.js`
- Model: claude-opus-5-5 (high effort); 21451 tokens in, 40936 out, about $0.90
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

All estimates are unmeasured and ranked largest first. This code builds explanation views on demand. Each call is dominated by `JToken` reads through `Get`, LINQ pipelines and the closures they capture, so the gains are constant factors per call rather than asymptotic ones.

1. **Allocations / hot-path restructuring: LINQ pipelines replaced by loops and one stable sort.** Applies to `pop`, `literacy`, `vital`, `egap`, `jobless`, `needs`, the private-`wage` path and migration routes. Every `Select/Where/OrderByDescending/Sum/Take/Skip/ToArray` pipeline is now a plain loop feeding a `PeopleRank[]` buffer. The buffer is sorted once with `Array.Sort` using a total-order comparer (`double.CompareTo` descending, ties broken by original position), which gives exactly the same stable order as `OrderByDescending`. This removes heap closures, enumerators, iterator and tuple objects, and per-element delegate calls. Sums still run sequentially from `0` in the original order. Estimate: 2–4× for these branches (unmeasured).
2. **Algorithmic / hoisting: national literacy fused into one pass, state literacy reads heads once.** National literacy previously read each `heads` cell twice (once for `h`, once for `r`); both sums are now fused into one pass. State literacy reads `heads` once into a buffer instead of twice. This halves the `JToken` lookups. Estimate: about 1.8× for `literacy` (unmeasured).
3. **Hoisting: population-switch check cached.** `PeopleLit` re-evaluated `Scalar.OptionalFlag(w["pop"]?["on"])` (two JSON lookups plus parsing) on every call inside nested loops. A local `Lit` now caches that flag lazily, once per call; it is first evaluated at the same point it was before. Estimate: about 1.3× for literacy and needs paths (unmeasured).
4. **Hoisting in the buildings scan (private wage).** `NativeData.Tables(t)` is hoisted out of the per-building loop. `Employment.Count(emp)` is hoisted out of the per-job loop and still skipped when there are no jobs. `bd["wage"]` is parsed lazily, once per building, at the same point it was first read before. Estimate: 1.2–1.5× for that branch (unmeasured).
5. **Allocations: no deep clones of output arrays.** `new JArray(parts.Take(12))` and `new JArray(parts.OrderByDescending(...))` deep-cloned tokens that already had a parent.
   - `fed` now adds at most 12 lines directly to its output array.
   - National `jobless` sorts unparented lines and then adds them.
   - The JSON produced is identical.
   - Estimate: 1.2–1.5× for those branches (unmeasured).
6. **Hoisting (`mix`).** `needs["nSlots"]` and `dims.nGoods` were parsed per item; they are now cached lazily, at the same first evaluation point. The share sum is a loop. The need-name lookup uses a non-LINQ first-match scan. Estimate: about 1.3× for `mix` (unmeasured).
7. **Allocations (migration).** The `GroupBy` and `Where` chain is replaced by a `Dictionary<string,int>` plus lists. This keeps first-seen key order and in-order sums. `Place` uses the same first-match scan. Estimate: 1.2–1.5× for that branch (unmeasured).
8. **Allocations, minor.**
   - `PeopleTax` amount tables are `static readonly` instead of allocated per call.
   - The `words` array is static.
   - `BASKET_WL` is counted with a loop instead of LINQ `Count`.
   - The nation's state list is built with a plain loop.
   - Estimate: under 1.1× (unmeasured).

## Risks

- **`NativeData.Tables(t)` hoisting** assumes the call is a pure lookup (it is already called repeatedly with the same argument). Results are unchanged if it returns equivalent tables.
- **`fed` skips building lines beyond the 12th.** It no longer calls `Info(...)` for lines that were always dropped. This assumes `Info` has no side effects; every value that feeds the totals is still computed.
- **Read ordering.** `lab` and `tot` in `jobless` are now read in one interleaved loop. `heads` is cached in `literacy`. Both rely on `Get`/`Heads` being pure reads, which they are within a view call; no floating-point order changes.
- **Larger gains need changes in other files.** An order-of-magnitude improvement would mean replacing string-keyed `Get(JToken, field, i)` with typed `double[]` views exposed by `NativeWorld` (heads, `foodFill`, `month`, `supply`, `employed`). That changes shared helpers, so it is left out.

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
        struct PeopleRank { public int I; public double K, A, B; public int O; }

        sealed class PeopleRankDesc : IComparer<PeopleRank>
        {
            internal static readonly PeopleRankDesc Instance = new PeopleRankDesc();
            public int Compare(PeopleRank x, PeopleRank y)
            {
                int c = y.K.CompareTo(x.K);
                return c != 0 ? c : x.O.CompareTo(y.O);
            }
        }

        // Stable descending sort (identical order to OrderByDescending with the default double comparer).
        static void PeopleSortDesc(PeopleRank[] a, int count)
        {
            if (count > 1) Array.Sort(a, 0, count, PeopleRankDesc.Instance);
        }

        static readonly string[] PeopleWords = { "Subsistence", "Basic", "Comfortable", "Prosperous" };

        static JToken PeopleFindById(JToken rows, string key)
        {
            if (rows == null) return null;
            foreach (var r in (IEnumerable<JToken>)rows)
                if (Scalar.Text(r["id"]) == key) return r;
            return null;
        }

        static JObject PeopleOptions(string unit,string link=null)
        {
            var o=new JObject{["unit"]=unit};
            if(link!=null)o["link"]=link;
            return o;
        }
        static JObject PeopleLink(string link)=>new JObject{["link"]=link};
        static JObject PeopleResidual(string key="other",string label="Other",string icon="info")=>
            new JObject{["key"]=key,["label"]=label,["icon"]=icon};
        static JObject PeopleEntry(string title,string icon,string unit,JToken value,bool sum,JArray lines,string hint,
            JArray links=null,JArray extra=null)
        {
            var e=new JObject{["title"]=title,["icon"]=icon,["unit"]=unit,["value"]=value,["sum"]=sum,["lines"]=lines};
            if(hint!=null)e["hint"]=hint;
            if(links!=null)e["links"]=links;
            if(extra!=null)
            {
                foreach(var line in extra) lines.Add(line);
                e["extraInfo"]=extra.Count;
            }
            return e;
        }
        static JObject PeopleSpark(string field,int s)=>new JObject{["field"]=field,["axis"]="S",["index"]=s};
        string PeopleId(string table,int i)=>Scalar.Text(Row(table,i)?["id"])??i.ToString();
        string PeopleName(string table,int i)=>Scalar.Text(Row(table,i)?["name"])??PeopleId(table,i);
        double PeopleSol(int g)=>Math.Max(0,Math.Min(99,Get(w["households"],"wl",g)+Get(w["health"],"solAdd",g)));
        double PeopleLit(int s,int g)=>Scalar.OptionalFlag(w["pop"]?["on"])==true?
            Get(w["pop"],"lit",g):Get(w["households"],"lit0",s,.3);

        partial void People(string kind,string[] args,string id,ref JObject entry)
        {
            if(!(kind is "pop" or "wage" or "realwage" or "jobless" or "moves" or "needs" or "literacy" or
                "fed" or "disease" or "rent" or "deaths" or "migration" or "mix" or "egap" or "vital")) return;
            var H=w["households"]; var P=w["pop"];var L=w["labour"];var lp=t["labourParams"];
            if((kind is "vital" or "deaths" or "migration" or "disease") && Scalar.OptionalFlag(P?["on"])!=true)
                throw new ArgumentException("explain: population (P4) is off in this game");
            if(kind=="pop" && H?["heads"]==null)
                throw new ArgumentException("explain pop: people are not tracked in this game");
            if(kind=="egap" && (H?["wl"]==null || H["wlE"]==null))
                throw new ArgumentException("explain: living levels (P10) are off in this game");
            if(kind=="needs" && (H?["heads"]==null || H["wl"]==null && H["level"]==null))
                throw new ArgumentException("explain needs: standard of living is not tracked in this game");
            int np=Scalar.Integer(lp["nP"]),ns=Scalar.Integer(w["dims"]["nStates"]);
            bool national=kind is "vital" or "egap" || ((kind is "pop" or "literacy" or "jobless") &&
                t["states"]["index"][args[0]]==null && t["nations"]["index"][args[0]]!=null);
            int s=national?-1:Idx("states",args[0]);
            int n=national?Idx("nations",args[0]):(int)Get(w["states"],"nation",s);
            string sid=PeopleId("states",s),sn=PeopleName("states",s),nid=PeopleId("nations",n),nn=PeopleName("nations",n);
            string Pid(int i)=>PeopleId("professions",i);
            string Pname(int i)=>PeopleName("professions",i);
            string Sid(int i)=>PeopleId("states",i);
            string Sname(int i)=>PeopleName("states",i);
            double Heads(int gg)=>Get(H,"heads",gg);
            double Month(int state,int col)=>Get(P,"month",9*state+col);
            int popOnState=0;
            bool PopOn()
            {
                if(popOnState==0) popOnState=Scalar.OptionalFlag(P?["on"])==true?1:2;
                return popOnState==1;
            }
            double Lit(int state,int group)=>PopOn()?Get(P,"lit",group):Get(H,"lit0",state,.3);
            int[] states;
            if(national)
            {
                var stTok=w["states"];
                var list=new List<int>();
                for(int i=0;i<ns;i++) if(Get(stTok,"nation",i)==n) list.Add(i);
                states=list.ToArray();
            }
            else states=new[]{s};
            int p=args.Length>1 && args[1]!="" && kind!="vital"?Idx("professions",args[1]):-1,g=s*np+p;
            var parts=new JArray();var extra=new JArray();
            if(kind=="pop")
            {
                int cnt=national?states.Length:np;
                var rk=new PeopleRank[Math.Max(0,cnt)];int m=0;
                for(int q=0;q<cnt;q++)
                {
                    int i=national?states[q]:q;
                    double h;
                    if(national){h=0;for(int j=0;j<np;j++)h+=Heads(i*np+j);}
                    else h=Heads(s*np+i);
                    if(h>0){rk[m]=new PeopleRank{I=i,K=h,O=m};m++;}
                }
                PeopleSortDesc(rk,m);
                double sum=0;
                for(int q=0;q<m;q++)
                {
                    int i=rk[q].I;double h=rk[q].K;
                    sum+=h;
                    parts.Add(national?
                        Line("s_"+Sid(i),Sname(i),"state",h,PeopleLink("pop:"+Sid(i))):
                        Line("p_"+Pid(i),Pname(i),"people",h,PeopleLink($"needs:{sid}:{Pid(i)}")));
                }
                entry=PeopleEntry("People of "+(national?nn:sn),"people","heads",sum,true,parts,
                    national?"Everyone living in your states (thousands). Each state opens its people by profession.":
                    "Everyone living here, by profession (thousands). Each opens that profession's standard of living.",
                    national?new JArray($"vital:{nid}:net"):new JArray("migration:"+sid,"jobless:"+sid));
                return;
            }
            if(kind=="literacy")
            {
                if(national)
                {
                    var rk=new PeopleRank[states.Length];int m=0;
                    for(int q=0;q<states.Length;q++)
                    {
                        int i=states[q];double h=0,r=0;
                        for(int j=0;j<np;j++){int k=i*np+j;double x=Heads(k);h+=x;r+=x*Lit(i,k);}
                        if(h>0){rk[m]=new PeopleRank{I=i,K=h,A=r,O=m};m++;}
                    }
                    PeopleSortDesc(rk,m);
                    double total=0,v=0;
                    for(int q=0;q<m;q++)total+=rk[q].K;
                    for(int q=0;q<m;q++)
                    {
                        int i=rk[q].I;double h=rk[q].K,r=rk[q].A;
                        double rate=r/h,c=h*rate/total;v+=c;
                        parts.Add(Line("s_"+Sid(i),$"{Sname(i)}: {Fixed(100*rate,rate<.1?1:0)}% read ({JsRound(100*h/total)}% of people)","book",c,PeopleLink("literacy:"+Sid(i))));
                    }
                    entry=PeopleEntry("Literacy in "+nn,"book","pct",v,true,parts,
                        "Share of your people who read: each state weighted by its people. Schools and universities raise it at each year end.");
                    return;
                }
                extra.Add(Info("school","Schools institution: law rate × institution size (literacy moves toward it)","book",
                    At(w["progress"]?["svc"]?["schoolRate"],s),PeopleOptions("pct")));
                extra.Add(Info("step","Each year-end literacy closes 5% of the gap to the school rate","calendar",null,new JObject{["word"]=true}));
                if(p>=0) entry=PeopleEntry($"Literacy: {Pname(p)} in {sn}","book","pct",PeopleLit(s,g),false,extra,null,new JArray("literacy:"+sid));
                else
                {
                    var hs=new double[Math.Max(0,np)];
                    double h=0,v=0;
                    for(int j=0;j<np;j++){hs[j]=Heads(s*np+j);h+=hs[j];}
                    for(int i=0;i<np;i++)
                    {
                        double x=hs[i];
                        if(x<=0 || h<=0) continue;
                        double c=x*Lit(s,s*np+i)/h; v+=c;
                        parts.Add(Line("p_"+Pid(i),$"{Pname(i)} ({JsRound(100*x/h)}% of people)","book",c,PeopleLink($"literacy:{sid}:{Pid(i)}")));
                    }
                    entry=PeopleEntry("Literacy in "+sn,"book","pct",v,true,Ledger(v,parts,PeopleResidual()),
                        "Share of people who read: each profession weighted by its people.",null,extra);
                }
                return;
            }
            if(kind=="vital")
            {
                string measure=(args.Length>1?args[1]:null)??"births";
                var (name,icon)=measure switch {
                    "births"=>("Births","people"),"deaths"=>("Deaths","cross"),"natural"=>("Natural growth","people"),
                    "net"=>("Net movement","migration"),_=>throw new ArgumentException("Unknown vital measure")
                };
                double total=0;
                for(int q=0;q<states.Length;q++)
                {
                    int i=states[q];double hs=0;
                    for(int j=0;j<np;j++)hs+=Heads(i*np+j);
                    total+=hs;
                }
                if(total<=0){entry=PeopleEntry(name+": "+nn,icon,"permille",null,false,parts,"No people counted yet.");return;}
                int mcode=measure=="births"?0:measure=="deaths"?1:measure=="natural"?2:3;
                double Count(int i)=>mcode switch{
                    0=>Month(i,0),1=>Month(i,1)+Month(i,2),2=>Month(i,0)-Month(i,1)-Month(i,2),
                    _=>Month(i,3)+Month(i,6)+Month(i,7)-Month(i,4)-Month(i,5)
                };
                int rc=states.Length;
                var rk=new PeopleRank[rc];
                for(int q=0;q<rc;q++)
                {
                    int i=states[q];double v=Count(i)*12/total*1000;
                    rk[q]=new PeopleRank{I=i,K=Math.Abs(v),A=v,O=q};
                }
                PeopleSortDesc(rk,rc);
                for(int q=0;q<rc && q<8;q++)
                {
                    int i=rk[q].I;
                    parts.Add(Line("s_"+Sid(i),Sname(i),"state",rk[q].A,mcode==0?null:
                        PeopleLink((mcode==3?"migration:":"deaths:")+Sid(i))));
                }
                if(rc>8)
                {
                    double rest=0;
                    for(int q=8;q<rc;q++)rest+=rk[q].A;
                    parts.Add(Line("rest",$"{rc-8} more states","state",rest));
                }
                double value=0;
                for(int q=0;q<rc;q++)value+=rk[q].A;
                entry=PeopleEntry(name+": "+nn,icon,"permille",value,true,Ledger(value,parts,PeopleResidual("rounding","Rounding")),
                    "Last month, per 1,000 people a year: each state adds its own month against the whole nation's people.");
                return;
            }
            if(kind=="egap")
            {
                var rk=new PeopleRank[states.Length];int m=0;
                for(int q=0;q<states.Length;q++)
                {
                    int i=states[q];
                    double rh=Heads(i*np+p),rv=PeopleSol(i*np+p),re=Get(H,"wlE",i*np+p);
                    if(rh>0){rk[m]=new PeopleRank{I=i,K=rh,A=rv,B=re,O=m};m++;}
                }
                double h=0;
                for(int q=0;q<m;q++)h+=rk[q].K;
                double v=0,e=0;
                if(h>0){double sv2=0;for(int q=0;q<m;q++)sv2+=rk[q].K*rk[q].A;v=sv2/h;}
                if(h>0){double se=0;for(int q=0;q<m;q++)se+=rk[q].K*rk[q].B;e=se/h;}
                parts.Add(Line("wl","Living level (people-weighted)","basket",v));
                parts.Add(Line("expect","What an employed worker expects","worker",-e));
                var top=new PeopleRank[m];int tc=0;
                for(int q=0;q<m;q++) if(rk[q].K>=.05){var r=rk[q];r.O=tc;top[tc++]=r;}
                PeopleSortDesc(top,tc);
                for(int q=0;q<tc && q<8;q++)
                {
                    var row=top[q];
                    string k=row.K<10?Fixed(row.K,1):JsRound(row.K).ToString(CultureInfo.InvariantCulture);
                    extra.Add(Info("s_"+Sid(row.I),$"{Sname(row.I)}: gap ({k}k people)","state",row.A-row.B,PeopleOptions("qty",$"needs:{Sid(row.I)}:{Pid(p)}")));
                }
                entry=PeopleEntry($"Gap to Expected Standard of Living: {Pname(p)}, {nn}","worker","qty",v-e,true,
                    Ledger(v-e,parts,PeopleResidual("rounding","Rounding")),v-e<0?
                    "Below zero: they live worse than their memory of work says they should.":"At or above what they expect.",null,extra);
                return;
            }
            if(kind=="jobless")
            {
                double lab=0,tot=0;
                for(int q=0;q<states.Length;q++){int i=states[q];lab+=Get(H,"labour",i);tot+=Get(H,"jobless",i);}
                var WP=lp["WP"];
                var jl=national?new List<JToken>():null;
                for(int i=0;i<np;i++)
                {
                    if(!Scalar.Flag(WP[i]))continue;
                    double v=0;
                    for(int q=0;q<states.Length;q++)
                    {
                        int j=states[q];
                        v+=Math.Max(0,Get(L,"supply",j*np+i)-Get(H,"employed",j*np+i)-Get(H,"onPlot",j*np+i));
                    }
                    if(national?v>=.005:v>0)
                    {
                        if(national)jl.Add(Line("p_"+Pid(i),Pname(i),"worker",v));
                        else parts.Add(Line("p_"+Pid(i),Pname(i),"worker",v));
                    }
                }
                if(national)
                {
                    int c=jl.Count;
                    var rk=new PeopleRank[c];
                    for(int q=0;q<c;q++)rk[q]=new PeopleRank{I=q,K=Scalar.Real(jl[q]["value"]),O=q};
                    PeopleSortDesc(rk,c);
                    for(int q=0;q<c;q++)parts.Add(jl[rk[q].I]);
                }
                extra.Add(Info("labour","Workers (thousands of workers)","people",lab,PeopleOptions("qty")));
                extra.Add(Info("rate","Unemployed share","worker",lab>0?tot/lab:0,PeopleOptions("pct")));
                string plots=H["onPlotS"]!=null?"plots:"+(national?nid:sid):null;
                if(plots!=null)
                {
                    double onPlotS=0;
                    for(int q=0;q<states.Length;q++)onPlotS+=Get(H,"onPlotS",states[q]);
                    extra.Add(Info("plots","In Subsistence Farming (at work, not counted)","plot",onPlotS,PeopleOptions("qty",plots)));
                }
                var fiscal=w["fiscal"] as JObject;
                if(national)
                {
                    if(fiscal?["works"]!=null)extra.Add(Info("works","Works programme: "+(Get(fiscal,"works",n)>0?"running":"off"),
                        "shovel-rail",null,new JObject{["word"]=true}));
                    int sc=states.Length;
                    var rk=new PeopleRank[sc];
                    for(int q=0;q<sc;q++)rk[q]=new PeopleRank{I=states[q],K=Get(H,"jobless",states[q]),O=q};
                    PeopleSortDesc(rk,sc);
                    for(int q=0;q<sc && q<5;q++)
                    {
                        int i=rk[q].I;
                        extra.Add(Info("s_"+Sid(i),"In "+Sname(i),"state",rk[q].K,PeopleOptions("qty","jobless:"+Sid(i))));
                    }
                }
                else if(fiscal?["jobs"]!=null)extra.Add(Info("works","Works programme construction workers wanted here","shovel-rail",Get(fiscal,"jobs",s),PeopleOptions("qty")));
                entry=PeopleEntry("Unemployed in "+(national?nn:sn),"worker","qty",tot,true,Ledger(tot,parts,PeopleResidual()),
                    national?"Thousands of workers of a wage profession with no job and no place in subsistence farming this week, by profession; each state below opens its own.":
                    "Workers of a wage profession with no job and no place in subsistence farming this week.",
                    national?new JArray(fiscal!=null?"works:"+nid:null,plots):new JArray($"wage:{sid}:{Pid(Scalar.Integer(lp["generic"]))}",plots,"unrest:"+sid),extra);
                if(!national)entry["spark"]=PeopleSpark("jobless",s);
                return;
            }
            if(kind=="rent")
            {
                var meta=t["populationMeta"];
                int k=Scalar.Integer(meta["lodging"]);
                if(k<0){entry=PeopleEntry("Rent in "+sn,"coin","money",null,false,parts,"This map has no Lodging service: no rent is paid.");return;}
                double price=Get(w["services"],"price",s*Scalar.Integer(meta["nK"])+k);
                string link=$"sprice:{sid}:lodging";
                parts.Add(Info("price","Lodging price (a place a month)","coin",price,PeopleOptions("money",link)));
                if(PopOn())
                {
                    parts.Add(Info("places","Places in lodging houses","state",Get(P,"places",s),PeopleOptions("qty")));
                    double city=0;
                    for(int i=0;i<np;i++)city+=Get(P,"city",s*np+i);
                    parts.Add(Info("city","City people (thousands)","people",city,PeopleOptions("qty")));
                    parts.Add(Info("avg","Rent remembered (slow average)","timer",Get(P,"rentAvg",s),PeopleOptions("money")));
                    parts.Add(Info("cap","Rent cap (Housing law: rent control)","lock",Get(P,"rentCap",s)>0?At(P["rentCap"],s):null,PeopleOptions("money")));
                }
                entry=PeopleEntry("Rent in "+sn,"coin","money",price,false,parts,
                    "More lodging places (build Tenements here) lower it; more city people raise it. Rent control in the Housing law caps it.",new JArray(link,"disease:"+sid));
                return;
            }
            if(kind=="deaths")
            {
                double died=Month(s,1),epi=Month(s,2),rate=0,total=0;
                for(int i=0;i<np;i++)
                {
                    int k=s*np+i;
                    double x=Get(P,"n",k*3)+Get(P,"n",k*3+1)+Get(P,"n",k*3+2);
                    rate+=Get(P,"dRate",k)*x;total+=x;
                }
                parts.Add(Line("normal","Deaths (age, food, city life)","cross",died));
                extra.Add(Info("rate","Death rate a year per 1,000 (people-weighted)","cross",total>0?new JValue(rate/total):null,PeopleOptions("qty")));
                extra.Add(Info("births","Born last month","people",Month(s,0),PeopleOptions("qty")));
                foreach(var r in BlocInfo(n,"mortality"))extra.Add(r);
                entry=PeopleEntry("Deaths in "+sn+" last month","cross","qty",died+epi,true,
                    Ledger(died+epi,parts,PeopleResidual("epidemic","Died of epidemics","warning")),
                    "Hunger raises deaths up to 4 times; city slums add more; the Health System lowers them.",new JArray("fed:"+sid,"disease:"+sid),extra);
                return;
            }
            int step=(int)Get(w["nations"],"poorRelief",n);
            double size=Get(w["socsec"],"size",n,2),level=size<=0?0:Math.Max(1,Math.Min(5,size));
            if(kind=="fed")
            {
                int good=Scalar.Integer(t["stapleGood"]);
                string gid=good>=0?PeopleId("goods",good):null;
                double h=0,f=0,severe=0,starve=0,food=Get(w["health"],"food",n)+(step>0?level*(step==3?.03:.02):0);
                var fedLines=new JArray();
                for(int i=0;i<np;i++)
                {
                    int k=s*np+i;
                    double x=Heads(k);
                    if(x<=0)continue;
                    double fill=Get(H,"foodFill",k),security=Get(H,"fE",k,1)+food;
                    h+=x;f+=x*fill;
                    if(security<.4) starve+=x;
                    if(security<.2) severe+=x;
                    if(fedLines.Count<12)
                        fedLines.Add(Info("p_"+Pid(i),Pname(i)+": staple (own plot + bought) ÷ needed","grain",fill,PeopleOptions("pct")));
                }
                if(PopOn())
                {
                    if(h>0)
                    {
                        if(fedLines.Count<12)fedLines.Add(Info("starving","People starving (food security under 40%; famine at 35%)","warning",starve/h,PeopleOptions("pct")));
                        if(fedLines.Count<12)fedLines.Add(Info("severe","People severely starving (under 20%; famine at 15%)","warning",severe/h,PeopleOptions("pct")));
                    }
                    double famState=Get(P,"famState",s);
                    if(fedLines.Count<12)fedLines.Add(Info("famine","State in famine","warning",famState>0?1:0,PeopleOptions("qty")));
                }
                entry=PeopleEntry("Fed in "+sn,"grain","pct",h>0?f/h:good>=0?Get(w["markets"],"hhFill",s*Scalar.Integer(w["dims"]["nGoods"])+good):1,
                    false,fedLines,gid!=null?$"Pops' {gid}: share of their staple they ate this week, from their own plots or bought.":null,
                    gid!=null?new JArray($"price:{sid}:{gid}",$"ration:{sid}:{gid}"):null);
                entry["spark"]=PeopleSpark("fed",s);
                return;
            }
            if(kind=="mix")
            {
                var needs=lp["needs"];
                if(H["mix"]==null || !(needs?["list"] is JArray))throw new ArgumentException("explain mix: pop spending mixes are not tracked in this game");
                var moved=new List<string>();
                bool haveSlots=false,haveGoods=false;int nSlots=0,nGoods=0;
                var markets=w["markets"];
                foreach(var need in needs["list"])
                {
                    var items=(JArray)need["items"];
                    if(items.Count<2) continue;
                    string key=Scalar.Text(need["id"]);
                    string name=Scalar.Text(PeopleFindById(t["needs"]?["rows"],key)?["name"])??key.Replace('_',' ');
                    int ic=items.Count;
                    var shares=new double[ic];
                    for(int i=0;i<ic;i++)
                    {
                        if(!haveSlots){nSlots=Scalar.Integer(needs["nSlots"]);haveSlots=true;}
                        shares[i]=Get(H,"mix",s*nSlots+Scalar.Integer(items[i]["slot"]));
                    }
                    double total=0;
                    for(int i=0;i<ic;i++)total+=shares[i];
                    if(total==0)total=1;
                    for(int i=0;i<ic;i++)
                    {
                        var item=items[i];double share=shares[i]/total;
                        if(share<.005)continue;
                        bool good=Scalar.Text(item["kind"])=="good";
                        int j=Scalar.Integer(item["idx"]);
                        if(!haveGoods){nGoods=Scalar.Integer(w["dims"]["nGoods"]);haveGoods=true;}
                        int index=s*nGoods+j;
                        string key2=Scalar.Text(item["id"]);
                        var row=Row(good?"goods":"services",j);
                        string label=Scalar.Text(row?["name"])??key2;
                        double basis=good?Get(markets,"base",index,Scalar.OptionalReal(row?["basePrice"])??0):0;
                        double rel=basis>0?Get(markets,"price",index)/basis:0;
                        parts.Add(Info(key+":"+key2,name+": "+label+(basis>0?$" at {Fixed(rel,2)}× normal":""),
                            good?"g-"+key2:"coin",share,PeopleOptions("pct",good?$"price:{sid}:{key2}":null)));
                        if(i==0 && rel>1.3 && share<.7)moved.Add($"{label} at {Fixed(rel,1)}× normal: {JsRound((1-share)*100)}% of {name.ToLowerInvariant()} bought as other goods");
                    }
                }
                entry=PeopleEntry("What people buy: "+sn,"basket","pct",null,false,parts,(moved.Count>0?string.Join(". ",moved)+". ":"")+
                    "Each week households adjust spending shares toward weighted sell orders. Minimum shares can create demand for goods in short supply.");
                return;
            }
            if(kind is "moves" or "disease" or "migration")
            {
                int week=Scalar.Integer(w["week"]);
                var actor=new JObject{["id"]=sid};
                if(kind=="moves")
                {
                    var records=Journal?.Reasons(new[]{"profession"},week-13,20,actor)??new JArray();
                    foreach(var rec in records.Take(8))
                        parts.Add(Info("r"+parts.Count,$"wk {rec["week"]}: {rec["act"]} to {Scalar.Text(rec["target"]?["id"])??"?"}",
                            Scalar.Text(rec["act"])=="promote"?"up":"down",rec["amount"],PeopleOptions("qty")));
                    entry=PeopleEntry("Job moves in "+sn,"worker","qty",records.Count,false,parts,
                        records.Count>0?"People change profession at month ends when wages or openings differ.":"No profession moves recorded in the last 13 weeks.",
                        new JArray("jobless:"+sid));
                    return;
                }
                if(kind=="disease")
                {
                    double remaining=Get(P,"cholera",s);
                    parts.Add(Info("weeks","Cholera: weeks left of the outbreak","warning",remaining,PeopleOptions("weeks")));
                    parts.Add(Info("pressure","Disease pressure (0-100)","gauge",Get(P,"pressure",s),PeopleOptions("qty")));
                    parts.Add(Info("slum","Share of city people in slums (last month)","state",Month(s,8),PeopleOptions("pct")));
                    parts.Add(Info("epi","Died of epidemics last month","cross",Month(s,2),PeopleOptions("qty")));
                    var rec=Journal?.Reasons(new[]{"disease"},0,1,actor).FirstOrDefault();
                    foreach(var b in rec?["because"] as JArray??new JArray())
                        parts.Add(Info("b_"+b["factor"],$"Last outbreak (wk {rec["week"]}): {(Scalar.Text(b["factor"])).Replace('_',' ')}","info",b["value"],PeopleOptions("qty")));
                    entry=PeopleEntry("Disease in "+sn,"warning","weeks",remaining,false,new JArray(parts.Take(12)),
                        remaining>0?"Cholera is running here.":"No outbreak now.",new JArray("deaths:"+sid,"rent:"+sid));
                    return;
                }
                parts.Add(Line("in","Moved in from other states","migration",Month(s,3)));
                parts.Add(Line("out","Moved out to other states","migration",-Month(s,4)));
                parts.Add(Line("emig","Emigrated overseas","ship",-Month(s,5)));
                parts.Add(Line("immig","Immigrants from overseas","ship",Month(s,6)));
                double net=Month(s,3)-Month(s,4)-Month(s,5)+Month(s,6)+Month(s,7);
                var recs=Journal?.Reasons(new[]{"migrate"},week-5,200,actor)??new JArray();
                var arrivals=Journal?.Reasons(new[]{"migrate"},week-5,200,null,new JObject{["type"]="state",["id"]=sid},new[]{"move"})??new JArray();
                string Place(string table,string key)=>Scalar.Text(PeopleFindById(t[table]?["rows"],key)?["name"])??key;
                void AddRoutes(IEnumerable<JToken> records,string field,string prefix,string word,bool movesOnly)
                {
                    var index=new Dictionary<string,int>();
                    var keys=new List<string>();
                    var sums=new List<double>();
                    foreach(var x in records)
                    {
                        if(movesOnly && !(Scalar.Text(x["act"])=="move" && Scalar.Text(x["target"]?["type"])=="state"))continue;
                        if(!(Scalar.OptionalReal(x["amount"])>0 && Scalar.Text(x[field]?["id"])!=null))continue;
                        string gk=Scalar.Text(x[field]["id"]);
                        if(!index.TryGetValue(gk,out int at)){at=keys.Count;index.Add(gk,at);keys.Add(gk);sums.Add(0);}
                        sums[at]+=Scalar.Real(x["amount"]);
                    }
                    int rc=keys.Count;
                    var rk=new PeopleRank[rc];
                    for(int q=0;q<rc;q++)rk[q]=new PeopleRank{I=q,K=sums[q],O=q};
                    PeopleSortDesc(rk,rc);
                    int shown=0;
                    for(int q=0;q<rc && q<4;q++)
                    {
                        double v=rk[q].K;
                        if(!(v>=.005))continue;
                        string rkey=keys[rk[q].I];
                        extra.Add(Info(prefix+"_"+rkey,word+" "+Place("states",rkey),"migration",v,PeopleOptions("heads","migration:"+rkey)));
                        shown++;
                    }
                    double rest=0;
                    for(int q=shown;q<rc;q++)rest+=rk[q].K;
                    int left=rc-shown;
                    if(rest>=.005)extra.Add(Info(prefix+"_rest",$"{word} {left} other state"+(left==1?"":"s"),"migration",rest,PeopleOptions("heads")));
                }
                AddRoutes(arrivals,"actor","from","From",false);
                AddRoutes(recs,"target","to","To",true);
                foreach(var line in BlocInfo(n,"quota","attract","wide"))extra.Add(line);
                if(np*3<0)throw new ArgumentOutOfRangeException("count");
                double people=0;
                for(int i=s*np*3,end=s*np*3+np*3;i<end;i++)people+=Get(P,"n",i);
                if(people>0)
                {
                    double gone=Month(s,4)+Month(s,5),lim=MigrationLimits.MoveLimit(people,1,NativeBlocs.Fx(world,n,"quota"));
                    bool full=Get(P,"outNoted",s,1)<1;
                    extra.Add(Info("cap_limit",$"Moved out this month: {JsRound(gone*10)/10} of a limit of {JsRound(lim*10)/10}"+(full?" (limit reached)":""),
                        full?"warning":"timer",lim>0?gone/lim:0,PeopleOptions("pct")));
                }
                if(recs.FirstOrDefault() is JObject last)
                {
                    var target=last["target"];
                    string to=Scalar.Text(target?["type"]) switch{
                        "region"=>Place("overseas_regions",Scalar.Text(target["id"])),"state"=>Place("states",Scalar.Text(target["id"])),_=>null
                    };
                    int k=0;
                    foreach(var factor in last["because"] as JArray??new JArray())
                    {
                        string key=Scalar.Text(factor["factor"]);
                        string label=key switch{"gap"=>"how much better the move looked","p_home"=>"prospects at home",
                            "p_dest"=>"prospects there","cost_weeks"=>"cost of the move (weeks of pay)",_=>null};
                        if(label==null)continue;
                        string prefix=k==0?$"Last move (wk {last["week"]}"+(to!=null?", to "+to:"")+"): ":"… ";
                        extra.Add(Info("b_"+key,prefix+label,"info",factor["value"],PeopleOptions("qty")));
                        if(++k==4)break;
                    }
                }
                entry=PeopleEntry("Migration in "+sn+" last month","migration","heads",net,true,
                    Ledger(net,parts,PeopleResidual("returned","Returned from overseas","ship")),
                    "People move where prospects (wages and jobs, less the cost of the move) are better.",
                    new JArray("jobless:"+sid,"rent:"+sid),extra);
                return;
            }
            if(kind=="needs" && p<0)
            {
                double h=0,a=0;
                var rowLines=new List<JObject>();
                var rowHeads=new List<double>();
                bool hasWl=H["wl"]!=null;
                for(int j=0;j<np;j++)
                {
                    int k=s*np+j;
                    double x=Heads(k);
                    if(x<=.0005)continue;
                    double v=hasWl?PeopleSol(k):Get(H,"level",k);
                    h+=x;a+=x*v;
                    string name=Scalar.Text(Row("professions",j)?["name"])??"profession "+j;
                    rowHeads.Add(x);
                    rowLines.Add(Info("p:"+Pid(j),$"{name}: {Fixed(JsRound(x*1000),0)} people","level",v,PeopleOptions("qty",$"needs:{sid}:{Pid(j)}")));
                }
                int rc=rowLines.Count;
                var rk=new PeopleRank[rc];
                for(int q=0;q<rc;q++)rk[q]=new PeopleRank{I=q,K=rowHeads[q],O=q};
                PeopleSortDesc(rk,rc);
                var needLines=new JArray();
                for(int q=0;q<rc && q<11;q++)needLines.Add(rowLines[rk[q].I]);
                entry=PeopleEntry("Standard of Living: "+sn,"level","qty",h>0?new JValue(a/h):null,false,
                    needLines,
                    "Weighted by people. 25 = Subsistence, 50 = Basic, 74 = Comfortable, 99 = Prosperous. Open a profession for its Pop Needs and wage.",new JArray("mix:"+sid));
                return;
            }
            string suffix=sid+":"+Pid(p),who=Pname(p)+" in "+sn;
            double wage=Get(L,"wage",g);
            if(kind=="realwage")
            {
                double cpi=Get(H,"cpi",s);
                parts.Add(Info("wage","Going wage a week","coin",wage,PeopleOptions("money","wage:"+suffix)));
                parts.Add(Info("cpi","÷ cost of living (Basic Pop Needs now ÷ at base prices)","basket",cpi,PeopleOptions("ratio")));
                entry=PeopleEntry("Real wage: "+who,"coin","money",cpi>0?wage/cpi:0,false,parts,
                    "In base-price money: what the wage buys.",new JArray("wage:"+suffix,"needs:"+suffix));
                return;
            }
            int sv=Scalar.Integer(lp["sv"]),co=Scalar.Integer(lp["co"]);
            if(kind=="wage")
            {
                bool wp=Scalar.Flag(lp["WP"][p]),privateRate=Scalar.OptionalFlag(L["p10"])==true && wp && p!=sv && p!=co;
                double relief=step>0 && Get(L,"wp",p)>0?(.2+(step==3?.1:0))*level*Get(w["fiscal"],"wf",s):0;
                double floor=NativeLabour.LawWageFloor(world,s,p);
                int staple=Scalar.Integer(t["stapleGood"]),idx=s*Scalar.Integer(w["dims"]["nGoods"])+staple;
                double plot=staple<0?0:Get(L,"plotYield",s)*Get(w["states"],"fertility",s,1)*Get(w["mods"],"output",idx)*
                    Get(w["markets"],w["markets"]["pe"]!=null?"pe":"price",idx)*(1-NativeHouseholds.Dues(world,s));
                JArray lines,links;
                string hint;
                if(privateRate)
                {
                    var num=new Dictionary<string,double>();
                    double den=0;
                    var tbl=NativeData.Tables(t);
                    foreach(var bd in w["buildings"].OfType<JObject>())
                    {
                        string type=Scalar.Text(bd["type"]);
                        if(Scalar.Integer(bd["state"])!=s || !NativeLabour.IsActive(bd) || !(bd["emp"] is JArray emp) ||
                            Scalar.OptionalInteger(bd["ownerType"])==4 || Scalar.OptionalFlag(tbl.Find("buildings",type)?["public"])==true) continue;
                        var jobs=NativeLabour.Lines(world,bd);
                        int jc=jobs.Count;
                        int ec=jc>0?Employment.Count(emp):0;
                        bool haveBw=false;double bw=0;
                        for(int k=0;k<jc && k<ec;k++)
                        {
                            double x=Employment.At(emp,k);
                            if(x<=0 || Scalar.Integer(jobs[k]["p"])!=p)continue;
                            if(!haveBw){bw=Scalar.Real(bd["wage"]);haveBw=true;}
                            num.TryGetValue(type,out double value);
                            num[type]=value+x*bw*Scalar.Real(jobs[k]["lad"]);
                            den+=x;
                        }
                    }
                    int nc=num.Count;
                    var nk=new string[nc];var nv=new double[nc];int fill=0;
                    foreach(var kv in num){nk[fill]=kv.Key;nv[fill]=kv.Value;fill++;}
                    var rk=new PeopleRank[nc];
                    for(int q=0;q<nc;q++)rk[q]=new PeopleRank{I=q,K=nv[q],O=q};
                    PeopleSortDesc(rk,nc);
                    for(int q=0;q<nc && q<8;q++)
                    {
                        int i=rk[q].I;
                        parts.Add(Line("t_"+nk[i],
                            (Scalar.Text(tbl.Find("buildings",nk[i])?["name"])??nk[i])+" (share of the mean)","building",nv[i]/den));
                    }
                    if(nc>8)
                    {
                        double rest=0;
                        for(int q=8;q<nc;q++)rest+=nv[rk[q].I]/den;
                        parts.Add(Line("t_rest","Other building types","building",rest));
                    }
                    lines=Ledger(wage,parts,PeopleResidual("since",den>0?"Changed since the labour stage (closures, mothballs)":"Unchanged: no one of this profession employed"));
                    extra.Add(Info("employed","Employed in private buildings (thousands of workers)","worker",den,PeopleOptions("qty")));
                    extra.Add(Info("plot","Subsistence farming yields a worker (the outside option)","plot",Get(L,"plotWage",s,plot),PeopleOptions("money")));
                    links=new JArray("jobless:"+sid,"plots:"+sid,"needs:"+suffix);
                    hint="Each building sets its own wage from its margin, its reserve and its workers' wealth; this is their mean, weighted by staff.";
                }
                else
                {
                    double start=Get(L,"wageMonth",g),d=Get(L,"openProd",g),workers=wp?NativeLabour.Workers(world,s,p):0;
                    double target=d>0 && workers>0?Math.Min(2*wage,Math.Max(.5*wage,wage*(1+.5*(d-workers)/Math.Min(d,workers)))):workers>0?.5*wage:d>0?2*wage:wage;
                    parts.Add(Line("month_start","Wage at the start of the month","calendar",start));
                    lines=Ledger(wage,parts,PeopleResidual("this_month","Moved this month (vacancies vs job seekers, drift, floors)","trend"));
                    extra.Add(Info("openings","Vacancies this week (thousands of workers)","hard-hat",d));
                    extra.Add(Info("seekers","Workers of this profession (thousands of workers)","worker",workers));
                    extra.Add(Info("target","Where the market pulls it (target wage)","trend",wp?new JValue(target):null,PeopleOptions("money")));
                    extra.Add(Info("rise","Rises close 25% of the gap a week; falls at once","info",null,new JObject{["word"]=true}));
                    double va=Get(L,"va12",s);
                    extra.Add(Info("share12","Wages ÷ value added, 12 months (no raise at 90% or more)","coin",
                        Scalar.OptionalInteger(L["months"])>=1 && va>0?new JValue(Get(L,"wb12",s)/va):null,PeopleOptions("pct")));
                    double share=.75+((int)Get(w["nations"],"combination",n) switch{0=>-.05,2=>.05,_=>0})+(Get(w["nations"],"hours",n)==2?.03:0);
                    extra.Add(Info("share_target","Share the month-end drift steers to (laws)","scales",share,PeopleOptions("pct")));
                    extra.Add(Info("sticky","Sticky floor: 99% of the month-start wage","lock",.99*start,PeopleOptions("money")));
                    extra.Add(Info("plot_floor","Floor: what a Peasant plot yields","grain",co>=0 && p!=sv && Heads(s*np+co)>0?plot:0,PeopleOptions("money")));
                    links=new JArray("realwage:"+suffix,"jobless:"+sid,"needs:"+suffix);
                    hint=wp?"A wage reason is recorded on a 5% move.":"Not a wage profession: income comes from subsistence farming or ownership.";
                }
                extra.Add(Info("relief","Welfare tops income up to (not a wage floor)","life-ring",relief,PeopleOptions("money")));
                extra.Add(Info("law_floor","Floor: minimum wage or union rate (laws)","scales",floor,PeopleOptions("money")));
                entry=PeopleEntry("Going wage: "+who,"coin","money",wage,true,lines,hint,links,extra);
                return;
            }

            var tables=NativeData.Tables(t);
            var prices=HouseholdBudget.PricesFor(tables);
            var householdGroups=new HouseholdGroups(tables,prices);
            double heads=Heads(g),work=NativeLabour.Workers(world,s,p);
            bool wealth=H["wl"]!=null;
            int wl=(int)Get(H,"wl",g);
            string[] words=PeopleWords;
            if(wealth)
            {
                double plots=p==co?work-Get(L,"coOwnS",s):Get(H,"onPlot",g);
                double expected=householdGroups.ExpectedWl(p,PeopleLit(s,g),work>0?plots/work:0)+NativeHouseholds.PeopleTax(world,n,householdGroups.Strata[p]);
                parts.Add(Info("basket","Wealth level used for purchases","basket",wl,PeopleOptions("qty")));
                parts.Add(Info("expected","Expected level from class, literacy, subsistence work and taxes","level",expected,PeopleOptions("qty")));
                parts.Add(Info("rho","Level ÷ employers' target (2/3 of expected): raise at 0.9 or less, cut at 1.2 or more","scales",At(H["rho"],g),PeopleOptions("ratio")));
            }
            parts.Add(Info("income","Income a head this week","coin",heads>0?Get(H,"incomeLast",g)/heads:0,PeopleOptions("money")));
            parts.Add(Info("spend","Planned spending a head this week","basket",heads>0?Get(H,"spendPlan",g)/heads:0,PeopleOptions("money")));
            if(heads>0)
            {
                double supply=sv>=0?NativeLabour.Workers(world,s,sv):0;
                double eSv=supply>0?Math.Min(1,Get(H,"employed",s*np+sv)/supply):0;
                var q=householdGroups.GroupQ(p,(int)Get(H,"tier",s),heads,work,eSv,Scalar.OptionalFlag(P?["on"])==true?Get(P,"city",g):(double?)null);
                var c=NativeHouseholds.PeoplePrices(world,tables,prices,s).Costs(q,heads);
                if(c.Curve!=null && wealth)
                {
                    parts.Add(Info("package","Full weekly needs per person at expected prices","basket",c.Curve[wl]/heads,PeopleOptions("money")));
                    parts.Add(Info("marketShare","Share bought on the market","basket",q.Market,PeopleOptions("pct")));
                    if(wl<99)parts.Add(Info("next","Weekly cost per person at wealth "+(wl+1),"basket",c.Curve[wl+1]/heads,PeopleOptions("money")));
                }
                else for(int i=0;i<4;i++)parts.Add(Info("c"+i,words[i]+" Pop Needs a head (this week's prices)","basket",c[i]/heads,PeopleOptions("money")));
            }
            parts.Add(Info("food","Food fulfilled at home and through purchases","grain",Get(H,"foodFill",g),PeopleOptions("pct")));
            var related=new JArray("wage:"+suffix,"realwage:"+suffix,"fed:"+sid,"mix:"+sid);
            if(wealth)
            {
                double sol=PeopleSol(g);
                if(sol!=wl)parts.Add(Info("health","Health System effect on living standard","level",sol-wl,PeopleOptions("qty")));
                int reached=0;
                foreach(int x in lp["BASKET_WL"].Values<int>()) if(x<=wl) reached++;
                string at=prices.Packages!=null?"weekly needs follow the wealth level":reached>=4?"Prosperous":
                    reached>=1?words[reached-1]+" Pop Needs reached":"below the Subsistence Pop Needs";
                entry=PeopleEntry("Standard of Living: "+who,"level","qty",sol,false,parts,
                    $"Level {JsRound(sol)} of 99 (spending level {wl}): {at}. It climbs or falls a few levels a week as income covers the next level of Pop Needs or not.",related);
            }
            else
            {
                double lam=Get(H,"level",g);
                string word=lam>=4?"Prosperous and above":lam>=1?words[Math.Min(3,(int)lam)]+" reached":"Below Subsistence";
                entry=PeopleEntry("Living level: "+who,"basket","ratio",lam,false,parts,
                    word+". Level k + share of the way to the next level of Pop Needs (0 = nothing, 1 Subsistence, 2 Basic, 3 Comfortable, 4 Prosperous).",related);
            }
        }
    }

    public static partial class NativeHouseholds
    {
        static readonly double[] PeopleTaxUpper={-3,-1.5,0,3.5,7};
        static readonly double[] PeopleTaxMiddle={-2,-1d,0,2.5,5};
        static readonly double[] PeopleTaxLower={-1,-.5,0,1.5,3};

        internal static double PeopleTax(NativeWorld w,int n,string stratum)
        {
            int i=Pressure(w,n,Scalar.Integer(w.State["dims"]["nGoods"]));
            var amounts=stratum=="upper"?PeopleTaxUpper:stratum=="middle"?PeopleTaxMiddle:PeopleTaxLower;
            return i>=0 && i<5?amounts[i]:0;
        }

        internal static HouseholdPlan PeoplePrices(NativeWorld w,GameTables tables,HouseholdPrices needs,int s)
        {
            var m=w.State["markets"];var services=w.State["services"];
            var q=needs.StatePrices(s,Makeable(w,tables,needs),Values(w,w.State["households"]["mix"]),
                Values(w,m["pe"]??m["price"]),Values(w,services["pe"]??services["price"]),
                Values(w,m["base"]),Values(w,services["base"]),Values(w,w.State["labour"]["wage"]));
            var legacy=needs.Packages!=null?null:needs.List.Select(x=>Legacy[x.Id]?.ToObject<double[][]>()??Array.Empty<double[]>()).ToArray();
            return new HouseholdPlan(q.Pn,q.Psv,needs.Hps,Package.ToObject<double[]>(),needs.Packages,needs.Fine,legacy);
        }
    }
}
```