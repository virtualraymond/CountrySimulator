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

## Limits

- Player frame times before and after are not measured.
- The height upload remains one long frame, behind the loading text.
- Reopening a campaign from the title menu can still build the map in one frame.
- Desk construction and the Buildings first visit are outside this change.
