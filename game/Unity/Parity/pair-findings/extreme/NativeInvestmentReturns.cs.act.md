# NativeInvestmentReturns.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeInvestmentReturns.cs`
- JavaScript reference: `core/finance/investment.js`
- Model: claude-opus-5-5 (high effort); 71143 tokens in, 14253 out, about $0.57
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Fused building scans** (algorithmic: one JSON pass instead of two). `RecordProfits` walked `x["buildings"]` a second time only to find plots with `Eaten > 0`. That check now runs inside the first loop. Matching plots are stored as `(state, eaten)` pairs in a reused per-thread list. The `Math.Max(0, make - eaten)` updates are applied later, at the original point (after the per-state accumulation) and in the original order. This removes one full pass of JObject property lookups over every building, including the `plot` and `acct` lookups. Estimated 1.25–1.5× on the building part of `RecordProfits` (unmeasured).
2. **Linear rebuild in `CompactSites`** (algorithmic: O(n·removed) to O(n)). The reverse loop called `JArray.RemoveAt`, and each call shifts the child list and relinks siblings. Kept sites are now collected, then the array is cleared and refilled in the same order with the same token objects. Estimated 2–10× on `CompactSites` when many sites are dropped, about the same when few are (unmeasured; runs once a year).
3. **Hoisted invariant work** (hot-path restructuring).
   - `tables["buildings"]` is read once instead of once per building.
   - `b["acct"]` is read once and reused for both the profit and the eaten reads.
   - `s*T+t`, `s*G`, `s*I`, `nation[s]*G`, `s*K` and the services base are computed once per iteration.
   - `Math.Max(1, weeks)` is computed once.
   - In `CompactSites`, `bId` is parsed once per loan.
   
   Estimated 1.05–1.15× (unmeasured).
4. **Reused weekly scratch buffers** (allocations). `wr` and `wm` (N·T doubles each, every week) are now per-thread buffers that are cleared before use. Only indices below N·T are touched, so the extra length is harmless. `cap` is still allocated fresh because it can be stored as `capLast`. `CompactSites` no longer allocates an empty `JArray` when there are no loans. Estimated under 5% (unmeasured), plus less GC pressure.

All arithmetic expressions are unchanged, including the separate `+= orders` and `+= unmet` additions and the `+0` / `?? 0` terms that affect signed zero. No floating-point result changes.

## Risks

- **Change 1:** the plot/eaten reads (`Yes(b["plot"])`, `Optional`, `StateOf`, `Read`) now run during the first pass instead of afterwards. Results are identical. Only if one of those calls threw would the exception arrive earlier, leaving less partially-updated state than before.
- **Change 2:** the final array contents, order and token identities are identical. Code subscribed to the sites `JArray`'s `ListChanged`/`CollectionChanged` events would now see Reset/Add notifications instead of Remove notifications. I am not aware of any such listener.
- **Changes 3 and 4:** none.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeInvestment
    {
        static bool Yes(JToken value) => value is JContainer || Scalar.OptionalFlag(value) == true;
        static bool Live(JToken site) => !Yes(site["done"]) && !Yes(site["abandoned"]);
        static double Open(JToken b) => Yes(b["mothballed"]) ? 0 :
            Math.Max(0, (Scalar.OptionalReal(b["capacity"]) ?? 0) - Math.Max(0,Scalar.OptionalReal(b["moth"]) ?? 0));
        static double[] Col(NativeWorld w, JToken token) => token is JObject ? w.Column<double>(token) : null;

        // Per-thread scratch for RecordProfits (never stored in the world).
        [ThreadStatic] static double[] recordWeekRevBuf;
        [ThreadStatic] static double[] recordWeekMadeBuf;
        [ThreadStatic] static List<(int state, double eaten)> recordPlotBuf;

        // Cell, nation and sell-through histories have different treatment of subsistence plots.
        public static void RecordProfits(NativeWorld w, JObject scratch)
        {
            var x = w.State;
            var inv = x["invest"];
            var tables = NativeData.Tables(w.Data);
            var recipes = Recipes.Shared(tables);
            var buildingTable = tables["buildings"];
            int S = Scalar.Integer(x["dims"]["nStates"]), N = Scalar.Integer(x["dims"]["nNations"]), G = Scalar.Integer(x["dims"]["nGoods"]);
            int T = buildingTable.Count, K = recipes.ServiceCount, I = G+K;
            int cp = recipes.ServiceIndex("construction"), grain = Scalar.OptionalInteger(x["households"]?["staple"]) ?? tables["goods"].IndexOf("grain");
            var nation = w.Column<int>(x["states"]["nation"]);
            double[] Field(string key) => w.Column<double>(inv[key]);
            bool Missing(string key,int length) => !(inv[key] is JObject) || w.Column(inv[key]).Length != length;
            void Add(string key,int length) => inv[key]=w.AddColumn(new double[length]);
            if (Missing("stRev",N*T))
            {
                Add("stRev",N*T); Add("stMade",N*T); inv["stSeen"]=w.AddColumn(new byte[N*T]);
            }
            if (Missing("buyAcc",S*I)) foreach(string key in new[]{"buyAcc","makeAcc","buyLast","makeLast"}) Add(key,S*I);
            var profit=Field("profitCell"); var natProfit=Field("natProfit");
            var revenue=Field("stRev"); var made=Field("stMade"); var seen=w.Column<byte>(inv["stSeen"]);
            bool closing=new GameDate(Scalar.Integer(x["week"])).MonthEnd;
            int NT=N*T;
            var wr=recordWeekRevBuf; if(wr==null || wr.Length<NT) recordWeekRevBuf=wr=new double[NT]; else Array.Clear(wr,0,NT);
            var wm=recordWeekMadeBuf; if(wm==null || wm.Length<NT) recordWeekMadeBuf=wm=new double[NT]; else Array.Clear(wm,0,NT);
            double[] cap=closing?new double[S*T]:null;
            var plots=recordPlotBuf; if(plots==null) recordPlotBuf=plots=new List<(int,double)>(); else plots.Clear();
            // Fresh profit histories may need the first operating method
            // for a state/type. Record it in the same order as LevelRecipe.
            var first=closing && !Missing("capLast",S*T) ? new JObject[S*T] : null;
            foreach (var b in x["buildings"])
            {
                var acctTok=b["acct"];
                // Plots whose families ate off them (applied after this week's making is summed).
                if(grain>=0 && Yes(b["plot"]) && WeeklyAccount.Optional(acctTok,WeeklyAccount.Field.Eaten)>0)
                    plots.Add((BuildingMetrics.StateOf(b), WeeklyAccount.Read(acctTok,WeeklyAccount.Field.Eaten)));
                if (Yes(b["closed"])) continue;
                int s=BuildingMetrics.StateOf(b), t=buildingTable.IndexOf(BuildingMetrics.KindOf(b));
                var acct=acctTok as JObject;
                double p=WeeklyAccount.Optional(acct,WeeklyAccount.Field.Profit) ?? 0;
                int c=s*T+t;
                if (t>=0) { profit[c]+=p; if(closing)cap[c]+=Open(b); }
                if (BuildingMetrics.Plot(b)) continue;
                if(first!=null && t>=0 && first[c]==null && Scalar.OptionalInteger(b["into"])==null)
                    first[c]=(JObject)b;
                int ns=nation[s];
                natProfit[ns]+=p;
                if (t<0) continue;
                int j=ns*T+t;
                wr[j]+=WeeklyAccount.Optional(acct,WeeklyAccount.Field.Revenue) ?? 0;
                wm[j]+=WeeklyAccount.Optional(acct,WeeklyAccount.Field.MadeVal) ?? 0;
            }
            for (int j=0;j<NT;j++) if (wm[j]>0)
            {
                revenue[j]=seen[j]==0 ? wr[j] : revenue[j]+.5*(wr[j]-revenue[j]);
                made[j]=seen[j]==0 ? wm[j] : made[j]+.5*(wm[j]-made[j]);
                seen[j]=1;
            }
            var m=x["markets"]; var f=x["flows"]; var sv=x["services"] as JObject;
            var avg=Field("avgPrice"); var fill=Field("fillAcc"); var supply=Field("supplyAcc");
            var buy=Field("buyAcc"); var make=Field("makeAcc");
            var wanted=Col(w,m["localWanted"]); var price=Col(w,m["price"]);
            var waits=Col(w,wanted==null ? m["fill"] : m["localWait"]);
            var orders=wanted ?? Col(w,m["buyLocal"] ?? m["demand"]);
            var output=Col(w,f["made"]); var incoming=Col(w,f["shippedIn"]); var outgoing=Col(w,f["shippedOut"]);
            var demand=Col(w,sv?["demand"]); var services=Col(w,sv?["supply"]); var prices=Col(w,sv?["price"]);
            var unmet=Col(w,scratch["unmetStaple"]);
            bool init=cp>=0 && Missing("avgCon",S);
            if (init) Add("avgCon",S);
            var construction=cp<0 ? null : Field("avgCon");
            for(int s=0;s<S;s++)
            {
                int baseG=s*G, baseI=s*I, natG=nation[s]*G;
                for(int g=0;g<G;g++)
                {
                    int i=baseG+g,j=baseI+g;
                    avg[i]+=(price[i]-avg[i])*(1.0/52);
                    fill[i]+=wanted==null ? waits[i] : wanted[i]>0 ? Math.Max(0,1-waits[i]/wanted[i]) : 1;
                    supply[natG+g]+=output[i]+(incoming==null ? 0 : incoming[i]-outgoing[i]);
                    buy[j]+=orders[i]; make[j]+=output[i];
                    if(unmet!=null) buy[j]+=unmet[i];
                }
                int baseK=s*K, baseS=baseI+G;
                for(int k=0;k<K;k++)
                {
                    buy[baseS+k]+=demand?[baseK+k] ?? 0;
                    make[baseS+k]+=services?[baseK+k] ?? 0;
                }
                if(cp>=0)
                {
                    double p=prices?[baseK+cp] ?? 0;
                    construction[s]=init ? p : construction[s]+(p-construction[s])*(1.0/52);
                }
            }
            for(int q=0;q<plots.Count;q++)
            {
                var pe=plots[q];
                int j=pe.state*I+grain;
                make[j]=Math.Max(0,make[j]-pe.eaten);
            }
            plots.Clear();
            int weeks=Scalar.Integer(inv["weeks"])+1;
            inv["weeks"]=weeks;
            if(!closing)return;
            void Clear(double[] a) => Array.Clear(a,0,a.Length);
            buy.CopyTo(Field("buyLast"),0); make.CopyTo(Field("makeLast"),0);
            Clear(buy); Clear(make);
            var ring=Field("profitRing");
            // Save the new final entries before one overlapping shift. An
            // idle cell repeats its previous final observation.
            for(int c=0;c<cap.Length;c++)
                profit[c]=cap[c]>0 ? profit[c]/cap[c] : ring[c*36+35];
            if(cap.Length>0)Array.Copy(ring,1,ring,0,cap.Length*36-1);
            for(int c=0;c<cap.Length;c++)ring[c*36+35]=profit[c];
            Clear(profit);
            if(Missing("capLast",cap.Length)) inv["capLast"]=w.AddColumn(cap);
            else
            {
                var last=Field("capLast");
                for(int c=0;c<cap.Length;c++) if(cap[c]>0 && last[c]<=0)
                {
                    int s=c/T,t=c%T;
                    int ns=nation[s], o=c*36;
                    double weight=0;
                    Array.Clear(ring,o,35);
                    for(int h=0;h<S;h++)
                    {
                        int p=h*T+t;
                        if(nation[h]!=ns || cap[p]<=0 || last[p]<=0) continue;
                        double cw=cap[p];
                        weight+=cw;
                        int po=p*36;
                        for(int i=0;i<35;i++) ring[o+i]+=cw*ring[po+i];
                    }
                    if(weight>0) for(int i=0;i<35;i++) ring[o+i]/=weight;
                    else
                    {
                        var recipe=RecipeForLevel(w,recipes,s,Scalar.Text(buildingTable[t]["id"]),first[c]);
                        double margin=Margin(w,recipes,s,recipe,1)*52/12;
                        for(int i=0;i<35;i++) ring[o+i]=margin;
                    }
                }
                cap.CopyTo(last,0);
            }
            var bank=Col(w,x["banks"]?["profitRing"]);
            if(bank!=null) for(int n=0,R=bank.Length/N;n<N;n++)
            {
                Array.Copy(bank,n*R+1,bank,n*R,R-1); bank[n*R+R-1]=natProfit[n];
            }
            Clear(natProfit);
            var fills=Field("fillLast"); var monthly=Field("supplyMonth");
            int wdiv=Math.Max(1,weeks);
            for(int i=0;i<fill.Length;i++) fills[i]=fill[i]/wdiv;
            price.CopyTo(Field("priceLast"),0); Clear(fill);
            for(int i=0;i<supply.Length;i++) monthly[i]+=(Math.Max(0,supply[i])-monthly[i])*(1.0/6);
            Clear(supply); inv["weeks"]=0;
        }

        public static void NotePoolIn(NativeWorld w)
        {
            var x=w.State; var inv=x["invest"]; var f=x["flows"];
            var payout=Col(w,f?["payoutBase"]); var owners=Col(w,x["nations"]?["ownersCash"]);
            if(inv==null || payout==null || owners==null || owners.Length==0) return;
            var pool=Col(w,inv["poolIn"]); bool fresh=pool?.Length!=owners.Length;
            if(fresh) inv["poolIn"]=w.AddColumn(pool=new double[owners.Length]);
            var div=Col(w,f["divHH"]); var tax=Col(w,x["households"]?["ownTax"]);
            for(int n=0;n<owners.Length;n++)
            {
                double income=payout[n]-(div?[n]??0)-(tax?[n]??0);
                pool[n]=fresh ? income : pool[n]+(income-pool[n])*(1.0/13);
            }
        }

        public static void CompactSites(NativeWorld w,JObject scratch)
        {
            var sites=(JArray)w.State["sites"];
            var loans=w.State["credit"]?["loans"] as JArray;
            int total=sites.Count;
            var hasLoan=new bool[total]; var map=new int[total];
            if(loans!=null) foreach(var loan in loans) if(Scalar.Integer(loan["bType"])==6)
            {
                int id=Scalar.Integer(loan["bId"]);
                if((uint)id<(uint)total) hasLoan[id]=true;
            }
            int count=0;
            for(int i=0;i<total;i++)
            {
                var site=sites[i];
                if(!Live(site) && !hasLoan[i] && Math.Abs(Scalar.Real(site["cash"]))<=1e-9) { map[i]=-1; continue; }
                site["id"]=map[i]=count++;
            }
            if(count==total) return;
            // Rebuild once instead of shifting the array for every removal; same tokens, same order.
            var kept=new JToken[count];
            for(int i=0,k=0;i<total;i++) if(map[i]>=0) kept[k++]=sites[i];
            sites.Clear();
            for(int k=0;k<count;k++) sites.Add(kept[k]);
            if(loans!=null) foreach(var loan in loans) if(Scalar.Integer(loan["bType"])==6) loan["bId"]=map[Scalar.Integer(loan["bId"])];
            scratch.Remove("invLoans");
        }
    }
}
```