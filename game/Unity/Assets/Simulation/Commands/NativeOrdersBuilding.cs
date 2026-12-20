using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeOrders
    {
        public static void Building(NativeWorld w, JObject cmd, JArray reasons, JObject scratch, GameTables tables)
        {
            var args = cmd["args"] as JObject ?? new JObject();
            var buildings = (JArray)w.State["buildings"];
            int n = cmd["nation"]?.Type == JTokenType.String ? tables["nations"].IndexOf(Scalar.Text(cmd["nation"])) : -1;
            int b = -1;
            if (n >= 0)
                for (int i = 0; i < buildings.Count; i++)
                    if (JToken.DeepEquals(buildings[i]["id"], args["building"])) { b = i; break; }
            string kind = Scalar.Text(cmd["kind"]);
            var packet = new JObject { ["kind"] = kind, ["nation"] = cmd["nation"], ["b"] = b };
            var bd = b >= 0 ? (JObject)buildings[b] : null;
            if (bd != null)
            {
                packet["host"] = w.Column<int>(w.State["states"]["nation"])[Scalar.Integer(bd["state"])];
                packet["econ"] = w.Column<sbyte>(w.State["nations"]["econ"])[n];
                foreach (string field in new[] { "plot", "bankHeld", "closed", "mothballed" })
                    packet[field] = Scalar.OptionalFlag(bd[field]) ?? false;
                foreach (string field in new[] { "type", "ownerType", "levels", "capacity", "moth" })
                    packet[field] = bd[field];
                packet["op"] = args["op"];
                if (kind == "set_method" && tables.Has("methods") &&
                    NativeMethodGates.Parts(tables, Scalar.Text(bd["method"])) is JObject current)
                {
                    packet["current"] = current;
                    packet["groups"] = new JArray(current.Properties().Skip(2).Select(p => p.Name));
                    packet["method"] = args["method"];
                    if (args["method"]?.Type == JTokenType.String)
                        packet["parts"] = NativeMethodGates.Parts(tables, Scalar.Text(args["method"]));
                }
            }
            var result = BuildingOrders.Run(packet, tables);
            if (result["check"] is JToken check)
            {
                string gate = NativeMethodGates.MixLock(w, tables, n, Scalar.Text(check), Scalar.Integer(bd["state"]));
                bool busy = gate == null && w.State["sites"] is JArray sites && sites.Any(s =>
                    s["retool"] is JObject job && Scalar.OptionalInteger(job["b"]) == b &&
                    Scalar.OptionalFlag(s["done"]) != true && Scalar.OptionalFlag(s["abandoned"]) != true);
                result = BuildingOrders.Run(new JObject {
                    ["kind"] = kind, ["target"] = check, ["lock"] = gate, ["busy"] = busy
                }, tables);
            }
            if (result["alert"] is JObject alert)
            {
                alert.AddFirst(new JProperty("week", w.State["week"]));
                ((JArray)w.State["alerts"]).Add(alert);
                return;
            }
            var why = new JArray(new JObject { ["factor"] = "player_order", ["value"] = 1 });
            switch (Scalar.Text(result["action"]))
            {
                case "switch":
                    bd["playerMethod"] = true;
                    NativeFirms.SwitchNow(w, reasons, scratch, b, Scalar.Text(result["method"]));
                    break;
                case "idle":
                    NativeFirms.MothballLevel(w, reasons, scratch, b, why);
                    bd["hold"] = true;
                    break;
                case "open":
                    NativeFirms.ReopenLevel(w, reasons, scratch, b, why);
                    if (!(Scalar.OptionalReal(bd["moth"]) > 0) && Scalar.OptionalFlag(bd["mothballed"]) != true) bd.Remove("hold");
                    break;
                case "downsize":
                    NativeFirms.DownsizeLevel(w, reasons, scratch, b);
                    break;
            }
        }
    }
}
