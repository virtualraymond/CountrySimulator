# Day-one seed balancing

Run from a private game checkout with Node 24 and .NET 8. Schedule packaging, compilation and simulation in the desktop STATUS before running. Each command uses a fresh local directory outside Git. The importer needs the supported local Victoria 3 installation. The player only needs packaged content.

```powershell
$cli = 'tools/seed-balance/cli.mjs'
$work = Join-Path $env:TEMP ('seed-' + [guid]::NewGuid())
New-Item -ItemType Directory $work
node $cli prepare --map earth1836 --out "$work/source"
node $cli balance --map earth1836 --input "$work/source/base" --profile tools/seed-balance/historical.json --out "$work/run"
node $cli verify --run "$work/run" --out "$work/verification"
$env:LEDGER_EARTH_SEED_DIR = "$work/verification"
node Unity/Tools/native-release.mjs --content-check
```

Check each exit code. Stop on error. To retain the result, copy only the verified.json and earth1836 folder together to a private versioned directory. Set LEDGER_EARTH_SEED_DIR to it on the build machine. Without it the build uses the committed game/seeds/earth1836 when present, so a checkout whose simulation sources match needs no Victoria 3 install; otherwise LedgerOfNations/Seeds/earth1836 under local application data. Replace game/seeds/earth1836 with the new verified.json and earth1836 folder after regenerating. No private player, run cache or trace goes into Git; the verified seed in game/seeds/earth1836 is the only imported data committed. Verification compares the table hash and simulation fingerprint. Regenerate after a relevant change. Use a previous verified directory only with matching sources.

## Iteration

Use `inspect --map aurelith --out <directory>` for an independent single-map report. The same commands accept a compatible map folder via `--input`. Use the selected map's own IDs, services and allowed edits. The historical import requirement applies only to Earth. Existing Aurelith campaign data stays untouched.

Use `--nation`, `--seed` and `--difficulty` to select an opening. Repeat balance with the same arguments and `--resume` to reuse completed evaluations. For new rules, use the prepared input and a new run folder. Bound work with `--max-rounds` and `--max-evaluations`. Exit 2 means targets remain unmet, 3 indicates invalid input and 4 indicates a failed child process. Inspect reports an opening without requiring a pass.

Pass `--overrides edits.json` for an array of absolute edits. Use the same names and units as best.patch.json. Manual entries lock their keys. For example, a level edit for an existing historical site looks like this.

```json
[{"kind":"level","state":"afg_1","type":"farm","method":"farm.open_fields","qty":2}]
```

Stocks belong to a state's traders. Quantities use game units and weekly demand uses units per opening week. Limit them by normal storage cover and the profile's weeks of observed demand. Never use trader inventory for local-only or nonstorable goods. Service producers and local goods use integer building levels. Production proposals consider qualifying methods and regional limits. Resource edits use absolute slot or known deposit caps. The tool respects existing potential, land sharing, crop lists and deposit totals.

A freight override needs from, state, nation, good, qty, weeksLeft and unitCost plus a matching profile.routes entry with from, state, good, lag, capacity and priorSurplus. Capacity and prior surplus are remaining units per week after other commitments. Only use measured route budgets. Opening cargo has already left and must have positive travel time remaining. It cannot supply an earlier market. No trade routes are invented by the default profile.

## Interpretation

The diagnostic assembly instruments copies of the clearing methods. For each state, good and household or industrial use, count missing eligible units divided by current eligible units. A 5% shortfall passes locally. Exclude unaffordable demand, restocking, trader orders and freight services. World rates use fixed catalog prices. Household goods use the catalog luxury category or the profile override, otherwise essentials. Production inputs are always industrial. The global limits are strict.

When a failed baseline order shrinks or disappears, test original-price supply against the original household plus industrial basket. Do not treat a price increase that removes purchases as a cure. Read shortages.csv, summary.json and iterations.jsonl alongside report.html and best.patch.json. Each iteration keeps the actual market observations in result/markets.json. Diagnostic totals are for the first visible day only. Initial inventory can run down. These tests do not establish continuing trade, affordability or long-term stability.

Run the offline checks with `node --test tools/seed-balance/test/*.test.mjs`. Use normal project scheduling for test runs. Never use personal saves for replay checks.
Run `node tools/seed-balance/offline.mjs <run> <new-report-folder>` to recompute a saved run from the measured order books and check state populations. The full run directory is required. The exported HTML works independently with the adjoining CSV and JSON files.
