# TradeViews.cs (act)

- C# file: `Unity/Assets/Simulation/Native/TradeViews.cs`
- JavaScript reference: `ui/screens/trade.js`
- Model: claude-opus-5-5 (high effort); 43025 tokens in, 26158 out, about $0.70
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Route loop in `Build`: per-route JSON writes replaced by typed accumulators.** Area: data layout and allocations.
   - Before, every route did several `JObject` read-modify-writes. Each write allocated a new `JValue` and paid a property lookup. Each partner end also built two key strings and did repeated `t["nations"][…]` lookups and casts.
   - Now the totals go into `double[]`/`int[]` per good, plus small accumulator objects per partner. They are keyed by a `long` id instead of a concatenated string.
   - Key strings, names and ids are built only when a link or partner is first created. Totals are written to the JSON once, just before `Catalogue`.
   - A "touched" flag per field means fields that were never updated stay integer `0`, so the saved output is unchanged.
   - `blocked` is read at most once per route, and only where the original read it.
   - Estimate (unmeasured): 3–6× on the route loop, which is the dominant cost for large route sets.

2. **`Markets()`: column decodes hoisted out of the loop.** Area: hoisting invariant work.
   - `w.Column<double>(o["shipped"/"bought"/"normal"/"ref"])` was called for every (region, good) cell, and `purse` once per region.
   - Each is now decoded once, lazily on first use, so the first call happens at the same point as before.
   - Estimate (unmeasured): if `Column` decodes or copies, this goes from O(cells × column size) to O(column size), roughly 10–100×. If it caches, about 2× from fewer lookups.

3. **Guarantee cost on trade orders: finance filter computed once per `Build`.** Area: algorithmic complexity and allocations.
   - Before, each guarantee order re-buffered up to 1000 finance records through `Reverse()` and re-ran the week/act/actor test.
   - Now the newest-first, capped-at-200 match list is built once, lazily, with the same evaluation order and the same stop after 200.
   - Each order then only applies its good filter and sums in the same order, starting from 0.0, so floating-point results are identical.
   - Estimate (unmeasured): about N× for N guarantee orders, with roughly 1000 fewer copies each.

4. **`Record`: iterator closure removed and `kind` read once.** Area: allocations.
   - The `Copies()` iterator and its closure are replaced by a direct loop, keeping the same interleaving of clone, enqueue and `Remember`.
   - `row["kind"]` is now read once per row instead of twice.
   - The journal is still enumerated through `IEnumerable<Entry>`, as in the original.
   - Estimate (unmeasured): about 1.2–1.5× on `Record`.

5. **Small hoists and allocation removals.** Area: allocations and hot-path restructuring.
   - The `{0,.25,.5,1}` array was allocated 14 times per report; it is now static.
   - The status labels array is now static, and `w.State["nations"]` is read once in the constructor.
   - `Directions.Contains(dir)` is replaced by two ordinal comparisons, which behave the same way.
   - The `market_unification` flag is evaluated once, on first use.
   - `t["techs"].Count` is now read once in `RailwayResearch`.
   - Estimate (unmeasured): under 5% each.

## Risks

1. **Deferred totals (change 1).** `Live(...)` and `Desk()`/`Catalogue` live in another partial file. The change assumes `Live` does not read the goods/link/partner totals (`imports`, `exports`, `internal`, `count`, `blocked`, `*Value`, `value`) while the route loop is still running. Totals are flushed before `Catalogue`, `Desk` and everything after, so only `Live` is exposed. If `Live` does read those running totals, leave change 1 out.
2. **Lazy partner naming (change 1).** For a nation whose `name` is null, the original also evaluated `End(s)` on later routes to the same partner. That value was discarded, but a malformed state row there could throw. Now it is evaluated only when the entry is created. Values are identical; only that malformed-data exception path differs.
3. **Changes 2–5:** none. All lazy caches make their first call at the same point as the original, so values, order and exceptions are preserved.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class TradeViews
    {
        readonly ReportEvent.TradeHistory latest;
        readonly bool shared;

        public TradeViews() { latest=new ReportEvent.TradeHistory(); }

        // CampaignSession records progress before trade on every publication.
        // The two route panels use the same keys, order and retention window.
        public TradeViews(ProgressViews progress)
        {
            latest=progress.lastTrade;
            shared=true;
        }
        readonly Queue<JObject> finance = new Queue<JObject>();
        public void Record(NativeWorld w,int n,JObject scratch,JArray reasons)
        {
            if(reasons==null) return;
            IEnumerable<ReportEvent.Entry> journal = reasons.Annotation<ReportEvent.Journal>();
            if(journal!=null)
            {
                foreach(var reason in journal) Take(reason);
                return;
            }
            int index=0;
            foreach(JObject row in reasons)
            {
                string kind=(string)row["kind"];
                if((!shared && kind=="trade") || kind=="finance")
                    Take(new ReportEvent.Entry((JObject)row.DeepClone(),index));
                index++;
            }
        }
        void Take(ReportEvent.Entry reason)
        {
            if(reason.Kind=="finance")
            {
                finance.Enqueue(reason.Record);
                if(finance.Count>1000)finance.Dequeue();
            }
            if(!shared)latest.Remember(reason);
        }
        public void Read(NativeWorld w,int n,string panel,JObject view)
        {
            if (panel == "trade") view["trade"] = w.State["trade"] is JObject ? new Report(w,n,this).Build() : null;
        }

        sealed partial class Report
        {
            readonly TradeViews records;
            readonly NativeWorld w;
            readonly int n, width, week;
            readonly string nation;
            readonly GameTables t;
            readonly RouteCosts.Book book;
            readonly JObject trade, bloc, bands = new JObject();
            readonly JObject[] goods;
            readonly JArray orders;
            readonly double[] price;
            readonly int law;
            static readonly string[] Directions = { "import","export" };
            static readonly double[] BandFractions = { 0,.25,.5,1 };
            static readonly string[] OverseasStatusLabels = { "normal","glut","thin","barter" };
            static readonly string[] GoodTotalFields = { "internal","exports","imports","exportValue","importValue" };
            const long SeaKeyOffset = 0x100000000L;

            sealed class TradeLinkSum
            {
                public readonly JObject Row;
                public double Imports, Exports, Value;
                public bool ImportsTouched, ExportsTouched;
                public TradeLinkSum(JObject row) { Row = row; }
            }
            sealed class TradePartnerSum
            {
                public readonly JObject Row;
                public double ExportValue, ImportValue;
                public bool ExportTouched, ImportTouched;
                public TradePartnerSum(JObject row) { Row = row; }
            }

            static double Num(JToken row,string field) => (double?)row?[field] ?? 0;
            bool Own(int s) => s >= 0 && book.Nation[s] == n;
            string Name(string table,int i) => (string)t[table][i]["name"] ?? (string)t[table][i]["id"];
            string Place(string id) => (string)t.Find("states",id)?["name"] ?? (string)t.Find("overseas_regions",id)?["name"] ?? id;
            string End(int s) => s < 0 ? t.Has("overseas_regions") && ~s < t["overseas_regions"].Count ?
                Name("overseas_regions",~s) : "Overseas" : Name("states",s);
            public Report(NativeWorld world,int player,TradeViews source)
            {
                records=source; w = world; n = player; t = NativeData.Tables(w.Data); book = NativeRoutes.Book(w);
                week = (int)w.State["week"]; nation = (string)t["nations"][n]["id"];
                width = t["goods"].Count; law = book.Law?[n] ?? 0;
                trade = (JObject)w.State["trade"]; orders = trade["overrides"] as JArray ?? new JArray();
                price = w.Column<double>(w.State["markets"]["price"]);
                if (book.Union?[n] >= 0 && w.State["diplo"]["blocs"] is JArray blocs)
                    bloc = (JObject)blocs.FirstOrDefault(b => (int)b["leader"] == book.Union[n]);
                goods = t.Rows("goods").Select(r => new JObject { ["good"]=r["id"],["imports"]=0,["exports"]=0,
                    ["internal"]=0,["count"]=0,["blocked"]=0,["exportValue"]=0,["importValue"]=0,["gap"]=0,["gapValue"]=0 }).ToArray();
                var nationsState = w.State["nations"];
                foreach (string dir in Directions)
                {
                    bool imp = dir == "import";
                    var duties = nationsState[imp ? "dutyImp" : "dutyExp"] is JObject duty ? w.Column<double>(duty) : null;
                    var levels = imp ? book.ImportLevel : book.ExportLevel;
                    var stamp = nationsState[imp ? "tariffImpWk" : "tariffExpWk"];
                    var times = stamp is JObject ? w.Column<int>(stamp) : null;
                    var rates = new JArray();
                    for (int level=-3;level<=3;level++)
                    {
                        double cap = level < 0 ? (imp && law == 1 ? .2 : .5) : law == 0 ? 0 : !imp && law == 1 ? .2 : .5;
                        rates.Add(cap * BandFractions[Math.Abs(level)]);
                    }
                    bands[dir] = rates;
                    for (int g=0;g<width;g++)
                    {
                        int i = n*width+g, changed = times?[i] ?? -1000000;
                        bool recent = changed > -1000000 && week-changed < 13;
                        goods[g][dir] = new JObject { ["net"]=duties?[i]??0, ["level"]=levels?[i] ?? (law==0 ? 0 : 1),
                            ["locked"]=recent && week-changed>1, ["until"]=recent ? changed+13 : (int?)null,
                            ["undoUntil"]=recent && week-changed<=1 ? changed+1 : (int?)null };
                    }
                }
            }

            public JObject Build()
            {
                int goodCount = goods.Length;
                var perGood = new Dictionary<string,JObject>[goodCount];
                for (int k=0;k<goodCount;k++) perGood[k] = new Dictionary<string,JObject>();
                var live = new JArray();
                int count=0, interrupted=0;

                // Typed accumulators, flushed into the JSON rows once after the loop.
                var totals = new double[goodCount*5];
                var touched = new bool[goodCount*5];
                var routeCount = new int[goodCount];
                var blockedCount = new int[goodCount];
                var linkSums = new Dictionary<long,TradeLinkSum>[goodCount];
                var partnerSums = new Dictionary<long,TradePartnerSum>();
                var partnerRows = new List<JObject>();

                static bool Blocked(JToken r) => !string.IsNullOrEmpty((string)r["blocked"]);
                void Describe(int s,out string key,out string name,out string id,out string panel)
                {
                    key=s<0 ? "sea"+s : "nation"+book.Nation[s];
                    name=s<0 ? End(s) : (string)t["nations"][book.Nation[s]]["name"] ?? End(s);
                    id=s<0?NativeRoutes.End(t,s):(string)t["nations"][book.Nation[s]]["id"];
                    panel=s<0?"overseas":"diplomacy";
                }

                foreach (var r in NativeWorld.RouteView(trade["routes"]))
                {
                    int src=(int)r["src"],dst=(int)r["dst"],g=(int)r["good"];
                    bool from=Own(src),to=Own(dst);
                    bool blocked=false, blockedKnown=false;
                    if(Num(r,"flow")>0)
                    {
                        blocked=Blocked(r); blockedKnown=true;
                        if(!blocked) live.Add(Live((JObject)r,from||to||(int)r["nation"]==n));
                    }
                    if (!from && !to) continue;
                    _ = goods[g];
                    if(!blockedKnown) blocked=Blocked(r);
                    double shipped=blocked ? 0 : Num(r,"avg");
                    int fieldIndex=from && to ? 0 : from ? 1 : 2;
                    int slot=g*5;
                    totals[slot+fieldIndex]+=shipped; touched[slot+fieldIndex]=true;
                    if (from != to && shipped>0)
                    {
                        int s=from ? dst : src;
                        long key=s<0 ? s-SeaKeyOffset : book.Nation[s];
                        string skey=null,name=null,id=null,panel=null;
                        bool described=false;
                        var links=linkSums[g] ??= new Dictionary<long,TradeLinkSum>();
                        if(!links.TryGetValue(key,out var link))
                        {
                            Describe(s,out skey,out name,out id,out panel); described=true;
                            var obj=new JObject {["id"]=id,["panel"]=panel,["name"]=name,["imports"]=0,["exports"]=0,["value"]=0};
                            perGood[g][skey]=obj;
                            link=new TradeLinkSum(obj);
                            links[key]=link;
                        }
                        if(from){ link.Exports+=shipped; link.ExportsTouched=true; }
                        else { link.Imports+=shipped; link.ImportsTouched=true; }
                        if(!partnerSums.TryGetValue(key,out var partner))
                        {
                            if(!described) Describe(s,out skey,out name,out id,out panel);
                            var obj=new JObject {["id"]=id,["panel"]=panel,["name"]=name,["exportValue"]=0,["importValue"]=0};
                            partnerRows.Add(obj);
                            partner=new TradePartnerSum(obj);
                            partnerSums[key]=partner;
                        }
                        double value=shipped*price[(from ? src : dst)*width+g];
                        link.Value+=value;
                        int sideIndex=from ? 3 : 4;
                        totals[slot+sideIndex]+=value; touched[slot+sideIndex]=true;
                        if(from){ partner.ExportValue+=value; partner.ExportTouched=true; }
                        else { partner.ImportValue+=value; partner.ImportTouched=true; }
                    }
                    count++; routeCount[g]++;
                    if (blocked) { interrupted++; blockedCount[g]++; }
                }

                // Flush totals into the rows (fields never touched keep their integer 0).
                for (int g=0;g<goodCount;g++)
                {
                    var row=goods[g];
                    int slot=g*5;
                    for (int f=0;f<5;f++) if (touched[slot+f]) row[GoodTotalFields[f]]=totals[slot+f];
                    if (routeCount[g]>0) row["count"]=routeCount[g];
                    if (blockedCount[g]>0) row["blocked"]=blockedCount[g];
                    var links=linkSums[g];
                    if (links!=null)
                        foreach (var link in links.Values)
                        {
                            if (link.ImportsTouched) link.Row["imports"]=link.Imports;
                            if (link.ExportsTouched) link.Row["exports"]=link.Exports;
                            link.Row["value"]=link.Value;
                        }
                }
                foreach (var partner in partnerSums.Values)
                {
                    if (partner.ExportTouched) partner.Row["exportValue"]=partner.ExportValue;
                    if (partner.ImportTouched) partner.Row["importValue"]=partner.ImportValue;
                }

                Catalogue(perGood,live);
                var embargoes=(trade["exceptions"] as JArray ?? new JArray()).Where(x=>(string)x["nation"]==nation &&
                    (string)x["kind"]=="embargo").Select(x=>(string)x["good"]).Distinct().ToList();
                bool canCancel=true;
                int pending=0;
                var desk=Desk();
                foreach (var cmd in w.Inbox)
                {
                    string kind=(string)cmd["kind"];
                    if(kind=="override") canCancel=false;
                    if((string)cmd["nation"]!=nation) continue;
                    if(kind=="override") pending++;
                    var args=cmd["args"];
                    if(kind=="tariffException")
                    {
                        pending++;
                        string id=(string)args["good"];
                        if((string)args["kind"]!="embargo") embargoes.Remove(id);
                        else if(!embargoes.Contains(id)) embargoes.Add(id);
                    }
                    if(kind=="setTariffLevel")
                    {
                        pending++;
                        int g=t["goods"].IndexOf((string)args["good"] ?? "");
                        string dir=(string)args["dir"];
                        if(g>=0 && (dir=="import" || dir=="export")) goods[g][dir]["pending"]=args["level"];
                    }
                }
                double Money(string key) => w.State["nations"][key] is JObject col ? w.Column<double>(col)[n] : 0;
                int unify=-1;
                bool Barred(int m)
                {
                    if(unify<0) unify=(int?)bloc?["principles"]?["market_unification"]>0 ? 1 : 0;
                    return unify==1 && bloc["members"].Values<int>().Contains(m);
                }
                List<JObject> guarantees=null;
                double GuaranteeCost(JObject row)
                {
                    if(guarantees==null)
                    {
                        var all=records.finance.ToArray();
                        guarantees=new List<JObject>();
                        for(int k=all.Length-1;k>=0 && guarantees.Count<200;k--)
                        {
                            var r=all[k];
                            if((int?)r["week"]>=week-1 && (string)r["act"]=="guarantee" && (string)r["actor"]?["id"]==nation)
                                guarantees.Add(r);
                        }
                    }
                    double sum=0;
                    for(int k=0;k<guarantees.Count;k++)
                    {
                        var r=guarantees[k];
                        string good=(string)row["good"];
                        if(good==null || (string)r["target"]?["id"]==good) sum+=Num(r,"amount");
                    }
                    return sum;
                }
                var active=new JArray();
                for(int i=0;i<orders.Count;i++) if((string)orders[i]["nation"]==nation)
                {
                    var row=(JObject)orders[i].DeepClone();
                    row["index"]=i; row["left"]=(int)row["until"]-week;
                    row["cost"]=(string)row["kind"]=="guarantee" ? GuaranteeCost(row) : (double?)null;
                    active.Add(row);
                }
                return new JObject { ["goods"]=new JArray(goods),["desk"]=desk,["live"]=live,["counts"]=counts,["agreements"]=NativeDiplomacy.Agreements(w,n),["moves"]=Moves(),["savings"]=Savings(),
                    ["railwayResearch"]=RailwayResearch(),
                    ["stopped"]=stopped,["law"]=law,["bands"]=bands,["partners"]=new JArray(partnerRows),
                    ["count"]=count,["interrupted"]=interrupted,["markets"]=Markets(),["weeks"]=26,["income"]=Money("tariffWeek"),
                    ["subsidy"]=Money("subsidyWeek"),["orders"]=active,["canCancel"]=canCancel,["pending"]=pending,
                    ["targets"]=new JArray(t.Rows("nations").Where((_,m)=>m!=n && !Barred(m)).Select(r=>r["id"])),
                    ["embargoes"]=new JArray(embargoes) };
            }

            JArray RailwayResearch()
            {
                var missing = new JArray();
                if (!t.Has("techs") || t["techs"].Count == 0 || !(w.State["nations"]["tech"] is JObject marker) ||
                    !(t.Find("buildings","railway")?["unlockTechs"] is JArray required)) return missing;
                var known = w.Column<byte>(marker);
                var techs = t["techs"];
                int techCount = techs.Count;
                foreach (string id in required)
                {
                    int index = techs.IndexOf(id);
                    if (index < 0 || known[n*techCount+index] != 1) missing.Add(id);
                }
                return missing;
            }

            JArray Markets()
            {
                var result=new JArray();
                if(!((w.State["continent"] as JObject)?["overseas"] is JObject o) || !t.Has("overseas_regions")) return result;
                var par=book.Par?[n] ?? 1;
                if(par==0) par=1;
                var status=o["status"] is JObject col ? w.Column<sbyte>(col) : null;
                string[] labels=OverseasStatusLabels;
                double[] shippedRing=null, boughtRing=null, normalCol=null, refCol=null, purseCol=null;
                int regions=t["overseas_regions"].Count;
                for(int r=0;r<regions;r++)
                {
                    var rows=new JArray();
                    for(int g=0;g<width;g++)
                    {
                        int i=r*width+g, side=book.OverseasSide[i];
                        if(side==0) continue;
                        var ring=side>0 ? (shippedRing ??= w.Column<double>(o["shipped"])) : (boughtRing ??= w.Column<double>(o["bought"]));
                        double moved=0,normal=(normalCol ??= w.Column<double>(o["normal"]))[i];
                        int baseIndex=i*52;
                        for(int j=0;j<52;j++) moved+=ring[baseIndex+j];
                        int code=status?[i] ?? 0;
                        rows.Add(new JObject { ["good"]=goods[g]["good"],["side"]=side>0?"Buys":"Sells",
                            ["price"]=book.OverseasPrice[i]/par,["normal"]=(refCol ??= w.Column<double>(o["ref"]))[i]/par,
                            ["share"]=normal>0?moved/normal:(double?)null,["status"]=(uint)code<labels.Length?labels[code]:"normal" });
                    }
                    result.Add(new JObject { ["name"]=Name("overseas_regions",r),["purse"]=(purseCol ??= w.Column<double>(o["purse"]))[r]/par,["goods"]=rows });
                }
                return result;
            }
        }
    }
}
```