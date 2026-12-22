# Tool inventory

Search by path, exported name or test. G is the private game at `e7a589fbd072da8434f88b161a765fd2a7697f32`, K is the desktop Kingdom Simulator project, P is [Perf](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/README.md). Paths in each row use its root. [Tools and tests](code-tools-tests.md) describes individual game commands. The contracts below apply to the rows grouped by subsystem.

## Verification and retention

The [documentation audit](../runs/Documentation-audit/README.md#recheck) owns the inventory check. Cover JS, MJS, CJS, Python, PowerShell, CMD, BAT and shell scripts plus guard-ref across K and P and under G tools, harness and Unity. Skip Git internals, node_modules and Python caches. Compiled projects, test suites outside these directories and runtime modules have separate [code maps](CODE.md).

For static checks use Node 24 `node --check FILE`, Python 3.12+ `python -c "import ast,sys,pathlib; ast.parse(pathlib.Path(sys.argv[1]).read_bytes())" FILE`, PowerShell Language.Parser.ParseFile with an empty error array, or Git Bash `bash -n tools/guard-ref` from G. Expect successful parsing. CMD build files require separate Windows build review. Static checks leave runtime behavior, installed dependencies and output correctness open. Follow [clearance](../SETUP.md#unity-integration) before launches.

Reader leads show up to two same-root filename mentions in source or configuration, including adjacent Python imports. Tests sort first. The scan skipped files larger than 1.5 MB. Mentions can be incidental. Review means no unambiguous lead here. Keep every entry until checking both assistants, scheduled jobs, external callers, dynamic loaders, package scripts and saved evidence. Trace actual calls with [dependency guidance](../workflows/ledger-context.md#finding-dependencies). No retirements follow from this list.

## Operating contracts

| Group and status | Inputs and results | Verification and ownership |
|---|---|---|
| G registered commands, ledger and diagnostics, maintained | Checkout paths, Git refs, map text or observation directories to dependency lists, failure digests, weekly quantities and currency balances. Keep currencies separate. | From G run `node tools/coverage.mjs --changed` and `node tools/map-check.mjs`. Expect no errors or missing paths. Register toolkit flags in tools/ledger/common.mjs and diagnostic options in coverage.mjs. See [maintenance](../workflows/ledger-context.md#maintenance) and [close-out](../../../.agents/skills/ledger-close-out/SKILL.md). |
| G native checks, Tools, View adapters and Parity, maintained | Scenarios, saves and reference fixtures to serialized content, ordered fields and comparison assertions. Preserve per-field units, indexes and array lengths from the matching reader. | [Native checks](code-tools-tests.md#unity) require .NET 8. Use the matching project driver and expect passing assertions. Imported adapters take their caller’s arguments. Verify through the consuming project. |
| G MethodProfiler and K Method-profiling, maintained readers | Capture files and workload counts to per-method timing and parity comparisons. Separate deep from standard profiles. | See [method report](../runs/Method-profiling/README.md) for units and expected values and [profiling](../../../.agents/skills/ledger-profile/SKILL.md) for selection. |
| G project tools, mixed | Guard and map tools maintain claims and file coverage. Generators transform source tables to JSON. Browser logs, harness, scenario keys, seed and host checks preserve historical reference behavior. | Use the [command descriptions](code-tools-tests.md#tools-one-line-per-script), named fixtures and [test guidance](../../../.agents/skills/ledger-test/SKILL.md). Generated comparisons should be clean unless the command explicitly reports historical differences. Art and music require original source assets. |
| K assistant automation and Documentation-audit, maintained | Session IDs, STATUS rows, hook JSON, trace files or Markdown trees to gate decisions, notices, timings or CSV paths and issue counts. | [Audit examples](../runs/Documentation-audit/README.md#recheck), [coordination fixtures](../../../.agents/skills/ledger-coordination/GUIDE.md), [trace](../../../.agents/skills/unity-tick-trace/SKILL.md) and [benchmark](../../../.agents/skills/runtime-benchmark/SKILL.md). Expect invalid notices rejected and clean trees to pass. |
| K trade model checks, maintained | Planner states and routes to orders and values, and saved weekly rows to a before and after table. | Follow the [trade evidence](../runs/trade-model/README.md) for commands and expected output. Perf keeps its own older freight and market lab studies. |
| P Earth and Settlement, historical | Week-indexed captures and paired run settings to timing summaries. Keep incomplete runs separate. | See [performance evidence](../reference/performance.md) and [Earth verification](../runs/Earth-104-20pct/README.md#reuse). Reproduce the named counts before comparing timings. |
| K historical packages | Foundry fixture and prototype inputs to world snapshots and model checks. | Retain original package layout and local tests. No current game contract or verified launch. |

## G Harness

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| G | `harness/lib/golden.js` | GOLDEN_DIR, readGolden, writeGolden | `harness/lib/harness.js` |
| G | `harness/lib/harness.js` | runScenario | `tests/harness.test.js`, `harness/run.js` |
| G | `harness/lib/metrics.js` | unemploymentOf, priceIndexOf, priceGapOf | `tests/harness.test.js`, `tests/review-p0.test.js` |
| G | `harness/lib/phase1.js` | createPhase1 | `tools/scenario.js`, `harness/lib/runner.js` |
| G | `harness/lib/probes.js` | PROBES, withProbe | `tests/harness.test.js`, `harness/lib/runner.js` |
| G | `harness/lib/report.js` | evaluateChecks, formatReport | `tests/harness.test.js`, `harness/lib/harness.js` |
| G | `harness/lib/runner.js` | WEEKS_PER_YEAR, traceHash, runSeed | `tests/harness.test.js`, `tests/p9-tutorial.test.js` |
| G | `harness/lib/scenario.js` | GAME_DIR, SCENARIO_DIR, FIXTURE_TABLES | `harness/lib/harness.js` |
| G | `harness/run.js` | main | `package.json`, `harness/lib/harness.js` |

## G MethodProfiler

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| G | `Unity/MethodProfiler/Weaver/check.py` | ProfileAttribute, NoProfileAttribute, Demo | `tests/guard_cases.py` |
| G | `Unity/MethodProfiler/parity.py` | check | Review |
| G | `Unity/MethodProfiler/player_capture.py` | apply frame and UI instrumentation with player_capture.cs.txt | `Unity/MethodProfiler/test_player_capture.py` |
| G | `Unity/MethodProfiler/player_launch.ps1` | tour, manual, panel, orders, empty and PlayerRoot | [Whole player workflow](../workflows/unity-tick-trace.md#whole-player-workflow) |
| G | `Unity/MethodProfiler/player_report.py` | read a saved campaign and export HTML and JSON | `Unity/MethodProfiler/test_player_report.py` |
| G | `Unity/MethodProfiler/player_stage.py` | instrument a fresh campaign preview | `Unity/MethodProfiler/test_player_stage.py` |
| G | `Unity/MethodProfiler/test_player_capture.py` | frame and input capture fixtures | `Unity/MethodProfiler/PLAYER.md` |
| G | `Unity/MethodProfiler/test_player_report.py` | early mounts, incomplete captures and manual method intervals | `Unity/MethodProfiler/PLAYER.md` |
| G | `Unity/MethodProfiler/test_player_stage.py` | driver boundaries and launcher guards | `Unity/MethodProfiler/PLAYER.md` |
| G | `Unity/MethodProfiler/report.py` | rows, ratio, percentile | `Unity/MethodProfiler/test_report.py`, `Unity/MethodProfiler/parity.py` |
| G | `Unity/MethodProfiler/stage.py` | destination, source_fingerprint, driver | `Unity/MethodProfiler/test_stage.py`, `Unity/MethodProfiler/parity.py` |
| G | `Unity/MethodProfiler/test_report.py` | ReportTests | Review |
| G | `Unity/MethodProfiler/test_stage.py` | StageTests | Review |
| G | `Unity/MethodProfiler/test_workloads.py` | Workloads | Review |
| G | `Unity/MethodProfiler/workloads.py` | source_path, inject | `Unity/MethodProfiler/test_stage.py`, `Unity/MethodProfiler/test_workloads.py` |

## G Native checks

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| G | `Unity/AllocationChecks/check.mjs` | compare | via `tools/verify.mjs` --native AllocationChecks |
| G | `Unity/ApprovalChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native ApprovalChecks |
| G | `Unity/AutoBuildChecks/check.mjs` | check, fixture | via `tools/verify.mjs` --native AutoBuildChecks |
| G | `Unity/BankMonthChecks/check.mjs` | sample, ctx, fixture | via `tools/verify.mjs` --native BankMonthChecks |
| G | `Unity/BankOrderChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native BankOrderChecks |
| G | `Unity/BlocDeskChecks/check.mjs` | blocOf, blocLed, checkForm | via `tools/verify.mjs` --native BlocDeskChecks |
| G | `Unity/BlocMonthChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native BlocMonthChecks |
| G | `Unity/BlocOrderChecks/check.mjs` | context, drive | via `tools/verify.mjs` --native BlocOrderChecks |
| G | `Unity/BlockChecks/check.mjs` | test | via `tools/verify.mjs` --native BlockChecks |
| G | `Unity/BondChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native BondChecks |
| G | `Unity/BookBatchChecks/check.mjs` | snapshot, context | via `tools/verify.mjs` --native BookBatchChecks |
| G | `Unity/BreadChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native BreadChecks |
| G | `Unity/BudgetChecks/check.mjs` | dotnet, fixture, compare | via `tools/verify.mjs` --native BudgetChecks |
| G | `Unity/BudgetDeskChecks/check.mjs` | INSTITUTIONS, bureauOf, levelCost | via `tools/verify.mjs` --native BudgetDeskChecks |
| G | `Unity/BudgetViewChecks/check.mjs` | Run BudgetViewChecks | via `tools/verify.mjs` --native BudgetViewChecks |
| G | `Unity/BuildingOrderChecks/check.mjs` | context, drive | via `tools/verify.mjs` --native BuildingOrderChecks |
| G | `Unity/BuildingViewChecks/check.mjs` | Run BuildingViewChecks | via `tools/verify.mjs` --native BuildingViewChecks |
| G | `Unity/BullionChecks/check.mjs` | weekly | via `tools/verify.mjs` --native BullionChecks |
| G | `Unity/CarrierChecks/check.mjs` | setup, drive | via `tools/verify.mjs` --native CarrierChecks |
| G | `Unity/CashChecks/check.mjs` | reference | via `tools/verify.mjs` --native CashChecks |
| G | `Unity/CentralBankChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native CentralBankChecks |
| G | `Unity/CentralDeskChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native CentralDeskChecks |
| G | `Unity/CityChecks/check.mjs` | fixture | via `tools/verify.mjs` --native CityChecks |
| G | `Unity/CivicDeskChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native CivicDeskChecks |
| G | `Unity/CloutChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native CloutChecks |
| G | `Unity/CommandChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native CommandChecks |
| G | `Unity/CommissionChecks/check.mjs` | context, fixture, drive | via `tools/verify.mjs` --native CommissionChecks |
| G | `Unity/ConstructionNeedChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native ConstructionNeedChecks |
| G | `Unity/ConstructionOrderChecks/check.mjs` | dotnet, table, context | via `tools/verify.mjs` --native ConstructionOrderChecks |
| G | `Unity/ConstructionViewChecks/check.mjs` | compare | via `tools/verify.mjs` --native ConstructionViewChecks |
| G | `Unity/ContextViewChecks/check.mjs` | Run ContextViewChecks | via `tools/verify.mjs` --native ContextViewChecks |
| G | `Unity/CrisisDeskChecks/check.mjs` | context, fixture, drive | via `tools/verify.mjs` --native CrisisDeskChecks |
| G | `Unity/DecisionChecks/check.mjs` | ctx | via `tools/verify.mjs` --native DecisionChecks |
| G | `Unity/DefianceChecks/check.mjs` | context, setup, drive | via `tools/verify.mjs` --native DefianceChecks |
| G | `Unity/DemandChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native DemandChecks |
| G | `Unity/DeskRecordChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native DeskRecordChecks |
| G | `Unity/DiplomacyViewChecks/check.mjs` | compare | via `tools/verify.mjs` --native DiplomacyViewChecks |
| G | `Unity/DiplomacyWorldChecks/check.mjs` | --project, --no-build | via `tools/verify.mjs` --native DiplomacyWorldChecks |
| G | `Unity/DiplomaticMonthChecks/check.mjs` | context, setup, drive | via `tools/verify.mjs` --native DiplomaticMonthChecks |
| G | `Unity/DiplomaticOrderChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native DiplomaticOrderChecks |
| G | `Unity/DirectoryChecks/check.mjs` | --no-build, --earth | via `tools/verify.mjs` --native DirectoryChecks |
| G | `Unity/DispatchChecks/check.mjs` | --native, --nologo, --liquid | via `tools/verify.mjs` --native DispatchChecks |
| G | `Unity/DistressChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native DistressChecks |
| G | `Unity/DividendChecks/check.mjs` | --no-build | via `tools/verify.mjs` --native DividendChecks |
| G | `Unity/EarthChecks/Replay/build.ps1` | build | Review |
| G | `Unity/EarthChecks/Replay/movie.py` | movie | Review |
| G | `Unity/EarthChecks/Replay/report.py` | report | Review |
| G | `Unity/EarthChecks/Replay/stress.py` | generate, verify | Review |
| G | `Unity/EarthChecks/activity.mjs` | activity | Review |
| G | `Unity/EarthChecks/climate.py` | compile_tint | Review |
| G | `Unity/EarthChecks/coast.py` | read_shapes, lakes, segments | Review |
| G | `Unity/EarthChecks/elevation.py` | filename, digest, read | `Unity/EarthChecks/private_package.py` |
| G | `Unity/EarthChecks/private_package.py` | read, metadata, index | Review |
| G | `Unity/EarthChecks/shore_preview.py` | shapes, rings, north | Review |
| G | `Unity/EmbassyChecks/check.mjs` | context, setup, drive | via `tools/verify.mjs` --native EmbassyChecks |
| G | `Unity/ExpectationChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native ExpectationChecks |
| G | `Unity/ExperienceChecks/check.mjs` | fixture | via `tools/verify.mjs` --native ExperienceChecks |
| G | `Unity/FirmChecks/check.mjs` | fixture | via `tools/verify.mjs` --native FirmChecks |
| G | `Unity/FirmWorldChecks/check.mjs` | checkShares | via `tools/verify.mjs` --native FirmWorldChecks |
| G | `Unity/FlowChecks/check.mjs` | reference | via `tools/verify.mjs` --native FlowChecks |
| G | `Unity/ForecastChecks/check.mjs` | --project | via `tools/verify.mjs` --native ForecastChecks |
| G | `Unity/GovernmentRefreshChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native GovernmentRefreshChecks |
| G | `Unity/GroupChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native GroupChecks |
| G | `Unity/HarvestChecks/check.mjs` | check | via `tools/verify.mjs` --native HarvestChecks |
| G | `Unity/HostCapacityChecks/check.mjs` | candidates | via `tools/verify.mjs` --native HostCapacityChecks |
| G | `Unity/HouseholdChecks/check.mjs` | Run HouseholdChecks | Review |
| G | `Unity/HouseholdChecks/packages.mjs` | --write | `Unity/HouseholdChecks/check.mjs`, `Unity/Assets/Simulation/Native/NativeHouseholdsPackages.cs` |
| G | `Unity/HouseholdGroupChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native HouseholdGroupChecks |
| G | `Unity/HouseholdPlanChecks/check.mjs` | add | via `tools/verify.mjs` --native HouseholdPlanChecks |
| G | `Unity/HouseholdPriceChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native HouseholdPriceChecks |
| G | `Unity/ImmigrationChecks/check.mjs` | context, fixture | via `tools/verify.mjs` --native ImmigrationChecks |
| G | `Unity/ImportChecks/check.mjs` | fixture | via `tools/verify.mjs` --native ImportChecks |
| G | `Unity/ImpositionChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native ImpositionChecks |
| G | `Unity/IndustrySiteChecks/check.mjs` | diff | via `tools/verify.mjs` --native IndustrySiteChecks |
| G | `Unity/IndustryStaffChecks/check.mjs` | Run IndustryStaffChecks | via `tools/verify.mjs` --native IndustryStaffChecks |
| G | `Unity/IndustryViewChecks/check.mjs` | compare | Review |
| G | `Unity/InnovationChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native InnovationChecks |
| G | `Unity/InputChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native InputChecks |
| G | `Unity/InstitutionChecks/check.mjs` | reload, fixture, dotnet | via `tools/verify.mjs` --native InstitutionChecks |
| G | `Unity/InstitutionOrderChecks/check.mjs` | context, drive, fixture | via `tools/verify.mjs` --native InstitutionOrderChecks |
| G | `Unity/InterfaceChecks/openings.mjs` | openings | `Unity/Parity/all.mjs` |
| G | `Unity/InterfaceChecks/politics.mjs` | politics | Review |
| G | `Unity/InterfaceChecks/tutorial.mjs` | tutorial | Review |
| G | `Unity/InterfaceChecks/verdict.mjs` | verdict | Review |
| G | `Unity/InventoryChecks/check.mjs` | dotnet, expected, checkSearch | via `tools/verify.mjs` --native InventoryChecks |
| G | `Unity/LawDetailChecks/check.mjs` | Run LawDetailChecks | via `tools/verify.mjs` --native LawDetailChecks |
| G | `Unity/LeadershipChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native LeadershipChecks |
| G | `Unity/LicenceChecks/check.mjs` | context, fixture, drive | via `tools/verify.mjs` --native LicenceChecks |
| G | `Unity/LineChecks/check.mjs` | context, stress | via `tools/verify.mjs` --native LineChecks |
| G | `Unity/LoanServiceChecks/check.mjs` | context, check, fixture | via `tools/verify.mjs` --native LoanServiceChecks |
| G | `Unity/MarketChecks/check.mjs` | test | via `tools/verify.mjs` --native MarketChecks |
| G | `Unity/MarketChecks/stocks.mjs` | stockCases | `Unity/MarketChecks/check.mjs` |
| G | `Unity/MatchingChecks/check.mjs` | context, prepare, compare | via `tools/verify.mjs` --native MatchingChecks |
| G | `Unity/MethodGateChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native MethodGateChecks |
| G | `Unity/MigrationLimitChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native MigrationLimitChecks |
| G | `Unity/MigrationPlanChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native MigrationPlanChecks |
| G | `Unity/MixChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native MixChecks |
| G | `Unity/MoneyViewChecks/check.mjs` | Run MoneyViewChecks | via `tools/verify.mjs` --native MoneyViewChecks |
| G | `Unity/MovementChecks/check.mjs` | Run MovementChecks | via `tools/verify.mjs` --native MovementChecks |
| G | `Unity/MovementOrderChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native MovementOrderChecks |
| G | `Unity/NativeAiChecks/check.mjs` | Run NativeAiChecks | via `tools/verify.mjs` --native NativeAiChecks |
| G | `Unity/NativeBankChecks/check.mjs` | compare | via `tools/verify.mjs` --native NativeBankChecks |
| G | `Unity/NativeCandidateChecks/check.mjs` | compare | via `tools/verify.mjs` --native NativeCandidateChecks |
| G | `Unity/NativeChecks/check.mjs` | --weeks, --trace, --reload | via `tools/verify.mjs` --native NativeChecks |
| G | `Unity/NativeChecks/compare.mjs` | compare | `Unity/NativeChecks/compare.test.mjs`, `Unity/NativeChecks/check.mjs` |
| G | `Unity/NativeChecks/compare.test.mjs` | compare.test | `Unity/Parity/native-all.mjs` |
| G | `Unity/NativeClearingChecks/check.mjs` | Run NativeClearingChecks | via `tools/verify.mjs` --native NativeClearingChecks |
| G | `Unity/NativeCurrencyChecks/check.mjs` | Run NativeCurrencyChecks | via `tools/verify.mjs` --native NativeCurrencyChecks |
| G | `Unity/NativeEventChecks/campaign.mjs` | campaign | Review |
| G | `Unity/NativeEventChecks/check.mjs` | Run NativeEventChecks | via `tools/verify.mjs` --native NativeEventChecks |
| G | `Unity/NativeExplanationChecks/check.mjs` | reference | via `tools/verify.mjs` --native NativeExplanationChecks |
| G | `Unity/NativeFreightChecks/check.mjs` | compare | Review |
| G | `Unity/NativeFreightChecks/native_results.py` | records, report | Review |
| G | `Unity/NativeFreightChecks/offline.py` | digest, require, check_control | `Unity/NativeFreightChecks/Check.csproj`, `Unity/NativeFreightChecks/native_results.py` |
| G | `Unity/NativeFreightChecks/outcomes.mjs` | read, measure, record | `Unity/NativeFreightChecks/offline.py` |
| G | `Unity/NativeFreightChecks/reference.mjs` | components, inspect | `Unity/NativeFreightChecks/offline.py` |
| G | `Unity/NativeGovernmentChecks/check.mjs` | Run NativeGovernmentChecks | via `tools/verify.mjs` --native NativeGovernmentChecks |
| G | `Unity/NativeHistoryChecks/check.mjs` | Run NativeHistoryChecks | via `tools/verify.mjs` --native NativeHistoryChecks |
| G | `Unity/NativeInvestmentChecks/check.mjs` | Run NativeInvestmentChecks | via `tools/verify.mjs` --native NativeInvestmentChecks |
| G | `Unity/NativeLabourChecks/check.mjs` | Run NativeLabourChecks | via `tools/verify.mjs` --native NativeLabourChecks |
| G | `Unity/NativeLedgerChecks/check.mjs` | Run NativeLedgerChecks | via `tools/verify.mjs` --native NativeLedgerChecks |
| G | `Unity/NativeMigrationChecks/check.mjs` | --nologo, --overseas | via `tools/verify.mjs` --native NativeMigrationChecks |
| G | `Unity/NativeMoneyChecks/check.mjs` | Run NativeMoneyChecks | via `tools/verify.mjs` --native NativeMoneyChecks |
| G | `Unity/NativeOrderChecks/campaign.mjs` | --network, --reload, --trace | Review |
| G | `Unity/NativeOrderChecks/check.mjs` | Run NativeOrderChecks | via `tools/verify.mjs` --native NativeOrderChecks |
| G | `Unity/NativePathChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native NativePathChecks |
| G | `Unity/NativePeopleChecks/check.mjs` | --no-build, --nologo | via `tools/verify.mjs` --native NativePeopleChecks |
| G | `Unity/NativePoliticsChecks/check.mjs` | Run NativePoliticsChecks | via `tools/verify.mjs` --native NativePoliticsChecks |
| G | `Unity/NativePoliticsChecks/orders.mjs` | orders | `Unity/Parity/native-all.mjs` |
| G | `Unity/NativeProgressChecks/check.mjs` | Run NativeProgressChecks | via `tools/verify.mjs` --native NativeProgressChecks |
| G | `Unity/NativeRelayChecks/check.mjs` | reference | via `tools/verify.mjs` --native NativeRelayChecks |
| G | `Unity/NativeResearchChecks/check.mjs` | Run NativeResearchChecks | via `tools/verify.mjs` --native NativeResearchChecks |
| G | `Unity/NativeRouteChecks/check.mjs` | compare | via `tools/verify.mjs` --native NativeRouteChecks |
| G | `Unity/NativeRouteChecks/rules.mjs` | loadTraders | `Unity/NativeRouteChecks/check.mjs`, `Unity/NativeRelayChecks/check.mjs` |
| G | `Unity/NativeRouteChecks/trade.mjs` | check | Review |
| G | `Unity/NativeServiceChecks/check.mjs` | Run NativeServiceChecks | `Unity/NativeServiceChecks/Program.cs` |
| G | `Unity/NativeSessionChecks/check.mjs` | settle, issue | via `tools/verify.mjs` --native NativeSessionChecks |
| G | `Unity/NativeSessionChecks/panels.mjs` | --interface-check | Review |
| G | `Unity/NativeSessionChecks/queue.mjs` | --source, --session, --measure | Review |
| G | `Unity/NativeSwitchChecks/check.mjs` | Run NativeSwitchChecks | via `tools/verify.mjs` --native NativeSwitchChecks |
| G | `Unity/NativeTreasuryChecks/check.mjs` | Run NativeTreasuryChecks | via `tools/verify.mjs` --native NativeTreasuryChecks |
| G | `Unity/NativeWageChecks/check.mjs` | --no-build | via `tools/verify.mjs` --native NativeWageChecks |
| G | `Unity/NativeWorksChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native NativeWorksChecks |
| G | `Unity/OfferChecks/check.mjs` | dotnet | via `tools/verify.mjs` --native OfferChecks |
| G | `Unity/OfferGraphChecks/check.mjs` | dotnet | via `tools/verify.mjs` --native OfferGraphChecks |
| G | `Unity/OfferGraphChecks/offer-graph.mjs` | offerGraphInputs | `Unity/TransportChecks/check.mjs`, `Unity/OfferGraphChecks/check.mjs` |
| G | `Unity/OrderChecks/check.mjs` | reference | via `tools/verify.mjs` --native OrderChecks |
| G | `Unity/OutcomeChecks/check.mjs` | view | via `tools/verify.mjs` --native OutcomeChecks |
| G | `Unity/OverseasChecks/check.mjs` | context, fixture | via `tools/verify.mjs` --native OverseasChecks |
| G | `Unity/OwnershipOrderChecks/check.mjs` | dotnet, table, context | via `tools/verify.mjs` --native OwnershipOrderChecks |
| G | `Unity/PaymentChecks/check.mjs` | index, payroll, fixture | via `tools/verify.mjs` --native PaymentChecks |
| G | `Unity/PlacementLimitChecks/check.mjs` | dotnet | via `tools/verify.mjs` --native PlacementLimitChecks |
| G | `Unity/PlayerForecastChecks/alerts.mjs` | alerts | `Unity/Parity/native-all.mjs` |
| G | `Unity/PlayerForecastChecks/check.mjs` | Run PlayerForecastChecks | via `tools/verify.mjs` --native PlayerForecastChecks |
| G | `Unity/PlotChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native PlotChecks |
| G | `Unity/PoliticalAiChecks/check.mjs` | Run PoliticalAiChecks | via `tools/verify.mjs` --native PoliticalAiChecks |
| G | `Unity/PoliticalEventChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native PoliticalEventChecks |
| G | `Unity/PoliticalExplanationChecks/check.mjs` | Run PoliticalExplanationChecks | via `tools/verify.mjs` --native PoliticalExplanationChecks |
| G | `Unity/PoliticalMovementChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native PoliticalMovementChecks |
| G | `Unity/PoliticalWindowChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native PoliticalWindowChecks |
| G | `Unity/PopInputChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native PopInputChecks |
| G | `Unity/PopulationNativeChecks/check.mjs` | diff | via `tools/verify.mjs` --native PopulationNativeChecks |
| G | `Unity/PopulationViewChecks/check.mjs` | diff | Review |
| G | `Unity/PriceViewChecks/check.mjs` | add | via `tools/verify.mjs` --native PriceViewChecks |
| G | `Unity/ProfessionChecks/check.mjs` | fixture | via `tools/verify.mjs` --native ProfessionChecks |
| G | `Unity/ProgressChecks/check.mjs` | Run ProgressChecks | via `tools/verify.mjs` --native ProgressChecks |
| G | `Unity/ProgressTextChecks/check.mjs` | --no-launch-profile | via `tools/verify.mjs` --native ProgressTextChecks |
| G | `Unity/ProgressViewsChecks/check.mjs` | Run ProgressViewsChecks | via `tools/verify.mjs` --native ProgressViewsChecks |
| G | `Unity/PublicFinanceChecks/check.mjs` | compare | via `tools/verify.mjs` --native PublicFinanceChecks |
| G | `Unity/PublicServiceChecks/check.mjs` | dotnet, table, fixture | via `tools/verify.mjs` --native PublicServiceChecks |
| G | `Unity/QueuedBuildChecks/check.mjs` | context, setup, drive | via `tools/verify.mjs` --native QueuedBuildChecks |
| G | `Unity/RankChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native RankChecks |
| G | `Unity/RecordChecks/check.mjs` | context | via `tools/verify.mjs` --native RecordChecks |
| G | `Unity/RelayChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native RelayChecks |
| G | `Unity/RepriceChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native RepriceChecks |
| G | `Unity/ResearchCostChecks/check.mjs` | fixture, discover, run | via `tools/verify.mjs` --native ResearchCostChecks |
| G | `Unity/ResearchOrderChecks/check.mjs` | context, drive, fixture | via `tools/verify.mjs` --native ResearchOrderChecks |
| G | `Unity/ResearchPointChecks/check.mjs` | context, setup, drive | via `tools/verify.mjs` --native ResearchPointChecks |
| G | `Unity/ResearchViewChecks/check.mjs` | Run ResearchViewChecks | via `tools/verify.mjs` --native ResearchViewChecks |
| G | `Unity/ReturnChecks/check.mjs` | stress | via `tools/verify.mjs` --native ReturnChecks |
| G | `Unity/ReviewOfferChecks/check.mjs` | reference | via `tools/verify.mjs` --native ReviewOfferChecks |
| G | `Unity/RevolutionChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native RevolutionChecks |
| G | `Unity/RouteCostChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native RouteCostChecks |
| G | `Unity/RouteDemandChecks/check.mjs` | reference | via `tools/verify.mjs` --native RouteDemandChecks |
| G | `Unity/RouteUnitChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native RouteUnitChecks |
| G | `Unity/SaveReaderChecks/check.mjs` | Run SaveReaderChecks | via `tools/verify.mjs` --native SaveReaderChecks |
| G | `Unity/SaveReaderChecks/exports.mjs` | check | `Unity/Parity/native-all.mjs` |
| G | `Unity/SeparationChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native SeparationChecks |
| G | `Unity/ServantChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native ServantChecks |
| G | `Unity/ServiceChecks/check.mjs` | dotnet | via `tools/verify.mjs` --native ServiceChecks |
| G | `Unity/ServiceClearingChecks/check.mjs` | fixture | via `tools/verify.mjs` --native ServiceClearingChecks |
| G | `Unity/SignalChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native SignalChecks |
| G | `Unity/SiteCapacityChecks/check.mjs` | drive, localView, scenario | via `tools/verify.mjs` --native SiteCapacityChecks |
| G | `Unity/SiteChecks/check.mjs` | context, fixture | via `tools/verify.mjs` --native SiteChecks |
| G | `Unity/SocietyViewChecks/check.mjs` | invoke, match | via `tools/verify.mjs` --native SocietyViewChecks |
| G | `Unity/SpoilChecks/check.mjs` | dotnet | via `tools/verify.mjs` --native SpoilChecks |
| G | `Unity/StatusViewChecks/check.mjs` | Run StatusViewChecks | via `tools/verify.mjs` --native StatusViewChecks |
| G | `Unity/StreamChecks/check.mjs` | bits | via `tools/verify.mjs` --native StreamChecks |
| G | `Unity/SwitchCandidateChecks/check.mjs` | solve | via `tools/verify.mjs` --native SwitchCandidateChecks |
| G | `Unity/SwitchFundingChecks/check.mjs` | context, fixture, drive | via `tools/verify.mjs` --native SwitchFundingChecks |
| G | `Unity/TariffChecks/check.mjs` | expiration | via `tools/verify.mjs` --native TariffChecks |
| G | `Unity/TaxChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native TaxChecks |
| G | `Unity/TaxOrderChecks/check.mjs` | dotnet, table, context | via `tools/verify.mjs` --native TaxOrderChecks |
| G | `Unity/TradeDeskChecks/check.mjs` | context, setup, drive | via `tools/verify.mjs` --native TradeDeskChecks |
| G | `Unity/TradeNativeChecks/check.mjs` | Run TradeNativeChecks | via `tools/verify.mjs` --native TradeNativeChecks |
| G | `Unity/TradeOrderChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native TradeOrderChecks |
| G | `Unity/TradeProgressChecks/check.mjs` | match | via `tools/verify.mjs` --native TradeProgressChecks |
| G | `Unity/TraderChecks/check.mjs` | fixture | via `tools/verify.mjs` --native TraderChecks |
| G | `Unity/TraderNativeChecks/check.mjs` | Run TraderNativeChecks | via `tools/verify.mjs` --native TraderNativeChecks |
| G | `Unity/TransactionChecks/check.mjs` | Run TransactionChecks | via `tools/verify.mjs` --native TransactionChecks |
| G | `Unity/TransactionChecks/laws.mjs` | compare | Review |
| G | `Unity/TransactionChecks/services.mjs` | services | `Unity/Parity/native-all.mjs` |
| G | `Unity/TransitChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native TransitChecks |
| G | `Unity/TransportChecks/check.mjs` | dotnet, check | via `tools/verify.mjs` --native TransportChecks |
| G | `Unity/TransportViewChecks/check.mjs` | Run TransportViewChecks | via `tools/verify.mjs` --native TransportViewChecks |
| G | `Unity/VitalChecks/check.mjs` | dotnet, fixture | via `tools/verify.mjs` --native VitalChecks |
| G | `Unity/WageChecks/check.mjs` | exercise | via `tools/verify.mjs` --native WageChecks |
| G | `Unity/WeeklyPathChecks/check.mjs` | check | via `tools/verify.mjs` --native WeeklyPathChecks |
| G | `Unity/WeeklyPopChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native WeeklyPopChecks |
| G | `Unity/WeeklyProgressChecks/check.mjs` | dotnet, table, fixture | via `tools/verify.mjs` --native WeeklyProgressChecks |
| G | `Unity/WeeklyProgressChecks/verdict.mjs` | verdict | Review |
| G | `Unity/WhyTrailChecks/check.mjs` | verifyFed | via `tools/verify.mjs` --native WhyTrailChecks |
| G | `Unity/WhyWalkChecks/check.mjs` | Run WhyWalkChecks | via `tools/verify.mjs` --native WhyWalkChecks |
| G | `Unity/WorksDeskChecks/check.mjs` | compare, fixture, isolated | via `tools/verify.mjs` --native WorksDeskChecks |
| G | `Unity/WorksOrderChecks/check.mjs` | --nologo | via `tools/verify.mjs` --native WorksOrderChecks |
| G | `Unity/WorksPolicyChecks/check.mjs` | dotnet, context, add | via `tools/verify.mjs` --native WorksPolicyChecks |
| G | `Unity/YearDeskChecks/check.mjs` | context, concession, fixture | via `tools/verify.mjs` --native YearDeskChecks |

## G Parity

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| G | `Unity/Parity/all.mjs` | --reload, --orders, --timers | Review |
| G | `Unity/Parity/array-codec.mjs` | floats | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/bank-runs.mjs` | bank runs | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/building-migration.mjs` | add | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/campaign-week.mjs` | --network, --reload, --legacy | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/campaigns.mjs` | context | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/candidates.mjs` | candidates | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/capacity.mjs` | capacity | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/check.mjs` | emit, dotnet | `Unity/Parity/all.mjs`, `Unity/Parity/native-all.mjs` |
| G | `Unity/Parity/content.mjs` | --simulation-only, --interface-check | `Unity/Parity/all.mjs`, `Unity/Parity/native-all.mjs` |
| G | `Unity/Parity/currency-orders.mjs` | add | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/currency.mjs` | currency | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/earth-pair.ps1` | Test, Read | Review |
| G | `Unity/Parity/earth-worker.mjs` | candidates | `Unity/Parity/earth-pair.ps1` |
| G | `Unity/Parity/earth_audit.py` | inventory | Review |
| G | `Unity/Parity/earth_score.py` | month_end, browser_stage, growth | `Unity/Parity/test_earth_score.py`, `Unity/Parity/earth-pair.ps1` |
| G | `Unity/Parity/earth_trace.py` | finish, unique, put | `Unity/MethodProfiler/test_stage.py`, `Unity/MethodProfiler/stage.py` |
| G | `Unity/Parity/emigration.mjs` | emigration | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/floors.mjs` | --no-launch-profile | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/household-migration.mjs` | reference | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/law-effects.mjs` | law effects | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/leaders.mjs` | leaders | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/month-close.mjs` | month close | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/native-all.mjs` | suite | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/owners.mjs` | add | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/panels.mjs` | --input-type | `Unity/Parity/all.mjs`, `Unity/Parity/native-all.mjs` |
| G | `Unity/Parity/player-saves.mjs` | waitForWeek, read, compare | Review |
| G | `Unity/Parity/political-orders.mjs` | test | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/population-totals.mjs` | population totals | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/production.mjs` | production | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/projects.mjs` | projects | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/quotes.mjs` | quotes | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/reopen-levels.mjs` | context | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/save-migration.mjs` | add, oldLaw | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/site-migration.mjs` | add | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/staff-migration.mjs` | compare, check | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/staffing.mjs` | --nologo | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/test_earth_score.py` | Comparisons | Review |
| G | `Unity/Parity/trade-migration.mjs` | seed, fixture | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/treasury-orders.mjs` | add | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/treasury.mjs` | treasury | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/turmoil-migration.mjs` | add | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/wealth-migration.mjs` | add | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/weekly-buildings.mjs` | packBuildings | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/weekly-ledger.mjs` | fixture, overseas | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/weekly-mood.mjs` | makeWorld, prepared, add | `Unity/Parity/all.mjs` |
| G | `Unity/Parity/weekly.mjs` | settle, check | `Unity/Parity/all.mjs` |

## G Project tools

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| G | `tools/check-tables.js` | renderReport | Review |
| G | `tools/collapse-timeline.mjs` | row | Review |
| G | `tools/construction-data.mjs` | edit, putRows | Review |
| G | `tools/construction-tiers.mjs` | --dry | Review |
| G | `tools/deficit-check.mjs` | scan | Review |
| G | `tools/earth-atlas.py` | detail, read, save | `data/earth1836/manifest.json` |
| G | `tools/earth-benchmark.mjs` | stats, gaps | Review |
| G | `tools/earth-street.py` | face, prism, box | `Unity/Assets/RealEarth/Indianapolis.cs` |
| G | `tools/earth1836.py` | split | Review |
| G | `tools/full-log.mjs` | week, snapshot | Review |
| G | `tools/guard-acl.ps1` | guard acl | `tools/guard.py` |
| G | `tools/guard-ref` | guard ref | `tests/guard_cases.py`, `tools/guard.py` |
| G | `tools/guard-results.mjs` | results | `tools/guard.py` |
| G | `tools/guard.py` | require, run, git | `tests/guard_cases.py`, `tools/guard-ref` |
| G | `tools/logs.js` | LOG_ROOT, parseLines, readSession | `tests/playlog.test.js`, `worker/playlog.js` |
| G | `tools/make-test-maps.js` | writeIfChanged, writeSource | `tests/test-maps.test.js`, `maps/testmodel/laws.json` |
| G | `tools/make-tutorials.js` | CHAPTERS, TUTORIAL_DIR, OUT_DIR | `tests/p9-tutorial.test.js`, `tools/guard.py` |
| G | `tools/map-check.mjs` | DEFAULT_MAP_DIR, checkMap | `tests/code-map.test.js`, `tools/guard.py` |
| G | `tools/map-convert.js` | SEA_ZONES, ringWeeks, PASS_ROAD | `tests/earth.test.js`, `tests/p8-map.test.js` |
| G | `tools/map-export.js` | EXPORT_DEFAULTS, generatorSource, runGenerator | `tests/p8-map.test.js`, `tools/md2json.js` |
| G | `tools/map-hook.mjs` | map hook | Review |
| G | `tools/md2json.js` | DEFAULTS, parseMarkdown, splitRow | `tests/tables.test.js`, `tests/money-mechanisms.test.js` |
| G | `tools/methods-gen.js` | W0, RAW_OUTPUT, RAW_BUILDINGS | `tests/blocs.test.js`, `tests/pm-groups.test.js` |
| G | `tools/methods-spec.js` | BUILDING_MAP, OWN, EXTRA_TECHNIQUES | `tests/methods-v3.test.js`, `core/scale.js` |
| G | `tools/pair-optimize.py` | build_user, read, main | Review |
| G | `tools/pair-select.py` | is_generated, main | Review |
| G | `tools/price-triage-read.mjs` | parse, swingOf, decompose | `tests/price-triage-read.test.js` |
| G | `tools/price-triage.mjs` | runTriage | `tests/price-triage.test.js` |
| G | `tools/profile-tick.mjs` | makeSim, bench, trend | `tools/coverage.mjs` |
| G | `tools/publish-list.mjs` | --game, --listing, --requests | `tools/coverage.mjs` |
| G | `tools/rich-map.mjs` | richMap, RAW, boostRaw | `tools/full-log.mjs`, `tools/collapse-timeline.mjs` |
| G | `tools/scenario.js` | AGE_IDS, TAX_IDS, BAND_IDS | `tools/stagea.js`, `tools/warmup.js` |
| G | `tools/serve.js` | LOG_ROOT, LOG_FILES, LOG_FILE_MAX | `tests/playlog.test.js`, `tests/worker-shell.test.js` |
| G | `tools/slot-rules.js` | ARABLE_PER_M, LAND, GRAZE | `tests/p8-map.test.js`, `tests/slot-rules.test.js` |
| G | `tools/stagea.js` | STAGE_A, topUpPools, stageAInit | `tests/warmup-confirm.test.js`, `tests/p10-owner-rules.test.js` |
| G | `tools/stock-check.mjs` | stock check | Review |
| G | `tools/swing-why.mjs` | swing why | Review |
| G | `tools/swing-years.mjs` | swing years | Review |
| G | `tools/techs-grants.js` | MANUAL, grantsOf, textOf | `tests/generated-tables.test.js`, `tools/guard.py` |
| G | `tools/v3-enactment-events.mjs` | tokenize, parse, flat | Review |
| G | `tools/v3-ig-stances.mjs` | IG_V3, STEP, v3Stances | Review |
| G | `tools/v3-pms.mjs` | V3_DIR, loadV3, recipeText | `tests/methods-v3.test.js`, `tests/hh-above-top.test.js` |
| G | `tools/warmup.js` | WARM, limitOf, seedPeople | `tests/p8-start.test.js`, `tests/audit-fiscal.test.js` |
| G | `tools/who-buys.mjs` | summary, audit, auditYear | Review |

## G Registered commands

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| G | `tools/compare.mjs` | --metric, --good | `tools/coverage.mjs` |
| G | `tools/context.mjs` | termsFor, matches, index | `tests/ledger-toolkit.test.js`, `tests/diagnostic-brief.test.mjs` |
| G | `tools/convergence.mjs` | --metric, --good, --target | `tools/coverage.mjs` |
| G | `tools/coordinate.mjs` | intersections, overview | `tests/ledger-toolkit.test.js`, `tools/coverage.mjs` |
| G | `tools/coverage.mjs` | guides, impact, affected | `tests/ledger-toolkit.test.js`, `tools/guard.py` |
| G | `tools/diagnostics/observe.mjs` | profiles, order, observer | Review |
| G | `tools/economy-audit.mjs` | summarize | `tests/ledger-toolkit.test.js`, `tools/coverage.mjs` |
| G | `tools/explain.mjs` | --dataset | `tests/diagnostic-brief.test.mjs`, `tools/coverage.mjs` |
| G | `tools/forecast-audit.mjs` | --window, --nation | Review |
| G | `tools/inspect.mjs` | --report, --nation, --state | `tools/context.mjs` |
| G | `tools/invariants.mjs` | --all | `tools/coverage.mjs` |
| G | `tools/money-audit.mjs` | reconcile | `tests/ledger-toolkit.test.js`, `tools/coverage.mjs` |
| G | `tools/observe.mjs` | --scenario, --profile, --seed | `tools/coverage.mjs` |
| G | `tools/stress.mjs` | --all-fixtures, --test, --test-reporter | Review |
| G | `tools/supply-chain.mjs` | network, trace | `tests/ledger-toolkit.test.js`, `tools/coverage.mjs` |
| G | `tools/tool-benchmark.mjs` | tasks | `tests/ledger-toolkit.test.js`, `tools/context.mjs` |
| G | `tools/v3-reference.mjs` | --root | `tools/context.mjs`, `tools/coverage.mjs` |
| G | `tools/verify.mjs` | selectTests, compareTests, classify | `tests/unity.test.js`, `tests/ledger-toolkit.test.js` |

## G Seed

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| G | `tools/start-bureaucracy.mjs` | RATIO | Review |
| G | `tools/start-chain.mjs` | farmsFor, atLeastFarm | `tools/start-size.mjs`, `tools/start-trim.mjs` |
| G | `tools/start-construction.mjs` | --share, --weeks, --dry | `tools/warmup.js`, `tools/start-chain.mjs` |
| G | `tools/start-guard.mjs` | RULE_START, settledWeeks, ruleSetStartOnly | `tools/start-size.mjs`, `tools/start-trim.mjs` |
| G | `tools/start-makers.mjs` | measure, flows, makerOf | `tools/start-settle.mjs`, `tools/start-construction.mjs` |
| G | `tools/start-markets.mjs` | --weeks, --dry | `tools/start-refit.mjs`, `tools/start-makers.mjs` |
| G | `tools/start-methods.js` | techsOf, startMethodOf, stateTechs | `tools/warmup.js`, `tools/start-chain.mjs` |
| G | `tools/start-refit.mjs` | --dry | Review |
| G | `tools/start-settle.mjs` | --weeks, --dry, --out | `core/state.js`, `tools/guard.py` |
| G | `tools/start-shipyards.mjs` | shares, clipperUse, planShipyards | `tests/start-shipyards.test.js`, `tools/start-makers.mjs` |
| G | `tools/start-size.mjs` | SIZED, perLevel, eosStart | `tests/start-size.test.js`, `tests/start-shipyards.test.js` |
| G | `tools/start-staff.mjs` | --dry | `tools/start-size.mjs`, `tools/start-trim.mjs` |
| G | `tools/start-taxes.mjs` | measure, write | Review |
| G | `tools/start-trim.mjs` | --dry | `tools/start-refit.mjs` |
| G | `tools/start-universities.mjs` | START_UNI | `tools/start-bureaucracy.mjs` |

## G Tools

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| G | `Unity/Tools/alert-metadata.mjs` | alert metadata | `Unity/Assets/Simulation/Native/AlertViews.Metadata.cs` |
| G | `Unity/Tools/campaign-preview.mjs` | --campaign-preview | Review |
| G | `Unity/Tools/content.mjs` | fiscalWeekly, sayAlerts, recoveryText | `Unity/Tools/native-release.mjs`, `Unity/Tools/campaign-preview.mjs` |
| G | `Unity/Tools/context-content.mjs` | packageContext, SECTORS, STATUS_FILTERS | `Unity/Tools/content.mjs` |
| G | `Unity/Tools/inventory-adapter.mjs` | injectInventory | `Unity/Tools/routes-adapter.mjs`, `Unity/InventoryChecks/check.mjs` |
| G | `Unity/Tools/month-adapter.mjs` | monthAdapters, desktop | `Unity/Tools/content.mjs` |
| G | `Unity/Tools/native-data.mjs` | nativeParameters, orderedValue, writeNativeData | `Unity/Tools/content.mjs`, `Unity/WhyWalkChecks/check.mjs` |
| G | `Unity/Tools/native-release.mjs` | checkFiles, requireFile, checkContent | `Unity/Assets/Editor/DesktopBuild.cs` |
| G | `Unity/Tools/routes-adapter.mjs` | desktopTraders, quoteTrade, markSeller | `Unity/Tools/content.mjs` |
| G | `Unity/Tools/save-adapter.mjs` | saveAdapter, openEnvelope | `Unity/Tools/content.mjs` |
| G | `Unity/Tools/save-content.mjs` | saveContent | `Unity/Tools/content.mjs` |
| G | `Unity/Tools/settlement.mjs` | receipt, start, resumeLoad | `Unity/Parity/panels.mjs`, `Unity/Tools/content.mjs` |
| G | `Unity/Tools/status-content.mjs` | packageStatus, TM_COLORS, treemap | `Unity/Tools/content.mjs` |
| G | `Unity/Tools/tutorial-content.mjs` | packageTutorial | `Unity/Tools/content.mjs` |
| G | `Unity/Tools/week.mjs` | packBuildings, prepare, productionInputs | `Unity/Tools/content.mjs`, `Unity/Tools/settlement.mjs` |

## G View adapters

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| G | `Unity/Tools/views/approval.mjs` | approvalNative | `Unity/Tools/month-adapter.mjs`, `Unity/ApprovalChecks/check.mjs` |
| G | `Unity/Tools/views/array-shape.mjs` | arrayShape | `Unity/Tools/content.mjs`, `Unity/Tools/save-adapter.mjs` |
| G | `Unity/Tools/views/auto-build.mjs` | fillGovernmentNative | `Unity/AutoBuildChecks/check.mjs`, `Unity/Tools/views/investment.mjs` |
| G | `Unity/Tools/views/bank-month.mjs` | bankMonthInputs, applyBankMonth | `Unity/Tools/views/finance.mjs`, `Unity/BankMonthChecks/check.mjs` |
| G | `Unity/Tools/views/bank-orders.mjs` | bankOrders | `Unity/BankOrderChecks/check.mjs`, `Unity/Tools/views/opening-orders.mjs` |
| G | `Unity/Tools/views/bank-runs.mjs` | runInputs, applyRuns | `Unity/Tools/views/finance.mjs` |
| G | `Unity/Tools/views/bloc-desk.mjs` | blocDesk | `Unity/Tools/views/desks.mjs`, `Unity/BlocDeskChecks/check.mjs` |
| G | `Unity/Tools/views/bloc-month.mjs` | blocMonth | `Unity/Tools/month-adapter.mjs`, `Unity/BlocMonthChecks/check.mjs` |
| G | `Unity/Tools/views/bloc-orders.mjs` | blocOrders | `Unity/BlocOrderChecks/check.mjs`, `Unity/Tools/views/opening-orders.mjs` |
| G | `Unity/Tools/views/blocks.mjs` | blocksInputs, applyBlocks | `Unity/BlockChecks/check.mjs`, `Unity/Tools/routes-adapter.mjs` |
| G | `Unity/Tools/views/bonds.mjs` | bondInputs, applyBonds, bondMonthInputs | `Unity/BondChecks/check.mjs`, `Unity/Tools/views/finance.mjs` |
| G | `Unity/Tools/views/book-batch.mjs` | bookInputs, applyBook | `Unity/BookBatchChecks/check.mjs`, `Unity/Tools/views/goods-clearing.mjs` |
| G | `Unity/Tools/views/bread.mjs` | breadFlagsNative, unrestNative | `Unity/BreadChecks/check.mjs`, `Unity/Tools/month-adapter.mjs` |
| G | `Unity/Tools/views/budget-desk.mjs` | trackBudget, budgetOrders | `Unity/BudgetDeskChecks/check.mjs`, `Unity/Tools/views/treasury-desk.mjs` |
| G | `Unity/Tools/views/budget-lines.mjs` | budgetLineInputs, applyBudgetLines | `Unity/Tools/content.mjs`, `Unity/LineChecks/check.mjs` |
| G | `Unity/Tools/views/budget-ui.mjs` | recordBudget, budgetUI | `Unity/Tools/settlement.mjs`, `Unity/InterfaceChecks/openings.mjs` |
| G | `Unity/Tools/views/budgets.mjs` | budgetInputs, applyBudgets | `Unity/BudgetChecks/check.mjs`, `Unity/Tools/views/clearing.mjs` |
| G | `Unity/Tools/views/building-migration.mjs` | buildingMigrationInputs, applyBuildingMigration | `Unity/Tools/views/legacy-save.mjs` |
| G | `Unity/Tools/views/building-orders.mjs` | buildingOrders | `Unity/BuildingOrderChecks/check.mjs`, `Unity/Tools/views/opening-orders.mjs` |
| G | `Unity/Tools/views/buildings.mjs` | methodInputs | `Unity/Tools/settlement.mjs`, `Unity/ForecastChecks/check.mjs` |
| G | `Unity/Tools/views/bullion.mjs` | bullionInputs, applyBullion | `Unity/BullionChecks/check.mjs`, `Unity/Tools/views/finance.mjs` |
| G | `Unity/Tools/views/campaign-verdict.mjs` | campaignVerdict | `Unity/Tools/views/weekly-progress.mjs`, `Unity/WeeklyProgressChecks/verdict.mjs` |
| G | `Unity/Tools/views/capacity.mjs` | capacityInputs, applyCapacity | Review |
| G | `Unity/Tools/views/carrier-needs.mjs` | carrierNeeds | `Unity/CarrierChecks/check.mjs`, `Unity/Tools/views/public-works.mjs` |
| G | `Unity/Tools/views/cash.mjs` | cashInputs, applyCash | `Unity/CashChecks/check.mjs`, `Unity/Tools/routes-adapter.mjs` |
| G | `Unity/Tools/views/central-bank.mjs` | centralBankInputs, applyCentralBank | `Unity/Tools/views/finance.mjs`, `Unity/CentralBankChecks/check.mjs` |
| G | `Unity/Tools/views/central-desk.mjs` | centralDesk | `Unity/Tools/views/desks.mjs`, `Unity/CentralDeskChecks/check.mjs` |
| G | `Unity/Tools/views/checkpoint.mjs` | checkpoint | `Unity/Tools/settlement.mjs` |
| G | `Unity/Tools/views/city.mjs` | cityInputs, applyCity | `Unity/CityChecks/check.mjs`, `Unity/Tools/views/monthly-population.mjs` |
| G | `Unity/Tools/views/civic-desk.mjs` | civicDesk | `Unity/Tools/views/desks.mjs`, `Unity/CivicDeskChecks/check.mjs` |
| G | `Unity/Tools/views/clearing.mjs` | clearMarkets | `Unity/Tools/week.mjs` |
| G | `Unity/Tools/views/clout.mjs` | cloutNative | `Unity/CloutChecks/check.mjs`, `Unity/Tools/month-adapter.mjs` |
| G | `Unity/Tools/views/commission.mjs` | commission | `Unity/CommissionChecks/check.mjs`, `Unity/Tools/views/weekly-progress.mjs` |
| G | `Unity/Tools/views/construction-need.mjs` | constructionNeed | `Unity/Tools/views/public-works.mjs`, `Unity/ConstructionNeedChecks/check.mjs` |
| G | `Unity/Tools/views/construction-orders.mjs` | constructionOrders | `Unity/Tools/views/opening-orders.mjs`, `Unity/ConstructionOrderChecks/check.mjs` |
| G | `Unity/Tools/views/construction.mjs` | trends, recordWork, construction | `Unity/Tools/settlement.mjs`, `Unity/Tools/views/hud-details.mjs` |
| G | `Unity/Tools/views/context-menu.mjs` | contextMenu | `Unity/Tools/settlement.mjs`, `Unity/ContextViewChecks/check.mjs` |
| G | `Unity/Tools/views/crisis-desk.mjs` | crisisDesk | `Unity/Tools/views/desks.mjs`, `Unity/CrisisDeskChecks/check.mjs` |
| G | `Unity/Tools/views/currency-orders.mjs` | currencyOrders | `Unity/Tools/views/opening-orders.mjs` |
| G | `Unity/Tools/views/currency.mjs` | currencyInputs, applyCurrency | `Unity/Tools/views/finance.mjs` |
| G | `Unity/Tools/views/debt.mjs` | recordBankEvents, recordCredit, debt | `Unity/Tools/settlement.mjs`, `Unity/Tools/views/budget-ui.mjs` |
| G | `Unity/Tools/views/decisions.mjs` | decisionInputs, encodeDecisions, decodeDecisions | `Unity/Tools/week.mjs`, `Unity/DecisionChecks/check.mjs` |
| G | `Unity/Tools/views/defiance.mjs` | defiance | `Unity/Tools/month-adapter.mjs`, `Unity/DefianceChecks/check.mjs` |
| G | `Unity/Tools/views/demands.mjs` | demandsNative | `Unity/DemandChecks/check.mjs`, `Unity/Tools/month-adapter.mjs` |
| G | `Unity/Tools/views/desk-records.mjs` | deskRecordInputs, applyDeskRecords | `Unity/Tools/views/desks.mjs`, `Unity/DeskRecordChecks/check.mjs` |
| G | `Unity/Tools/views/desks.mjs` | desks | `Unity/Tools/week.mjs` |
| G | `Unity/Tools/views/diplomacy.mjs` | recordMoves, diplomacy | `Unity/Tools/settlement.mjs`, `Unity/DiplomacyViewChecks/check.mjs` |
| G | `Unity/Tools/views/diplomatic-month.mjs` | diplomaticMonth | `Unity/EmbassyChecks/check.mjs`, `Unity/Tools/month-adapter.mjs` |
| G | `Unity/Tools/views/diplomatic-orders.mjs` | diplomaticOrders | `Unity/Tools/views/opening-orders.mjs`, `Unity/DiplomaticOrderChecks/check.mjs` |
| G | `Unity/Tools/views/dispatch.mjs` | dispatchInputs, applyDispatch | `Unity/DispatchChecks/check.mjs`, `Unity/Tools/views/clearing.mjs` |
| G | `Unity/Tools/views/distress.mjs` | distressInputs, applyDistress | `Unity/DistressChecks/check.mjs`, `Unity/MigrationLimitChecks/check.mjs` |
| G | `Unity/Tools/views/embassies.mjs` | embassies | `Unity/EmbassyChecks/check.mjs`, `Unity/Tools/month-adapter.mjs` |
| G | `Unity/Tools/views/emigration.mjs` | emigration | `Unity/Tools/views/monthly-population.mjs` |
| G | `Unity/Tools/views/event-triggers.mjs` | eventTriggers | `Unity/WeeklyProgressChecks/check.mjs`, `Unity/Tools/views/weekly-progress.mjs` |
| G | `Unity/Tools/views/events.mjs` | presentAlerts, recordEvents, eventStatus | `Unity/Tools/settlement.mjs` |
| G | `Unity/Tools/views/expectations.mjs` | expectationInputs, applyExpectations | `Unity/Tools/week.mjs`, `Unity/ExpectationChecks/check.mjs` |
| G | `Unity/Tools/views/experience.mjs` | experienceInputs, experience | `Unity/Tools/month-adapter.mjs`, `Unity/ExperienceChecks/check.mjs` |
| G | `Unity/Tools/views/finance.mjs` | finance | `Unity/Tools/week.mjs` |
| G | `Unity/Tools/views/firms.mjs` | firmsWeekly | `Unity/FirmChecks/check.mjs`, `Unity/Tools/views/finance.mjs` |
| G | `Unity/Tools/views/floors.mjs` | floorInputs, applyFloors | Review |
| G | `Unity/Tools/views/flows.mjs` | flowInputs, applyFlows | `Unity/FlowChecks/check.mjs`, `Unity/Tools/routes-adapter.mjs` |
| G | `Unity/Tools/views/goods-clearing.mjs` | dependencies, clearGoods | `Unity/Tools/views/clearing.mjs` |
| G | `Unity/Tools/views/goods-ledger.mjs` | goodsBegin, goodsEnd | `Unity/Tools/views/weekly-ledger.mjs` |
| G | `Unity/Tools/views/government-refresh.mjs` | governmentRefresh | `Unity/Tools/week.mjs`, `Unity/Tools/month-adapter.mjs` |
| G | `Unity/Tools/views/group-leaders.mjs` | groupLeaders | `Unity/Parity/leaders.mjs`, `Unity/Tools/month-adapter.mjs` |
| G | `Unity/Tools/views/groups.mjs` | groupInputs, applyGroups | `Unity/Tools/week.mjs`, `Unity/GroupChecks/check.mjs` |
| G | `Unity/Tools/views/host-capacity.mjs` | hostCapacity | `Unity/Tools/month-adapter.mjs`, `Unity/HostCapacityChecks/check.mjs` |
| G | `Unity/Tools/views/household-mix.mjs` | householdMix | `Unity/Tools/week.mjs`, `Unity/MixChecks/check.mjs` |
| G | `Unity/Tools/views/household-outcome.mjs` | householdOutcomeInputs, applyHouseholdOutcome | `Unity/Tools/week.mjs` |
| G | `Unity/Tools/views/hud-details.mjs` | hudDetails | `Unity/Tools/settlement.mjs` |
| G | `Unity/Tools/views/immigration.mjs` | immigrationInputs, applyImmigration | `Unity/ImmigrationChecks/check.mjs`, `Unity/Tools/views/monthly-population.mjs` |
| G | `Unity/Tools/views/import-needs.mjs` | importInputs, applyImportNeeds | `Unity/ImportChecks/check.mjs`, `Unity/Tools/routes-adapter.mjs` |
| G | `Unity/Tools/views/impositions.mjs` | impositions | `Unity/Tools/month-adapter.mjs`, `Unity/ImpositionChecks/check.mjs` |
| G | `Unity/Tools/views/industry-ui.mjs` | directoryFacts, recordIndustry, industryObserver | `Unity/Tools/settlement.mjs`, `Unity/DirectoryChecks/check.mjs` |
| G | `Unity/Tools/views/innovation.mjs` | innovationInputs, monthlySources, applyInnovation | `Unity/Tools/month-adapter.mjs`, `Unity/InnovationChecks/check.mjs` |
| G | `Unity/Tools/views/institution-orders.mjs` | institutionOrders | `Unity/Tools/views/opening-orders.mjs`, `Unity/InstitutionOrderChecks/check.mjs` |
| G | `Unity/Tools/views/institutions.mjs` | institutionPacket, applyGrowth | `Unity/Tools/settlement.mjs`, `Unity/InstitutionChecks/check.mjs` |
| G | `Unity/Tools/views/interface.mjs` | recordJournal, recordNotes, tradeRecords | `Unity/Tools/settlement.mjs`, `Unity/Tools/views/trade.mjs` |
| G | `Unity/Tools/views/inventory.mjs` | inventoryInputs, readInventory | `Unity/Tools/week.mjs`, `Unity/Tools/views/offers.mjs` |
| G | `Unity/Tools/views/investment.mjs` | investmentDays | `Unity/Tools/week.mjs` |
| G | `Unity/Tools/views/labour-records.mjs` | labourRecordInputs, applyLabourRecords | `Unity/Tools/week.mjs`, `Unity/RecordChecks/check.mjs` |
| G | `Unity/Tools/views/law-campaigns.mjs` | payPolitics, promises, campaigns | `Unity/Parity/campaigns.mjs`, `Unity/Tools/month-adapter.mjs` |
| G | `Unity/Tools/views/law-effects.mjs` | lawEffects | Review |
| G | `Unity/Tools/views/laws.mjs` | laws | Review |
| G | `Unity/Tools/views/leadership.mjs` | leadershipInputs, applySetup, applyLeadership | `Unity/Tools/views/desks.mjs`, `Unity/LeadershipChecks/check.mjs` |
| G | `Unity/Tools/views/legacy-save.mjs` | earlyUpgrades, lateUpgrades | `Unity/Tools/save-adapter.mjs` |
| G | `Unity/Tools/views/licences.mjs` | licences | `Unity/LicenceChecks/check.mjs`, `Unity/Tools/month-adapter.mjs` |
| G | `Unity/Tools/views/loan-service.mjs` | loanService | `Unity/Tools/views/finance.mjs`, `Unity/LoanServiceChecks/check.mjs` |
| G | `Unity/Tools/views/market-ui.mjs` | marketUI | `Unity/Tools/settlement.mjs` |
| G | `Unity/Tools/views/matching.mjs` | matchingInputs, applyMatching | `Unity/Tools/week.mjs`, `Unity/MatchingChecks/check.mjs` |
| G | `Unity/Tools/views/method-gates.mjs` | methodGates | `Unity/Tools/month-adapter.mjs`, `Unity/MethodGateChecks/check.mjs` |
| G | `Unity/Tools/views/migration-limits.mjs` | migrationLimitInputs, applyMigrationLimits | `Unity/MigrationLimitChecks/check.mjs`, `Unity/Tools/views/monthly-population.mjs` |
| G | `Unity/Tools/views/migration-plans.mjs` | migrationPlans | `Unity/MigrationPlanChecks/check.mjs`, `Unity/Tools/views/monthly-population.mjs` |
| G | `Unity/Tools/views/money-ledger.mjs` | moneyBegin, moneyEnd | `Unity/Tools/views/weekly-ledger.mjs` |
| G | `Unity/Tools/views/monthly-population.mjs` | population | `Unity/Tools/week.mjs` |
| G | `Unity/Tools/views/movement-orders.mjs` | movementOrders | `Unity/MovementOrderChecks/check.mjs`, `Unity/Tools/views/opening-orders.mjs` |
| G | `Unity/Tools/views/offers.mjs` | offerInputs | `Unity/Tools/week.mjs` |
| G | `Unity/Tools/views/opening-orders.mjs` | openingKinds, dispatchOpening | `Unity/Tools/week.mjs`, `Unity/Tools/settlement.mjs` |
| G | `Unity/Tools/views/overseas.mjs` | overseasInputs, applyOverseas | `Unity/Tools/week.mjs`, `Unity/OverseasChecks/check.mjs` |
| G | `Unity/Tools/views/owner-planning.mjs` | poolIncome, compact, rankCandidates | `Unity/Parity/owners.mjs`, `Unity/Tools/month-adapter.mjs` |
| G | `Unity/Tools/views/ownership-orders.mjs` | ownershipOrders | `Unity/OwnershipOrderChecks/check.mjs`, `Unity/Tools/views/opening-orders.mjs` |
| G | `Unity/Tools/views/payments.mjs` | paymentInputs, applyPayments | `Unity/Tools/week.mjs`, `Unity/PaymentChecks/check.mjs` |
| G | `Unity/Tools/views/placement-limits.mjs` | placementLimits | `Unity/Tools/month-adapter.mjs`, `Unity/PlacementLimitChecks/check.mjs` |
| G | `Unity/Tools/views/plots.mjs` | plotInputs, applyPlots | `Unity/Tools/week.mjs`, `Unity/PlotChecks/check.mjs` |
| G | `Unity/Tools/views/political-effects.mjs` | politicalEffects | `Unity/Parity/month-close.mjs`, `Unity/Tools/month-adapter.mjs` |
| G | `Unity/Tools/views/political-events.mjs` | politicalEvents | `Unity/Tools/month-adapter.mjs`, `Unity/PoliticalEventChecks/check.mjs` |
| G | `Unity/Tools/views/political-history.mjs` | politicalHistory | `Unity/Parity/month-close.mjs`, `Unity/Tools/month-adapter.mjs` |
| G | `Unity/Tools/views/political-movements.mjs` | politicalMovements | `Unity/Tools/month-adapter.mjs`, `Unity/PoliticalMovementChecks/check.mjs` |
| G | `Unity/Tools/views/political-orders.mjs` | politicalOrders | `Unity/Tools/views/opening-orders.mjs` |
| G | `Unity/Tools/views/political-windows.mjs` | politicalWindows | `Unity/Tools/month-adapter.mjs`, `Unity/PoliticalWindowChecks/check.mjs` |
| G | `Unity/Tools/views/pop-inputs.mjs` | populationInputs | `Unity/PopInputChecks/check.mjs`, `Unity/Tools/views/monthly-population.mjs` |
| G | `Unity/Tools/views/population-totals.mjs` | totalInputs, applyTotals | `Unity/Tools/views/monthly-population.mjs` |
| G | `Unity/Tools/views/population.mjs` | populationReport | `Unity/Tools/settlement.mjs`, `Unity/IndustryViewChecks/check.mjs` |
| G | `Unity/Tools/views/power-ranks.mjs` | rankInputs, applyRanks | `Unity/RankChecks/check.mjs`, `Unity/Tools/month-adapter.mjs` |
| G | `Unity/Tools/views/private-quotes.mjs` | banksFor, quoteOwner | `Unity/Parity/quotes.mjs`, `Unity/Tools/month-adapter.mjs` |
| G | `Unity/Tools/views/professions.mjs` | professionInputs, applyProfessions | `Unity/ProfessionChecks/check.mjs`, `Unity/Tools/views/monthly-population.mjs` |
| G | `Unity/Tools/views/public-services.mjs` | publicServices | `Unity/PublicServiceChecks/check.mjs`, `Unity/Tools/views/weekly-progress.mjs` |
| G | `Unity/Tools/views/public-works.mjs` | projects | `Unity/Parity/projects.mjs`, `Unity/Tools/views/desks.mjs` |
| G | `Unity/Tools/views/queued-builds.mjs` | queuedBuilds | `Unity/Tools/views/clearing.mjs`, `Unity/Tools/views/investment.mjs` |
| G | `Unity/Tools/views/relay.mjs` | relayGraph, relayInputs, readOffers | `Unity/Tools/week.mjs`, `Unity/RelayChecks/check.mjs` |
| G | `Unity/Tools/views/reopen-levels.mjs` | reopenLevels | Review |
| G | `Unity/Tools/views/reprice.mjs` | reprice | `Unity/RepriceChecks/check.mjs`, `Unity/Tools/routes-adapter.mjs` |
| G | `Unity/Tools/views/research-costs.mjs` | researchCosts | `Unity/Tools/month-adapter.mjs`, `Unity/ResearchCostChecks/check.mjs` |
| G | `Unity/Tools/views/research-orders.mjs` | researchOrders | `Unity/ResearchOrderChecks/check.mjs`, `Unity/Tools/views/opening-orders.mjs` |
| G | `Unity/Tools/views/research-points.mjs` | beginPoints, spendPoints | `Unity/Tools/month-adapter.mjs`, `Unity/ResearchPointChecks/check.mjs` |
| G | `Unity/Tools/views/research.mjs` | research | `Unity/Tools/settlement.mjs`, `Unity/ResearchViewChecks/check.mjs` |
| G | `Unity/Tools/views/returns.mjs` | recordProfits, updatePipeline | `Unity/Tools/views/investment.mjs` |
| G | `Unity/Tools/views/review-offers.mjs` | nativeReview | `Unity/Tools/routes-adapter.mjs`, `Unity/ReviewOfferChecks/check.mjs` |
| G | `Unity/Tools/views/revolutions.mjs` | revolutions | `Unity/Tools/month-adapter.mjs`, `Unity/RevolutionChecks/check.mjs` |
| G | `Unity/Tools/views/route-demand.mjs` | shipmentInputs, applyShipments, routeDemandInputs | `Unity/Tools/routes-adapter.mjs`, `Unity/RouteDemandChecks/check.mjs` |
| G | `Unity/Tools/views/route-orders.mjs` | routeOrderInputs, applyRouteOrders | `Unity/OrderChecks/check.mjs`, `Unity/Tools/routes-adapter.mjs` |
| G | `Unity/Tools/views/save-migration.mjs` | migrationInputs, applyMigration | Review |
| G | `Unity/Tools/views/separation.mjs` | separationInputs, applySeparation | `Unity/Tools/week.mjs`, `Unity/SeparationChecks/check.mjs` |
| G | `Unity/Tools/views/servants.mjs` | servantInputs, applyServants | `Unity/Tools/week.mjs`, `Unity/ServantChecks/check.mjs` |
| G | `Unity/Tools/views/service-clearing.mjs` | serviceClearing | `Unity/Tools/views/clearing.mjs`, `Unity/ServiceClearingChecks/check.mjs` |
| G | `Unity/Tools/views/shipment-ledger.mjs` | shipmentBegin, shipmentEnd | `Unity/Tools/views/weekly-ledger.mjs` |
| G | `Unity/Tools/views/signals.mjs` | signalInputs, applySignals | `Unity/Tools/week.mjs`, `Unity/SignalChecks/check.mjs` |
| G | `Unity/Tools/views/site-capacity.mjs` | siteCapacity | `Unity/Tools/month-adapter.mjs`, `Unity/SiteCapacityChecks/check.mjs` |
| G | `Unity/Tools/views/site-migration.mjs` | siteMigrationInputs, applySiteMigration | Review |
| G | `Unity/Tools/views/sites.mjs` | siteInputs, applySites | `Unity/SiteChecks/check.mjs`, `Unity/Tools/views/investment.mjs` |
| G | `Unity/Tools/views/society-ui.mjs` | society | `Unity/Tools/views/laws.mjs`, `Unity/Tools/views/interface.mjs` |
| G | `Unity/Tools/views/spoil.mjs` | spoilInputs, applySpoil | `Unity/SpoilChecks/check.mjs` |
| G | `Unity/Tools/views/staff-migration.mjs` | staffMigration | Review |
| G | `Unity/Tools/views/staffing.mjs` | staffingInputs, applyStaffing | `Unity/Tools/views/staff-migration.mjs` |
| G | `Unity/Tools/views/status-ui.mjs` | statusUI | `Unity/Tools/settlement.mjs` |
| G | `Unity/Tools/views/switch-candidates.mjs` | nativeSwitchCandidates | `Unity/Tools/month-adapter.mjs`, `Unity/SwitchCandidateChecks/check.mjs` |
| G | `Unity/Tools/views/switch-funding.mjs` | switchFunding | `Unity/Tools/month-adapter.mjs`, `Unity/SwitchFundingChecks/check.mjs` |
| G | `Unity/Tools/views/tariffs.mjs` | tariffInputs, applyTariffs | `Unity/Tools/week.mjs`, `Unity/TariffChecks/check.mjs` |
| G | `Unity/Tools/views/tax-orders.mjs` | taxOrders | `Unity/TaxOrderChecks/check.mjs`, `Unity/Tools/views/opening-orders.mjs` |
| G | `Unity/Tools/views/taxes.mjs` | taxInputs, applyTaxes | `Unity/Tools/content.mjs`, `Unity/TaxChecks/check.mjs` |
| G | `Unity/Tools/views/trade-desk.mjs` | tradeDesk | `Unity/Tools/views/desks.mjs`, `Unity/TradeDeskChecks/check.mjs` |
| G | `Unity/Tools/views/trade-migration.mjs` | tradeMigrationInputs, applyTradeMigration | `Unity/Tools/views/legacy-save.mjs` |
| G | `Unity/Tools/views/trade-month.mjs` | tradeMonth | `Unity/Tools/week.mjs`, `Unity/Parity/month-close.mjs` |
| G | `Unity/Tools/views/trade-orders.mjs` | tradeOrders | `Unity/TradeOrderChecks/check.mjs`, `Unity/Tools/views/opening-orders.mjs` |
| G | `Unity/Tools/views/trade.mjs` | trade | Review |
| G | `Unity/Tools/views/trader-settlement.mjs` | traderSpoilInputs, applyTraderSpoil, traderSettlementInputs | `Unity/TraderChecks/check.mjs`, `Unity/Tools/views/clearing.mjs` |
| G | `Unity/Tools/views/transit.mjs` | transitInputs, applyTransit | `Unity/Tools/week.mjs`, `Unity/TransitChecks/check.mjs` |
| G | `Unity/Tools/views/transport-ui.mjs` | recordOverseas, transport | `Unity/Tools/views/interface.mjs`, `Unity/TransportViewChecks/check.mjs` |
| G | `Unity/Tools/views/transport.mjs` | transportInputs | `Unity/Tools/views/offers.mjs`, `Unity/TransportChecks/check.mjs` |
| G | `Unity/Tools/views/treasury-desk.mjs` | treasuryDesk | `Unity/Parity/treasury.mjs`, `Unity/Tools/views/desks.mjs` |
| G | `Unity/Tools/views/treasury-orders.mjs` | treasuryOrders | `Unity/Tools/views/opening-orders.mjs` |
| G | `Unity/Tools/views/turmoil-migration.mjs` | turmoilInputs, applyTurmoil | `Unity/Tools/views/legacy-save.mjs` |
| G | `Unity/Tools/views/tutorial-view.mjs` | tutorialView | `Unity/Tools/settlement.mjs`, `Unity/InterfaceChecks/tutorial.mjs` |
| G | `Unity/Tools/views/verdict.mjs` | recordVerdict, verdict | Review |
| G | `Unity/Tools/views/vital.mjs` | vitalInputs, applyVital | `Unity/VitalChecks/check.mjs`, `Unity/Tools/views/monthly-population.mjs` |
| G | `Unity/Tools/views/wages.mjs` | wageInputs, applyWages | `Unity/Tools/week.mjs`, `Unity/WageChecks/check.mjs` |
| G | `Unity/Tools/views/watch-details.mjs` | watchDetails | `Unity/Tools/views/hud-details.mjs` |
| G | `Unity/Tools/views/wealth-migration.mjs` | wealthMigrationInputs, applyWealthMigration | Review |
| G | `Unity/Tools/views/weekly-buildings.mjs` | weeklyBuildingInputs, applyWeeklyBuildings | Review |
| G | `Unity/Tools/views/weekly-ledger.mjs` | ledgerOpening, ledgerClosing | Review |
| G | `Unity/Tools/views/weekly-mood.mjs` | moodInputs, applyMood | Review |
| G | `Unity/Tools/views/weekly-paths.mjs` | weeklyPaths | `Unity/WeeklyPathChecks/check.mjs`, `Unity/Tools/views/weekly-progress.mjs` |
| G | `Unity/Tools/views/weekly-pop.mjs` | weeklyPop | `Unity/Tools/week.mjs`, `Unity/WeeklyPopChecks/check.mjs` |
| G | `Unity/Tools/views/weekly-progress.mjs` | weeklyProgress | `Unity/Tools/views/investment.mjs`, `Unity/WeeklyProgressChecks/check.mjs` |
| G | `Unity/Tools/views/workforce.mjs` | recordWorkforce, workforce | `Unity/Tools/settlement.mjs`, `Unity/InterfaceChecks/openings.mjs` |
| G | `Unity/Tools/views/works-desk.mjs` | worksDesk | `Unity/Tools/views/desks.mjs`, `Unity/WorksDeskChecks/check.mjs` |
| G | `Unity/Tools/views/works-orders.mjs` | orders | `Unity/Tools/views/desks.mjs`, `Unity/WorksOrderChecks/check.mjs` |
| G | `Unity/Tools/views/works-policies.mjs` | worksPolicies | `Unity/WorksPolicyChecks/check.mjs`, `Unity/Tools/views/opening-orders.mjs` |
| G | `Unity/Tools/views/year-desk.mjs` | yearDesk | `Unity/Tools/views/desks.mjs`, `Unity/YearDeskChecks/check.mjs` |

## G art

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| G | `tools/art/add_pm_manifest.py` | add pm manifest | Review |
| G | `tools/art/gen_bicons.py` | make_ref, run | Review |
| G | `tools/art/gen_goods.py` | make_ref, prompt, run | Review |
| G | `tools/art/gen_icons.py` | ref_path, make_ref, dest | Review |
| G | `tools/art/gen_pmicons.py` | make_ref, run | `tools/art/add_pm_manifest.py` |
| G | `tools/art/make_web.py` | sizes, sha256_file, sha256_bytes | `tests/art-pipeline.test.js`, `art/manifest.json` |
| G | `tools/art/vector_icons.py` | lin, rad, P | `ui/kit/icons.js` |

## G diagnostics

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| G | `tools/diagnostics/analysis.mjs` | balance, violations, totals | `tests/diagnostics-analysis.test.js`, `tools/compare.mjs` |
| G | `tools/diagnostics/io.mjs` | schema, digest, optionsFor | `tests/diagnostic-brief.test.mjs`, `tests/diagnostics-analysis.test.js` |
| G | `tools/diagnostics/references.mjs` | definitions, search | `tests/diagnostic-brief.test.mjs`, `tests/diagnostics-analysis.test.js` |
| G | `tools/diagnostics/returns.mjs` | forecasts, errors | Review |
| G | `tools/diagnostics/snapshot.mjs` | snapshot, units, summarize | `tests/diagnostic-brief.test.mjs`, `tools/inspect.mjs` |

## G hostcheck

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| G | `tools/hostcheck/mod.js` | MOD_ID, add | `tools/hostcheck/wmod.js`, `tools/hostcheck/worker.js` |
| G | `tools/hostcheck/mod2.js` | inner | `tools/hostcheck/mod.js`, `tools/hostcheck/index.html` |
| G | `tools/hostcheck/wmod.js` | wmod | `tools/hostcheck/index.html` |
| G | `tools/hostcheck/worker.js` | worker | `tests/worker-shell.test.js`, `worker/host.js` |

## G ledger

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| G | `tools/ledger/common.mjs` | game, map, workspace | `tests/ledger-toolkit.test.js`, `tools/verify.mjs` |
| G | `tools/ledger/reporter.mjs` | report | `tools/verify.mjs` |

## G music

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| G | `tools/music/fetch.py` | get | Review |
| G | `tools/music/process.py` | f0, drum_f0, midi_of | Review |
| G | `tools/music/select.py` | select | Review |

## G scenario-keys

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| G | `tools/scenario-keys/lead.js` | lead | `tools/scenario.js` |
| G | `tools/scenario-keys/p10.js` | p10pin, p10wealth, p10plot | `tools/scenario.js` |
| G | `tools/scenario-keys/p10rail.js` | p10rail | `tools/scenario.js` |
| G | `tools/scenario-keys/p4labour.js` | setHeads | `tools/scenario.js` |
| G | `tools/scenario-keys/p4pop.js` | sp | `tools/scenario.js` |
| G | `tools/scenario-keys/p5budget.js` | p5budget | `tools/scenario.js` |
| G | `tools/scenario-keys/p5politics.js` | toolCtx, fixArr, setGroups | `tools/scenario.js` |
| G | `tools/scenario-keys/p6paths.js` | p6paths | `tools/scenario.js` |
| G | `tools/scenario-keys/p6research.js` | p6research | `tools/scenario.js` |
| G | `tools/scenario-keys/p7.js` | p7 | `tools/scenario.js` |
| G | `tools/scenario-keys/p8.js` | legBetween, tradedCells | `tools/scenario.js` |
| G | `tools/scenario-keys/p9.js` | explainPath, pricesPath | `tools/scenario.js` |
| G | `tools/scenario-keys/registry.js` | PLUGINS, registerScenarioKeys, pluginKeys | `ui/screens.js`, `tools/scenario.js` |

## K Assistant automation

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| K | `.agents/skills/ledger-coordination/scripts/simulation_notice.py` | main | Review |
| K | `.agents/skills/ledger-coordination/scripts/unity_base.py` | git, commit, contains | Review |
| K | `.agents/skills/runtime-benchmark/scripts/compare_runs.py` | read, report | Review |
| K | `.agents/skills/unity-tick-trace/scripts/trace_totals.py` | parse | Review |
| K | `.claude/hooks/ledger_done_gate.py` | norm, log, sid_of | `.codex/test_archive_check.py`, `.claude/settings.local.json` |
| K | `.claude/skills/ledger-coordination/scripts/simulation_notice.py` | main | Review |
| K | `.claude/skills/ledger-coordination/scripts/unity_base.py` | git, commit, contains | Review |
| K | `.claude/skills/runtime-benchmark/scripts/compare_runs.py` | read, report | Review |
| K | `.claude/skills/unity-tick-trace/scripts/trace_totals.py` | parse | Review |
| K | `.codex/archive_check.py` | closure_problem, report_problem, handoff_stop | `.codex/test_archive_check.py`, `.codex/hooks.json` |
| K | `.codex/test_archive_check.py` | Reporting, Evidence, UiCompletion | Review |

## K Documentation-audit

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| K | `docs/ledger/runs/Unity-integrator/session_start.py` | SessionStart instructions | `.codex/hooks.json`, Perf `.codex/hooks.json` |
| K | `docs/ledger/runs/Documentation-audit/audit.py` | documents, lines, anchors | `.codex/test_archive_check.py`, `docs/ledger/runs/Documentation-audit/test_audit.py` |
| K | `docs/ledger/runs/Documentation-audit/drift.py` | rows, files, duplicates | `docs/ledger/runs/Documentation-audit/test_drift.py` |
| K | `docs/ledger/runs/Documentation-audit/test_audit.py` | AuditTests | Review |
| K | `docs/ledger/runs/Documentation-audit/test_drift.py` | DriftTests | Review |

## K Historical packages

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| K | `Foundry_Region_Handoff/fixtures/world.js` | world | `Foundry_Region_Handoff/tests/run_tests.js`, `Foundry_Region_Handoff/reference/make_world.py` |
| K | `Foundry_Region_Handoff/lib/canonical.js` | canonical | Review |
| K | `Foundry_Region_Handoff/reference/make_world.py` | country, world | `Foundry_Region_Handoff/fixtures/world.js` |
| K | `Foundry_Region_Handoff/reference/region.py` | canonical, digest, tdiv | Review |
| K | `Foundry_Region_Handoff/tests/run_tests.js` | sim, test, firstDiff | Review |
| K | `Foundry_Valley_Handoff/lib/canonical.js` | canonical | Review |
| K | `Foundry_Valley_Handoff/reference/valley_game.py` | canonical, digest, Rejected | Review |
| K | `Foundry_Valley_Handoff/tests/run_tests.js` | sim, test, firstDiff | Review |
| K | `prototypes/stock-equilibrium/dbg.mjs` | dbg | Review |
| K | `prototypes/stock-equilibrium/dbg2.mjs` | dbg2 | Review |
| K | `prototypes/stock-equilibrium/psweep.mjs` | psweep | Review |
| K | `prototypes/stock-equilibrium/run.js` | RECOMMENDED, ARM_SETS, suite | `prototypes/stock-equilibrium/test/model.test.js`, `prototypes/stock-equilibrium/test/posted.test.js` |
| K | `prototypes/stock-equilibrium/src/linear.js` | matrix, stability, elasticities | `prototypes/stock-equilibrium/test/model.test.js`, `prototypes/stock-equilibrium/sweep.js` |
| K | `prototypes/stock-equilibrium/src/metrics.js` | supportedStaff, metrics, oscillation | `prototypes/stock-equilibrium/test/model.test.js`, `prototypes/stock-equilibrium/run.js` |
| K | `prototypes/stock-equilibrium/src/model.js` | ARMS, DEFAULTS, World | `prototypes/stock-equilibrium/run.js`, `prototypes/stock-equilibrium/src/posted.js` |
| K | `prototypes/stock-equilibrium/src/posted.js` | POSTED, PostedWorld | `prototypes/stock-equilibrium/src/model.js`, `prototypes/stock-equilibrium/src/worlds.js` |
| K | `prototypes/stock-equilibrium/src/worlds.js` | rng, WORLDS, warm | `prototypes/stock-equilibrium/test/model.test.js`, `prototypes/stock-equilibrium/test/posted.test.js` |
| K | `prototypes/stock-equilibrium/studies.js` | chart | Review |
| K | `prototypes/stock-equilibrium/sweep.js` | sweep | Review |
| K | `prototypes/stock-equilibrium/tables.js` | cell | Review |
| K | `prototypes/stock-equilibrium/test/model.test.js` | --test | Review |
| K | `prototypes/stock-equilibrium/test/posted.test.js` | posted.test | Review |

## K Method-profiling

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| K | `docs/ledger/runs/Method-profiling/report.py` | rows, ratio, percentile | Review |

## K trade-model

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| K | `docs/ledger/runs/Route-search/collect.py` | FOLDER OUT | `docs/ledger/runs/Route-search/README.md` |
| K | `docs/ledger/runs/Route-search/player_summary.py` | saved player weeks | `docs/ledger/runs/Route-search/README.md` |
| K | `docs/ledger/runs/Route-search/summary.py` | saved replay timings | `docs/ledger/runs/Route-search/README.md` |
| K | `docs/ledger/runs/trade-model/counterexamples.py` | cell, route | `docs/ledger/runs/trade-model/reference.py` |
| K | `docs/ledger/runs/trade-model/networks.py` | world, run | `docs/ledger/runs/trade-model/vectors.py` |
| K | `docs/ledger/runs/trade-model/output_sweep.py` | NETWORKS, one, shared, many | `docs/ledger/runs/trade-model/README.md` |
| K | `docs/ledger/runs/trade-model/real-earth/summary.py` | saved weekly rows | `docs/ledger/runs/trade-model/README.md` |
| K | `docs/ledger/runs/trade-model/reference.py` | plan, release, size, value | `docs/ledger/runs/trade-model/vectors.py` |
| K | `docs/ledger/runs/trade-model/same.py` | convert | `docs/ledger/runs/trade-model/vectors.py` |
| K | `docs/ledger/runs/trade-model/trade_model.py` | World | `docs/ledger/runs/trade-model/vectors.py` |
| K | `docs/ledger/runs/trade-model/vectors.py` | OUTPUT | `docs/ledger/runs/trade-model/README.md` |

## P Earth-104-20pct

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| P | `Earth-104-20pct/archive_alloc.py` | sha, validate, archive | `Earth-104-20pct/verify.py` |
| P | `Earth-104-20pct/archive_trial.py` | read, sha, require | `Earth-104-20pct/verify.py` |
| P | `Earth-104-20pct/fastprofile/fast.py` | write, prepare, run | Review |
| P | `Earth-104-20pct/goalpairs/run.ps1` | Read, Test | Review |
| P | `Earth-104-20pct/goalpairs/score.py` | require, read, validate | `Earth-104-20pct/goalpairs/run.ps1` |
| P | `Earth-104-20pct/report.py` | rows, ratio, percentile | `Earth-104-20pct/verify.py` |
| P | `Earth-104-20pct/v2/late.py` | check, read, records | `Earth-104-20pct/verify.py`, `Earth-104-20pct/archive_alloc.py` |
| P | `Earth-104-20pct/v2/light.py` | finish, unique, put | Review |
| P | `Earth-104-20pct/v2/light/light.py` | finish, unique, put | Review |
| P | `Earth-104-20pct/v2/light/light_report.py` | require, number, loadcheck | Review |
| P | `Earth-104-20pct/v2/light/single.ps1` | Test, Read | `Earth-104-20pct/v2/light/light_report.py` |
| P | `Earth-104-20pct/v2/light_report.py` | require, number, loadcheck | Review |
| P | `Earth-104-20pct/v2/single.ps1` | Test, Read | `Earth-104-20pct/v2/light_report.py` |
| P | `Earth-104-20pct/v3/v3stage.py` | adapted | Review |
| P | `Earth-104-20pct/v6/v6stage.py` | adapted | Review |
| P | `Earth-104-20pct/verify.py` | require, rows, read_json | `Earth-104-20pct/archive_alloc.py` |

## P Freight evidence

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| P | `Freight evidence/Market lab/cases.js` | item, small, rand | `Freight evidence/Market lab/probe.py` |
| P | `Freight evidence/Market lab/clearing.js` | check, valid, carrier | `Freight evidence/Market lab/lab.html`, `Freight evidence/Market lab/probe.py` |
| P | `Freight evidence/Market lab/engine.js` | check, nonneg, clear | `Freight evidence/Market lab/lab.html`, `Freight evidence/Market lab/probe.py` |
| P | `Freight evidence/Market lab/gpu_trade/bench.py` | hashbytes, seedbook, snapshot | `Freight evidence/Market lab/gpu_trade/repeat.py`, `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/gpu_trade/bounds.py` | certify, upper, feasible_score | `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/gpu_trade/build.cmd` | build | `Freight evidence/Market lab/gpu_trade/bench.py`, `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/gpu_trade/cache.py` | Cache | `Freight evidence/Market lab/gpu_trade/bench.py`, `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/gpu_trade/campaigns.py` | histories | `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/gpu_trade/canonical.py` | Screen, vectors, screen | `Freight evidence/Market lab/gpu_trade/settle.py`, `Freight evidence/Market lab/gpu_trade/preview.py` |
| P | `Freight evidence/Market lab/gpu_trade/components.py` | components, dirty, test | `Freight evidence/Market lab/gpu_trade/bench.py`, `Freight evidence/Market lab/gpu_trade/cache.py` |
| P | `Freight evidence/Market lab/gpu_trade/convergence.py` | evaluate, oracle, validate | `Freight evidence/Market lab/gpu_trade/bench.py`, `Freight evidence/Market lab/gpu_trade/shared.py` |
| P | `Freight evidence/Market lab/gpu_trade/cpu.py` | prepare, propose | `Freight evidence/Market lab/gpu_trade/gpu.py`, `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/gpu_trade/dispatch.py` | cpu, run | `Freight evidence/Market lab/gpu_trade/bench.py`, `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/gpu_trade/export_books.js` | freeze, read | `Freight evidence/Market lab/gpu_trade/fixtures.py`, `Freight evidence/Market lab/gpu_trade/campaigns.py` |
| P | `Freight evidence/Market lab/gpu_trade/fixtures.py` | snapshots, custom | `Freight evidence/Market lab/gpu_trade/campaigns.py`, `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/gpu_trade/gpu.py` | Device | `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/gpu_trade/graph.py` | Q, nonneg, Graph | `Freight evidence/Market lab/gpu_trade/bounds.py`, `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/gpu_trade/ledger.py` | digest, stage, Transaction | `Freight evidence/Market lab/gpu_trade/settle.py`, `Freight evidence/Market lab/gpu_trade/preview.py` |
| P | `Freight evidence/Market lab/gpu_trade/preview.py` | week, fractional | `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/gpu_trade/reference.py` | best | `Freight evidence/Market lab/gpu_trade/settle.py`, `Freight evidence/Market lab/gpu_trade/preview.py` |
| P | `Freight evidence/Market lab/gpu_trade/repeat.py` | main | `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/gpu_trade/report.py` | require, rows, check | `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/gpu_trade/schema.py` | money, count, compile_book | `Freight evidence/Market lab/gpu_trade/settle.py`, `Freight evidence/Market lab/gpu_trade/preview.py` |
| P | `Freight evidence/Market lab/gpu_trade/seal.py` | seal | `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/gpu_trade/settle.py` | settle | `Freight evidence/Market lab/gpu_trade/campaigns.py`, `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/gpu_trade/shared.py` | merge, test_shared | `Freight evidence/Market lab/gpu_trade/bench.py`, `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/gpu_trade/tests/test_bounds.py` | control, expect_bad, run | `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/gpu_trade/tests/test_preview.py` | test | `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/gpu_trade/tests/test_week.py` | reject, run | `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/gpu_trade/warm.py` | compatible | `Freight evidence/Market lab/gpu_trade/cache.py`, `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/matrix.py` | market, greedy, repair | `Freight evidence/Market lab/repeat_matrix.py`, `Freight evidence/Market lab/gpu_trade/seal.py` |
| P | `Freight evidence/Market lab/native-cpu/profile/profile.ps1` | --hierarchy-stream | `Freight evidence/Market lab/native-cpu/profile/checksums.json` |
| P | `Freight evidence/Market lab/native-cpu/profile/read.py` | check, records, audit | `Freight evidence/Market lab/native-cpu/profile/checksums.json` |
| P | `Freight evidence/Market lab/networks.js` | simulate, measure | `Freight evidence/Market lab/gpu_trade/seal.py`, `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/oracle.js` | ensure, positive, plus | `Freight evidence/Market lab/probe.py`, `Freight evidence/Market lab/gpu_trade/seal.py` |
| P | `Freight evidence/Market lab/probe.py` | read, replace | Review |
| P | `Freight evidence/Market lab/repeat_matrix.py` | repeat matrix | Review |
| P | `Freight evidence/Market lab/report_matrix.py` | read | `Freight evidence/Market lab/gpu_trade/seal.py`, `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/settlement.py` | solve | `Freight evidence/Market lab/gpu_trade/seal.py`, `Freight evidence/Market lab/gpu_trade/manifest.json` |
| P | `Freight evidence/Market lab/stress-net.js` | verify | Review |
| P | `Freight evidence/Market lab/stress-routes.js` | check | `Freight evidence/Market lab/probe.py` |
| P | `Freight evidence/Market lab/verify.py` | js, near, require | Review |
| P | `Freight evidence/Preview-review-1f8084ee/build.ps1` | --stage | Review |
| P | `Freight evidence/Preview-review-1f8084ee/instrument.py` | patch | `Freight evidence/Preview-review-1f8084ee/build.ps1` |
| P | `Freight evidence/Preview-review-1f8084ee/score.py` | read | Review |
| P | `Freight evidence/Preview-review-1f8084ee/single.ps1` | Test, Read | Review |
| P | `Freight evidence/compare.py` | read, write, require | `Freight evidence/replay.py` |
| P | `Freight evidence/delivery-cost.py` | delivery cost | `Freight evidence/tools/verify-freight.py` |
| P | `Freight evidence/distribution-by-good.py` | read | `Freight evidence/tools/verify-freight.py` |
| P | `Freight evidence/replay.py` | --transport, --instant | Review |
| P | `Freight evidence/shipping-audit.py` | ports | `Freight evidence/tools/verify-freight.py` |
| P | `Freight evidence/stage-lab.py` | edit | `Freight evidence/replay.py`, `Freight evidence/tools/verify-freight.py` |
| P | `Freight evidence/tools/verify-freight.py` | rows | Review |

## P Settlement-104-042b0fea

| Root | Script | Entry points, flags or subject | Reader or test leads |
|---|---|---|---|
| P | `Settlement-104-042b0fea/baseline/base-only.ps1` | Test, Read | Review |
| P | `Settlement-104-042b0fea/baseline/compare.py` | read, end, show | Review |
| P | `Settlement-104-042b0fea/clean-retry/score.py` | check, month, stats | Review |
| P | `Settlement-104-042b0fea/combined/combined.ps1` | Test, Read | `Settlement-104-042b0fea/repeats/run.ps1` |
| P | `Settlement-104-042b0fea/combined/compare.py` | read, end | Review |
| P | `Settlement-104-042b0fea/combined/earth_trace.py` | finish, unique, put | Review |
| P | `Settlement-104-042b0fea/earth_trace.py` | finish, unique, put | Review |
| P | `Settlement-104-042b0fea/previous-freight/freight-compare.py` | read, end, show | Review |
| P | `Settlement-104-042b0fea/previous-freight/previous-only.ps1` | Test, Read | Review |
| P | `Settlement-104-042b0fea/repeats/live-review/counts/run.py` | run | Review |
| P | `Settlement-104-042b0fea/repeats/live-review/counts/stage.py` | stage | Review |
| P | `Settlement-104-042b0fea/repeats/live-review/counts/summary.py` | summary | Review |
| P | `Settlement-104-042b0fea/repeats/live-review/live/compare.py` | compare | `Settlement-104-042b0fea/repeats/live-review/live/events.py` |
| P | `Settlement-104-042b0fea/repeats/live-review/live/events.py` | events | Review |
| P | `Settlement-104-042b0fea/repeats/live-review/live/stage.py` | stage | Review |
| P | `Settlement-104-042b0fea/repeats/live-review/live/verify.py` | require, manifest, check_sources | Review |
| P | `Settlement-104-042b0fea/repeats/live-review/paired/run.ps1` | Read, Test | Review |
| P | `Settlement-104-042b0fea/repeats/live-review/paired/score.py` | require, read, validate | `Settlement-104-042b0fea/repeats/live-review/paired/run.ps1` |
| P | `Settlement-104-042b0fea/repeats/live-review/probes/patch.py` | patch | Review |
| P | `Settlement-104-042b0fea/repeats/live-review/probes/run.ps1` | run | Review |
| P | `Settlement-104-042b0fea/repeats/live-review/probes/summary.py` | summary | Review |
| P | `Settlement-104-042b0fea/repeats/live-review/unitydiag/read.py` | read | `Settlement-104-042b0fea/repeats/live-review/unitydiag/test_reader.py` |
| P | `Settlement-104-042b0fea/repeats/live-review/unitydiag/single.ps1` | Test, Read | Review |
| P | `Settlement-104-042b0fea/repeats/live-review/unitydiag/stage.py` | patch | Review |
| P | `Settlement-104-042b0fea/repeats/live-review/unitydiag/test_reader.py` | test reader | Review |
| P | `Settlement-104-042b0fea/repeats/run.ps1` | run | Review |
| P | `Settlement-104-042b0fea/repeats/score.py` | score | Review |
| P | `Settlement-104-042b0fea/replay.py` | sha | Review |
| P | `Settlement-104-042b0fea/restore-checks/restore-replay.py` | --nologo | Review |
| P | `Settlement-104-042b0fea/restore-checks/verify.py` | load | Review |
| P | `Settlement-104-042b0fea/score.py` | check, month, stats | Review |
| P | `Settlement-104-042b0fea/single.ps1` | Test, Read | Review |
