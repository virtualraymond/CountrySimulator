# ExplanationViewsStaffPlots.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsStaffPlots.cs`
- JavaScript reference: `worker/explain/staff.js`
- Model: claude-opus-5-5 (high effort); 14752 tokens in, 11083 out, about $0.28
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked by expected gain. All estimates are **unmeasured**.

1. **Allocations / hot path: arable-land scan over buildings and sites.** When `w["buildings"]` / `w["sites"]` is a `JArray`, it is walked with an indexed `for` loop over a hoisted count. This removes the `IEnumerable<JToken>` enumerator. Each building's `capacity` is now read and converted once instead of twice; the condition order is unchanged. Any other token shape still goes through the original `foreach`. Expected **~1.3–2×** on the O(buildings + sites) scan, which dominates `plots:<state>`.
2. **Hot path: nation branch of `StaffPlots`.** `(int)w["dims"]["nStates"]` was re-evaluated (two lookups plus a conversion) on every loop iteration; it is now evaluated once. `w["states"]` is also hoisted. `Row("states",s)` was called twice per contributing state and is now called once. Expected **~1.3–1.6×** on that loop.
3. **Allocations / algorithmic: `StaffReturn` candidate filter and best pick.**
   - The `OfType().Where().ToArray()` chain is replaced by one manual pass into a `List<JObject>`.
   - `OrderByDescending(...).FirstOrDefault()` is replaced by an O(n) scan. The scan computes each gap once and keeps the first element whose gap is strictly greater by `double.CompareTo`. This is exactly the element the stable descending sort returns first, including when gaps are NaN, and every key is still computed, so exceptions are the same.
   - This removes the LINQ iterators, closures and the sort buffer. Expected **~1.1×** on the call overall, because `Candidates`/`PrivateQuote` dominate.
4. **Hot path: state branch hoists.** `lp["ids"]` is hoisted out of the profession loop. `(int)lp["co"]` is read once, and only on the same short-circuit path as before. Expected **<1.1×**.
5. **Hot path: single `Row` call.** `Row("states",state)` is reused for the slots check and the title, instead of being looked up twice. It is computed in the same place as the first original call, so call order is unchanged. Expected **negligible**.

## Risks

- **None** for the changes above. Evaluation order, short-circuiting and the elements visited are all preserved, and non-`JArray` collections fall back to the original code.
- **Not done (needs other files): per-state index.** A cached per-state index of arable buildings and sites would make the scan O(entries in the state) instead of O(all), an order-of-magnitude gain for large worlds. It needs an invalidation hook from the simulation when buildings or sites change, so it is left out.
- **Not done (needs other files): double `PrivateQuote` call.** `PrivateQuote` is still called twice for the chosen candidate, as in the JS. Reusing the first result is only safe if `NativeInvestment.PrivateQuote` is proven idempotent.
- **Not done (needs other files): replacing `Get` with direct array access.** Replacing `Get(h,"onPlot",…)` etc. with direct typed-array indexing needs `Get`'s semantics (defaults, typed arrays), which live in another file.

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        static bool StaffArable(string type) => type is "farm" or "opiump" or "orchard" or "cottonp" or "sugarp"
            or "tobaccop" or "teap" or "coffeep" or "silkp" or "vineyard" or "stock";

        JObject StaffPlots(string key,string id)
        {
            var h=w["households"] as JObject;
            var l=w["labour"] as JObject;
            int state=StaffTables["states"].IndexOf(key);
            int nation=state<0 ? StaffTables["nations"].IndexOf(key) : -1;
            if(state<0 && nation<0) state=Idx("states",key);
            if(!(h?["onPlot"] is JObject))
                return StaffEntry(id,"In Subsistence Farming","plot","qty",0,new JArray(),new JArray(),
                    "Subsistence farming for unemployed workers is not in this game.");
            var parts=new JArray();var extra=new JArray();
            var lp=NativeLabour.Parameters(world);
            double total=0;
            if(state>=0)
            {
                int np=(int)lp["nP"];
                var ids=lp["ids"];
                for(int p=0;p<np;p++)
                {
                    double v=Get(h,"onPlot",state*np+p);
                    if(!(v>0)) continue;
                    parts.Add(Line("p_"+((string)ids?[p]??p.ToString()),StaffProf(p),"worker",v));
                    total+=v;
                }
                total=Get(h,"onPlotS",state,total);
                bool rural=Get(h,"rural",state)!=0;
                double land=rural?Get(l,"plotP0",state):0;
                int co;
                if(rural && StaffYes(lp["test"]) && (co=(int)lp["co"])>=0)
                    land=Math.Max(land,NativeLabour.Workers(world,state,co));
                extra.Add(Info("rural",rural?"Rural state: the unemployed may take up subsistence farming":"Not rural: no subsistence farming for the unemployed","state",null,StaffWord()));
                var srow=Row("states",state);
                if((srow["slots"] as JObject)?["arable"] is JValue arable && arable.Type is JTokenType.Float or JTokenType.Integer)
                {
                    double used=0;
                    var buildings=w["buildings"];
                    if(buildings is JArray ba)
                    {
                        for(int i=0,cnt=ba.Count;i<cnt;i++)
                        {
                            var b=ba[i];
                            if((int)b["state"]!=state) continue;
                            if(StaffYes(b["plot"]) || StaffYes(b["closed"])) continue;
                            double cap=(double)b["capacity"];
                            if(cap>0 && StaffArable((string)b["type"])) used+=cap;
                        }
                    }
                    else
                    {
                        foreach(var b in buildings) if((int)b["state"]==state && !StaffYes(b["plot"]) && !StaffYes(b["closed"]) &&
                            (double)b["capacity"]>0 && StaffArable((string)b["type"])) used+=(double)b["capacity"];
                    }
                    var sites=w["sites"];
                    if(sites is JArray sa)
                    {
                        for(int i=0,cnt=sa.Count;i<cnt;i++)
                        {
                            var site=sa[i];
                            if((int)site["state"]==state && !StaffYes(site["done"]) && !StaffYes(site["abandoned"]) &&
                                !(site["retool"] is JObject) && StaffArable((string)site["type"])) used+=(double)site["size"];
                        }
                    }
                    else
                    {
                        foreach(var site in sites) if((int)site["state"]==state && !StaffYes(site["done"]) && !StaffYes(site["abandoned"]) &&
                            !(site["retool"] is JObject) && StaffArable((string)site["type"])) used+=(double)site["size"];
                    }
                    extra.Add(StaffFact("arable","Arable land (levels)","plot",arable,"qty"));
                    extra.Add(StaffFact("farmed","Held by farms, plantations and livestock, sites included (levels)","lock",used,"qty"));
                }
                extra.Add(StaffFact("land","Plot jobs: free arable land × half a farm level's staff","plot",land,"qty"));
                extra.Add(StaffFact("income","Food a plot worker eats a week (valued at the staple price)","grain",At(l?["plotWage"],state),"money"));
                extra.Add(Info("rule","They take a wage job paying 10% more than the plot","hire",null,StaffWord()));
                var lines=Ledger(total,parts,new JObject {["key"]="other",["label"]="Other",["icon"]="info"});
                StaffAppend(lines,extra);
                var entry=StaffEntry(id,"In Subsistence Farming in "+((string)srow["name"]??(string)srow["id"]),"plot","qty",total,lines,
                    new JArray("jobless:"+srow["id"]),"At work on the family land, not counted as unemployed. They eat what they grow; nothing is sold.",true);
                entry["extraInfo"]=extra.Count;
                return entry;
            }
            else
            {
                double workers=0;
                int nStates=(int)w["dims"]["nStates"];
                var states=w["states"];
                for(int s=0;s<nStates;s++)
                {
                    if((int)Get(states,"nation",s)!=nation) continue;
                    workers+=Get(h,"labour",s);
                    double v=Get(h,"onPlotS",s);
                    if(!(v>0)) continue;
                    var r=Row("states",s);
                    string sid=(string)r["id"];
                    parts.Add(Line("s_"+sid,(string)r["name"]??sid,"state",v,StaffLink("plots:"+sid)));
                    total+=v;
                }
                extra.Add(StaffFact("share","Share of workers","worker",workers>0?total/workers:0,"pct"));
                var row=Row("nations",nation);
                var lines=Ledger(total,parts,new JObject {["key"]="other",["label"]="Other",["icon"]="info"});
                StaffAppend(lines,extra);
                var entry=StaffEntry(id,"In Subsistence Farming in "+((string)row["name"]??(string)row["id"]),"plot","qty",total,lines,
                    new JArray("jobless:"+row["id"]),"At work on the family land, not counted as unemployed.",true);
                entry["extraInfo"]=extra.Count;
                return entry;
            }
        }

        static string StaffHold(string code) => code switch {
            "owners_cash"=>"insufficient pool cash and bank credit", "minimum_size"=>"below the minimum project size",
            "below_hurdle"=>"return not above the hurdle","no_imports"=>"new line: buyers here order no more than the state already makes",
            "state_return"=>"it does not pay in this state","mothballed"=>"idle levels reopen first",
            "limit"=>"no room left (land, deposits or harbour)","no_staff"=>"too few local workers for a new level",
            "low_employment"=>"its levels here are under 80% employed and stopped hiring", _=>code
        };

        JObject StaffReturn(string[] args,string id)
        {
            int n=Idx("nations",args[0]);string type=args[1];
            if(StaffTables.Find("buildings",type)==null) throw new ArgumentException($"explain: unknown building type \"{type}\"");
            bool active=(w["invest"] as JObject)?["profitRing"] is JObject;
            var lines=new JArray();
            var entry=StaffEntry(id,"Return: "+StaffType(type),"trend","pct",null,lines,new JArray(),
                active?"Investors of this nation cannot build this type now (law, technology or resource).":"Investment is not in this game.");
            if(!active) return entry;
            int s=args.Length>2 && args[2]!="" ? Idx("states",args[2]) : -1;
            var candidates=new List<JObject>();
            foreach(var item in NativeInvestment.Candidates(world,new JArray(),new JObject(),n,n,reportType:type))
                if(item is JObject xo && (string)xo["type"]==type) candidates.Add(xo);
            for(int i=0;i<candidates.Count;i++) NativeInvestment.PrivateQuote(world,n,candidates[i]);
            JObject c=null;
            if(s>=0)
            {
                for(int i=0;i<candidates.Count;i++)
                    if((int)candidates[i]["state"]==s) { c=candidates[i]; break; }
            }
            else if(candidates.Count>0)
            {
                // first element with the largest gap (stable descending order, double.CompareTo semantics)
                c=candidates[0];
                double best=(double)c["perUnit"]["ret"]-(double)c["perUnit"]["hurdle"];
                for(int i=1;i<candidates.Count;i++)
                {
                    var x=candidates[i];
                    double k=(double)x["perUnit"]["ret"]-(double)x["perUnit"]["hurdle"];
                    if(best.CompareTo(k)<0) { best=k; c=x; }
                }
            }
            if(c==null) return entry;
            string hold=(string)NativeInvestment.PrivateQuote(world,n,c)["why"];
            var u=c["perUnit"];
            lines.Add(StaffFact("exp","Expected annual profit per unit","coin",u["exp"],"money"));
            lines.Add(StaffFact("cost","Cost to build a unit (construction and materials, + 10%)","crane",u["cost"],"money"));
            lines.Add(StaffFact("raw","Return = profit ÷ cost","trend",u["raw"],"pct"));
            lines.Add(StaffFact("short","Construction time adjustment","warning",(double)u["ret"]-(double)u["raw"],"pct"));
            lines.Add(StaffFact("ret","Return","trend",u["ret"],"pct"));
            lines.Add(StaffFact("hurdle","Required return from borrowing share × loan rate","hurdle",u["hurdle"],"pct"));
            lines.Add(StaffFact("coming","Share of supply already being built (taken off the profit)","crane",u["coming"],"pct"));
            lines.Add(Info("place","Best place: "+Row("states",(int)c["state"])["id"]+(StaffYes(c["place"]?["newLine"])?" (a new line there)":""),"state",null,StaffWord()));
            lines.Add(Info("verdict",hold!=null?"Held: "+StaffHold(hold):"Investors would build it",hold!=null?"warning":"check",null,StaffWord()));
            entry["value"]=u["ret"];
            entry["hint"]="A type is judged by its return across the nation; it grows only where it pays in the state itself and workers are free.";
            return entry;
        }
    }
}
```