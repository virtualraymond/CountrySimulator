# Startup and first-visit loading

Explains the long frames at map ready, session ready and first page visits in the USA opening, and the change that moves the work off them. The source is the [USA player capture](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/player-experience-96ced879/README.md) of `96ced879`. That capture was instrumented, so its times attribute cost only.

## Causes

| Moment | Frame | Main cause |
|---|---:|---|
| Session ready | 1,196 ms | Building the Real Earth map in one frame, 952 ms (outlines 604, decode and upload 154, Indianapolis street 194). Most of the rest is 61 picture decodes and building the desk. |
| Map ready | 242 ms | 20 title pictures, 172 ms. |
| First Construction visit | — | 18 pictures. The page had no prepared set. |
| First Trade and Market visits | — | 8 and 4 pictures outside their prepared sets. |
| Early weekly refreshes | 25–41 ms | Inferred from source: first use of small icons. Not confirmed by a capture. |

## Change

- `EarthPackage` reads and shapes the map on workers from the moment a campaign is chosen, then uploads one texture per frame. Leaving or restarting cancels it and frees its textures.
- `ArtWarmup` decodes the title picture and every small icon on two workers. At most 16 decoded pictures wait at once. Uploads take 2 ms per frame, or 6 ms while the title waits. A single picture may exceed that.
- Construction and Market prepare their larger pictures before opening.
- The campaign session compacts the shared state outlines in place, so the map finishes reading them before the session is created. Keep that order.
- The player profiler records `decode-<file>` events for decodes left on the main thread.

## Map check

Unity editor, Direct3D 11, one run each, run at the same time beside other work on the host. These times show where work moved. They are not a speed comparison.

| Measure | Before | After |
|---|---:|---:|
| Map construction in the session-ready frame | 1,750 ms | 262 ms |
| Longest separate upload step | — | 301 ms (height) |

All 14 rendered views are pixel-identical and both street pictures match Unity's own decoder. See the before [log](before/map.log) and [pixel hashes](before/pixels.csv), the after [log](after/map.log) and [pixel hashes](after/pixels.csv), and the [comparison script](tools/compare.py) for two folders of new pictures.

To repeat it, stage a project with `Unity/Tools/campaign-preview.mjs`, set `LEDGER_MAP` to `data/earth1836` and `LEDGER_OUTPUT` to an empty folder, then run `Ledger.RealEarth.Editor.MapCheck.Run` in batch mode with `-force-d3d11`. Add `LEDGER_PACKAGE_CHECK=1` to use the worker path.

## Game check

Windows IL2CPP Release players of 6f78bf64 (before) and a6979ab7 (after), Direct3D 11, 3840 × 2160, a fresh USA Real Earth campaign with no days advanced.

- The setup screen, map, Construction, Buildings, Trade, Market, goods and state pages are pixel-identical. See the [before](pages/before.csv) and [after](pages/after.csv) pixel hashes.
- The changed player passed the built-in Earth button and save checks, which save, return to the title, restore the campaign and rebuild the map in a throwaway save folder.
- 814 pictures are preloaded, about 36 MB of texture memory. Closing the campaign screen stops the preload and frees them. No picture file is used with two kinds of processing, so preloading cannot change what a row shows.
- A Windows build of delivered master `f5b1d021` repeated the save, title and restore check. It also closed normally, without errors, when the window was closed once during the map read and twice after the upload but before the campaign opened.
- Not exercised: starting a second campaign while the first is still loading. The screen offers no control for it.

To repeat it, run the player with `-ledgerLayoutCheck -ledgerEarthCheck -screen-fullscreen 0 -force-d3d11 -screen-width 3840 -screen-height 2160` and set `LEDGER_UI_STATIC=1`, `LEDGER_UI_DIRECT=1`, `LEDGER_UI_EARTH_REPORTS=1`, `LEDGER_UI_NATION=usa`, `LEDGER_UI_CAPTURE` to a picture path and `LEDGER_UI_BATCH` to `desk,construction,buildings,trade,markets,good,state`. Add `LEDGER_EARTH_BUTTONS=1` and `LEDGER_SAVE_CAPTURE` for the save check.

## Reuse

Use this for freezes when a campaign opens or a page is first visited, and before changing map loading or picture preloading.

- Change — Map data and small pictures load on workers during the loading screen. Keep the outline read ahead of session creation.
- Verification — Compare the saved pixel hashes, or two new picture folders with the comparison script. All 22 saved pictures match.
- Limits — No player frame times were measured, and starting a second campaign during loading was reviewed in code only.
- Maintenance — The [performance reference](../../reference/performance.md) now links this report under UI responsiveness and labels the speed gain unmeasured.
- Skills — ledger-profile for [Codex](../../../../.agents/skills/ledger-profile/SKILL.md) and [Claude](../../../../.claude/skills/ledger-profile/SKILL.md) covers new measurements.
- Run `python tools/compare.py BEFORE_FOLDER AFTER_FOLDER` on two folders of pictures. It needs Python with Pillow and reports each picture that differs. Expect "identical N of N" when nothing changed.
- Compare new captures with the saved hashes only on the same map, revision, resolution and graphics API.
- To find decodes still on the main thread, capture with the player profiler and read its `decode-` events.

## Limits

- The speed gain in the player is unmeasured. Raymond dropped the timing runs on 21 Dec 2026 and asked for correctness checks only.
- The height upload remains one long frame, behind the loading text.
- Reopening a campaign from the title menu can still build the map in one frame.
- Desk construction and the Buildings first visit are outside this change.
