using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        static int[] LeagueJobs(NativeWorld w) =>
            new[] { "hands", "operatives", "mechanics" }
                .Select(id => Scalar.OptionalInteger(w.Data["professions"]?["index"]?[id]) ?? -1).Where(i => i >= 0).ToArray();

        // The annual sample precedes December's monthly insertion. The leader
        // and policy tests consume the updated year history immediately.
        public static void Yearly(NativeWorld w, JArray reasons, JObject scratch) =>
            RecordHistory(w, scratch, true);

        public static void History(NativeWorld w, JArray reasons, JObject scratch) =>
            RecordHistory(w, scratch, false);

        static void RecordHistory(NativeWorld w, JObject scratch, bool annual)
        {
            var state = w.State;
            var p = state["politics"];
            var pin = scratch["politicsPin"];
            var owner = w.Column<int>(state["states"]["nation"]);
            int countries = Scalar.Integer(state["dims"]["nNations"]), pos = Scalar.Integer(p["grainPos"]);
            var grain = w.Column<double>(p["grainRing"]);
            using var stream = new MemoryStream();
            using var writer = new BinaryWriter(stream);
            foreach (var name in new[] { "heads", "rw" })
                foreach (double value in NativeMovements.Numbers(w,pin[name])) writer.Write(value);
            if (annual)
            {
                foreach (var price in grain) writer.Write(price);
            }
            else foreach (var b in state["buildings"])
            {
                int n = owner[Scalar.Integer(b["state"])];
                if (n < 0 || !(b["acct"] is JObject acct)) continue;
                writer.Write(n);
                writer.Write(Scalar.OptionalInteger(p["typeCls"][Scalar.Text(b["type"])]) == 2);
                writer.Write(WeeklyAccount.Read(acct,WeeklyAccount.Field.Revenue));
                writer.Write(WeeklyAccount.Read(acct,WeeklyAccount.Field.Inputs));
                writer.Write(WeeklyAccount.Read(acct,WeeklyAccount.Field.Wages));
            }
            var date = new GameDate(Scalar.Integer(state["week"]));
            var reply = PoliticalHistory.Run(new JObject {
                ["states"] = owner.Length, ["countries"] = countries, ["jobs"] = pin["nP"],
                ["owner"] = new JArray(owner), ["annual"] = annual, ["weeks"] = date.Month % 3 == 2 ? 5 : 4,
                ["pos"] = pos, ["league"] = new JArray(LeagueJobs(w)),
                ["data"] = stream.ToArray()
            });
            using var reader = new BinaryReader(new MemoryStream((byte[])reply["data"]));
            if (annual)
            {
                foreach (var key in new[] { "grainYear", "rwYear" })
                {
                    var values = w.Column<double>(p[key]);
                    for (int i = 0; i < values.Length; i += 4)
                    {
                        Array.Copy(values, i, values, i + 1, 3);
                        values[i] = reader.ReadDouble();
                    }
                }
                foreach (var key in new[] { "grainN", "rwN" }) p[key] = Math.Min(4, Scalar.Integer(p[key]) + 1);
            }
            else
            {
                int months = Scalar.Integer(p["months"]), goods = Scalar.Integer(state["dims"]["nGoods"]);
                int? index = Scalar.OptionalInteger(w.Data["goods"]["index"]["grain"]);
                var prices = w.Column<double>(state["markets"]["price"]);
                var wages = w.Column<double>(p["rwHist"]);
                for (int s = 0; s < owner.Length; s++)
                {
                    if (index.HasValue) grain[s * 60 + pos] = prices[s * goods + index.Value];
                    wages[s * 4 + months % 4] = reader.ReadDouble();
                }
                p["grainPos"] = (pos + 1) % 60;
                void Insert(string name, int width)
                {
                    var values = w.Column<double>(p[name]);
                    for (int n = 0; n < countries; n++) values[n * width + months % width] = reader.ReadDouble();
                }
                Insert("profRing", 24);
                Insert("worksRing", 12);
                p["months"] = months + 1;
            }
            if (reader.BaseStream.Position != reader.BaseStream.Length)
                throw new InvalidDataException("Political history length mismatch");
        }

        public static void Windows(NativeWorld w, JArray reasons, JObject scratch)
        {
            var state = w.State;
            var p = state["politics"];
            int count = Scalar.Integer(state["dims"]["nNations"]), week = Scalar.Integer(state["week"]);
            var groups = new[] { "banking", "monetary_standard", "poor_relief", "land_reform" }
                .Select(name => Array.IndexOf(LawKeys, name)).ToArray();
            int combination = Array.IndexOf(LawKeys, "combination");
            var window = w.Column<int>(p["window"]);
            var law = w.Column<byte>(p["law"]);
            var prevPanic = w.Column<byte>(p["prevPanic"]);
            var prevPhase = w.Column<sbyte>(p["prevPhase"]);
            var prevCard = w.Column<sbyte>(p["prevCard"]);
            T[] Optional<T>(JToken value) => value is JObject marker ? w.Column<T>(marker) : null;
            var banks = state["banks"] as JObject;
            var panic = Optional<byte>(banks?["panic"]);
            var phase = Optional<sbyte>(banks?["phase"]);
            var card = Optional<sbyte>((state["central"] as JObject)?["card"]);
            var crisis = ((state["continent"] as JObject)?["crisis"] as JObject)?["lastWeek"];
            using var stream = new MemoryStream();
            using var writer = new BinaryWriter(stream);
            for (int n = 0; n < count; n++)
            {
                foreach (int group in groups) writer.Write(window[n * LawKeys.Length + group]);
                writer.Write(prevPanic[n]);
                writer.Write(prevPhase[n]);
                writer.Write(prevCard[n]);
                writer.Write(panic?[n] ?? (byte)0);
                writer.Write(phase?[n] ?? (sbyte)0);
                writer.Write(card?[n] ?? (sbyte)0);
                writer.Write(law[n * LawKeys.Length + combination]);
            }
            var owner = w.Column<int>(state["states"]["nation"]);
            var famine = scratch["politicsPin"]["famine"];
            for (int s = 0; s < owner.Length; s++) if (Scalar.Flag(famine[s])) writer.Write(owner[s]);
            var packet = new JObject {
                ["count"] = count, ["week"] = week, ["duration"] = 52, ["previous"] = p["prevCrisisWeek"],
                ["panic"] = panic != null, ["phase"] = phase != null, ["card"] = card != null,
                ["league"] = new JArray(LeagueJobs(w)),
                ["data"] = stream.ToArray()
            };
            if (crisis != null) packet["crisis"] = crisis;
            var result = PoliticalWindows.Run(packet);
            if (result["crisis"] != null) p["prevCrisisWeek"] = result["crisis"];
            foreach (var row in result["windows"])
                window[Scalar.Integer(row[0]) * LawKeys.Length + groups[Scalar.Integer(row[1])]] = Scalar.Integer(row[2]);
            foreach (var row in result["ended"])
            {
                w.Column<sbyte>(p["endedPhase"])[Scalar.Integer(row[0])] = (sbyte)row[1];
                w.Column<int>(p["phaseEnd"])[Scalar.Integer(row[0])] = week;
            }
            panic?.CopyTo(prevPanic, 0);
            phase?.CopyTo(prevPhase, 0);
            card?.CopyTo(prevCard, 0);
            foreach (var mod in result["mods"]) ((JArray)p["orgMods"]).Add(mod);
            foreach (var entry in result["memory"]) ((JArray)p["memory"]).Add(entry);
        }
    }
}
