# Code map: tools, tests and scenarios

Use the private game folder. Check what is present before selecting a project. Use Node 24 and .NET 8 for native checks.

[Code map](CODE.md) · [Unity](#unity) · [package.json scripts](#packagejson-scripts) · [tools](#tools-one-line-per-script) · [tests](#tests-nodetest) · [scenarios](#scenarios) · [tutorial](#tutorial) · [Where is](#where-is)

## Documentation tools

- [Search the script inventory](tool-inventory.md) by path, symbol, consumer or test across the private checkout, desktop project and Perf. The [drift checker](../runs/Documentation-audit/drift.py) and [tests](../runs/Documentation-audit/test_drift.py) cover script registration. Keep this page and the inventory aligned when tools change.

- [audit.py](../runs/Documentation-audit/audit.py) inventories Markdown routes, skill links and imports from both instruction trees. See the [Documentation audit](../runs/Documentation-audit/README.md) for usage and limits.

## Unity
- `Unity/SaveReaderChecks/check.mjs` verifies legacy quarantine cleanup with `--retired-disease`. `Unity/CityChecks/check.mjs` checks housing by map ID. See [fixtures and commands](../runs/Disease-removal/README.md#reuse).
- `Unity/Assets/Simulation/*` owns native rules and time. [Staple and legacy campaign checks](../runs/Famine-removal/README.md#reuse) exercise NativeChecks --food-balance and --food-migration. [Factory smoke checks](../runs/Simulation09A/README.md) use Unity/NativeChecks/PollutionChecks.cs to compare actual Works production, living standards and monthly pressure. `Unity/Assets/Player/*` runs playback and player integration.
- `Unity/Assets/Simulation/Freight/*` moves goods between states under the [trade design](../reference/trade.md). `PoolPlanner.cs` plans shipments, `TradeBlocks.cs` groups connected states, `Infrastructure.cs` holds space and fees, `Shipments.cs` stores the week's orders and `FlatDispatch.cs` ships them and pays the fees. `Unity/Assets/Simulation/Native/FlatQuotes.cs` prices a possible trade, `ShipmentViews.cs` feeds the screens and `NativeTradersOrders.cs` posts merchants' orders. `Unity/TradeModelChecks/Rules.cs` checks every freight rule.
- `Unity/Assets/Interface/*` contains screens and styling. `Unity/Assets/*.tss` selects the theme when present. `Unity/Assets/RealEarth/*` handles geography, camera and rendering.
- `Unity/Assets/Editor/*` contains editor automation. `Unity/Tools/*` prepares content and `Unity/Parity/*` compares implementations. See `Unity/Parity/EarthPerformance.md` for isolated Chrome and IL2CPP measurements, autosave checks and the two-year growth report.
- For full campaign profiling, open [the player workflow](../workflows/unity-tick-trace.md#whole-player-workflow) and `Unity/MethodProfiler/PLAYER.md`. Use `player_stage.py` and `player_launch.ps1` for new sessions. Use `player_report.py` on a copied capture to read frame intervals, UI waits and method names offline.
- For the [Goods player diagnostic](../runs/Goods-reuse/player/README.md), [stage_goods.py](../runs/Goods-reuse/player/stage_goods.py) stages the scoped Earth workload in a fresh preview. [summarize_goods.py](../runs/Goods-reuse/player/summarize_goods.py) validates a pilot or all 20 comparison runs offline using MethodProfiler helpers.
- `Unity/MethodProfiler/*` stages Standard and Deep method profiling, compares hashes and reads captures offline. See `Unity/MethodProfiler/README.md` in the private checkout for commands, fixtures and schema.
- `Unity/*Checks/*` groups native probes by project. `tests/unity.test.js` runs ClockChecks and EarthChecks during submission. Run `node tools/verify.mjs --native ClockChecks` or substitute an installed project name. The runner prefers its check.mjs driver and otherwise runs the .NET project in Release. Check content and argument requirements first. Use Unity/Handoff/VERIFY.md where available for specialized checks.
- Smoke checks cover timing and geography. Verify affected screens and simulation behavior separately. Browser checks supply reference evidence only.

## package.json scripts
- `npm test` runs `node --test` (every file in `tests/`).
- `npm run harness` runs `node harness/run.js --all` (harness scenarios against golden traces).

## tools/ (one line per script)
### Economic diagnostics (diagnostics and living-tools branches, from game/)
- `observe.mjs` captures a permitted AI year in thread TEMP. `tools/diagnostics/*` shares observation, dataset, economic, monthly loyalty, returns and reference readers. Keep fields, units, fixtures and paired skills aligned with the model.
- `compare.mjs` compares matching datasets by market, buyer, state industry and profession. `explain.mjs` traces current orders, refills, employment, profitability, project decisions, construction progress and finance.
- `invariants.mjs` checks the scenario ledger result and recorded balances. `stress.mjs` selects controlled Node fixtures by economic domain.
- `convergence.mjs` measures deviations from a stated reference. `forecast-audit.mjs` tracks investment cohorts after opening and separates shared earnings.
- `v3-reference.mjs` reads installed definitions, scopes, conditions and literal references for several keys or paths with --compact. Verify the active scope before adopting a rule.
### Data generation (change data files)
- `tools/md2json.js` compares retired design tables with current content using `--check`. It lists differences without failing. Verify active technology grants with `techs-grants.js --check`.
- `tools/map-convert.js` builds nations, states, legs, seas and rivers for `md2json.js`. `TIER_OF` sets technology and `openingLaws` sets 1836 laws on the price branch.
- In tools, `earth-benchmark.mjs` replays navigation for browser traces and Unity/EarthChecks. `earth1836.py` prepares the Real Earth scenario. `earth-atlas.py` builds Earth 1836 directly from GeoJSON. `earth-street.py` exports the Indianapolis block from Blender. See `maps/earth.md`, `tests/earth.test.js` and `tests/earth-atlas.test.js`.
- `tools/map-export.js` writes `data/aurelith/geometry.json` from the map generator; checks E1-E3.
- `tools/pair-select.py` selects Native C#/JS pairs marked supporting from the equivalency map and checks both files exist on the checkout.
- `tools/pair-optimize.py` sends paired files to the Claude API to propose faster C#; it writes review candidates only and never edits the game.
- `tools/aurelith-generator.js.txt` the original map generator source (text, not run).
- `tools/v3-ig-stances.mjs` interest-group law stances from Victoria 3's ideologies into `laws.json` and the test model's copy (`--write`): `v3Stances`, `STEP` (our step to V3 law).
- `tools/v3-enactment-events.mjs` extracts Victoria 3's law-enactment events from the game files to `lon/design/tables/v3_enactment_events.md` and `.json`.
- `tools/methods-gen.js` writes `data/tables/methods.json` and `methodsteps.json` from Victoria 3's own groups, options, recipes, staff and gates (via `v3-pms.mjs`); `--check` prints each building's options, staff, automation break-even wages and every skipped option, writes nothing and exits 1 when a table differs from the build (a hand edit).
- `tools/v3-pms.mjs` reads Victoria 3's buildings, method groups and production methods (with their principle gates and replacements) from the Steam folder (`loadV3`); run with building ids to print them.
- `tools/methods-spec.js` what is ours: building map to Victoria 3, tech table (TECH_MAP, and PM_TECH: our strand tech for one V3 option), worker laws, profession map, buildings V3 lacks. `tools/methods-prev.json` frozen tables of before the rewrite (ids kept or aliased, own rows, capital per level). `tools/methods-legacy.json` rows of buildings with neither (none now; staff baked).
- `tests/blocs.test.js` trade-agreement answer score parts and Power Blocs (form, invite, tariff-free trade, leave, AI desk, old-save union).
- `tests/bureaucracy.test.js` Bureaucracy: produced / used lines, start balance, deficit tax waste, surplus construction, Schools cost and size, Police, Home Affairs, office output, service controls and save migration.
- `tests/health-institution.test.js` the Health System law group and institution: V3 steps, stances and techs, modifiers per level, cap from techs, size over a year, Bureaucracy cost, deaths / food / standard of living / clout hooks, hospitals and sanitation retired, 16-group save restride.
- `tests/government-laws.test.js` the Bureaucracy and Church and State law groups: 19 groups, start steps, layout 4 -> 5 restride, V3 stances, staff gating of Government offices and Universities, pol-str and Authority adds, effect rows.
- `tests/public-supplies.test.js` public buildings bid for and buy their materials, owner pays, shortage penalty on their service; a bid equal to the clearing price is served.
- `tests/schools-institution.test.js` the Schools institution: level range by law, no school buildings, Bureaucracy cost per level, access = rate x size, size over a year, literacy step, AI raises / lowers the level.
- `tests/methods-v3.test.js` every row with `v3pm` matches the V3 files (recipe, staff / 1000); every mapped building has every V3 group not skipped; no Farm Hands.
- `tests/clergy-officers-methods.test.js` Clergymen and Officers (V3 wage weights, strata), Government offices and University on V3 methods (default staff mix, `forbiddenBy` from V3 laws, paper input used with no output), lawMethods moves to the first step no law forbids.
- `tools/construction-data.mjs` patches the construction sector into `methods-legacy.json` (idempotent).
- `tools/construction-tiers.mjs` construction points per level at V3's cost tiers.
- `tools/deficit-check.mjs` runs Aurelith N weeks and lists states short of a good that trade in reach could supply.
- `tools/profile-tick.mjs` tick speed: `trend` (ms per stage, normal weeks and month ends apart, with route and site counts), `hash` (world hash after N weeks, to prove a change bit-identical), `cpu` / `summary` (CPU profile: top self and inclusive time, `--kids`, `--callers`). Skill ledger-profile. For saved Unity traces and cross-runtime comparisons see [performance](../reference/performance.md) and the scripts in unity-tick-trace and runtime-benchmark.
- `tools/publish-list.mjs` plans an update of the Ledger preview artifact (skill ledger-publish).
- `tools/map-check.mjs` checks these map pages against the code: every code file has a line, every named path exists (test `code-map`).
- `tools/map-hook.mjs` Claude Code hook (Write|Edit): flags a written code file that has no map line.
- `tools/techs-grants.js` writes grants and unlock text into `data/tables/techs.json`. `--check` writes nothing.
- `tools/slot-rules.js` land-slot rule; `--write` rewrites slots in `data/aurelith/states.json`.
- `tools/make-test-maps.js` checks shared economy tables with `--check` or writes `maps/testmodel`. `tests/economy-fixture.js` supplies temporary chain and network fixtures.
- `tools/make-tutorials.js` builds `data/tutorial/ch<N>.json` from `tutorial/ch<N>.scenario.json`. Args: chapter numbers.

### Building the 1836 start (change `data/aurelith/start*.json`)
Read `ledger-start-balance` first. At isolated revision e7a589fb the following three commands are absent. Only on a checkout containing them, use `start-balance.mjs` in tools/ to audit, plan, apply or verify. It uses `start-audit.mjs` for orders by buyer and `start-verify.mjs` for laws, jobs, plots, finance and the optional first year.

The underlying seed generation steps follow in dependency order.
1. `tools/warmup.js` warm-up run; writes all `start*.json` and `WARMUP-REPORT.md`. Flags `--years`, `--force`, `--no-write`, `--no-verify`.
2. `tools/start-construction.mjs` construction sector levels in `startBuildings.json`: keeps each nation's sector, gives one with none `--share` of Victoria 3's wanted points (`wantedConstruction`) (`--share`, `--weeks`, `--dry`).
3. `tools/start-chain.mjs` chain industries in `startBuildings.json` and `startNations.json` (`--dry`).
3b. `tools/start-size.mjs` trims each nation's toolworks, then steelworks, to what its start buildings use at full staff (economy of scale counted), placed where used: `sizeRows`, `apportion`, `perLevel` (`--dry`).
4. `tools/start-staff.mjs` staffs chain buildings; edits `startBuildings.json`, `startHouseholds.json` (`--dry`).
4a. `tools/start-shipyards.mjs` adds shipyards sized to the start's clipper users (continent total rounded up, shared to nations, then harbour states, by use), staffed from cottagers: `planShipyards`, `addShipyards`, `clipperUse`; edits `startBuildings.json`, `startHouseholds.json` (`--dry`).
4a. `tools/start-makers.mjs` sizes industries and ports. On the historical price branch `balanceSeed` uses measured orders, projected staple shares, sector growth and upstream inputs before settlement. The earlier held-run command supports `--weeks` and `--dry`.
4a. `tools/start-bureaucracy.mjs` Government offices levels at each capital so produced Bureaucracy is about 1.1 x used, staffed from the capital's cottagers; drops the old school buildings; edits `startBuildings.json`, `startHouseholds.json` of `--target` (default `data/aurelith`; also run on `data/aurelith/rule-start`), may run on a settled start (`--dry`).
4b. `tools/start-universities.mjs` capital universities at V3's start levels by tech tier (`START_UNI`), staffed from the capital's cottagers; edits `startBuildings.json`, `startHouseholds.json` (`--dry`).
5. `tools/start-trim.mjs` scales raw producers by 1/1.5; run once (`--dry`).
5b. `tools/start-refit.mjs` removes start buildings of retired types and retired goods' stocks, moves start buildings to their nation's best start method and sets household cash to 8 weeks of cash income; rerun after a start-tech change (`--dry`).
6. `tools/start-markets.mjs` settles the start's markets on its final buildings and people: prices, stocks, trader goods, routes, lots (`--weeks`, `--dry`). Rerun after any change to start buildings or people.
7. `tools/start-taxes.mjs` raises start tax rates; writes `startNations.json` (`--dry`). Can be rerun alone.
8. `tools/start-settle.mjs` assigns founding estates and workshops, sizes offices for the opening laws (`--plan` previews), runs two years and freezes loans, projects, stocks, incomes and banks through `warmup.js`, then checks reload. Supersedes steps 6–7 (`--weeks`, `--dry`). Always starts from `data/aurelith/rule-start/` once settled. Use `--unsettle` to restore it for steps 1–7.
- `tools/start-guard.mjs` `ruleSetStartOnly`: every start script stops on a settled start (they edit the rule-set start only).
- `tools/start-methods.js` the best start method per nation, shared by the start scripts. `tools/stagea.js` warm-up stage A rules, shared with the scenario tool.

### Development toolkit

Use the active checkout's game folder. Check the script inventory for commands present at the reviewed revision. For a linked checkout set `LON_MAP_DIR` to the absolute Kingdom Simulator docs/ledger/map directory when outside the default layout.

- `context.mjs` (`ledger-context`) uses --brief for cited decisions, entry points, dependencies, tests and diagnostics. Give a source path with `--related` for imports and consumers. Use `--rules --depth full` for all matching decisions.
- `inspect.mjs` reads a save or observation directory, ranks country changes between two inputs or --from and --to weeks by --metric. Reports radicals, employment, wages, needs, ownership, taxes and construction. `diagnostic-brief.test.mjs` checks filters, missing evidence, failure identity and source lines.
- `economy-audit.mjs` (`ledger-economy-audit`) summarizes a completed observation by country and good, including recurring and household fill, unemployment and loss-making industries.
- `money-audit.mjs` (`ledger-money-audit`) reconciles the annual scenario ledger separately for each currency and global gold.
- `supply-chain.mjs` (`ledger-supply-chain`) follows installed methods, secondary outputs, upstream and downstream goods, circular dependencies, full-run rates and seed routes. Use observe and explain for actual orders.
- `coordinate.mjs` (`ledger-coordination`) checks claims, linked branches, paths and direct import overlap relative to the common ancestor.
- `verify.mjs` (`ledger-test`, `ledger-ui-check`, `ledger-data-check`) runs selected or full tests, compares failures with tools/ledger/known-failures.json by runtime, test and exact error digest or an explicit --baseline, or checks schemas, generated methods and technology grants. Tests may write fixtures.
- `tool-benchmark.mjs` checks retrieval by topic and reports character counts, expected paths and timings.
- `coverage.mjs` (`ledger-close-out`) checks command examples against accepted flags, all tool imports, paired skill files and assets, Claude publishing, standing instructions and the map. Review affected consumers with `--changed` or `--base REF` before closing work.
- `tools/ledger/*` shares checkout discovery, dependency traversal, argument parsing, output and the Node test reporter. `ledger-toolkit.test.js` checks the command contracts and maintenance rules.

### Checks and runs (some write files)
- `tools/check-tables.js` loads and checks tables; writes `tables/CHECK-REPORT.md` (`--no-report` skips). `--convert` overwrites data: do not use.
- `tools/scenario.js` runs a scenario. Numeric setters accept `fromPath` and `divideBy`. Exit 0 pass, 1 fail, 2 crash.
- `tools/scenario-keys/*` plug-ins adding keys and checks to the scenario tool, one per package (`p4labour.js`, `p10.js`, `lead.js`...); `registry.js` registers them.
- `tools/logs.js` reads play logs in `lon/v2/logs/`. `--list`, `--nation`, `--series`, `--state`, `--builds --good iron`.
- `tools/serve.js` dev server on port 8790; `POST /log` writes play logs to `lon/v2/logs/<session>/`.
- `tools/full-log.mjs` yearly JSONL log of the real start (`<gameDirFileUrl> <years> <out.jsonl>`; includes the plots' homespun made, sold, revenue); read-only.
- `tools/collapse-timeline.mjs` one continent row a year for N years; read-only.
- `tools/price-triage.mjs` records every order per market for N weeks to JSONL; `price-triage-read.mjs` reads that file.
- `tools/stock-check.mjs` weekly price swings. `tools/who-buys.mjs` shortages by buyer (`--audit [good]`), project returns, opening sales and restocking (`--investment`). `tools/swing-why.mjs` price drivers and `tools/swing-years.mjs` yearly stability. All read-only.
- `tools/rich-map.mjs` in-memory test aid: every slot and deposit rich. Writes nothing.

### Art, music, host check
- `tools/art/make_web.py` web art from masters to `art/` and `art/manifest.json`. `gen_bicons.py`, `gen_pmicons.py` generate icon masters; `add_pm_manifest.py` supports them. `gen_goods.py` painted goods icon masters; `gen_icons.py` painted small UI icons, rail and dock buttons (`ui-nav-<screen>`), interest-group emblems and professions; `vector_icons.py` small vector UI icons to `art/vector/`.
- `tools/music/` how `ui/audio/samples/` was made (`README.md`, `select.py`, `fetch.py`, `process.py`).
- `tools/hostcheck/` the artifact-host check page (`index.html`, `worker.js`, `mod.js`, `mod2.js`, `wmod.js` import-chain probes).

## tests/ (`node:test`)
- `diagnostics-observer.test.js` checks recording against the unchanged world and save. `diagnostics-analysis.test.js` checks economic identities, mutations, cohort tracking, stability and reference parsing.
Run all: `npm test`. Run one: `node --test tests/<file>.test.js`. `tests/fixtures/` holds a tiny map and tables.
- `p1-` to `p11-` (48 files) one group per build phase: p1 market, rationing, production, services; p2 trade, freight, tariffs; p3 banks, bonds, firms, investment; p4 labour and population; p5 budget, politics; p6 research, Verdict; p7 AI; p8 map and start; p9 snapshot, explain, screens, kit; p10 employment, rail lines; p11 autobudget, forecast, levies, set-method.
- `audit-` (5) cross-checks of firms, fiscal, investment, labour, market.
- `collapse-` (4) start closure, deliveries, construction after the start collapse work.
- `depeasant-` (3) peasant pool, labour, laws, investment.
- `invest-` (2) sell-through, a level valued on the method it will run.
- `ui-` (7) layout, icons, planner, state panel, kit, market shortage, depeasant screen.
- `works-` (4) works costs, panel, pause, queue orders; `construction-sector`, `conbar`, `build-plan`, `state-build-room`, `state-site-payment`, `site-queue-order`, `auto-build` (the player's auto-build runs the AI works desk).
- `pm-` (7) production-method groups (`pm-stepgroups`: arbitrary step groups), plates, gate reach, the luxury furniture group, opening, every method's effect in the dropdowns; `tech-unlocks`, `p9-techlayout`.
- `v3-`, `v3way-` (4) V3-style profitability, notifications, rules.
- `hh-above-top` spending above Victoria 3 wealth 25 splits over needs by V3 buy packages.
- `hh-unmakeable-goods` no household demand for goods no nation can make.
- `famine-` (2) famine tab and triage; `price-triage*` (2) triage recorder and reader.
- `saves.test.js`, `review-w2-saves-verdict.test.js` save round trip and migrations.
- `tables.test.js`, `test-maps.test.js`, `slot-rules.test.js` table checks, test maps, slot rule.
- `generated-tables.test.js` runs both generators with `--check`: fails when `methods.json`, `methodsteps.json` or `techs.json` was edited by hand.

- `start-pipeline.test.js`, `warmup-confirm.test.js`, `opening-laws.test.js`, `start-balance.test.mjs`, `start-bonds.test.mjs`, `start-verify.test.mjs` cover the start on branches containing them. At e7a589fb start-balance and start-verify tests are absent. `scenario-tool.test.js` and `harness.test.js` cover the runners.
- `worker-shell.test.js`, `playlog.test.js` worker host and play log.
- Money and firms: `bank-held`, `interbank-merge`, `foreclosure`, `hoard-retie-short`, `minting`, `money-mechanisms`, `fiscal-dues-land-tax`, `full-subsidy`.
- Other single files cover one rule each (`private-ban`, `levels-one-by-one`, `plot-settle`, `free-freight`, `ai-freight`, `music`, `art-pipeline`).

## scenarios/
A scenario file is JSON: map, exact start values, events at given weeks, printed rows, expectations. Format: `ARCHITECTURE.md` s.11 and the `ledger-scenario` skill.
Run: `node tools/scenario.js <name> [--seed N] [--years Y] [--quiet]` (name looks in `scenarios/`).
Groups by prefix (the file name says the phase):
- `p1_`, `p2_`, `p3_` market, trade and bank scenarios (embargo, export ban, bond ceiling, gold, shortage).
- `p4_`, `p4-population_` labour and population (emigrate, famine, migrate).
- `movements.test.js` political movements, Authority, revolution progress, odds lines, society techs.
- `p5_`, `p5-politics_` budget and politics (revolution, treaty, unrest, crisis default).
- `p6_` collapse, early game, events panic, receivership, research, licence.
- `p7a-ai_`, `p7b-ai_` AI behaviour (all-AI years, hegemon, tax orders).
- `p8_` freight, harvest, reserve, start year. `p9_` price and bond ledgers, explain, overlays.
- `p10_` employment (`p10_emp_*`), rules (`p10_rule_*`), rail lines, state works, AI year.
- `rationing_*` (4) the four rationing laws. `grain_shock.json`, `building_setup.json` small examples.

## tutorial/
- `tutorial/ch1.scenario.json` to `ch9.scenario.json` the start state of each tutorial chapter (Aurelith, nation cascoren), scenario format.
- `tools/make-tutorials.js` turns them into `data/tutorial/ch<N>.json`; the UI loads them via `ui/tutorial/runner.js`.

## Where is...
- Regenerate method tables: `node tools/methods-gen.js`, then `node tools/techs-grants.js`.
- Regenerate tutorials: `node tools/make-tutorials.js` (all) or with chapter numbers.
- To rebuild the start, follow `ledger-start-balance` and the 1836 section above.
- Run the dev server: `node tools/serve.js` then open `http://127.0.0.1:8790/`.
- Run a 1-year scenario: `node tools/scenario.js scenarios/<name>.json` (see `ledger-scenario` skill).
- Read play logs: `node tools/logs.js` (newest session) or `--list`.
- Convert or check tables: `node tools/md2json.js --check`, `node tools/check-tables.js`.
- Add a scenario key or ledger check for a package: `tools/scenario-keys/<pkg>.js`.
- Regenerate shared economy test tables: `node tools/make-test-maps.js`.
- Regenerate web art from masters with `python tools/art/make_web.py`. Add `--masters "PATH/TO/assets/masters"` if the masters are outside the default desktop folder.
- Refresh only Construction controls and ornaments with `python tools/art/make_web.py --queue-layers`. This requires an existing `art/manifest.json` and preserves unrelated catalogue entries and files. The approved individual PNGs live under `assets/masters/_original/construction/` in `queue-controls`, `header-buttons`, `header-ornaments-01`, `picker-symbols-01` and `picker-buttons-01`. Contact sheets are excluded.
- Run the harness against golden traces: `npm run harness`; record with `node harness/run.js --scenario <name> --record`.
- Log yearly series of the real start: `node tools/full-log.mjs <gameDirFileUrl> <years> <out.jsonl>`.
- In `tools/earth-opening/*`, history.mjs and generate.mjs import local 1836 population and ownership levels through mapping.csv. test.mjs verifies allocations and override restoration. The check subfolder and report.mjs compare new and reloaded private campaigns. See the folder README.

- `tools/seed-balance/*` and `tools/seed-balance/test/*` provide `seed-balance/cli.mjs`, map inputs, edits, scoring, validation, release checks and tests. See [opening results](../runs/Seed-balance/README.md).
