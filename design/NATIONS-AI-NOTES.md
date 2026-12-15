# National archetypes and the archetype AI: implementation notes (package nat)

What was built from `design/NATIONS-AI.md`, where it differs, and what the balance league found.

## Where things are

- All new code is in the `js-extra2` slot of `index.html` (search `national archetypes, Destiny and the archetype-aware AI`),
  CSS in `css-extra2`. Call sites outside the slot are one-line hooks (listed in the slot's comment on modifier keys).
- `ARCH` (nine archetypes), `ARK`, `ARCH_DCS` (nine unique decisions, pushed into the journal's `DCS`), `CHAIN`,
  `ARCH_PM` + `ARCH_WAGE` (documented, **not wired**: for the production-methods package).
- `assignArch()` is deterministic (z-scored fits, best of 9! assignments, no `R()`); seed 1847 gives the design table
  (Yorsevholm city, Wensolmark mar, Ulith brd, Ranova sch, Rosrosmark pop, Cascoren fro, Joror pla, Roslunsund min, Tirholm ind).
- `archInit()` replaces the random `aiPolicies()` and the `n.id%2` / `n.id%3` starting industry. `archBase()` sets
  `s0, g0, r0, p0` for every nation after the opening market is primed. `start()` no longer wipes the player's laws:
  the nation keeps its archetype laws, except that `archCalm()` reverts any law that would start an interest group angry
  (without it, the Counting-House Republic's free trade made Landowners furious and states revolted in the first year).
- Saves: `o.nt` (`natSave`/`natLoad`): arch, t0, p0, emancipation, grain exchange, convertibility, congress, tech weeks,
  charter renewal, AI freeze and counters. Traits are ordinary modifiers (saved by the sim). An old save without `o.nt`
  gets the same archetypes from the map and the traits, not the starting bonuses.

## Modifier keys

Wired: out_coast, out_inland, out_cap, out_ind, out_per_tech (max +15%), cost_<b>, cost_ind, pact_max (player slots and
AI pact cap), div, inv_cost, land_cost, claim, claim_def, admin, gold, loan_rate, lend, tech_cost, uni, won_cost, export,
price_<g>, floor_<g>, slots, pool (player's investors only: AI governments have no investor pool), panic, prestige_tech.
All have plain-English lines in modifier chips (`archFxText`, hooked into `modFxText`).

Dropped, on purpose: `emp_<b>` (no archetype needed it), `dec_cost` (no archetype needed it), `wage` (belongs to the
PM chooser; listed as `ARCH_WAGE` for the PM package).

## AI (`aiSched`, replaces the body of `aiTurn`)

Smooth tax controller towards a reserve multiple; AI-to-AI loans (`n.owe`, lender's `n.lent`); emergency freeze;
chain-aware building (`chainBonus`, archetype weights, strategic chain step at 1.5x payback, labour fit, ambition pull)
with a 4-week rest after a fruitless scan; service buildings by archetype; research by value per cost with archetype
weights and high weight on living-standard discoveries; university grants; law campaigns for every AI under the
player's rules (values in percent of output, archetype priors, interest groups); decisions and the archetype decisions,
taken quietly; state decrees (order, relief, health, settlement); diplomacy by personality (investment abroad,
distressed purchases only from a power below half its reserve, land, prospecting, great works); complementary trade
pacts; the stall ladder from 3.8; ambitions and Destiny for every nation.

Design deviations: `pHat` projected prices were not put into `estProfit` (it also drives the player's Best investments
list); the market's glut check already rules out almost every plant after the 1850s.

## Balance (league: `bash tools/mkff.sh; python tools/mk_league.py; python tools/league.py shuffle|natural|bot RUNS`)

Results are in the package's final report. Main findings while tuning:
- Living standard is the strongest long-run lever in this economy: population growth is exponential in it, and
  consumption follows population. Archetypes with living-standard penalties fell behind until their maluses were halved
  and growth bonuses added (Iron Roads, Crowded Provinces).
- Treasuries still pile up after 1870: the exchange is glutted, so there are few profitable plants left, and the
  player-rule sinks (spending law, decrees, great works) do not absorb a surplus of several thousand a week.
