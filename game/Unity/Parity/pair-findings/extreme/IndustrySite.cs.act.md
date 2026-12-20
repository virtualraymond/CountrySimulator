# IndustrySite.cs (act)

- C# file: `Unity/Assets/Simulation/Native/IndustrySite.cs`
- JavaScript reference: `ui/screens/building.js`
- Model: claude-opus-5-5 (high effort); 37468 tokens in, 12279 out, about $0.40
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Comparisons, productivity ranks (algorithmic + allocations).** The old code sorted every staffed building with `OrderByDescending` just to find one building's rank. That cost O(B log B), plus a `List` of tuples, LINQ iterators, a sort buffer and a key array. The rank is now counted in one O(B) pass over pooled arrays. The count uses the same comparer (`double.CompareTo`, so NaN is handled the same way) and the same tie rule (equal productivity keeps building order). `rankAll`, `ofAll`, `rankType` and `ofType` come out the same. Estimate (unmeasured): Comparisons about 1.5–3× faster for large building counts. The per-row `NativeLabour.StaffRecipe` calls stay, and they probably dominate.
2. **Comparisons, balance peers (algorithmic + allocations).** The old code ran `OfType`, `Where` and `OrderByDescending`, then `ToList` and `FindIndex`, to get one position and a count. It is now two O(B) passes: first collect the peers, then compute their profit keys in the same order, then count the peers ranked above this building. Estimate (unmeasured): 2–5× faster for this sub-step, with far fewer allocations.
3. **Comparisons, lookups hoisted (hot-path).** `state["buildings"]` is now read once. Each row's `type` string is converted once instead of twice. Estimate (unmeasured): about 5–10% of the Comparisons loop.
4. **Nudges (allocations).** The `FirstOrDefault` closure and `ElementAtOrDefault` are replaced by plain loops and index checks. When the fiscal lists are missing, no empty `JArray` is created any more. The guarantee search still checks conditions in the same order and still returns the first match. Estimate (unmeasured): under 2× for this small function.
5. **Loans (allocations).** The key array that was allocated for every loan row is now a static array. The loop is indexed, with no enumerator and no fallback `JArray`. Estimate (unmeasured): small, scales with the number of loans.
6. **Staff and Shares (allocations).** The boxed enumerators from `foreach` over `JArray` are replaced by indexed loops. The summation order is unchanged, so the floating-point results are identical. Estimate (unmeasured): small per row, but `Staff` runs once for every building.

## Risks

none. Notes on the few behaviour edges:
- Rank counting is equivalent to the stable descending sort, including ties and NaN.
- Peer filters still all run before any profit key is computed, as with LINQ's buffer-then-key order. Exceptions therefore arise in the same order.
- `(JArray)state["buildings"]` is guaranteed by the constructor, which already indexes it by integer.
- Larger changes would need other files:
  - caching `StaffRecipe` per building type, which depends on `NativeLabour` being pure;
  - caching the comparison data across building pages per week, which would need invalidation hooks in `NativeWorld`.

## Optimised file

```csharp
using System;
using System.Buffers;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class IndustrySite
    {
        readonly NativeWorld w;
        readonly JObject state, b;
        readonly GameTables t;
        readonly int n, s, index;
        readonly string type;
        readonly Recipe recipe;
        readonly double cap;
        readonly int P;
        static readonly string[] LoanKeys = {"id","bank","kind","principal","arrears","rate","weekly"};
        static double D(JToken x,double fallback=0) => (double?)x??fallback;
        static bool On(JToken x) => (bool?)x==true;
        static JArray List(JToken x) => x as JArray ?? new JArray();
        double At(JToken col,int i,double fallback=0)
        {
            if (col is JArray a) return InputFills.Read(a,i,fallback);
            if (col is not JObject) return fallback;
            var data=w.Column(col);
            return i>=0 && i<data.Length ? NativeWorld.NumberAt(data, i) : fallback;
        }

        IndustrySite(NativeWorld world,int nation,int k)
        {
            w=world;
            state=w.State;
            n=nation;
            index=k;
            b=(JObject)state["buildings"][k];
            type=(string)b["type"];
            s=(int)b["state"];
            cap=Math.Max(0,D(b["capacity"]));
            t=NativeData.Tables(w.Data);
            P=(int)w.Data["labourParams"]["nP"];
            recipe=NativeLabour.StaffRecipe(w,b);
        }

        public static JObject Read(NativeWorld w,int n,string id,double[] purchases=null)
        {
            var rows=(JArray)w.State["buildings"];
            var nation=w.Column(w.State["states"]["nation"]);
            for (int i=0;i<rows.Count;i++)
            {
                var row=rows[i];
                if ((string)row["id"]==id && NativeWorld.IntegerAt(nation, (int)row["state"])==n)
                    return new IndustrySite(w,n,i).Record(purchases);
            }
            return null;
        }

        JObject Record(double[] purchases)
        {
            var pol=state["politics"] as JObject;
            var output=new JObject {
                ["bstaff"]=IndustryStaff.Read(w,index), ["buse"]=IndustryStaff.Use(w,index),
                ["methods"]=IndustryMethods.Read(w,index),
                ["bOutM"]=At(pol?["outMult"],s*4+((int?)pol?["typeCls"]?[type]??3),1),
                ["bReserve"]=b["emp"] is JArray ? NativeLabour.Reserve(w,index) : (double?)null,
                ["shares"]=Shares(),["levels"]=Levels(),["nudges"]=Nudges(),["loans"]=Loans(),
                ["hires"]=Hires(),["stockView"]=Stock()
            };
            BuildingMetrics.Project(b,output,BuildingMetrics.Field.StaffFill);
            Comparisons(output);
            Workforce(output,purchases);
            if (type=="trade_centre") output["trade"]=Trade();
            if (type=="government_offices") output["admin"]=b["admin"] as JObject ?? Office();
            return output;
        }

        double Staff(JObject row)
        {
            if (On(row["plot"]) || row["emp"] is not JArray staff || staff.Count!=NativeLabour.StaffRecipe(w,row).Staff.Length) return 0;
            double sum=0;
            int c=staff.Count;
            for (int k=0;k<c;k++) sum+=D(staff[k]);
            return sum;
        }

        void Comparisons(JObject output)
        {
            var list=(JArray)state["buildings"];
            int total=list.Count;
            double all=0, workers=0, ofType=0, typeStaff=0;
            int count=0, sameCount=0, me=-1;
            int? rank=null, sameRank=null;
            int position=-1, peerCount=0;
            var prod=ArrayPool<double>.Shared.Rent(Math.Max(1,total));
            var same=ArrayPool<bool>.Shared.Rent(Math.Max(1,total));
            var peerIdx=ArrayPool<int>.Shared.Rent(Math.Max(1,total));
            try
            {
                for (int i=0;i<total;i++)
                {
                    var row=(JObject)list[i];
                    string rowType=(string)row["type"];
                    if (rowType=="plots") continue;
                    double heads=Staff(row)*1000;
                    if (!(heads>0)) continue;
                    var account=row["acct"];
                    double value=(WeeklyAccount.Read(account,WeeklyAccount.Field.Revenue)-WeeklyAccount.Read(account,WeeklyAccount.Field.Inputs))*52*1000;
                    all+=value;
                    workers+=heads;
                    bool sm=rowType==type;
                    if (sm) { ofType+=value; typeStaff+=heads; sameCount++; }
                    if (i==index) me=count;
                    prod[count]=value/heads;
                    same[count]=sm;
                    count++;
                }
                // Equal productivity retains building order (stable descending sort equivalent).
                if (me>=0)
                {
                    double p=prod[me];
                    int before=0, sameBefore=0;
                    for (int k=0;k<count;k++)
                    {
                        if (k==me) continue;
                        int c=prod[k].CompareTo(p);
                        if (c>0 || (c==0 && k<me)) { before++; if (same[k]) sameBefore++; }
                    }
                    rank=before+1;
                    sameRank=sameBefore+(same[me]?1:0);
                }

                // Peers: filter all first, then evaluate keys in order (as LINQ's buffered OrderBy does).
                var mine=list[index];
                int myPeer=-1;
                for (int i=0;i<total;i++)
                {
                    if (list[i] is not JObject x) continue;
                    if ((string)x["type"]==type && type!="plots" && !On(x["plot"]) && x["into"]?.Type is null or JTokenType.Null)
                    {
                        if (ReferenceEquals(x,mine)) myPeer=peerCount;
                        peerIdx[peerCount++]=i;
                    }
                }
                var keys=prod; // rank pass done; reuse buffer
                for (int k=0;k<peerCount;k++)
                    keys[k]=WeeklyAccount.Optional(list[peerIdx[k]]["acct"],WeeklyAccount.Field.Profit)??double.NegativeInfinity;
                if (myPeer>=0)
                {
                    double mk=keys[myPeer];
                    int before=0;
                    for (int k=0;k<peerCount;k++)
                    {
                        if (k==myPeer) continue;
                        int c=keys[k].CompareTo(mk);
                        if (c>0 || (c==0 && k<myPeer)) before++;
                    }
                    position=before;
                }
            }
            finally
            {
                ArrayPool<double>.Shared.Return(prod);
                ArrayPool<bool>.Shared.Return(same);
                ArrayPool<int>.Shared.Return(peerIdx);
            }
            output["balanceRank"]=position<0?(int?)null:position+1;
            output["balancePeers"]=peerCount;
            output["rankAll"]=rank; output["ofAll"]=count;
            output["rankType"]=sameRank; output["ofType"]=sameCount;
            output["typeAvg"]=typeStaff>0 ? ofType/typeStaff : (double?)null;
            output["allAvg"]=workers>0 ? all/workers : (double?)null;
        }

        JArray Shares()
        {
            var rows=new JArray();
            double levels=D(b["levels"]);
            if (levels<=0) levels=Math.Ceiling(Math.Max(D(b["built"]),cap)-1e-6);
            levels=Math.Max(1,levels);
            void Add(int owner,int nation,int? bank,double lv,double book,double div)
            {
                rows.Add(new JObject { ["kind"]=bank.HasValue?"bank":owner==4?"state":"owners",
                    ["nation"]=nation,["bank"]=bank??-1,["lv"]=lv,["pct"]=lv/levels,["book"]=book,["div"]=div });
            }
            if (b["shares"] is JArray shares && shares.Count>1)
            {
                for (int k=0;k<shares.Count;k++)
                {
                    var row=shares[k];
                    Add((int)row["type"],(int)row["id"],(int?)row["heldBy"],(double)row["lv"],D(row["book"]),D(row["div"]));
                }
            }
            else Add((int?)b["ownerType"]??3,(int?)b["ownerNation"]??n,On(b["bankHeld"])?(int?)b["heldBy"]:null,
                levels,D(b["book"]),WeeklyAccount.Read(b["acct"],WeeklyAccount.Field.Dividend));
            return rows;
        }

        JObject Levels()
        {
            if (On(b["plot"])) return null;
            var row=t.Find("buildings",type);
            bool fixedType=type is "trade_centre" or "school";
            bool owned=On(row?["public"]) || (int?)b["ownerType"]==4;
            double built=D(b["built"],cap), levels=D(b["levels"],Math.Max(1,Math.Ceiling(built-1e-6)));
            double size=D(row?["levelSize"]);
            if (!(size>0)) size=row?["output"]?.Type==JTokenType.String ? .1*Math.Max(0,built) : 1;
            double idle=On(b["mothballed"]) ? cap : Math.Min(cap,Math.Max(0,D(b["moth"])));
            return new JObject { ["open"]=cap-idle,["idle"]=idle,["level"]=size,["levels"]=levels,
                ["staffing"]=Math.Min(1,Math.Max(0,cap*(BuildingMetrics.Read(b,BuildingMetrics.Field.StaffFill)??1)/levels)),["hold"]=On(b["hold"]),["closed"]=On(b["closed"]),
                ["canChange"]=!fixedType && (owned || At(state["nations"]["econ"],n)==3),["fixed"]=fixedType,["nation"]=n };
        }

        JObject Nudges()
        {
            var fiscal=state["fiscal"] as JObject;
            JToken guarantee=null;
            if (fiscal?["nudges"] is JArray nudges)
            {
                for (int k=0;k<nudges.Count;k++)
                {
                    var x=nudges[k];
                    if ((int)x["nation"]==n && (string)x["kind"]=="guarantee" && (string)x["building"]==(string)b["id"]) { guarantee=x; break; }
                }
            }
            bool carrier=type is "wagonyard" or "railway" or "port";
            JToken fullRow=null;
            if (fiscal?["fullSubsidy"] is JArray full && n>=0 && n<full.Count) fullRow=full[n];
            bool subsidized=fullRow is JArray types ? types.Values<string>().Contains(type) : carrier;
            bool eligible=!On(b["plot"]) && !On(b["closed"]) && type!="construction";
            return new JObject { ["nation"]=n,["private"]=((int?)b["ownerType"]??3)==3 && !On(b["plot"]),
                ["subsidy"]=new JObject { ["on"]=eligible && ((bool?)b["subsidyOrder"]??subsidized),["typeOn"]=subsidized,
                    ["carrier"]=carrier,["paid"]=D(b["subsidyWeek"]),["eligible"]=eligible },
                ["guarantee"]=guarantee==null ? null : new JObject { ["id"]=guarantee["id"],["until"]=guarantee["until"] },
                ["rateMax"]=.10,["guaranteeReturn"]=.05,["guaranteeYears"]=20,["book"]=D(b["book"]),["week"]=state["week"] };
        }

        JArray Loans()
        {
            var loans=new JArray();
            if ((state["credit"] as JObject)?["loans"] is not JArray rows) return loans;
            for (int r=0;r<rows.Count;r++)
            {
                var row=rows[r];
                if ((int?)row["bType"]!=1 || (int?)row["bId"]!=index) continue;
                var item=new JObject();
                for (int k=0;k<LoanKeys.Length;k++)
                {
                    string key=LoanKeys[k];
                    var v=row[key];
                    if (v!=null) item[key]=v;
                }
                item["missedMonths"]=(int?)row["missedMonths"]??0;
                item["foreign"]=On(row["foreign"])?1:0;
                item["lv"]=D(row["lv"]);
                loans.Add(item);
            }
            return loans;
        }
    }
}
```