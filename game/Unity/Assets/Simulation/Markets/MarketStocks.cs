using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation.Markets
{
    // Per-table classifications shared by stocks and rationing.
    public sealed class MarketGoods
    {
        public readonly string[] Id;
        public readonly double[] SpoilRates;
        public readonly bool[] NeverStored, StapleOrFuel;

        public MarketGoods(GameTables tables)
        {
            var goods = tables["goods"];
            Id = new string[goods.Count];
            SpoilRates = new double[goods.Count];
            NeverStored = new bool[goods.Count];
            StapleOrFuel = new bool[goods.Count];
            for (int g = 0; g < goods.Count; g++)
            {
                JObject row = goods[g];
                Id[g] = (string)row["id"];
                string spoil = (string)row["spoil"];
                NeverStored[g] = spoil == "Never stored";
                StapleOrFuel[g] = !tables.Has("needs") && Id[g] == "grain";
                string kind = (string)row["kind"];
                if (!tables.Has("services") && (kind == "service" || kind == "freight")) continue;
                var rate = row["spoilWeek"];
                SpoilRates[g] = rate?.Type == JTokenType.Float || rate?.Type == JTokenType.Integer
                    ? Math.Min(1, Math.Max(0, (double)rate))
                    : spoil switch
                    {
                        "Slow" => .002, "Slow (0.4%/wk)" => .004, "Fast" => .03, "Never stored" => 1, _ => 0
                    };
            }
            foreach (var need in tables.Rows("needs"))
            {
                string id = (string)need["id"];
                if ((id != "staple_food" && id != "heat_and_light") || !(need["goods"] is JArray entries)) continue;
                foreach (var entry in entries)
                {
                    int g = goods.IndexOf((string)entry["good"] ?? "");
                    if (g >= 0) StapleOrFuel[g] = true;
                }
            }
        }
    }

    // Borrow the state's dense arrays and the production planner's building objects.
    public sealed class MarketStocks
    {
        readonly MarketGoods goods;
        readonly int width;
        public readonly double[] Qty, InQty, Store;

        public MarketStocks(MarketGoods goods, double[] qty, double[] inQty, double[] store)
        {
            this.goods = goods;
            width = goods.Id.Length;
            if (qty.Length != inQty.Length || qty.Length != store.Length || width == 0 || qty.Length % width != 0)
                throw new ArgumentException("Invalid stock grid");
            Qty = qty;
            InQty = inQty;
            Store = store;
        }

        int Cell(JObject b, int g) => (int)b["state"] * width + g;
        public double HeldOf(JObject b, int g) => NativeWorld.Shelf.Read(b["held"],goods.Id[g]) ?? 0;
        public double InOf(JObject b, int g) => NativeWorld.Shelf.Read(b["inStock"] as JObject,goods.Id[g]) ?? 0;

        public void AddHeld(JObject b, int g, double qty)
        {
            if (!(qty > 0)) return;
            NativeWorld.Shelf.Write(b["held"], goods.Id[g], HeldOf(b, g) + qty);
            Qty[Cell(b, g)] += qty;
        }

        public void TakeHeld(JObject b, int g, double qty)
        {
            if (!(qty > 0)) return;
            string id = goods.Id[g];
            double have = HeldOf(b, g), left = have - qty;
            if (left < -1e-9)
                throw new InvalidOperationException($"stocks: building {b["id"]} sells {qty} {id} but holds {have}");
            var held = (JObject)b["held"];
            NativeWorld.Shelf.Write(held,id,left,left<=1e-12);
            Qty[Cell(b, g)] -= qty;
        }

        public void AddIn(JObject b, int g, double qty)
        {
            if (!(qty > 0)) return;
            var input = b["inStock"] as JObject;
            if (input == null) b["inStock"] = input = new JObject();
            NativeWorld.Shelf.Write(input, goods.Id[g], InOf(b, g) + qty);
            InQty[Cell(b, g)] += qty;
        }

        public void TakeIn(JObject b, int g, double qty)
        {
            if (!(qty > 0)) return;
            string id = goods.Id[g];
            double have = InOf(b, g);
            if (qty > have + 1e-9 * Math.Max(1, qty))
                throw new InvalidOperationException($"stocks: building {b["id"]} takes {qty} {id} from an input stock of {have}");
            double take = Math.Min(qty, have), left = have - take;
            var input = (JObject)b["inStock"];
            NativeWorld.Shelf.Write(input,id,left,left<=1e-12);
            InQty[Cell(b, g)] -= left <= 1e-12 ? have : take;
        }

        public void AddStore(int state, int g, double qty)
        {
            if (!(qty > 0)) return;
            int i = state * width + g;
            Store[i] += qty;
            Qty[i] += qty;
        }

        public void TakeStore(int state, int g, double qty)
        {
            if (!(qty > 0)) return;
            int i = state * width + g;
            Store[i] -= qty;
            Qty[i] -= qty;
        }

        public void Spoil(IEnumerable<JToken> buildings, double[] used, double[] spoiled)
        {
            if (used.Length != Qty.Length || spoiled.Length != Qty.Length)
                throw new ArgumentException("Invalid flow grid");
            foreach (JObject b in buildings)
            {
                // Match JS accumulation order even when input and output stocks share a good.
                SpoilShelf(b, (JObject)b["held"], false);
                if (b["inStock"] is JObject input) SpoilShelf(b, input, true);
            }
            for (int i = 0; i < Store.Length; i++)
            {
                double rate = goods.SpoilRates[i % width];
                if (!(rate > 0) || !(Store[i] > 0)) continue;
                double loss = Store[i] * rate;
                TakeStore(i / width, i % width, loss);
                used[i] += loss;
                spoiled[i] += loss;
            }

            void SpoilShelf(JObject b, JObject shelf, bool input)
            {
                for (int g = 0; g < width; g++)
                {
                    double rate = goods.SpoilRates[g];
                    if (!(rate > 0)) continue;
                    double q = NativeWorld.Shelf.Read(shelf,goods.Id[g]) ?? 0;
                    if (!(q > 0)) continue;
                    double loss = q * rate;
                    if (input) TakeIn(b, g, loss); else TakeHeld(b, g, loss);
                    int i = Cell(b, g);
                    used[i] += loss;
                    spoiled[i] += loss;
                }
            }
        }
    }
}
