using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Text;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

static void Check(bool result, string what)
{
    if (!result) throw new Exception(what);
}

static void Refuses<T>(Action action) where T : Exception
{
    try { action(); }
    catch (T) { return; }
    throw new Exception($"Expected {typeof(T).Name}");
}

var dir = Path.Combine(Path.GetTempPath(), Environment.GetEnvironmentVariable("CODEX_THREAD_ID") ?? "Ledger", "slots-" + Guid.NewGuid().ToString("N"));
long stamp = 1;
var slots = new SaveSlots(dir, () => stamp++);
try
{
    var files = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../../../data/tutorial"));
    Check(!slots.List().Any(), "Empty list");
    BackgroundChecks.Run(dir, files);
    Check(SaveSlots.AutosaveDue(13) && SaveSlots.AutosaveDue(52) && !SaveSlots.AutosaveDue(0) && !SaveSlots.AutosaveDue(14), "Cadence");
    for (int i = 1; i <= 9; i++)
    {
        var bytes = File.ReadAllBytes(Path.Combine(files, $"ch{i}.json"));
        var save = slots.Import(bytes, null);
        var meta = slots.Autosave(save, "aurelith");
        Check(meta.Slot == $"auto-{(i-1)%5+1}", "Rotation");
        Check(slots.List()[0].Slot == meta.Slot, "Most recent");
        var loaded = slots.Load(meta.Slot, null);
        Check(loaded.Serialize() == save.Serialize(), $"Chapter {i} round trip");
    }
    Check(slots.List().Count == 5, "Ring size");
    var active = slots.Load("auto-1", null);
    var manual = slots.SaveManual(20, active, "aurelith");
    Check(manual.Slot == "manual-20" && slots.List()[0].Map == "aurelith", "Slot metadata");
    var packed = slots.Export(manual.Slot);
    Check(packed.Length == manual.Bytes && packed[0] == 31 && packed[1] == 139, "Gzip");
    Check(slots.Import(packed, active).Serialize() == active.Serialize(), "Import");
    Refuses<InvalidDataException>(() => slots.Import(packed.Take(packed.Length - 5).ToArray(), null));
    Refuses<InvalidDataException>(() => slots.Import(Encoding.UTF8.GetBytes("{}"), null));
    Refuses<ArgumentException>(() => slots.Delete("../manual-01"));
    Refuses<ArgumentOutOfRangeException>(() => slots.SaveManual(21, active, "aurelith"));
    slots.Delete("auto-2");
    Check(slots.Autosave(active, "aurelith").Slot == "auto-2", "Fill empty before overwrite");
    active.State["setup"]["difficulty"] = 3;
    Refuses<InvalidOperationException>(() => slots.Load(manual.Slot, active));
    Refuses<InvalidOperationException>(() => slots.Import(packed, active));
    slots.SaveManual(1, active, "aurelith");
    Check(slots.Export("manual-01").Length > 0, "Sealed export");
    slots.Delete("manual-01");
    active.State["setup"]["difficulty"] = 1;
    active.State["week"] = 0;
    active.Inbox.Add(JObject.Parse("{\"kind\":\"progress_setup\",\"args\":{\"difficulty\":\"sealed\"}}"));
    Check(SaveSlots.IsSealed(active), "Pending setup");
    active.Inbox.Clear();
    active.State["bad"] = JObject.Parse("{\"$ta\":\"Int32Array\",\"b64\":\"AA==\"}");
    Refuses<InvalidDataException>(() => slots.Import(SaveSlots.Pack(active), null));
    active.State.Remove("bad");
    foreach (var entry in slots.List().Where(m => m.Automatic)) slots.Delete(entry.Slot);
    var saved = new string[5];
    Parallel.For(0, 5, i => saved[i] = slots.Autosave(active, "aurelith").Slot);
    Check(saved.Distinct().Count() == 5, "Concurrent rotation");
    Console.WriteLine("9 tutorials, metadata, import/export, sealed ledger, rotation and concurrent saves passed.");
}
finally
{
    foreach (var file in Directory.EnumerateFiles(dir)) File.Delete(file);
    Directory.Delete(dir);
}
