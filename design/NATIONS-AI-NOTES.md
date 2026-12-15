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

## Review fixes (fixer pass)

Correctness: picking a nation mid-game keeps the ambitions its AI already fulfilled (no double pay-out); the AI's
public-spending law has hysteresis (up at 5x / 2.5x the reserve, down below 3x / 1.2x) and changes at most once in five
years (`n._spw`, saved), so spending campaigns fell from about 30% of all weeks to 5-8%; the end screen and Journal count only
the ambitions open to the nation; pre-archetype saves load with `t0=0`; a state decree lapses when its state changes hands
(`t._dco`, the owner who set it); a pending Navigation Company renewal is saved (`n.nvp`) and re-queued on load; duplicate
check in decisionsFor removed. `aiPolicies()` and the old `aiTurn` body (behind `ARCHAI`) are dead code, kept for the merge.

AI: lawU values a law's living standard as growth over ten years (`e+=s*.0156`, acts' growth bonus explicitly), with a floor
of .01 under the living-standard weight and enclosure valued only where farms are 30%+ of plants; archetype priors 6 a step.
On seed 1847 seven of nine AIs now adopt the Factory Acts (1860-1875). Living-standard discoveries are valued as a share of
output (`solV`), so small powers research schooling and sanitation. Chain buildings x1.35 all game, the chain stays
"strategic" up to half a level per state, off-chain consumer goods x0.8 for Forge, Bullion and Frontier; a rich AI (4x
reserve) accepts 1.5x payback and a lower glut cut; archetype techs x1.5 after 1870; AIs may borrow to build their chain and
invest abroad without a pact (+25%); relief decrees below living standard 8.5 (where states defect). Rival notices only for
archetype and once-only decisions.

Balance: prestige counts output as 1.5*gdp^0.75 (diminishing returns); small powers get up to £1,500k more at the start and a
"Compact Realm" builder crew below 70% of the mean population; the Frontier Union presses claims at 1.6x standing and buys
from any distressed neighbour (at its land discount); on Standard the AI needs 2.2x / 2.6x the player's standing to claim
(Hard keeps 1.5x / 2x, Gentle 3x / 3.5x). Trait tweaks: Forge +12% factories, ironmasters' floor price 80% for steel and
tools, smoke +5%, claim defence +20%, no starting dirty-air law, eco prior mid; Granary growth .00008 and living standard
+0.3; Frontier growth .00009; Teeming growth .00005 and building +10%; Planters' wharves +25%, Gang Labour −0.25 and an
unrest floor of 10% (new key `unrest_min`), emancipation from 1850 when living standard is under 13; Bullion −0.1.
Destiny goals were re-set from a yearly probe so the three tiers land around 1845 / 1860 / 1880; Frontier's are reordered
(rails, settled west, sea to sea; keys kept). Learning-curve pips re-rated (mar 2, ind 2, sch 2, city 1).

Interface: trait chips on the pick screen no longer start the game; chip numbers show two decimals where needed; the state
panel shows one archetype badge instead of the three traits, My nation lists the traits only in the archetype box; Gang
Labour's national part is "Gang Labour (research)"; Mortgage the harvest is a loan (16 weeks of output now, 110% repaid over
a year, plantations −10%); the Great Levy holds unrest at 20%+; decisions that cost nothing read "Enact".

League tooling: `league.py` prints Destiny week-1 values, how often each is met and the median year; mode `botai` runs the
player's nation with the archetype AI under the player's rules (taking the first affordable event option).
