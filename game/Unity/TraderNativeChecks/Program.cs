using System;
using System.IO;
using Ledger.Simulation;
using Ledger.Simulation.Markets;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var data = GameTables.ReadJson(File.ReadAllText(args[0]));
var text = File.ReadAllText(args[0]);
data.AddAnnotation(new GameTables(text, GameTables.HashText(text)));
var world = new NativeWorld(new SaveEnvelope(Console.ReadLine()), data);
var scratch = new JObject();
var reasons = new JArray();
var (spare, gap) = NativeTraders.InventoryValues(world);
var inventory = NativeTraders.Inventory(world, true);
foreach (var p in inventory.Properties())
    p.Value = SaveArrays.Encode((string)p.Value["$ta"], world.Column(p.Value));
var orders = new JArray();
var book = new OrderBook();
book.Reset(0, 0, false);
NativeTraders.PostSells(world, reasons, scratch, book);
foreach (var s in book.Sellers) orders.Add(new JArray(s.Id, s.Quantity, s.Tag, s.Sales, s.Anchor, s.Trend, s.Output));
NativeTraders.TakeHeld(world, 0, 0, 0, .23);
NativeTraders.NoteSold(world, 0, 0, 0, .23);
// One shipment stands for the load the merchant buys at its source.
var list = ShipmentList.Get(world);
list.Add(new Shipment { Src = 0, Dst = 1, Good = 0, Nation = 0, Guarantor = -1 });
NativeTraders.NoteBuy(world, reasons, scratch, 0, 0, 3, 2, 12, false, 0);
NativeTraders.Settle(world, reasons, scratch);
Console.WriteLine(new JObject { ["inventory"] = inventory, ["orders"] = orders,
    ["spare"] = JArray.FromObject(spare), ["gap"] = JArray.FromObject(gap), ["bought"] = list.Rows[0].Bought,
    ["spent"] = JArray.FromObject(world.Column(scratch["tradeSpent"])), ["state"] = world.Capture().State }.ToString(Formatting.None));
