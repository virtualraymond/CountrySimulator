using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // One instance per loaded campaign. Sequence labels are assigned by the
    // host, but stage zero applies the snapshot in arrival order (core/tick.js).
    public sealed class CommandInbox
    {
        readonly SaveEnvelope save;
        readonly Dictionary<string, Action<JObject, JArray>> handlers = new Dictionary<string, Action<JObject, JArray>>();
        double next;

        public CommandInbox(SaveEnvelope save, GameTables tables)
        {
            this.save = save;
            next = NextSequence(save.Inbox);
            foreach (var kind in new[] { "choose_path", "progress_setup" })
                Register(kind, (cmd, reasons) => ProgressCommands.Apply(save, tables, cmd, reasons));
            foreach (var kind in new[] { "quarantine", "set_economic_system", "set_plan_order", "set_decree", "set_store_order", "set_output_mod" })
                Register(kind, (cmd, _) => StandingOrders.Apply(save, tables, cmd));
        }

        // worker/host.js only resumes safe integer labels. AI orders have none.
        public static double NextSequence(JArray inbox)
        {
            double value = 0;
            foreach (var item in inbox)
            {
                var seq = item["seq"];
                if (seq?.Type != JTokenType.Integer && seq?.Type != JTokenType.Float) continue;
                double n = (double)seq;
                if (n >= value && n <= 9007199254740991d && n == Math.Truncate(n)) value = n + 1;
            }
            return value;
        }

        public void Register(string kind, Action<JObject, JArray> handler) =>
            handlers.Add(kind, handler ?? throw new ArgumentNullException(nameof(handler)));

        public bool Handles(string kind) => kind != null && handlers.ContainsKey(kind);

        public static JObject Label(JObject command, double sequence, bool receipt)
        {
            if (!(sequence >= 0 && sequence <= 9007199254740991d && sequence == Math.Truncate(sequence)))
                throw new ArgumentOutOfRangeException(nameof(sequence));
            var cmd = (JObject)command.DeepClone();
            if (receipt)
            {
                if (cmd["args"] == null || cmd["args"].Type == JTokenType.Null) cmd["args"] = new JObject();
                cmd["args"]["receiptId"] = "desktop-" + ((long)sequence).ToString(System.Globalization.CultureInfo.InvariantCulture);
            }
            cmd["seq"] = (long)sequence;
            return cmd;
        }

        public void Enqueue(JObject command, bool receipt = false)
        {
            if (receipt && !Handles((string)command["kind"])) throw new ArgumentException("Invalid command");
            save.Inbox.Add(Label(command,next,receipt));
            next++;
        }

        // ctx.issue is also used by handlers during Drain. It never consumes a
        // player sequence number and explicitly supplied sources are retained.
        public void Issue(JObject command)
        {
            var cmd = (JObject)command.DeepClone();
            if (cmd["src"] == null || cmd["src"].Type == JTokenType.Null) cmd["src"] = "ai";
            save.Inbox.Add(cmd);
        }

        public void Drain(JArray reasons, JArray receipts = null)
        {
            var batch = new JToken[save.Inbox.Count];
            save.Inbox.CopyTo(batch, 0);
            save.Inbox.Clear();
            foreach (JObject cmd in batch) Dispatch(cmd, reasons, receipts);
        }

        // Card timers can use the same handler table without draining the inbox.
        public void Dispatch(JObject cmd, JArray reasons, JArray receipts = null)
        {
            string kind = cmd["kind"]?.Type == JTokenType.String ? (string)cmd["kind"] : null;
            var alerts = (JArray)save.State["alerts"];
            if (!Handles(kind))
            {
                var unknown = new JObject { ["week"] = save.State["week"], ["kind"] = "command-unknown" };
                if (cmd["kind"] != null) unknown["command"] = cmd["kind"];
                alerts.Add(unknown);
                return;
            }
            int first = alerts.Count;
            handlers[kind](cmd, reasons);
            if (receipts == null || (string)cmd["src"] == "ai" ||
                !(cmd["args"] is JObject args) || string.IsNullOrEmpty((string)args["receiptId"])) return;
            string code = null;
            for (int i = first; i < alerts.Count; i++)
                if ((string)alerts[i]["kind"] == "command-rejected") code = (string)alerts[i]["code"];
            receipts.Add(kind.Replace('_', ' ') + (string.IsNullOrEmpty(code) ? " accepted" : " declined · " + code.Replace('_', ' ')));
        }
    }
}
