# Reproducing the private Unity checks

## Safe restart

Use PowerShell from the repository after the required reading. The guard returns a game folder. Open that folder before tests and edits. Inspect your branch before bringing in the previous private tip. If the guard starts you on newer v2, keep later browser changes identifiable and compare the merge against the tested baseline. Do not reset an existing checkout or overwrite another session.

```powershell
python "$HOME/lon/.ledger/guard.py" start $env:CODEX_THREAD_ID "Private Unity continuation, assigned files"
# Set-Location to the returned game folder.
git status -sb
git log -1 --oneline session/ledger-093c07c5be6c322c
git merge-base HEAD session/ledger-093c07c5be6c322c
git diff --stat 0e971d4..v2 -- core saves worker
```

Private tip includes all code up to 6f6f04b. The map and UI teams use separate private histories. Pending UI handoff **efcb45c followed by c8acd55** has its own checks and includes market-ui.mjs. It arrived during shutdown and is not in the player delivered here. Keep the native load protocol and weekly settlement check in any conflict resolution.

## Targeted regression run

Run from the assigned game folder with Node.js 24, .NET 8 and the local Windows Unity editor. Only one writer should build the same dotnet output at once. A failed script should stop the batch. Keep full logs outside the repo.

```powershell
$d = Join-Path $env:TEMP $env:CODEX_THREAD_ID
New-Item -ItemType Directory -Force $d | Out-Null
$root = Join-Path $d ("parity-" + [guid]::NewGuid().ToString("N"))
node Unity/Tools/content.mjs $root --simulation-only --interface-check
if ($LASTEXITCODE) { throw 'Content generation failed' }
dotnet build Unity/Parity/Parity.csproj -c Release
if ($LASTEXITCODE) { throw 'Parity build failed' }
foreach ($test in @('array-codec','save-migration','building-migration','turmoil-migration','trade-migration','household-migration','wealth-migration','site-migration','staff-migration','weekly-mood','weekly-buildings','weekly')) {
    node "Unity/Parity/$test.mjs" $root
    if ($LASTEXITCODE) { throw $test }
}
node Unity/Parity/campaign-week.mjs $root 2 aurelith --legacy --reload
node Unity/Parity/campaign-week.mjs $root 6 aurelith --network --reload --orders --timers
node Unity/Parity/campaign-week.mjs $root 4 earth1836 --network --reload
```

For extended checks, use `node Unity/Parity/all.mjs` in isolation. The suite includes historic fixture checks and map checks. It was not run in its entirety at the final commit. Use the focused checks above to reproduce the final simulation evidence. For a longer run, campaign-week accepts up to 52 weeks. An available fault check is `node Unity/Parity/campaign-week.mjs $root 6 aurelith --network --reload --ledger-fault`.

## Private campaign-only Windows preview

The staging script creates a separate stripped campaign project. This path deliberately excludes Earth, leaves the main project's imported files alone, and uses CampaignPreview storage. Map packaging remains with the map owner. The player check writes files into the Unity temp directory. Do not run two copies of the same player check simultaneously.

```powershell
$editor = 'C:\6000.7.1f1\Editor\Unity.exe'
$stage = node Unity/Tools/campaign-preview.mjs
if ($LASTEXITCODE) { throw 'Stage failed' }
$project = $stage[-1]
$env:LEDGER_PREVIEW_SLOT = 'Campaign'
$buildLog = Join-Path $d 'build.log'
$buildArgs = "-batchmode -quit -nographics -projectPath `"$project`" -executeMethod Ledger.Editor.DesktopBuild.Windows -logFile `"$buildLog`""
$build = Start-Process -FilePath $editor -ArgumentList $buildArgs -PassThru -WindowStyle Hidden -Wait
if ($build.ExitCode) { throw "Unity failed. Check $buildLog" }
$exe = Join-Path $project 'Builds/Campaign/Ledger.exe'
$playLog = Join-Path $d 'player.log'
$playArgs = "-ledgerLayoutCheck -ledgerSettlementCheck -ledgerRestoreCheck -screen-fullscreen 1 -screen-width 3840 -screen-height 2160 -logFile `"$playLog`""
$player = Start-Process -FilePath $exe -ArgumentList $playArgs -PassThru -WindowStyle Hidden -Wait
if ($player.ExitCode) { throw "Player failed. Check $playLog" }
rg 'Display check|^Desktop|Exception|^Error' $playLog
$out = Join-Path $env:TEMP 'Kingdom Simulator/Ledger of Nations'
node Unity/Parity/player-saves.mjs $root $out --restore
```

Verify fresh timestamps for LedgerOpening.json, LedgerDaily.json, LedgerWeekly.json and LedgerResumed.json before trusting the comparison. Retain old working builds. For new builds copy the full Campaign folder, including Ledger_Data, to a unique path under ignored Unity/Builds. A player requires C:\Program Files\nodejs\node.exe until the remaining runtime is replaced.

## Evidence for 6f6f04b

- Migration comparisons covered 42 column and damage cases, 10 building cases, 17 turmoil cases including skips, 33 trade fixtures, 18 household cases, 26 wealth cases including skips, 38 site cases including skips and six staffing worlds. Weekly mood had 20 cases including skips. Four building fixtures verified 16 ordered reasons.
- Standard and network fixtures matched 13 complete saves each and six month-end checkpoints with deferred orders per mode. A generated older Aurelith save matched two weeks with reloads. Network Aurelith matched six weeks including timers, 82 command kinds and 88 receipts. Earth 1836 matched four network weeks, reloaded after days three, four, five and six. These were simulations using the private reference, separate from the 3D map.
- Official Windows build exited successfully. Fullscreen 3840×2160, 30 panels, six interim days, settlement and compressed day-six restoration passed. The opening, interim and weekly saves matched the browser. The browser and the Windows player separately resumed the interim save to the same result.
- Previous checkpoint 273f491 verified 35 array cases, all five generated openings and 15 read-only inspections per map. Recheck after changes. The complete live v2 and combined-map equivalence claim remains open.

## Closing future private work

Run `git diff --check`, `node tools/coverage.mjs --changed` and the applicable project checks before committing. Stage only assigned files, including new Unity script metadata. Confirm the commit and a clean tree. Use `python "$HOME/lon/.ledger/guard.py" private $env:CODEX_THREAD_ID` in the guarded folder for a private-only task. Leave live v2 untouched.
