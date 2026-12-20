using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Current-format envelope. Keep unknown fields for browser interoperability.
    public sealed class SaveEnvelope
    {
        readonly JObject root;
        public RandomStreams Random { get; }
        public JObject State => (JObject)root["state"];
        public JArray Inbox => (JArray)root["inbox"];
        public string Nation => (string)root["nation"];
        public string GameVersion => (string)root["gameVersion"];
        public string TablesHash => (string)root["tablesHash"];

        public SaveEnvelope(string text) : this(GameTables.ReadJson(text)) { }

        public static SaveEnvelope NewGame(string directory, CampaignSetup setup, string nation,
            string seed, string difficulty, bool network)
        {
            var command = setup.Command(difficulty, nation);
            string prefix = Path.Combine(directory, setup.Map);
            using var file = File.OpenRead(prefix + ".opening.gz");
            using var gzip = new System.IO.Compression.GZipStream(file, System.IO.Compression.CompressionMode.Decompress);
            using var reader = new StreamReader(gzip);
            var data = GameTables.ReadJson(reader.ReadToEnd());
            if ((string)data["tablesHash"] != setup.Tables.Hash || (int)data["week"] != 0)
                throw new InvalidDataException("Opening does not match the selected map");
            var draws = GameTables.ReadJson(File.ReadAllText(prefix + ".draws.json"));
            seed = CampaignSetup.CleanSeed(seed);
            data["seed"] = seed;
            data["rng"] = new JObject { ["seed"] = seed, ["streams"] = new JObject() };
            data["nation"] = nation;
            var save = new SaveEnvelope(data);
            int Draw(RandomStreams.Stream stream, JToken bounds)
            {
                int lo = (int)bounds[0];
                return lo + stream.Int((int)bounds[1] - lo + 1);
            }
            var finance = save.Random["finance"];
            var plan = save.State["continent"]["bullion"]["plan"];
            foreach (var key in new[] { "rushStart", "islesStart", "newFields", "oldRealmsGold" })
                plan[key] = Draw(finance, draws["bullion"][key]);
            var population = save.Random["population"];
            foreach (var region in draws["hungry"])
            {
                int from = Draw(population, region["from"]);
                save.State["pop"]["hungry"][(string)region["id"]] = new JObject
                {
                    ["from"] = from, ["to"] = from + Draw(population, region["len"])
                };
            }
            if (setup.Map == "earth1836" && network) save.State["trade"]["network"] = true;
            command["seq"] = 0;
            save.Inbox.Add(command);
            return save;
        }

        // Assemble current-format saves in the player. The worker supplies only
        // live state, RNG, player and pending orders, with raw numeric columns.
        public static SaveEnvelope Capture(Stream source, GameTables tables, string version)
        {
            const int chunk = 65536;
            using var reader = new BinaryReader(source,System.Text.Encoding.UTF8,true);
            int length = reader.ReadInt32();
            if (length < 2 || length > source.Length - source.Position)
                throw new InvalidDataException("Incomplete checkpoint");
            var data = GameTables.ReadJson(new System.Text.UTF8Encoding(false,true).GetString(reader.ReadBytes(length)));
            if ((int?)data["state"]?["shapeVersion"] != 1)
                throw new InvalidDataException("Unsupported world shape");
            foreach (var column in data.Descendants().OfType<JObject>().Where(x => x["$ta"] != null).ToList())
            {
                string name = (string)column["$ta"];
                int count = (int)column["bytes"];
                if (count < 0 || count > 256*1024*1024 || count % SaveArrays.Width(name) != 0 ||
                    !(column["offsets"] is JArray offsets))
                    throw new InvalidDataException("Invalid checkpoint column");
                byte[] bytes = new byte[count];
                int next = 0;
                foreach (var offset in offsets)
                {
                    int start = (int)offset;
                    if (offset.Type != JTokenType.Integer || start < next || start >= count || start % chunk != 0)
                        throw new InvalidDataException("Invalid checkpoint offset");
                    next = Math.Min(start+chunk,count);
                    for (int pos = start; pos < next;)
                    {
                        int read = reader.Read(bytes,pos,next-pos);
                        if (read == 0) throw new EndOfStreamException("Incomplete checkpoint column");
                        pos += read;
                    }
                }
                column.Replace(SaveArrays.EncodeBytes(name,bytes));
            }
            if (source.Position != source.Length) throw new InvalidDataException("Extra checkpoint bytes");
            data["format"] = "lon-save";
            data["saveVersion"] = 1;
            data["gameVersion"] = version;
            data["tablesHash"] = tables.Hash;
            data["seed"] = data["rng"]["seed"];
            data["week"] = data["state"]["week"];
            var ids = new JObject();
            foreach (string table in new[] { "goods","states","nations" })
                ids[table] = new JArray(tables.Rows(table).Select(row => (string)row["id"]));
            data["ids"] = ids;
            var slots = new JArray();
            foreach (var need in tables.Rows("needs"))
                if ((string)need["id"] != "services")
                    foreach (var item in need["goods"]) slots.Add((string)need["id"] + "/" + (string)item["good"]);
            data["needSlots"] = slots;
            return new SaveEnvelope(data);
        }

        internal SaveEnvelope(JObject data)
        {
            root = data;
            if ((string)root["format"] != "lon-save" || root["saveVersion"]?.Type != JTokenType.Integer ||
                (int)root["saveVersion"] != 1) throw new InvalidDataException("Unsupported save format");
            if (root["gameVersion"]?.Type != JTokenType.String ||
                (root["tablesHash"]?.Type != JTokenType.Null && root["tablesHash"]?.Type != JTokenType.String) ||
                root["seed"]?.Type != JTokenType.String || !(root["rng"] is JObject rng) ||
                !JToken.DeepEquals(root["seed"], rng["seed"]) || !(rng["streams"] is JObject streams))
                throw new InvalidDataException("Invalid save metadata");
            var words = new Dictionary<string, uint[]>();
            foreach (var pair in streams.Properties())
            {
                if (!(pair.Value is JArray a) || a.Count != 4 || a.Any(w => w.Type != JTokenType.Integer ||
                    (long)w < 0 || (long)w > uint.MaxValue)) throw new InvalidDataException("Invalid stream " + pair.Name);
                words.Add(pair.Name, a.ToObject<uint[]>());
            }
            Random = new RandomStreams((string)root["seed"], words);
            if (!(root["state"] is JObject state) || !(root["inbox"] is JArray) ||
                root["week"]?.Type != JTokenType.Integer || (int)root["week"] < 0 ||
                !JToken.DeepEquals(root["week"], state["week"]) ||
                !(state["dims"] is JObject dims) || !(root["ids"] is JObject ids))
                throw new InvalidDataException("Invalid world state");
            if (root["openingCount"] is JToken opening &&
                (opening.Type != JTokenType.Integer || (int?)state["dayOfWeek"] is not (> 0) ||
                 (long)opening < 0 || (long)opening > Inbox.Count))
                throw new InvalidDataException("Invalid opening command count");
            if (state["institutionDays"] != null && !JToken.DeepEquals(state["institutionDays"], state["dayOfWeek"]))
                throw new InvalidDataException("Institution clock mismatch");
            if (state["dayOfWeek"] is JToken day && (day.Type != JTokenType.Integer || (int)day < 0 || (int)day > 6))
                throw new InvalidDataException("Invalid day of week");
            foreach (string key in new[] { "goods", "states", "nations" })
            {
                string dim = "n" + char.ToUpperInvariant(key[0]) + key.Substring(1);
                if (!(ids[key] is JArray list) || list.Any(id => id.Type != JTokenType.String) ||
                    dims[dim]?.Type != JTokenType.Integer || (int)dims[dim] != list.Count)
                    throw new InvalidDataException("Invalid axis " + key);
            }
        }

        internal JObject Snapshot()
        {
            var copy = (JObject)root.DeepClone();
            copy["rng"]["streams"] = JObject.FromObject(Random.Capture());
            copy["week"] = copy["state"]["week"];
            return copy;
        }

        public string Serialize()
        {
            root["rng"]["streams"] = JObject.FromObject(Random.Capture());
            root["week"] = State["week"];
            var d = new GameDate((int)State["week"], (int?)State["startYear"] ?? 1836);
            root["date"] = JObject.FromObject(new { week = d.Week, year = d.Year, month = d.Month,
                weekOfYear = d.WeekOfYear, weekOfMonth = d.WeekOfMonth, monthEnd = d.MonthEnd });
            if ((int?)State["dayOfWeek"] > 0) root["date"]["dayOfWeek"] = State["dayOfWeek"];
            using var buffer = new StringWriter(System.Globalization.CultureInfo.InvariantCulture);
            using var writer = new SaveWriter(buffer);
            root.WriteTo(writer);
            return buffer.ToString();
        }
    }
}
