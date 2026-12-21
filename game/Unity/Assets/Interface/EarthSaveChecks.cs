using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Threading.Tasks;
using Ledger.Simulation;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        // Only the Earth layout runner may supply an isolated, empty slot store.
        async Task CheckEarthSaveButtons()
        {
            void Require(bool ok, string reason)
            {
                if (!ok) throw new InvalidDataException("Earth save buttons: " + reason);
            }

            var args = Environment.GetCommandLineArgs();
            Require(isolatedEarthSlots && args.Contains("-ledgerLayoutCheck") &&
                (args.Contains("-ledgerEarthCheck") || args.Contains("-ledgerEarth")) &&
                Environment.GetEnvironmentVariable("LEDGER_EARTH_BUTTONS") == "1" &&
                setup.Map == "earth1836" && nation == "usa", "requires an isolated USA Earth check");
            Require(!busy && speed == 0 && openPanel == "desk", "expected the paused desk");
            var storage = slots;
            var active = session;
            var cursor = active.Clock.Next;
            var backdrop = page.Q("earth-surface");
            var camera = atlasCamera;
            Require(backdrop != null && camera != null, "missing map");
            Require(storage.List().Count == 0, "test slots must be empty");

            Button Find(string text) => page.Query<Button>().ToList().FirstOrDefault(b => b.text == text);
            async Task WaitFor(Func<bool> ready, string stage)
            {
                double deadline = Time.realtimeSinceStartupAsDouble + 240;
                while (!ready())
                {
                    Require(Time.realtimeSinceStartupAsDouble < deadline, "timed out waiting for " + stage);
                    await Task.Yield();
                }
            }
            async Task Submit(Button target, string name)
            {
                Require(target != null, "missing " + name);
                await Task.Yield();
                for (var parent = target.parent; parent != null; parent = parent.parent)
                    if (parent is ScrollView scroll && scroll.contentContainer.Contains(target))
                        scroll.ScrollTo(target);
                for (int frame = 0; frame < 4; frame++) await Task.Yield();
                Require(target.panel != null && target.enabledInHierarchy && target.visible &&
                    target.worldBound.width > 0 && target.worldBound.height > 0, "unavailable " + name);
                var hit = target.panel.Pick(target.worldBound.center);
                Require(hit == target || (hit != null && target.Contains(hit)), "blocked " + name);
                Require(isolatedEarthSlots && storage == slots && session == active, "campaign or storage changed");
                using var submit = NavigationSubmitEvent.GetPooled();
                submit.target = target;
                target.SendEvent(submit);
            }

            await Submit(page.Query<Button>().ToList().FirstOrDefault(b => b.tooltip == "Saves"), "Saves");
            await WaitFor(() => page.Q("save-list-ready") != null && Find("Save here")?.enabledInHierarchy == true, "save list");
            Require(Find("Load") == null && storage.List().Count == 0, "refusing to replace a save");
            var destinations = page.Query<Button>().ToList().Where(b => b.text == "Save here")
                .Select(b => b.tooltip).ToArray();
            Require(destinations.SequenceEqual(Enumerable.Range(1, 20).Select(i => "Save in Slot " + i)),
                "expected exactly 20 manual save destinations in slot order");
            Require(!active.AutosaveEnabled,"autosave enabled at campaign start");
            await Submit(Find("Autosave off (this session)"),"enable autosave");
            Require(active.AutosaveEnabled,"autosave did not opt in");
            await Submit(Find("Save here"), "Save here");
            // The ready marker survives redraws. Wait for the newly populated row and success text.
            await WaitFor(() => Find("Load")?.enabledInHierarchy == true &&
                page.Query<Label>().ToList().Any(x => x.text == "Saved in Slot 1."), "manual save");
            long originalStamp = storage.List().Single().SavedAt;
            await Submit(Find("Replace save"), "Replace slot 1");
            await WaitFor(() => Find("Load")?.enabledInHierarchy == true &&
                page.Query<Label>().ToList().Any(x => x.text == "Saved in Slot 1, replacing the earlier save."),
                "manual replacement");
            Require(storage.List().Single().SavedAt != originalStamp, "replacement did not rewrite the slot");
            await Submit(Find("Back"), "Back");
            await Task.Yield();
            await WaitFor(() => page.Q("earth-surface") == backdrop && openPanel == "desk", "map return");
            Require(camera == atlasCamera && camera.GetComponent<Camera>().isActiveAndEnabled &&
                session == active && speed == 0 && active.Clock.Next.Index == cursor.Index, "map or clock changed");

            await Task.Run(() =>
            {
                var entry = storage.List().Single();
                Require(entry.Slot == "manual-01" && entry.Map == "earth1836" && entry.Nation == "usa" &&
                    entry.Week == cursor.Week && entry.DayOfWeek == cursor.DayOfWeek, "incorrect slot metadata");
                // Exercise transfer failures without opening a system picker or touching player files.
                var snapshot = active.Snapshot();
                bool rejected = false;
                try
                {
                    storage.Import(new byte[] { (byte)'{' }, snapshot);
                }
                catch (InvalidDataException) { rejected = true; }
                Require(rejected, "accepted incomplete JSON");
                try
                {
                    storage.Export("manual-20");
                    Require(false, "exported an empty slot");
                }
                catch (FileNotFoundException) { }
                Require(storage.List().Single().SavedAt == entry.SavedAt, "failed transfer changed the slot");
                // Import validates a campaign without saving it. Reuse that one decoded
                // campaign for every manual write, just as Save here does after import.
                var exported = storage.Export(entry.Slot);
                var imported = storage.Import(exported, snapshot);
                try
                {
                    for (int i = 2; i <= 20; i++)
                        storage.SaveManual(i, imported, entry.Map);
                    var full = storage.List().ToDictionary(s => s.Slot);
                    Require(full.Count == 20 && Enumerable.Range(1, 20).All(i =>
                        full.TryGetValue($"manual-{i:00}", out var item) && item.Nation == entry.Nation &&
                        item.Map == entry.Map && item.Week == entry.Week), "incomplete imported slot list");
                    try
                    {
                        storage.SaveManual(21, imported, entry.Map);
                        Require(false, "accepted a twenty-first manual slot");
                    }
                    catch (ArgumentOutOfRangeException) { }
                    var replaced = storage.SaveManual(20, imported, entry.Map);
                    var after = storage.List();
                    Require(replaced.Slot == "manual-20" && replaced.SavedAt != full[replaced.Slot].SavedAt &&
                        after.Count == 20 && after.All(s => s.SavedAt ==
                            (s.Slot == replaced.Slot ? replaced : full[s.Slot]).SavedAt),
                        "full-list replacement changed the wrong slot");
                }
                finally
                {
                    for (int i = 2; i <= 20; i++)
                        storage.Delete($"manual-{i:00}");
                }
                Require(storage.List().Single().Slot == entry.Slot, "isolated slot cleanup failed");
                // Export verifies the file through the native reader. Compare the entire
                // decompressed payload without keeping two full Earth JSON strings alive.
                using var actual = new GZipStream(new MemoryStream(storage.Export(entry.Slot)), CompressionMode.Decompress);
                using var expected = new GZipStream(new MemoryStream(SaveSlots.Pack(snapshot)), CompressionMode.Decompress);
                var a = new byte[65536];
                var b = new byte[a.Length];
                int count;
                while ((count = expected.Read(a, 0, a.Length)) > 0)
                {
                    for (int offset = 0; offset < count;)
                    {
                        int read = actual.Read(b, offset, count - offset);
                        Require(read > 0, "short save");
                        offset += read;
                    }
                    Require(a.AsSpan(0, count).SequenceEqual(b.AsSpan(0, count)), "saved campaign differs from desk");
                }
                Require(actual.ReadByte() == -1, "unexpected trailing data");
            });
            Debug.Log("Earth save buttons checked: isolated manual-01, full campaign and map return");
            await Submit(page.Query<Button>().ToList().FirstOrDefault(b=>b.tooltip=="Saves"),"reopen Saves");
            await WaitFor(()=>page.Q("save-list-ready")!=null && Find("Load")?.enabledInHierarchy==true,"saved campaign");
            Require(active.AutosaveEnabled,"autosave preference lost within session");
            var treasury=(double)active.View["treasury"];
            await Submit(Find("Load"),"restore saved campaign");
            await WaitFor(()=>session!=active && openPanel=="desk" && page.Q("earth-surface")!=null,"restored map");
            Require(setup.Map=="earth1836" && nation=="usa" && session.Clock.Next.Index==cursor.Index &&
                speed==0 && !session.AutosaveEnabled && (double)session.View["treasury"]==treasury &&
                storage.List().Single().Slot=="manual-01","restored campaign or autosave state differs");
            Debug.Log("Earth manual save restored to the paused USA map with matching date, treasury and autosave off");
        }
    }
}
