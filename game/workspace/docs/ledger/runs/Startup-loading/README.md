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
- `ArtWarmup` loads the title picture and every small icon during the loading screen. Uploads take 2 ms per frame, or 6 ms while the title waits. A single picture may exceed that. It originally decoded WebP on two workers. The [picture pack](#picture-pack) replaced that.
- Construction and Market prepare their larger pictures before opening.
- The campaign session compacts the shared state outlines in place, so the map finishes reading them before the session is created. Keep that order.
- The player profiler records `decode-<file>` events for decodes left on the main thread.

## Picture pack

Victoria 3 ships its interface art as textures the graphics card can read directly, mostly uncompressed and with smaller sizes already made. The game now does the same.

- `Assets/Editor/PaintingBake.cs` runs inside every player build. It applies the same decode, centring, tint, flip and mips as before, then writes `paintings.pack` and `paintings.json` beside the pictures. An unchanged source hash skips the bake. The build then removes the WebP copies from the player only.
- `Assets/Interface/Pack/PaintingPack.cs` reads each picture straight into texture memory in the background. A picture needed sooner is read at once.
- Every picture in the pack is loaded before a campaign opens. The title and `ui-` pictures load first so the title screen can appear, then the rest load behind it. `Connect`, the only way into a campaign, waits for whatever is left. New art in `interface.json` is covered automatically, so do not add per-screen lists. This holds about 579 MB of texture memory. If the pack cannot be read, the game still opens and loads pictures when shown.
- Pictures of 512 × 512 pixels or more use BC7 only at 45 dB or better with an alpha error of at most 2. Set `UseBC7` to false in the baker to keep every picture uncompressed.
- Raise `PaintingPack.Version` when the pixel processing changes. Test existence with `HasPainting`, which loads nothing.
- The editor's play mode has no pack unless one was baked. It decodes the WebP files when first shown.

`PaintingBake.Check` compares every entry with the old path and loads all of them through the player's loader. On 22 Dec 2026, 1,558 of 1,563 entries were byte-identical over all mips and five used BC7, the lowest at 49.18 dB. The pack is 579 MB, against about 39 MB of WebP. Most large pictures stay uncompressed because a side is not a multiple of four or they fail the gate.

On the same day a Windows IL2CPP build of master `4f09fa54` repeated the check with the full preload: 1,614 entries matched and the pack was 588 MB. That player showed its pictures on ten USA Real Earth pages, saved and restored a campaign in a throwaway folder, and closed cleanly 1.5 seconds into loading, all without errors. Page speed, loading time and memory were not measured.

On a fresh stage run `PaintingBake.Bake` before `PaintingBake.Check`. Run it on a staged project without `-nographics`, or the graphics check is skipped. Add `-force-d3d11` to match the game. Expect the entry counts in the log and one line per large picture in `Logs/paintings-report.txt`.

```powershell
& 'C:/6000.7.1f1/Editor/Unity.exe' -batchmode -quit -force-d3d11 -projectPath $project -executeMethod Ledger.Editor.PaintingBake.Check -logFile "$project/paintings.log"
```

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
- In these players 814 pictures were preloaded, about 36 MB of texture memory. The picture pack above replaced this. Closing the campaign screen stops the preload and frees them. No picture file is used with two kinds of processing, so preloading cannot change what a row shows.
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
