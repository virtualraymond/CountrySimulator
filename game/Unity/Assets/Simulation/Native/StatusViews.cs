using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class StatusViews
    {
        readonly ConstructionViews construction;
        readonly bool ownHistory;

        public StatusViews(ConstructionViews existing = null)
        {
            construction = existing ?? new ConstructionViews();
            ownHistory = existing == null;
        }

        public void Record(NativeWorld w, int n, JObject scratch, JArray reasons)
        {
            if (ownHistory) construction.Record(w,n,scratch,reasons);
        }
        public void Read(NativeWorld w, int n, string panel, JObject view,bool compact=false)
        {
            if (panel=="ui/watch" || panel?.StartsWith("ui/watch|",StringComparison.Ordinal)==true)
            {
                foreach (var item in new Reader(w,n).Watch().Properties()) view[item.Name]=item.Value;
                return;
            }
            if (!string.IsNullOrEmpty(panel)) return;
            var reader = new Reader(w, n);
            view["statusUI"] = reader.Status(compact);
            view["watch"] = reader.Watch();
            view["outliner"] ??= new JObject();
            reader.Outliner((JObject)view["outliner"],construction.WorksQueue(w,n),compact);
        }

        sealed partial class Reader
        {
            readonly NativeWorld world;
            readonly JObject state;
            readonly GameTables t;
            readonly int n, week, capital;
            readonly int[] own;
            int underway;

            public Reader(NativeWorld w, int nation)
            {
                world = w;
                state = w.State;
                t = NativeData.Tables(w.Data);
                n = nation;
                week = (int)state["week"];
                var owner = w.Column<int>(state["states"]["nation"]);
                own = Enumerable.Range(0, owner.Length).Where(i => owner[i] == n).ToArray();
                capital = t["states"].IndexOf((string)t["nations"][n]["capital"] ?? "");
                if (state["sites"] is JArray sites)
                    foreach (var site in sites)
                    {
                        int s = (int)site["state"];
                        if ((bool?)site["done"] == true || (bool?)site["abandoned"] == true || owner[s] != n) continue;
                        underway++;
                    }
            }

            Array Col(string section, string key) =>
                (state[section] as JObject)?[key] is JObject column ? world.Column(column) : null;
            static double? Value(Array a, int i) =>
                a != null && i >= 0 && i < a.Length ? NativeWorld.NumberAt(a, i) : (double?)null;
            public double? At(string section, string key, int i) => Value(Col(section,key),i);
            static double? Best(Array a) => a == null ? (double?)null : a.Cast<object>().Select(x => Convert.ToDouble(x)).Append(0).Max();
            static void Put(JObject row, string key, double? value)
            {
                if (value.HasValue) row[key] = value.Value;
            }

            public JObject Watch()
            {
                var prices = new JObject();
                var result = new JObject { ["prices"] = prices };
                if (own.Length == 0) return result;
                int s = own.Contains(capital) ? capital : own[0];
                result["place"] = t["states"][s]["name"];
                result["stateId"] = t["states"][s]["id"];
                int width = t["goods"].Count;
                for (int g = 0; g < width; g++)
                    prices[(string)t["goods"][g]["id"]] = At("markets","price",s*width+g);
                return result;
            }

            public JObject Status(bool compact)
            {
                var m = new JObject { ["nid"] = t["nations"][n]["id"] };
                var treasury = new JObject { ["cash"] = At("nations","treasury",n), ["week"] = null };
                int count = (int)state["dims"]["nNations"];
                var spend = Col("flows","spendWeek");
                var tax = Col("flows","taxWeek");
                double Sum(Array column)
                {
                    int width = column.Length / count;
                    double sum = 0;
                    for (int i = 0; i < width; i++) sum += Value(column,n*width+i) ?? 0;
                    return sum;
                }
                if (spend != null)
                {
                    double cost = Sum(spend);
                    treasury["spend"] = cost;
                    if (tax != null && tax.Length % count == 0 && spend.Length % count == 0)
                        treasury["week"] = Sum(tax) + (At("flows","levyWeek",n) ?? 0) + (At("flows","mintWeek",n) ?? 0) - cost;
                }
                m["treasury"] = treasury;
                var credit = new JObject { ["panic"] = 0, ["strain"] = 0, ["on"] = false };
                if (state["fin"] is JObject && state["banks"] is JObject)
                {
                    Put(credit,"conf",At("banks","conf",n));
                    credit["on"] = Col("banks","conf") != null;
                    string[] phases = { "recovery", "expansion", "overheating", "panic", "depression" };
                    if (At("banks","phase",n) is double phase) credit["phase"] = phases.ElementAtOrDefault((int)phase);
                    credit["panic"] = At("banks","panic",n) ?? 0;
                    credit["strain"] = Math.Max(0,(At("banks","strainUntil",n) ?? 0) - week);
                    credit["bankRate"] = At("central","on",n) > 0 ? At("central","rate",n) :
                        (double?)(state["continent"] as JObject)?["rate"] ?? .05;
                }
                m["credit"] = credit;
                var groups = t.Rows("interest_groups").ToArray();
                if (Col("politics","clout") != null && groups.Length > 0)
                {
                    var voices = new JArray();
                    for (int k = 0; k < groups.Length; k++)
                    {
                        int index = n * groups.Length + k;
                        var group = new JObject { ["id"] = groups[k]["id"] };
                        Put(group,"voice",At("politics","clout",index));
                        Put(group,"mood",At("politics","mood",index));
                        voices.Add(group);
                    }
                    m["voice"] = voices;
                }
                var research = new JObject();
                Put(research,"rp",At("research","rate",n));
                Put(research,"best",Best(Col("research","rate")));
                var queue = Col("research","queue");
                if (queue != null)
                {
                    int idx = (int)(Value(queue,n*queue.Length/count) ?? -1);
                    if (idx >= -1) research["studying"] = idx >= 0 ? t.Rows("techs").ElementAtOrDefault(idx)?["id"] : null;
                }
                m["research"] = research;
                var standing = Col("verdict","standing") ?? Col("progress","standing");
                Put(m,"standingBest",Best(standing));
                if (Best(standing) > 0)
                {
                    Put(m,"standing",Value(standing,n));
                    if (Value(standing,n) > 0)
                        m["standingRank"] = 1 + standing.Cast<object>().Count(x => Convert.ToDouble(x) > Value(standing,n));
                }
                var econ = new JObject();
                Put(econ,"gdp",At("nations","outputYear",n));
                Put(econ,"gdpBest",Best(Col("nations","outputYear")));
                Put(econ,"debt",At("nations","debt",n));
                Put(econ,"rev",At("nations","revenueYear",n));
                Growth(econ);
                m["econ"] = econ;
                Population(m,compact);
                if(compact && state["politics"] is JObject politics && world.Data["movements"]?["rows"] is JArray rows && rows.Count>0)
                {
                    // Match LawDetails.Movements without building and sorting the report.
                    double capacity=NativeMovements.Capacity(world,n);
                    int held=0;
                    if(politics["mov"]?["list"] is JArray movements)
                        foreach(var item in movements)
                            if(item is JObject movement && (int)movement["nation"]==n && movement["action"] is JObject)held++;
                    int usage=200*held;
                    m["authority"]=new JObject {["capacity"]=capacity,["usage"]=usage,["free"]=capacity-usage};
                }
                // NativeBudgetBureau starts with 100/0 until Public Services publishes an assessment.
                if(compact && state["bureau"] is JObject bureau && bureau["produced"] is JArray produced &&
                    bureau["used"] is JArray used && n>=0 && n<produced.Count && n<used.Count &&
                    Scalar.OptionalReal(used[n]) is double spent && spent>0 && Scalar.OptionalReal(produced[n]) is double supplied)
                    m["bureaucracy"]=new JObject {["produced"]=supplied,["used"]=spent,["balance"]=supplied-spent};
                m["display"] = Display(m);
                int rank = (int)(At("verdict","rank",n) ?? 0);
                m["rank"] = rank < 0 && Col("verdict","rank") is sbyte[] ? rank + 256 : rank;
                m["works"] = new JObject { ["underway"] = underway,
                    ["waiting"] = ((state["fiscal"] as JObject)?["queue"] as JArray)?.Count(x => (int?)x["nation"] == n) ?? 0 };
                return m;
            }

            void Growth(JObject econ)
            {
                var records = Col("nations","wkQ");
                if (records == null || !((double?)econ["gdp"] > 0)) return;
                int age = 0, slot = -1;
                for (int i = 5*n; i < 5*n+5; i++)
                {
                    int recorded = (int)Value(records,i).Value;
                    int weeks = week - recorded;
                    if (recorded >= 0 && weeks >= 13 && weeks <= 52 && weeks > age && At("nations","gdpQ",i) > 0)
                    { age = weeks; slot = i; }
                }
                if (slot < 0) return;
                econ["gReal"] = null;
                if (capital < 0 || !(At("nations","pxQ",slot) > 0)) return;
                int width = t["goods"].Count;
                double a = 0, b = 0;
                for (int g = 0; g < width; g++)
                {
                    if (MarketOrder.ServiceSlot(t,g)) continue;
                    double want = 0;
                    foreach (int s in own) want += At("markets","demand",s*width+g) ?? 0;
                    double basis = At("markets","base",capital*width+g) ?? 0;
                    double price = At("markets","price",capital*width+g) ?? 0;
                    if (want > 0 && basis > 0 && price > 0) { a += price * want; b += basis * want; }
                }
                if (b > 0)
                {
                    double ratio = (double)econ["gdp"] / At("nations","gdpQ",slot).Value;
                    double prices = (a / b) / At("nations","pxQ",slot).Value;
                    econ["gReal"] = DMath.Pow(ratio / prices,52d / age) - 1;
                }
            }

            void Population(JObject m,bool compact)
            {
                var jobs = new JObject { ["works"] = At("fiscal","works",n) > 0 ? 1 : 0 };
                if (Col("households","jobless") != null) jobs["count"] = own.Sum(s => At("households","jobless",s) ?? 0);
                if (Col("households","onPlotS") != null) jobs["onPlot"] = own.Sum(s => At("households","onPlotS",s) ?? 0);
                if (Col("fiscal","uOverride") != null)
                {
                    double workers = 0, unemployed = 0;
                    foreach (int s in own)
                    {
                        double force = Math.Max(0,At("households","labour",s) ?? 0);
                        double rate = At("fiscal","uOverride",s) ?? -1;
                        if (rate < 0) rate = force > 0 ? Math.Min(1,Math.Max(0,(At("households","jobless",s) ?? 0) / force)) : 0;
                        workers += force;
                        unemployed += force * rate;
                    }
                    jobs["rate"] = workers > 0 ? unemployed / workers : 0;
                }
                m["jobless"] = jobs;
                var food = new JObject();
                var people = new JObject();
                m["food"] = food;
                m["people"] = people;
                var heads = Col("households","heads");
                if (heads == null || own.Length == 0) return;
                int width = heads.Length / (int)state["dims"]["nStates"];
                // PopulationViews.Living clamps each household before weighting by heads.
                var levels=compact?Col("households","wl"):null;
                var additions=compact?Col("health","solAdd"):null;
                var levelList=compact?state["households"]?["wl"] as JArray:null;
                var additionList=compact?(state["health"] as JObject)?["solAdd"] as JArray:null;
                static double LivingValue(Array column,JArray list,int i) =>
                    list!=null && i<list.Count ? (double?)list[i]??0 : Value(column,i)??0;
                double living=0;
                bool pop = state["pop"] is JObject;
                bool lit = pop && (bool?)state["pop"]["on"] == true && Col("pop","lit")?.Length == heads.Length;
                bool political = Col("politics","rad")?.Length == heads.Length && Col("politics","loy")?.Length == heads.Length;
                int step = Math.Min(3,Math.Max(0,(int)(At("nations","poorRelief",n) ?? 0)));
                double size = At("socsec","size",n) ?? 2;
                double bonus = (At("health","food",n) ?? 0) + (step == 0 || size <= 0 ? 0 : Math.Max(1,Math.Min(5,size)) * (step == 3 ? .03 : .02));
                double total = 0, reading = 0, unrest = 0, rad = 0, loy = 0, starving = 0, worst = -1;
                int famines = 0, worstState = own[0];
                foreach (int s in own)
                {
                    double h = 0, hungry = 0, educated = 0;
                    for (int p = 0; p < width; p++)
                    {
                        int i = s * width + p;
                        double count = Value(heads,i) ?? 0;
                        h += count;
                        if (political)
                        {
                            rad += count * (At("politics","rad",i) ?? 0);
                            loy += count * (At("politics","loy",i) ?? 0);
                        }
                        if (count <= 0) continue;
                        if(compact)living+=count*Math.Max(0,Math.Min(99,
                            LivingValue(levels,levelList,i)+LivingValue(additions,additionList,i)));
                        if ((At("households","fE",i) ?? 1) + bonus < .4) hungry += count;
                        educated += count * (lit ? At("pop","lit",i).Value : At("households","lit0",s) ?? .30);
                    }
                    total += h;
                    double share = h > 0 ? hungry / h : 0;
                    starving += h * share;
                    if (share > worst) { worst = share; worstState = s; }
                    if (At("pop","famState",s) > 0) famines++;
                    if (h > 0) reading += h * (educated / h);
                    unrest += h * (At("politics","unrest",s) ?? 0);
                }
                people["pop"] = total;
                if(compact && total>0)people["living"]=living/total;
                if (pop)
                {
                    food["starving"] = total > 0 ? starving / total : 0;
                    food["famines"] = famines;
                    food["state"] = t["states"][worstState]["id"];
                    if (total > 0) people["literacy"] = reading / total;
                }
                if (total > 0 && Col("politics","unrest") != null) people["unrest"] = unrest / total;
                if (total > 0 && political) { people["rad"] = rad / total; people["loy"] = loy / total; }
            }
        }
    }
}
