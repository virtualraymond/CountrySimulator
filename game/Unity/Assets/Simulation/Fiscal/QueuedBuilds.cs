using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class QueuedBuilds
    {
        static JObject Decision(string action) => new JObject { ["action"] = action };

        public static JObject Run(JObject packet)
        {
            // Ownership loss always drops an order. A private hold on an
            // owned state takes precedence over the technology and pause gates.
            if (!(bool)packet["owned"]) return Decision("drop");
            bool automatic = (bool)packet["automatic"], rail = (bool)packet["rail"];
            double room = (double?)packet["room"] ?? double.PositiveInfinity;
            if (!(bool)packet["share"] || (!automatic && !rail && room + 1e-9 < 1 &&
                (double)packet["privateLevels"] > 0)) return Decision("wait");
            if (!(bool)packet["open"]) return Decision("drop");
            if ((bool)packet["forced"] || (int)packet["pause"] == 1 ||
                ((bool)packet["autoPause"] && (double)packet["cash"] <= 0)) return Decision("wait");

            double size = (double)packet["size"];
            if (automatic && (bool)packet["recheck"])
            {
                // Request the current placement verdict only after all earlier
                // gates. Its candidate reader observes the live queue and sites.
                if (!(packet["checked"] is JObject check)) return Decision("check");
                if ((bool?)check["wait"] == true) return Decision("wait");
                if ((string)check["drop"] != null)
                    return new JObject { ["action"] = "drop", ["factor"] = check["drop"] };
                size = (double)check["size"];
            }
            if (!automatic && !rail)
            {
                double fit = Math.Floor(room + 1e-9);
                if (fit < 1) return new JObject { ["action"] = "drop", ["factor"] = "no_room" };
                if (fit < size) size = fit;
            }
            double total = rail ? size * (double)packet["legSize"] : size;
            if (!(total > 0)) return new JObject { ["action"] = "remove", ["size"] = size };

            // A project opens one site per whole level. Railway legs spread
            // the exact track length evenly across the rounded site count.
            int levels = Math.Max(1, (int)Math.Round(total, MidpointRounding.AwayFromZero));
            double each = rail ? total / levels : 1;
            var price = packet["price"];
            double cost = (double)price["crews"] * (double)price["point"];
            foreach (var material in price["materials"])
                cost += (double)material[0] * (double)material[1];
            cost = cost * 1.1 * each * (double)price["mult"];
            double sum = 0;
            for (int i = 0; i < levels; i++) sum += cost;
            return new JObject { ["action"] = "start", ["size"] = size, ["levels"] = levels,
                ["each"] = each, ["cost"] = cost, ["total"] = sum };
        }
    }
}
