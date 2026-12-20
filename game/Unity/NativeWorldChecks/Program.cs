using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

static void Check(bool pass, string message)
{
    if (!pass) throw new Exception(message);
}

var exact = new JObject { ["a"] = 1d, ["b"] = 2d };
var numbers = new JArray(1.1102230246251565e-16, 0d, 3);
NativeWorld.Put(exact, "a", Math.BitIncrement(1d));
NativeWorld.Put(exact, "c", 4d);
NativeWorld.Put(numbers, 0, 0d);
NativeWorld.Put(numbers, 1, -0d);
NativeWorld.Put(numbers, 2, Math.BitDecrement(3d));
Check((double)exact["a"] == Math.BitIncrement(1d) && (double)exact["c"] == 4d &&
    ((JProperty)exact.First).Name == "a", "Exact object update and order");
Check((double)numbers[0] == 0 && BitConverter.DoubleToInt64Bits((double)numbers[1]) == long.MinValue &&
    (double)numbers[2] == Math.BitDecrement(3d), "Exact array updates");

var save = new SaveEnvelope(@"{
  'format':'lon-save','saveVersion':1,'nation':'ONE','gameVersion':'test','tablesHash':null,
  'seed':'native','rng':{'seed':'native','streams':{}},'inbox':[{'kind':'first'}],
  'week':8,'state':{'week':8,'dayOfWeek':3,'institutionDays':3,
    'dims':{'nGoods':0,'nStates':0,'nNations':1}},
  'ids':{'goods':[],'states':[],'nations':['ONE']},'openingCount':1,'extension':42
}");
var sparse = new byte[4194305];
sparse[sparse.Length-1] = 246;
var columns = new (string name, Array values)[] {
    ("Int32Array", new[] { int.MinValue, int.MaxValue }),
    ("Uint32Array", new[] { uint.MaxValue }),
    ("Float32Array", new[] { -0f, float.NaN }),
    ("Float64Array", new[] { -0d, double.Epsilon }),
    ("Int16Array", new short[] { -1 }),
    ("Uint16Array", new ushort[] { 65535 }),
    ("Int8Array", new sbyte[] { -128 }),
    ("Uint8Array", sparse),
    ("Uint8ClampedArray", new byte[] { 255 })
};
foreach (var item in columns)
    save.State[item.name] = SaveArrays.Encode(item.name, item.values);
var data = new JObject();
var world = new NativeWorld(save, data);
var expected = save.Serialize();
Check(world.Capture().Serialize() == expected, "byte-for-byte envelope");
foreach (var item in columns)
    Check(world.Column(world.State[item.name]).GetType() == item.values.GetType(), item.name);
try
{
    world.Column<uint>(world.State["Int32Array"]);
    throw new Exception("accepted signedness mismatch");
}
catch (InvalidDataException) { }
var wages = new[] { 10.5 };
world.State["wages"] = world.AddColumn(wages);
world.State["alias"] = world.State["wages"];
world.State["second"] = world.AddColumn(wages);
world.Random["finance"].NextU32();
var fork = world.Fork();
Check(ReferenceEquals(data, fork.Data), "shared static data");
fork.Column<double>(fork.State["alias"])[0] += 2;
Check(fork.Column<double>(fork.State["wages"])[0] == 12.5 &&
    fork.Column<double>(fork.State["second"])[0] == 12.5 && wages[0] == 10.5, "alias isolation");
Check(world.Random["finance"].NextU32() == fork.Random["finance"].NextU32(), "stream continuation");
fork.Inbox.Add(new JObject { ["kind"] = "late" });
var checkpoint = fork.Capture();
var copy = new NativeWorld(new SaveEnvelope(checkpoint.Serialize()));
Check(copy.OpeningCount == 1 && copy.Inbox.Count == 2 && world.Inbox.Count == 1, "late order");
Check(copy.Column<double>(copy.State["wages"])[0] == 12.5, "column persistence");
fork.OpeningCount = null;
fork.State["week"] = 9;
fork.State["dayOfWeek"] = fork.State["institutionDays"] = 0;
fork.Inbox.Clear();
fork.Column<double>(fork.State["wages"])[0] = 0;
var next = new NativeWorld(new SaveEnvelope(fork.Capture().Serialize()));
Check(next.OpeningCount == null && (int)next.State["week"] == 9 && world.OpeningCount == 1, "week rollover");
var preserved = new NativeWorld(checkpoint);
Check(preserved.Column<double>(preserved.State["wages"])[0] == 12.5, "checkpoint isolation");
Console.WriteLine("Native world: 9 formats, aliases, isolated fork, streams, late orders and week rollover passed.");
