using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

var data = NativeData.Load(args[0], args[1]);
using var file = File.OpenRead(Path.Combine(args[0], args[1]+".opening.gz"));
using var reader = new StreamReader(new GZipStream(file, CompressionMode.Decompress));
var w = new NativeWorld(new SaveEnvelope(reader.ReadToEnd()), data);
NativePaths paths = null;
int count = 0, sea = 0, unreachable = 0, longer = 0;
string line;
while ((line = Console.ReadLine()) != null)
{
    if (line == "start" || line == "stress")
    {
        if (line == "stress")
        {
            void Fill(string name, int step)
            {
                if (w.State["legs"]?[name] is JObject marker)
                {
                    var a = w.Column<byte>(marker);
                    for (int i = 0; i < a.Length; i++) a[i] = (byte)(i % step == 0 ? 1 : 0);
                }
            }
            Fill("portFull", 3);
            Fill("closed", 7);
            Fill("canal", 5);
            Fill("passBuilt", 1);
            var par = w.Column<double>(w.State["nations"]["par"]);
            for (int i = 0; i < par.Length; i++) par[i] = .41 + i / 29.0;
            var prices = w.Column<double>(w.State["services"]["price"]);
            for (int i = 0; i < prices.Length; i++) prices[i] = .37 + i % 67 / 11.0;
        }
        paths = new NativePaths(w, NativeRoutes.Book(w));
        continue;
    }
    var x = GameTables.ReadJson(line);
    int g = (int)x["g"], a = (int)x["a"], b = (int)x["b"];
    double cost = paths.Cost(g,a,b), floor = paths.Floor(g,a,b);
    var path = paths.Path(g,a,b);
    double Expected(string key) => (double?)x[key] ?? double.PositiveInfinity;
    if (Expected("cost") != cost || Expected("floor") != floor)
        throw new Exception($"Cost {cost:R} floor {floor:R} at {line}");
    if (x["p"] is JObject p)
    {
        if (path == null || !path.Legs.SequenceEqual(p["legs"].Values<int>()) ||
            !path.Modes.SequenceEqual(p["modes"].Values<int>()) || !path.Dir.SequenceEqual(p["dir"].Values<int>()))
            throw new Exception("Wrong route at " + line);
        if (path.Modes.Contains(RouteUnits.Sea)) sea++;
    }
    else if (path != null) throw new Exception("Unexpected route at " + line);
    else unreachable++;
    if (floor < cost) longer++;
    count++;
}
Console.WriteLine($"{args[1]} {count} costs and paths, {sea} sea, {unreachable} unreachable, {longer} lower floors.");
