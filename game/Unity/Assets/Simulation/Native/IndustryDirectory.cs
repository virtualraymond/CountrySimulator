using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // A single read owns all temporary indexes. No method toggles or share normalization occur during inspection.
    public sealed class IndustryDirectory
    {
        readonly NativeWorld world;
        readonly JObject state;
        readonly GameTables tables;
        readonly ProductionMethods methods;
        readonly int nation;
        readonly Array countries;
        readonly Dictionary<int,JObject> pendingChanges = new Dictionary<int,JObject>();
        readonly Dictionary<(string,string),JObject[]> rows = new Dictionary<(string,string),JObject[]>();
        readonly Dictionary<(string,string,string),JObject> effects = new Dictionary<(string,string,string),JObject>();

        internal IndustryDirectory(NativeWorld w, int n)
        {
            world = w;
            state = w.State;
            nation = n;
            tables = NativeData.Tables(w.Data);
            methods = ProductionMethods.Shared(tables);
            countries = world.Column(state["states"]["nation"]);
            foreach (var x in Rows(state["sites"]))
                if (!Flag(x["done"]) && !Flag(x["abandoned"]) && x["retool"] is JObject job)
                    pendingChanges[(int)job["b"]] = x;
        }

        static bool Has(JToken token) => token != null && token.Type != JTokenType.Null;
        static bool Flag(JToken token) => Has(token) && (token is JContainer || (bool)token);
        static IEnumerable<JObject> Rows(JToken a) => (a as JArray)?.OfType<JObject>() ?? Enumerable.Empty<JObject>();
        static void Copy(JObject target, JToken source, params string[] keys)
        {
            if (!(source is JObject obj)) return;
            foreach (string key in keys) if (obj[key] != null) target[key] = obj[key];
        }
        bool Local(JToken b) => NativeWorld.IntegerAt(countries, (int)b["state"]) == nation;
        public static void Read(NativeWorld w, int n, JObject view) => new IndustryDirectory(w,n).Registry(view);
        public static JObject Facts(NativeWorld w, int n, bool worldAverages = false) =>
            new IndustryDirectory(w,n).DirectoryFacts(worldAverages);

        internal (double staff, double need) Staff(JObject b)
        {
            if (!(Employment.View(b["emp"]) is JArray emp)) return (0,0);
            var lines = NativeLabour.Lines(world,b);
            bool active = NativeLabour.IsActive(b);
            double cap = Math.Max(0,(double)b["capacity"]), run = BuildingMetrics.Read(b,BuildingMetrics.Field.Run) ?? 0;
            if (active && (double?)b["moth"] > 0)
            {
                double total = cap;
                cap = Math.Max(0,cap - (double)b["moth"]);
                run = cap > 0 ? Math.Min(1,run * total / cap) : 0;
            }
            double staff = 0, need = 0;
            for (int i = 0; i < lines.Count; i++)
            {
                if (emp.Count == lines.Count) staff += (double?)emp[i] ?? 0;
                if (active) need += (double)lines[i]["perCap"] * cap * Math.Max(.35,run);
            }
            return (staff, need);
        }

        // Replay desktop choices against the last selection. A bare technique
        // preserves other slots, while a step can explicitly restore its default.
        string SelectedMethod(JObject b, ILookup<string,JObject> orders)
        {
            string method=(string)b["method"];
            foreach(var args in orders[(string)b["id"]])
            {
                var current=methods.Parts(method);
                if(current==null)break;
                var packet=new JObject {
                    ["current"]=current, ["groups"]=new JArray(current.Properties().Skip(2).Select(p=>p.Name)),
                    ["method"]=args["method"], ["parts"]=methods.Parts((string)args["method"])
                };
                var target=BuildingOrders.Replace(packet,tables,out bool same);
                if(!same && target!=null && NativeMethodGates.MixLock(world,tables,nation,target,(int)b["state"])==null)
                    method=target;
            }
            return method;
        }

        JObject DirectoryFacts(bool averages)
        {
            var byId = new JObject();
            var orders=averages ? null : world.Inbox.Where(c=>(string)c["kind"]=="set_method" &&
                (string)c["nation"]==(string)tables["nations"][nation]["id"] &&
                c["args"] is JObject args && args["method"]?.Type==JTokenType.String &&
                (string)args["building"]!=null && ((string)args["receiptId"])?.StartsWith("desktop-",StringComparison.Ordinal)==true)
                .Select(c=>(JObject)c["args"]).ToLookup(a=>(string)a["building"]);
            var pending = new Dictionary<(string,int),double>();
            var types = new Dictionary<string,(double staff,double value)>();
            double queued = 0, staff = 0, value = 0;
            int unfunded = 0;
            void Add(JObject x)
            {
                if ((int?)x["nation"] != nation || !((double?)x["size"] > 0)) return;
                var key = ((string)x["type"],(int)x["state"]);
                double amount = (double)x["size"];
                queued += amount;
                pending.TryGetValue(key,out double previous);
                pending[key] = previous + amount;
            }
            foreach (var x in Rows(state["sites"]))
            {
                if (Flag(x["done"]) || Flag(x["abandoned"]) || Flag(x["retool"])) continue;
                Add(x);
                if ((int?)x["nation"] == nation && Flag(x["stall"])) unfunded++;
            }
            foreach (var x in Rows((state["fiscal"] as JObject)?["queue"]))
                if (x["leg"] == null || (int?)x["leg"] < 0) Add(x);
            var strikes = new HashSet<int>(Rows((state["politics"] as JObject)?["strikes"])
                .Where(x => (int?)x["until"] > (int)state["week"]).Select(x => (int)x["state"]));
            var buildings = (JArray)state["buildings"];
            var slots=new Dictionary<(int,string),double>();
            foreach(var b in buildings)
            {
                string slot=IndustryViews.LevelSlot((string)b["type"]);
                if(slot==null || Flag(b["plot"])) continue;
                var key=((int)b["state"],slot);
                slots[key]=slots.GetValueOrDefault(key)+(double)b["capacity"];
            }
            for (int i = 0; i < buildings.Count; i++)
            {
                var b = (JObject)buildings[i];
                bool local = Local(b);
                string type = (string)b["type"];
                if (Flag(b["plot"]) || type == "plots" || (!local && !averages)) continue;
                var (e,need) = Staff(b);
                if (averages && e > 0)
                {
                    var acct = b["acct"] as JObject;
                    double amount = (WeeklyAccount.Optional(acct,WeeklyAccount.Field.Revenue) ?? 0) - (WeeklyAccount.Optional(acct,WeeklyAccount.Field.Inputs) ?? 0);
                    amount *= 52;
                    types.TryGetValue(type, out var old);
                    types[type] = (old.staff + e,old.value + amount);
                    staff += e;
                    value += amount;
                }
                if (!local || Has(b["into"])) continue;
                int s = (int)b["state"];
                var fact = new JObject();
                if (!averages)
                {
                    string selected=orders.Count>0 && !Flag(b["bankHeld"]) && !pendingChanges.ContainsKey(i)
                        ? SelectedMethod(b,orders) : (string)b["method"];
                    if(selected!=(string)b["method"])fact["method"]=selected;
                    fact["plates"]=Plates(b,i,selected);
                }
                fact["limit"]=IndustryViews.LevelLimit(tables,b,slots);
                fact["staff"] = e;
                fact["need"] = need;
                fact["staffFill"] = need > 0 ? Math.Min(1,Math.Max(0,e / need)) : (double?)null;
                fact["reserve"] = b["emp"] is JArray ? NativeLabour.Reserve(world,i) : (double?)null;
                fact["strike"] = strikes.Contains(s) && NativeWages.Stopped(world,i);
                pending.TryGetValue((type,s),out double waiting);
                fact["queued"] = waiting;
                pending.Remove((type,s));
                byId[b["id"].ToString()] = fact;
            }
            var means = new JObject();
            foreach (var p in types) means[p.Key] = p.Value.value / p.Value.staff;
            return new JObject { ["byId"]=byId, ["queuedLevels"]=queued, ["unfunded"]=unfunded,
                ["worldAverage"]=staff > 0 ? value / staff : (double?)null, ["typeAverages"]=means };
        }

        JObject Sale(JObject b)
        {
            string type = (string)b["type"];
            if (Flag(b["closed"]) || !((double?)b["capacity"] > 0) ||
                type is "railway" or "port" or "wagons" or "wagonyard" or "canal" or "levee" or "school" or "harbour" or "construction" or "trade_centre"
                || (bool?)tables.Find("buildings",type)?["public"] == true) return null;
            var share = b["shares"] is JArray shares && shares.Count > 1
                ? Rows(shares).FirstOrDefault(x => (int)x["type"] == 4 && (int)x["id"] == nation && !Has(x["heldBy"]))
                : (int?)b["ownerType"] == 4 && ((int?)b["ownerNation"] ?? nation) == nation && !Flag(b["bankHeld"]) ? b : null;
            double levels = (double?)share?["lv"] ?? 0;
            if (share == b) levels = (double?)b["levels"] > 0 ? (double)b["levels"] :
                Math.Max(1,Math.Ceiling(Math.Max((double?)b["built"] ?? 0,(double)b["capacity"]) - 1e-6));
            double Law(string name) => (state["lawFx"] as JObject)?[name] is JObject column
                ? NativeWorld.NumberAt(world.Column(column), nation) : double.NaN;
            bool forced = Law("privatize") > 0, blocked = !(state["politics"] is JObject) || Law("privateInvest") == 0;
            double price = levels > 0 ? NativeFirms.PrivatizationPrice(world,b) : 0;
            string wait = levels == 0 ? "" : share["loanIds"]?.HasValues == true && levels == 1 ? "The last level secures a loan."
                : !(BuildingMetrics.Read(b,BuildingMetrics.Field.Revenue) > BuildingMetrics.Read(b,BuildingMetrics.Field.Cost)) ? "Waiting for a profit."
                : !(price > 0) || world.Column<double>(state["nations"]["ownersCash"])[nation] < price ? "Waiting for investment funds." : "";
            return new JObject { ["levels"]=levels, ["price"]=price, ["wait"]=wait, ["forced"]=forced,
                ["blocked"]=blocked, ["on"]=!blocked && (forced || (int?)b["saleNation"] == nation) };
        }

        bool Subsidised(JObject b)
        {
            string type = (string)b["type"];
            if (Flag(b["closed"]) || type == "construction") return false;
            if (Has(b["subsidyOrder"])) return Flag(b["subsidyOrder"]);
            var list = (state["fiscal"] as JObject)?["fullSubsidy"];
            var chosen = list is JObject map ? map[nation.ToString()] : list is JArray a && nation < a.Count ? a[nation] : null;
            return chosen is JArray selected ? selected.Values<string>().Contains(type) : type is "wagonyard" or "railway" or "port";
        }

        void Registry(JObject view)
        {
            var facts = DirectoryFacts(true);
            var baseRecipes = new JObject();
            var compiled = Recipes.Shared(tables);
            JArray WeeklyFlows(JArray source, Recipe.Flow[] flows)
            {
                if (source.Count != flows.Length) return null;
                var result = new JArray();
                for (int index = 0; index < flows.Length; index++)
                {
                    var flow = flows[index];
                    string id = (string)source[index]["good"];
                    if (string.IsNullOrEmpty(id)) return null;
                    int slot = flow.IsService ? compiled.ServiceIndex(id) : tables["goods"].IndexOf(id);
                    if (slot != flow.Index) return null;
                    result.Add(new JObject { ["good"]=id, ["qty"]=flow.PerCapacity });
                }
                return result;
            }
            var sites = new JArray();
            var buildings = (JArray)state["buildings"];
            for (int i = 0; i < buildings.Count; i++)
            {
                var b = (JObject)buildings[i];
                string type = (string)b["type"], method = (string)b["method"];
                if (!Local(b) || Flag(b["plot"]) || type == "plots" || Has(b["into"])) continue;
                int s = (int)b["state"];
                var item = new JObject();
                Copy(item,b,"id","type","method","capacity","levels");
                Copy(item,facts["byId"][b["id"].ToString()],"limit","staff","need","staffFill","reserve","strike","queued");
                item["worldAverage"] = facts["worldAverage"];
                if (facts["typeAverages"][type] is JToken mean) item["typeAverage"] = mean;
                BuildingMetrics.Project(b,item,BuildingMetrics.Field.Run);
                item["state"] = tables["states"][s]["id"];
                item["owner"] = (int?)b["ownerType"] == 4 ? "Government"
                    : Has(b["ownerNation"]) && (int)b["ownerNation"] != nation ? "Foreign" : "Private";
                Copy(item,b,"cash");
                Copy(item,WeeklyAccount.View(b["acct"]),"profit","inputs","wages");
                // Read the cached definition only. The report owns its numeric projection.
                var recipe = methods.ReadComposition(method);
                if (recipe != null && (string)recipe["building"] == type && baseRecipes[method] == null &&
                    recipe["inputs"] is JArray inputs && recipe["outputs"] is JArray outputs)
                {
                    // Compiled flows include the weekly conversion and staffing scale. Never pair mismatched rows.
                    var weekly = compiled.Find(method);
                    if (weekly != null && weekly.Type == type &&
                        WeeklyFlows(inputs,weekly.Inputs) is JArray weeklyInputs &&
                        WeeklyFlows(outputs,weekly.Outputs) is JArray weeklyOutputs)
                        baseRecipes[method] = new JObject { ["inputs"]=weeklyInputs, ["outputs"]=weeklyOutputs };
                }
                // Preserve the directory's name-only fallback without attributing its quantities to this site.
                recipe ??= tables.Find("methods",method)
                    ?? Choices(type,"technique").OrderBy(x => (int?)x["order"] ?? 0).FirstOrDefault();
                JArray Goods(string field) => new JArray(Rows(recipe?[field]).Select(x => (string)x["good"]));
                item["consumes"] = Goods("inputs");
                item["makes"] = Goods("outputs");
                item["subsidised"] = Subsidised(b);
                item["idle"] = Flag(b["mothballed"]);
                Copy(item,WeeklyAccount.View(b["acct"]),"revenue");
                item["closed"] = Flag(b["closed"]);
                item["short"] = Flag(b["short"]);
                if (Sale(b) is JObject sale) item["sale"] = sale;
                var options = new JArray();
                var parts = methods.Parts(method);
                item["plates"]=parts==null?new JArray():new JArray(Groups(parts)
                    .Where(group=>group=="technique" || Choices(type,group).Length>1).Select(group=>parts[group]));
                if (!pendingChanges.ContainsKey(i) && !Flag(b["bankHeld"]) && parts != null)
                    foreach (var m in Choices(type,"technique"))
                    {
                        var (target,requires) = Reach(parts,"technique",m);
                        if (target == Id(parts) || NativeMethodGates.MixLock(world,tables,nation,target,s) != null) continue;
                        options.Add(new JObject { ["id"]=m["id"], ["name"]=m["name"], ["method"]=target, ["requires"]=requires });
                    }
                item["options"] = options;
                sites.Add(item);
            }
            view["baseRecipes"] = baseRecipes;
            view["sites"] = sites;
            Copy(view,facts,"queuedLevels","unfunded");
        }

        JObject[] Choices(string type, string group)
        {
            if (rows.TryGetValue((type,group),out var result)) return result;
            return rows[(type,group)] = group == "technique"
                ? tables.Rows("methods").Where(x => (string)x["building"] == type).ToArray()
                : tables.Rows("methodsteps").Where(x => (string)x["building"] == type && (string)x["group"] == group)
                    .OrderBy(x => (int)x["step"]).ToArray();
        }

        static IEnumerable<string> Groups(JObject parts) => parts.Properties().Skip(1).Select(x => x.Name);
        JObject Part(JObject parts,string group) => tables.Find(group == "technique" ? "methods" : "methodsteps",(string)parts[group]);
        string Id(JObject parts) => string.Join("+",Groups(parts).Where(g => g == "technique" || (int?)Part(parts,g)?["step"] > 0)
            .Select(g => (string)parts[g]));

        IEnumerable<(string group,int min)> Missing(JObject parts)
        {
            foreach (string g in Groups(parts))
                foreach (var gate in Rows(Part(parts,g)?["gates"]))
                {
                    string group = (string)gate["group"];
                    int rank = (int?)Part(parts,group)?[group == "technique" ? "order" : "step"] ?? 0;
                    if (rank < (int)gate["min"]) yield return (group,(int)gate["min"]);
                }
        }

        bool Held(JObject rule)
        {
            if (rule == null) return true;
            if (!(state["diplo"] is JObject d) || !(d["union"] is JObject marker)) return false;
            int leader = NativeWorld.IntegerAt(world.Column(marker), nation);
            if (leader < 0) return false;
            var bloc = Rows(d["blocs"]).FirstOrDefault(x => (int)x["leader"] == leader);
            return (int?)bloc?["principles"]?[(string)rule["group"]] >= (int)rule["level"];
        }

        bool Open(JObject row)
        {
            if (!Held(row["principle"] as JObject)) return false;
            if (!tables.Has("techs")) return true;
            if (Flag(row["openTech"])) return false;
            if (Flag(row["start"]) || !(row["needs"] is JArray needs)) return true;
            var techs = tables["techs"];
            foreach (string tech in needs)
            {
                int index = techs.IndexOf(tech);
                if (index < 0 || !(state["nations"]["tech"] is JObject marker)
                    || world.Column<byte>(marker)[nation * techs.Count + index] != 1) return false;
            }
            return true;
        }

        (string id,JArray requires) Reach(JObject parts,string group,JObject row)
        {
            var next = (JObject)parts.DeepClone();
            next[group] = row["id"];
            var requires = new JArray();
            for (int i = 0; i < 6; i++)
            {
                var missing = Missing(next).ToArray();
                if (missing.Length == 0) break;
                foreach (var (g,min) in missing)
                {
                    if (g == group || g == "technique") continue;
                    var up = Choices((string)parts["type"],g).FirstOrDefault(x => (int)x["step"] >= min && Open(x));
                    if (up == null) continue;
                    next[g] = up["id"];
                    if (!requires.Values<string>().Contains((string)up["name"])) requires.Add(up["name"]);
                }
            }
            return (Id(next),requires);
        }

        string Lock(string id,int s)
        {
            string reason = NativeMethodGates.MixLock(world,tables,nation,id,s);
            if (reason == null) return null;
            if (reason == "river") return "needs a river in the state";
            var parts = methods.Parts(id);
            if (parts == null) return "unknown method";
            var constants = world.Data["politicsConstants"];
            if (reason == "gate")
            {
                var (group,min) = Missing(parts).First();
                var first = Choices((string)parts["type"],group).FirstOrDefault(x => (int?)x["step"] >= min);
                return "needs " + ((string)first?["name"] ?? $"{group} step {min}") + " here";
            }
            foreach (string g in Groups(parts))
            {
                var row = Part(parts,g);
                if (reason == "principle" && row["principle"] is JObject rule && !Held(rule))
                {
                    string group = (string)rule["group"];
                    string name = (string)constants["PRINCIPLES"]["GROUPS"][group]?["name"] ?? group;
                    return "needs the Trade League principle " + name + " " + (int)rule["level"];
                }
                if (reason == "tech" && !Open(row)) return "needs " + ((string)row["needsText"] ?? "a technology");
                if (reason == "law" && g != "technique" && row["forbiddenBy"] is JArray bans)
                {
                    var groups = constants["LG_IDS"].ToObject<string[]>();
                    foreach (string ban in bans)
                    {
                        var law = tables.Find("laws",ban);
                        int group = Array.IndexOf(groups,(string)law?["group"]);
                        if (group >= 0 && NativeWorld.IntegerAt(world.Column(state["politics"]["law"]), nation * groups.Length + group) == (int)law["order"] - 1)
                            return "forbidden by " + (string)law["name"];
                    }
                }
            }
            throw new InvalidOperationException($"Unresolved method lock {id} ({reason})");
        }

        JObject Effect(JObject parts,string group,JObject row)
        {
            var key = (Id(parts),group,(string)row["id"]);
            if (effects.TryGetValue(key,out var result)) return result;
            string type = (string)parts["type"];
            var changed = (JObject)parts.DeepClone();
            changed[group] = row["id"];
            var baseline = (JObject)parts.DeepClone();
            bool technique = group == "technique";
            if (technique)
            {
                foreach (string g in Groups(parts).Skip(1)) changed[g] = Choices(type,g)[0]["id"];
            }
            else baseline[group] = Choices(type,group)[0]["id"];
            var recipe = methods.Compose(Id(changed));
            var prior = technique ? null : methods.Compose(Id(baseline));
            var changes = new JArray();
            double scale = (double?)tables.Rows("startMeta").FirstOrDefault()?["staffMult"] ?? 1;
            if (scale == 0) scale = 1;
            foreach (string field in new[] { "inputs", "outputs", "staff" })
            {
                bool jobs = field == "staff";
                string name = jobs ? "profession" : "good";
                var sums = new Dictionary<string,double>();
                var order = new List<string>();
                void Add(JObject r,double sign)
                {
                    foreach (var x in Rows(r?[field]))
                    {
                        string id = (string)x[name];
                        if (!sums.TryGetValue(id,out double previous)) order.Add(id);
                        sums[id] = previous + sign * (double)x["qty"] * scale * (jobs ? 1 : 12.0 / 52);
                    }
                }
                Add(recipe,1);
                Add(prior,-1);
                foreach (string id in order)
                {
                    double qty = sums[id];
                    if (Math.Abs(qty) <= .0005) continue;
                    var table = tables[jobs ? "professions" : "goods"];
                    int index = table.IndexOf(id);
                    var entry = new JObject { ["field"]=field };
                    if (index >= 0) entry["index"] = index;
                    entry["name"] = index >= 0 ? (string)table[index]["name"] ?? id : id;
                    entry["qty"] = qty;
                    changes.Add(entry);
                }
            }
            result = new JObject { ["effects"]=changes };
            if (technique) Copy(result,row,"bureaucracy");
            else result["bureaucracy"] = 0;
            return effects[key] = result;
        }

        double Value(int s,JObject info)
        {
            double value = 0;
            foreach (var item in info["effects"])
            {
                if (item["index"] == null) continue;
                string field = (string)item["field"];
                bool jobs = field == "staff";
                int k = s * tables[jobs ? "professions" : "goods"].Count + (int)item["index"];
                var marker = jobs ? state["labour"]["wage"] : state["markets"]["price"];
                double price = NativeWorld.NumberAt(world.Column(marker), k);
                value += (field == "outputs" ? 1 : -1) * (double)item["qty"] * price;
            }
            return value;
        }

        JArray Plates(JObject b,int index,string selected)
        {
            var plates = new JArray();
            pendingChanges.TryGetValue(index,out var change);
            var pending = (string)change?["retool"]?["method"] is string next ? methods.Parts(next) : null;
            // Each material is capped separately. A surplus cannot cover a missing input.
            double required=0, delivered=0;
            if (change?["mat"] is JObject materials)
                foreach (var entry in materials.Properties())
                {
                    double qty=(double?)entry.Value??0;
                    required+=qty;
                    delivered+=Math.Min(qty,(double?)change["got"]?[entry.Name]??0);
                }
            double fraction=required>0 ? Math.Floor(delivered/required*20)/20 : 1;
            var parts = methods.Parts(selected);
            if (parts == null) return plates;
            string type = (string)b["type"];
            int s = (int)b["state"];
            foreach (string group in Groups(parts))
            {
                var choices = Choices(type,group);
                if (choices.Length < (group == "technique" ? 1 : 2)) continue;
                var active = choices.FirstOrDefault(r => (string)r["id"] == (string)parts[group]) ?? choices[0];
                double current = Value(s,Effect(parts,group,active));
                var options = new JArray();
                var fresh = new JArray();
                double Rank(JObject row) => (double?)row[group=="technique"?"order":"step"]??0;
                foreach (var row in choices)
                {
                    var (target,requires) = Reach(parts,group,row);
                    string why = change!=null ? "Retooling is underway" : Flag(b["bankHeld"]) ? "Bank controlled" : Lock(target,s);
                    var info = Effect(parts,group,row);
                    var option = new JObject { ["id"]=row["id"], ["name"]=row["name"], ["method"]=target };
                    if (why != null) option["lock"] = why;
                    option["delivery"] = (string)pending?[group]==(string)row["id"] ? fraction : (double?)null;
                    if (string.IsNullOrEmpty(why) && !Flag(row["start"]) && Rank(row)>Rank(active))
                        fresh.Add(row["name"]);
                    option["requires"] = requires;
                    Copy(option,info,"effects","bureaucracy");
                    option["delta"] = Value(s,info) - current;
                    options.Add(option);
                }
                string label = group == "technique" ? "Technique" :
                    choices.Select(x => (string)x["groupName"]).FirstOrDefault(x => !string.IsNullOrEmpty(x))
                    ?? char.ToUpperInvariant(group[0]) + group.Substring(1).Replace('_',' ');
                plates.Add(new JObject { ["group"]=group, ["label"]=label, ["id"]=active["id"], ["name"]=active["name"],
                    ["options"]=options, ["fresh"]=fresh });
            }
            return plates;
        }
    }
}
