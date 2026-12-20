using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // One instance per settlement iterator. A replayed opening takes fresh
    // snapshots after its commands have run and the flow counters are reset.
    public sealed class WeeklyLedger
    {
        readonly GoodsLedger goods = new GoodsLedger();
        readonly ShipmentLedger shipments = new ShipmentLedger();
        readonly MoneyLedger money = new MoneyLedger();
        readonly GameTables tables;
        readonly int week;
        bool closed;

        public WeeklyLedger(JToken opening, GameTables tables, int week)
        {
            this.tables = tables;
            this.week = week;
            if ((int)opening["week"] != week) throw new InvalidDataException("Wrong ledger opening week");
            goods.Begin(opening["goods"],tables);
            money.Begin(opening["money"],tables);
            shipments.Begin(opening["shipments"],tables);
        }

        public JArray End(JToken closing)
        {
            if (closed || (int)closing["week"] != week) throw new InvalidDataException("Wrong ledger close");
            closed = true;
            var stock = goods.End(closing["goods"],tables);
            var cash = money.End(closing["money"],tables);
            var transit = shipments.End(closing["shipments"],tables);
            // The pre-banking rules check gold before ownership, then national
            // cash after shipments. Keep the browser's first failure and count.
            var errors = new JArray();
            foreach (var item in stock) if ((string)item["check"] != "stock-owners") errors.Add(item);
            foreach (var item in cash) if ((string)item["check"] == "money-gold") errors.Add(item);
            foreach (var item in stock) if ((string)item["check"] == "stock-owners") errors.Add(item);
            foreach (var item in transit) errors.Add(item);
            foreach (var item in cash) if ((string)item["check"] != "money-gold") errors.Add(item);
            return errors;
        }

        // Nonfinite diagnostics cannot pass through the save writer as numbers.
        // Keep their exact display values without relaxing the save format.
        public JArray Report(JToken closing)
        {
            var errors = End(closing);
            foreach (var error in errors)
            {
                Describe(error,"expected");
                Describe(error,"actual");
            }
            return errors;
        }

        static void Describe(JToken error, string key)
        {
            if (error[key]?.Type != JTokenType.Float) return;
            double value = (double)error[key];
            if (double.IsNaN(value)) error[key] = "NaN";
            else if (double.IsInfinity(value)) error[key] = value < 0 ? "-Infinity" : "Infinity";
        }
    }
}
