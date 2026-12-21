# DiplomacyViewsCountries.cs (act)

- C# file: `Unity/Assets/Simulation/Native/DiplomacyViewsCountries.cs`
- JavaScript reference: `ui/screens/diplomacy.js`
- Model: claude-opus-5-5 (high effort); 29352 tokens in, 21529 out, about $0.55
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked by expected gain. All estimates are **unmeasured**.

1. **Bank-control bond index (algorithmic / hash lookup).**
   - **Before:** `Controls(a,b)||Controls(b,a)` rescanned the whole `credit.bonds` array, with four `JToken` lookups and casts per bond. That happened twice per nation, so the cost was O(N·B) per panel.
   - **After:** one pass builds a `HashSet<long>` of (issuer, holder) pairs where the holder is a bank and the face value is above 0. It is built lazily, only once some nation actually has `controls≠0`. The total becomes O(B+N).
   - **Exceptions stay the same:** if any bond field cast would throw, the index is dropped and the original per-call scan runs, so the same exceptions happen at the same point.
   - **Estimate:** roughly 10–50× on that part when banks hold control and there are many bonds. About 1.5–3× on the whole `Panel` in bond-heavy saves.
2. **Trade flows and top-3 (data layout / algorithmic).**
   - The `Dictionary<(int,bool),Dictionary<int,double>>` keyed by tuple is replaced by two partner-indexed arrays of per-good dictionaries.
   - `OrderByDescending().Take(3)` (a full sort plus an iterator chain) is replaced by a single-pass, stable top-3 selection. It uses `double.CompareTo`, so ties and NaN order exactly as LINQ's stable sort does.
   - **Estimate:** about 2–4× on `Top`, and fewer allocations.
3. **`Breakdown` allocations (allocations / closures).**
   - The `new[]{0,10,15,25}` array is now a static field.
   - The `Any` lambdas over `wars` and `commissions`, and the bonds closure, are now plain loops.
   - Null sources still throw `ArgumentNullException("source")`, as `Enumerable.Any` did.
   - **Estimate:** about 1.3–1.6× per `Breakdown` call.
4. **`Panel` LINQ removal (allocations).**
   - `output`, `ties`, `rank`, `Works` and `queued` are now built with direct loops instead of `Enumerable.Range`, `Select`, `Count` and `Where` with boxed doubles and closures.
   - **Estimate:** about 1.2–1.4× on per-nation row building.
5. **Route loop hoisting (hot-path).**
   - `route["avg"]` is read once instead of twice.
   - `state["markets"]["price"]` is resolved lazily once instead of per route; lazy means the same null-reference failure happens when the original would hit it.
   - Routes whose partner is out of range are skipped, since such partners are never queried.
   - **Estimate:** about 1.1–1.3× on the route loop.

## Risks

- **Bond index (change 1):** the `banks.controls` token and the index of `credit.bonds` are cached for the duration of one `Panel` call. This is identical as long as `Actions`, `Debts` and `recent`, which run between `Breakdown` calls, do not mutate `state["banks"]` or `state["credit"]["bonds"]`. They are view builders, so this is assumed. The two-argument-free `Breakdown(a,b,borders)` overload keeps the original uncached path.
- **Not done:** indexing the `memory`, `commissions` and `wars` lists by pair would remove another O(N·M) scan. It needs the semantics of `Pair` (another file) and changes to when malformed records throw, so it was left out.

```csharp
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeDiplomacy
    {
        static readonly int[] DvcAgreeBonus={0,10,15,25};

        sealed class DvcBondCache
        {
            public bool ControlsRead;
            public JToken Controls;
            public bool Built;
            public JArray Bonds;
            public HashSet<long> BankHeld;   // null: some bond would fail a cast; fall back to the exact scan
        }

        static long DvcPairKey(int issuer,int holder)=>((long)issuer<<32)|(uint)holder;

        static HashSet<long> DvcIndexBankBonds(JArray bonds)
        {
            var set=new HashSet<long>();
            try
            {
                foreach(var x in bonds)
                {
                    int issuer=(int)x["issuer"];
                    string holderType=(string)x["holderType"];
                    int holder=(int)x["holder"];
                    double face=(double)x["face"];
                    if(holderType=="bank" && face>0) set.Add(DvcPairKey(issuer,holder));
                }
            }
            catch(Exception){ return null; }
            return set;
        }

        static bool DvcScanBonds(JArray bonds,int n,int other)
        {
            foreach(var x in bonds)
                if((int)x["issuer"]==n && (string)x["holderType"]=="bank" && (int)x["holder"]==other && (double)x["face"]>0) return true;
            return false;
        }

        bool DvcControls(int n,int other,DvcBondCache cache)
        {
            if(cache==null)
            {
                if(!(Read(state["banks"]?["controls"],n)!=0)) return false;
                return DvcScanBonds(state["credit"]?["bonds"] as JArray??new JArray(),n,other);
            }
            if(!cache.ControlsRead){cache.Controls=state["banks"]?["controls"];cache.ControlsRead=true;}
            if(!(Read(cache.Controls,n)!=0)) return false;
            if(!cache.Built)
            {
                cache.Bonds=state["credit"]?["bonds"] as JArray??new JArray();
                cache.BankHeld=DvcIndexBankBonds(cache.Bonds);
                cache.Built=true;
            }
            if(cache.BankHeld!=null) return cache.BankHeld.Contains(DvcPairKey(n,other));
            return DvcScanBonds(cache.Bonds,n,other);
        }

        (double target,JArray rows) Breakdown(int a,int b,byte[] borders)=>Breakdown(a,b,borders,null);

        (double target,JArray rows) Breakdown(int a,int b,byte[] borders,DvcBondCache cache)
        {
            int i=a*N+b,h=(int)d["hegemon"];
            double trade=Math.Min(20,50*(Share(a,b)+Share(b,a))/2);
            double agree=DvcAgreeBonus[(int)D("agree",i)];
            double ally=Math.Max(D("ally",i),D("ally",b*N+a));
            double alliance=ally==2?30:ally==1?25:0;
            bool atWar=false;
            var wars=d["wars"];
            if(wars==null) throw new ArgumentNullException("source");
            foreach(var x in wars) if(Pair(x,a,b)){atWar=true;break;}
            double war=atWar?-20:0,embargo=Embargo(a,b)?-35:0;
            double goodwill=GoodwillOf(w,a,b),hegemon=h>=0 && a!=h && b!=h?10:0;
            bool inCommission=false;
            var comms=d["commissions"];
            if(comms==null) throw new ArgumentNullException("source");
            foreach(var c in comms) if((int)c["until"]>week && Pair(c,a,b,"debtor","creditor")){inCommission=true;break;}
            double commission=inCommission?-20:0;
            double target=trade+agree+alliance+(borders[i]!=0?-10:0)+war+embargo+hegemon+goodwill;
            if(DvcControls(a,b,cache)||DvcControls(b,a,cache)) target-=10;
            target+=commission;
            double memory=0;
            foreach(var m in d["memory"])
            {
                int age=week-(int)m["start"];
                if(!Pair(m,a,b) || age>=(int)m["fade"]) continue;
                double v=(double)m["value"]*(1-age/(double)m["fade"]);
                target+=v;memory+=v;
            }
            target=Math.Max(-100,Math.Min(100,target));
            double sum=0;
            var rows=new JArray();
            void Line(string key,string label,string icon,double amount)
            {
                sum+=amount;
                if(amount!=0) rows.Add(new JObject{["key"]=key,["label"]=label,["icon"]=icon,["v"]=amount});
            }
            Line("trade","Trade between them (12 months)","trade",trade);
            Line("agree","Agreement","scroll",agree);
            Line("ally","Guarantee or alliance","shield",alliance);
            Line("war","Tariff war","barred-gate",war);
            Line("embargo","Embargo","barred-gate",embargo);
            Line("goodwill","Improve relations (embassies, kept)","diplomacy",goodwill);
            Line("hegemon","Both wary of the leading power","crown",hegemon);
            Line("commission","Debt commission","scroll",commission);
            Line("memory","Remembered (defaults, forgiveness, war rounds)","scroll",memory);
            Line("border","Shared border, capital controls and the ±100 limit","state",target-sum);
            return (target,rows);
        }
        static double RoundJs(double x)=>Math.Floor(x)+(x-Math.Floor(x)>=.5?1:0);
        static string Drift(double now,double target)
        {
            if(Math.Abs(target-now)<1) return "steady";
            double r=RoundJs(target*10)/10;
            string value=r==0?"±0":(r>0?"+":"−")+ProgressText.Num(Math.Abs(r),r==Math.Truncate(r)?0:1);
            return (target>now?"rising to ":"falling to ")+value;
        }
        static int DvcCountGreater(double[] output,int i)
        {
            double oi=output[i];int n=0;
            for(int k=0;k<output.Length;k++) if(output[k]>oi) n++;
            return n;
        }
        internal JObject Panel(int me,Func<string,JArray> recent)
        {
            var ag=Agreements(me);var claims=ClaimView(me);var countries=new JArray();var groups=new JObject();
            string home=Id(me);
            var output=new double[N];
            if(N>0)
            {
                var outputYear=nations["outputYear"];
                for(int i=0;i<N;i++) output[i]=Read(outputYear,i);
            }
            double total=0;foreach(double v in output) total+=v;
            var borders=Borders(w);
            var buyFlows=new Dictionary<int,double>[N];
            var sellFlows=new Dictionary<int,double>[N];
            JToken price=null;bool havePrice=false;
            foreach(var route in NativeWorld.RouteView(state["trade"]?["routes"]) as JArray??new JArray())
            {
                if(Truth(route["blocked"])) continue;
                double? avg=(double?)route["avg"];
                if(!(avg>0)) continue;
                int s=(int)route["src"],t=(int)route["dst"],g=(int)route["good"];
                if(s<0 || t<0) continue;
                int a=Owner(s),b=Owner(t);
                if(a==b || a!=me && b!=me) continue;
                bool sell=a==me;
                int partner=sell?b:a;
                if(!havePrice){price=state["markets"]["price"];havePrice=true;}
                double value=avg.Value*Read(price,(sell?s:t)*G+g);
                if(value<=0) continue;
                if((uint)partner>=(uint)N) continue;   // never queried by Top
                var flows=sell?sellFlows:buyFlows;
                var bucket=flows[partner];
                if(bucket==null) flows[partner]=bucket=new Dictionary<int,double>();
                bucket.TryGetValue(g,out double prev);bucket[g]=prev+value;
            }
            var topKeys=new int[3];var topVals=new double[3];
            JArray Top(int i,bool sell)
            {
                var bucket=(sell?sellFlows:buyFlows)[i];
                var result=new JArray();
                if(bucket==null) return result;
                int cnt=0;
                foreach(var kv in bucket)
                {
                    double v=kv.Value;int pos=cnt;
                    while(pos>0 && v.CompareTo(topVals[pos-1])>0) pos--;
                    if(pos>=3) continue;
                    int end=cnt<3?cnt:2;
                    for(int j=end;j>pos;j--){topKeys[j]=topKeys[j-1];topVals[j]=topVals[j-1];}
                    topKeys[pos]=kv.Key;topVals[pos]=v;
                    if(cnt<3) cnt++;
                }
                for(int j=0;j<cnt;j++)
                {
                    var good=tables["goods"][topKeys[j]];
                    result.Add(new JObject{["gid"]=good["id"],["good"]=(string)good["name"]??(string)good["id"],["value"]=topVals[j]});
                }
                return result;
            }
            JArray Works(JToken works)
            {
                if(works==null) throw new ArgumentNullException("source");
                var arr=new JArray();
                foreach(var site in works)
                    arr.Add(new JObject{
                        ["type"]=ProgressText.Name(w,"building",site["type"]),["state"]=ProgressText.Name(w,"state",site["state"]),
                        ["to"]=string.IsNullOrEmpty((string)site["to"])?null:ProgressText.Name(w,"state",site["to"])});
                return arr;
            }
            JArray Ties(int i)
            {
                var ties=new JArray();int row=i*N;
                for(int k=0;k<N;k++) ties.Add(D("rel",row+k));
                return ties;
            }
            string Name(int i)=>(string)tables["nations"][i]["name"]??Id(i);
            var bondCache=new DvcBondCache();
            for(int i=0;i<N;i++)
            {
                if(i==me || (bool?)tables["nations"][i]["playable"]==false) continue;
                string id=Id(i);var intent=ag["intents"][i];
                var (target,lines)=Breakdown(me,i,borders,bondCache);
                double rel=D("rel",me*N+i);
                int phase=(int)Read(state["banks"]?["phase"],i,-1);
                countries.Add(new JObject{["id"]=id,["actions"]=Actions(me,i,ag),["drift"]=Drift(rel,target),
                    ["building"]=Works(intent["building"]),["works"]=Works(intent["works"]),
                    ["share"]=total>0?(double?)(output[i]/total):null,
                    ["rank"]=total>0?(int?)(1+DvcCountGreater(output,i)):null,
                    ["ties"]=Ties(i),
                    ["name"]=Name(i),["i"]=i,["debts"]=Debts(me,i),["phase"]=phase>=0 && phase<Phases.Length?Phases[phase]:null,
                    ["phaseOrder"]=phase,["confidence"]=state["banks"]?["conf"] is JObject col?(double?)Read(col,i):null,
                    ["buy"]=Top(i,false),["sell"]=Top(i,true),["moves"]=recent(id),["relations"]=rel,["target"]=target,["lines"]=lines});
            }
            var embargoes=new JArray();
            int index=0;
            foreach(var o in state["trade"]?["overrides"] as JArray??new JArray())
            {
                if((string)o["kind"]=="embargo" && ((int?)o["until"]??week+1)>week &&
                    ((string)o["nation"]==home || (string)o["target"]==home))
                {
                    var copy=o.DeepClone();copy["index"]=index;embargoes.Add(copy);
                }
                index++;
            }
            foreach(var g in tables.Rows("interest_groups")) groups[(string)g["id"]]=(string)g["name"]??(string)g["id"];
            var homeObj=new JObject{["i"]=me,["id"]=home,["name"]=Name(me),["moves"]=recent(home)};
            var queued=new JArray();
            foreach(var c in w.Inbox) if((string)c["nation"]==home) queued.Add(c);
            return new JObject{["groups"]=groups,["ag"]=ag,["claims"]=claims,["countries"]=countries,
                ["embargoes"]=embargoes,["home"]=homeObj,
                ["queued"]=queued};
        }
    }
}
```