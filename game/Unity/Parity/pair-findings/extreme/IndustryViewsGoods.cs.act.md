# IndustryViewsGoods.cs (act)

- C# file: `Unity/Assets/Simulation/Native/IndustryViewsGoods.cs`
- JavaScript reference: `ui/screens/good.js`
- Model: claude-opus-5-5 (high effort); 26506 tokens in, 39662 out, about $0.90
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

All speedups below are estimates and have not been measured. They are ranked from largest to smallest expected gain.

1. **Memoised tech lookups in `Index`** (algorithmic complexity / caching). `Missing(id)` ran `t["techs"].IndexOf(id)`, a linear scan, for every need of every method row. It also went through a `Where` delegate. It now runs once per distinct tech id per `Index` call. Expect roughly 5–50× on the methods/methodsteps phase.
2. **Need rows indexed by good** (algorithmic complexity / index). `Details` used to scan every `needs` row and its goods for every good, which is O(G × needs × goods). The index is built once per `Commodities` call, so each good is a dictionary hit. Rows keep their order and each row appears once per good, as `Any` did. If building the index throws on malformed data, it falls back to the original per-good scan, so errors stay the same. Expect roughly G× on that part (often 50–100×).
3. **Loop-invariant `JToken` lookups hoisted** (hot-path restructuring). About 17 string-keyed property lookups per (good, state) cell are now done once per call: `m["price"]`, `m["supply"]`, `flows["made"]`, `stock["qty"]` and the rest. The same applies to the `Details` state loop and the overseas loop. `price` and `basis` were each read twice per cell; they are now read once. Expect about 1.3–1.8× on the G × states loop.
4. **`Host` memoised per (state, maker type)** (caching). `Host` depends only on the state row and the maker type, and it used to be recomputed for every good. It now runs once per pair with no lambda. Expect about 2–5× on the detailed host column.
5. **LINQ `OrderBy`/`OrderByDescending`/`ThenByDescending` replaced with index sorts** (allocations / data layout). This covers the per-good price lists and use lists. Keys are precomputed and the comparator breaks ties by original index, which gives the same permutation as LINQ's stable sort, including NaN ordering. The `Take`/`Where`/`Take` chains for buy and sell became bounded loops that make the same calls in the same order. Expect about 1.5–2× on that work.
6. **`Range.Any`, `Distinct`, `Concat.Distinct.Where`, `Values().Where().ToArray()`, `FindIndex`/`FindLastIndex` and `Sum`/`Count` lambdas replaced with plain loops** (allocations). Evaluation order and short-circuiting are unchanged. JSON values are added through the same `JContainer.Add(object)` path the `JArray` constructor used, so null tech ids keep their exact token type. Expect about 1.2–1.5× on those sections.
7. **Static shared buffers** (allocations). One static empty `JArray` replaces the fallback `new JArray()` used only for iteration. The tariff step-name array and the need-band array are now static. The gain is small, mostly less GC pressure.
8. **`LevelLimit` and `Host`: `Any`, `Contains` and `FirstOrDefault` lambdas replaced with early-exit loops** (allocations). The gain is small.

`NativeWorld.Put` accumulation, every JObject/JArray construction order and every token-parenting (clone) order are left exactly as they were, so the output is identical.

## Risks

- **Hoisting (change 3).** `s["stocks"]["qty"]`, `["inQty"]` and `["store"]`, the `flows[...]` lookups and the `m[...]` lookups are now read before the loops instead of inside them. If one of those indexers can throw (for example a missing `"stocks"` making `stock` null, or `flows` being a dictionary without `"made"`), the exception now fires even when `G == 0` or there are no states. The exception type could also differ when a different call would have thrown first. Results for well-formed snapshots are unchanged.
- **All other changes:** none.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class IndustryViews
    {
        internal static string LevelSlot(string type)=>Projection.Farms.Contains(type)?"arable":type=="fishery"?"fish":type=="timbercamp"?"forest":null;
        internal static double? LevelLimit(GameTables tables,JObject b,Dictionary<(int,string),double> used)
        {
            string type=(string)b["type"];
            int i=(int)b["state"];
            var state=tables["states"][i];
            if(tables.Find("buildings",type)?["output"]?.Type==JTokenType.String) return null;
            if(type=="port"||type=="shipyard") return (double?)state["harbour"]>0?(double?)null:0;
            if(Projection.Crops.TryGetValue(type,out var crop))
            {
                var crops=state["crops"];
                bool has=false;
                if(crops!=null)
                    foreach(var c in crops.Values<string>())
                        if(c==crop){ has=true; break; }
                if(!has) return 0;
            }
            if(Projection.Deposits.TryGetValue(type,out var mineral))
            {
                var deps=state["deposits"];
                JToken found=null;
                if(deps!=null)
                    foreach(var x in deps)
                        if((string)x["good"]==mineral){ found=x; break; }
                return (double?)found?["known"]??0;
            }
            string slot=LevelSlot(type);
            if(slot==null) return null;
            return Math.Max(0,((double?)state["slots"]?[slot]??0)-(used[(i,slot)]-(double)b["capacity"]));
        }

        sealed partial class Projection
        {
            readonly Dictionary<(int,string),double> levels=new Dictionary<(int,string),double>();
            readonly Dictionary<(int,string),double> queued=new Dictionary<(int,string),double>();
            readonly Dictionary<string,List<JObject>> uses=new Dictionary<string,List<JObject>>();
            readonly Dictionary<(string,string),Dictionary<string,JObject>> amounts=new Dictionary<(string,string),Dictionary<string,JObject>>();
            readonly Dictionary<string,string> maker=new Dictionary<string,string>();
            internal static readonly Dictionary<string,string> Deposits=new Dictionary<string,string> {
                ["rubberp"]="rubber",["coalmine"]="coal",["ironmine"]="iron",["goldmine"]="gold",
                ["silvermine"]="silver",["sulfurpit"]="sulphur",["derrick"]="oil",["coppermine"]="copper" };
            internal static readonly Dictionary<string,string> Crops=new Dictionary<string,string> {
                ["cottonp"]="cotton",["sugarp"]="sugar",["tobaccop"]="tobacco",["teap"]="tea",["coffeep"]="coffee",
                ["silkp"]="silk",["vineyard"]="vine",["stock"]="pasture" };
            static readonly string[] Sides={"outputs","inputs"};
            // shared, never mutated: only iterated in place of a fresh empty fallback array
            static readonly JArray CommodityNoItems=new JArray();
            static readonly string[] CommodityTariffNames={"Maximum Subventions","High Subventions","Low Subventions","No Tariffs or Subventions","Low Tariffs","High Tariffs","Maximum Tariffs"};
            static readonly string[] CommodityNeedBands={"subsistence","basic","comfortable","prosperous"};

            // per-Commodities-call index: good id -> need rows mentioning it (in table order, once each)
            Dictionary<string,List<JToken>> commodityNeedsByGood;
            bool commodityNeedsBroken;

            sealed class CommodityPriceOrder : IComparer<int>
            {
                internal double[] Keys; internal bool Descending;
                public int Compare(int a,int b)
                {
                    if (a==b) return 0;
                    int c=Keys[a].CompareTo(Keys[b]);
                    if (c!=0) return Descending ? -c : c;
                    return a<b ? -1 : 1;
                }
            }

            sealed class CommodityUseOrder : IComparer<int>
            {
                internal bool[] Needs; internal int[] Sites;
                public int Compare(int a,int b)
                {
                    if (a==b) return 0;
                    int c=Needs[a].CompareTo(Needs[b]);
                    if (c!=0) return c;
                    c=Sites[a].CompareTo(Sites[b]);
                    if (c!=0) return -c;
                    return a<b ? -1 : 1;
                }
            }

            static bool Host(JObject row,string type)
            {
                if (type==null) return false;
                if (Deposits.TryGetValue(type,out var good))
                {
                    if (!(row["deposits"] is JArray deps)) return false;
                    foreach (var d in deps)
                        if ((string)d["good"]==good && D(d,"known")>0) return true;
                    return false;
                }
                string slot=Farms.Contains(type)?"arable":type=="timbercamp"?"forest":type=="fishery"?"fish":null;
                if (slot==null) return true;
                if (!(D(row["slots"],slot)>0)) return false;
                if (!Crops.TryGetValue(type,out var crop)) return true;
                if (!(row["crops"] is JArray crops)) return false;
                foreach (var c in crops.Values<string>())
                    if (c==crop) return true;
                return false;
            }

            void Index(bool detailed)
            {
                var primary=new HashSet<string>();
                foreach (var b in t.Rows("buildings"))
                {
                    string type=(string)b["id"];
                    if (!defaults.TryGetValue(type,out var def)) continue;
                    int i=0;
                    foreach (var x in def["outputs"] as JArray??CommodityNoItems)
                    {
                        string id=(string)x["good"];
                        if (D(x,"qty")>0 && ((i==0 && primary.Add(id)) || !maker.ContainsKey(id))) maker[id]=type;
                        i++;
                    }
                }
                if (!detailed) return;
                var active=new Dictionary<string,int>();
                var distinct=new List<string>();
                foreach (var b in buildings)
                {
                    int state=(int)b["state"];
                    if (!own.Contains(state)) continue;
                    string type=(string)b["type"], method=(string)b["method"];
                    var recipe=Method(b);
                    if (!Flag(b,"plot") && type!="plots" && b["into"]?.Type is null or JTokenType.Null)
                    {
                        foreach (string part in (method??"undefined").Split('+')) active[part]=active.GetValueOrDefault(part)+1;
                        if (recipe?["outputs"] is JArray outList)
                        {
                            distinct.Clear();
                            foreach (var x in outList)
                            {
                                string id=(string)x["good"];
                                if (distinct.Contains(id)) continue;
                                distinct.Add(id);
                                levels[(state,id)]=levels.GetValueOrDefault((state,id))+D(b,"levels",D(b,"built"));
                            }
                        }
                    }
                    if (method==null || !(recipe?["outputs"] is JArray outputs) || outputs.Count==0 || D(outputs[0],"qty")<=0) continue;
                    var a=WeeklyAccount.View(b["acct"]);
                    double k=(D(a,"made")!=0?D(a,"made"):D(a,"sold"))/D(outputs[0],"qty");
                    foreach (var side in Sides)
                    foreach (var line in recipe[side] as JArray??CommodityNoItems)
                    {
                        if (D(line,"qty")<=0) continue;
                        var key=((string)line["good"],side);
                        if (!amounts.TryGetValue(key,out var byType)) amounts[key]=byType=new Dictionary<string,JObject>();
                        if (!byType.TryGetValue(type,out var r)) byType[type]=r=new JObject { ["type"]=type };
                        NativeWorld.Put(r,"amount",D(r,"amount")+k*D(line,"qty"));
                        NativeWorld.Put(r,"levels",D(r,"levels")+D(b,Flag(b,"plot")?"built":"levels"));
                    }
                }
                var products=new Dictionary<string,HashSet<string>>();
                var missingMemo=new Dictionary<string,bool>();
                bool Missing(string id)
                {
                    if (id!=null && missingMemo.TryGetValue(id,out bool hit)) return hit;
                    bool miss;
                    if (!t.Has("techs")) miss=false;
                    else
                    {
                        var techs=t["techs"];
                        int i=techs.IndexOf(id);
                        miss=i<0 || At(s["nations"]["tech"],n*techs.Count+i)!=1;
                    }
                    if (id!=null) missingMemo[id]=miss;
                    return miss;
                }
                foreach (var row in t.Rows("methods").Concat(t.Rows("methodsteps")))
                {
                    string type=(string)row["building"];
                    var delta=row["delta"] as JObject;
                    if (string.IsNullOrEmpty(type) || (string)row["group"]=="alias" || (delta!=null && type=="plots")) continue;
                    var tech=delta==null ? t.Find("buildings",type)?["unlockTechs"] as JArray : null;
                    var needs=new JArray();
                    distinct.Clear();
                    foreach (var v in (row["needs"] as JArray??CommodityNoItems).Values<string>())
                    {
                        if (distinct.Contains(v)) continue;
                        distinct.Add(v);
                        if (Missing(v)) needs.Add((object)v);
                    }
                    foreach (var v in (tech??CommodityNoItems).Values<string>())
                    {
                        if (distinct.Contains(v)) continue;
                        distinct.Add(v);
                        if (Missing(v)) needs.Add((object)v);
                    }
                    foreach (var side in Sides)
                    foreach (var x in (delta??row)[side] as JArray??CommodityNoItems)
                    {
                        if (D(x,"qty")<=0) continue;
                        string id=(string)x["good"];
                        if (!uses.TryGetValue(id,out var list)) uses[id]=list=new List<JObject>();
                        list.Add(new JObject { ["side"]=side,["type"]=type,["name"]=row["name"]??row["id"],
                            ["qty"]=x["qty"],["needs"]=needs,["sites"]=active.GetValueOrDefault((string)row["id"]) });
                        if (side!="outputs" || delta!=null) continue;
                        if (!products.TryGetValue(type,out var set)) products[type]=set=new HashSet<string>();
                        set.Add(id);
                    }
                }
                foreach (var x in (s["sites"] as JArray??CommodityNoItems).Concat(s["fiscal"]?["queue"] as JArray??CommodityNoItems))
                {
                    int state=(int)x["state"]; string type=(string)x["type"];
                    if (!own.Contains(state) || Flag(x,"abandoned") || Flag(x,"done") || type=="plots" ||
                        !products.TryGetValue(type,out var set)) continue;
                    foreach (var id in set) queued[(state,id)]=queued.GetValueOrDefault((state,id))+D(x,"size");
                }
            }

            static JArray CommoditySortedUses(List<JObject> src)
            {
                var list=new JArray();
                if (src==null) return list;
                int c=src.Count;
                if (c==0) return list;
                var needs=new bool[c]; var sites=new int[c]; var order=new int[c];
                for (int i=0;i<c;i++) { needs[i]=src[i]["needs"].HasValues; order[i]=i; }
                for (int i=0;i<c;i++) sites[i]=(int)src[i]["sites"];
                if (c>1) Array.Sort(order,0,c,new CommodityUseOrder { Needs=needs,Sites=sites });
                for (int i=0;i<c;i++) list.Add(src[order[i]]);
                return list;
            }

            JArray Commodities(int cap,bool detailed,int selected)
            {
                Index(detailed);
                commodityNeedsByGood=null; commodityNeedsBroken=false;
                var output=new JArray(); var stock=s["stocks"];
                var mSupply=m["supply"]; var mDemand=m["demand"];
                bool cleared=false;
                if (detailed)
                {
                    int cells=G*nations.Length;
                    if (cells<0) throw new ArgumentOutOfRangeException("count");
                    for (int i=0;i<cells;i++)
                        if (At(mSupply,i)+At(mDemand,i)>0) { cleared=true; break; }
                }
                var goods=t["goods"]; bool services=t.Has("services");
                var mPrice=m["price"]; var mBase=m["base"]; var mFill=m["fill"]; var mBand=m["band"];
                var mLast=m["lastPrice"]; bool hasLast=mLast!=null;
                var sQty=stock["qty"]; var sIn=stock["inQty"]; var sStore=stock["store"];
                var fMade=flows["made"]; var fUsed=flows["used"]; var fIn=flows["shippedIn"]; var fOut=flows["shippedOut"]; var fSpoiled=flows["spoiled"];
                var hostMemo=detailed ? new Dictionary<(int,string),bool>() : null;
                for (int g=0;g<G;g++)
                {
                    var good=goods[g]; string id=(string)good["id"];
                    if (!services && (string)good["kind"] is "service" or "freight") continue;
                    int idx=cap*G+g;
                    var local=new JObject();
                    var item=new JObject { ["id"]=id,["name"]=string.IsNullOrEmpty((string)good["name"])?good["id"]:good["name"],
                        ["price"]=At(mPrice,idx),["base"]=At(mBase,idx),["local"]=local,["maker"]=maker.GetValueOrDefault(id) };
                    string hostType=null;
                    if (detailed)
                    {
                        var list=CommoditySortedUses(uses.GetValueOrDefault(id));
                        item["uses"]=list;
                        JToken mk=null;
                        foreach (var x in list)
                            if ((string)x["side"]=="outputs" && !x["needs"].HasValues) { mk=x["type"]; break; }
                        item["maker"]=mk;
                        hostType=(string)item["maker"];
                    }
                    double supply=0,demand=0,qty=0;
                    foreach (int st in states)
                    {
                        int i=st*G+g;
                        double shelf=At(sQty,i), inputs=At(sIn,i), store=At(sStore,i);
                        double sell=At(mSupply,i), buy=At(mDemand,i);
                        double held=shelf+inputs+store;
                        supply+=sell; demand+=buy; qty+=held;
                        double price=At(mPrice,i), basis=At(mBase,i);
                        var row=new JObject { ["price"]=price,["base"]=basis,["supply"]=sell,
                            ["demand"]=buy,["fill"]=At(mFill,i),["made"]=At(fMade,i,sell),["used"]=At(fUsed,i,buy),
                            ["imp"]=At(fIn,i),["exp"]=At(fOut,i),["balance"]=sell-buy,
                            ["stock"]=held,["shelf"]=shelf,["inputs"]=inputs,["store"]=store,["spoiled"]=At(fSpoiled,i) };
                        double band=At(mBand,i), ratio=price/basis;
                        row["band"]=band>0?"Short":band<0?"Glut":!(basis>0)?"no market":ratio<.75?"cheap":ratio<.9?"low":ratio<1.15?"normal":ratio<1.3?"high":"expensive";
                        if(hasLast) row["last"]=At(mLast,i);
                        if (detailed)
                        {
                            row["levels"]=levels.GetValueOrDefault((st,id)); row["queued"]=queued.GetValueOrDefault((st,id));
                            var hk=(st,hostType);
                            if (!hostMemo.TryGetValue(hk,out bool host)) hostMemo[hk]=host=Host(t["states"][st],hostType);
                            row["host"]=host;
                        }
                        local[State(st)]=row;
                    }
                    item["supply"]=supply; item["demand"]=demand; item["stock"]=qty;
                    if (detailed) Details(item,id,g,idx,cleared);
                    else
                    {
                        var samples=owner.prices.Prices(selected*G+g);
                        double first=0,last=0; int count=0;
                        foreach (var x in samples.Values<double>())
                        {
                            if (!(x>0 && !double.IsInfinity(x))) continue;
                            if (count==0) first=x;
                            last=x; count++;
                        }
                        if(count>1) { item["change"]=last/first-1; item["span"]=samples.Count; }
                    }
                    output.Add(item);
                }
                return output;
            }

            JObject Tariff(int g,bool import)
            {
                var nat=s["nations"]; int j=n*G+g;
                int law=(int)At(nat["tariffLevel"],n);
                double tax=law==0?0:law==1&&!import?.2:.5, subsidy=law==1&&import?.2:.5;
                string key=import?"tariffImp":"tariffExp";
                int wk=(int)At(nat[key+"Wk"],j,-1000000), age=(int)s["week"]-wk;
                bool active=wk> -1000000 && age<13;
                var steps=new JArray();
                string[] names=CommodityTariffNames;
                for (int i=3;i>=-3;i--)
                {
                    double cap=i<0 ? subsidy : tax;
                    steps.Add(new JObject { ["level"]=i,["name"]=names[i+3],["cap"]=cap,["rate"]=cap*(Math.Abs(i) switch { 1=>.25,2=>.5,3=>1,_=>0 }) });
                }
                return new JObject { ["level"]=At(nat[key],j,tax>0?1:0),["locked"]=active && age>1,
                    ["until"]=active ? wk+13 : (int?)null,["undoUntil"]=active && age<=1 ? wk+1 : (int?)null,["steps"]=steps };
            }

            // Builds the good -> need rows index once; on any failure the caller falls back to the original per-good scan.
            void BuildCommodityNeeds()
            {
                try
                {
                    var index=new Dictionary<string,List<JToken>>();
                    foreach (JToken r in t.Rows("needs"))
                    {
                        if (!(r["goods"] is JArray goodsList)) continue;
                        foreach (var x in goodsList)
                        {
                            string gid=(string)x["good"];
                            if (gid==null) continue;
                            if (!index.TryGetValue(gid,out var rows)) index[gid]=rows=new List<JToken>();
                            if (rows.Count==0 || !ReferenceEquals(rows[rows.Count-1],r)) rows.Add(r);
                        }
                    }
                    commodityNeedsByGood=index;
                }
                catch
                {
                    commodityNeedsByGood=null;
                    commodityNeedsBroken=true;
                }
            }

            static JObject CommodityNeed(JToken r)
            {
                var need=new JObject { ["name"]=r["name"]??r["id"],["wealth"]=r["values"] is JArray };
                if(r["values"] is JArray amounts)
                {
                    int first=-1,last=-1,i=0;
                    foreach (var v in amounts.Values<double>())
                    {
                        if (v>0) { if (first<0) first=i; last=i; }
                        i++;
                    }
                    need["from"]=first+1;
                    need["to"]=last+1;
                }
                else
                {
                    string first=null,last=null; bool any=false;
                    foreach (var key in CommodityNeedBands)
                    {
                        if (!(D(r["basket"],key)>0)) continue;
                        if (!any) { first=key; any=true; }
                        last=key;
                    }
                    if(any){ need["from"]=first; need["to"]=last; }
                }
                return need;
            }

            void Details(JObject item,string id,int g,int idx,bool cleared)
            {
                var overseas=new JArray();
                if(s["continent"]?["overseas"] is JObject ocean)
                {
                    double rate=At(s["nations"]["par"],n,1);
                    if(rate==0) rate=1;
                    var oSide=ocean["side"]; var oPrice=ocean["price"]; var oRef=ocean["ref"];
                    int regionIndex=0;
                    foreach(var region in t.Rows("overseas_regions"))
                    {
                        int cell=regionIndex++*G+g;
                        double direction=At(oSide,cell);
                        if(direction==0) continue;
                        overseas.Add(new JObject { ["region"]=region["id"],["name"]=region["name"]??region["id"],
                            ["side"]=direction>0?"buys":"sells",["price"]=At(oPrice,cell)/rate,["ref"]=At(oRef,cell)/rate });
                    }
                }
                item["overseas"]=overseas;
                item["history"]=owner.prices.Prices(idx);
                var orders=NativeOrderTally.Rows(w,n,g);
                if (orders["week"]?.Type==JTokenType.Integer)
                {
                    foreach (var row in orders["buy"].Concat(orders["sell"]))
                    foreach (var part in row["parts"] as JArray??CommodityNoItems)
                        if ((string)part["region"] is string region) part["regionName"]=t.Find("overseas_regions",region)?["name"]??region;
                    item["orders"]=orders;
                }
                JArray Side(string side) => amounts.TryGetValue((id,side),out var values)?
                    new JArray(values.Values.OrderByDescending(x=>D(x,"amount"))):new JArray();
                item["sold"]=Side("outputs"); item["bought"]=Side("inputs");
                item["duty"]=At(s["fiscal"]?["duty"],n*G+g);
                item["net"]=At(s["nations"]["dutyImp"],n*G+g)+At(s["nations"]["dutyExp"],n*G+g);
                item["tariffs"]=new JArray(Tariff(g,true),Tariff(g,false));
                var production=new Dictionary<int,double>(); var prices=new List<JObject>();
                var par=s["nations"]["par"] is JObject marker ? w.Column<double>(marker) : null;
                double supply=0,demand=0;
                var mSupply=m["supply"]; var mDemand=m["demand"]; var mPrice=m["price"]; var fMade=flows["made"];
                for (int st=0;st<nations.Length;st++)
                {
                    int i=st*G+g, country=nations[st];
                    double sell=At(mSupply,i), buy=At(mDemand,i), price=At(mPrice,i);
                    if (cleared ? sell+buy>0 : price>0)
                        prices.Add(new JObject { ["state"]=State(st),["price"]=price*Tariffs.FxRate(par,country,n),["own"]=country==n });
                    production[country]=production.GetValueOrDefault(country)+At(fMade,i,sell);
                    supply+=sell; demand+=buy;
                }
                double made=production.GetValueOrDefault(n);

                int count=prices.Count;
                var keys=new double[count]; var cheap=new int[count]; var dear=new int[count];
                for (int i=0;i<count;i++) { keys[i]=D(prices[i],"price"); cheap[i]=i; dear[i]=i; }
                if (count>1)
                {
                    var order=new CommodityPriceOrder { Keys=keys,Descending=false };
                    Array.Sort(cheap,0,count,order);
                    order.Descending=true;
                    Array.Sort(dear,0,count,order);
                }
                double itemPrice=D(item,"price");
                var cheapTop=new JArray();
                for (int i=0;i<count && i<5;i++) cheapTop.Add(prices[cheap[i]]);
                var dearTop=new JArray();
                for (int i=0;i<count && i<5;i++) dearTop.Add(prices[dear[i]]);
                var buyFrom=new JArray();
                for (int i=0,taken=0;i<count && i<40 && taken<3;i++)
                {
                    var x=prices[cheap[i]];
                    if (Flag(x,"own")) continue;
                    taken++;
                    if (D(x,"price")<itemPrice) buyFrom.Add(x);
                }
                var sellTo=new JArray();
                for (int i=0,taken=0;i<count && i<40 && taken<3;i++)
                {
                    var x=prices[dear[i]];
                    if (Flag(x,"own")) continue;
                    taken++;
                    if (D(x,"price")>itemPrice) sellTo.Add(x);
                }
                double total=0; int above=0, producers=0;
                foreach (var q in production.Values)
                {
                    total+=q;
                    if (q>made) above++;
                    if (q>0) producers++;
                }
                int k=count/2;
                item["world"]=new JObject { ["cheap"]=cheapTop,["dear"]=dearTop,
                    ["buy"]=buyFrom,
                    ["sell"]=sellTo,
                    ["median"]=count==0 ? (double?)null : count%2==1?keys[cheap[k]]:(keys[cheap[k-1]]+keys[cheap[k]])/2,
                    ["spread"]=cleared && count>0 && keys[cheap[0]]>0 ? keys[dear[0]]/keys[cheap[0]] : (double?)null,
                    ["supply"]=supply,["demand"]=demand,["made"]=made,["total"]=total,
                    ["rank"]=1+above,["producers"]=producers };

                if (commodityNeedsByGood==null && !commodityNeedsBroken) BuildCommodityNeeds();
                var needList=new JArray();
                if (commodityNeedsByGood!=null && id!=null)
                {
                    if (commodityNeedsByGood.TryGetValue(id,out var rows))
                        foreach (var r in rows) needList.Add(CommodityNeed(r));
                }
                else
                {
                    foreach (JToken r in t.Rows("needs"))
                    {
                        bool match=false;
                        if (r["goods"] is JArray goodsList)
                            foreach (var x in goodsList)
                                if ((string)x["good"]==id) { match=true; break; }
                        if (match) needList.Add(CommodityNeed(r));
                    }
                }
                item["needs"]=needList;
            }
        }
    }
}
```