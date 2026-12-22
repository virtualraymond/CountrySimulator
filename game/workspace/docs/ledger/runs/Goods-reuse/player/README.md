# Goods player diagnostic

See the [Goods reuse report](../README.md) for the candidate and evidence. This is a private in-player workload. The driver issues commands, checks UI Toolkit geometry and records timestamps. It does not measure physical input or verify screen pixels.

## Offline analysis

Use Python 3.10+ and the matching game checkout. [The reader](summarize_goods.py) uses the CSV and validation helpers in Unity/MethodProfiler/player_report.py. Outside the game tree, set GOODS_PROFILER to that MethodProfiler directory. From this directory run:

```powershell
python -B ./summarize_goods.py $root
python -B ./summarize_goods.py "$root/pilot1"
```

A single directory named pilot* validates one diagnostic run only. For a comparison, supply a root with all 20 direct children named CASE-ARM, e.g. paused-off1. Each contains goods.csv and player.log. No screenshots or saved games are needed. The reader emits JSON on success. It requires a completed sequence, continuous frame numbers, expected command days, order versions, correct arm, Earth initialization and shutdown. The success line follows the in-player setup guard. Check the build configuration, process exit status and launch order separately. Hashes must agree across each case and its matching closed control. Keep failed runs separately.

## Authorized reproduction

Use the source revision for this player diagnostic, with typed Goods navigation, CampaignSession.ReuseGoods and GoodsHits. Follow the project scheduling, permission and isolation rules before staging, compilation and each launch. Use PowerShell 7 on Windows, Node, Python, .NET 8 and the project Unity editor with Windows IL2CPP support. Start from the private game root with CODEX_THREAD_ID set for your own session, and set $earth to the installed Earth 1836 input directory.

```powershell
$tools = 'workspace/docs/ledger/runs/Goods-reuse/player'
$lines = node Unity/Tools/campaign-preview.mjs "--earth-input=$earth"
if ($LASTEXITCODE) { throw 'Preview failed' }
$project = $lines[-1]
python -B "$tools/stage_goods.py" (Resolve-Path Unity).Path $project
if ($LASTEXITCODE) { throw 'Discard this stage and inspect the failed anchor' }
$env:LEDGER_PREVIEW_SLOT = 'Stages'
```

[The staging script](stage_goods.py) modifies only a fresh closed Campaign-* preview under the session TEMP directory. It calls Parity/earth_trace.py clean Master and replaces the automatic week loop. Build once using Ledger.Editor.DesktopBuild.Windows with `-batchmode -quit -nographics -buildTarget Win64 -projectPath "<project>" -executeMethod Ledger.Editor.DesktopBuild.Windows -logFile "<project>/build.log"`. Verify IL2CPP Master in build.log and preserve the build identity and input hashes. Use the same complete build for every arm.

Use fresh processes, fresh output directories and a slots subdirectory each time. Use the visible player with `-ledgerEarthCheck -ledgerLayoutCheck -force-d3d11 -screen-fullscreen 1 -screen-width 3840 -screen-height 2160 -logFile "<output>/player.log"`. Leave QUEUE_RUN unset. Set these process environment variables:

| Variable | Value |
| --- | --- |
| CHECK_PLAY | Absolute output directory |
| LEDGER_SAVE_CAPTURE | Absolute output/slots directory |
| LEDGER_UI_ROUTE | press-earth |
| LEDGER_PRESS_DRY | 1 |
| LEDGER_EARTH_BUTTONS | 1 |
| LEDGER_UI_NATION | usa |
| GOODS_CASE | paused, live, closed, month or month-closed |
| LEDGER_DISABLE_GOODS_REUSE | 1 for off, 0 for on |

Run off1, on1, on2, off2 per case. The guard requires a fresh isolated USA Earth 1836 start, seed 1, level 1, network and autosave off, 3840 × 2160 and a matching switch. For separate visual checks only, GOODS_CASE=capture writes paused PNGs instead of timing data.

## Reading results

Each action starts at command dispatch. Feedback and first visible selection are frame-end checks. Returned and mounted mark the ordinary asynchronous report path. A retained Back can have neither. First visible content can precede the post-step refresh. Settled waits for the observed selection and no pending report or busy work. Null means no marker. Hit counts are differences across that action. The second pass follows a construction order. Both live passes issue the opening command during a Max step and wait for settlement before switching goods. Subsequent actions can occur at the weekly gate. Month cases warm up through day 21 before the two measured weeks.

Times are milliseconds. Frame gaps over 16.67 ms count as misses. Whole-launch gaps include warmup. Closed throughput divides two weeks by their combined duration in seconds, excluding warmup and order placement. Compare the same action and order version across arms. Medians and maxima are descriptive. Two launches per arm cannot establish reliable tails.


## Archived player runs

Extract [matrix.zip](matrix.zip) and [repeat.zip](repeat.zip) into a fresh directory. Each contains 20 launch directories under its own batch name. From this report directory:

```powershell
Expand-Archive ./matrix.zip -DestinationPath $root
Expand-Archive ./repeat.zip -DestinationPath $root
python -B ./summarize_goods.py "$root/matrix"
python -B ./summarize_goods.py "$root/repeat"
```

Matrix used off1, on1, on2, off2. Repeat reversed this to on1, off1, off2, on2. Every CSV matched its source byte for byte. The archived player logs retain Earth initialization, completion with arm and hash, and shutdown. No exceptions appeared. Replaying each extracted batch produced the same complete JSON as reading its original logs. The private originals are in Documents/ChatGPT/Perf/captures/Goods-reuse-b65ad651/master-2e7ad541 under matrix and repeat. No save slots are included.

Pairs below show the first pass and the pass after ordering construction. Open, picker return and reopen measure milliseconds to the first frame with the requested visible selection. The first open is cold. Misses count whole-run frame gaps over 16.67 ms. Windows run from the start of each pass to the build command or finish, in milliseconds.

### matrix

| Launch | Open | Picker return | Reopen | Misses | Worst gap | Windows | Hits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| paused-off1 | 93.25/14.99 | 14.63/14.32 | 14.61/14.51 | 2 | 63.85 | 236.1/96.8 | 0 |
| paused-on1 | 106.86/14.24 | 10.19/10.34 | 10.76/10.56 | 3 | 56.49 | 222.2/92.9 | 4 |
| paused-on2 | 387.54/24.32 | 63.34/17.74 | 45.44/29.95 | 10 | 353.6 | 813.9/201 | 4 |
| paused-off2 | 90.01/15.40 | 13.60/14.66 | 18.97/13.97 | 2 | 68.82 | 246.7/111 | 0 |
| live-off1 | 252.00/56.86 | 14.66/15.36 | 14.32/14.29 | 5 | 57.41 | 1099.8/815.4 | 0 |
| live-on1 | 169.19/60.68 | 9.92/10.21 | 10.33/10.21 | 4 | 48.51 | 1250.2/692.1 | 4 |
| live-on2 | 199.45/56.63 | 10.72/10.41 | 10.32/9.73 | 3 | 49.53 | 1310.1/641.4 | 4 |
| live-off2 | 177.86/61.52 | 14.39/14.61 | 14.53/14.24 | 4 | 50.79 | 1231.7/649.7 | 0 |
| closed-off1 | – | – | – | 2 | 31.48 | 1009.9/733 | 0 |
| closed-on1 | – | – | – | 1 | 28.53 | 1228.2/576.7 | 0 |
| closed-on2 | – | – | – | 1 | 16.82 | 1014.5/547.5 | 0 |
| closed-off2 | – | – | – | 1 | 19.31 | 951.6/760.6 | 0 |
| month-off1 | 141.78/94.89 | 14.84/18.11 | 14.06/18.55 | 6 | 66.57 | 1541.7/1008.5 | 0 |
| month-on1 | 121.48/85.55 | 10.33/10.01 | 10.00/9.54 | 3 | 50.27 | 1282.9/625.8 | 4 |
| month-on2 | 220.69/220.54 | 10.05/10.71 | 10.27/10.28 | 3 | 67.92 | 1177.7/763 | 4 |
| month-off2 | 89.37/81.30 | 14.50/14.06 | 13.57/14.54 | 2 | 43.45 | 1143.5/611.5 | 0 |
| month-closed-off1 | – | – | – | 3 | 28.9 | 1300.9/689.7 | 0 |
| month-closed-on1 | – | – | – | 2 | 27.64 | 1116.1/525.1 | 0 |
| month-closed-on2 | – | – | – | 3 | 22.24 | 1060.7/584.1 | 0 |
| month-closed-off2 | – | – | – | 3 | 24.71 | 1042.9/501.9 | 0 |

### repeat

| Launch | Open | Picker return | Reopen | Misses | Worst gap | Windows | Hits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| paused-on1 | 57.26/14.21 | 9.57/10.22 | 9.63/10.31 | 2 | 48.89 | 168.4/88 | 4 |
| paused-off1 | 76.11/14.15 | 14.45/14.22 | 13.94/14.28 | 2 | 51.89 | 191.8/96 | 0 |
| paused-off2 | 134.98/33.21 | 32.97/25.44 | 34.78/28.35 | 7 | 122.2 | 347.2/180 | 0 |
| paused-on2 | 56.59/14.07 | 9.37/10.48 | 9.85/12.69 | 2 | 48.11 | 166.3/149.6 | 4 |
| live-on1 | 457.37/225.07 | 54.62/13.58 | 12.83/13.31 | 27 | 212.22 | 2277.9/2500.8 | 4 |
| live-off1 | 798.27/109.65 | 22.17/20.72 | 20.05/39.18 | 15 | 647.96 | 2456.4/1263.8 | 0 |
| live-off2 | 262.77/57.61 | 14.07/14.21 | 13.75/14.31 | 8 | 49.01 | 1074.7/868.2 | 0 |
| live-on2 | 342.50/205.80 | 35.94/15.74 | 12.59/19.44 | 6 | 95.14 | 1372.5/843.1 | 4 |
| closed-on1 | – | – | – | 2 | 33.24 | 867.2/719.6 | 0 |
| closed-off1 | – | – | – | 2 | 33.37 | 1045.3/854.6 | 0 |
| closed-off2 | – | – | – | 1 | 27.15 | 842.7/639.8 | 0 |
| closed-on2 | – | – | – | 2 | 21.37 | 885.5/682.5 | 0 |
| month-on1 | 143.16/76.66 | 9.83/10.55 | 10.56/9.59 | 5 | 51.25 | 1265.7/737.9 | 4 |
| month-off1 | 117.92/78.07 | 14.45/14.73 | 13.92/14.32 | 3 | 51.04 | 1207/647.8 | 0 |
| month-off2 | 114.35/68.88 | 14.52/13.35 | 13.41/14.38 | 4 | 51.65 | 1193.7/602.9 | 0 |
| month-on2 | 119.31/82.11 | 11.17/9.97 | 9.19/8.87 | 8 | 56.67 | 1471.2/611.4 | 4 |
| month-closed-on1 | – | – | – | 9 | 55.11 | 1914.3/1515.1 | 0 |
| month-closed-off1 | – | – | – | 4 | 29.9 | 1175.2/585.8 | 0 |
| month-closed-off2 | – | – | – | 0 | 15.94 | 1121.8/554.3 | 0 |
| month-closed-on2 | – | – | – | 2 | 28.8 | 1140.7/566.9 | 0 |

### Comparing both batches

Each cell below gives medians across four launches per arm in milliseconds, before and after the order. Misses are totals. The enabled arm recorded four hits in each open-screen run. Closed and disabled runs had zero.

| Case | Reuse | Open | Picker return | Reopen | Misses |
| --- | --- | ---: | ---: | ---: | ---: |
| Paused | Off | 91.63/15.19 | 14.54/14.49 | 16.79/14.40 | 13 |
| Paused | On | 82.06/14.23 | 9.88/10.41 | 10.31/11.63 | 17 |
| Live | Off | 257.38/59.56 | 14.52/14.99 | 14.43/14.30 | 32 |
| Live | On | 270.98/133.24 | 23.33/11.99 | 11.46/11.76 | 40 |
| Month | Off | 116.14/79.69 | 14.51/14.39 | 13.74/14.46 | 15 |
| Month | On | 132.32/83.83 | 10.19/10.28 | 10.14/9.56 | 19 |

The reopening median fell in every group. Live picker returns before ordering were slower with reuse in the reverse-order batch, at 54.62 and 35.94 ms. Matrix paused-on2 had a 353.60 ms gap. Repeat live-off1 had a 647.96 ms gap and live-on1 had 27 misses. Closed controls recorded six misses per arm, and month-closed recorded ten off and sixteen on. Even without Goods reads, repeat month-closed-on1 took 1914.3 and 1515.1 ms for its two weeks. These small, variable samples cannot establish lower overall frame cost, stable cold-open gains or unchanged weekly throughput.

Final simulation hashes agreed across both batches and arms. Paused ended at `0f579dfb06e8c19c`, live and closed at `64e182899fdc6861`, and month and month-closed at `6d5129b3971d5722`.
