using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // One instance per scoring pass. The verdict window supplies flow measures,
    // while the other inputs come from the current saved world.
    public sealed class PathGoals
    {
        readonly GameTables tables;
        readonly JObject world, goals;
        readonly NationalPaths paths;
        readonly Dictionary<JToken, Array> decoded = new Dictionary<JToken, Array>();

        public interface IWindow
        {
            double MadeShare(int nation, int good);
            double ServiceShare(int nation, int service);
            double PopulationRatio(int nation);
            double WageGrowth(int nation);
        }

        public PathGoals(SaveEnvelope save, GameTables tables, JObject goals) : this(save.State,tables,goals) { }

        readonly ColumnAccess columns;
        internal PathGoals(JObject state, GameTables tables, JObject goals,ColumnAccess columns=default)
        {
            this.columns=columns;
            world = state;
            this.tables = tables;
            this.goals = goals;
            paths = new NationalPaths(world, tables,columns);
        }

        public JArray GoalsOf(int nation) => paths.GoalsOf(goals, nation);
        public static double Points(double progress) => progress >= 1 ? 25 : 15 * Math.Max(0, progress);
        public static double Progress(double value, double target, string kind)
        {
            if (kind == "law_not") return value >= 1 ? 1 : 0;
            return target > 0 ? Math.Min(1, Math.Max(0, value / target)) : 0;
        }

        Array Data(JToken token)
        {
            if (!decoded.TryGetValue(token, out var values))
                decoded.Add(token, values = columns.Read(token));
            return values;
        }

        double At(JToken token, int index) => token == null || token.Type == JTokenType.Null ?
            0 : Convert.ToDouble(Data(token).GetValue(index));

        public int OwnedTechs(int nation)
        {
            var tech = world["nations"]["tech"];
            if (!tables.Has("techs") || tech == null) return 0;
            int count = 0, size = tables["techs"].Count;
            for (int i = 0; i < size; i++) if (At(tech, nation * size + i) != 0) count++;
            return count;
        }

        double LawNot(int n, string group, string step)
        {
            if (!(world["politics"] is JObject)) return 0;
            string key = Regex.Replace(group, "_([a-zA-Z0-9_])", match => match.Groups[1].Value.ToUpperInvariant());
            var mirror = world["nations"][key];
            if (mirror == null) return 0;
            var rows = tables.Rows("laws").Where(r => (string)r["group"] == group)
                .OrderBy(r => (int?)r["order"] ?? 0).ToList();
            int index = rows.FindIndex(r => (string)r["id"] == group + "." + step || (string)r["id"] == step);
            return index >= 0 && At(mirror, n) != index ? 1 : 0;
        }

        public double Value(int n, JObject goal, IWindow window)
        {
            var nations = world["nations"];
            var banks = world["banks"] as JObject;
            var feed = world["progress"]["feed"];
            switch ((string)goal["kind"])
            {
                case "made_share":
                    int g = tables["goods"].IndexOf((string)goal["good"]);
                    return g < 0 ? 0 : window.MadeShare(n, g);
                case "svc_share":
                    var services = tables.Has("services") ? tables.Rows("services") :
                        tables.Rows("goods").Where(r => (string)r["kind"] == "freight" || (string)r["kind"] == "service");
                    int k = services.ToList().FindIndex(r => (string)r["id"] == (string)goal["service"]);
                    return k < 0 ? 0 : window.ServiceShare(n, k);
                case "foreign":
                    double output = At(nations["outputYear"], n);
                    return banks?["foreign"] != null && output > 0 ?
                        (At(banks["foreign"], n) + At(banks["foreignBonds"], n)) / output : 0;
                case "deposits_share":
                    if (banks?["deposits"] == null) return 0;
                    double total = 0, own = 0;
                    for (int i = 0; i < (int)world["dims"]["nNations"]; i++)
                    {
                        double par = At(nations["par"], i);
                        double amount = At(banks["deposits"], i) * (par == 0 ? 1 : par);
                        total += amount;
                        if (i == n) own = amount;
                    }
                    return total > 0 ? own / total : 0;
                case "techs": return OwnedTechs(n);
                case "firsts":
                    var firsts = (world["research"] as JObject)?["first"];
                    if (firsts == null) return 0;
                    int count = 0;
                    foreach (var entry in Data(firsts)) if (Convert.ToInt32(entry) == n) count++;
                    return count;
                case "literacy": return At(feed["literacy"], n);
                case "pop_ratio": return window.PopulationRatio(n);
                case "wage_g": return window.WageGrowth(n);
                case "works": return At(feed["greatWorks"], n);
                case "law_not": return LawNot(n, (string)goal["group"], (string)goal["step"]);
                default: return 0;
            }
        }

        // Returns goal points per nation for the Destiny component of the Verdict.
        public double[] Score(IWindow window)
        {
            int count = (int)world["dims"]["nNations"];
            var progress = new double[count * 3];
            var points = new double[count];
            for (int n = 0; n < count; n++)
            {
                var selected = GoalsOf(n);
                for (int i = 0; i < selected.Count && i < 3; i++)
                {
                    var goal = (JObject)selected[i];
                    double p = Progress(Value(n, goal, window), (double)goal["x"], (string)goal["kind"]);
                    progress[n * 3 + i] = p;
                    points[n] += Points(p);
                }
            }
            columns.Write(world["verdict"],"goal","Float64Array", progress);
            return points;
        }
    }
}
