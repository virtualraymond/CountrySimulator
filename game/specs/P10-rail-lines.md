# P10 rail lines: railway levels on legs (maths spec)

Design: design bible, Markets, freight and trade, section 3.6 (approved by Raymond 16 Dec 2026). Code: `core/trade/rail.js` plus the hooks listed in s.6.

## 1. Data

- `world.legs.railOwn` Float64Array(2 x nLegs): track levels on leg l owned by the railway of its `from` end (`2l`) and its `to` end (`2l + 1`).
- `world.legs.want` Float64Array(nLegs): bulk-units a week that routes send over leg l by road or rail (EMA, weight 0.25 a week).
- `world.legs.railBulk` Float64Array(nLegs): bulk-units carried by rail on leg l last week (report).
- `world.legs.railVer`: write counter for `railOwn` (cache key).
- `world.legs.railLevels` stays: the map's levels. A leg whose `railOwn` sums to 0 but has `railLevels > 0` is a **legacy leg**: capacity 100 x railLevels goods, rail freight bought where the leg starts (test maps, old scenarios).
- A site for a railway carries `leg` (index) and `end` (0 from, 1 to). Its `size` is in capacity units = track levels x leg size.

## 2. Leg size

size(l) = length(l) x rail terrain factor(l) (`legTerrain`: a built pass gives 3.5). No rail allowed (mountain leg without its pass): size 0, no railway may be built there.

## 3. Capacity and sellers

For state s: O(s) = sum over railway buildings in s (not closed) of capacity x railfreight output per capacity a week (method). T(s) = sum over legs l with an end e at s of railOwn[l, e] x size(l).

Capacity of leg l in bulk-units a week:

  cap(l) = sum over its ends e with railOwn[l, e] > 0 and T(s_e) > 0 of  O(s_e) x railOwn[l, e] / (T(s_e) x 0.125)

Check (one iron level on a leg, its owner having only that line): O = size x 12.46, T = size, cap = 12.46 / 0.125 = 99.7. A level's rolling stock carries exactly its track's 100 bulk-units on every terrain.

Note (found in build): the start tables' staffMult (P8-start D4, written by tools/warmup.js; 3 at the time of writing) scales every method's output per level, so in game one iron level makes 37.4 railfreight a week and carries 299 bulk-units. The formula follows the recipe, so track and rolling stock stay matched whatever staffMult is. Decay, bankruptcy and scrapping lower O, so capacity follows the buildings with no extra bookkeeping.

Seller weight of end e = its term in cap(l) / cap(l). Rail freight for leg l, in either direction, is bought from the seller states in proportion to their weights (at most two). Price of rail freight on leg l in gold = sum of weight x price(s_e) x par(nation of s_e).

## 4. Capacity use

`allocateCapacity`: rail requests count order x bulk(good) (bulk-units); river and canal stay in goods. `want(l)` collects order x bulk of every route step planned on leg l by road or rail.

## 5. What builders count

Bulk per level at s: b1 = railfreight output per capacity of the railway's start method / 0.125 (about 100).
Gap(l) = max(0, want(l) - cap(l) - pipeline(l)), pipeline = live railway sites on l, size / size(l) x b1.

- **Private investors** (`investment.candidates`): one railway candidate per (own state s, leg l at s with rail allowed, not closed). Fill of a new level f = min(1, gap / b1); expected profit per capacity unit = 52 x f x marginWeek(s) x confK. Same cost per unit, hurdle and sizing as every candidate; scale = size(l) x max(1, gap / b1); size capped at size(l) x gap / b1. Gap 0 -> return 0 -> never built.
- **Public works** (`fiscal/works.target`): railway when open and some leg at s has gap > 0 (best gap); site size = min(crew size, size(l) x gap / b1). Otherwise the wagon yard type.
- **State build** (`state_build { state, type, size?, leg? }`): for a railway `size` counts track levels; site size = size x size(l). No leg given: the leg at s with the largest gap (then the largest want, then the lowest index). Rejects `bad_leg` (leg not at s, no rail allowed, or closed) and `no_leg`.
- **AI works desk**: takes the candidate's leg into `state_build`.
- Finishing a railway site adds size / size(l) track levels to `railOwn[l, end]`.

## 6. Hooks

legs.js `initLegs` (fields, seeding), `legCapacity` (rail), `legCost` (rail price at sellers), `allocateCapacity` (bulk, want, railBulk); traders.js `routeCosts`, `routeIndex` (tags route x 64; slot 0-15 mode, 16-31 road part, 32-47 second rail seller), `noteBuy`, `planFlows` fills, `dispatch`; investment.js `candidates`, `plan`, `startSite`; firms.js `openVintage`; fiscal works and statebuild; ai/gaps.js; pop/migration.js and worker overlays (levels on a leg); saves/envelope.js (keep `railOwn` and `want` across a tables change when the leg count is the same).

## 7. Start

The two 1836 lines (map `railLevels` 1) are owned by the end that has a railway building (Elelard, Ethay). Capacity follows the railway buildings as they are: Elelard–Halsund 271.9 and Wentaveck–Ethay 110.4 bulk-units a week at start (staffMult 3). To do at the next start regeneration (tools/warmup.js, not touched here): seed railway levels = leg size x levels (Elelard 1.1, Ethay 2.7) so each start line has rolling stock for its full level.

## 8. Light check (1 year, scenario tool)

`scenarios/p10_rail_lines.json`: one level built on a busy plains leg adds about 100 bulk-units of capacity; on a quiet leg investors build nothing.

Result (16 Dec 2026, seed 1): PASS 7 of 7, ledger held every week. Start capacity 271.9 = 37.385 / (1.1 x 0.125); doubling Elelard's railway and track at week 8 gives 543.8; capacity then falls with the idle railway's decay (396.4 by December). Traffic on the line is 2-50 bulk-units a week, far under capacity, so no builder laid track anywhere (0 railway sites) in the year.
