# IndustryMethods.cs (act)

- C# file: `Unity/Assets/Simulation/Native/IndustryMethods.cs`
- JavaScript reference: `ui/screens/building.js`
- Model: claude-opus-5-5 (high effort); 40370 tokens in, 30872 out, about $0.78
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Cached `w.Column<double>` arrays.** Area: algorithmic complexity and hoisting invariant work.
   - The market price, labour wage, service price and fertility columns were converted on every `Price`, `Wage` and service lookup, and once per card. Those lookups run per input/output line, per staff job and per equipment item.
   - Each column is now converted once per `Read`, lazily, at the same first point as before. The `labourParams` values (`nP`, `generic`) and the goods count are cached with them.
   - If `Column` walks the token array (states × goods), each lookup drops from O(S·G) to O(1).
   - Estimate: 5–50× on `Read` (unmeasured).

2. **Memoised `tables.Find` per (table, id).** Area: hash lookups.
   - `Row()` is called many times per card through `Id()`, `Failures()`, `Reach()` and `Equipment()`, as are the `methods`/`buildings` lookups. Each distinct id is now resolved once.
   - Estimate: 2–5× on the gate and `Id` paths if `Find` scans (unmeasured).

3. **Single pass over `methodsteps` in the constructor.** Area: algorithmic complexity.
   - The table was rescanned once per method group, O(G·R). It is now bucketed in one pass, O(R), and each bucket goes through the same stable `OrderBy(step)`.
   - Estimate: 2–4× on construction (unmeasured).

4. **`JObject.FromObject(new {…})` replaced by direct `JObject` construction.** Area: allocations, no reflection or serializer.
   - Same property order and the same token types, including the null `wage` token.
   - Used only when `JsonConvert.DefaultSettings == null`. Otherwise it falls back to the original `FromObject`, so output is byte-identical either way.
   - Estimate: 5–20× for those objects, small overall (unmeasured).

5. **Sums accumulated while building rows.** Area: avoiding repeated conversion.
   - Revenue, input cost and equipment cost are summed as the line and bill rows are built, instead of read back with `JArray.Sum`. Summation order and operands are identical.
   - The equipment closure became a static method.
   - Estimate: 1.2–1.5× on `Card`/`Compare` (unmeasured).

6. **Memoised table lookups by index and id.** Area: caching.
   - Goods index, profession index, good id and profession id are each looked up once.
   - Estimate: 1.1–1.3× (unmeasured).

7. **LINQ, iterator, closure and enumerator removal.** Area: allocations.
   - `Reach` now uses a reused failure buffer and plain loops. The duplicate check on `added` uses a loop and stays lazy.
   - `Failures(...).FirstOrDefault()` became `FirstFailure`, which is just as lazy.
   - The staff-delta key union, the "saved" profession pick (a stable minimum), the label search, card building and the `Labour`/`Rest` closures are all plain code now.
   - Estimate: 1.1–1.3× (unmeasured).

8. **Cached `heads` and river flag.** Area: hoisting.
   - Head count of the active card is computed once per active card instead of once per compared card.
   - The state's river flag is cached.
   - Estimate: <1.1× (unmeasured).

## Risks

- **Column caching (1):** assumes nothing writes to `w.State` during one `Read` call. Nothing in this file writes to it, and `NativeMethodGates.Inspect`/`StepOpen` are read-only queries. If either did mutate wage, price or fertility arrays mid-read, the results would differ.
- **Find and index memos (2, 6):** assume `GameTables` contents are immutable during a `Read`, which is standard for static tables.
- **Bucketing `methodsteps` (3):** results are identical. Only on a malformed `methodsteps` row (a non-string `building` or `group`, or a non-integer `step`) could a different one of several exceptions surface first.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // A card changes a single method group. All prices and staffing refer to
    // the resulting mix at the building's full capacity, before tax and interest.
    public sealed class IndustryMethods
    {
        readonly NativeWorld w;
        readonly GameTables tables;
        readonly Recipes recipes;
        readonly int n,s,index;
        readonly JObject bd,current,baseline;
        readonly string type;
        readonly double capacity;
        readonly int[] owners;
        readonly Dictionary<string,JObject[]> options = new Dictionary<string,JObject[]>();
        readonly Dictionary<string,double> installed = new Dictionary<string,double>();
        readonly double total;
        readonly string[] services;

        // caches (valid for the lifetime of one Read; tables and state are not mutated meanwhile)
        readonly Dictionary<string,Dictionary<string,JObject>> finds = new Dictionary<string,Dictionary<string,JObject>>();
        readonly Dictionary<int,string> goodIds = new Dictionary<int,string>();
        readonly Dictionary<int,string> profIds = new Dictionary<int,string>();
        readonly Dictionary<string,int> goodIndex = new Dictionary<string,int>();
        readonly Dictionary<string,int> profIndex = new Dictionary<string,int>();
        readonly List<(string group,int min,string by)> failBuf = new List<(string group,int min,string by)>();
        double[] priceCol; int goodsCount;
        double[] serviceCol;
        double[] wageCol; JToken wageLp; int wageNP; int wageGeneric; bool wageGenericSet;
        bool yieldSet; double yieldValue;
        bool riverSet; bool stateRiver;
        string[] serviceIds;
        JObject headsFor; double headsValue;

        public static JObject Read(NativeWorld world,int index)
        {
            var t = NativeData.Tables(world.Data);
            if (!t.Has("methods") || index < 0 || index >= ((JArray)world.State["buildings"]).Count) return null;
            var b = (JObject)world.State["buildings"][index];
            if ((bool?)b["plot"] == true || !t.Rows("methods").Any(x => (string)x["building"] == (string)b["type"])) return null;
            return new IndustryMethods(world,t,b,index).Read();
        }

        IndustryMethods(NativeWorld world,GameTables t,JObject building,int b)
        {
            w = world;
            tables = t;
            bd = building;
            index = b;
            type = (string)bd["type"];
            s = (int)bd["state"];
            owners = w.Column<int>(w.State["states"]["nation"]);
            n = owners[s];
            capacity = (double)bd["capacity"];
            recipes = Recipes.Shared(t);
            services = (t.Has("services") ? t.Rows("services") : t.Rows("goods").Where((_,i) => MarketOrder.ServiceSlot(t,i)))
                .Select(x => (string)x["id"]).ToArray();
            current = NativeMethodGates.Parts(t,(string)bd["method"]);
            baseline = Staff(recipes.ForBuilding(bd));
            options["technique"] = t.Rows("methods").Where(x => (string)x["building"] == type).OrderBy(x => (int)x["order"]).ToArray();
            var groups = current ?? NativeMethodGates.Parts(t,(string)options["technique"][0]["id"]);
            var names = new List<string>();
            foreach (var group in groups.Properties().Skip(2)) names.Add(group.Name);
            if (names.Count > 0)
            {
                var buckets = new Dictionary<string,List<JObject>>(names.Count);
                foreach (var name in names) buckets[name] = new List<JObject>();
                foreach (var x in t.Rows("methodsteps"))
                {
                    if ((string)x["building"] != type) continue;
                    string g = (string)x["group"];
                    if (g != null && buckets.TryGetValue(g,out var list)) list.Add(x);
                }
                foreach (var name in names)
                    options[name] = buckets[name].OrderBy(x => (int)x["step"]).ToArray();
            }
            foreach (JObject other in w.State["buildings"])
            {
                if ((bool?)other["closed"] == true || (bool?)other["plot"] == true || (string)other["type"] != type ||
                    owners[(int)other["state"]] != n || !((double)other["capacity"] > 0)) continue;
                var id = recipes.ForBuilding(other).Id;
                double size = (double)other["capacity"];
                total += size;
                installed.TryGetValue(id,out double amount);
                installed[id] = amount + size;
            }
        }

        JObject Find(string table,string id)
        {
            if (id == null) return tables.Find(table,id);
            if (!finds.TryGetValue(table,out var memo)) { memo = new Dictionary<string,JObject>(); finds[table] = memo; }
            if (!memo.TryGetValue(id,out var row)) { row = tables.Find(table,id); memo[id] = row; }
            return row;
        }

        JObject Row(JObject parts,string group)
        {
            string table = group == "technique" ? "methods" : "methodsteps";
            return Find(table,(string)parts?[group]);
        }

        string GoodId(int i)
        {
            if (!goodIds.TryGetValue(i,out var id)) { id = (string)tables["goods"][i]["id"]; goodIds[i] = id; }
            return id;
        }

        string ProfessionId(int i)
        {
            if (!profIds.TryGetValue(i,out var id)) { id = (string)tables["professions"][i]["id"]; profIds[i] = id; }
            return id;
        }

        int GoodIndex(string id)
        {
            if (!goodIndex.TryGetValue(id,out int g)) { g = tables["goods"].IndexOf(id); goodIndex[id] = g; }
            return g;
        }

        int ProfessionIndex(string id)
        {
            if (!profIndex.TryGetValue(id,out int p)) { p = tables["professions"].IndexOf(id); profIndex[id] = p; }
            return p;
        }

        string ServiceId(int i)
        {
            if (serviceIds == null) serviceIds = new string[services.Length];
            return serviceIds[i] ?? (serviceIds[i] = "service:" + services[i]);
        }

        bool StateRiver()
        {
            if (!riverSet) { stateRiver = (bool?)tables["states"][s]["river"] == true; riverSet = true; }
            return stateRiver;
        }

        string Id(JObject parts)
        {
            string id = (string)parts["technique"];
            foreach (var p in parts.Properties().Skip(2))
                if ((int?)Row(parts,p.Name)?["step"] > 0) id += "+" + (string)p.Value;
            return id;
        }

        JObject[] Steps(string group) => group != "technique" && options.TryGetValue(group,out var steps) ? steps : Array.Empty<JObject>();

        static JObject FirstStepAtLeast(JObject[] steps,int min)
        {
            for (int i = 0; i < steps.Length; i++)
                if ((int)steps[i]["step"] >= min) return steps[i];
            return null;
        }

        void CollectFailures(JObject parts,List<(string group,int min,string by)> into)
        {
            foreach (var part in parts.Properties().Skip(1))
            {
                var row = Row(parts,part.Name);
                if (!(row?["gates"] is JArray gates)) continue;
                foreach (var gate in gates)
                {
                    string group = (string)gate["group"];
                    int min = (int)gate["min"];
                    int have = (int?)Row(parts,group)?[group == "technique" ? "order" : "step"] ?? 0;
                    if (have < min) into.Add((group,min,(string)row["name"]));
                }
            }
        }

        (string group,int min,string by) FirstFailure(JObject parts)
        {
            foreach (var part in parts.Properties().Skip(1))
            {
                var row = Row(parts,part.Name);
                if (!(row?["gates"] is JArray gates)) continue;
                foreach (var gate in gates)
                {
                    string group = (string)gate["group"];
                    int min = (int)gate["min"];
                    int have = (int?)Row(parts,group)?[group == "technique" ? "order" : "step"] ?? 0;
                    if (have < min) return (group,min,(string)row["name"]);
                }
            }
            return default((string group,int min,string by));
        }

        void Reach(JObject parts,string keep,JArray added)
        {
            var failed = failBuf;
            for (int i=0;i<6;i++)
            {
                failed.Clear();
                CollectFailures(parts,failed);
                if (failed.Count == 0) break;
                for (int k = 0; k < failed.Count; k++)
                {
                    var f = failed[k];
                    if (f.group == keep) continue;
                    var steps = Steps(f.group);
                    JObject step = null;
                    for (int j = 0; j < steps.Length; j++)
                    {
                        var x = steps[j];
                        if ((int)x["step"] >= f.min &&
                            (keep == null || (NativeMethodGates.StepOpen(w,tables,n,x) &&
                            ((bool?)x["river"] != true || StateRiver()))))
                        { step = x; break; }
                    }
                    if (step == null) continue;
                    parts[f.group] = step["id"];
                    if (added != null)
                    {
                        bool dup = false;
                        string name = null;
                        bool nameRead = false;
                        foreach (var a in added)
                        {
                            if (!nameRead) { name = (string)step["name"]; nameRead = true; }
                            if ((string)a == name) { dup = true; break; }
                        }
                        if (!dup) added.Add(step["name"]);
                    }
                }
            }
            failed.Clear();
        }

        JObject Restriction(string id)
        {
            var (code,group,cause) = NativeMethodGates.Inspect(w,tables,n,id,s);
            if (code == null) return null;
            string text;
            switch (code)
            {
                case "principle":
                    string key = (string)cause["group"];
                    var name = (string)w.Data["politicsConstants"]["PRINCIPLES"]["GROUPS"][key]?["name"] ?? key;
                    text = "needs the Trade League principle " + name + " " + cause["level"];
                    break;
                case "tech": text = "needs " + ((string)cause["needsText"] ?? "a technology"); break;
                case "law": text = "forbidden by " + cause["name"]; break;
                case "gate":
                    var step = Steps(group).FirstOrDefault(x => (int)x["step"] >= (int)cause["min"]);
                    text = "needs " + ((string)step?["name"] ?? group + " step " + cause["min"]) + " here";
                    break;
                case "river": text = "needs a river in the state"; break;
                default: text = "unknown method"; break;
            }
            return new JObject { ["code"]=code,["text"]=text,["group"]=group };
        }

        double Wage(int prof)
        {
            if (wageCol == null)
            {
                var lp = w.Data["labourParams"];
                var col = w.Column<double>(w.State["labour"]["wage"]);
                wageNP = (int)lp["nP"];
                wageLp = lp;
                wageCol = col;
            }
            int p;
            if (prof < 0)
            {
                if (!wageGenericSet) { wageGeneric = (int)wageLp["generic"]; wageGenericSet = true; }
                p = wageGeneric;
            }
            else p = prof;
            return wageCol[s*wageNP+p];
        }

        JObject Staff(Recipe recipe)
        {
            var staff = new JObject();
            foreach (var job in recipe.Staff)
            {
                string id = job.Profession < 0 ? "workers" : ProfessionId(job.Profession);
                staff[id] = ((double?)staff[id] ?? 0) + job.PerCapacity * capacity;
            }
            return staff;
        }

        double Price(int good)
        {
            if (priceCol == null)
            {
                var col = w.Column<double>(w.State["markets"]["price"]);
                goodsCount = tables["goods"].Count;
                priceCol = col;
            }
            return priceCol[s*goodsCount+good];
        }

        double ServicePrice(int i)
        {
            if (serviceCol == null) serviceCol = w.Column<double>(w.State["services"]["price"]);
            return serviceCol[s*services.Length+i];
        }

        JArray Lines(Recipe.Flow[] lines,bool output,double yield,out double sum)
        {
            var result = new JArray();
            sum = 0;
            string valueKey = output ? "value" : "cost";
            foreach (var line in lines)
            {
                int i = line.Index;
                string good = line.IsService ? ServiceId(i) : GoodId(i);
                double price = line.IsService ? ServicePrice(i) : Price(i);
                double qty = line.PerCapacity * capacity * (output ? yield : 1);
                double v = qty*price;
                result.Add(new JObject { ["good"]=good, ["qty"]=qty, [valueKey]=v });
                sum += v;
            }
            return result;
        }

        JObject Card(string group,JObject row)
        {
            string id = (string)row["id"], send = null;
            var parts = (JObject)current?.DeepClone();
            if (parts != null) parts[group] = id;
            var reason = parts == null ? null : Restriction(Id(parts));
            var added = new JArray();
            if ((string)reason?["code"] == "gate")
            {
                var candidate = (JObject)parts.DeepClone();
                var names = new JArray();
                Reach(candidate,group,names);
                var blocked = FirstFailure(candidate);
                if (Restriction(Id(candidate)) == null)
                {
                    parts = candidate;
                    reason = null;
                    send = Id(candidate);
                    added = names;
                }
                else if (blocked.group == group)
                {
                    string label = (string)FirstStepAtLeast(Steps(group),blocked.min)?["name"] ?? "a higher step";
                    reason["text"] = blocked.by + " in use needs " + label + ": change it first";
                }
            }
            if (parts != null) Reach(parts,null,null);
            string mix = parts == null ? id : Id(parts);
            var recipe = recipes.Find(mix) ?? recipes.ForBuilding(new JObject { ["type"]=type,["method"]=id });
            var state = tables["states"][s];
            double yield;
            if (!recipe.YieldApplies) yield = 1;
            else
            {
                if (!yieldSet)
                {
                    yieldValue = w.State["states"]["fertility"] is JObject field ?
                        w.Column<double>(field)[s] : (double?)state["farmYield"] ?? (double?)state["fertility"] ?? 1;
                    yieldSet = true;
                }
                yield = yieldValue;
            }
            var outputs = Lines(recipe.Outputs,true,yield,out double revenue);
            var inputs = Lines(recipe.Inputs,false,yield,out double cost);
            double wages = 0;
            foreach (var job in recipe.Staff) wages += job.PerCapacity * capacity * Wage(job.Profession);
            var staff = Staff(recipe);
            var changes = new JObject();
            foreach (var p in staff.Properties())
            {
                string key = p.Name;
                double delta = ((double?)staff[key] ?? 0) - ((double?)baseline[key] ?? 0);
                if (Math.Abs(delta) > 1e-9) changes[key] = delta;
            }
            foreach (var p in baseline.Properties())
            {
                string key = p.Name;
                if (staff.Property(key) != null) continue;
                double delta = ((double?)staff[key] ?? 0) - ((double?)baseline[key] ?? 0);
                if (Math.Abs(delta) > 1e-9) changes[key] = delta;
            }
            double share = total > 0 && installed.TryGetValue(recipe.Id,out double used) ? used / total : 0;
            var card = new JObject {
                ["id"]=id,["name"]=row["name"],["group"]=group,["step"]=row["step"] ?? row["order"],["mix"]=mix,
                ["current"]=(string)(current?[group] ?? bd["method"]) == id,["open"]=reason == null,["lock"]=reason,
                ["send"]=send,["with"]=added,["needs"]=row["needs"] ?? new JArray(),["needsText"]=(string)row["needsText"] ?? "",
                ["wStar"]=row["wStar"],["inputs"]=inputs,["outputs"]=outputs,["staff"]=staff,["staffDelta"]=changes,
                ["revenue"]=revenue,["inputCost"]=cost,["wages"]=wages,["profit"]=revenue-cost-wages,
                ["knowHow"]=share,["rampMonths"]=3+9*(1-Math.Min(1,Math.Max(0,share)))
            };
            if (row["order"] != null) card["order"] = row["order"];
            if (type == "government_offices")
            {
                int plus = mix.IndexOf('+');
                string technique = plus < 0 ? mix : mix.Substring(0,plus);
                card["bureaucracy"] = (double?)Find("methods",technique)?["bureaucracy"] ?? 10;
            }
            return card;
        }

        static void Append(Dictionary<string,double> qty,JToken materials,double factor)
        {
            if (!(materials is JArray list)) return;
            foreach (var item in list)
            {
                string good = (string)item["good"];
                qty.TryGetValue(good,out double amount);
                qty[good] = amount + (double)item["qty"] * factor;
            }
        }

        JArray Equipment(string mix,out double sum)
        {
            var bill = new JArray();
            sum = 0;
            var to = NativeMethodGates.Parts(tables,mix);
            string technique = (string)to?["technique"] ?? mix;
            var qty = new Dictionary<string,double>();
            if ((string)current?["technique"] != technique)
            {
                var build = Find("buildings",type)?["build"] as JObject;
                if (Find("methods",technique)?["equipment"] is JArray equipment && equipment.Count > 0) Append(qty,equipment,1);
                else Append(qty,build?["fullBill"] ?? build?["materials"],.5);
            }
            bool first = true;
            foreach (var pair in options)
            {
                if (first) { first = false; continue; }
                string key = pair.Key;
                int fromLevel = (int?)Row(current,key)?["step"] ?? 0;
                int toLevel = (int?)Row(to,key)?["step"] ?? 0;
                foreach (var step in pair.Value)
                {
                    int level = (int)step["step"];
                    if (level > fromLevel && level <= toLevel) Append(qty,step["equipment"],1);
                }
            }
            foreach (var item in qty)
            {
                int g = GoodIndex(item.Key);
                if (g < 0 || item.Value <= 0) continue;
                double quantity = item.Value * capacity;
                double c = quantity*Price(g);
                bill.Add(new JObject { ["good"]=item.Key,["qty"]=quantity,["cost"]=c });
                sum += c;
            }
            return bill;
        }

        static bool PlainSerializer => Newtonsoft.Json.JsonConvert.DefaultSettings == null;

        static double Labour(JToken x,string prof) => (double?)x["staff"][prof] ?? 0;

        static double Rest(JToken x,string prof,double wageNow) =>
            (double)x["inputCost"] + (double)x["wages"] - Labour(x,prof)*wageNow - (double)x["revenue"];

        void Compare(JObject card,JObject active)
        {
            var bill = Equipment((string)card["mix"],out double equipCost);
            card["equip"] = bill;
            card["equipCost"] = equipCost;
            if (active == null) return;
            JProperty saved = null;
            double best = 0;
            foreach (var p in ((JObject)card["staffDelta"]).Properties())
            {
                double v = (double)p.Value;
                if (v < -1e-9 && (saved == null || v < best)) { saved = p; best = v; }
            }
            if (saved != null)
            {
                string prof = saved.Name;
                int pid = ProfessionIndex(prof);
                double wageNow = pid < 0 ? 0 : Wage(pid);
                double delta = Labour(active,prof)-Labour(card,prof);
                if (delta > 1e-9 && wageNow > 0)
                {
                    double wStar = (Rest(card,prof,wageNow)-Rest(active,prof,wageNow))/delta;
                    card["unskilled"] = PlainSerializer
                        ? new JObject { ["prof"]=prof,["wStar"]=wStar,["wageNow"]=wageNow,["pays"]=wageNow>=wStar }
                        : JObject.FromObject(new {prof,wStar,wageNow,pays=wageNow>=wStar});
                }
            }
            double c = (double)active["wages"], m = (double)card["wages"];
            double fixedC = (double)active["profit"]+c, fixedM = (double)card["profit"]+m;
            if (!ReferenceEquals(headsFor,active))
            {
                double h = 0;
                foreach (var x in ((JObject)active["staff"]).Properties()) h += (double)x.Value;
                headsValue = h;
                headsFor = active;
            }
            double heads = headsValue;
            double avg = heads > 0 ? c/heads : 0;
            bool plain = PlainSerializer;
            if (Math.Abs(c-m) < 1e-9)
            {
                string any = fixedM >= fixedC ? "always" : "never";
                bool pays = fixedM>fixedC;
                card["breakEven"] = plain
                    ? new JObject { ["any"]=any,["wageNow"]=avg,["pays"]=pays }
                    : JObject.FromObject(new {any,wageNow=avg,pays});
            }
            else
            {
                bool saving = m < c;
                double factor = saving ? (fixedC-fixedM)/(c-m) : (fixedM-fixedC)/(m-c);
                if (factor <= 0)
                {
                    string any = saving ? "always" : "never";
                    card["breakEven"] = plain
                        ? new JObject { ["any"]=any,["factor"]=factor,["wage"]=JValue.CreateNull(),["wageNow"]=avg,["pays"]=saving }
                        : JObject.FromObject(new {any,factor,wage=(double?)null,wageNow=avg,pays=saving});
                }
                else
                {
                    bool pays = saving ? factor <= 1 : factor >= 1;
                    string side = saving ? "above" : "below";
                    card["breakEven"] = plain
                        ? new JObject { ["factor"]=factor,["wage"]=factor*avg,["wageNow"]=avg,["pays"]=pays,["side"]=side }
                        : JObject.FromObject(new {factor,wage=factor*avg,wageNow=avg,pays,side});
                }
            }
        }

        JObject Switching()
        {
            var site = (w.State["sites"] as JArray)?.LastOrDefault(x => x["retool"] is JObject job &&
                (int?)job["b"] == index && (bool?)x["done"] != true && (bool?)x["abandoned"] != true);
            if (site == null) return null;
            double need = 0, got = 0;
            if (site["mat"] is JObject mat)
                foreach (var line in mat.Properties())
                {
                    double q = (double?)line.Value ?? 0;
                    need += q;
                    got += Math.Min(q,(double?)site["got"]?[line.Name] ?? 0);
                }
            return new JObject {["to"]=site["retool"]["method"],["got"]=need > 0 ? Math.Floor(got/need*20)/20 : 1};
        }

        JObject Read()
        {
            var sw = Switching();
            var to = sw != null ? NativeMethodGates.Parts(tables,(string)sw["to"]) : null;
            var groups = new JArray();
            var made = new List<JObject>();
            foreach (var pair in options)
            {
                string group = pair.Key;
                var rows = pair.Value;
                if (group != "technique" && rows.Length < 2) continue;
                string label;
                if (group == "technique") label = "Technique";
                else
                {
                    label = null;
                    foreach (var r in rows)
                    {
                        var x = (string)r["groupName"];
                        if (!string.IsNullOrEmpty(x)) { label = x; break; }
                    }
                    if (label == null) label = char.ToUpperInvariant(group[0])+group.Substring(1).Replace('_',' ');
                }
                var cards = new JArray();
                made.Clear();
                foreach (var row in rows)
                {
                    var c = Card(group,row);
                    cards.Add(c);
                    made.Add(c);
                }
                JObject active = null;
                foreach (var c in made)
                    if ((bool)c["current"]) { active = c; break; }
                foreach (var card in made)
                {
                    if (to != null) card["switchTo"] = !(bool)card["current"] && (string)to[group] == (string)card["id"];
                    if (!(bool)card["current"]) Compare(card,active);
                }
                groups.Add(new JObject {["group"]=group,["label"]=label,["cards"]=cards});
            }
            return new JObject {
                ["nation"]=n,["canSwitch"]=w.Nation != null && tables["nations"].IndexOf(w.Nation) == n,
                ["stateOwned"]=(bool?)Find("buildings",type)?["public"] == true || (int?)bd["ownerType"] == NativeMoney.Treasury,
                ["planned"]=w.State["nations"]["econ"] is JObject econ && NativeWorld.IntegerAt(w.Column(econ), n) == 3,
                ["lockLeft"]=0,["switching"]=sw,["retool"]=(int?)bd["retool"] ?? 0,["retoolWeeks"]=4,["retoolShare"]=.5,
                ["cards"]=groups[0]["cards"],["groups"]=groups
            };
        }
    }
}
```