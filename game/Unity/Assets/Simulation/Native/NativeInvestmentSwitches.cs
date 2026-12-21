using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeInvestment
    {
        public static int NextSwitchWeek(JToken bd, int b)
        {
            int? last = Scalar.OptionalInteger(bd["methodWeek"]);
            unchecked
            {
                uint x = (uint)(b * 2654435761L + (last ?? -1) * 40503L);
                x = (x ^ (x >> 16)) * 0x45d9f3b;
                x = (x ^ (x >> 16)) * 0x45d9f3b;
                return (last.HasValue ? last.Value + 4 : 0) + (int)((x ^ (x >> 16)) % 9);
            }
        }

        static bool SwitchAllowed(NativeWorld w, int n) =>
            At(w, w.State["lawFx"]?["privateInvest"], n, 1) != 0 && At(w, w.State["nations"]["econ"], n) != 3;

        static bool OwnersRetool(NativeWorld w, int n, JObject b)
        {
            if (Yes(b["closed"]) || Yes(b["plot"]) || Yes(b["hold"]) || b["ramp"] is JObject ||
                Yes(b["bankHeld"]) || !(Scalar.OptionalReal(b["capacity"]) > 0) || Yes(b["playerMethod"])) return false;
            if ((Scalar.OptionalInteger(b["ownerNation"]) ?? Nation(w, Scalar.Integer(b["state"]))) != n || (Scalar.OptionalInteger(b["ownerType"]) ?? 3) != 3) return false;
            var row = NativeData.Tables(w.Data).Find("buildings", Scalar.Text(b["type"]));
            return row != null && !Yes(row["public"]);
        }

        // The compatibility test reads only method definitions. Political
        // and technology gates are checked separately for each owner.
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,
            System.Collections.Concurrent.ConcurrentDictionary<(string,string),bool>> SwitchPairs=new();
        static bool PriceSwitch(GameTables tables, string from, string to)
        {
            if(from==null || from==to)return false;
            var pairs=SwitchPairs.GetOrCreateValue(tables);
            return pairs.TryGetValue((from,to),out bool allowed) ? allowed :
                pairs.GetOrAdd((from,to),Compatible(tables,from,to));
        }

        static bool Compatible(GameTables tables,string from,string to)
        {
            var p = NativeMethodGates.ReadParts(tables, from);
            var q = NativeMethodGates.ReadParts(tables, to);
            if (p == null || q == null || Scalar.Text(p["type"]) != Scalar.Text(q["type"])) return false;
            bool any = false;
            foreach (var group in p.Properties().Skip(1))
            {
                if (Scalar.Text(group.Value) == Scalar.Text(q[group.Name])) continue;
                if (group.Name == "power") return false;
                if (group.Name == "technique" && (!Yes(tables.Find("methods", Scalar.Text(group.Value))?["fuel"]) ||
                    !Yes(tables.Find("methods", Scalar.Text(q[group.Name]))?["fuel"]))) return false;
                any = true;
            }
            return any;
        }

        internal static IEnumerable<int> Retooling(NativeWorld w) =>
            (w.State["sites"] as JArray ?? new JArray()).Where(x => x["retool"] is JObject && Live(x)).Select(x => Scalar.Integer(x["retool"]["b"]));

        // Keep the funding queue numeric. Only the public inspector and
        // optional diagnostics need the full JSON projection.
        sealed class SwitchChoice
        {
            internal int Building;
            internal string Method;
            internal double Gain,Adoption;
            internal JToken Levels;
            internal JObject View()=>new JObject { ["sw"]=true, ["ret"]=double.PositiveInfinity, ["b"]=Building,
                ["alt"]=new JObject { ["id"]=Method }, ["gain"]=Gain, ["lost"]=0, ["k"]=Adoption,
                ["levels"]=Levels, ["bill"]=new JArray(), ["equipVal"]=0 };
        }

        public static JArray SwitchCandidates(NativeWorld w,JArray reasons,JObject scratch,int n,double need) =>
            new JArray(SwitchChoices(w,n,null,null).Select(choice=>choice.View()));

        static List<SwitchChoice> SwitchChoices(NativeWorld w,int n,IEnumerable<int> owned,IEnumerable<JObject> local)
        {
            var t = NativeData.Tables(w.Data);
            var result = new List<SwitchChoice>();
            if (!t.Has("methods") || !t.Has("techs") || !SwitchAllowed(w, n)) return result;
            var recipes = CostRecipes(w);
            var busy = CurrentSites(w)?.Busy ?? new HashSet<int>(Retooling(w));
            var buildings = (JArray)w.State["buildings"];
            var open = CurrentEligibility(w,t,recipes,n,t["buildings"].Count)?.Switches ?? new Dictionary<string,string[]>();
            var openings=w.State.Annotation<BuildingIndex>()?.OpeningByHost;
            OpeningPrices prices=null;
            openings?.TryGetValue(n,out prices);
            var adoption = new Dictionary<(string,string),double>();
            var margins = new Dictionary<(int, string), double>();
            double Value(int s, Recipe r)
            {
                if (!margins.TryGetValue((s, r.Id), out double value)) margins[(s, r.Id)] = value = prices?.Score(s,r) ?? Margin(w, recipes, s, r, 1);
                return value;
            }
            foreach (int i in owned ?? Enumerable.Range(0, buildings.Count))
            {
                var b = (JObject)buildings[i];
                if (!OwnersRetool(w, n, b) || Scalar.Integer(w.State["week"]) < NextSwitchWeek(b, i) || busy.Contains(i)) continue;
                string type = Scalar.Text(b["type"]);
                int s = Scalar.Integer(b["state"]);
                if (!open.TryGetValue(type, out var ids))
                    open[type] = ids = Mixes(t, type).Where(id => NativeMethodGates.MixLock(w, t, n, id) == null).ToArray();
                if (ids.Length < 2) continue;
                var current = recipes.ForBuilding(b);
                double margin = Value(s, current), gain = 0;
                string best = null;
                foreach (string id in ids)
                {
                    if (!PriceSwitch(t, Scalar.Text(b["method"]), id) || NativeMethodGates.MixLock(w, t, n, id, s) != null) continue;
                    var alt = recipes.Find(id);
                    if (alt == null || alt == current) continue;
                    double delta = (Value(s, alt) - margin) * 52;
                    if (delta > gain) { gain = delta; best = id; }
                }
                if (best == null) continue;
                if(!adoption.TryGetValue((type,best),out double fraction))
                {
                    double total = 0, on = 0;
                    foreach (JObject other in local ?? buildings.Cast<JObject>())
                    {
                        if (Yes(other["closed"]) || Yes(other["plot"]) || !(Scalar.OptionalReal(other["capacity"]) > 0) ||
                            Scalar.Text(other["type"]) != type || Nation(w, Scalar.Integer(other["state"])) != n) continue;
                        total += Scalar.Real(other["capacity"]);
                        if (recipes.ForBuilding(other) == recipes.Find(best)) on += Scalar.Real(other["capacity"]);
                    }
                    adoption[(type,best)]=fraction=total>0?on/total:0;
                }
                result.Add(new SwitchChoice { Building=i,Method=best,Gain=gain,Adoption=fraction,Levels=b["capacity"] });
            }
            return result;
        }

        static JObject SwitchFactor(string factor, double value) => new JObject { ["factor"] = factor, ["value"] = value };

        static void ChangeMethod(NativeWorld w, JArray reasons, JObject scratch, int n, int i, string method, JArray because)
        {
            var b = w.State["buildings"][i];
            var index=w.State.Annotation<BuildingIndex>();
            var supply=index?.Supply;
            var before=supply!=null && Scalar.OptionalReal(b["capacity"])>0 ? index.Recipes.ForBuilding((JObject)b) : null;
            NativeFirms.SwitchNow(w, reasons, scratch, i, method);
            if(before!=null)
            {
                supply.Change(before,-1);
                supply.Change(index.Recipes.ForBuilding((JObject)b),1);
            }
            reasons.Add(new JObject { ["week"] = w.State["week"], ["kind"] = "invest", ["actor"] = new JObject { ["type"] = "owners", ["id"] = n },
                ["act"] = "retool", ["target"] = new JObject { ["type"] = "building", ["id"] = b["type"] },
                ["where"] = new JObject { ["state"] = b["state"] }, ["amount"] = 0, ["because"] = because });
        }

        static string FundChoice(NativeWorld w,JArray reasons,JObject scratch,int n,SwitchChoice choice,double conf)
        {
            ChangeMethod(w,reasons,scratch,n,choice.Building,choice.Method,
                new JArray(SwitchFactor("gain_year_per_level",choice.Gain),SwitchFactor("know_how",choice.Adoption),
                    SwitchFactor("conf",conf)));
            return "free_switch";
        }

        public static string FundSwitch(NativeWorld w, JArray reasons, JObject scratch, int n, JObject it, double conf)
        {
            if (Scalar.OptionalReal(it["equipVal"]) > 0) throw new InvalidOperationException("Expected a free method switch");
            ChangeMethod(w, reasons, scratch, n, Scalar.Integer(it["b"]), Scalar.Text(it["alt"]["id"]),
                new JArray(SwitchFactor("gain_year_per_level", Scalar.Real(it["gain"])), SwitchFactor("know_how", Scalar.Real(it["k"])),
                    SwitchFactor("conf", conf)));
            return "free_switch";
        }

        public static string UpgradeOnUnlock(NativeWorld w, JArray reasons, JObject scratch, int n, int b, JArray ids, string why = "tech_unlock", HashSet<int> occupied=null)
        {
            var bd = (JObject)w.State["buildings"][b];
            if (ids.Count == 0 || !SwitchAllowed(w, n) || !OwnersRetool(w, n, bd) || (occupied?.Contains(b) ?? Retooling(w).Contains(b))) return null;
            var recipes = Recipes.Shared(NativeData.Tables(w.Data));
            var current = recipes.ForBuilding(bd);
            int s = Scalar.Integer(bd["state"]);
            double scale = Scale(w, bd), initial = Margin(w, recipes, s, current, scale), margin = initial;
            string best = null;
            foreach (string id in ids)
            {
                var recipe = recipes.Find(id);
                if (recipe == null || recipe == current) continue;
                double value = Margin(w, recipes, s, recipe, scale);
                if (value > margin) { best = id; margin = value; }
            }
            if (best != null) ChangeMethod(w, reasons, scratch, n, b, best,
                new JArray(SwitchFactor(why, 1), SwitchFactor("gain_year_per_level", (margin - initial) * 52)));
            return best;
        }

        static bool CanReopen(NativeWorld w, int n, JToken b) =>
            !Yes(b["closed"]) && !Yes(b["plot"]) && Nation(w, Scalar.Integer(b["state"])) == n && !Yes(b["hold"]) &&
            Scalar.OptionalReal(b["capacity"]) > 0 && (Yes(b["mothballed"]) || Scalar.OptionalReal(b["moth"]) > 0);

        public static bool HasMoth(NativeWorld w, int n) => HostBuildings(w,n).Any(b => CanReopen(w, n, b));

        static void ReopenBids(NativeWorld w,JArray reasons,JObject scratch,int n,List<Bid> bids)
        {
            var first=new Dictionary<(int,string),Bid>();
            foreach(var bid in bids) first.TryAdd((bid.State,bid.Type),bid);
            var buildings=(JArray)w.State["buildings"];
            foreach(int i in HostIndices(w,n))
            {
                var b=buildings[i];
                if(!CanReopen(w,n,b)) continue;
                first.TryGetValue((Scalar.Integer(b["state"]),Scalar.Text(b["type"])),out var bid);
                var because=bid==null ? new JArray() : new JArray(SwitchFactor("expected_return",bid.Return),
                    SwitchFactor("hurdle",bid.Hurdle));
                NativeFirms.ReopenLevel(w,reasons,scratch,i,because);
            }
        }

        public static void Reopen(NativeWorld w, JArray reasons, JObject scratch, int n, JArray cands)
        {
            var buildings = (JArray)w.State["buildings"];
            for (int i = 0; i < buildings.Count; i++)
            {
                var b = buildings[i];
                if (!CanReopen(w, n, b)) continue;
                var c = cands?.FirstOrDefault(x => Scalar.OptionalInteger(x["state"]) == Scalar.Integer(b["state"]) && Scalar.Text(x["type"]) == Scalar.Text(b["type"]));
                var because = c == null ? new JArray() : new JArray(SwitchFactor("expected_return", Scalar.Real(c["perUnit"]["ret"])),
                    SwitchFactor("hurdle", Scalar.Real(c["perUnit"]["hurdle"])));
                NativeFirms.ReopenLevel(w, reasons, scratch, i, because);
            }
        }
    }
}
