# Ledger of Nations v2: architecture

Unity is the player target. In the private checkout, Unity/Assets/Simulation owns native rules and time, Player drives playback, Interface owns screens and RealEarth owns map rendering. Check which modules are present before making claims about a build. Unity/*Checks contains .NET probes. Unity/Parity and Unity/Tools provide comparison and content utilities where integrated. See Unity/Handoff/VERIFY.md when present for required inputs.

## JavaScript reference architecture

The following contracts describe the reference runtime used by parity checks and data tools.
Plan: `lon\design\plans\build_plan.md` (sections 1, 2, 4, 6, 8). Trace shared contracts through both runtimes before changing them.

Ground rules
- Plain JavaScript ES modules, `"type": "module"`, zero dependencies. Node 22+ for tests and the harness.
- `core/` has no DOM, no `Math.random`, no Node-only or worker-only APIs. It runs unchanged in a Web Worker, on the main thread (fallback) and in Node. `tests/foundations.test.js` enforces the first two.
- All randomness comes from named seeded streams (`core/rng.js`).
- No `Math.log/exp/pow/sin/cos/tan/...` in `core/` (they give different last bits in Node and Chrome); use `core/dmath.js`. `tests/review-p0.test.js` enforces it.
- Tables are read-only at run time. Player and world changes live in the world state (and so in saves).
- Ids in tables are stable strings, never reused or renamed. Row order in a table file is the dense index used by typed arrays.
- UI rule from the owner: every colour is paired with an icon, arrow or sign. No new keyboard shortcuts.
- Budget: 150 ms per game month in the worker (250 ms hard limit), 40 ms per weekly tick (60 ms hard).

## 1. Folders

| Folder | What lives there |
| --- | --- |
| `core/` | Simulation core: `tick.js` (the weekly stages), `state.js`, `rng.js`, `hash.js`, `ledger.js`, `hooks.js`; one folder per system (`market`, `trade`, `labour`, `pop`, `finance`, `fiscal`, `politics`, `progress`, `research`, `ai`, `events`, `map`, `commands`, `stages`) |
| `data/` | `load.js` (loader + tables hash); generated JSON in `data/tables/` (content tables, `manifest.json`) and `data/aurelith/` (the full map and the 1836 start: `start*.json`). Rebuilt by tools, never edited by hand |
| `tables/` | `schema.js`, `schemas/<table>.js`, `check.js` (table checker), `CHECK-REPORT.md` (generated) |
| `maps/` | Map resources and test model tables. Unit scenarios use temporary data from `tests/economy-fixture.js`. |
| `worker/` | `worker.js` (Web Worker entry), `host.js` (answers the protocol; runs on the worker or the main thread), `client.js` (main-thread side), `protocol.js`, `snapshot.js`, `detail.js` and `explain/` (hover and Why? replies), `overlays.js` (map modes), `playlog.js` |
| `ui/` | Browser screens and shell: `app.js`, `screens.js` (registry; panel kinds side / wide / full), `screens/`, `kit/`, `map/`, `tutorial/`, `audio/`, `theme.css`. Map: `docs/ledger/map/code-ui.md` in the Kingdom Simulator folder |
| `saves/` | `envelope.js`, `codec.js`, `migrations.js`, `storage.js`, `idb-storage.js`, `file-storage.js`, `golden/` saves |
| `harness/` | Node runner `run.js`, `lib/`, `scenarios/`, golden traces `golden/` |
| `scenarios/` | Scenario files for `tools/scenario.js` (section 11) |
| `tutorial/` | Tutorial chapter scenarios (`chN.scenario.json`); saves built by `tools/make-tutorials.js` |
| `specs/` | Specs and audits that code comments cite (`specs/INDEX.md`), and `UI-COPY.md` (UI wording rules) |
| `tools/` | Re-runnable scripts: dev server `serve.js`, table conversion and checks, the warm-up and start builders (`warmup.js`, `start-*.mjs`), play-log reader `logs.js`, art pipeline `art/`, measuring scripts. Map: `docs/ledger/map/code-tools-tests.md` |
| `tests/` | `node --test` files; fixtures under `tests/fixtures/` |
| `art/` | Generated web art and `manifest.json`; never edited by hand |

## 2. Tables and the tables hash (`data/load.js`)

A table source is a folder with `manifest.json` and one file per table:

```
manifest.json : { "schemaVersion": 1, "tables": ["goods", "professions", ...] }
<name>.json   : { "table": "<name>", "schemaVersion": 1, "rows": [ { "id": "grain", ... }, ... ] }
```

```js
loadTables(sources = [DEFAULT_TABLES_URL], { check }) -> Promise<{ tables, hash, sources }>
// sources: folder URLs. In Node pass file: URLs (pathToFileURL); in the browser/worker http(s) or relative URLs.
// tables[name] = { table, schemaVersion, rows (deep-frozen), index: Map<id, rowPosition> }
// hash: 16 hex chars, FNV-1a 64 over canonical JSON (sorted keys) of every loaded table, all sources.
// check(tables) -> string[]: the table checker; any error throws. Test builds always pass it.
```

The reference game loads `data/tables/` alongside `data/earth1836/` (default) or `data/aurelith/`. The map source supplies `states`, `nations`, later `legs`. A table name may appear in only one source. The hash is written into every save and every harness report. Converters (`tools/md2json.js`) must be re-runnable and must not edit `lon\design\tables\*.md`.

## 3. World state (`core/state.js`)

Plain data, structure-of-arrays, no methods. Everything in `world` is saved. Per state x good numbers are one `Float64Array` of `nStates * nGoods`, index `at(world, s, g) = s * nGoods + g`.

```js
createWorld(tables, { startYear = 1836 }) -> world
world = {
  shapeVersion,                 // = STATE_SHAPE_VERSION; bump together with a save migration
  startYear, week,              // week is the absolute week counter from 0
  dims: { nStates, nNations, nGoods },
  continent: {},                // continent-wide: overseas prices, gold timeline (Phase 2/3)
  alerts: [],                   // { week, kind, ... } for the alerts strip
  states:  { nation: Int32Array },            // per state; owners add SoA fields
  nations: { treasury: Float64Array },        // per nation (placeholder)
  markets: { price, lastPrice, supply, demand, fill },   // per state x good
  stocks:  { qty, inTransit },                // per state x good
  flows:   { made, used },                    // this week's totals; zeroed at tick start; read by the ledger
  banks: [], firms: [], buildings: [],        // placeholders: Phase 3 / Phase 1-3 / Phase 1
  households: { pop, cash, budget, ... },     // cash, budget: per household group g = s x nProf + p (wave 0)
  setup: { player: -1, difficulty: 1 },       // wave 0 (R10): the human nation (-1 = none) and difficulty 0..3
  events: { cards, nextId, cardsYear, ... },  // card store (core/events/cards.js, wave 0)
}
dateOf(week, startYear) -> { week, year, month, weekOfYear, weekOfMonth, monthEnd }
hashWorld(world) -> 16 hex chars (determinism and save round-trip checks)
```

Phase 1 adds money holders, services, stores, building records and the stage call order: see `core/market/CONTRACTS.md` (source of truth for Phase 1 interfaces).

Household money holders (wave 0, P4-labour structure): `HOLDER.HOUSEHOLDS` id = household group `g = s x nProf + p`, `nProf = max(1, professions rows)`; `households.cash` and `households.budget` are `nStates x nProf` long, state-major. Until P4-labour fills the groups, each state's money sits in its pool group `poolOf(world, s) = s x nProf` (the first profession) and the others hold 0, so the Phase 1-3 rules are unchanged. `householdNation(world, g)` gives a group's nation; `people.stateSums(world)` gives per-state sums for snapshots. Code outside `core/people.js` and `households_stub.js` reads household numbers through the façade (s.12).

Init order (specs/INDEX.md s.2): `createWorld`: base arrays -> `initTrade` -> trade book (`initBook`) -> card store (`initCards`) -> `labour.initShape` (= `initPeople`, P4-A) -> `population.initShape` (P4-B) -> `world.setup`. `createSim`: `initFinance` -> `initFiscal` (finance and `fiscal` on) -> `initResearch` -> `initPolitics` -> `initPop` (`pop` on) -> `initProgress` -> `initAi`.

Calendar: 52 weeks a year; months of 4-4-5 weeks per quarter (`MONTH_WEEKS`), so 12 month ends a year. Banks must keep running totals (deposits, loans, cross-border exposure) updated on each payment, never rescanned (plan 6.1).

## 4. The weekly tick (`core/tick.js`)

```js
createSim({ tables, tablesHash, seed, startYear, finance = true, fiscal = true, pop = true }) -> sim = { tables, tablesHash, world, rng, inbox: [] }
runWeek(sim, { stages = STAGES, handlers = COMMAND_HANDLERS, ledger = null }) -> { week, date, reasons, breaks }
```

One week, always in this order:

0. Drain `sim.inbox`: commands `{ kind, nation, args, seq }` in arrival order, via `COMMAND_HANDLERS[kind](ctx, cmd)`. Unknown kinds become an alert. Commands set orders, laws and tariffs; they never move goods or money themselves.
1. Zero `flows`, then `ledger.begin`.
2. Stages, fixed order (`STAGES`, frozen):

The calls inside each stage (specs/INDEX.md s.2; `STAGES` ids unchanged; package in brackets):

| # | Stage (cadence) | Calls in order (owner) |
|---|---|---|
| 0 | commands (week start) | `COMMAND_HANDLERS` (all packages' `COMMANDS`; never move money). AI commands queued by stage 10 last week land here |
| 1 | production (weekly) | `services.initBases` (wk 0) -> `production.beginWeek` -> `production.plan` (+ `HOOKS.runCap`, public rows run = runCap: P5-A; plots run 1: P4-A; reserves: P8) |
| 2 | labour (weekly) | (P4-A) month-start `wageMonth`; `ownersDraw`; `openings`; `hire`; `payWages` (+ `HOOKS.noteIncome`: P5-A); `production.decay` (moved from stage 1); `updateWages` (floors via `HOOKS.reliefPerWorker` P5-A, `HOOKS.lawWageFloor` P5-B); month-end drift. Wave 0: `runLabour` stub after the P1 wages |
| 3 | freight (weekly) | P2 unchanged (+ `HOOKS.tariffFactor`, `book.noteTrade`, `HOOKS.tariffMonth`: P5-B / wave 0) |
| 4 | clearing (weekly) | `households.setBudgets` (P4-A) -> postSells (+ `HOOKS.outMult/offerMult`: P5-B) -> postBuys (`noteBuy` + `HOOKS.noteBuy` duty: P5-A) -> clear (+ `HOOKS.priceCap`: P5-B) -> `production.settle` (ownerType routing, `buildingTax` at month end: P5-A; plots: P4-A) |
| 5 | households (weekly) | `households.afterMarket`, `labour.recordWeek`, month end: mix, P/G surplus, VA roll (P4-A) -> `popWeekly` (P4-B) -> `planServants` (P4-A) |
| 6 | finance (weekly) | P3 6.1-6.3 (`banks.*`, + `HOOKS.confAdd/confSpeed/noteFailure/lendOpen`: P5-B) -> **6.3b `fiscal.weekly`** (P5-A: taxes, lines, relief, works, repayment, M09 cards) -> 6.4 `bonds.weekly` (+ `HOOKS.premiumAdd`, `bondRefuse`: P5-B) |
| 7 | investment (weekly) | P3 body (when `world.fin`; + `HOOKS.investMult/hurdleAdd/privateInvest`: P5-B; works sites: P5-A) -> **`runProgress`** last (P6-B: feeds, defaults scan, losses, public outputs, commission, card engine weekly, verdict) |
| 8 | population (month end) | `runPopulation` (P4-B s.4 order; yearly literacy step R6) |
| 9 | politics (month end) | `book.roll` (wave 0 trade book) -> `runResearch` (P6-A) -> `runPolitics` (P5-B s.3.2; opens cards through the card store) |
| 10 | ai (weekly, own week offsets) | `runAi` (P7; issues commands into `sim.inbox` only) |
| - | ledger end | P3 checks + `labour-groups` (P4-A) + `people`, `people-moves`, `people-ok` (P4-B) + `law-mirror`, `clout-sum`, `ranges`, `one-campaign` (P5-B) + `research-points` (P6-A, tests only) |

AI cadence (P7 issue 3): the `ai` stage runs every week; each desk picks its weeks from the absolute week `w = world.week` and the nation index (`(w + n) % 4 === 0` and similar, specs/P7-ai.md), not from `date.weekOfMonth` (months are 4 or 5 weeks long, so a `weekOfMonth` rule would skip or double a nation). AI only queues commands (`ctx.issue(cmd)` -> `sim.inbox`, `src: 'ai'`); they run at stage 0 of the next week.

3. `ledger.end`; any break throws `LedgerError` (week and holder in the message).
4. `world.week += 1`.

Stage context: `ctx = { tables, world, rng, date, reason(rec), alert(a), handlers, issue(cmd) }`. A stage changes `ctx.world` in place. Each stage's code lives in `core/stages/<id>.js`, imported by `tick.js`; tests may pass their own `stages` list.

## 5. Random streams (`core/rng.js`)

```js
createRng(seed) -> rng      // seed: number or string
rng.stream(name) -> Stream  // created on first use; seeded from cyrb128(seed + '/' + name), sfc32 generator
Stream: next() [0,1) | int(n) [0,n) | range(lo,hi) | chance(p) | pick(arr) | normal() | nextU32()
rng.getState() -> { seed, streams: { name: [u32, u32, u32, u32] } }   // plain JSON, goes into saves
restoreRng(state) -> rng    // continues exactly where the saved one stopped
```

One stream per system, so a new draw in one system never shifts another. Names in use: `harvest`, `production`, `labour`, `traders`, `freight`, `overseas`, `finance`, `investors`, `population`, `migration`, `politics`, `research`, `events`, `ai:<nationId>`, `map` (start-state tools only). Add a name here before using it. Draw order inside a stage must not depend on object key order or `Map` insertion from unordered sources; loop over dense indices.

## 6. Reason records

Every automatic act (trader, investor, hiring, bank, AI desk) calls `ctx.reason(rec)`. `runWeek` stamps the week and returns the week's records; the worker forwards them in the snapshot.

```js
{
  week,                                   // stamped by runWeek
  kind: 'trade' | 'invest' | 'hire' | 'fire' | 'lend' | 'default' | 'ai' | ...,
  actor:  { type: 'firm' | 'bank' | 'nation' | 'state' | 'trader', id },
  act:    'buy' | 'sell' | 'build' | 'expand' | 'close' | ... ,   // short code, no prose
  target: { type, id },                   // optional: good, building, leg, nation
  amount: 120,                            // optional: quantity or money
  because: [ { factor: 'price_gap', value: 0.34 }, ... ],          // numbers the decision used, biggest first
}
```

Codes, not sentences: screens turn them into words and icons. Keep records small (no copies of arrays).

## 7. Ledger checks (`core/ledger.js`)

```js
check = { id, begin(world, tables) -> memo, end(world, tables, memo) -> Break[] }
Break = { check, week, holder, expected, actual, detail? }      // holder e.g. "state:north_vale good:grain", "bank:3"
createLedger(checks = DEFAULT_CHECKS) -> { begin(world, tables), end(world, tables) -> Break[] }
near(a, b, eps = 1e-6)   // relative tolerance
```

Live now: `goods` (made - used = change in stocks + goods in transit, per state x good). Phase 3 adds: every payment moves a deposit; per bank gold + loans - deposits - central-bank debt = capital; gold in banks + hoards = start + mined + net overseas. Ledger checks run on every tick in tests and the harness (fail on the first break); release builds skip them.

## 8. Worker message protocol (`worker/protocol.js`)

One name, one meaning: a field means the same in the world, the protocol and the screens, and a screen never re-derives a game fact core already defines. A building's `method` is always the whole mix (`technique` is sent beside it for grouping); what it makes or uses is read only through `core/pm.js` `methodRow` (test `process-mix`).

Every message is `{ type, ... }`. Commands are queued into `sim.inbox` and applied at the start of the next week, so the game, the harness and a replay see the same order.

| Direction | type | fields |
| --- | --- | --- |
| in | `init` | `seed, startYear, sources: [tablesUrl, mapUrl]` -> `ready` |
| in | `command` | `cmd: { kind, nation, args }` (worker adds `seq`) |
| in | `run` | `speed` weeks per second, 0 = paused |
| in | `step` | `weeks`, then pause |
| in | `detail` | `what, id, reqId` -> `detail` (Why? trail, building page) |
| in | `save` | `reqId` -> `saved` |
| in | `load` | `envelope` -> `ready` or `error` |
| out | `ready` | `protocol, tablesHash, dims, week, date, full` (first full snapshot) |
| out | `snapshot` | once per week: `week, date, arrays: { price, stock, ... }` (typed arrays, transferred), `alerts, reasons, timing: { msWeek }` |
| out | `detail` | `reqId, what, id, data` |
| out | `saved` | `reqId, envelope` |
| out | `error` | `message, where, week, breaks?` |

The main-thread fallback (no worker) uses the same messages through an in-page port, one week per animation frame, month-end stages split across frames.

## 9. Save envelope (`saves/envelope.js`; also `codec.js`, `migrations.js`, `storage.js`, `idb-storage.js`, `file-storage.js`)

```js
makeEnvelope(sim, { gameVersion, nation }) -> {
  format: 'lon-save', saveVersion: 1, gameVersion, tablesHash, seed,
  rng: rng.getState(), week, date, nation, ids: { goods, states, nations }, // row order at save time
  inbox: [...], state: world   // typed arrays as { $ta, b64 } (saves/codec.js)
}
openEnvelope(envelope, { tables, tablesHash }) -> { sim, notes: [] }
// refuses: format !== 'lon-save' or a v1 save ("made with version 1; start a new game");
//          saveVersion > SAVE_VERSION ("made with a newer version"), never half-loads.
// runs MIGRATIONS[n](state, tables) for n = saveVersion .. SAVE_VERSION - 1 (n -> n+1, kept forever).
// tables hash differs: still loads; removed ids dropped with a note.
```

Required check: save -> load -> run 52 weeks gives the same `hashWorld` as running 52 weeks without saving. Storage: IndexedDB slots, gzip with `CompressionStream` in the worker.

## 10. Commands to run

```
npm test          # node --test, all tests/*.test.js
node tools/serve.js 8871   # dev server: the game at http://localhost:8871 (play logs in logs/, read with tools/logs.js)
npm run harness   # every scenario in harness/scenarios/ (node harness/run.js --scenario X --seeds N --years Y [--record])
node tools/scenario.js scenarios/<file>.json   # one precise 1-year scenario (s.11); the default way to check a rule
```

## 11. Scenario tool (`tools/scenario.js`, files in `scenarios/`)

Owner's standing rule: checks are light. One precisely set-up year, one seed; check that the maths matches the spec and that goods and money are conserved. No long runs, no multi-seed sweeps.

```
node tools/scenario.js scenarios/grain_shock.json      # or a bare name: node tools/scenario.js grain_shock
node tools/scenario.js <file> [--seed N] [--years Y]    # defaults: 1 year, the file's seed (else 1)
```

Exit 0 = every expectation PASS and the ledger held; 1 = a FAIL or a ledger break; 2 = bad file or crash. Reuses `harness/lib` (`resolveSources`, the Phase 1 measures as `metric.*`) and runs the real `STAGES` with `PHASE1_CHECKS` every week. The `harness/` scenarios and golden traces are unchanged and still run with `npm run harness`.

File (JSON, or `.js` / `.mjs` with a default export). Choose a campaign with `map` or temporary test data with `fixture`:

| key | meaning |
| --- | --- |
| `about` | one line, printed |
| `map` or `fixture` | Campaign ID or test fixture (`chain` or `network`) |
| `tables`, `startYear`, `seed`, `years` | scenario tables, 1836, 1, 1 |
| `start` | a change block applied before week 0 (the starting point; not counted as injected) |
| `events` | `[{ week, ...change block }]`, applied before week `week` runs |
| `measure` | harness Phase 1 measures (`{ "ration": true }`, `shock`, `settle`); their results are `metric.<name>` |
| `print` | `{ every: "monthly" \| "weekly" \| [weeks], fields: [path \| {path, label}], reasons: { kinds, limit, actor, target, from, to }, ledger: true }` |
| `expect` | list of `"<expr> <op> <expr> [clause]"` (or `{ name, expect }`) -> PASS / FAIL lines |
| `ledger` | `"phase3"` (default; `"phase2"` with `finance: false`), `"phase1"`, `"default"`, or `"all"` (phase 3 + every plug-in's checks) |
| `finance` | `false` runs without Phase 3 finance |
| `init` | `{ finance, fiscal, pop }` passed to `createSim` (each default true); `stageA: true` = the warm-up's stage A (`tools/stagea.js`: banks off; budgets on with bonds by the real rules bought by the owners' pool, run by the AI Treasury desk and Cabinet card answers for every nation; firms' mothballing on; the population stage with migration only; investment (but its cards step) / politics off) |
| `techTable` | `"full"`: add the game's `data/tables/techs.json` to a map without a techs table |

Change block, applied in this order: `laws` `{ <nation>: { economicSystem, planOrder, decrees: [{good, buildingType}], storeOrders: [{state, good, qtyWeek}] } }` (through the game's own command handlers); `buildings` `[{op: add (id, type, state, capacity, method?, cash?) | remove (id) | level (id, capacity, built?) | method (id, method) | run (id, run, weeks?)}]` (run pins the planned run rate); `stocks` `[{state, good, qty, owner?}]` (owner: a building id or `"store"`; default the state's first building making the good, else the store); `set` `{ <path>: value }`; then plug-in keys (`tools/scenario-keys/<pkg>.js`, e.g. the lead's `setup: { player, difficulty }`); `commands` `[{kind, nation, args}]`; `shock` / `shocks`: `{kind: "output", state, good, mult, weeks?}`, `{kind: "embargo" | "export_ban", ...}` (recorded in `sim.switches`; no effect until Phase 2 freight, a note says so).

Paths walk the world: `markets.price[state=t5_a0][good=grain]` or `markets.price[t5_a0][grain]` (axis inferred from the array length; write `axis=` when ambiguous), `nations.treasury[t5_b]`, `households.cash[t5_a0]`, `mods.output[t5_b4][grain]`, `buildings[t5_a1:mill].acct.wages`, `services.price[t5_a0][haulage]`. Axes: state, nation, good, service (+ profession, leg, region, tech, group (interest groups), lawGroup when those tables exist; always age `child/work/old`, tax `head/land/duty/profit/income`, band `lower/middle/upper`, line `admin/education/health/police/subsidies/infra/state_works/relief/works/interest/repay`); whole numbers work as indices. `households.cash[state]` (and other per state x profession household arrays with one state key) reads the state's sum; setting it spreads the new total over the groups in proportion (all to the pool group when they hold nothing). `stocks.qty` / `stocks.store` are set through the stock helpers so every unit keeps an owner. Print fields may use `[*]` for every id of an axis. Pseudo paths: `money.total`, `ledger.breaks`, `reasons.<kind>` and `alerts.<kind>` / `alerts[<kind>]` (cumulative counts), `metric.<name>` (end of run only).

Expressions: numbers, `"strings"` (== / != only), paths, `path@N` (value after week N), `base` (base price of the left path's cell), `start` (left path at the start), `prev` (left path the week before), `week`, `+ - * / ( )`, `abs min max`. Clauses: `by week N` (true at some week <= N), `at week N`, `at start`, `from week A [to week B]` (every week), `always`, `at end` (default). Week N = the world after week N ran.

Output: a header, one row per month (or week) of the printed fields with a `st` row for the start, filtered reason records, reason / alert counts, a per-good ledger (start + made - used + injected = end, checked per state x good) and money (start + injected = end), then `[PASS]` / `[FAIL]` lines and `RESULT`.

Plug-ins (wave 0): each package adds its change-block keys, pseudo paths, ledger checks and axes in its own `tools/scenario-keys/<pkg>.js` through `registerScenarioKeys(pkg, { keys, pseudo, checks, axes, afterStart })` (`registry.js` documents the shape); `tools/scenario.js` already imports one file per package.

Examples: `grain_shock.json` (shock price path), `rationing_{planned,market,mixed,traditional}.json` (rationing order by law), `building_setup.json` (building ops, pinned run, wage formula, price half-step), `p1_year.json` (plain year, ledger only).

## 12. Hooks and the people façade (wave 0)

**Hooks** (`core/hooks.js`). Later packages change Phase 1-3 rules only through named hooks, so they never edit the same lines. `HOOKS` holds one function per name; the defaults leave Phase 1-3 bit-identical (multiply by 1, add 0, `Infinity` caps, `0` = no cap). A package registers its own at import: `registerHooks({ priceCap: (world, s, g) => ... })` (an unknown name throws). `resetHooks()` restores the defaults (tests). `INCOME = { LOWER, MIDDLE, UPPER }` are the income bands of `noteIncome`.

| hook (default) | called in | registered by |
| --- | --- | --- |
| `runCap(world,b)=1`, `upkeepFund(world,b)=1`, `noteIncome(world,band,id,amount)`, `noteBuy(world,s,g,cost)`, `reliefPerWorker(world,s)=0`, `taxActPassed` | `production.plan` / `payWages` / `settle`, investment crews, `households_stub.noteBuy` | P5-budget |
| `outMult()=1`, `offerMult()=1`, `priceCap()=Infinity`, `tariffFactor()={level: own, factor: 1, war: 0}`, `tariffMonth()`, `confAdd()=0`, `confSpeed()=1`, `noteFailure()`, `lendOpen()=true`, `premiumAdd()=0`, `bondRefuse()=false`, `investMult()=1`, `hurdleAdd()=0`, `privateInvest()=1`, `lawWageFloor()=0`, `budgetAct()='pass'`, `pushLaws()` | `production.postSells`, `clearing.updatePrice`, `tariffs`, `banks`, `bonds`, `finance/investment` | P5-politics |
| `rentCap(world,s)=0` | `services.updateServicePrice` (lodging) | P4-population |
| `onRegimeFall()`, `mark()`, `startCommission()` | P5 / P6 code | P6-paths |

**People façade** (`core/people.js`). One set of names every package uses to read or pay households; wave 0 bodies are stand-ins on the per-state pool, P4-labour replaces the bodies (same names): `nProf`, `groupOf`, `heads`, `adults`, `labourForce`, `jobless`, `unemployment`, `wageWeek`, `incomeWeek`, `literacy`, `cityShare`, `fed`, `famine`, `cpi`, `lsRatio`, `staffFill`, `stateSums` (snapshots), `hhPayIn` / `hhPayOut` (money in / out of a state's households by a basis; stub: one `pay` to the pool group, pay-out capped by its cash), `wageShock`, `isHuman`. Stand-in values: specs/INDEX.md s.3.

**Other wave 0 stores**: card store `core/events/cards.js` (`openCard`, command `event_choose`, overdue default, 6 cards a nation a year), trade book `core/trade/book.js` (`noteTrade` at the tariff charge, `roll` at month end), gates `core/research/gates.js` (P6-research s.6 + test-model rules), `flows.treasuryOut[n]` (TREASURY payments that are not redemptions), `bonds.redeemBond` / `redeemEarly`. Stub stage files (`core/stages/{labour,population,politics,research,progress,ai}.js`, `core/fiscal/index.js`) export `init*` / `run*` no-ops and `COMMANDS = {}`; `core/labour/checks.js` holds the `labour-groups` ledger check (stub: household shape and finite cash).

**Test model tables** (`maps/testmodel`): also `professions`, `laws`, `interest_groups` (rows copied from `data/tables`), P4-labour's test `needs` (staple {grain}, clothing {cloth}, fine goods {cloth}), `staffProf` on each test building, and 7 public building rows (`public: true`, `line`, `jobsPerLevel`, no output). The Phase 1-3 code tells the test model by the missing `methods` table and keeps its rules (one worker per job at the state's `wageWeek`, the model3 basket, crews of one worker).
