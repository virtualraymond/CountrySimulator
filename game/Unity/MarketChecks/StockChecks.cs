using System;
using System.Collections.Generic;
using System.Text.Json;
using Ledger.Simulation;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

static class StockChecks
{
    public static List<double?> Run(JsonElement row)
    {
        string source = row.GetProperty("tables").GetRawText();
        var goods = new MarketGoods(new GameTables(source, GameTables.HashText(source)));
        int width = goods.Id.Length, size = width * 2;
        var market = new MarketState(2, width);
        var stocks = new MarketStocks(goods, new double[size], new double[size], new double[size]);
        var used = new double[size];
        var spoiled = new double[size];
        Array.Fill(used, .33);
        Array.Fill(spoiled, .1);
        var buildings = new JObject[3];
        for (int i = 0; i < buildings.Length; i++)
            buildings[i] = new JObject { ["id"] = i, ["state"] = i % 2, ["held"] = new JObject() };
        var values = new List<double?> { PriceCurve.Ceiling };
        foreach (double rate in goods.SpoilRates) values.Add(rate);
        foreach (bool bit in goods.NeverStored) values.Add(bit ? 1 : 0);
        foreach (bool bit in goods.StapleOrFuel) values.Add(bit ? 1 : 0);
        for (int i = 0; i < size; i++)
        {
            market.Band[i] = (sbyte)(i % 4 - 1);
            values.Add(MarketState.IsShortage(market.Band[i]) ? 1 : 0);
            values.Add(market.GoodShortage(i / width, i % width) ? 1 : 0);
        }
        foreach (var operation in row.GetProperty("operations").EnumerateArray())
        {
            int index = operation[1].GetInt32(), g = operation[2].GetInt32();
            double qty = operation[3].GetDouble();
            try
            {
                switch (operation[0].GetString())
                {
                    case "addHeld": stocks.AddHeld(buildings[index], g, qty); break;
                    case "takeHeld": stocks.TakeHeld(buildings[index], g, qty); break;
                    case "addIn": stocks.AddIn(buildings[index], g, qty); break;
                    case "takeIn": stocks.TakeIn(buildings[index], g, qty); break;
                    case "addStore": stocks.AddStore(index, g, qty); break;
                    case "takeStore": stocks.TakeStore(index, g, qty); break;
                    case "spoil": stocks.Spoil(buildings, used, spoiled); break;
                    default: throw new Exception("Unknown operation");
                }
                values.Add(0);
            }
            catch (InvalidOperationException ex) when (ex.Message.StartsWith("stocks:"))
            {
                values.Add(1);
            }
            foreach (var grid in new[] { stocks.Qty, stocks.Store, stocks.InQty, used, spoiled })
                foreach (double cell in grid) values.Add(cell);
            foreach (var b in buildings)
            {
                values.Add(b["inStock"] != null ? 1 : 0);
                for (int k = 0; k < width; k++)
                {
                    values.Add(stocks.HeldOf(b, k));
                    values.Add(stocks.InOf(b, k));
                    values.Add(b["held"][goods.Id[k]] != null ? 1 : 0);
                    values.Add(b["inStock"]?[goods.Id[k]] != null ? 1 : 0);
                }
            }
        }
        return values;
    }
}
