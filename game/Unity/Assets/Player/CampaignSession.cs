using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Ledger.Player
{
    // The player owns the clock, seeded opening and save format. The worker
    // still holds live state and supplies the remaining settlement callbacks.
    public sealed class CampaignSession : IDailySystems, IDailyWork, IDisposable
    {
        readonly Process worker;
        readonly string scratch;
        readonly SaveSlots slots;
        readonly string map, gameVersion;
        readonly GameTables tables;
        readonly JObject cursor;
        InstitutionGrowth growth;
        System.Collections.Generic.IEnumerator<JObject> work;
        bool finishing;
        public string LastStage { get; private set; }
        double nextSequence;
        readonly System.Collections.Generic.HashSet<string> commands;
        readonly JArray pending = new JArray();
        string Sizes() => growth.AdvanceTo(Clock.Next.DayOfWeek);
        public readonly DailyClock Clock;
        public JObject View { get; private set; }
        public bool Ended => View["ended"]?.Type == JTokenType.String;
        public string Warning { get; private set; }
        bool disposed;

        public CampaignSession(string content, string temporary, SaveSlots storage, CampaignSetup setup, SaveEnvelope save, bool fresh, bool measure = false)
        {
            slots = storage;
            map = setup.Map;
            gameVersion = save.GameVersion;
            tables = setup.Tables;
            scratch = Path.Combine(temporary, Guid.NewGuid().ToString("N") + ".json");
            var runtime = Path.Combine(content, "Runtime");
            var exe = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe");
            if (!File.Exists(exe)) throw new FileNotFoundException("This preview needs Node.js in Program Files.", exe);
            var start = new ProcessStartInfo(exe, "settlement.mjs \"" + scratch + "\"")
            {
                WorkingDirectory = runtime, CreateNoWindow = true, UseShellExecute = false,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
                StandardOutputEncoding = new UTF8Encoding(false), StandardErrorEncoding = new UTF8Encoding(false)
            };
            timing = measure;
            if (timing) start.EnvironmentVariables["LEDGER_EXCHANGE_TIMING"] = "1";
            worker = new Process { StartInfo = start };
            string error = "";
            worker.ErrorDataReceived += (_, line) => { if (line.Data != null && error.Length < 1500) error += line.Data + "\n"; };
            try
            {
                File.WriteAllText(scratch, save.Serialize(), new UTF8Encoding(false));
                worker.Start();
                worker.BeginErrorReadLine();
                View = Send(new { action = "start", map, fresh, nation = save.Nation });
                File.Delete(scratch);
                if (!fresh)
                {
                    while (View["migration"]?.Type == JTokenType.String)
                    {
                        string reply = SaveMigration.Answer((string)View["migration"]);
                        View = Send(new { action = "migration", reply });
                    }
                    SaveMigration.Validate(setup.SaveShape,View["shape"] as JObject);
                    View = Send(new { action = "migration" });
                }
                commands = new System.Collections.Generic.HashSet<string>(View["commands"].Values<string>(),StringComparer.Ordinal);
                View.Remove("commands");
                growth = new InstitutionGrowth((JObject)View["institutions"]);
                nextSequence = CommandInbox.NextSequence(save.Inbox);
                cursor = new JObject { ["week"] = View["week"], ["dims"] = save.State["dims"] };
                if (save.State["dayOfWeek"] != null) cursor["dayOfWeek"] = save.State["dayOfWeek"];
                Clock = new DailyClock(cursor, this, week => new GameDate(week).MonthEnd);
            }
            catch (Exception e)
            {
                Dispose();
                throw new InvalidOperationException(e.Message + " " + error, e);
            }
        }

        // Benchmark only. Request time includes waiting for the worker.
        // Worker time excludes JSON encoding and pipe transfers on both sides.
        public long ExchangeTicks { get; private set; }
        public double WorkerMs { get; private set; }
        public long ExchangeBytes { get; private set; }
        readonly bool timing;

        JObject Send(object request)
        {
            if (disposed) throw new ObjectDisposedException(nameof(CampaignSession));
            long stamp = timing ? Stopwatch.GetTimestamp() : 0;
            // Flush player orders on the next read or weekly opening, preserving
            // arrival order without a synchronous process round trip per click.
            if (pending.Count > 0)
            {
                var batch = JObject.FromObject(request);
                batch["orders"] = pending;
                request = batch;
            }
            string msg = JsonConvert.SerializeObject(request, new JsonSerializerSettings { StringEscapeHandling = StringEscapeHandling.EscapeNonAscii });
            worker.StandardInput.WriteLine(msg);
            worker.StandardInput.Flush();
            string line = worker.StandardOutput.ReadLine();
            if (line == null) throw new IOException("The simulation process exited.");
            var response = JObject.Parse(line);
            pending.Clear();
            if (response["error"] != null) throw new InvalidDataException((string)response["error"]);
            if (timing)
            {
                ExchangeTicks += Stopwatch.GetTimestamp() - stamp;
                WorkerMs += (double?)response["_workerMs"] ?? 0;
                response.Remove("_workerMs");
                ExchangeBytes += Encoding.UTF8.GetByteCount(msg) + Encoding.UTF8.GetByteCount(line);
            }
            return response;
        }

        public JObject Inspect(string panel) => Send(new { action = "inspect", day = Clock.Next.DayOfWeek, sizes = Sizes(), panel });
        public void Issue(JObject command)
        {
            if (disposed) throw new ObjectDisposedException(nameof(CampaignSession));
            if (command?["kind"]?.Type != JTokenType.String || !commands.Contains((string)command["kind"]))
                throw new InvalidDataException("Invalid command");
            pending.Add(CommandInbox.Label(command,nextSequence,true));
            nextSequence++;
        }
        public SaveEnvelope Snapshot()
        {
            try
            {
                var reply = Send(new { action = "save", day = Clock.Next.DayOfWeek, sizes = Sizes() });
                if ((bool?)reply["saved"] != true) throw new InvalidDataException("Missing campaign checkpoint");
                using var file = File.OpenRead(scratch);
                var save = SaveEnvelope.Capture(file,tables,gameVersion);
                if ((int)save.State["week"] != Clock.Next.Week || ((int?)save.State["dayOfWeek"] ?? 0) != Clock.Next.DayOfWeek)
                    throw new InvalidDataException("Campaign checkpoint clock mismatch");
                return save;
            }
            finally { File.Delete(scratch); }
        }

        public void Advance(bool week)
        {
            int before = Clock.Next.Week;
            finishing = week;
            try
            {
                if (week) Clock.FinishCurrentWeek();
                else Clock.StepDay();
            }
            finally { finishing = false; }
            if (before != Clock.Next.Week && SaveSlots.AutosaveDue(Clock.Next.Week))
            {
                try { slots.Autosave(Snapshot(), map); Warning = null; }
                catch (Exception error) { Warning = "Autosave failed. " + error.Message; }
            }
        }

        public void PrepareStates(SimulationDay day, int first, int end) { }

        public void WorkDay(SimulationDay day)
        {
            if (work == null)
            {
                var finalSizes = new InstitutionGrowth((JObject)View["institutions"]).AdvanceTo(6);
                work = WeeklySettlement.Days(day.Week,finalSizes,tables,Send,!finishing).GetEnumerator();
                // Saves store the opening and cursor. Rebuild the private
                // ledgers before resuming a partially completed week.
                for (int i = 0; i < day.DayOfWeek; i++)
                    if (!work.MoveNext() || (string)work.Current["phase"] != "day")
                        throw new InvalidDataException("Unable to replay the saved workday");
            }
            if (!work.MoveNext()) throw new InvalidDataException("Missing workday");
            LastStage = (string)work.Current["label"];
            if (day.WeekEnd) return;
            if ((string)work.Current["phase"] != "day") throw new InvalidDataException("Unexpected week boundary");
            growth.UpdateDay(day.DayOfWeek+1);
        }
        public void Apply(SimulationDay day, DailyAction kind, JObject data) =>
            throw new InvalidOperationException("Unsupported scheduled action " + kind);
        public void SettleWeek(int week)
        {
            View = work.Current;
            work.Dispose();
            work = null;
            if ((int)View["week"] != week+1) throw new InvalidDataException("Missing final settlement");
            growth = new InstitutionGrowth((JObject)View["institutions"]);
        }
        public void DecideMonth(int week) { }
        public void FinishWeek(int week) { }

        public void Dispose()
        {
            if (disposed) return;
            disposed = true;
            work?.Dispose();
            try
            {
                if (!worker.HasExited)
                {
                    worker.StandardInput.Close();
                    if (!worker.WaitForExit(1000)) worker.Kill();
                }
            }
            catch (InvalidOperationException) { }
            finally
            {
                worker.Dispose();
                if (File.Exists(scratch)) File.Delete(scratch);
            }
        }
    }
}
