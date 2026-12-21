# UI latency diagnostics · 21 December 2026

These private Windows Unity IL2CPP traces isolate delays in report navigation. Each configuration ran once on USA, Earth 1836, at 3840 × 2160. The staged player contains GameAssembly.dll and IL2CPP metadata, lacks MonoBleedingEdge and has standalone backend 1. The build configuration for the diagnostic runs was not confirmed. Logging adds overhead. The two builds have different base revisions and the visits share a process within each run. These observations cannot establish release speed, a typical latency distribution or repeatable improvements across all screens.

## Reuse

Start with the [Codex runtime benchmark guide](../../../../.agents/skills/runtime-benchmark/SKILL.md) or [Claude runtime benchmark guide](../../../../.claude/skills/runtime-benchmark/SKILL.md). For an offline review, use the Python block under Offline check in this directory. Keep each series separate and match the player revision, backend, campaign state, visit order and completion condition before comparing new measurements.

- Change — The candidate prepared artwork during report reads, avoided copying the world to list saves and reduced unnecessary report work, including fields omitted from Budget overview.
- Verification — Compare first and repeat visits using the ordered pairs below. Check the report hashes, retained fields, interrupted navigation and live controls separately. The offline reader verifies the retained extracts. Recomputing player log or screenshot hashes requires the original files.
- Limits — Production acceptance covers the tested latency work only. Neither final-frame equality nor the control checks establish complete visual parity with reference screens, performance on every device or responsiveness in every campaign.
- Maintenance — The [performance reference](../../reference/performance.md#ui-responsiveness) indexes this report and separates diagnostic attribution from matched player timings. Keep that distinction when adding a revision or changing measurement boundaries.

## Delivery checks

The final Budget series included five pairs and ten 3840 × 2160 final PNGs. All ten files had SHA-256 4A1FF8EF1B8D1B0997E5C2CB64327273A4F36D41D1EF984F429F597EA0F84E01. Every player log contained one D3D12 slow-path upload scratch warning before its first navigation record. This establishes the order of the messages. It does not identify a cause for any measured frame delay.

The combined revision ad8c3f9b was integrated in 51fc8d06. Separate native Unity checks using Mono completed 15 navigation events and nine Budget freshness comparisons. An initial navigation attempt stopped after two events with a directory error. The deepest Buildings asset paths exceeded 260 characters. A shorter staging path allowed the check to finish. This packaging workaround and the Mono checks provide no additional IL2CPP timing evidence.

The combined suite recorded 1,551 passes, six known failures and three skips. Five failures matched the historical reference and the sixth had the same flood fixture error on the base. Clock, Earth and Storage checks passed separately. Clock covered 23,660 days and nine save round trips. Earth covered 769 states, 130 nations and four viewports. Storage covered nine tutorials, metadata, transfers, sealed games, rotation and concurrent saves.

## Paused controls

The [earlier trace](before.md) used `3ff0f855`. The [later trace](after.md) used `e7a589fb` with private Saves and State edits. Both run names end in candidate because the launcher used the same role label. Each used the direct static Earth reports layout check with the navigation-response route. The probe clicked visible controls in rail order, skipped setup and tried the Verdict shortcut separately. Each pass contains 17 opens including both Verdict entries and 17 returns. The second pass used the same campaign. The probe checked paused status, unchanged order version and the expected backdrop on each event.

| Time to the settled frame in ms | Earlier first | Later first | Earlier repeat | Later repeat |
|---|---:|---:|---:|---:|
| Saves | 631.872 | 15.725 | 822.664 | 6.933 |
| State | 567.530 | 121.829 | 462.295 | 72.111 |
| Laws | 279.304 | 258.194 | 123.835 | 109.972 |

Opening Saves used to capture the campaign before listing slots. The two snapshot workers took 608.252 and 811.544 ms. The later build read metadata and deferred capture to writes. The State reader spent 318.325 and 366.951 ms in the earlier fork interval. The replacement ownership check rounded to 0.000 ms both times. Choice preparation rose from 8.409 to 33.254 ms on first visit. Buildings also took longer on first visit, from 204.771 to 281.518 ms. These samples do not establish a cause for that increase.

The navigation clock starts immediately before dispatch. Fields ending in Ms are milliseconds. `dispatchMs` covers the handler. `firstFrameMs` ends at the first Unity end-of-frame callback. `visibleMs` accepts the destination or visible progress feedback. `settledFrameMs` requires the expected visit, no busy flag or queued destination and, for Saves, a ready list. Report content must be attached with positive height. Menus use the visit marker. Returns require the desk and atlas control. `maxGapMs` includes the initial interval and subsequent gaps between samples. The limit was 30 seconds or 10,000 frames. These indicators cannot establish physical display time or that every deferred control was usable.

WidePhase Report splits worker queue, work, continuation delay, delay before rendering and synchronous show cost. Missing intervals use -1. Frame indices belong to each player. Nested Refresh and Subphase intervals overlap their enclosing work. Subphase emits readers above 2 ms and instrumented industry choices. Its rest field is elapsed time outside the fork and choices intervals. The extracts retain all navigation, phase and subphase records and completion markers. They omit engine startup, unrelated checks and stack traces.

## Live and storage checks

The [live check](live.md) used `3ff0f855` with the isolated Earth HUD check. During playback the Budget command took 263.676 ms to end of frame and Market took 95.248 ms. Budget used a direct open call and Market used a control submit. HUD mount marks the matching panel after rendering. Step wait includes scheduling and worker work. Clock and Press measure handlers only. The drag test logged 124 samples with a 7.9 ms p99 and 16.2 ms maximum. No matching later live trace is included.

The [separate restore check](restore.md) used the private Saves candidate, a fresh isolated slot directory, the desk route and Earth button checks. It confirmed a full manual save and a return to the paused USA map with matching date and treasury and autosave off. It does not verify every import, sealed-game or file-dialog case.

## Report equality

The standalone .NET checks used seed 1, standard difficulty and a fresh Earth USA or Aurelith Yorsevholm world. Each map contributed a setup record followed by one Laws, capital State, other owned State and foreign State read. The [instrumented reader](LawProbe.md) and [comparison reader](ChangedReports.md) agree on all fields except elapsed time. Each response records compact UTF-8 JSON length and SHA-256. World hashes cover the serialized world capture before and after each read. The rail flag records presence of the rail ownership field. All eight reads per file preserved these checks. This covers those fixtures only.

A separate [optimized Politics and State check](LawCandidate.md) used the same eight report inputs. Its report lengths and hashes, world hashes and rail flags also matched the comparison reader. The standalone timings serve only as diagnostic context.

The [law timers](law-timers.md) record inclusive helper times in milliseconds, call counts and remaining build time by nation index. Earth ran MethodChanges 55 times in 74.6685 ms. Aurelith left 113.3061 ms outside the named helpers. No Unity rendering time is included in the standalone reads.

## Follow-up diagnostic checks

These additional private checks are separate from clean Master timings. Each Unity check used one instrumented Earth USA 4K player. The exact build configuration and full source hashes of those private variants were not recorded in the extracts.

### Artwork and image equality

The [cold artwork trace](artwork.md) measured main-thread image work inside each report mount. The first Buildings visit spent 351.447 ms decoding 102 cache misses during a 387.935 ms mount. Politics (laws) spent 132.829 ms decoding 12 misses during a 164.827 ms mount. Research spent 78.224 ms decoding 33 misses during a 105.912 ms mount. All three repeat visits logged zero misses. These first visits occurred within a single route sequence, so previously shared assets could already be cached.

The decode field includes reading the file. Transform covers image centering and tint, flip covers reversing scanlines, and upload covers CPU texture creation through Apply. Painting bytes count RGBA upload buffers before mipmaps. The slowest key identifies the most expensive single miss.

A [separate pixel check](pixels.md) used `LEDGER_CHECK_PIXELS=1`. Each consumed background decode was compared byte for byte to a fresh decode before transformation. All 110 prepared buffers matched, including 61 in Buildings, 26 in Research, 17 in Market, 5 in Politics and 1 in Budget. The verifiedPixels field counts images. Fallback decodes follow the ordinary path. This intentionally repeats work and cannot measure the speedup or prove final rendered parity.

### Additional interactions and storage

The [live action trace](live-actions.md) completed nine actions after the HUD test. Back returned to the desk in 4.856 ms while the last day was running, then the week advanced from 2 to 3. Selecting a state after pausing took 202.362 ms to confirm. New game confirmed the enabled Start in 1836 control and removal of the old session in 22.597 ms. It did not start a new campaign. Confirmed frame is the first observed frame satisfying the action's state check. The panel field alone can retain the preceding label.

The [partial panel check](panel-partial.md) logged 15 completed events covering a tooltip, Budget tabs, Market and its dropdown, Buildings sorting and search entry. The erase attempt timed out with the focused search field still showing `zzz`. Search deletion and subsequent actions remain unverified by this run. The timeout alone cannot distinguish a synthetic input failure from a player-facing defect.

The [later panel check](panel-complete.md) completed all 18 actions. The wheel moved the Buildings list down and back, with search visible again and final scroll offset zero. After entering `zzz`, the probe dispatched three Backspace key-down and key-up pairs to the focused text editor. End-of-frame values were `zz`, `z` and empty at 1.412, 8.024 and 22.793 ms from the start of deletion. The grouped action confirmed the restored ordered list of 20 rows and no empty-results message at 23.104 ms. The input-event counter stayed at zero, so the check relied on field values, cursor positions and the restored rows. This verifies the synthetic Backspace path. Select All plus Delete and physical keyboard input remain untested by this pass.

The [sealed-game checks](sealed.md) recorded 44 load and import checks plus export naming, snapshot isolation and default policy. They cover opening setup commands, settled difficulty and ordinary campaigns. These storage checks do not exercise native file dialogs. The test operator separately reported that the StorageChecks suite passed. Its console output was not included in these extracts.

## Master functional comparison

[Before](master-before.md) used base 8ed878e61f3cf195ae980ae98420809291bf9d30. [After](master-after.md) used the private changes subsequently committed as 47a4b9f444197b9103f6c4f6ca0a69b12ca96739. Both build logs confirm Windows IL2CPP Master. The nine differing asset sources among 521 C# files matched their respective revisions by SHA-256 after CRLF normalization. Both used the same diagnostic navigation driver. Each extract includes the build configuration, computed PNG hash and navigation log lines.

Both players completed the same 68 ordered actions including repeat visits and returns on paused Earth USA at 3840 × 2160. Both final PNG files had SHA-256 4a1ff8ef1b8d1b0997e5c2cb64327273a4f36d41d1ef984f429f597ea0f84e01. This covers only the final frame. Intermediate states and reference parity remain unproven. Competing workloads prevent speed comparisons.

The [suite comparison](suite.md) recorded 1,551 passes, six failures and three skips under Node v24.22.3 on the edited working tree based on 8ed878e6. Compared with reference 03461e5e, five failures reproduced, one changed and one prior failure cleared. The changed flood scenario also failed on the unmodified base with the same missing supported map or unit fixture message. The suite remains non-green. The extract preserves the summary, seven comparison rows and the separate base error. The original PNGs and full suite output are outside this extract.

## U8 live HUD response and captures

Budget was slower than Market in both measured live HUD samples. The [first run](live.md) took 263.676 ms for Budget and 95.248 ms for Market through end of frame. The [second run](live-actions.md) took 221.921 ms and 169.402 ms respectively. Only these two HUD destinations were sampled this way. These observations cannot establish the slowest action across the game.

The second run included a 159.116 ms step spanning frames 1550–1588 and a 58.985 ms Budget overview read and mount spanning 1588–1598. The step includes the handoff that starts the report. The scopes can overlap and do not sum exactly to the input-to-frame interval. Settlement delay remains open.

The [capture inventory](capture-hashes.md) lists SHA-256 hashes for 68 rail actions (08:17:43.537), 18 panel actions (08:18:30.800), 13 live and extra actions (08:18:52.581) and three Capital captures (08:15:40.523). All were 3840 × 2160. The Capital PNGs matched exactly. Of 34 first and repeat rail pairs, 33 matched byte for byte. Only the Laws opening differed. RGB comparison found two pixels within x=[3794,3797), y=[31,32), with a maximum red-channel difference of one and no green or blue difference. Coordinates start at the top left. Rechecking RGB differences requires the original images. These checks do not establish reference parity.

## Preliminary Master navigation measurements

Four complete pairs of private Windows IL2CPP Master players ran on 21 December 2026 in alternating AB, BA, AB, BA order. A used 8ed878e6 and B used the changes recorded in 47a4b9f4. Each fresh launch used paused Earth 1836 USA at 3840 × 2160, seed 1, difficulty 1, no network, week and day zero. The [action records and log hashes](four-pair-actions.md) retain all 544 included actions in launch order. Each Run header gives pair, role, local start with offset and original player log SHA-256. The player logs themselves are outside this extract. The second Verdict entry in each pass is the rank shortcut.

The intended five-pair trial was interrupted. Pair 5A began about 08:25:00 Pacific. The operator observed another Ledger player starting at 08:25:07 during that launch. The process check canceled 5B. The incomplete pair is excluded in full. The estimates here are preliminary and cannot establish final performance or isolated attribution.

A separate 08:15:40 capture recorded a first Buildings settled frame of 4834.754 ms. The 08:17:43 wide capture recorded 203.666 ms. Those capture paths differ, and neither observation belongs to the four-pair sample. The cause of the long delay remains unresolved. The [two capture records](buildings-outlier.md) preserve the measured fields.

Each cell shows the median before and after in ms, then the median paired difference (after minus before) and faster/tied/slower pair counts. ↑ flags any positive median paired difference for investigation, including very small differences. The difference of the two displayed medians can differ from the paired median. Each Close or Back group first takes the median across matching actions within one launch, so a launch contributes one observation. The largest frame gap covers the interval from dispatch through the settled frame. First and repeat visits share the same player. Four pairs cannot establish tail latency or statistical certainty. This comparison excludes live settlement, image equality checks and the earlier functional runs.

| Visit | Destination or return | Settled frame, ms | Largest gap, ms |
|---|---|---:|---:|
| first | laws | 249.975 → 118.395 (-138.703, 4/0/0) | 120.979 → 66.310 (-61.672, 4/0/0) |
| first | state | 529.401 → 136.916 (-382.486, 4/0/0) | 37.776 → 35.549 (-3.216, 3/0/1) |
| first | buildings | 188.706 → 177.238 (-50.981, 3/0/1) | 105.165 → 49.206 (-56.567, 4/0/0) |
| first | markets | 47.358 → 35.154 (-13.756, 4/0/0) | 38.967 → 24.743 (-14.671, 4/0/0) |
| first | freight | 7.572 → 7.532 (-0.191, 3/0/1) | 7.100 → 7.095 (-0.173, 3/0/1) |
| first | overseas | 28.049 → 27.487 (-1.860, 3/0/1) | 27.607 → 27.075 (-1.840, 3/0/1) |
| first | budget | 52.684 → 45.575 (-7.247, 3/0/1) | 19.303 → 13.213 (-6.295, 4/0/0) |
| first | workforce | 53.375 → 58.493 (+3.990, 1/0/3) ↑ | 17.891 → 17.726 (-0.394, 4/0/0) |
| first | population | 105.739 → 65.596 (-41.748, 4/0/0) | 58.548 → 38.561 (-21.738, 4/0/0) |
| first | radicals | 35.811 → 12.191 (-23.620, 3/0/1) | 10.848 → 7.995 (-2.477, 3/0/1) |
| first | research | 158.005 → 46.400 (-119.791, 4/0/0) | 101.720 → 27.102 (-76.084, 4/0/0) |
| first | verdict | 12.409 → 9.993 (-2.181, 4/0/0) | 11.750 → 9.591 (-1.716, 4/0/0) |
| first | log | 11.174 → 8.825 (-2.381, 3/0/1) | 10.555 → 8.446 (-2.169, 3/0/1) |
| first | gazette | 12.540 → 9.816 (-2.708, 4/0/0) | 11.954 → 9.441 (-2.430, 4/0/0) |
| first | saves | 564.677 → 14.184 (-549.906, 4/0/0) | 61.421 → 13.386 (-47.551, 4/0/0) |
| first | menu | 2.285 → 2.209 (-0.134, 3/0/1) | 2.285 → 2.209 (-0.134, 3/0/1) |
| first | rank | 8.294 → 8.022 (-0.498, 3/0/1) | 7.809 → 7.598 (-0.407, 3/0/1) |
| first | all Close | 3.340 → 2.889 (-0.524, 4/0/0) | 3.340 → 2.889 (-0.524, 4/0/0) |
| first | all Back | 3.093 → 2.691 (-0.439, 4/0/0) | 3.093 → 2.691 (-0.439, 4/0/0) |
| repeat | laws | 118.835 → 38.245 (-80.590, 4/0/0) | 10.135 → 9.043 (-0.999, 4/0/0) |
| repeat | state | 670.587 → 77.844 (-564.675, 4/0/0) | 14.899 → 9.028 (-6.050, 3/0/1) |
| repeat | buildings | 21.788 → 22.276 (+0.698, 1/0/3) ↑ | 21.310 → 21.836 (+0.744, 1/0/3) ↑ |
| repeat | markets | 30.015 → 30.885 (-0.659, 2/0/2) | 21.587 → 22.445 (+0.069, 2/0/2) ↑ |
| repeat | freight | 7.114 → 7.718 (+0.597, 0/0/4) ↑ | 6.653 → 6.971 (+0.318, 1/0/3) ↑ |
| repeat | overseas | 8.780 → 9.495 (+0.727, 0/0/4) ↑ | 8.334 → 8.864 (+0.537, 0/0/4) ↑ |
| repeat | budget | 9.962 → 10.910 (+0.888, 1/0/3) ↑ | 9.511 → 10.224 (+0.680, 1/0/3) ↑ |
| repeat | workforce | 39.284 → 49.476 (+8.011, 0/0/4) ↑ | 9.858 → 11.588 (+1.474, 0/0/4) ↑ |
| repeat | population | 34.489 → 35.539 (+1.066, 2/0/2) ↑ | 9.428 → 8.359 (-1.092, 3/0/1) |
| repeat | radicals | 12.139 → 12.208 (+0.070, 1/0/3) ↑ | 7.943 → 8.000 (+0.057, 1/0/3) ↑ |
| repeat | research | 28.999 → 28.686 (-0.337, 3/0/1) | 16.474 → 16.062 (-0.324, 3/0/1) |
| repeat | verdict | 9.854 → 9.479 (-0.414, 3/0/1) | 9.377 → 8.918 (-0.459, 3/0/1) |
| repeat | log | 7.285 → 7.469 (+0.183, 1/0/3) ↑ | 6.661 → 6.961 (+0.211, 2/0/2) ↑ |
| repeat | gazette | 7.927 → 7.943 (+0.221, 2/0/2) ↑ | 7.411 → 7.352 (+0.181, 2/0/2) ↑ |
| repeat | saves | 502.416 → 9.457 (-487.370, 4/0/0) | 27.808 → 6.341 (-21.467, 4/0/0) |
| repeat | menu | 2.510 → 2.226 (-0.232, 3/0/1) | 2.510 → 2.226 (-0.232, 3/0/1) |
| repeat | rank | 8.593 → 8.386 (-0.020, 2/0/2) | 8.218 → 7.963 (-0.031, 2/0/2) |
| repeat | all Close | 2.912 → 2.969 (+0.057, 1/0/3) ↑ | 2.912 → 2.969 (+0.057, 1/0/3) ↑ |
| repeat | all Back | 3.242 → 2.868 (-0.136, 2/0/2) | 3.242 → 2.868 (-0.136, 2/0/2) |

## Workforce follow-up

Revision bae4efda followed the four preliminary pairs. Repeat Workforce visits took longer to settle in all four candidate runs, with a median paired increase of 8.011 ms. This prompted a review of repeated work. The reader rebuilt the same unfiltered report even when the campaign, displayed day and orders were unchanged. The follow-up reuses a read-only report for that case. Selected states and automatic refreshes still take the fresh read path. Each session receives its own cache.

The isolated check used an extracted CampaignDesk reader with simulated campaign data and rendering. The source file had SHA-256 24575290f35437ea4ec2fd5d9df0818bb2b56f9c4bfa2024c2ec48714e63f8f5. The recorded result was “PASS workforce reuse, selection, day, orders, session replacement, stale retries and cancellation”. This tests reader behavior only. The four pairs predate the follow-up and cannot show its effect on player latency. Unity rendering, visual checks and matched follow-up measurements require separate evidence.

A separate Workforce functional run at 08:47:52.225 Pacific on 21 December 2026 completed all 68 navigation actions in order, including both Workforce visits, and reached the static interface completion marker. The original player log SHA-256 was 0a1759a81c6dd8f40d4d20926caa1184ddf8f5adec88421c88dcfae59fe214ef. The 3840 × 2160 final PNG matched the earlier Master baseline SHA-256 4a1ff8ef1b8d1b0997e5c2cb64327273a4f36d41d1ef984f429f597ea0f84e01. This confirms the final frame only. No speed claim follows from this single launch.

## Workforce follow-up paired measurements

Five pairs of private Windows IL2CPP Master players ran on 21 December 2026 in alternating AB, BA, AB, BA, AB order. A used 8ed878e6 and B used bae4efda including the Workforce change. This comparison includes all candidate changes and cannot isolate the effect of Workforce reuse alone. These five pairs are independent of the preliminary four-pair sample above and are not pooled with it. Each fresh launch used paused Earth 1836 USA at 3840 × 2160, seed 1, difficulty 1, no network, week and day zero. The [action records and log hashes](workforce-actions.md) retain all 680 actions in launch order. Each Run header gives pair, role, local start with offset and original player log SHA-256. The player logs themselves are outside this extract. The second Verdict entry in each pass is the rank shortcut.

Each cell shows the median before and after in ms, then the median paired difference (after minus before) and faster/tied/slower pair counts. ↑ flags any positive median paired difference for investigation, including very small differences. The difference of the two displayed medians can differ from the paired median. Each Close or Back group first takes the median across matching actions within one launch, so a launch contributes one observation. The largest frame gap covers the interval from dispatch through the settled frame. First and repeat visits share the same player. Five pairs cannot establish tail latency or statistical certainty. This comparison excludes live settlement, image equality checks and the earlier functional runs.

| Visit | Destination or return | Settled frame, ms | Largest gap, ms |
|---|---|---:|---:|
| first | laws | 236.426 → 117.498 (-117.180, 5/0/0) | 115.861 → 57.775 (-57.390, 5/0/0) |
| first | state | 484.869 → 118.744 (-375.234, 5/0/0) | 33.708 → 34.698 (+0.049, 2/0/3) ↑ |
| first | buildings | 165.505 → 193.267 (+28.908, 1/0/4) ↑ | 93.543 → 49.284 (-44.613, 5/0/0) |
| first | markets | 45.241 → 33.621 (-8.704, 5/0/0) | 36.869 → 25.295 (-12.810, 5/0/0) |
| first | freight | 7.616 → 7.649 (+0.097, 2/0/3) ↑ | 7.198 → 7.192 (+0.101, 2/0/3) ↑ |
| first | overseas | 26.153 → 25.807 (+1.334, 1/0/4) ↑ | 25.744 → 25.427 (+1.233, 1/0/4) ↑ |
| first | budget | 48.151 → 46.759 (-1.306, 3/0/2) | 18.866 → 13.286 (-5.452, 5/0/0) |
| first | workforce | 50.778 → 51.369 (-0.031, 3/0/2) | 17.434 → 17.249 (-0.185, 4/0/1) |
| first | population | 65.162 → 62.168 (-4.700, 4/0/1) | 40.070 → 37.142 (-4.671, 4/0/1) |
| first | radicals | 34.338 → 12.585 (-0.055, 3/0/2) | 9.289 → 8.301 (-0.092, 3/0/2) |
| first | research | 101.822 → 91.220 (-10.602, 4/0/1) | 58.979 → 48.541 (-11.925, 5/0/0) |
| first | verdict | 10.104 → 9.320 (-0.372, 4/0/1) | 9.633 → 8.919 (-0.279, 4/0/1) |
| first | log | 9.427 → 8.903 (-0.805, 4/0/1) | 8.997 → 8.504 (-0.764, 4/0/1) |
| first | gazette | 10.463 → 9.782 (-0.371, 4/0/1) | 10.065 → 9.388 (-0.354, 4/0/1) |
| first | saves | 565.194 → 14.584 (-550.494, 5/0/0) | 57.587 → 13.408 (-44.179, 5/0/0) |
| first | menu | 2.227 → 2.406 (+0.067, 2/0/3) ↑ | 2.227 → 2.406 (+0.067, 2/0/3) ↑ |
| first | rank | 8.256 → 8.258 (+0.459, 1/0/4) ↑ | 7.815 → 7.813 (+0.461, 1/0/4) ↑ |
| first | all Close | 3.010 → 2.986 (+0.040, 2/0/3) ↑ | 3.010 → 2.986 (+0.040, 2/0/3) ↑ |
| first | all Back | 2.814 → 3.102 (+0.273, 1/0/4) ↑ | 2.814 → 3.102 (+0.273, 1/0/4) ↑ |
| repeat | laws | 113.320 → 42.632 (-70.911, 5/0/0) | 9.486 → 9.239 (-0.035, 3/0/2) |
| repeat | state | 590.922 → 71.269 (-519.653, 5/0/0) | 16.894 → 8.766 (-7.821, 5/0/0) |
| repeat | buildings | 20.917 → 22.175 (+1.334, 0/0/5) ↑ | 20.461 → 21.741 (+1.349, 0/0/5) ↑ |
| repeat | markets | 29.695 → 29.616 (-0.344, 3/0/2) | 21.355 → 21.168 (-0.353, 3/0/2) |
| repeat | freight | 6.818 → 7.360 (+0.575, 1/0/4) ↑ | 6.400 → 6.899 (+0.526, 1/0/4) ↑ |
| repeat | overseas | 8.608 → 8.636 (+0.112, 1/0/4) ↑ | 8.186 → 8.223 (+0.079, 1/0/4) ↑ |
| repeat | budget | 9.574 → 9.577 (-0.135, 3/0/2) | 9.204 → 9.045 (-0.367, 3/0/2) |
| repeat | workforce | 39.053 → 9.347 (-29.803, 5/0/0) | 10.067 → 8.956 (-0.933, 4/0/1) |
| repeat | population | 28.938 → 33.743 (+0.709, 1/0/4) ↑ | 7.924 → 8.170 (+0.166, 1/0/4) ↑ |
| repeat | radicals | 12.086 → 12.532 (+0.662, 2/0/3) ↑ | 7.839 → 7.933 (+0.094, 2/0/3) ↑ |
| repeat | research | 28.499 → 28.497 (-0.002, 3/0/2) | 15.909 → 15.757 (-0.468, 3/0/2) |
| repeat | verdict | 9.065 → 9.634 (+0.565, 1/0/4) ↑ | 8.633 → 9.185 (+0.535, 1/0/4) ↑ |
| repeat | log | 7.482 → 7.658 (+0.323, 1/0/4) ↑ | 7.156 → 7.236 (+0.172, 2/0/3) ↑ |
| repeat | gazette | 7.566 → 7.707 (+0.194, 2/0/3) ↑ | 7.065 → 7.276 (+0.183, 2/0/3) ↑ |
| repeat | saves | 790.382 → 6.778 (-783.632, 5/0/0) | 31.092 → 5.975 (-25.263, 5/0/0) |
| repeat | menu | 2.514 → 2.171 (-0.368, 3/0/2) | 2.514 → 2.171 (-0.368, 3/0/2) |
| repeat | rank | 8.017 → 8.327 (-0.052, 3/0/2) | 7.590 → 7.847 (-0.005, 3/0/2) |
| repeat | all Close | 2.688 → 2.865 (+0.177, 2/0/3) ↑ | 2.688 → 2.865 (+0.177, 2/0/3) ↑ |
| repeat | all Back | 2.875 → 2.730 (-0.204, 3/0/2) | 2.875 → 2.730 (-0.204, 3/0/2) |

## Buildings and Population reader experiments

Two standalone .NET 8 probes used standard new games with seed 1, Earth USA and Aurelith Yorsevholm. The probes recorded opening reports with no settlement. A concurrent compile makes the elapsed times unsuitable for speed comparisons. These checks cover generated diagnostic readers only. The logs do not establish exact production revisions, Unity behavior or savings during gameplay.

The [Buildings records](buildings-probe.md) cover four rounds per map, alternating mode order 0/1/2 and 2/1/0. Mode 0 used the original directory, mode 1 added counters, and mode 2 reused requirement lookups within a directory by method, group and row ID. Each result received a separate cloned requirements array. All 24 compact UTF-8 JSON reports matched their map's first result byte for byte. Each read preserved the captured world hash. Earth reused 1,688 of 1,835 lookups per instrumented cache round and Aurelith reused 324 of 571. These counts do not prove the key sufficient for every campaign. Calls and Hits count requirement lookups and reuse. Count measures distinct array references. PlateCalls counts enclosing method-plate calls. The platesMs and reachMs timers overlap. Mode 0 has no internal counters. The alloc field counts current-thread allocated bytes during the read and bytes measures serialized output length.

The [Population records](population-probe.md) cover one warm-up and six measured pairs per map, alternating full and compact order. The compact reader omitted the households array. The probe checked food and unemployment data and required the array only in full responses. After removing households from the full response, the remaining compact JSON matched exactly in every pair. This is conditional equality. A consumer needing households would receive different data. The world capture hashes matched before and after each map's series. Here bytes measures current-thread allocations during the read. The offline check excludes warm-up from allocation medians. In both probes ms is elapsed reader time in milliseconds and sha256 identifies the compared JSON.

The [implemented Population reader check](population-actual.md) called the default report and the omitHouseholds option directly on the same two opening fixtures. It repeated the same warm-up and six alternating pairs per map. After household removal, all 28 read hashes matched the corresponding generated-probe records, with unchanged captured worlds for both maps. This establishes equivalence of retained fields on those fixtures only.

A separate simulated dispatch test returned “PASS Population omission, refresh, filters, census, deferred dispatch and order retries”. This checks routing with stand-ins for session and rendering. It does not establish Unity frame latency, physical input behavior or visual equivalence.

## Population follow-up paired measurements

Five pairs of private Windows IL2CPP Master players ran on 21 December 2026 in alternating AB, BA, AB, BA, AB order. A used 8ed878e6 and B used b636f174. These pairs compare all candidate changes against the original base. The earlier four-pair and Workforce series used separate launches. Their baselines and runtime conditions can differ, so comparing candidate medians across those series cannot isolate the separate effects of report scheduling and Population changes. There was no separate priority-only timing series. No samples were pooled. Each fresh launch used paused Earth 1836 USA at 3840 × 2160, seed 1, difficulty 1, no network, week and day zero. The [action records and log hashes](population-actions.md) retain all 680 actions in launch order. Each Run header gives pair, role, local start with offset and original player log SHA-256. The player logs themselves are outside this extract. The second Verdict entry in each pass is the rank shortcut.

Each cell shows the median before and after in ms, then the median paired difference (after minus before) and faster/tied/slower pair counts. ↑ flags any positive median paired difference for investigation, including very small differences. The difference of the two displayed medians can differ from the paired median. Each Close or Back group first takes the median across matching actions within one launch, so a launch contributes one observation. The largest frame gap covers the interval from dispatch through the settled frame. First and repeat visits share the same player. Five pairs cannot establish tail latency or statistical certainty. This comparison excludes live settlement, image equality checks and the earlier functional runs.

| Visit | Destination or return | Settled frame, ms | Largest gap, ms |
|---|---|---:|---:|
| first | laws | 234.063 → 106.254 (-127.809, 5/0/0) | 118.603 → 58.211 (-59.715, 5/0/0) |
| first | state | 499.240 → 146.976 (-352.240, 5/0/0) | 33.847 → 34.432 (+0.012, 2/0/3) ↑ |
| first | buildings | 171.288 → 130.761 (-46.053, 5/0/0) | 96.177 → 51.548 (-47.845, 5/0/0) |
| first | markets | 45.227 → 33.256 (-11.971, 4/0/1) | 36.878 → 24.781 (-12.097, 5/0/0) |
| first | freight | 7.186 → 7.058 (+0.018, 2/0/3) ↑ | 6.787 → 6.649 (-0.032, 3/0/2) |
| first | overseas | 26.183 → 26.078 (-0.316, 3/0/2) | 25.758 → 25.660 (-0.305, 3/0/2) |
| first | budget | 48.121 → 130.828 (+77.873, 1/0/4) ↑ | 18.903 → 12.855 (-5.176, 4/0/1) |
| first | workforce | 50.112 → 54.267 (+3.452, 1/0/4) ↑ | 16.737 → 16.956 (+0.264, 2/0/3) ↑ |
| first | population | 76.656 → 57.643 (-9.850, 5/0/0) | 51.639 → 36.821 (-5.636, 4/0/1) |
| first | radicals | 14.717 → 12.004 (-1.913, 4/0/1) | 9.722 → 7.806 (-1.916, 4/0/1) |
| first | research | 145.451 → 38.327 (-107.124, 5/0/0) | 89.549 → 25.768 (-61.622, 5/0/0) |
| first | verdict | 15.309 → 9.572 (-6.517, 4/0/1) | 11.117 → 9.191 (-2.678, 4/0/1) |
| first | log | 10.851 → 8.495 (-2.316, 5/0/0) | 10.256 → 8.120 (-2.042, 5/0/0) |
| first | gazette | 11.144 → 9.536 (-2.348, 5/0/0) | 10.614 → 9.168 (-2.162, 5/0/0) |
| first | saves | 514.699 → 13.585 (-501.090, 5/0/0) | 63.260 → 12.881 (-50.684, 5/0/0) |
| first | menu | 2.360 → 2.233 (-0.181, 4/0/1) | 2.360 → 2.233 (-0.181, 4/0/1) |
| first | rank | 8.267 → 7.948 (-0.599, 5/0/0) | 7.818 → 7.535 (-0.552, 5/0/0) |
| first | all Close | 2.810 → 2.846 (+0.036, 2/0/3) ↑ | 2.810 → 2.846 (+0.036, 2/0/3) ↑ |
| first | all Back | 2.844 → 2.534 (-0.342, 5/0/0) | 2.844 → 2.534 (-0.342, 5/0/0) |
| repeat | laws | 105.355 → 38.132 (-67.223, 5/0/0) | 9.495 → 8.936 (-0.301, 5/0/0) |
| repeat | state | 439.927 → 75.373 (-375.289, 5/0/0) | 16.417 → 8.769 (-7.648, 5/0/0) |
| repeat | buildings | 20.153 → 21.221 (+1.068, 1/0/4) ↑ | 19.792 → 20.784 (+0.992, 1/0/4) ↑ |
| repeat | markets | 29.989 → 28.703 (-2.918, 4/0/1) | 21.659 → 20.311 (-2.932, 4/0/1) |
| repeat | freight | 7.121 → 6.692 (-0.629, 4/0/1) | 6.707 → 6.274 (-0.538, 5/0/0) |
| repeat | overseas | 8.729 → 8.467 (-0.202, 4/0/1) | 8.354 → 8.064 (-0.113, 4/0/1) |
| repeat | budget | 10.451 → 12.503 (+2.052, 1/0/4) ↑ | 10.020 → 12.173 (+1.110, 1/0/4) ↑ |
| repeat | workforce | 39.158 → 11.557 (-27.723, 5/0/0) | 9.940 → 10.701 (+0.618, 2/0/3) ↑ |
| repeat | population | 28.758 → 25.009 (-3.600, 3/0/2) | 7.829 → 7.962 (+0.193, 2/0/3) ↑ |
| repeat | radicals | 11.767 → 11.795 (-0.085, 3/0/2) | 7.571 → 7.598 (-0.047, 3/0/2) |
| repeat | research | 27.865 → 28.290 (+1.099, 1/0/4) ↑ | 15.387 → 15.241 (-0.146, 3/0/2) |
| repeat | verdict | 8.867 → 9.073 (+0.092, 2/0/3) ↑ | 8.471 → 8.317 (-0.289, 3/0/2) |
| repeat | log | 7.067 → 7.148 (+0.081, 2/0/3) ↑ | 6.675 → 6.610 (-0.045, 3/0/2) |
| repeat | gazette | 7.257 → 7.308 (+0.131, 2/0/3) ↑ | 6.871 → 6.923 (+0.111, 2/0/3) ↑ |
| repeat | saves | 446.352 → 6.415 (-439.830, 5/0/0) | 51.912 → 5.755 (-46.244, 5/0/0) |
| repeat | menu | 2.314 → 2.072 (-0.242, 4/0/1) | 2.314 → 2.072 (-0.242, 4/0/1) |
| repeat | rank | 7.971 → 7.767 (-0.204, 3/0/2) | 7.541 → 7.446 (-0.095, 3/0/2) |
| repeat | all Close | 2.724 → 2.637 (-0.087, 3/0/2) | 2.724 → 2.637 (-0.087, 3/0/2) |
| repeat | all Back | 2.784 → 2.521 (-0.444, 5/0/0) | 2.784 → 2.521 (-0.444, 5/0/0) |

## First Budget opening before the Budget revision

Three [instrumented first visits](budget-attribution.md) used b636f174 on paused Earth USA before the Budget changes. A concurrent compile makes them unsuitable for estimating release performance. All three missed the report cache. The Budget reader occupied 59.7914, 28.2180 and 30.2700 ms of the respective 59.9667, 28.3439 and 30.4058 ms inspection intervals. The separate clone took 5.1526, 1.8748 and 1.8995 ms. This localized most inspection work to the Budget reader.

Each launch retains the worker and navigation lines. The report timer includes nested reader intervals, so adding them would double count work. The .NET generation-zero collection counter stayed at 65, 66 and 64 respectively across each launch's sampled boundaries. These counters do not measure allocated bytes or exclude all garbage collection effects. Separate standalone allocation checks follow.

## Budget report and allocation checks

The [standalone .NET 8 records](budget-verified.md) cover 28 reads on fresh standard Earth USA and Aurelith Yorsevholm campaigns, seed 1, without advancing the clock. Each map had one full report comparison and six overview pairs. Overview order alternated, original first in even pairs. The table excludes pair zero as warm-up. Each allocation figure is a median of five current-thread measurements in bytes. Read and deep-clone costs were measured separately. JSON length is the serialized UTF-8 size before normalization. Recorded ms and cloneMs are diagnostic elapsed times only.

| Map | Read, original | Read, candidate | Clone, original | Clone, candidate | JSON, original | JSON, candidate |
|---|---:|---:|---:|---:|---:|---:|
| earth1836 | 6,535,312 | 718,088 | 2,078,240 | 375,504 | 97,756 | 20,873 |
| aurelith | 861,232 | 341,592 | 356,160 | 179,848 | 16,049 | 8,037 |

Both full reports matched their respective originals byte for byte. For overview reads, both versions omitted returns. The candidate additionally omitted books.coming, books.sites and, where present, the finance fields banks, exchange, neighbours, pins and cards. The probe checked their absence in the candidate and removed them from the original before comparing the remaining JSON. The sha256 field identifies that comparison payload. The compact flag selects the candidate reader. All copies passed deep equality and the serialized world hash stayed unchanged. These checks cover the opening fixtures. They cannot establish rendering correctness or player latency.

## Budget candidate functional checks

The [three functional runs and suite comparison](budget-functional.md) cover 020055c9 on 21 December 2026. Each player exited with code zero. The first two checks used paused Earth USA. These runs do not establish a speedup.

- Nine Budget comparisons matched fresh reads across order versions 0, 1 and 2. Capital used the full report. Overview compared retained fields after checking expected omissions. The checks included interrupted navigation, Pause All, Resume All and Buildings directory reuse after opening a site, going Back and reopening.
- Fifteen navigation events covered first and repeat visits, rapid Budget–Market–Buildings switching, Back during Budget and Close during Buildings. Capital showed Investors and Overview showed National Revenue.
- The live player logged 113 drag frames, 121 samples, a 7.4 ms p99 and a 15.4 ms maximum. It confirmed Pause and Run, two treasury changes in one live step, Market, weekly refresh, Food and paused Goods. This single sequence does not characterize all input latency.
- All three logs reported a nonfatal D3D12 info queue query failure and a 128 MiB upload scratch threshold warning. The driver reported possible mid-frame flushes. Their contribution to latency remains unknown.

The Node suite at 020055c9 and the earlier working-tree run based on 8ed878e6 had identical targets, all 1,560 result records and failure classifications. Both recorded 1,551 passes, six failures and three skips. The [earlier comparison](suite.md) details the five known failures and matched base flood fixture. Only the revision and edited file list differed in the suite documents. The extract includes SHA-256 of each ordered rows array encoded as compact UTF-8 JSON with sorted object keys, plus the original player log hashes. The original full logs and suite documents are outside the extract.

## Budget follow-up paired measurements

Five pairs of private Windows IL2CPP Master players ran on 21 December 2026 in alternating AB, BA, AB, BA, AB order. A used 8ed878e6 and B used 020055c9. These pairs compare all candidate changes against the original base. The earlier four-pair, Workforce and Population series used separate launches. Their baselines and runtime conditions can differ, so comparing candidate medians across those series cannot isolate the incremental effect of the Budget change. No samples were pooled. Each fresh launch used paused Earth 1836 USA at 3840 × 2160, seed 1, difficulty 1, no network, week and day zero. The [action records and log hashes](budget-actions.md) retain all 680 actions in launch order. Each Run header gives pair, role, local start with offset and original player log SHA-256. The player logs themselves are outside this extract. The second Verdict entry in each pass is the rank shortcut.

Each cell shows the median before and after in ms, then the median paired difference (after minus before) and faster/tied/slower pair counts. ↑ flags any positive median paired difference for investigation, including very small differences. The difference of the two displayed medians can differ from the paired median. Each Close or Back group first takes the median across matching actions within one launch, so a launch contributes one observation. The largest frame gap covers the interval from dispatch through the settled frame. First and repeat visits share the same player. Five pairs cannot establish tail latency or statistical certainty. This comparison excludes live settlement, image equality checks and the earlier functional runs.

| Visit | Destination or return | Settled frame, ms | Largest gap, ms |
|---|---|---:|---:|
| first | laws | 198.975 → 115.572 (-91.314, 5/0/0) | 118.330 → 57.893 (-60.437, 5/0/0) |
| first | state | 517.516 → 129.054 (-388.462, 5/0/0) | 33.857 → 33.597 (-0.781, 3/0/2) |
| first | buildings | 164.448 → 133.045 (-35.026, 3/0/2) | 92.660 → 46.699 (-45.867, 5/0/0) |
| first | markets | 42.423 → 33.033 (-8.996, 4/0/1) | 34.185 → 24.344 (-9.841, 5/0/0) |
| first | freight | 7.106 → 7.211 (+0.155, 2/0/3) ↑ | 6.704 → 6.826 (+0.157, 2/0/3) ↑ |
| first | overseas | 25.501 → 26.063 (-0.535, 3/0/2) | 25.174 → 25.694 (-0.555, 3/0/2) |
| first | budget | 47.915 → 29.841 (-18.535, 4/0/1) | 18.250 → 13.113 (-5.815, 4/0/1) |
| first | workforce | 50.663 → 57.666 (+5.102, 2/0/3) ↑ | 17.189 → 17.241 (+0.749, 2/0/3) ↑ |
| first | population | 113.490 → 56.475 (-34.512, 4/0/1) | 36.846 → 36.457 (-0.458, 5/0/0) |
| first | radicals | 12.760 → 11.888 (-0.422, 5/0/0) | 8.483 → 7.702 (-0.392, 5/0/0) |
| first | research | 72.049 → 41.561 (-33.242, 4/0/1) | 59.097 → 27.666 (-32.867, 5/0/0) |
| first | verdict | 9.324 → 9.167 (-0.113, 4/0/1) | 8.843 → 8.809 (-0.056, 3/0/2) |
| first | log | 8.532 → 9.038 (+0.176, 2/0/3) ↑ | 8.126 → 8.677 (+0.471, 2/0/3) ↑ |
| first | gazette | 10.325 → 10.437 (+0.112, 2/0/3) ↑ | 9.565 → 9.958 (+0.393, 2/0/3) ↑ |
| first | saves | 544.415 → 13.945 (-531.109, 5/0/0) | 39.707 → 13.041 (-26.930, 4/0/1) |
| first | menu | 2.194 → 2.056 (-0.138, 3/0/2) | 2.194 → 2.056 (-0.138, 3/0/2) |
| first | rank | 7.926 → 7.988 (+0.299, 1/0/4) ↑ | 7.524 → 7.637 (+0.225, 1/0/4) ↑ |
| first | all Close | 2.871 → 2.718 (-0.014, 3/0/2) | 2.871 → 2.718 (-0.014, 3/0/2) |
| first | all Back | 2.713 → 2.607 (-0.129, 3/0/2) | 2.713 → 2.607 (-0.129, 3/0/2) |
| repeat | laws | 101.494 → 38.187 (-63.307, 5/0/0) | 9.074 → 8.966 (-0.300, 3/0/2) |
| repeat | state | 621.380 → 62.896 (-558.625, 5/0/0) | 11.738 → 8.540 (-2.717, 5/0/0) |
| repeat | buildings | 20.617 → 20.904 (+1.267, 1/0/4) ↑ | 20.001 → 20.567 (+1.233, 1/0/4) ↑ |
| repeat | markets | 29.038 → 28.553 (-0.455, 3/0/2) | 20.640 → 20.170 (-0.431, 3/0/2) |
| repeat | freight | 6.795 → 6.851 (-0.049, 3/0/2) | 6.401 → 6.454 (-0.032, 3/0/2) |
| repeat | overseas | 8.234 → 8.261 (+0.027, 2/0/3) ↑ | 7.892 → 7.906 (+0.014, 2/0/3) ↑ |
| repeat | budget | 9.399 → 9.111 (-0.288, 3/0/2) | 9.027 → 8.781 (-0.246, 3/0/2) |
| repeat | workforce | 34.624 → 9.512 (-25.420, 5/0/0) | 9.579 → 9.071 (-0.755, 4/0/1) |
| repeat | population | 28.794 → 24.678 (-4.116, 4/0/1) | 7.884 → 7.956 (+0.199, 1/0/4) ↑ |
| repeat | radicals | 11.960 → 11.693 (+0.379, 1/0/4) ↑ | 7.784 → 7.416 (+0.076, 1/0/4) ↑ |
| repeat | research | 28.240 → 27.184 (-1.758, 3/0/2) | 15.714 → 14.692 (-0.766, 4/0/1) |
| repeat | verdict | 9.013 → 9.113 (+0.297, 1/0/4) ↑ | 8.602 → 8.442 (+0.108, 2/0/3) ↑ |
| repeat | log | 7.273 → 6.917 (+0.094, 2/0/3) ↑ | 6.866 → 6.419 (-0.161, 3/0/2) |
| repeat | gazette | 7.742 → 7.326 (-0.166, 3/0/2) | 7.295 → 6.718 (-0.526, 3/0/2) |
| repeat | saves | 454.052 → 6.520 (-447.532, 5/0/0) | 67.591 → 5.810 (-62.297, 5/0/0) |
| repeat | menu | 2.105 → 1.906 (-0.069, 3/0/2) | 2.105 → 1.906 (-0.069, 3/0/2) |
| repeat | rank | 7.819 → 7.914 (-0.045, 3/0/2) | 7.428 → 7.357 (-0.075, 4/0/1) |
| repeat | all Close | 2.711 → 2.560 (-0.173, 3/0/2) | 2.711 → 2.560 (-0.173, 3/0/2) |
| repeat | all Back | 2.569 → 2.437 (-0.077, 3/0/2) | 2.569 → 2.437 (-0.077, 3/0/2) |

## Live report diagnostics and Treasury evidence

Three exploratory Windows Mono launches used the diagnostic build from 52d03a0b. The [phase records and separate Treasury proof](live-treasury.md) retain the original player log hashes and stopwatch counters. These were functional diagnostic runs outside the paired timing protocol. They cannot establish release speed.

Budget opened by command and Market by a synthetic button submit. The clock started immediately before the command or submit. All six requests began while a simulation worker was active. The first end-of-frame observation found the opening label visible with the previous panel still present. The next columns distinguish the start of synchronous report rendering, its duration and the end of the frame containing the mounted report. These are Unity callbacks, not physical mouse-to-monitor measurements.

| Run and route | First feedback frame, ms | Worker remaining, ms | Command to mount start, ms | Mount duration, ms | Command to mounted frame, ms |
|---|---:|---:|---:|---:|---:|
| 1 Budget | 9.214 | 219.209 | 281.169 | 69.150 | 362.061 |
| 1 Market | 3.878 | 61.801 | 95.695 | 62.758 | 169.277 |
| 2 Budget | 8.181 | 179.407 | 233.263 | 62.811 | 305.738 |
| 2 Market | 4.000 | 0.978 | 33.320 | 46.236 | 89.774 |
| 3 Budget | 6.441 | 174.205 | 227.265 | 62.433 | 300.102 |
| 3 Market | 5.200 | 7.066 | 38.669 | 47.060 | 95.334 |

Each launch used a monotonic stopwatch at 10,000,000 ticks per second. Subtract the input tick from the matching step's done tick and divide by 10,000 for the remaining worker interval in milliseconds. That interval lies inside the command-to-mount window. The step started before input. Adding the full step duration to elapsed report time would double count overlapping work. The interval after worker completion includes continuation, acceptance and report preparation. These runs do not isolate each cause of delay.

A fourth launch separately recorded three 3840 × 2160 captures with the campaign paused on day 15. The Treasury button changed from Hand it over to Take control and back to Hand it over as the order version advanced from 2 to 3 to 4. The log in the retained evidence matched the launch log byte for byte. This checks a reversible pending choice without another day passing. It does not prove settlement, whole-frame identity or visual parity. The capture hashes are in the extract. Image review requires the original PNGs.

## Settled-frame distribution for the Budget series

For the five Budget pairs alone, the nearest-rank 95th percentile of settled frame time was **442.849 ms for A** and **99.226 ms for B**. This is observation 323 in each sorted set of 340 actions, including first and repeat opens and returns. Each role had five launches of the same 68-action sequence. The statistic describes this action mix only. It is neither a per-route percentile nor an estimate from 340 independent launches. The diagnostic and proof runs above are excluded.

## Offline check

Use Python 3.10 or later from this report directory. This reads only the extracts. It checks sample counts, completion and report equality. Expect two sets of 68 actions, eight matching report reads, 110 matching images, nine live actions, 15 panel events before timeout, 18 on the successful retry and 44 storage checks. A missing or malformed sample should stop the check.

```python
from pathlib import Path
import json
def rows(name):
    return Path(name + ".md").read_text(encoding="utf-8").splitlines()[3:-1]
for name in ("before", "after"):
    data = rows(name)
    actions = [s for s in data if s.startswith("Navigation ") and "firstFrameMs=" in s]
    assert len(actions) == 68 and "Navigation wide completed events=68" in data
    assert "Desktop static interface checked" in data
    for line in actions:
        fields = dict(x.split("=") for x in line.split()[2:])
        assert float(fields["settledFrameMs"]) >= float(fields["firstFrameMs"]) >= 0
    print(name, len(actions))
def reports(name):
    data = [json.loads(s) for s in rows(name)]
    assert len(data) == 10
    assert sum("panel" in r for r in data) == 8
    for r in data:
        if "panel" in r:
            assert r.pop("elapsedMs") >= 0 and not r["changed"]
            assert r["worldBefore"] == r["worldAfter"] and r["railBefore"] == r["railAfter"]
    return data
assert reports("LawProbe") == reports("ChangedReports")
assert reports("LawCandidate") == reports("ChangedReports")
print("8 matching report reads")
for name in ("artwork", "pixels"):
    data = rows(name)
    assert "Navigation wide completed events=68" in data
    assert "Desktop static interface checked" in data
    reports_seen = [dict(x.split("=", 1) for x in line.split()[2:])
                    for line in data if line.startswith("WidePhase Report ")]
    if name == "artwork":
        for panel, ms in (("laws",132.829), ("buildings",351.447), ("research",78.224)):
            visits = [r for r in reports_seen if r["source"] == panel]
            assert [float(v["decodeMs"]) for v in visits] == [ms, 0]
    else:
        for r in reports_seen:
            assert int(r["preparedHits"]) == int(r["verifiedPixels"])
            assert int(r["paintingMisses"]) == int(r["preparedHits"]) + int(r["fallbackDecodes"])
        assert sum(int(r["verifiedPixels"]) for r in reports_seen) == 110
assert "LiveExtras completed events=9" in rows("live-actions")
assert sum("confirmedFrameMs=" in r for r in rows("live-actions")) == 9
assert sum(r.startswith("Navigation panel-") for r in rows("panel-partial")) == 15
assert rows("panel-partial")[-1].endswith("search=zzz")
panel = rows("panel-complete")
assert sum(r.startswith("Navigation panel-") for r in panel) == 18
for action in ("wheel", "wheel-return", "backspace"):
    assert any(r.startswith("Navigation panel-" + action + " ") for r in panel)
edits = [r for r in panel if r.startswith("PanelEdit Backspace attempt=")]
assert len(edits) == 3
for i, (line, ms) in enumerate(zip(edits, ("1.412", "8.024", "22.793")), 1):
    value = "z" * (3-i)
    assert f"attempt={i} elapsedMs={ms} " in line
    assert f"focused=True value=[{value}] text=[{value}] cursor={3-i} selection={3-i}" in line
assert "PanelEdit Backspace passed, SelectAll+Delete not needed" in panel
assert "Navigation panel completed events=18 state=Maryland and the District rows=20 scroll=0" in panel
assert "Desktop static interface checked" in panel
assert rows("sealed")[-1].startswith("PASS 44 load and import checks")
print("110 images matched, 9 live actions, 15 panel events before timeout, 18 on retry, 44 storage checks")
sequence = []
for name in ("master-before", "master-after"):
    data = rows(name)
    assert data[0] == "Wide build backend=IL2CPP compiler=Master"
    assert data[1] == "PNG 3840x2160 sha256=4a1ff8ef1b8d1b0997e5c2cb64327273a4f36d41d1ef984f429f597ea0f84e01"
    assert data[-2:] == ["Navigation wide completed events=68", "Desktop static interface checked"]
    actions = [line.split()[1] for line in data if "firstFrameMs=" in line]
    assert len(actions) == 68
    sequence.append(actions)
assert sequence[0] == sequence[1]
suite = rows("suite")
assert json.loads(suite[0])["counts"] == {"passed":1551,"failed":6,"skipped":3}
diff = [json.loads(r) for r in suite[1:-1]]
assert sum(r["state"]=="reproduced" for r in diff) == 5
assert sum(r["state"]=="fixed" for r in diff) == 1 and len(diff) == 7
flood = next(r for r in diff if r["state"]=="changed failure")
assert "p2_overseas_flood" in flood["name"] and suite[-1].split("Error: ")[1] in flood["error"]
print("Master functional comparison matched, suite counts and flood error verified")
captures = [r.split("  ", 1) for r in rows("capture-hashes")]
assert len(captures) == 102 and all(len(h)==64 and int(h,16)>=0 for h,name in captures)
rail = [h for h,name in captures if name.startswith("rail-")]
assert len(rail)==68 and [i for i in range(34) if rail[i]!=rail[i+34]] == [0]
capital = [h for h,name in captures if name.startswith("Capital")]
assert len(capital)==3 and len(set(capital))==1
assert sum(name.startswith("panel-") for h,name in captures)==18
assert sum(name.startswith(("hud-", "live-")) for h,name in captures)==13
for name, budget, market in (("live",263.676,95.248),("live-actions",221.921,169.402)):
    assert [float(r.split("endOfFrameMs=")[1]) for r in rows(name) if r.startswith("WidePhase HUD ")] == [budget,market]
assert any("totalMs=159.116" in r for r in rows("live-actions"))
assert any("totalMs=58.985" in r for r in rows("live-actions"))
print("102 capture hashes and two live HUD checks verified")
import hashlib, statistics as stats, re
def require(ok):
    if not ok: raise ValueError("Invalid paired navigation data")
paired = Path("four-pair-actions.md").read_bytes().replace(b"\r\n", b"\n")
require(hashlib.sha256(paired).hexdigest() == "c343767d8d15d4e5499c4a9940ef2cb66421ebc4b1e92fd4494be12bcc3a6226")
lines = paired.decode("utf-8").splitlines()[3:-1]
require(len(lines)==552)
routes = "laws state buildings markets freight overseas budget workforce population radicals research verdict log gazette saves menu rank".split()
events = [(v,r,a) for v in ("first","repeat") for r in routes for a in ("open","back" if r in ("menu","saves") else "close")]
metrics = "firstFrameMs visibleMs settledFrameMs dispatchMs maxGapMs".split()
data, hashes = {}, set()
for i,role in enumerate("ABBAABBA"):
    pair = 1+i//2
    header = lines[i*69].split()
    require(header[:3]==["Run",str(pair),role] and len(header)==5 and re.fullmatch("[0-9a-f]{64}",header[4]))
    hashes.add(header[4])
    for j,key in enumerate(events):
        v,r,a = key
        parts = lines[i*69+j+1].split()
        require(parts[:2]==["Navigation",v+"-"+("verdict" if r=="rank" else r)+"-"+a])
        fields = dict(s.split("=") for s in parts[2:])
        require(len(parts)==8 and set(fields)==set(metrics+["frames"]) and int(fields["frames"])>=1)
        values = [float(fields[m].replace(",",".")) for m in metrics]
        first,visible,ready,dispatch,gap = values
        require(0<=dispatch<=first<=visible<=ready<=30000 and first<=gap<=ready)
        data[pair,role,key] = values
require(len(hashes)==8)
def values(keys,metric):
    j = metrics.index(metric)
    return [[stats.median(data[p,k,e][j] for e in keys) for p in range(1,5)] for k in "AB"]
def summarize(a,b):
    d = [round(y-x,3) for x,y in zip(a,b)]
    wins = lambda z: sum(x<0 for x in z)
    return [stats.median(a),stats.median(b),stats.median(d),wins(d),d.count(0),sum(x>0 for x in d),wins(d[::2]),wins(d[1::2]),*d]
def cell(keys,metric):
    a,b,delta,w,t,l,*rest = summarize(*values(keys,metric))
    return f"{a:.3f} → {b:.3f} ({delta:+.3f}, {w}/{t}/{l})" + (" ↑" if delta>0 else "")
def table():
    for visit in ("first","repeat"):
        for name in routes+["all Close","all Back"]:
            keys = [e for e in events if e[0]==visit and ((e[1]==name and e[2]=="open") or name=="all "+e[2].title())]
            yield "| "+visit+" | "+name+" | "+cell(keys,"settledFrameMs")+" | "+cell(keys,"maxGapMs")+" |"
print("Verified 8 launches, 544 navigation actions")
print("\n".join(table()))
separate = rows("buildings-outlier")
assert len(separate)==2 and "settledFrameMs=4834.754" in separate[0] and "settledFrameMs=203.666" in separate[1]
import hashlib, statistics as stats, re
def require(ok):
    if not ok: raise ValueError("Invalid paired navigation data")
paired = Path("workforce-actions.md").read_bytes().replace(b"\r\n", b"\n")
require(hashlib.sha256(paired).hexdigest() == "2fb273607243ef1da0829e8a1d3250676b29670b9c69c60ad2c01ec4bd8f66cb")
lines = paired.decode("utf-8").splitlines()[3:-1]
require(len(lines)==690)
routes = "laws state buildings markets freight overseas budget workforce population radicals research verdict log gazette saves menu rank".split()
events = [(v,r,a) for v in ("first","repeat") for r in routes for a in ("open","back" if r in ("menu","saves") else "close")]
metrics = "firstFrameMs visibleMs settledFrameMs dispatchMs maxGapMs".split()
data, hashes = {}, set()
for i,role in enumerate("ABBAABBAAB"):
    pair = 1+i//2
    header = lines[i*69].split()
    require(header[:3]==["Run",str(pair),role] and len(header)==5 and re.fullmatch("[0-9a-f]{64}",header[4]))
    hashes.add(header[4])
    for j,key in enumerate(events):
        v,r,a = key
        parts = lines[i*69+j+1].split()
        require(parts[:2]==["Navigation",v+"-"+("verdict" if r=="rank" else r)+"-"+a])
        fields = dict(s.split("=") for s in parts[2:])
        require(len(parts)==8 and set(fields)==set(metrics+["frames"]) and int(fields["frames"])>=1)
        values = [float(fields[m].replace(",",".")) for m in metrics]
        first,visible,ready,dispatch,gap = values
        require(0<=dispatch<=first<=visible<=ready<=30000 and first<=gap<=ready)
        data[pair,role,key] = values
require(len(hashes)==10)
def values(keys,metric):
    j = metrics.index(metric)
    return [[stats.median(data[p,k,e][j] for e in keys) for p in range(1,6)] for k in "AB"]
def summarize(a,b):
    d = [round(y-x,3) for x,y in zip(a,b)]
    wins = lambda z: sum(x<0 for x in z)
    return [stats.median(a),stats.median(b),stats.median(d),wins(d),d.count(0),sum(x>0 for x in d),wins(d[::2]),wins(d[1::2]),*d]
def cell(keys,metric):
    a,b,delta,w,t,l,*rest = summarize(*values(keys,metric))
    return f"{a:.3f} → {b:.3f} ({delta:+.3f}, {w}/{t}/{l})" + (" ↑" if delta>0 else "")
def table():
    for visit in ("first","repeat"):
        for name in routes+["all Close","all Back"]:
            keys = [e for e in events if e[0]==visit and ((e[1]==name and e[2]=="open") or name=="all "+e[2].title())]
            yield "| "+visit+" | "+name+" | "+cell(keys,"settledFrameMs")+" | "+cell(keys,"maxGapMs")+" |"
print("Verified 10 launches, 680 navigation actions")
print("\n".join(table()))
import statistics
actual = [json.loads(r) for r in rows("population-actual")]
assert len(actual)==30
build = [json.loads(r) for r in rows("buildings-probe")]
pop = [json.loads(r) for r in rows("population-probe")]
assert len(build)==24 and len(pop)==30
for world,player,count,hits in [("earth1836","usa",1835,1688),("aurelith","yorsevholm",571,324)]:
    b = [r for r in build if r["map"]==world and r["player"]==player]
    assert [(r["round"],r["mode"]) for r in b]==[(i,m) for i in range(4) for m in ([0,1,2] if i%2==0 else [2,1,0])]
    assert len({(r["sha256"],r["bytes"],r["before"]) for r in b})==1
    for r in b:
        assert r["exact"] and r["before"]==r["after"] and r["Count"]==count
        assert r["Calls"]==(count if r["mode"] else 0)
        assert r["Hits"]==(hits if r["mode"]==2 else 0)
        assert r["ms"]>=0 and r["alloc"]>0 and r["bytes"]>0
    p = [r for r in pop if r["map"]==world and r["player"]==player]
    assert len(p)==15 and p[-1]["unchanged"] and p[-1]["before"]==p[-1]["after"]
    p = p[:-1]
    assert [(r["pair"],r["compact"]) for r in p]==[(i,c) for i in range(7) for c in ([False,True] if i%2==0 else [True,False])]
    assert len({r["sha256"] for r in p})==1
    assert all(r["warmup"]==(r["pair"]==0) and r["ms"]>=0 and r["bytes"]>0 for r in p)
    follow = [r for r in actual if r["map"]==world and r["player"]==player]
    assert len(follow)==15 and follow[-1]["unchanged"] and follow[-1]["before"]==follow[-1]["after"]
    for x,y in zip(p,follow[:-1]):
        assert all(x[k]==y[k] for k in ("pair","warmup","compact","sha256"))
        assert y["ms"]>=0 and y["bytes"]>0
    alloc = [statistics.median(r["bytes"] for r in p if not r["warmup"] and r["compact"]==c) for c in [False,True]]
    print(world,"Buildings repeated lookups",hits,"of",count,"Population median allocated bytes",alloc)
import hashlib, statistics as stats, re
def require(ok):
    if not ok: raise ValueError("Invalid paired navigation data")
paired = Path("population-actions.md").read_bytes().replace(b"\r\n", b"\n")
require(hashlib.sha256(paired).hexdigest() == "c9f07792b4b6f67ef1b494646bcbf038b5f0debd44c4024b8f1779da69b6276c")
lines = paired.decode("utf-8").splitlines()[3:-1]
require(len(lines)==690)
routes = "laws state buildings markets freight overseas budget workforce population radicals research verdict log gazette saves menu rank".split()
events = [(v,r,a) for v in ("first","repeat") for r in routes for a in ("open","back" if r in ("menu","saves") else "close")]
metrics = "firstFrameMs visibleMs settledFrameMs dispatchMs maxGapMs".split()
data, hashes = {}, set()
for i,role in enumerate("ABBAABBAAB"):
    pair = 1+i//2
    header = lines[i*69].split()
    require(header[:3]==["Run",str(pair),role] and len(header)==5 and re.fullmatch("[0-9a-f]{64}",header[4]))
    hashes.add(header[4])
    for j,key in enumerate(events):
        v,r,a = key
        parts = lines[i*69+j+1].split()
        require(parts[:2]==["Navigation",v+"-"+("verdict" if r=="rank" else r)+"-"+a])
        fields = dict(s.split("=") for s in parts[2:])
        require(len(parts)==8 and set(fields)==set(metrics+["frames"]) and int(fields["frames"])>=1)
        values = [float(fields[m].replace(",",".")) for m in metrics]
        first,visible,ready,dispatch,gap = values
        require(0<=dispatch<=first<=visible<=ready<=30000 and first<=gap<=ready)
        data[pair,role,key] = values
require(len(hashes)==10)
def values(keys,metric):
    j = metrics.index(metric)
    return [[stats.median(data[p,k,e][j] for e in keys) for p in range(1,6)] for k in "AB"]
def summarize(a,b):
    d = [round(y-x,3) for x,y in zip(a,b)]
    wins = lambda z: sum(x<0 for x in z)
    return [stats.median(a),stats.median(b),stats.median(d),wins(d),d.count(0),sum(x>0 for x in d),wins(d[::2]),wins(d[1::2]),*d]
def cell(keys,metric):
    a,b,delta,w,t,l,*rest = summarize(*values(keys,metric))
    return f"{a:.3f} → {b:.3f} ({delta:+.3f}, {w}/{t}/{l})" + (" ↑" if delta>0 else "")
def table():
    for visit in ("first","repeat"):
        for name in routes+["all Close","all Back"]:
            keys = [e for e in events if e[0]==visit and ((e[1]==name and e[2]=="open") or name=="all "+e[2].title())]
            yield "| "+visit+" | "+name+" | "+cell(keys,"settledFrameMs")+" | "+cell(keys,"maxGapMs")+" |"
print("Verified 10 launches, 680 navigation actions")
print("\n".join(table()))
import statistics as bs
budgets = [json.loads(line) for line in rows("budget-verified")]
assert len(budgets)==28
for world,player in [("earth1836","usa"),("aurelith","yorsevholm")]:
    group = [r for r in budgets if r["map"]==world and r["player"]==player]
    assert len(group)==14
    assert len({r["before"] for r in group})==1
    assert all(r["before"]==r["after"] and r["warmup"]==(r["pair"]==0) for r in group)
    assert all(r["bytes"]>0 and r["cloneBytes"]>0 and r["rawBytes"]>0 and r["ms"]>=0 and r["cloneMs"]>=0 for r in group)
    for overview in [False,True]:
        data = [r for r in group if r["overview"]==overview]
        assert [(r["pair"],r["compact"]) for r in data]==[(p,c) for p in range(6 if overview else 1) for c in ([True,False] if p%2 else [False,True])]
        assert len({r["sha256"] for r in data})==1
        if not overview:
            assert data[0]["rawBytes"]==data[1]["rawBytes"]
            continue
        measures = [bs.median(r[field] for r in data if not r["warmup"] and r["compact"]==candidate) for field in ("bytes","cloneBytes","rawBytes") for candidate in (False,True)]
        print(world, "Budget overview original and candidate read, clone, JSON bytes", measures)
attribution = rows("budget-attribution")
assert len(attribution)==9
for i,(counter,reader,inspect,clone,settled) in enumerate([(65,59.7914,59.9667,5.1526,88.358),(66,28.2180,28.3439,1.8748,42.269),(64,30.2700,30.4058,1.8995,42.493)]):
    launch,phase,nav = attribution[3*i:3*i+3]
    assert launch.startswith("Launch navigation-") and nav.startswith("Navigation first-budget-open ")
    fields = dict(x.split("=",1) for x in phase.split()[2:])
    assert fields["source"]=="budget-overview" and fields["hit"]=="False"
    assert [float(fields[k]) for k in ("budgetMs","inspectMs","cloneMs")]==[reader,inspect,clone]
    assert all(int(fields["gc"+k])==counter for k in ("Before","Worker","Inspected","Done","Resume","Mount","Mounted","After"))
    assert f"settledFrameMs={settled}" in nav
print("3 first Budget reads verified")
functional = rows("budget-functional")
assert functional.count("Exit 0")==3
assert sum(x.startswith("Budget freshness matched full read") for x in functional)==9
assert sum(x.startswith("Navigation ") and "firstFrameMs=" in x for x in functional)==15
assert sum(x.startswith("d3d12: failed to query info queue") for x in functional)==3
assert sum("134217728 bytes" in x for x in functional)==3
assert "Treasury toggled twice during one live step" in functional
assert "Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed" in functional
prior, latest = map(json.loads, functional[-2:])
assert prior.pop("revision").startswith("8ed878e6") and latest.pop("revision").startswith("020055c9")
assert prior==latest and latest["rowCount"]==1560 and latest["counts"]=={"passed":1551,"failed":6,"skipped":3}
print("Budget functional checks and suite digests verified")
import hashlib, statistics as stats, re
def require(ok):
    if not ok: raise ValueError("Invalid paired navigation data")
paired = Path("budget-actions.md").read_bytes().replace(b"\r\n", b"\n")
require(hashlib.sha256(paired).hexdigest() == "56bb2c82c7740a5b4c2fd5856b6fba1ec3ea34aa03b8db9b6a72dea03fc7d22f")
lines = paired.decode("utf-8").splitlines()[3:-1]
require(len(lines)==690)
routes = "laws state buildings markets freight overseas budget workforce population radicals research verdict log gazette saves menu rank".split()
events = [(v,r,a) for v in ("first","repeat") for r in routes for a in ("open","back" if r in ("menu","saves") else "close")]
metrics = "firstFrameMs visibleMs settledFrameMs dispatchMs maxGapMs".split()
data, hashes = {}, set()
for i,role in enumerate("ABBAABBAAB"):
    pair = 1+i//2
    header = lines[i*69].split()
    require(header[:3]==["Run",str(pair),role] and len(header)==5 and re.fullmatch("[0-9a-f]{64}",header[4]))
    hashes.add(header[4])
    for j,key in enumerate(events):
        v,r,a = key
        parts = lines[i*69+j+1].split()
        require(parts[:2]==["Navigation",v+"-"+("verdict" if r=="rank" else r)+"-"+a])
        fields = dict(s.split("=") for s in parts[2:])
        require(len(parts)==8 and set(fields)==set(metrics+["frames"]) and int(fields["frames"])>=1)
        values = [float(fields[m].replace(",",".")) for m in metrics]
        first,visible,ready,dispatch,gap = values
        require(0<=dispatch<=first<=visible<=ready<=30000 and first<=gap<=ready)
        data[pair,role,key] = values
require(len(hashes)==10)
def values(keys,metric):
    j = metrics.index(metric)
    return [[stats.median(data[p,k,e][j] for e in keys) for p in range(1,6)] for k in "AB"]
def summarize(a,b):
    d = [round(y-x,3) for x,y in zip(a,b)]
    wins = lambda z: sum(x<0 for x in z)
    return [stats.median(a),stats.median(b),stats.median(d),wins(d),d.count(0),sum(x>0 for x in d),wins(d[::2]),wins(d[1::2]),*d]
def cell(keys,metric):
    a,b,delta,w,t,l,*rest = summarize(*values(keys,metric))
    return f"{a:.3f} → {b:.3f} ({delta:+.3f}, {w}/{t}/{l})" + (" ↑" if delta>0 else "")
def table():
    for visit in ("first","repeat"):
        for name in routes+["all Close","all Back"]:
            keys = [e for e in events if e[0]==visit and ((e[1]==name and e[2]=="open") or name=="all "+e[2].title())]
            yield "| "+visit+" | "+name+" | "+cell(keys,"settledFrameMs")+" | "+cell(keys,"maxGapMs")+" |"
print("Verified 10 launches, 680 navigation actions")
print("\n".join(table()))
import re
from math import ceil
sample = {"A": [], "B": []}
for line in rows("budget-actions"):
    if line.startswith("Run "):
        role = line.split()[2]
    else:
        sample[role].append(float(re.search(r"settledFrameMs=(\S+)",line)[1]))
for role,expected in (("A",442.849),("B",99.226)):
    assert len(sample[role])==340 and sorted(sample[role])[ceil(0.95*340)-1]==expected
proof = rows("live-treasury")
starts = [i for i,line in enumerate(proof) if line.startswith(("Diagnostic ","Proof "))]
assert len(starts)==4 and proof[starts[-1]].startswith("Proof ")
remaining = []
for begin,end in zip(starts,starts[1:]+[len(proof)]):
    batch = proof[begin:end]
    assert "LivePhase frequency=10000000" in batch
    def fields(x):
        return dict(re.findall(r"(\w+)=(\S+)",x))
    steps = {fields(x)["id"]:fields(x) for x in batch if x.startswith("LivePhase Step ")}
    observations = [fields(x) for x in batch if x.startswith("LivePhase Report ")]
    assert [m["route"] for m in observations]==["budget","markets"]
    for m in observations:
        step = steps[m["step"]]
        assert m["active"]=="True" and int(step["locked"])<=int(m["input"])<=int(step["done"])<=int(m["mount"])
        for key,a,b in [("assignmentMs","input","assigned"),("firstFrameMs","input","first"),("toMountMs","input","mount"),("mountMs","mount","mounted"),("contentMs","input","mounted"),("endFrameMs","input","painted")]:
            assert abs((int(m[b])-int(m[a]))/10000-float(m[key]))<0.00051
        if begin!=starts[-1]:
            remaining.append(int(step["done"])-int(m["input"]))
assert remaining==[2192093,618009,1794074,9775,1742047,70661]
assert [line for line in proof if line.startswith("LivePhase Treasury ")]==[
    "LivePhase Treasury phase=before day=15 orders=2 label=Hand it over",
    "LivePhase Treasury phase=changed day=15 orders=3 label=Take control",
    "LivePhase Treasury phase=restored day=15 orders=4 label=Hand it over"]
assert sum(line.startswith("Capture treasury-") for line in proof)==3
print("Budget p95 and live phase clock deltas verified")
```

<!-- offline-input: before.md -->
<!-- offline-input: after.md -->
<!-- offline-input: live.md -->
<!-- offline-input: restore.md -->
<!-- offline-input: LawProbe.md -->
<!-- offline-input: ChangedReports.md -->
<!-- offline-input: LawCandidate.md -->
<!-- offline-input: law-timers.md -->
<!-- offline-input: artwork.md -->
<!-- offline-input: pixels.md -->
<!-- offline-input: live-actions.md -->
<!-- offline-input: panel-partial.md -->
<!-- offline-input: sealed.md -->
<!-- offline-input: panel-complete.md -->
<!-- offline-input: master-before.md -->
<!-- offline-input: master-after.md -->
<!-- offline-input: suite.md -->
<!-- offline-input: capture-hashes.md -->
<!-- offline-input: four-pair-actions.md -->
<!-- offline-input: buildings-outlier.md -->
<!-- offline-input: workforce-actions.md -->
<!-- offline-input: buildings-probe.md -->
<!-- offline-input: population-probe.md -->
<!-- offline-input: population-actual.md -->
<!-- offline-input: population-actions.md -->
<!-- offline-input: budget-verified.md -->
<!-- offline-input: budget-attribution.md -->
<!-- offline-input: budget-functional.md -->
<!-- offline-input: budget-actions.md -->
<!-- offline-input: live-treasury.md -->

## Trade overview opening times

On the populated USA copy, median time to usable Trade content fell from **1,175.38 to 46.82 ms** on first open and **516.95 to 45.80 ms** on repeat visits. The new landing page presents a summary. Opening the full desk separately still requests its detailed report. This comparison covers the default destination only.

### Matched diagnostic runs

A single diagnostic Windows IL2CPP Master ReleasePlus binary based on `fc5c7d09` contained the same Trade production files for both paths. A diagnostic selector opened the legacy default desk for A and the new overview for B. The hidden player requested 3840 × 2160. USA remained paused on fresh day 0 or a copied populated day 364. No game time elapsed. The timer started at the Trade button’s `NavigationSubmit` and ended at the end of the frame with laid-out controls. The feedback marker records the first feedback frame. Neither marker measures OS input delivery or physical display latency.

Each path and state had three launches. First opens use run 0 from each launch (n = 3). Repeats pool runs 1 through 5 from those same launches (n = 15). Repeats within a launch share caches and scheduling conditions. Other Unity work ran concurrently. These wall-clock spans include scheduling delays, particularly during the report read. Treat the medians as observations of this diagnostic workload.

### Median spans and counts

Times are milliseconds. Worker start and feedback are elapsed from submission. Report covers the worker read, resume covers return to the UI thread, panel covers content creation, frame build covers the surrounding UI and paint extends to the end-of-frame marker. Artwork time overlaps UI construction. Art calls and elements are counts. The columns have independent medians and cannot be summed.

| USA | Path | Visit | Feedback paint | Worker start | Report | Resume | Panel | Frame build | Art ms | Paint | Usable | Art calls | Elements |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Fresh | A | First | 1.57 | 0.28 | 102.70 | 1.38 | 37.95 | 2.60 | 25.19 | 4.56 | 149.46 | 153 | 837 |
| Fresh | A | Repeat | 0.20 | 0.05 | 103.25 | 2.80 | 5.55 | 2.34 | 0.13 | 4.03 | 121.28 | 153 | 837 |
| Fresh | B | First | 0.78 | 0.26 | 2.76 | 0.80 | 12.27 | 1.97 | 8.74 | 3.50 | 21.40 | 75 | 42 |
| Fresh | B | Repeat | 0.24 | 0.05 | 2.55 | 1.53 | 0.44 | 1.71 | 0.06 | 1.17 | 7.56 | 75 | 42 |
| Populated | A | First | 1.51 | 0.30 | 1115.87 | 2.81 | 48.52 | 2.77 | 32.24 | 4.32 | 1175.38 | 155 | 853 |
| Populated | A | Repeat | 0.23 | 0.06 | 502.21 | 2.64 | 5.91 | 2.49 | 0.14 | 4.38 | 516.95 | 155 | 853 |
| Populated | B | First | 1.56 | 0.32 | 23.78 | 0.06 | 18.08 | 2.46 | 12.30 | 2.17 | 46.82 | 84 | 150 |
| Populated | B | Repeat | 0.29 | 0.06 | 35.15 | 1.02 | 2.27 | 3.36 | 0.09 | 1.96 | 45.80 | 84 | 150 |

On fresh USA, first opens fell from 149.46 to 21.40 ms and repeats from 121.28 to 7.56 ms. The largest change in both states was the report read. On the populated overview that read still took a median 35.15 ms on repeats, while the panel took 2.27 ms. Cold artwork remained material at 12.30 ms on the first populated open. Feedback was already quick and changed little on populated USA. Populated B repeats varied from 12.33 to 108.58 ms, so the median cannot guarantee a frame budget. The sample does not isolate the cost of individual report operations, establish visual parity or measure settlement behavior.

### Raw usable times

Each row gives six consecutive `TRADE_PROBE` usable times in milliseconds from one launch. To recompute a column, group matching path and state files by run 0 versus runs 1–5 and take the median of the named field.

| File | First | Repeat 1 | Repeat 2 | Repeat 3 | Repeat 4 | Repeat 5 |
|---|---:|---:|---:|---:|---:|---:|
| `AfreshF1.log` | 149.46 | 161.82 | 107.79 | 187.41 | 108.20 | 205.80 |
| `AfreshF2.log` | 153.30 | 182.50 | 103.72 | 121.28 | 151.28 | 111.67 |
| `AfreshF3.log` | 136.98 | 94.22 | 171.06 | 112.32 | 194.91 | 115.49 |
| `BfreshF1.log` | 30.76 | 8.16 | 7.56 | 7.64 | 7.83 | 7.25 |
| `BfreshF2.log` | 20.36 | 6.72 | 7.20 | 7.28 | 6.89 | 6.62 |
| `BfreshF3.log` | 21.40 | 8.58 | 7.60 | 7.73 | 7.68 | 7.37 |
| `ApopF1.log` | 1174.64 | 500.81 | 475.89 | 453.44 | 521.85 | 1308.26 |
| `ApopF2.log` | 1667.69 | 487.85 | 871.00 | 523.14 | 516.95 | 1080.99 |
| `ApopF3.log` | 1175.38 | 505.05 | 444.93 | 467.05 | 554.87 | 1401.90 |
| `BpopF1.log` | 26.98 | 12.33 | 12.77 | 12.51 | 12.68 | 15.87 |
| `BpopF2.log` | 65.14 | 46.53 | 44.37 | 51.06 | 55.78 | 46.18 |
| `BpopF3.log` | 46.82 | 45.80 | 69.87 | 71.52 | 108.58 | 17.94 |

## Budget reads at a production boundary

This private Mono experiment ran Earth USA at 3840 × 2160 under concurrent desktop load. The first scheduling entry exceeded the length limit. No profiling hold was active. The intervals below describe diagnostic runs only. They do not measure release performance or authorize a change to player behavior.

In StageRead step 3, a Budget request arrived during day index 7. At the first subsequent boundary, production, the simulation worker read Budget overview from the published world and cloned it for comparison. After the day finished, the ordinary read returned an equal JSON object with zero differing top-level keys. That single observation covers this request and world state only. It does not establish that every early read is safe to display.

The production marker came 31.716 ms after the request. The extra read consumed 44.6822 ms and the ordinary read 7.0309 ms. The interval from the production marker to labour includes the extra read and copy. Marker intervals are not exclusive simulation costs. The diagnostic still waited for ordinary content before rendering.

```text
StageRead frequency=10000000
StageRead Report route=budget step=3 active=True input=149272051 assigned=149301266 first=149357403 mount=151735504 mounted=152372801 painted=152473136 frames=2451/2451/2505/2505 firstPanel=desk finalPanel=budget assignmentMs=2.922 firstFrameMs=8.535 toMountMs=246.345 mountMs=63.730 contentMs=310.075 endFrameMs=320.109 firstFeedback=Opening Budget…
StageRead tick=149237427 step=3 day=7 phase=StartStep durationTicks=0
StageRead tick=149237730 step=3 day=7 phase=WorkDay-start durationTicks=0
StageRead tick=149589207 step=3 day=7 phase=production durationTicks=0
StageRead tick=150036079 step=3 day=7 phase=early-budget durationTicks=446822
StageRead tick=150041739 step=3 day=7 phase=early-copy durationTicks=0
StageRead tick=150130146 step=3 day=7 phase=labour durationTicks=0
StageRead tick=150941355 step=3 day=7 phase=freight durationTicks=0
StageRead tick=151579607 step=3 day=7 phase=WorkDay-end durationTicks=0
StageRead tick=151698912 step=3 day=7 phase=Inspect-budget-overview durationTicks=70309
StageRead comparison=complete equal=True keyCount=0 keys= paths=
```

FastRead used a separate detached copy of the production-boundary overview in an isolated proof of concept. In step 3 the opening label was visible at the first observed frame, 7.326 ms after the command. Mounting began at 78.625 ms. The first end-of-frame callback after mounting came at 173.293 ms, 30.3278 ms before the simulation worker finished. This ordering shows that mounting could overlap simulation work in this case. The second read after the step matched the early report, but the order version changed from 0 to 2 following two Treasury actions. Matching fields after those actions cannot establish equivalence for identical inputs, a single intervening order or other days.

The two runs used separate private players based on 2660fb5b. Neither establishes a timing gain. No production change was made.

```text
FastRead frequency=10000000
FastRead Step id=3 queued=290073508 entered=290073740 locked=290073742 done=292137752 resume=292170177 accepted=292171457 queueMs=0.023 lockMs=0.000 workMs=206.401 resumeMs=3.243 acceptMs=0.128
FastRead Report route=budget step=3 active=True input=290101546 assigned=290129285 first=290174810 mount=290887796 mounted=291613827 painted=291834474 frames=4251/4251/4269/4269 firstPanel=desk finalPanel=budget assignmentMs=2.774 firstFrameMs=7.326 toMountMs=78.625 mountMs=72.603 contentMs=151.228 endFrameMs=173.293 firstFeedback=Opening Budget…
FastRead outcome=mounted-while-stepping
FastRead tick=290073501 step=3 day=7 phase=StartStep durationTicks=0
FastRead tick=290073760 step=3 day=7 phase=WorkDay-start durationTicks=0
FastRead tick=290376879 step=3 day=7 phase=production durationTicks=0
FastRead tick=290857739 step=3 day=7 phase=early-budget durationTicks=480829
FastRead tick=290863456 step=3 day=7 phase=early-copy durationTicks=0
FastRead tick=290868532 step=3 day=7 phase=published-copy durationTicks=0
FastRead tick=290954158 step=3 day=7 phase=labour durationTicks=0
FastRead tick=291564632 step=3 day=7 phase=freight durationTicks=0
FastRead tick=292134517 step=3 day=7 phase=WorkDay-end durationTicks=0
FastRead tick=292237892 step=3 day=7 phase=Inspect-budget-overview durationTicks=63429
FastRead tick=292249128 step=3 day=7 phase=compare-orders-0-to-2-after-2-same-False durationTicks=76062
FastRead tick=292526365 step=3 day=7 phase=Inspect-market-panel durationTicks=263598
FastRead comparison=complete equal=True keyCount=0 keys= paths=
```

Run this independent Python 3 check from the report directory. It checks recorded comparisons and counter order without recreating the source reports.

```python
from pathlib import Path
import re
text = Path("README.md").read_text(encoding="utf-8")
part = text.split("## Budget reads at a production boundary\n", 1)[1].split("\n## ", 1)[0]
def fields(line):
    return dict(re.findall(r"(\w+)=(\S+)", line))
def check(block):
    lines = block.splitlines()
    freq = int(fields(lines[0])["frequency"])
    request = fields(next(line for line in lines if "Report route=budget step=3 " in line))
    points = [fields(line) for line in lines if " tick=" in line and " step=3 " in line]
    assert freq==10000000 and all(x["day"]=="7" for x in points)
    times = {x["phase"]:int(x["tick"]) for x in points}
    assert len(times)==len(points)
    assert list(times.values())==sorted(times.values())
    assert int(request["input"]) < times["production"] < times["early-budget"] < times["WorkDay-end"]
    assert any("comparison=complete equal=True keyCount=0 " in line for line in lines)
    durations = {x["phase"]:int(x["durationTicks"]) for x in points}
    return request, times, durations
blocks = re.findall(r"^`{3}text\n(.*?)^`{3}$", part, flags=re.M|re.S)
request, marks, durations = check(blocks[0])
assert marks["production"]-int(request["input"])==317156
assert durations["early-budget"]==446822 and durations["Inspect-budget-overview"]==70309
assert marks["WorkDay-end"] < marks["Inspect-budget-overview"] < int(request["mount"])
print("StageRead step 3 boundaries and logged equality verified")
assert len(blocks)==2
fast, marks, durations = check(blocks[1])
worker = fields(next(line for line in blocks[1].splitlines() if "Step id=3 " in line))
assert "FastRead outcome=mounted-while-stepping" in blocks[1]
assert marks["published-copy"] < int(fast["mount"]) < int(fast["mounted"]) < int(fast["painted"])
assert int(fast["painted"]) < marks["WorkDay-end"] < int(worker["done"]) < marks["Inspect-budget-overview"]
assert int(worker["done"])-int(fast["painted"])==303278
assert "compare-orders-0-to-2-after-2-same-False" in marks
assert durations["early-budget"]==480829 and durations["Inspect-budget-overview"]==63429
print("FastRead overlap and changed order version verified")
```

## Inline Trade goods diagnostics

On populated USA the median first open rose from **63.89 ms** with the picker to **112.47 ms** with inline goods before prefetch. The prefetch experiment measured **32.33 ms**. Repeat medians were **13.31**, **38.90** and **21.78 ms** respectively. These are separate diagnostic builds. The earlier legacy desk comparison used a different baseline.

The 12 logs in the timings folder, including [Warmpop1.log](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/Trade-inline-6236db3f/timings/Warmpop1.log), cover three optimized Windows players. All logged `baseline=False`. File prefixes identify each build.

- **Old** used the reviewed picker (hash prefix `64F73C`, before `2660fb5b`).
- **New** used inline rows on `196ee909` without prefetch (prefix `5A4607`).
- **Warm** used the same base as New and prepared artwork alongside the report (SHA-256 `708F6939759436F87023D8F409D7C4AFDABC88BAAE72DDF510DD97F44F9615F6`). It predates the final centering, submenu icon, category header and inline scrolling refinements. The table does not time the final frames of `dce383c6`.

Each build ran twice per paused USA state, day 0 or copied day 364. First opens use run 0 from each launch (n = 2). Repeats pool runs 1–5 (n = 10) and share caches within a launch. The diagnostic spans start at Trade submission and end at the feedback frame or the frame with laid-out content. The panel interval includes artwork work. Each column has its own median in milliseconds, rounded to two decimals. The last column gives the observed usable range.

| USA | Build | Visit | Feedback | Report | Panel | Artwork | Usable | Range |
|---|---|---|---:|---:|---:|---:|---:|---:|
| Fresh | Old | First | 0.74 | 2.99 | 13.32 | 10.03 | 22.99 | 19.08–26.89 |
| Fresh | New | First | 1.41 | 2.92 | 12.74 | 9.01 | 21.18 | 20.81–21.55 |
| Fresh | Warm | First | 0.84 | 3.01 | 17.00 | 12.50 | 27.82 | 24.45–31.18 |
| Fresh | Old | Repeat | 0.21 | 2.48 | 0.35 | 0.05 | 7.20 | 6.71–8.52 |
| Fresh | New | Repeat | 0.17 | 2.54 | 0.47 | 0.04 | 7.18 | 6.74–7.65 |
| Fresh | Warm | Repeat | 0.24 | 2.76 | 0.67 | 0.07 | 7.81 | 7.43–8.69 |
| Populated | Old | First | 1.91 | 35.55 | 22.23 | 15.66 | 63.89 | 59.61–68.16 |
| Populated | New | First | 1.25 | 28.76 | 73.87 | 55.85 | 112.47 | 95.92–129.02 |
| Populated | Warm | First | 2.35 | 10.03 | 11.69 | 3.27 | 32.33 | 29.93–34.72 |
| Populated | Old | Repeat | 0.22 | 8.13 | 1.28 | 0.07 | 13.31 | 12.70–116.91 |
| Populated | New | Repeat | 0.28 | 20.69 | 4.12 | 0.16 | 38.90 | 17.58–145.75 |
| Populated | Warm | Repeat | 0.31 | 8.16 | 3.96 | 0.16 | 21.78 | 17.39–26.96 |

The populated view grew from 150 elements and 84 artwork calls to 589 and 222. First-open artwork rose from 15.66 to 55.85 ms. Trade now queues the port banner and goods icons for bounded background decoding while the worker reads the summary. Week zero skips preparation and leaves the first populated visit eligible. The Warm artwork median was 3.27 ms on populated first opens. Report reads also fell from 28.76 to 10.03 ms. With two launches, different revisions and variable worker timing, the full change cannot be attributed to prefetch. Repeat artwork took under 0.2 ms in all three builds.

### Inline control checks

The combined revision `fccfa146` passed both paused checks (`VfreshInline5.log` on day 0 and `VpopInline5.log` on day 364). The changes reached master in `6236db3f`.

The owner checked `dce383c6` separately from the timings. Goods now expand in place under their category. Each tab keeps its own selection and table position. Back reads the latest tab and good when an order invalidates the cached report. Re-entering an open submenu preserves its scroll position.

The [fresh run](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/Trade-inline-6236db3f/controls/VfreshInline3.log) kept the first-week guidance on day zero. The [populated run](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/Trade-inline-6236db3f/controls/VpopInline3.log) counted 64 Foreign and 58 Domestic goods. Furniture matched 34 partners across six pages and 51 domestic rows across nine. Grain matched zero rows in both. The original five-entry Other list ended with Beer and spirits at £0.03.

The populated run recorded 33 destination-and-Back checks on campaign data, including goods, orders, tariffs, charts, partner diplomacy, local prices, freight, railways and construction. Sugar import level +2 raised the in-memory order count from zero to one. Back restored expanded Sugar and reopening retained one pending order on day 364. Neither campaign advanced through settlement.

Three further checks used UI-only fixture rows. A 61-entry Other list exercised scrolling to Aeroplanes. A Grain partner opened the Old Realms overseas region, and a Timber supplier opened Pennsylvania. The latter two account for the remaining two of 35 logged Back checks. These fixtures demonstrate control behavior only and establish no actual trade or state supply.

Initial screenshots showed a popup because the pointer rested on an interactive row. Returning to the same table also produced duplicate evidence for distinct actions. Static captures need the pointer clear of hover targets and separate action results for each return. The control logs establish navigation and state changes. Screenshot comparison is a separate check.
