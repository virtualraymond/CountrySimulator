using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        // A separate overlay launch starts here instead of creating a new campaign.
        // Connect mounts the real restored desk and skips the normal capture sequence.
        async Task CheckEarthReplay()
        {
            void Require(bool ok, string why)
            {
                if (!ok) throw new InvalidDataException("Earth day-six replay: " + why);
            }

            var flags = Environment.GetCommandLineArgs();
            Require(flags.Contains("-ledgerLayoutCheck") && flags.Contains("-ledgerEarthCheck") &&
                Environment.GetEnvironmentVariable("LEDGER_EARTH_RESUME") == "1" && isolatedEarthSlots,
                "requires an isolated Earth layout launch");
            Require(session == null && setup.Map == "earth1836" && slots.List().Count == 0,
                "expected a fresh process with empty test storage");
            string output = Environment.GetEnvironmentVariable("LEDGER_SAVE_CAPTURE");
            Require(!string.IsNullOrWhiteSpace(output), "missing capture directory");

            var restored = await Task.Run(() =>
                slots.Import(File.ReadAllBytes(Path.Combine(output, "LedgerDaily.json")), null));
            Require(restored.Nation == "usa" && restored.TablesHash == setup.Tables.Hash,
                "expected the installed USA Earth campaign");
            Require((int?)restored.State["week"] == 0 && (int?)restored.State["dayOfWeek"] == 6 &&
                (int?)restored.State["institutionDays"] == 6 && (int?)restored.Inbox.Root["openingCount"] > 0,
                "invalid partial week or missing opening commands");
            await Connect(restored, setup, false);
            restored = null;

            var active = session;
            var camera = atlasCamera;
            var surface = page.Q("earth-surface");
            async Task VerifyDesk(int week, int day)
            {
                for (int i = 0; i < 4; i++) await Task.Yield();
                Require(active != null && session == active && !busy && speed == 0 &&
                    active.Clock.Next.Week == week && active.Clock.Next.DayOfWeek == day &&
                    (int?)active.View["week"] == week && active.Warning == null, "wrong campaign clock");
                Require(openPanel == "desk" && actions.parent == page && barDay.panel != null &&
                    barDay.text == $"Wk {week+1} · Day {day+1}/7" && barRun.text == "(Paused)",
                    "restored calendar did not update");
                Require(camera != null && atlasCamera == camera && camera.GetComponent<Camera>().isActiveAndEnabled &&
                    terrain != null && surface != null && page.Q("earth-surface") == surface &&
                    page.panel.Pick(surface.worldBound.center) == surface && page.Q<Button>("world-map") != null &&
                    activitySource == active && publishedView == active.View, "map or campaign activity lost");
            }

            await VerifyDesk(0, 6);
            Debug.Log("Earth USA day-six save restored on the live campaign map");
            var step = actions.Query<VisualElement>().ToList()
                .FirstOrDefault(e => e.tooltip == "Advance one day. Shift-click to finish the week.");
            Require(step != null && step.visible && step.enabledInHierarchy &&
                step.worldBound.width > 0 && step.worldBound.height > 0, "missing day button");
            var hit = page.panel.Pick(step.worldBound.center);
            Require(hit != null && (hit == step || step.Contains(hit)), "blocked day button");
            using (var click = ClickEvent.GetPooled(new Event {
                type = EventType.MouseUp, button = 0, clickCount = 1, mousePosition = step.worldBound.center
            }))
            {
                click.target = hit;
                hit.SendEvent(click);
            }
            double deadline = Time.realtimeSinceStartupAsDouble + 600;
            while (busy)
            {
                Require(Time.realtimeSinceStartupAsDouble < deadline, "settlement timed out");
                await Task.Yield();
            }
            await VerifyDesk(1, 0);
            await Task.Run(() =>
            {
                var settled = active.Snapshot();
                Require((int?)settled.State["week"] == 1 && settled.State["dayOfWeek"] == null &&
                    settled.State["institutionDays"] == null && settled.Inbox.Root["openingCount"] == null,
                    "incomplete settlement");
                File.WriteAllText(Path.Combine(output, "LedgerResumed.json"), settled.Serialize());
            });
            Debug.Log("Earth USA day-six replay settled via day button with live map, wrote LedgerResumed.json");
        }
    }
}
