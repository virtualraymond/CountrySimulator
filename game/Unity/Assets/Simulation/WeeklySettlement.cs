using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class WeeklySettlement
    {
        // Stage order matches core/tick. Staggered AI still runs every week.
        public static string[] Stages(int week) => new GameDate(week).MonthEnd
            ? new[] { "labour","freight","clearing","households","finance","investment","population","politics","ai" }
            : new[] { "labour","freight","clearing","households","finance","investment","ai" };

        // One flag byte per building. Full capacity, no idling, and a previous
        // run of one need no additional data. No decimal conversion in transit.
        public static string Plan(string encoded)
        {
            var input = Convert.FromBase64String(encoded);
            using var stream = new MemoryStream(input, false);
            using var reader = new BinaryReader(stream);
            int count = reader.ReadInt32();
            if (count < 0 || count > input.Length - 4) throw new InvalidDataException("Invalid production grid");
            using var output = new MemoryStream(count);
            using var writer = new BinaryWriter(output);
            for (int i = 0; i < count; i++)
            {
                int flags = reader.ReadByte();
                bool closed = (flags & 1) != 0, plot = (flags & 2) != 0;
                double capacity = (flags & 4) != 0 ? reader.ReadDouble() : 1;
                double cap = (flags & 8) != 0 ? reader.ReadDouble() : 1;
                double moth = (flags & 16) != 0 ? reader.ReadDouble() : 0;
                double noted = (flags & 32) != 0 ? reader.ReadDouble() : 1;
                double run = ProductionPlan.PlannedRun(closed, plot, capacity, cap, moth);
                bool note = !closed && !plot && Math.Abs(run - noted) >= .05;
                int code = run == 1 ? 0 : run == 0 ? 1 : 2;
                writer.Write((byte)(code | (note ? (run < noted ? 4 : 8) : 0)));
                if (code == 2) writer.Write(run);
            }
            if (stream.Position != input.Length) throw new InvalidDataException("Extra production rows");
            return Convert.ToBase64String(output.ToArray());
        }

        public static string Production(string input, GameTables tables)
        {
            if (input == null) return null;
            var state = GameTables.ReadJson(input);
            var result = new JObject();
            if ((int)state["week"] == 0)
            {
                ServiceBases.Initialize(state, tables);
                result["services"] = state["services"];
            }
            else
            {
                var rng = state["rng"];
                var random = new RandomStreams((string)rng["seed"],
                    rng["streams"].ToObject<System.Collections.Generic.Dictionary<string,uint[]>>());
                var reasons = new JArray();
                Harvest.Run(state,random,tables,reasons);
                result["harvest"] = state["harvest"];
                result["events"] = state["events"];
                result["alerts"] = state["alerts"];
                result["conf"] = state["banks"]?["conf"];
                result["output"] = state["mods"]?["output"];
                result["streams"] = JObject.FromObject(random.Capture());
                result["reasons"] = reasons;
            }
            using var buffer = new StringWriter(System.Globalization.CultureInfo.InvariantCulture);
            using var writer = new SaveWriter(buffer);
            result.WriteTo(writer);
            return buffer.ToString();
        }

        public static JObject Close(int week, string sizes, GameTables tables, Func<object,JObject> send)
        {
            var opened = send(new { action = "prepare", week, day = 6, sizes });
            if ((int)opened["week"] != week) throw new InvalidDataException("Week mismatch");
            var production = Production((string)opened["production"],tables);
            var runs = Plan((string)opened["buildings"]);
            var result = send(new { action = "settle", week, runs, production, stages = Stages(week) });
            if ((int)result["week"] != week + 1) throw new InvalidDataException("Clock and settlement diverged");
            return result;
        }
    }
}
