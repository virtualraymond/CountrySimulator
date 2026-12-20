# ExplanationViewsPrices.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsPrices.cs`
- JavaScript reference: `worker/explain/prices.js`
- Model: claude-opus-5-5 (high effort); 15844 tokens in, 7977 out, about $0.22
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **`LiveRoute`: LINQ chain → single pass** (algorithmic complexity + allocations). The old code ran `OfType` → `Where` → `Where` → `OrderByDescending` → `ThenBy` → `FirstOrDefault`. That is an O(n log n) stable sort plus key/map buffers, enumerators and closures on every call. The new code walks the `JArray` once by index and keeps the running best. Ties keep the first element seen, exactly like the stable sort. Key order still uses `StringComparer.Ordinal`, which matches JS `String(a) < String(b)` on UTF-16 code units. Filter order and the number of `test` calls are unchanged. Estimated 3–10× for this function on large route lists (unmeasured). Route lookups for the price explainer go through here.
2. **`PriceServices` / `PriceService`: LINQ and closure → direct loops** (allocations + hot-path). In the usual `JArray` case the rows are gathered by a direct loop, with no `OfType`/`Where`/`ToArray` iterator chain. `Array.FindIndex` with a captured lambda is now a plain loop. Any non-`JArray` source still takes the original LINQ path, so exceptions stay identical. Estimated 1.5–3× for that part of `sprice` (unmeasured).
3. **`ration`: rule-text array is now `static readonly`** (allocations). The array was rebuilt on every call. `ElementAtOrDefault` is replaced by an equivalent bounds check: an out-of-range or negative index still gives `null`. Small, about 1.1× for that entry (unmeasured).
4. **`ImportParts`: each optional field (`subsidy`, `expTariff`, `impSub`, `tariff`) is read and converted once** (hot-path, removes a second JToken lookup and conversion). The values are identical, including NaN. Negligible to about 1.05× (unmeasured).

**Considered and left out:** caching the `NativeWorld.RouteView` result between the two `LiveRoute` calls made from `PriceLocal`. The world can change between calls, and safe invalidation needs knowledge from other files.

## Risks

- **`LiveRoute`:** the `(string)r["key"]` conversion now runs for every candidate as it is found, rather than inside the sorter. Results are identical. Only a malformed route whose `key` is a non-string-convertible token could throw at a slightly different moment, and it would have thrown in the original as well.
- Otherwise none.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        static readonly string[] PriceEconRules = {
            "Traditionalism: the crown first, then the Aristocrats, then the rest",
            "Laissez-Faire: highest bidders first",
            "Interventionism: staples to pops first, then highest bidders",
            "Command Economy: the plan order" };

        int PriceWidth => (int)w["dims"]["nGoods"];
        int PriceNation(int s) => s < 0 ? -1 : (int)Get(w["states"],"nation",s);
        static string PriceLabel(JObject row) => (string)row?["name"] ?? (string)row?["id"];
        static JObject PriceExtra(string unit,string link=null)
        {
            var o = new JObject();
            if(unit!=null) o["unit"]=unit;
            if(link!=null) o["link"]=link;
            return o;
        }
        static JObject PriceResidual(string key,string text,string neg,string icon="scales") =>
            new JObject { ["key"]=key, ["label"]=text, ["labelNeg"]=neg, ["icon"]=icon };
        static JObject PriceModel(string id,string title,string icon,string unit,double value,bool sum,JArray lines) =>
            new JObject { ["id"]=id, ["title"]=title, ["icon"]=icon, ["unit"]=unit, ["value"]=value,
                ["sum"]=sum, ["lines"]=lines, ["links"]=new JArray() };
        public string EndName(int x) => x<0 ? (string)Row("overseas_regions",~x)?["id"] ?? $"region {~x}" : (string)Row("states",x)["id"];
        public string EndLabel(int x) => PriceLabel(Row(x<0?"overseas_regions":"states",x<0?~x:x)) ?? EndName(x);
        IEnumerable<JObject> PriceRoutes(int g) =>
            (NativeWorld.RouteView((w["trade"] as JObject)?["routes"],good:g) as JArray ?? new JArray()).OfType<JObject>().Where(r=>(int)r["good"]==g);
        static bool PriceLive(JObject r) => (double?)r["flow"]>0 && string.IsNullOrEmpty((string)r["blocked"]);

        public JObject LiveRoute(int g,Func<JObject,bool> test)
        {
            var routes=NativeWorld.RouteView((w["trade"] as JObject)?["routes"],good:g) as JArray;
            if(routes==null) return null;
            JObject best=null;
            double bestFlow=0;
            string bestKey=null;
            var cmp=StringComparer.Ordinal;
            int n=routes.Count;
            for(int k=0;k<n;k++)
            {
                if(!(routes[k] is JObject r)) continue;
                if((int)r["good"]!=g) continue;
                if(!(PriceLive(r) && (double?)r["srcPrice"]>0 && test(r))) continue;
                double flow=(double)r["flow"];
                string key=(string)r["key"];
                if(best==null || flow>bestFlow || (flow==bestFlow && cmp.Compare(key,bestKey)<0))
                {
                    best=r; bestFlow=flow; bestKey=key;
                }
            }
            return best;
        }

        public JArray ImportParts(JObject r,int s)
        {
            int src=(int)r["src"], a=PriceNation(src), b=PriceNation(s);
            string good=(string)Row("goods",(int)r["good"])["id"];
            double fx=NativeTrade.Convert(world,1,a,b), price=(double)r["srcPrice"], border=(double?)r["border"]??0;
            var modes=r["modes"] is JObject obj ? JArray.FromObject(world.Column(obj)) : r["modes"] as JArray ?? new JArray();
            var parts=new JArray(
                Line("source",$"Source price in {EndLabel(src)}"+(Math.Abs(fx-1)>1e-9?", in our money":""),"coin",price*fx,
                    PriceExtra(null,src<0?null:$"price:{EndName(src)}:{good}")),
                Line("freight","Freight","wagon",(double?)r["freightUnit"]??0,
                    new JObject { ["link"]="route:"+r["key"], ["modes"]=modes }));
            if(a!=b)
            {
                parts.Add(Line("fx_fee","Exchange fee","coin",border*.005));
                parts.Add(Line("tariff","Tariff","tax",((double?)r["tariff"]??0)*border,
                    PriceExtra(null,$"tariff:{Row("nations",b)["id"]}:{good}")));
            }
            double subsidy=(double?)r["subsidy"]??0;
            if(subsidy!=0) parts.Add(Line("subsidy","Export subvention","coin",-subsidy*price*fx));
            double expTariff=(double?)r["expTariff"]??0;
            if(expTariff!=0) parts.Add(Line("exp_tariff","Export tariff","tax",expTariff*price*fx));
            double impSub=(double?)r["impSub"]??0;
            if(impSub!=0) parts.Add(Line("imp_subsidy","Import subvention","coin",-impSub*border));
            parts.Add(Line("margin","Traders' margin","trade",.03*price*fx));
            return parts;
        }

        partial void Prices(string kind,string[] args,string id,ref JObject entry)
        {
            switch(kind)
            {
                case "price": entry=PriceLocal(args,id); break;
                case "plevel": entry=PriceLevelEntry(args,id); break;
                case "marketorders": entry=PriceOrders(args,id); break;
                case "oprice": entry=PriceOverseas(args,id); break;
                case "sprice": entry=PriceService(args,id); break;
                case "glut": case "ration":
                    int s=Idx("states",args[0]),g=Idx("goods",args[1]),i=s*PriceWidth+g;
                    var m=w["markets"];
                    string name=PriceLabel(Row("goods",g));
                    double d=Get(m,"demand",i),fill=Get(m,"fill",i),supply=Get(m,"supply",i);
                    if(kind=="glut")
                    {
                        double value=Math.Max(0,supply-Math.Min(supply,fill*d));
                        entry=PriceModel(id,"Unsold "+name,"pallet","qty",value,true,
                            Ledger(value,new JArray(Line("supply","Offered","supply",supply)),PriceResidual("sold","Sold",null,"demand")));
                        break;
                    }
                    var rules=PriceEconRules;
                    int law=(int)Get(w["nations"],"econ",PriceNation(s),-1);
                    string rule=(law>=0 && law<rules.Length) ? rules[law] : null;
                    entry=PriceModel(id,"Rationing: "+name,"warning","pct",fill,false,new JArray(
                        Info("orders","Orders","demand",d,PriceExtra("qty")),Info("filled","Filled","supply",fill*d,PriceExtra("qty")),
                        Info("rule",rule??"Rule","scales",null,new JObject { ["word"]=true })));
                    entry["open"]=new JObject { ["screen"]="laws", ["tab"]="economic_system" };
                    entry["hint"]="When orders at this price exceed offers, the economic system law decides who gets the available goods.";
                    break;
            }
        }

        JObject[] PriceServices()
        {
            if(t["services"]?["rows"] is JArray svc)
            {
                var list=new List<JObject>(svc.Count);
                for(int k=0;k<svc.Count;k++) if(svc[k] is JObject o) list.Add(o);
                return list.ToArray();
            }
            var goodsRows=t["goods"]["rows"];
            if(goodsRows is JArray ga)
            {
                var list=new List<JObject>();
                for(int k=0;k<ga.Count;k++)
                {
                    if(!(ga[k] is JObject r)) continue;
                    string kindStr=(string)r["kind"];
                    if(kindStr=="service" || kindStr=="freight") list.Add(r);
                }
                return list.ToArray();
            }
            return goodsRows.OfType<JObject>().Where(r=>(string)r["kind"]=="service" || (string)r["kind"]=="freight").ToArray();
        }

        JObject PriceService(string[] args,string id)
        {
            var rows=PriceServices();
            int s=Idx("states",args[0]);
            if(!int.TryParse(args[1],out int k))
            {
                k=-1;
                string want=args[1];
                for(int j=0;j<rows.Length;j++) if((string)rows[j]["id"]==want) { k=j; break; }
            }
            if(k<0) throw new ArgumentException($"explain: unknown service \"{args[1]}\"");
            int i=s*rows.Length+k;
            var sv=w["services"];
            double value=Get(sv,"price",i);
            string key=(string)rows[k]["id"];
            var lines=Ledger(value,new JArray(Line("last","Last week","coin",Get(sv,"lastPrice",i))),
                PriceResidual("change","Change this week ▲","Change this week ▼","trend"));
            lines.Add(Info("expected","Expected price (decisions read it)","trend",Get(sv,"pe",i,value),PriceExtra("money")));
            if(sv["floor"] is JObject) lines.Add(Info("floor","Lowest ask (running cost)","pallet",Get(sv,"floor",i)*Get(sv,"base",i)));
            var e=PriceModel(id,$"{key} in {EndLabel(s)}","s-"+key,"money",value,true,lines);
            e["extraInfo"]=lines.Count-2;
            e["spark"]=new JObject { ["field"]="sPrice",["axis"]="SV",["index"]=i };
            e["hint"]=Get(sv,"band",i)<0?"Running below cost: the carriers sell at their running cost.":
                "Set here, not traded: carriers with spare capacity ask less, those running full ask more.";
            return e;
        }
    }
}
```