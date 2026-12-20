using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class ProgressCommands
    {
        static readonly string[] Difficulty = { "gentle", "standard", "hard", "sealed" };

        // The tick owns inbox order and the transient reason list. Alerts live in world state.
        public static bool Apply(SaveEnvelope save, GameTables tables, JObject cmd, JArray reasons = null)
        {
            return Apply(save.State,tables,cmd,reasons);
        }

        internal static bool Apply(JObject state, GameTables tables, JObject cmd, JArray reasons,ColumnAccess columns=default)
        {
            var args = cmd["args"] as JObject;
            string kind = (string)cmd["kind"];
            bool Reject(string code)
            {
                ((JArray)state["alerts"]).Add(new JObject {
                    ["week"] = state["week"], ["kind"] = "command-rejected", ["command"] = kind, ["code"] = code
                });
                return false;
            }
            int Nation(JToken token) => token?.Type == JTokenType.String ? tables["nations"].IndexOf((string)token) : -1;
            if (kind == "progress_setup")
            {
                var setup = state["setup"];
                var difficulty = args?["difficulty"];
                var player = args?["player"];
                bool takeover = difficulty == null && player != null && player.Type != JTokenType.Null &&
                                ((int?)setup["player"] ?? -1) < 0;
                if ((int)state["week"] != 0 && !takeover) return Reject("late");
                double d = -1;
                if (difficulty != null)
                {
                    if (difficulty.Type == JTokenType.Integer || difficulty.Type == JTokenType.Float) d = (double)difficulty;
                    else if (difficulty.Type == JTokenType.String) d = Array.IndexOf(Difficulty, (string)difficulty);
                    if (!(d >= 0 && d < Difficulty.Length && Math.Truncate(d) == d)) return Reject("bad_difficulty");
                }
                int index = Nation(player);
                if (player != null && player.Type != JTokenType.Null && index < 0) return Reject("unknown_nation");
                if (difficulty != null) setup["difficulty"] = (int)d;
                if (player != null) setup["player"] = index;
                return true;
            }
            if (kind != "choose_path")
            {
                ((JArray)state["alerts"]).Add(new JObject {
                    ["week"] = state["week"], ["kind"] = "command-unknown", ["command"] = kind
                });
                return false;
            }
            int n = Nation(cmd["nation"]);
            if (n < 0) return Reject("unknown_nation");
            var token = args?["set"];
            string set = token?.Type == JTokenType.String ? (string)token : null;
            if (set != "A" && set != "B") return Reject("bad_set");
            if (!(state["progress"] is JObject)) return Reject("no_archetype");
            var paths = new NationalPaths(state, tables,columns);
            if (paths.Archetype[n] < 0) return Reject("no_archetype");
            if (paths.Fork[n] >= 0) return Reject("chosen");
            if (paths.Date.Year < NationalPaths.From || paths.Date.Year > NationalPaths.To) return Reject("window");
            paths.Choose(n, set, "chosen", reasons);
            paths.Store();
            return true;
        }
    }

    public sealed class NationalPaths
    {
        public const int From = 1851, To = 1865;
        readonly JObject state;
        readonly GameTables tables;
        internal readonly sbyte[] Archetype, Fork;
        readonly int[] forkWeek;
        internal readonly GameDate Date;

        internal NationalPaths(SaveEnvelope save, GameTables tables) : this(save.State,tables) { }

        readonly ColumnAccess columns;
        internal NationalPaths(JObject world, GameTables tables,ColumnAccess columns=default)
        {
            this.columns=columns;
            state = world;
            this.tables = tables;
            Date = Calendar(world);
            var progress = world["progress"];
            Archetype = (sbyte[])columns.Read(progress["archetype"]);
            Fork = (sbyte[])columns.Read(progress["fork"]);
            forkWeek = (int[])columns.Read(progress["forkWeek"]);
        }

        static GameDate Calendar(JObject world) => new GameDate((int)world["week"], (int)world["startYear"]);

        internal void Choose(int n, string set, string factor, JArray reasons)
        {
            Fork[n] = (sbyte)(set == "B" ? 1 : 0);
            forkWeek[n] = Date.Week;
            reasons?.Add(new JObject { ["week"]=Date.Week, ["kind"]="path", ["actor"]=new JObject { ["type"]="nation",
                ["id"]=(string)tables["nations"][n]["id"] }, ["act"]="fork", ["amount"]=(int)Fork[n],
                ["because"]=new JArray { new JObject { ["factor"]=factor, ["value"]=set } } });
        }

        internal void Store()
        {
            columns.Write(state["progress"],"fork","Int8Array", Fork);
            columns.Write(state["progress"],"forkWeek","Int32Array", forkWeek);
        }

        public static void Weekly(SaveEnvelope save, GameTables tables)
        {
            var date = Calendar(save.State);
            if (date.Year != From || date.WeekOfYear != 0) return;
            var paths = new NationalPaths(save, tables);
            for (int n = 0; n < paths.Fork.Length; n++)
                if (paths.Archetype[n] >= 0 && paths.Fork[n] < 0)
                    ((JArray)save.State["alerts"]).Add(new JObject {
                        ["week"] = date.Week, ["kind"] = "fork-open", ["nation"] = tables["nations"][n]["id"], ["until"] = To
                    });
        }

        // Called by the progress stage only at the end of a year.
        public static void YearEnd(SaveEnvelope save, GameTables tables, JArray reasons)
        {
            if (Calendar(save.State).Year != To) return;
            var paths = new NationalPaths(save, tables);
            for (int n = 0; n < paths.Fork.Length; n++)
                if (paths.Archetype[n] >= 0 && paths.Fork[n] < 0) paths.Choose(n, "A", "default", reasons);
            paths.Store();
        }

        internal JArray GoalsOf(JObject goals, int n)
        {
            int a = Archetype[n];
            if (a < 0 || !tables.Has("archetypes") || a >= tables["archetypes"].Count) return new JArray();
            var sets = goals[(string)tables["archetypes"][a]["id"]];
            return (JArray)sets?[Fork[n] == 1 ? 1 : 0] ?? new JArray();
        }
    }
}
