# Ledger of Nations v2: architecture (Phase 0 foundations)

Source of truth for the module layout and the interfaces every package builds behind.
Plan: `lon\design\plans\build_plan.md` (sections 1, 2, 4, 6, 8). Change an interface here first, then the code.

Ground rules
- Plain JavaScript ES modules, `"type": "module"`, zero dependencies. Node 22+ for tests and the harness.
- `core/` has no DOM, no `Math.random`, no Node-only or worker-only APIs. It runs unchanged in a Web Worker, on the main thread (fallback) and in Node. `tests/foundations.test.js` enforces the first two.
- All randomness comes from named seeded streams (`core/rng.js`).
- No `Math.log/exp/pow/sin/cos/tan/...` in `core/` (they give different last bits in Node and Chrome); use `core/dmath.js`. `tests/review-p0.test.js` enforces it.
- Tables are read-only at run time. Player and world changes live in the world state (and so in saves).
- Ids in tables are stable strings, never reused or renamed. Row order in a table file is the dense index used by typed arrays.
- UI rule from the owner: every colour is paired with an icon, arrow or sign. No new keyboard shortcuts.
- Budget: 150 ms per game month in the worker (250 ms hard limit), 40 ms per weekly tick (60 ms hard).

## 1. Folders and owners

| Folder | What lives there | Owner (Phase 0 package) |
| --- | --- | --- |
| `core/` | Simulation core: `rng.js`, `hash.js`, `state.js`, `tick.js`, `ledger.js`; later `core/stages/<stage>.js` and `core/commands/` | Lead / architect. Stage files: the package of the phase that fills them |
| `data/` | `load.js` (loader + hash); generated JSON: `data/tables/` (content tables + `manifest.json`) and `data/aurelith/` (full map: nations, states, legs). Never hand-edited while the Markdown drafts are the source | Schema / JSON / checker package (`load.js` interface fixed here) |
| `tables/` | Table code: `schema.js` (schema language), `schemas/<table>.js` (one schema per table), `check.js` (table checker: `check(tables)` for `loadTables`, `checkTables` -> errors + warnings), `CHECK-REPORT.md` (generated findings) | Schema / JSON / checker package |
| `maps/` | One folder per map, same format as `tables/`: `maps/test5/` (5 states, 2 nations), `maps/mid12/` (12 states, 3 nations), both loaded after `maps/testmodel/` (the test model's goods and building types, used in place of `tables/`); all written by `tools/make-test-maps.js`; full Aurelith in Phase 8 | Test-map tables package |
| `harness/` | Node runner: scenario files, seeds, metrics library, report, golden traces (`harness/golden/`), speed probe | Harness package |
| `worker/` | `protocol.js` (message names, fixed here), `sim.worker.js`, main-thread fallback runner, snapshot builder | Build and worker shell package |
| `ui/` | Main-thread screens. Phase 0: shell page only. Debug panels from Phase 1; screens Phase 9 | Build and worker shell package (Phase 0) |
| `saves/` | `envelope.js`, `migrations.js`, IndexedDB slots, gzip, export / import, `golden/` saves | Saves and migration package |
| `tools/` | Re-runnable scripts: `md2json.js` (Markdown drafts -> `data/tables/` + `data/aurelith/`), `check-tables.js` (convert, load, check, write `tables/CHECK-REPORT.md`), `art/make_web.py` (Python + Pillow; masters -> `art/` + `art/manifest.json`), `build.js` (-> `dist/`) | Each script by the package that needs it (schema, art pipeline, build) |
| `tests/` | `node --test` files, one per package: `tests/<package>.test.js`; fixtures under `tests/fixtures/` | Every package |
| `art/`, `dist/` | Generated output only (web art, build). Never edited by hand | Art pipeline / build |

The v1 files at the worktree root (`index.html`, `art/`, `tools/`) are never edited from v2 work.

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

The game loads `[data/tables/, maps/<map>/]` (full map: `data/aurelith/`); the map source supplies `states`, `nations`, later `legs`. A table name may appear in only one source. The hash is written into every save and every harness report. Converters (`tools/md2json.js`) must be re-runnable and must not edit `lon\design\tables\*.md`.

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
  households: {},                             // placeholder: Phase 4, per state x profession SoA
}
dateOf(week, startYear) -> { week, year, month, weekOfYear, weekOfMonth, monthEnd }
hashWorld(world) -> 16 hex chars (determinism and save round-trip checks)
```

Phase 1 adds money holders, services, stores, building records and the stage call order: see `core/market/CONTRACTS.md` (source of truth for Phase 1 interfaces).

Calendar: 52 weeks a year; months of 4-4-5 weeks per quarter (`MONTH_WEEKS`), so 12 month ends a year. Banks must keep running totals (deposits, loans, cross-border exposure) updated on each payment, never rescanned (plan 6.1).

## 4. The weekly tick (`core/tick.js`)

```js
createSim({ tables, tablesHash, seed, startYear }) -> sim = { tables, tablesHash, world, rng, inbox: [] }
runWeek(sim, { stages = STAGES, handlers = COMMAND_HANDLERS, ledger = null }) -> { week, date, reasons, breaks }
```

One week, always in this order:

0. Drain `sim.inbox`: commands `{ kind, nation, args, seq }` in arrival order, via `COMMAND_HANDLERS[kind](ctx, cmd)`. Unknown kinds become an alert. Commands set orders, laws and tariffs; they never move goods or money themselves.
1. Zero `flows`, then `ledger.begin`.
2. Stages, fixed order (`STAGES`, frozen):

| # | id | cadence | filled in | does |
| --- | --- | --- | --- | --- |
| 1 | production | weekly | P1 | harvest and production, upkeep |
| 2 | labour | weekly | P4 | wages and hiring |
| 3 | freight | weekly | P2 | freight and trade flows |
| 4 | clearing | weekly | P1 | state market clearing, inputs before outputs |
| 5 | households | weekly | P1 | household buying |
| 6 | finance | weekly | P3 | interest, repayments, defaults, confidence, panics |
| 7 | investment | weekly | P3 | investment and construction |
| 8 | population | monthly | P4 | runs only when `date.monthEnd` |
| 9 | politics | monthly | P5 | politics and laws, only when `date.monthEnd` |
| 10 | ai | staggered | P7 | runs weekly; handles nation i when `i % 4 === date.weekOfMonth % 4` |

3. `ledger.end`; any break throws `LedgerError` (week and holder in the message).
4. `world.week += 1`.

Stage context: `ctx = { tables, world, rng, date, reason(rec), alert(a) }`. A stage changes `ctx.world` in place. Each stage's code lives in `core/stages/<id>.js`, imported by `tick.js`; tests may pass their own `stages` list.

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

File (JSON, or `.js` / `.mjs` with a default export). Every key except `map` is optional:

| key | meaning |
| --- | --- |
| `about` | one line, printed |
| `map`, `tables`, `startYear`, `seed`, `years` | default `test5`, `maps/testmodel`, 1836, 1, 1 |
| `start` | a change block applied before week 0 (the starting point; not counted as injected) |
| `events` | `[{ week, ...change block }]`, applied before week `week` runs |
| `measure` | harness Phase 1 measures (`{ "ration": true }`, `shock`, `settle`); their results are `metric.<name>` |
| `print` | `{ every: "monthly" \| "weekly" \| [weeks], fields: [path \| {path, label}], reasons: { kinds, limit, actor, target, from, to }, ledger: true }` |
| `expect` | list of `"<expr> <op> <expr> [clause]"` (or `{ name, expect }`) -> PASS / FAIL lines |
| `ledger` | `"phase1"` (default) or `"default"` |

Change block, applied in this order: `laws` `{ <nation>: { economicSystem, planOrder, decrees: [{good, buildingType}], storeOrders: [{state, good, qtyWeek}] } }` (through the game's own command handlers); `buildings` `[{op: add (id, type, state, capacity, method?, cash?) | remove (id) | level (id, capacity, built?) | method (id, method) | run (id, run, weeks?)}]` (run pins the planned run rate); `stocks` `[{state, good, qty, owner?}]` (owner: a building id or `"store"`; default the state's first building making the good, else the store); `set` `{ <path>: value }`; `commands` `[{kind, nation, args}]`; `shock` / `shocks`: `{kind: "output", state, good, mult, weeks?}`, `{kind: "embargo" | "export_ban", ...}` (recorded in `sim.switches`; no effect until Phase 2 freight, a note says so).

Paths walk the world: `markets.price[state=t5_a0][good=grain]` or `markets.price[t5_a0][grain]` (axis inferred from the array length; write `axis=` when ambiguous), `nations.treasury[t5_b]`, `households.cash[t5_a0]`, `mods.output[t5_b4][grain]`, `buildings[t5_a1:mill].acct.wages`, `services.price[t5_a0][haulage]`. Axes: state, nation, good, service (+ profession, leg when those tables exist); whole numbers work as indices. `stocks.qty` / `stocks.store` are set through the stock helpers so every unit keeps an owner. Print fields may use `[*]` for every id of an axis. Pseudo paths: `money.total`, `ledger.breaks`, `reasons.<kind>` and `alerts.<kind>` / `alerts[<kind>]` (cumulative counts), `metric.<name>` (end of run only).

Expressions: numbers, `"strings"` (== / != only), paths, `path@N` (value after week N), `base` (base price of the left path's cell), `start` (left path at the start), `prev` (left path the week before), `week`, `+ - * / ( )`, `abs min max`. Clauses: `by week N` (true at some week <= N), `at week N`, `at start`, `from week A [to week B]` (every week), `always`, `at end` (default). Week N = the world after week N ran.

Output: a header, one row per month (or week) of the printed fields with a `st` row for the start, filtered reason records, reason / alert counts, a per-good ledger (start + made - used + injected = end, checked per state x good) and money (start + injected = end), then `[PASS]` / `[FAIL]` lines and `RESULT`.

Examples: `grain_shock.json` (shock price path), `rationing_{planned,market,mixed,traditional}.json` (rationing order by law), `building_setup.json` (building ops, pinned run, wage formula, price half-step), `p1_year.json` (plain year, ledger only).
