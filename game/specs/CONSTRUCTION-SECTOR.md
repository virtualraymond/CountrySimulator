# Construction sector (17 Dec 2026)

Design: `Kingdom Simulator/docs/ledger/design/buildings-construction.md` (decisions "Construction sector buildings make construction points", "Per-site crews stay as the fallback", "Construction methods are the construction sector's production methods"). Numbers below are first values; physical and calibration constants only, no gating constants.

**Changed 17 Dec 2026 (Raymond):** construction points are national (one pool per nation at one price, `services.clearConstruction`), filled in queue order at each site's full rate, and there are no fallback crews: a site the pool does not reach waits. Text below about per-state clearing and fallback crews is superseded.

## 1. Construction points (CP)

- 1 CP = today's crew-week (20 Hands for one week). Every building's `build.crewWeeks` becomes its CP cost per level unchanged (keep the field name or rename to `build.cp`; your call, migrate saves if renamed).
- Build time stays `buildWeeks(CP)`. A site wants `CP / weeks` points a week, as now.

## 2. The construction service

- New service `construction` in the services table (goods.md Services section, then regenerate with md2json; do not touch laws.json). Made and used the same week in one state, never stored, never traded between states. Base price per CP = today's crew-week cost at base wages plus the timber-and-brick materials per CP at base prices (about what a site pays now per crew-week of work, materials included), so start prices sit near base.
- Floor: running cost, like freight (`FREIGHT_FLOOR` pattern).

## 3. The construction sector building

- Building `construction` ("Construction sector", V3 name), category industry, no land slot (urban, like other works). Per level per week: 100 Hands, 2 mechanics, 1 bookkeeper; output 6 CP at the base methods (fallback crews make 5 CP per 100 Hands: an organised firm with its own gear is 20% more productive, which is what makes the sector cheaper than fallback at the start; check that at start wages and prices the sector's cost per CP is 10–20% below the fallback's, and adjust this output, not a gate, if not). Staff hire through the labour market; the seasonal peasant hire that sites use applies to it too.
- Its build cost: 20 CP plus fittings 10 tools.
- Owned, built, expanded, idled, mothballed and switched like every building (investors by expected return on the service price; the state may build and own it through government construction).

### Methods (per CP made)

Frame group (materials per CP; output multiplier):

| Method | Tech | timber | bricks | tools | iron | steel | cement | CP x |
|---|---|---|---|---|---|---|---|---|
| Timber and brick | start | 2.0 | 3.0 | 0.5 | | | | 1.0 |
| Iron framing | the tech that opens puddled/wrought iron framing (pick the closest existing tech) | 1.0 | 1.5 | 0.5 | 0.6 | | | 1.25 |
| Steel frame | the Bessemer/steel tech | 0.5 | 1.0 | 0.5 | | 0.6 | | 1.5 |
| Reinforced concrete | P-21 Hydraulic cement (or a later concrete tech if one exists) | 0.3 | | 0.4 | | 0.6 | 1.5 | 1.75 |

Site power group:

| Method | Tech | per CP | Staff change | CP x |
|---|---|---|---|---|
| Hand and horse | start | | | 1.0 |
| Steam cranes | T-12 Steam cranes and elevators | coal 0.4 | +2 mechanics | 1.3 |
| Electric cranes | P-04 Dynamo | electricity 0.3 | +3 mechanics | 1.6 |

Multipliers multiply (steel frame + electric cranes = 2.4x CP per worker). Use the existing method-group machinery (`methods.json`, `methodsteps.json`, pm groups) rather than new code paths.

## 4. Sites

- Each week a site posts a buy of `construction` in its state for its weekly CP, through the services clearing, bidding the service price (x1.2 for priority sites, as goods). Bought CP add to `workDone`.
- Fallback crews: the part not bought (no sector in the state, or sector sold out) the site does itself exactly as now: Hands at the Hands wage via `payToGroup`, plus timber 2.0, bricks 3.0, tools 0.5 per CP bought by the site at local prices (the "Timber and brick" bill). It does this only when its own cost per CP is below the service price it could not get, i.e. always when supply is short (the service price then rises to the ceiling).
- A building's own bill shrinks to its fittings: drop timber, bricks and the part of tools covered per CP (0.5 x CP); keep everything else (steel in a derrick or machine works, rails, the rest of tools). Retools (equipment bills) are unchanged.
- Shortage logic (`siteShortages`, investors' shortage signal) now looks at the fittings and, for fallback work, at timber/bricks/tools.
- Investors' cost per unit (`unitBuildCost`, candidates) = CP x the 12-month mean construction price + fittings. The Construction screen's "⚒ N Construction" shows CP; the cost line shows money at today's construction price.

## 5. Start

- Give each nation construction sector levels in its main states sized to roughly 60% of its first year's average weekly CP demand (start pipeline + state queue), so prices start near base and the fallback covers peaks. Put them in startBuildings / the start generator, not hard-coded.

## 6. UI

- The building appears in the buildings list and Construction screen like any building, with its methods.
- Market screen lists construction with the services (price, made, used).
- A site's card shows CP bought from the sector vs done by its own crews this week.

## 7. Tests

- A site in a state with a sector buys CP and finishes; with no sector it finishes on fallback crews at a higher cost.
- Method switch: steel frame + electric cranes makes 2.4x CP per worker and buys steel and electricity per CP.
- Unsold sector capacity is not made; losses lead to mothballing like any building.
- Save migration for live sites.
