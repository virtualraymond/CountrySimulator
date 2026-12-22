# Real Earth Goods report reuse

## Windows IL2CPP Master player results

Returning to a good and reopening it had lower median times with reuse in all three workloads. First opens remained above the 50 ms goal, with higher enabled medians in live and month runs. These samples support a repeat-read benefit only.

The [player protocol and per-launch observations](player/README.md) cover 40 fresh processes on the same Real Earth USA build at 3840 × 2160. GameAssembly SHA-256 was `9774AE8B0EBC7DE23C2305DD5B116B63F98063D5DA6EB9606D3C558CF77AF8BB`. With A off and B on, [matrix.zip](player/matrix.zip) used ABBA and [repeat.zip](player/repeat.zip) used BAAB. Four launches per arm per case yielded four first opens and eight returns and reopens per arm in each interactive case, counting both passes around a construction order. Paired simulation hashes matched, including the corresponding closed controls.

Median milliseconds from command dispatch to the first frame showing the requested selection, off / on

| Case | Picker return | Reopen | First open |
|---|---:|---:|---:|
| Paused | 14.5 / 10.3 | 14.6 / 10.7 | 91.6 / 82.1 |
| Live Max | 14.6 / 12.1 | 14.3 / 11.5 | 257.4 / 271.0 |
| Month boundary | 14.5 / 10.2 | 14.2 / 9.8 | 116.1 / 132.3 |

Both arms stalled. Matrix paused-on2 took 387.54 ms to open, 63.34 ms to return and 45.44 ms to reopen on the first pass, with 10 frame gaps over 16.67 ms. Repeat live-on1 had 27 misses versus 15 for live-off1, whose longest gap reached 647.96 ms. Counts include warmup. All outliers remain in the results.

Closed ordinary and month controls recorded zero hits. The repeat month-closed-on1 windows took 1914.3 and 1515.1 ms versus 1175.2 and 585.8 ms off. The other enabled month control in that batch took 1140.7 and 566.9 ms. This variation leaves unopened-week cost and tails unresolved. Four launches per arm cannot establish a reliable p95 or rule out regressions.

The driver checks UI geometry at frame end. Physical input, pixel presentation, memory plateau and sustained scrolling were not measured. First visibility can precede a refresh. Live opening began during Max, while repeat actions could occur at the weekly gate. The UI did not consume TryTakeGoods, so these timings cannot establish a benefit from that early transfer.

Use the [offline reader](player/summarize_goods.py) on each extracted batch with the matching MethodProfiler helpers. The [staging script](player/stage_goods.py) is needed only for authorized new captures.

<!-- offline-input: player/matrix.zip -->
<!-- offline-input: player/repeat.zip -->
<!-- offline-input: player/summarize_goods.py -->

## Current private variant

Base `b65ad65172893394fd700739de5be2ae866b699c` plus private Git blobs `7702485ba194743fdf9af37468086f3a53e2eddf` (CampaignSession.cs) and `15369fe375d6ddf78ceeb976bd51825d19c50692` (EarlyReportChecks.cs). The archived .NET patches and session timings later in this report cover a previous implementation.

The session retains up to two complete, detached Goods reports with a conservative estimated 1 MiB allowance each. The key includes route, typed request presence, good, state, tab, partners, display day and order revision. A worker hit detaches a report, clones it and checks the generation again before readmission. Incomplete typed results, unknown annotations and oversized reports bypass storage. Misses keep the existing selective reader.

During automatic playback, including Max, the previous day remains the accepted display until AcceptStep. TryTakeGoods attempts the order lock without waiting for the simulation worker. It requires the same accepted day and order version, a matching typed selection, no queued or pending orders and a display outside the final day of the week. Success transfers exclusive ownership once, with no shared mutable copy or lease. This remains possible after the worker finishes seven days and before acceptance. A busy lock or failed guard yields a miss. Acceptance, failed steps and mutations invalidate retained entries. A transferred report carries no authority to execute orders.

Plan 03 still needs to connect this handoff to navigation, recheck intent and freshness before binding and handle misses. No player caller was present in this variant. The private session check exercised the handoff directly.

### Verification on the current variant

Using the same Real Earth USA .NET 8 Release prerequisites, build the current sources without applying the historical patches. From game run the two separate session modes under the normal project scheduling rules.

```powershell
$dll='Unity/NativeSessionChecks/bin/Release/net8.0/NativeSessionChecks.dll'
dotnet $dll "$tmp/check" "$tmp/content" early earth1836 usa 1 goods
dotnet $dll "$tmp/history" "$tmp/content" early earth1836 usa 1 goods-history
```

The owner’s max2.log recorded `Goods parity passed, 19 hits`. This counter measures repeat worker reads. Separate assertions checked one-time transfers during a blocked worker and after its seven-day advance, wrong day, version and selection rejection, cancellation, mutation isolation and an order issued during a read. The owner’s finalhist.log matched all seven saved Goods lines in the [history extract](#historical-private-history-check) exactly, including the pending order after reload close. That history loop used untyped reads. Both arms changed hashes across reload, with equal hashes between arms at each checkpoint.

## Reuse

- Change — Use the typed session checks to verify plan 03 consumers against the accepted day during automatic playback. Use the archived CSVs only for the original worker-only experiment.
- Verification — Recalculated the four archived runs from separate CSV copies, rejected a malformed input, checked all seven final history records against the saved extract and confirmed 19 worker hits in the current parity log.
- Limits — Player runs measure scripted selection visibility. They leave first-open improvements, tail risk, retained heap and the early transfer consumer unresolved.
- Maintenance — Updated the [performance index](../../reference/performance.md), [tool map](../../map/code-tools-tests.md) and [Codex](../../../../.agents/skills/unity-tick-trace/SKILL.md) and [Claude](../../../../.claude/skills/unity-tick-trace/SKILL.md) tracing skills with the [Goods player staging and offline reader](player/README.md). The scoped reader validates player logs and frame records separately from the historical session CSVs. Under [maintenance](../../workflows/ledger-context.md#maintenance), verified the desktop [Codex](../../../../.agents/skills/runtime-benchmark/SKILL.md) and [Claude](../../../../.claude/skills/runtime-benchmark/SKILL.md) timing skills still point to the performance index.

## Historical worker-only diagnostic
This .NET 8 session diagnostic measures synchronous `CampaignSession.Inspect("ui/good|grain")` wall time. Repeated reads had lower medians with reuse in both pairs. The first read varied in either direction. An enabled repeat still reached 29.408 ms. Two processes per condition cannot establish tail reliability or a cold-read improvement.

No Unity rendering, task queue, frame wait, image decode, player click, live step contention, weekly throughput or retained heap was measured. These results do not establish player responsiveness or IL2CPP Master performance.

## Inputs and checks

Base `12f981b0f281dfa0376fb54fa767bc538b2a3145` plus the [private candidate patch](candidate.patch) covering CampaignSession and EarlyReportChecks. The switch leaves the same selected-only reader on misses. The off arm skips reuse. Enabled sessions keep at most two worker-owned selections with an estimated 1 MiB admission budget each. USA, earth1836, standard difficulty, seed 1, fresh campaign per launch. Opening file `earth1836.opening.gz` SHA-256 `34AFC12416D5C385DDE02792777186C8657CFBF603D524AA89DD16791BF65509`.

The separate `goods` check printed `Goods parity passed, 7 hits`. It compared JSON and annotation types against disabled reads, checked that opening inspection preserved the serialized snapshot hash, mutated a returned selection, held an earlier report across two closes, and covered switching, eviction, absent and stale IDs, cancellation, a tariff order and an ordinary day. This check does not prove full save continuation or interactive navigation parity.

## Raw captures

Launch order was [off1](off1.csv), [on1](on1.csv), [on2](on2.csv), [off2](off2.csv). Each file holds 10 consecutive pairs per boundary. Week 0 is opening and week 1 follows seven accepted daily steps. Each row reports the first and second call of that pair in milliseconds. Only the first call **per boundary** is separated below. Median and maximum cover all 19 remaining calls, including spikes. The sum includes all 20. The non-CSV footer counts hits for the entire process, zero off and 38 on.

| Run | Week | First ms | Repeat median ms | Repeat max ms | Sum ms |
|---|---|---|---|---|---|
| off1 | 0 | 32.447 | 8.401 | 29.220 | 221.494 |
| off1 | 1 | 8.936 | 8.668 | 52.021 | 219.927 |
| on1 | 0 | 19.872 | 0.184 | 0.354 | 24.296 |
| on1 | 1 | 20.339 | 0.409 | 29.408 | 57.057 |
| on2 | 0 | 22.227 | 0.161 | 24.556 | 60.146 |
| on2 | 1 | 21.542 | 0.169 | 17.703 | 42.425 |
| off2 | 0 | 17.476 | 6.690 | 75.315 | 319.876 |
| off2 | 1 | 54.137 | 6.305 | 38.946 | 207.697 |

## Offline verification

Use PowerShell from a copy of this folder. The calculation reads the four files in launch order and rejects missing rows, wrong routes or weeks, malformed durations and unexpected footers.

<!-- offline-input: off1.csv -->
<!-- offline-input: on1.csv -->
<!-- offline-input: on2.csv -->
<!-- offline-input: off2.csv -->

```powershell
foreach($run in 'off1','on1','on2','off2') {
    $lines=Get-Content "$run.csv"
    $hits=if($run.StartsWith('off')){0}else{38}
    if($lines.Count -ne 22 -or $lines[-1] -ne "Goods hits $hits" -or
       $lines[0] -ne 'source,week,first_ms,second_ms'){throw $run}
    $rows=$lines[0..20] | ConvertFrom-Csv
    foreach($week in 0,1) {
        $values=foreach($row in $rows[($week*10)..($week*10+9)]) {
            if($row.source -ne 'ui/good|grain' -or $row.week -ne "$week"){throw $run}
            foreach($ms in $row.first_ms,$row.second_ms) {
                if($ms -notmatch '^\d+\.\d+$'){throw $run}
                [decimal]$ms
            }
        }
        $sorted=$values[1..19] | Sort-Object
        "$run $week $($values[0]) $($sorted[9]) $($sorted[-1]) $(($values | Measure-Object -Sum).Sum)"
    }
}
```

SHA-256 of the original captures and patch using CRLF for CSV and LF for the patch

```text
4DD7E60704301F09BE50093D9B1AB1234B07D79CDAA79278D7616EBB6FD757C6 off1.csv
EEFFDCC36E4447B8D3969719518C32237C40E98F5656DBD2FBD6D85038027BDD on1.csv
EE612DE79503F97A1126495DEAE61E9C4BB7B056312F6F3244597A58D2E9A710 on2.csv
7300FC89587A8F17B41F249DC5AECBBA87C4718E89744CB1ABBC51C87B97BE5C off2.csv
599FAC9A5BDB39F5C8E36C77BEA4892F34DDBEB73022A936E5B4B4BCD5035B9D candidate.patch
```

## Reproducing the session diagnostic

This section launches sessions. Follow the project's permission and scheduling rules first. In an isolated checkout of the base, apply the saved patch once from the repository root with `git apply <path-to-candidate.patch>`. Use the project's matching generated content with catalog and Earth opening under `$tmp/content`. From `game`, build NativeSessionChecks in Release with the .NET 8 SDK. Use a new scratch folder for each arm.

```powershell
$dll='Unity/NativeSessionChecks/bin/Release/net8.0/NativeSessionChecks.dll'
dotnet $dll "$tmp/check" "$tmp/content" early earth1836 usa 1 goods
foreach($arm in 'off1','on1','on2','off2') {
    $env:LEDGER_DISABLE_GOODS_REUSE=if($arm.StartsWith('off')){'1'}else{'0'}
    dotnet $dll "$tmp/$arm" "$tmp/content" early earth1836 usa 1 goods-costs > "$tmp/$arm.csv"
    if($LASTEXITCODE -ne 0){throw $arm}
}
```

## Historical private history check

The untyped Grain check used the same production change and [extended test patch](history-check.patch). From the clean base apply only the production hunk of the candidate with `git apply --include=game/Unity/Assets/Player/CampaignSession.cs candidate.patch`, then `git apply history-check.patch` using saved patch paths. The extended EarlyReportChecks.cs SHA-256 was `3D7A965237E6F10107CFE332DA73E907ACF3E30C7E651FE82BD8B3963CF00B71`. Rebuild Release and use the same session prerequisites.

```powershell
dotnet $dll "$tmp/history" "$tmp/content" early earth1836 usa 1 goods-history
```

Each recorded checkpoint compared serialized save hashes, pending orders, report JSON and annotation types across enabled and disabled sessions, checked cancellation and required one repeat hit. The week 1 early result also survived comparison at week 4. The tariff order was pending midweek. The midweek and reloaded save hashes differ across load in both arms. Enabled and disabled sessions matched each other at each boundary, including the first close after reload. One order remained pending at that close. This check does not establish order execution or parity with uninterrupted play.

```text
Goods week 1 7368692BD4622973F2741D9DA580858A84ED1121412F6221DB83C861303BEBBB, hits=1, pending=0
Goods week 4 9FD1F6191ACB4AABE76FFEA448A2B6A9CDF663D4CC75EEFB8D5EC2F1101D226A, hits=2, pending=0
Goods week 52 BA8AA804373A6858115481371B43F2181D7A765A4B1D4FFB2532637F6AF6EA14, hits=3, pending=0
Goods week 53 43DCA96BF2BA19B612BDF730E89E30BE1B8D7CFF98938E8973E7757017624F49, hits=4, pending=0
Goods midweek F557C217D34812A8A76ADA330D1A49DF5DCC4F21688712FB5C11E6E20FE0F681, hits=5, pending=1
Goods reload 88271A8DD1B371711918EDB51852038AB214734BBDA140FDF755D640C5861805, hits=1, pending=1
Goods after reload close A0D608688B5D967CDFD7C08A59F3ADB700D5BD27F73F78D50F10426BA2D3E4A2, hits=2, pending=1
```

## Plan 02 disposition for the current private variant

| Item | Decision and evidence boundary |
|---|---|
| 2a | Measured command-to-selection visibility in Master. The original reported click delay remains unattributed. |
| 2b | Keep the capital quote, owned totals and visible global comparisons together. No separate weekly domestic publication without a measured consumer. |
| 2c | Reuse completed production fields. No new production counters. |
| 2d | Preserve submitted orders, sales and recipe estimates separately through the existing reader. |
| 2e | Keep final consumption and stock columns authoritative. No incremental event sums. |
| 2f | Keep final prices and original history precision. Week 52 and 53 reports matched. |
| 2g | Retain exact lazy ranking, partner filters and world sorts. No evidence for approximate or speculative reducers. |
| 2h | Two recent selections only. No prewarming. Master repeat medians fell in all cases. Cold and tail benefits remain unproven. |
| 2i | Two complete snapshots, exclusive handoff during automatic playback and no background prewarming. |
| 2j | Plan 01 typed keys, accepted display day and order revision gate reuse. Plan 03 navigation integration remains pending. |
| 2k | Buildings deferred pending repeated directory cost and ownership evidence. |
| 2l | Population deferred pending repeated household cost and scratch lifetime evidence. |
| 2m | Budget deferred pending repeated balance and history cost evidence. |
| 2n | Trade deferred pending repeated flow cost and quote freshness evidence. |
| 2o | Session parity and 40 Master launches recorded. Variable controls and outliers leave regression risk open. Plan 03 early transfer integration remains pending. |
