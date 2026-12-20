using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class NativeLedgerException : Exception
    {
        public JArray Breaks { get; }
        internal NativeLedgerException(JArray errors) : base(Describe(errors)) => Breaks = errors;

        static string Describe(JArray errors)
        {
            var b = errors[0];
            string Cell(string key) => Convert.ToString(((JValue)b[key]).Value, CultureInfo.InvariantCulture);
            return $"ledger break [{b["check"]}] week {b["week"]} at {b["holder"]}: expected {Cell("expected")}, got {Cell("actual")}" +
                (errors.Count > 1 ? $" (+{errors.Count - 1} more)" : "");
        }
    }

    // Project only the cells consumed by the existing weekly checks. Opening
    // values must be copied before any stage changes the underlying columns.
    public sealed class NativeLedger
    {
        readonly NativeWorld world;
        readonly WeeklyLedger ledger;
        JObject State => world.State;
        int Week => (int)State["week"];
        NativeLedger(NativeWorld w)
        {
            world = w;
            ledger = new WeeklyLedger(Snapshot(false), NativeData.Tables(w.Data), Week);
        }
        public static NativeLedger Begin(NativeWorld w) => new NativeLedger(w);
        public void End(NativeWorld w)
        {
            if (w != world) throw new InvalidOperationException("Ledger belongs to another transaction");
            var errors = ledger.Report(Snapshot(true));
            if (errors.Count != 0) throw new NativeLedgerException(errors);
        }

        JObject Snapshot(bool end) => new JObject
        {
            ["week"] = Week, ["goods"] = Goods(end), ["money"] = Money(end), ["shipments"] = Shipments(end)
        };

        static bool Missing(JToken token) => token == null || token.Type == JTokenType.Null;
        static IEnumerable<JObject> Rows(JToken token) =>
            token is JArray rows ? rows.Children<JObject>() : Array.Empty<JObject>();
        double[] Values(JToken token)
        {
            if (Missing(token)) return null;
            if (token is JArray list) return list.Values<double>().ToArray();
            var a = world.Column(token);
            if (a is double[] d) return d;
            var copy = new double[a.Length];
            Array.Copy(a, copy, a.Length);
            return copy;
        }
        static string Encode(MemoryStream stream) =>
            Convert.ToBase64String(stream.GetBuffer(), 0, checked((int)stream.Length));

        JObject Goods(bool end)
        {
            using var bytes = new MemoryStream();
            using var output = new BinaryWriter(bytes);
            void Column(JToken token)
            {
                var a = Values(token);
                output.Write(a?.Length ?? -1);
                if (a == null) return;
                output.Write(-1);
                foreach (double value in a) output.Write(value);
            }
            var stocks = State["stocks"];
            Column(stocks["qty"]);
            Column(stocks["inQty"]);
            Column(stocks["inTransit"]);
            if (!end) return new JObject { ["data"] = Encode(bytes), ["qty32"] = world.Column(stocks["qty"]) is float[] };
            foreach (var key in new[] { "made", "used", "shippedIn", "shippedOut" }) Column(State["flows"][key]);
            Column(stocks["store"]);
            var ids = new Dictionary<string,int>();
            var names = new JArray();
            void Inventory(JToken record, int state, int kind)
            {
                if (!(record is JObject held)) return;
                foreach (var p in held.Properties())
                {
                    if (!ids.TryGetValue(p.Name, out int index))
                    {
                        ids.Add(p.Name, index = ids.Count);
                        names.Add(p.Name);
                    }
                    output.Write(state);
                    output.Write(index * 2 + kind);
                    output.Write((double)p.Value);
                }
            }
            foreach (var b in Rows(State["buildings"]))
            {
                int state = (int?)b["state"] ?? -1;
                Inventory(b["held"], state, 0);
                if (!Missing(stocks["inQty"])) Inventory(b["inStock"], state, 1);
            }
            output.Write(int.MinValue);
            var trade = State["trade"] as JObject;
            var held = Values(trade?["held"]) ?? Array.Empty<double>();
            for (int i = 0; i < held.Length; i++)
                if (held[i] != 0) { output.Write(i); output.Write(held[i]); }
            output.Write(-1);
            var routes = trade?["routes"] as JArray;
            output.Write(routes?.Count ?? 0);
            foreach (var route in Rows(routes))
            {
                output.Write((int?)route["src"] ?? -1);
                output.Write((int?)route["good"] ?? -1);
                output.Write((double?)route["waiting"] ?? 0);
            }

            // Each column contributes only its first nonfinite cell, in world order.
            var bands = new JArray();
            foreach (var section in State.Properties())
            {
                if (!(section.Value is JObject fields)) continue;
                foreach (var field in fields.Properties())
                {
                    if (!(field.Value is JObject marker) || marker["$ta"] == null) continue;
                    var array = world.Column(marker);
                    if (!(array is double[] || array is float[])) continue;
                    var values = Values(marker);
                    for (int i = 0; i < values.Length; i++)
                    {
                        if (!double.IsNaN(values[i]) && !double.IsInfinity(values[i])) continue;
                        bands.Add(new JArray(section.Name, field.Name, values.Length, 1));
                        output.Write(i);
                        output.Write(values[i]);
                        break;
                    }
                }
            }
            return new JObject { ["data"] = Encode(bytes), ["week"] = Week, ["dims"] = State["dims"],
                ["gids"] = names, ["bands"] = bands };
        }

        JObject Money(bool end)
        {
            using var bytes = new MemoryStream();
            using var output = new BinaryWriter(bytes);
            void Column(JToken token)
            {
                var a = Values(token);
                output.Write(a?.Length ?? -1);
                if (a != null) foreach (double value in a) output.Write(value);
            }
            void Records(JToken rows, Action<JObject> write)
            {
                output.Write((rows as JArray)?.Count ?? 0);
                foreach (var row in Rows(rows)) write(row);
            }
            var n = State["nations"];
            var flows = State["flows"];
            var continent = State["continent"] as JObject;
            var overseas = continent?["overseas"] as JObject;
            bool fin = !Missing(State["fin"]);
            if (end || !fin) Column(n["par"]);
            Column(State["states"]["nation"]);
            Column(State["households"]["cash"]);
            Column(n["ownersCash"]);
            Column(n["treasury"]);
            foreach (var key in new[] { "buildings", "sites" })
                Records(State[key], row =>
                {
                    output.Write((int)row[key == "buildings" ? "state" : "nation"]);
                    output.Write((double)row["cash"]);
                });
            output.Write(overseas == null ? 0 : 1);
            Column(overseas?["purse"]);
            if (end)
            {
                Column(overseas?["normalPurse"]);
                Column(flows["subsist"]);
            }
            if (!fin) Column(n["goldNet"]);
            else
            {
                var banks = State["banks"];
                var central = State["central"] as JObject;
                foreach (var key in new[] { "gold", "silver", "hoardGold", "hoardSilver" }) Column(banks[key]);
                Column(central?["gold"]);
                Column(central?["silver"]);
                if (end)
                {
                    foreach (var key in new[] { "bankOp", "bankCross", "metalMade" }) Column(flows[key]);
                    foreach (var key in new[] { "deposits", "hoard", "issued", "loans", "foreign", "bondsHeld",
                        "foreignBonds", "cbDebt", "capital" }) Column(banks[key]);
                    var bullion = continent?["bullion"] as JObject;
                    Column(bullion?["owed"]);
                    var price = bullion?["silverPrice"];
                    Column(Missing(price) ? null : new JArray(price));
                    Records(State["credit"]["loans"], row =>
                    {
                        output.Write((int)row["bank"]);
                        output.Write((int)row["cur"]);
                        output.Write((byte)row["bType"]);
                        output.Write((int)row["bId"]);
                        output.Write((double)row["principal"]);
                        output.Write((double)row["arrears"]);
                    });
                    Records(State["credit"]["bonds"], row =>
                    {
                        output.Write((byte)((string)row["holderType"] == "owners" ? 1 : 0));
                        output.Write((int)row["holder"]);
                        output.Write((int)row["issuer"]);
                        output.Write((double)row["face"]);
                    });
                }
            }
            return new JObject { ["data"] = Encode(bytes), ["week"] = Week, ["fin"] = fin,
                ["nations"] = State["dims"]["nNations"] };
        }

        JObject Shipments(bool end)
        {
            var result = new JObject();
            string Dense(JToken token)
            {
                var values = Values(token);
                var bytes = new byte[8 * values.Length];
                Buffer.BlockCopy(values, 0, bytes, 0, bytes.Length);
                return Convert.ToBase64String(bytes);
            }
            var overseas = (State["continent"] as JObject)?["overseas"] as JObject;
            if (overseas != null)
            {
                var summary = new JObject { ["pool"] = Dense(overseas["pool"]), ["inbound"] = Dense(overseas["inbound"]) };
                if (end)
                {
                    summary["regions"] = Values(overseas["purse"]).Length;
                    foreach (var key in new[] { "wkRefill", "wkBought", "wkSent", "wkSold", "wkSpoil" })
                        summary[key] = Dense(overseas[key]);
                }
                result["overseas"] = summary;
            }
            else result["overseas"] = null;
            if (!end) return result;
            using var bytes = new MemoryStream();
            using var output = new BinaryWriter(bytes);
            foreach (var lot in Rows((State["trade"] as JObject)?["lots"]))
            {
                output.Write((int)lot["dst"]);
                output.Write((int)lot["good"]);
                output.Write((double)lot["qty"]);
            }
            result["lots"] = Encode(bytes);
            result["week"] = Week;
            result["nStates"] = State["dims"]["nStates"];
            result["nGoods"] = State["dims"]["nGoods"];
            foreach (var key in new[] { "inTransit", "shippedIn", "shippedOut" })
            {
                var column = State[key == "inTransit" ? "stocks" : "flows"][key];
                result[key] = Missing(column) ? null : new JObject { ["dense"] = Dense(column) };
            }
            return result;
        }
    }
}
