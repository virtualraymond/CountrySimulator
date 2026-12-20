# NativeTradeOverseas.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeTradeOverseas.cs`
- JavaScript reference: `core/trade/overseas.js`
- Model: claude-opus-5-5 (high effort); 16451 tokens in, 13303 out, about $0.33
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked by expected gain. All estimates are unmeasured.

1. **Weekly price loop: purse factor computed once per region instead of once per buying cell** (hot-path restructuring / hoisting). The old code called `Purse(w,o,r)` for every cell where a region buys. Each call did two string-keyed column lookups plus `Growth`, which makes three more JToken lookups. The new code computes it once, the first time each region is reached. It uses the same `yard[r]`, which is the identical `normalPurse[r]*growth` expression. JS also computes `pf` once per region. Estimated 3–10× on the buying-cell part of the loop.
2. **Weekly: 52-week `bought` sum computed once per selling cell instead of up to three times** (caching). The old code summed it in the normal update, in the pass-on step and again in the price target. The `bought` ring is not written between those points. The sum runs in the same order, so the result is bit-identical. Estimated about 2–3× on the ring-summing work for selling cells.
3. **`SellTo` / `BuyFrom`: inlined `Record`, `BidPrice` and `AskPrice`** (hot-path restructuring). The overseas object, `Goods(w)` and the `purse` column are now looked up once per call. Before, each was looked up 2–3 times through the `State["continent"]["overseas"]` JToken path and string-keyed `D` calls. Estimated 1.5–2× per call, and these are called for every trade lot.
4. **Weekly: `wkRefill` column fetched once instead of per refill** (hoisting). It is fetched after the `normal0` block, at the same point the old code first touched it. Estimated small, about 1.1×.
5. **Weekly: LINQ `Select(...).ToArray()` replaced, and the yardstick sum fused into the same loop** (allocations / loop fusion). The summation order is unchanged. The `acts` array is now a static field, and the per-call `new[]{...}` key array is removed. Estimated small.
6. **Weekly price loop: region and good indices tracked incrementally instead of `/` and `%` per cell** (hot-path micro). For any `goods>0` this gives the same indices. Estimated small.

Private helpers (`Id`, `Growth`, `Volume`, `Purse`, `Record`) keep their signatures, because other partial files of `NativeTrade` may call them. `Record` now forwards to the new helper and behaves the same. New helpers have distinct names (`OvRecord`, `OvPurse`, `OvActs`) to avoid clashes with other partial files.

All results, the order of random draws, the reason objects (including key order), and the order of reasons and payments are unchanged.

## Risks

- **Change 2:** the `bought` ring sum is now taken for every selling cell in the first loop, not only where `normal0>0`. For valid data this changes nothing, because the same sum is read later in that call anyway. Only on a corrupt save, where the `bought` ring is too short, would the out-of-range exception be raised earlier in the call.
- Otherwise none.

```csharp
using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeTrade
    {
        static readonly string[] OvActs={"normal","glut","thin_purse","barter"};

        static string Id(NativeWorld w,string table,int i) => Scalar.Text(w.Data[table]["rows"][i]["id"]);
        static double Growth(NativeWorld w)
        {
            var bu=w.State["continent"]["bullion"];
            double now=Scalar.OptionalReal(bu?["goldStock"])??0,start=Scalar.OptionalReal(bu?["goldStock0"])??0;
            return now>0 && start>0?now/start:1;
        }

        static double Volume(double[] ring,int i)
        {
            int at=i*52;
            double sum=0;
            for(int k=0;k<52;k++) sum+=ring[at+k];
            return sum;
        }

        static double Purse(NativeWorld w,JToken o,int r) =>
            Simulation.Overseas.PurseFactor(D(w,o,"purse")[r],D(w,o,"normalPurse")[r]*Growth(w));

        // Same as Purse, with the purse column already fetched.
        static double OvPurse(NativeWorld w,JToken o,double[] purse,int r) =>
            Simulation.Overseas.PurseFactor(purse[r],D(w,o,"normalPurse")[r]*Growth(w));

        public static double AskPrice(NativeWorld w,int r,int g)
        {
            int i=r*Goods(w)+g;
            return w.State["continent"]?["overseas"] is JObject o && At(w,o["side"],i)==-1
                ?D(w,o,"price")[i]:double.PositiveInfinity;
        }

        public static double BidPrice(NativeWorld w,int r,int g)
        {
            int i=r*Goods(w)+g;
            return w.State["continent"]?["overseas"] is JObject o && At(w,o["side"],i)==1 && Purse(w,o,r)!=0
                ?D(w,o,"price")[i]:0;
        }

        public static double PlanBid(NativeWorld w,int r,int g)
        {
            int i=r*Goods(w)+g;
            if(!(w.State["continent"]?["overseas"] is JObject o) || At(w,o["side"],i)!=1) return 0;
            double pf=Purse(w,o,r);
            if(pf==0) return 0;
            double volume=Volume(D(w,o,"shipped"),i)+Math.Max(0,D(w,o,"inbound")[i]);
            return D(w,o,"ref")[i]*D(w,o,"cycle")[i]*Simulation.Overseas.DepthFactor(volume,D(w,o,"normal")[i])*pf;
        }

        static void Record(NativeWorld w,JArray reasons,int r,int g,double amount,int n,bool sale)
        {
            var o=w.State["continent"]["overseas"];
            OvRecord(w,o,reasons,r*Goods(w)+g,r,g,amount,n,sale);
        }

        static void OvRecord(NativeWorld w,JToken o,JArray reasons,int i,int r,int g,double amount,int n,bool sale)
        {
            int week=Scalar.Integer(w.State["week"]),head=week%52,start=i*52;
            var ring=D(w,o,sale?"shipped":"bought");
            if(ring[start+head]==0 && ring[start+(head+51)%52]==0)
                reasons.Add(new JObject { ["week"]=week, ["kind"]="trade", ["actor"]=new JObject { ["type"]="trader",
                    ["id"]=Id(w,"nations",n) }, ["act"]=sale?"sell_overseas":"buy_overseas",
                    ["target"]=new JObject { ["type"]="good", ["id"]=Id(w,"goods",g) },
                    ["where"]=new JObject{[sale?"to":"from"]=Id(w,"overseas_regions",r)}, ["amount"]=amount });
            ring[start+head]+=amount;
        }

        public static double SellTo(NativeWorld w,JArray reasons,JObject scratch,int r,int g,double qty,int nation)
        {
            if(!(qty>0) || !(w.State["continent"]?["overseas"] is JObject o)) return 0;
            int i=r*Goods(w)+g;
            OvRecord(w,o,reasons,i,r,g,qty,nation,true);
            D(w,o,"inbound")[i]-=qty;
            D(w,o,"wkSold")[i]+=qty;
            var purse=D(w,o,"purse");
            double bid=At(w,o["side"],i)==1 && OvPurse(w,o,purse,r)!=0 ? D(w,o,"price")[i] : 0;
            double paid=Math.Min(qty*bid,Math.Max(0,purse[r]));
            if(paid>0) PayAcross(w,reasons,scratch,7,r,5,nation,paid);
            if(o["soldCum"] is JObject) { D(w,o,"soldCum")[i]+=qty; D(w,o,"paidCum")[i]+=paid; }
            return paid;
        }

        public static double BuyFrom(NativeWorld w,JArray reasons,JObject scratch,int r,int g,double qty,int nation)
        {
            if(!(qty>0) || !(w.State["continent"]?["overseas"] is JObject o)) return 0;
            int i=r*Goods(w)+g;
            double ask=At(w,o["side"],i)==-1?D(w,o,"price")[i]:double.PositiveInfinity;
            if(double.IsInfinity(ask) || double.IsNaN(ask)) return 0;
            var pool=D(w,o,"pool");
            if(D(w,o,"normal")[i]>0 && qty>pool[i])
            {
                double add=qty-Math.Max(0,pool[i]);
                pool[i]+=add;
                D(w,o,"wkRefill")[i]+=add;
            }
            double got=Math.Min(qty,Math.Max(0,pool[i]));
            if(!(got>0)) return 0;
            OvRecord(w,o,reasons,i,r,g,got,nation,false);
            pool[i]-=got;
            D(w,o,"wkBought")[i]+=got;
            double cost=Convert(w,got*ask,-1,nation);
            if(cost>0) PayAcross(w,reasons,scratch,5,nation,7,r,cost);
            return got;
        }

        public static void Overseas(NativeWorld w,JArray reasons,JObject scratch)
        {
            if(!(w.State["continent"]?["overseas"] is JObject o)) return;
            int week=Scalar.Integer(w.State["week"]),goods=Goods(w);
            var side=w.Column<sbyte>(o["side"]);
            var status=w.Column<sbyte>(o["status"]);
            var bought=D(w,o,"bought");
            var shipped=D(w,o,"shipped");
            var normal=D(w,o,"normal");
            var pool=D(w,o,"pool");
            var cycle=D(w,o,"cycle");
            var price=D(w,o,"price");
            var reference=D(w,o,"ref");
            var purse=D(w,o,"purse");
            int n=side.Length;
            Array.Clear(D(w,o,"wkRefill"),0,n);
            Array.Clear(D(w,o,"wkBought"),0,n);
            Array.Clear(D(w,o,"wkSent"),0,n);
            Array.Clear(D(w,o,"wkSold"),0,n);
            Array.Clear(D(w,o,"wkSpoil"),0,n);
            if(!(o["normal0"] is JObject) || D(w,o,"normal0").Length!=n)
                o["normal0"]=w.AddColumn((double[])normal.Clone());
            var initial=D(w,o,"normal0");
            var wkRefill=D(w,o,"wkRefill");
            double phi=DMath.Pow(2,-1.0/156),sd=.15*Math.Sqrt(1-phi*phi);
            var stream=Scalar.Flag(o["cycleOn"])?w.Random["overseas"]:null;
            int head=week%52;
            // 52-week bought sums of selling cells (the bought ring is not written again in this call).
            var boughtVol=new double[n];
            for(int i=0;i<n;i++)
            {
                int at=i*52+head;
                shipped[at]=bought[at]=0;
                if(side[i]<0)
                {
                    double v=Volume(bought,i);
                    boughtVol[i]=v;
                    if(initial[i]>0) normal[i]=Math.Max(initial[i],normal[i]+(v-normal[i])/52);
                    double add=Math.Min(normal[i]/52,normal[i]/2-pool[i]);
                    if(add>0) { pool[i]+=add;wkRefill[i]=add; }
                }
                if(stream!=null) cycle[i]=1+(cycle[i]-1)*phi+sd*stream.Normal();
            }
            double growth=Growth(w);
            var normalPurse=D(w,o,"normalPurse");
            int nY=normalPurse.Length;
            var yard=new double[nY];
            double yards=0;
            for(int q=0;q<nY;q++)
            {
                double y=normalPurse[q]*growth;
                yard[q]=y;
                yards+=Math.Max(0,y);
            }
            if(yards>0) for(int r=0;r<purse.Length;r++)
            {
                if(yard[r]>0) continue;
                double sales=0;
                for(int i=r*goods;i<(r+1)*goods;i++) if(side[i]<0) sales+=boughtVol[i]*reference[i];
                double target=2*sales*growth,excess=purse[r]-target/.5;
                if(!(target>0 && excess>0)) continue;
                purse[r]-=excess;
                for(int q=0;q<nY;q++) if(yard[q]>0) purse[q]+=excess*yard[q]/yards;
            }
            string[] acts=OvActs;
            int rr=0,gg=0,pfFor=-1;
            double pfR=0;
            for(int i=0;i<n;i++,gg++)
            {
                if(gg==goods) { gg=0; rr++; }
                if(side[i]==0) continue;
                int r=rr;
                double target,volume=0;
                sbyte next=0;
                if(side[i]>0)
                {
                    volume=Volume(shipped,i);
                    double depth=Simulation.Overseas.DepthFactor(volume,normal[i]);
                    if(pfFor!=r) { pfR=Simulation.Overseas.PurseFactor(purse[r],yard[r]); pfFor=r; }
                    double pf=pfR;
                    target=reference[i]*cycle[i]*depth*pf;
                    next=(sbyte)(pf==0?3:pf<1?2:depth<.9?1:0);
                }
                else target=reference[i]*cycle[i]*Simulation.Overseas.AskFactor(boughtVol[i],normal[i]);
                price[i]+=(1.0/13)*(target-price[i]);
                if(status[i]==next) continue;
                status[i]=next;
                reasons.Add(new JObject { ["week"]=week, ["kind"]="overseas", ["actor"]=new JObject { ["type"]="region",
                    ["id"]=Id(w,"overseas_regions",r) }, ["act"]=acts[next], ["target"]=new JObject { ["type"]="good",
                    ["id"]=Id(w,"goods",gg) }, ["amount"]=price[i],
                    ["because"]=new JArray { new JObject { ["factor"]="shipped_share", ["value"]=normal[i]>0?volume/normal[i]:0 },
                    new JObject { ["factor"]="purse_share", ["value"]=yard[r]>0?purse[r]/yard[r]:1 } } });
            }
        }
    }
}
```