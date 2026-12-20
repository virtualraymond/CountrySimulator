using System;
using System.IO;
using System.Linq;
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
if (!world.Column<double>(inventory["spare"]).SequenceEqual(spare) || !world.Column<double>(inventory["gap"]).SequenceEqual(gap))
    throw new Exception("Published inventory view differs from freight");
foreach (var p in inventory.Properties())
    p.Value = SaveArrays.Encode((string)p.Value["$ta"], world.Column(p.Value));
var orders = new JArray();
var book = new OrderBook();
book.Reset(0, 0, false);
NativeTraders.PostSells(world, reasons, scratch, book);
NativeTraders.PostBuys(world, reasons, scratch, book);
foreach (var s in book.Sellers) orders.Add(new JArray(s.Id, s.Quantity, s.Tag, s.Sales, s.Anchor, s.Trend, s.Output));
foreach (var b in book.Buyers) orders.Add(new JArray(b.Id, b.Quantity, b.Bid, b.Tag));
NativeTraders.TakeHeld(world, 0, 0, 0, .23);
NativeTraders.NoteSold(world, 0, 0, 0, .23);
NativeTraders.NoteBuy(world, reasons, scratch, 0, 0, 3, 2, 12, false, 0);
var freight=new NativeTraders.FreightOrders();
// Two consecutive route ranges must post into the same book in route
// order even when the second range finishes first. Reuse it for pooling.
freight.Reset(1,2,2);
freight.Add(1,1,64,1,1);
freight.Add(0,0,0,1,1);
world.State["trade"]["network"]=false;
book.Reset(0,0,true);
NativeTraders.PostFreightBuys(world,book,freight,new[]{1d},0);
if(book.BuyCount!=2 || book.Buyers[0].Tag!=0 || book.Buyers[1].Tag!=64 ||
    book.Buyers[0].Quantity!=4 || book.Buyers[1].Quantity!=2)
    throw new Exception("Freight range order or paid quantity");
world.State["trade"]["network"]=true;
freight.Reset(1,2);
freight.Add(0,0,0,1,1);
freight.Add(0,1,64,1,1);
scratch.AddAnnotation(freight);
book.Reset(0, 0, true);
NativeTraders.PostFreightBuys(world, reasons, scratch, book, 0, 0);
if (book.BuyCount != 1 || book.Buyers[0].Tag != -2 || book.Buyers[0].Quantity != 6)
    throw new Exception("Freight pooling");
NativeTraders.NoteBuy(world, reasons, scratch, 0, -2, 6, 3, 1, true, 0);
NativeTraders.Spoil(world, reasons, scratch);
NativeTraders.Settle(world, reasons, scratch);
Console.WriteLine(new JObject { ["inventory"] = inventory, ["orders"] = orders,
    ["spent"] = JArray.FromObject(world.Column(scratch["tradeSpent"])), ["state"] = world.Capture().State }.ToString(Formatting.None));
