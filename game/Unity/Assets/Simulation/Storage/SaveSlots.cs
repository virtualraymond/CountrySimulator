using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class SaveSlot
    {
        public string Slot { get; internal set; }
        public string Map { get; internal set; }
        public long SavedAt { get; internal set; }
        public long Bytes { get; internal set; }
        public string Nation { get; internal set; }
        public string Seed { get; internal set; }
        public string GameVersion { get; internal set; }
        public int SaveVersion { get; internal set; }
        public GameDate Date { get; internal set; }
        public int Week => Date.Week;
        public int DayOfWeek { get; internal set; }
        public bool Automatic => Slot.StartsWith("auto-", StringComparison.Ordinal);
    }

    // Manual slots and a shared rolling autosave ring, as in saves/storage.js.
    // Serialize selection and replacement even when successive saves overlap.
    public sealed class SaveSlots
    {
        public const int ManualCount = 20, AutoCount = 5, AutosaveWeeks = 13;
        static readonly object Gate = new object();
        // The ring is shared across sessions. A scheduled writer owns the slot
        // files until it finishes. Readers and other writers join it under Gate.
        // The worker itself must never acquire Gate.
        static Task pending = Task.CompletedTask;
        static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
        readonly string directory;
        readonly Func<long> now;

        public SaveSlots(string directory, Func<long> clock = null)
        {
            this.directory = Path.GetFullPath(directory);
            Directory.CreateDirectory(this.directory);
            now = clock ?? (() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        }

        static string Manual(int n)
        {
            if (n < 1 || n > ManualCount) throw new ArgumentOutOfRangeException(nameof(n));
            return $"manual-{n:00}";
        }

        string FileOf(string slot, string extension = ".lonsave")
        {
            if (!Regex.IsMatch(slot, @"\A(?:manual-(?:0[1-9]|1[0-9]|20)|auto-[1-5])\z"))
                throw new ArgumentException("Invalid save slot", nameof(slot));
            return Path.Combine(directory, slot + extension);
        }

        public static bool AutosaveDue(int completedWeek) => completedWeek > 0 && completedWeek % AutosaveWeeks == 0;

        // Only immutable values leave the published-world reader. A default
        // campaign cannot authorize a load.
        public readonly struct Campaign
        {
            public readonly bool CanLoad;
            readonly GameDate date;
            readonly string nation;

            public Campaign(JObject state, JArray inbox, string nation)
            {
                CanLoad = !IsSealed(state, inbox);
                date = DateOf(state);
                this.nation = nation;
            }

            public string ExportName => SaveSlots.ExportName(nation, date);
        }

        public static bool IsSealed(SaveEnvelope current) =>
            current != null && IsSealed(current.State, current.Inbox);

        static bool IsSealed(JObject state, JArray inbox)
        {
            if ((int?)state["setup"]?["difficulty"] == 3) return true;
            // The opening setup command waits in the inbox until the first settlement.
            return (int)state["week"] == 0 && inbox.OfType<JObject>().Any(cmd =>
                (string)cmd["kind"] == "progress_setup" &&
                ((string)cmd["args"]?["difficulty"] == "sealed" || (string)cmd["args"]?["difficulty"] == "3"));
        }

        static void CheckLoad(bool locked)
        {
            if (locked) throw new InvalidOperationException("Loading and importing are locked in a Sealed ledger game.");
        }

        static GameDate DateOf(JObject state) => new GameDate((int)state["week"], (int?)state["startYear"] ?? 1836);

        public static string ExportName(SaveEnvelope save) => ExportName(save.Nation, DateOf(save.State));

        static string ExportName(string nation, GameDate date)
        {
            return Regex.Replace($"ledger-{nation ?? "game"}-{date.Year}-w{date.WeekOfYear:00}", @"[^a-zA-Z0-9_.-]+", "_") + ".lonsave";
        }

        public static byte[] Pack(SaveEnvelope save)
        {
            using var buffer = new MemoryStream();
            using (var gzip = new GZipStream(buffer, CompressionLevel.Fastest, true))
            using (var writer = new StreamWriter(gzip, Utf8))
                save.WriteTo(writer);
            return buffer.ToArray();
        }

        static SaveEnvelope Unpack(byte[] bytes)
        {
            try
            {
                string json;
                if (bytes.Length >= 2 && bytes[0] == 0x1f && bytes[1] == 0x8b)
                {
                    using var gzip = new GZipStream(new MemoryStream(bytes), CompressionMode.Decompress);
                    using var reader = new StreamReader(gzip, Utf8, false);
                    json = reader.ReadToEnd();
                    // Some Mono streams silently return partial data on a short trailer.
                    int i = bytes.Length - 4;
                    if (i < 14 || (bytes[i] | bytes[i+1] << 8 | bytes[i+2] << 16 | bytes[i+3] << 24) != Utf8.GetByteCount(json))
                        throw new InvalidDataException("Incomplete compressed save");
                }
                else json = Utf8.GetString(bytes);
                var save = new SaveEnvelope(json.TrimStart('\uFEFF'));
                foreach (var root in new JContainer[] { save.State, save.Inbox })
                    foreach (var array in root.Descendants().OfType<JObject>().Where(o => o["$ta"] != null))
                        SaveArrays.Decode(array);
                return save;
            }
            catch (Exception e) when (e is JsonException || e is FormatException || e is ArgumentException ||
                                      e is OverflowException || e is InvalidCastException)
            {
                throw new InvalidDataException("Damaged save file", e);
            }
        }

        public SaveEnvelope Import(byte[] bytes, SaveEnvelope current) => Import(bytes, IsSealed(current));
        public SaveEnvelope Import(byte[] bytes, Campaign current) => Import(bytes, !current.CanLoad);

        SaveEnvelope Import(byte[] bytes, bool locked)
        {
            CheckLoad(locked);
            return Unpack(bytes);
        }

        public SaveEnvelope Load(string slot, SaveEnvelope current) => Load(slot, IsSealed(current));
        public SaveEnvelope Load(string slot, Campaign current) => Load(slot, !current.CanLoad);

        SaveEnvelope Load(string slot, bool locked)
        {
            CheckLoad(locked);
            lock (Gate)
            {
                pending.GetAwaiter().GetResult();
                return Unpack(File.ReadAllBytes(FileOf(slot)));
            }
        }

        public byte[] Export(string slot)
        {
            lock (Gate)
            {
                pending.GetAwaiter().GetResult();
                byte[] bytes = File.ReadAllBytes(FileOf(slot));
                var save = Unpack(bytes);
                return bytes[0] == 0x1f ? bytes : Pack(save);
            }
        }

        SaveSlot ReadMeta(string slot)
        {
            var file = new FileInfo(FileOf(slot));
            if (!file.Exists) return null;
            string path = FileOf(slot, ".meta.json");
            if (File.Exists(path))
            {
                try
                {
                    var m = JObject.Parse(File.ReadAllText(path));
                    int week = (int)m["week"];
                    if ((long)m["bytes"] == file.Length && (string)m["slot"] == slot)
                        return new SaveSlot
                        {
                            Slot = slot, Map = (string)m["map"], SavedAt = (long)m["savedAt"], Bytes = file.Length,
                            Nation = (string)m["nation"], Seed = (string)m["seed"], GameVersion = (string)m["gameVersion"],
                            DayOfWeek = (int?)m["date"]["dayOfWeek"] ?? 0,
                            SaveVersion = (int)m["saveVersion"], Date = new GameDate(week, (int)m["date"]["year"] - week / 52)
                        };
                }
                catch (Exception e) when (e is JsonException || e is ArgumentException || e is FormatException ||
                                          e is OverflowException || e is InvalidCastException || e is InvalidOperationException) { }
            }
            // The compressed payload is authoritative if a sidecar was lost.
            return Meta(slot, Unpack(File.ReadAllBytes(file.FullName)), null, file.Length,
                new DateTimeOffset(file.LastWriteTimeUtc).ToUnixTimeMilliseconds());
        }

        public IReadOnlyList<SaveSlot> List()
        {
            lock (Gate)
            {
                pending.GetAwaiter().GetResult();
                return Enumerable.Range(1, ManualCount).Select(Manual)
                    .Concat(Enumerable.Range(1, AutoCount).Select(i => $"auto-{i}"))
                    .Select(ReadMeta).Where(s => s != null).OrderByDescending(s => s.SavedAt).ToArray();
            }
        }

        static SaveSlot Meta(string slot, SaveEnvelope save, string map, long bytes, long stamp) =>
            new SaveSlot { Slot = slot, SavedAt = stamp, Bytes = bytes, Map = map, Nation = save.Nation,
                Seed = save.Random.Seed, Date = DateOf(save.State), GameVersion = save.GameVersion, SaveVersion = 1,
                DayOfWeek = (int?)save.State["dayOfWeek"] ?? 0 };

        static void Replace(string path, byte[] contents)
        {
            string temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                File.WriteAllBytes(temp, contents);
                if (File.Exists(path)) File.Replace(temp, path, null);
                else File.Move(temp, path);
            }
            finally { File.Delete(temp); }
        }

        SaveSlot Write(string slot, SaveEnvelope save, string map)
        {
            var bytes = Pack(save);
            var m = Meta(slot, save, map, bytes.Length, now());
            var d = m.Date;
            var date = JObject.FromObject(new { week = d.Week, year = d.Year, month = d.Month, weekOfYear = d.WeekOfYear,
                weekOfMonth = d.WeekOfMonth, monthEnd = d.MonthEnd });
            if (m.DayOfWeek > 0) date["dayOfWeek"] = m.DayOfWeek;
            var metadata = JsonConvert.SerializeObject(new {
                slot, map, savedAt = m.SavedAt, bytes = m.Bytes, seed = m.Seed, nation = m.Nation,
                saveVersion = m.SaveVersion, gameVersion = m.GameVersion, week = d.Week,
                date
            });
            string sidecar = FileOf(slot, ".meta.json");
            File.Delete(sidecar);
            Replace(FileOf(slot), bytes);
            Replace(sidecar, Utf8.GetBytes(metadata));
            return m;
        }

        public SaveSlot SaveManual(int number, SaveEnvelope save, string map)
        {
            lock (Gate)
            {
                pending.GetAwaiter().GetResult();
                return Write(Manual(number), save, map);
            }
        }

        public SaveSlot Autosave(SaveEnvelope save, string map)
        {
            lock (Gate)
            {
                pending.GetAwaiter().GetResult();
                return WriteAutosave(save,map);
            }
        }

        // Ownership of this detached snapshot passes to the worker. It never
        // reads a live campaign or reuses a caller's inbox or RNG.
        public Task<string> QueueAutosave(SaveEnvelope snapshot, string map)
        {
            lock (Gate)
            {
                pending.GetAwaiter().GetResult();
                string Store()
                {
                    try { WriteAutosave(snapshot,map); return null; }
                    catch (Exception error) { return "Autosave failed. " + error.Message; }
                }
                Task<string> write;
                try { write = Task.Run(Store); }
                catch (Exception e) when (e is TaskSchedulerException || e is NotSupportedException)
                {
                    // Only a scheduling failure is safe to retry. Never write
                    // a second slot after a partial filesystem failure.
                    return Task.FromResult(Store());
                }
                pending = write;
                return write;
            }
        }

        SaveSlot WriteAutosave(SaveEnvelope save, string map)
        {
            SaveSlot oldest = null;
            for (int n = 1; n <= AutoCount; n++)
            {
                string key = $"auto-{n}";
                var entry = ReadMeta(key);
                if (entry == null) return Write(key, save, map);
                if (oldest == null || entry.SavedAt < oldest.SavedAt) oldest = entry;
            }
            return Write(oldest.Slot, save, map);
        }

        public void Delete(string slot)
        {
            lock (Gate)
            {
                pending.GetAwaiter().GetResult();
                File.Delete(FileOf(slot));
                File.Delete(FileOf(slot, ".meta.json"));
            }
        }
    }
}
