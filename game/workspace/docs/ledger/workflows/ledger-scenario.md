# Scenario rules, format and worked examples

Raymond owns playtesting. Run simulations (including balancing), full UI captures, comparison tests, performance tests, profiling and traces only in batches Raymond directly requests. Never launch them automatically, including for debugging, review or close-out. Default to static analysis and saved evidence. Label estimates clearly.

Before advancing game time follow the simulation notices in ledger-coordination.

Label Node results as reference evidence. For native comparisons requested by Raymond use matched Unity inputs, timing and orders following installed parity instructions.

Work from the private game folder for the session. Tool: `tools/scenario.js`. Files: `scenarios/*.json`.
See section 11 in the private game’s `ARCHITECTURE.md` for the reference runtime contract.

For a permitted all-AI Aurelith audit on a checkout with diagnostics, use `node tools/observe.mjs baseline --profile economic` from game/ instead of a separate scenario pass. Reuse the printed directory for offline reports. Keep observed fields, units, ledger checks, schema and tests in sync when scenario hooks change.

## Standing rules (owner's rule, always)

- Checks are always LIGHT: the maths matches the spec, and goods and money are conserved. Nothing more.
- Simulate only within the batch Raymond directly requests, including for balancing. Features, UI, refactors, fixes, documentation and design need code and load checks instead. Use the smallest run that answers the question. Before asking Raymond to remove a rule or fallback, cite existing five-week contribution evidence. Report missing evidence without launching a run.
- For a standard scenario use ONE simulated year, ONE seed, set up precisely. No patch-and-rerun loops. No long runs, no multi-seed sweeps, no adversarial multi-scenario reviews.
- Report the actual command output. Never say something works without running it.
- A FAIL is information: first check whether the expectation states the spec correctly (e.g. idle decay lowers capacity, a good may be short everywhere), then whether the code is wrong. Say which.
- Keep reusable cases in the private checkout under `scenarios/` and commit them. Use session TEMP for scratch scenarios.

## When to use

Within a simulation batch Raymond directly requests, check a single effect such as a price step, a shock, rationing order under a law, wages, building output, a later-phase field (credit, freight, population) once its stage exists. Write a small file, run it once, read the table and the PASS/FAIL lines. Use it instead of `npm run harness` runs with many seeds or years. At the end of the build, the lead runs the affected unit tests once, naming each file explicitly. Never run bare `node --test` to launch the full suite.

## Run

```
# Run from the private game folder
node tools/scenario.js scenarios/grain_shock.json      # or: node tools/scenario.js grain_shock
node tools/scenario.js <file> --seed 1 --years 1       # flags override the file; keep both at 1
```

Exit 0 = all PASS and the ledger held; 1 = a FAIL or ledger break; 2 = bad file or crash.

## File format (every key)

```jsonc
{
  "about": "one line: what rule is checked and what the spec says",
  "fixture": "chain",                // temporary economy data (chain: 5 states t5_a0..t5_a2, t5_b3, t5_b4; nations t5_a, t5_b)
  "tables": "maps/testmodel",    // goods cotton, grain, iron, cloth (+ services haulage, railfreight, shipping)
  "startYear": 1836, "seed": 1, "years": 1,
  "start":  { /* change block, applied before week 0 = the starting point */ },
  "events": [ { "week": 8, /* change block, applied before week 8 runs */ } ],
  "measure": { "ration": true },  // optional harness Phase 1 measures (ration, shock, settle) -> metric.<name>
  "print": {
    "every": "monthly",           // "monthly" (month-end weeks), "weekly", or a list of weeks
    "fields": [ "markets.price[t5_b4][grain]", { "path": "stocks.qty[t5_b4][grain]", "label": "stock" },
                "markets.price[t5_a1][*]" ],          // [*] = one column per id of that axis
    "reasons": { "kinds": ["price", "ration"], "limit": 10, "actor": "t5_b4", "target": "grain", "from": 8, "to": 20 },
    "ledger": true                // per-good ledger summary (default on)
  },
  "expect": [ "markets.price[t5_b4][grain] >= 1.5*base by week 14", { "name": "label", "expect": "..." } ],
  "ledger": "phase1"             // ledger checks every week: "phase1" (goods, finite, money, stock-owners) or "default"
}
```

Change block keys (all optional; applied in this order):

| key | form | notes |
| --- | --- | --- |
| `laws` | `{ "t5_b": { "economicSystem": "planned", "planOrder": [...], "decrees": [{ "good", "buildingType" }], "storeOrders": [{ "state", "good", "qtyWeek" }] } }` | goes through the game's own command handlers; a rejected command stops the run with its code. Laws: traditional, market, mixed, planned |
| `buildings` | `[{ "op": "add", "id", "type", "state", "capacity", "method"?, "cash"? }]`, `{ "op": "remove", "id" }`, `{ "op": "level", "id", "capacity", "built"? }`, `{ "op": "method", "id", "method" }`, `{ "op": "run", "id", "run": 0.5, "weeks"? }` | remove: held stock leaves (counted injected), cash goes to the nation's owners. run pins the planned run rate (wages and output follow it) |
| `stocks` | `[{ "state", "good", "qty", "owner"? }]` | sets the state's total; owner = a building id or "store" (default: first building making the good, else the treasury store) |
| `set` | `{ "<path>": value }` | generic setter for any world field, incl. later-phase fields |
| `commands` | `[{ "kind", "nation", "args" }]` | any command handler (core/commands) |
| `shock` / `shocks` | `{ "kind": "output", "state", "good", "mult", "weeks"? }`; `{ "kind": "embargo", "nation", "against", "weeks"? }`; `{ "kind": "export_ban", "nation", "good", "weeks"? }` | output restores the old multiplier after `weeks`. Embargo / export ban are recorded in `sim.switches` and print a note: no trade between states until Phase 2 freight |

Changes happen between weeks, so the weekly ledger still checks every week whole; the tool counts what events add or remove as "injected" so the year's summary balances.

## Setter path syntax

- Dots walk objects, brackets index: `markets.price[state=t5_a0][good=grain]` or short `markets.price[t5_a0][grain]`.
- Per state x good arrays take `[state][good]`; per state x service `[state][service]`; per nation `[nation]`; per state `[state]`. The axis is inferred from the array length; when an id fits two axes (test-model `haulage` is a good and a service) write `good=haulage` or `service=haulage`. Whole numbers are dense indices.
- Record lists take an id: `buildings[t5_a1:mill].capacity`, `buildings[t5_a1:mill].acct.wages`, `.run`, `.cash`, `.held` (read only; set stock through `stocks`).
- Common fields: `markets.{price,lastPrice,supply,demand,fill,hhFill,band}`, `stocks.{qty,store}` (set through the stock helpers so every unit keeps an owner), `flows.{made,used,spoiled}` (this week), `mods.output`, `services.{base,price,supply,demand,sold,fill}`, `nations.{treasury,ownersCash,econ,planOrder}`, `households.{pop,cash,budget}`.
- Pseudo paths (read only): `money.total`, `ledger.breaks`, `reasons.<kind>` and `alerts.<kind>` / `alerts[owners-overdrawn]` (cumulative counts), `metric.<name>` (end of run, from `measure`, e.g. `metric.ration.violations`, `metric.ration.order.t5_b4.grain`).
- Phase 2 (read only): `route.<field>[from>to:good]` (state or overseas region ids, `*` sums; fields `flow target order bought waiting margin landed costUnit freightUnit ...`, plus `count` and `freight` = freight per unit in the destination's money), `trade.cash[nation]`, `nations.{goldNet,tariffWeek,par}`, `stocks.inTransit[state][good]`, `flows.{shippedIn,shippedOut}`, `legs.{used,full,portUsed,closed}`, `continent.overseas.{price,purse,normal,wkSold,soldCum,paidCum}[region][good]` (n/a before the end of week 0). The default ledger is `phase2` (all `PHASE2_CHECKS`); shocks `embargo` / `export_ban` issue `override` commands (26 weeks). Phase 1 samples set `trade.cash[nation]` to 0 and add it to `nations.ownersCash` to run without traders.

## Expectations

`<expr> <op> <expr> [clause]`, op one of `>= <= == != > <` (`==` on numbers allows 1e-9 relative).
Expressions: numbers, `"strings"`, paths, `path@N` (value after week N), `base` (base price of the left-hand path's cell), `start` (left path at the start), `prev` (left path a week earlier), `week`, `+ - * / ( )`, `abs() min() max()`.
Clauses: `by week N` (true at some week <= N), `from week A by week B`, `at week N`, `at start`, `from week A to week B` / `from week A` / `always` (true every week), `at end` (default). Week N means the world after week N ran; events at week N apply before it runs.

## Worked examples

1. Grain shock (`scenarios/grain_shock.json`): output cut 40% for 16 weeks, price must climb every week, stay under the ceiling and recover.

```json
{ "fixture": "chain", "tables": "maps/testmodel", "seed": 1, "years": 1,
  "start": { "stocks": [ { "state": "t5_b4", "good": "grain", "qty": 0 } ] },
  "events": [ { "week": 8, "shock": { "kind": "output", "state": "t5_b4", "good": "grain", "mult": 0.6, "weeks": 16 } } ],
  "print": { "every": "monthly", "fields": [ "markets.price[t5_b4][grain]", "markets.supply[t5_b4][grain]", "markets.demand[t5_b4][grain]" ] },
  "expect": [ "markets.price[t5_b4][grain] > prev from week 8 to week 11",
              "markets.price[t5_b4][grain] >= 1.5*base by week 14",
              "markets.price[t5_b4][grain] <= 1.75*base always",
              "abs(markets.price[t5_b4][grain] / markets.price[t5_b4][grain]@7 - 1) <= 0.10 at week 49" ] }
```
Hand check: buy 230.8, sell 138.5 -> target = 10 x (1 + 0.75 x 92.3/138.5) = 15 (settled price 15.000); shocked sell 83.1 -> target above 1.75x, so 17.5.

2. Rationing under a Planned economy (`scenarios/rationing_planned.json`): households' staple food first, then stores.

```json
{ "fixture": "chain", "tables": "maps/testmodel", "seed": 1, "years": 1,
  "events": [ { "week": 8,
    "laws": { "t5_b": { "economicSystem": "planned",
      "storeOrders": [ { "state": "t5_b4", "good": "grain", "qtyWeek": 60 }, { "state": "t5_b3", "good": "cotton", "qtyWeek": 100 } ] } },
    "set": { "mods.output[t5_b3][cotton]": 0.1 } } ],
  "measure": { "ration": true },
  "print": { "fields": [ "markets.hhFill[t5_b4][grain]", "stocks.store[t5_b4][grain]", "nations.treasury[t5_b]" ],
             "reasons": { "kinds": ["ration"], "actor": "t5_b4", "limit": 3 } },
  "expect": [ "metric.ration.violations == 0", "metric.ration.order.t5_b4.grain == \"households > stores\"" ] }
```
Swap the law for traditional (add `"decrees": [{ "good": "cotton", "buildingType": "mill" }]`), market or mixed: `rationing_*.json`.

3. Building set-up and a formula (`scenarios/building_setup.json`): pinned run rate and the wage formula.

```json
{ "fixture": "chain", "tables": "maps/testmodel", "seed": 1, "years": 1,
  "start": {
    "buildings": [ { "op": "add", "id": "t5_a2:farm2", "type": "farm", "state": "t5_a2", "capacity": 100 },
                   { "op": "remove", "id": "t5_a2:wagons" },
                   { "op": "run", "id": "t5_a1:mill", "run": 0.5, "weeks": 10 } ],
    "stocks": [ { "state": "t5_a1", "good": "cloth", "qty": 200, "owner": "t5_a1:mill" } ],
    "set": { "markets.price[state=t5_a1][good=cloth]": 60, "households.cash[t5_a0]": 95000 } },
  "expect": [ "buildings[t5_a1:mill].acct.wages == 6.923076923076923 * buildings[t5_a1:mill].capacity@2 * 0.5 at week 3",
              "markets.price[t5_a1][cloth] == (start + 1.75*base) / 2 at week 0",
              "money.total == 1172500 always" ] }
```
Note `capacity@2`: wages are paid on the capacity before this week's idle decay.

## Reading the output

```
scenario grain_shock  fixture chain  seed 1  1836+1y  weeks run 52  tables 710909b55f480497  20 ms
week date         out x     price    supply    demand   hh fill     stock
  st 1836             1        10         0         0         0         0      <- start, after the start block
  12 Mar 1836     0.600    17.500    83.077     230.8     0.360         0      <- one row per month end (or week)
reasons (price): 17, first 6          <- filtered reason records: w<week> kind actor act target amt | because
reason records: produce 19, decay 82, finance 126, price 17, ration 102
ledger   good   start  made  used  spoiled  injected  end                   <- per good, all states
         goods: start + made - used + injected = end in every state x good (worst rel. error 1.4e-14)
         money: start 1152500 + injected 0 = end 1152500 (rel. error 6.1e-16)
  [PASS] ledger held every week (goods, finite, money, stock-owners)
  [PASS] <expectation>  -- <left> vs <right> (week N)   /  true from week N  /  false at week N
RESULT: PASS (6 of 6)
```

- The ledger lines are the conservation check: errors around 1e-14 are rounding; anything above 1e-6 is a real leak (`[FAIL] ledger: ledger break [check] week N at <holder>` names the first one).
- `injected` is non-zero only when events set stock or cash; that is expected.
- `note:` lines say what is not modelled yet (e.g. embargo before Phase 2).
- For a FAIL, the detail shows both sides and the week: compare them with a hand calculation from the spec.
