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
            foreach (var group in groups.Properties().Skip(2))
                options[group.Name] = t.Rows("methodsteps").Where(x => (string)x["building"] == type && (string)x["group"] == group.Name)
                    .OrderBy(x => (int)x["step"]).ToArray();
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

        JObject Row(JObject parts,string group) =>
            tables.Find(group == "technique" ? "methods" : "methodsteps",(string)parts?[group]);

        string Id(JObject parts)
        {
            string id = (string)parts["technique"];
            foreach (var p in parts.Properties().Skip(2))
                if ((int?)Row(parts,p.Name)?["step"] > 0) id += "+" + (string)p.Value;
            return id;
        }

        JObject[] Steps(string group) => group != "technique" && options.TryGetValue(group,out var steps) ? steps : Array.Empty<JObject>();

        IEnumerable<(string group,int min,string by)> Failures(JObject parts)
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
                    if (have < min) yield return (group,min,(string)row["name"]);
                }
            }
        }

        void Reach(JObject parts,string keep,JArray added)
        {
            for (int i=0;i<6;i++)
            {
                var failed = Failures(parts).ToArray();
                if (failed.Length == 0) break;
                foreach (var f in failed)
                {
                    if (f.group == keep) continue;
                    var step = Steps(f.group).FirstOrDefault(x => (int)x["step"] >= f.min &&
                        (keep == null || (NativeMethodGates.StepOpen(w,tables,n,x) &&
                        ((bool?)x["river"] != true || (bool?)tables["states"][s]["river"] == true))));
                    if (step == null) continue;
                    parts[f.group] = step["id"];
                    if (added != null && !added.Any(x => (string)x == (string)step["name"])) added.Add(step["name"]);
                }
            }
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
            var lp = w.Data["labourParams"];
            return w.Column<double>(w.State["labour"]["wage"])[s*(int)lp["nP"]+(prof < 0 ? (int)lp["generic"] : prof)];
        }

        JObject Staff(Recipe recipe)
        {
            var staff = new JObject();
            foreach (var job in recipe.Staff)
            {
                string id = job.Profession < 0 ? "workers" : (string)tables["professions"][job.Profession]["id"];
                staff[id] = ((double?)staff[id] ?? 0) + job.PerCapacity * capacity;
            }
            return staff;
        }

        double Price(int good) => w.Column<double>(w.State["markets"]["price"])[s*tables["goods"].Count+good];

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
                var blocked = Failures(candidate).FirstOrDefault();
                if (Restriction(Id(candidate)) == null)
                {
                    parts = candidate;
                    reason = null;
                    send = Id(candidate);
                    added = names;
                }
                else if (blocked.group == group)
                {
                    string label = (string)Steps(group).FirstOrDefault(x => (int)x["step"] >= blocked.min)?["name"] ?? "a higher step";
                    reason["text"] = blocked.by + " in use needs " + label + ": change it first";
                }
            }
            if (parts != null) Reach(parts,null,null);
            string mix = parts == null ? id : Id(parts);
            var recipe = recipes.Find(mix) ?? recipes.ForBuilding(new JObject { ["type"]=type,["method"]=id });
            var state = tables["states"][s];
            double yield = !recipe.YieldApplies ? 1 : w.State["states"]["fertility"] is JObject field ?
                w.Column<double>(field)[s] : (double?)state["farmYield"] ?? (double?)state["fertility"] ?? 1;
            JArray Lines(Recipe.Flow[] lines,bool output)
            {
                var result = new JArray();
                foreach (var line in lines)
                {
                    int i = line.Index;
                    string good = line.IsService ? "service:" + services[i] : (string)tables["goods"][i]["id"];
                    double price = line.IsService ? w.Column<double>(w.State["services"]["price"])[s*services.Length+i] : Price(i);
                    double qty = line.PerCapacity * capacity * (output ? yield : 1);
                    result.Add(new JObject { ["good"]=good, ["qty"]=qty, [output ? "value" : "cost"]=qty*price });
                }
                return result;
            }
            var outputs = Lines(recipe.Outputs,true);
            var inputs = Lines(recipe.Inputs,false);
            double wages = 0;
            foreach (var job in recipe.Staff) wages += job.PerCapacity * capacity * Wage(job.Profession);
            double revenue = outputs.Sum(x => (double)x["value"]), cost = inputs.Sum(x => (double)x["cost"]);
            var staff = Staff(recipe);
            var changes = new JObject();
            foreach (var key in staff.Properties().Concat(baseline.Properties()).Select(x => x.Name).Distinct())
            {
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
            if (type == "government_offices") card["bureaucracy"] = (double?)tables.Find("methods",mix.Split('+')[0])?["bureaucracy"] ?? 10;
            return card;
        }

        JArray Equipment(string mix)
        {
            var bill = new JArray();
            var to = NativeMethodGates.Parts(tables,mix);
            string technique = (string)to?["technique"] ?? mix;
            var qty = new Dictionary<string,double>();
            void Append(JToken materials,double factor = 1)
            {
                if (!(materials is JArray list)) return;
                foreach (var item in list)
                {
                    string good = (string)item["good"];
                    qty.TryGetValue(good,out double amount);
                    qty[good] = amount + (double)item["qty"] * factor;
                }
            }
            if ((string)current?["technique"] != technique)
            {
                var build = tables.Find("buildings",type)?["build"] as JObject;
                if (tables.Find("methods",technique)?["equipment"] is JArray equipment && equipment.Count > 0) Append(equipment);
                else Append(build?["fullBill"] ?? build?["materials"],.5);
            }
            foreach (var key in options.Keys.Skip(1))
            {
                int fromLevel = (int?)Row(current,key)?["step"] ?? 0;
                int toLevel = (int?)Row(to,key)?["step"] ?? 0;
                foreach (var step in options[key])
                    if ((int)step["step"] > fromLevel && (int)step["step"] <= toLevel) Append(step["equipment"]);
            }
            foreach (var item in qty)
            {
                int g = tables["goods"].IndexOf(item.Key);
                if (g < 0 || item.Value <= 0) continue;
                double quantity = item.Value * capacity;
                bill.Add(new JObject { ["good"]=item.Key,["qty"]=quantity,["cost"]=quantity*Price(g) });
            }
            return bill;
        }

        void Compare(JObject card,JObject active)
        {
            var bill = Equipment((string)card["mix"]);
            card["equip"] = bill;
            card["equipCost"] = bill.Sum(x => (double)x["cost"]);
            if (active == null) return;
            var saved = ((JObject)card["staffDelta"]).Properties().Where(p => (double)p.Value < -1e-9)
                .OrderBy(p => (double)p.Value).FirstOrDefault();
            if (saved != null)
            {
                string prof = saved.Name;
                int pid = tables["professions"].IndexOf(prof);
                double wageNow = pid < 0 ? 0 : Wage(pid);
                double Labour(JToken x) => (double?)x["staff"][prof] ?? 0;
                double Rest(JToken x) => (double)x["inputCost"] + (double)x["wages"] - Labour(x)*wageNow - (double)x["revenue"];
                double delta = Labour(active)-Labour(card);
                if (delta > 1e-9 && wageNow > 0)
                {
                    double wStar = (Rest(card)-Rest(active))/delta;
                    card["unskilled"] = JObject.FromObject(new {prof,wStar,wageNow,pays=wageNow>=wStar});
                }
            }
            double c = (double)active["wages"], m = (double)card["wages"];
            double fixedC = (double)active["profit"]+c, fixedM = (double)card["profit"]+m;
            double heads = ((JObject)active["staff"]).Properties().Sum(x => (double)x.Value);
            double avg = heads > 0 ? c/heads : 0;
            if (Math.Abs(c-m) < 1e-9)
                card["breakEven"] = JObject.FromObject(new {any=fixedM >= fixedC ? "always" : "never",wageNow=avg,pays=fixedM>fixedC});
            else
            {
                bool saving = m < c;
                double factor = saving ? (fixedC-fixedM)/(c-m) : (fixedM-fixedC)/(m-c);
                card["breakEven"] = factor <= 0 ?
                    JObject.FromObject(new {any=saving ? "always" : "never",factor,wage=(double?)null,wageNow=avg,pays=saving}) :
                    JObject.FromObject(new {factor,wage=factor*avg,wageNow=avg,pays=saving ? factor <= 1 : factor >= 1,side=saving ? "above" : "below"});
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
            foreach (var pair in options)
            {
                string group = pair.Key;
                if (group != "technique" && pair.Value.Length < 2) continue;
                string label = group == "technique" ? "Technique" :
                    pair.Value.Select(r => (string)r["groupName"]).FirstOrDefault(x => !string.IsNullOrEmpty(x)) ??
                    char.ToUpperInvariant(group[0])+group.Substring(1).Replace('_',' ');
                var cards = new JArray(pair.Value.Select(row => Card(group,row)));
                var active = cards.OfType<JObject>().FirstOrDefault(x => (bool)x["current"]);
                foreach (JObject card in cards)
                {
                    if (to != null) card["switchTo"] = !(bool)card["current"] && (string)to[group] == (string)card["id"];
                    if (!(bool)card["current"]) Compare(card,active);
                }
                groups.Add(new JObject {["group"]=group,["label"]=label,["cards"]=cards});
            }
            return new JObject {
                ["nation"]=n,["canSwitch"]=w.Nation != null && tables["nations"].IndexOf(w.Nation) == n,
                ["stateOwned"]=(bool?)tables.Find("buildings",type)?["public"] == true || (int?)bd["ownerType"] == NativeMoney.Treasury,
                ["planned"]=w.State["nations"]["econ"] is JObject econ && NativeWorld.IntegerAt(w.Column(econ), n) == 3,
                ["lockLeft"]=0,["switching"]=sw,["retool"]=(int?)bd["retool"] ?? 0,["retoolWeeks"]=4,["retoolShare"]=.5,
                ["cards"]=groups[0]["cards"],["groups"]=groups
            };
        }
    }
}
