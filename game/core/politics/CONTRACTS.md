# Phase 5 politics contract (P5-politics)

Spec: `specs/P5-politics.md` (its Reconcile block wins), `specs/INDEX.md` R1-R32, Q1-Q10. ARCHITECTURE rules apply: no DOM, no `Math.random`, `core/dmath.js` only, typed arrays, reason records on change, money only through `pay` / `people.hhPayIn` / `hhPayOut`.

## Files

| File | Holds |
| --- | --- |
| `consts.js` | group / law-group ids, mirrors, every table of numbers (approval, moods, leaders, FX, CAMPAIGN, UNREST, EVENTS, REV, CHARTER, DIPLO) |
| `inputs.js` | `gather(ctx)` -> `pin` (people facade, fiscal rates, weekly output, `politics.fix` overrides) |
| `laws.js` | law table index, voluntary campaign eligibility below 25 legitimacy, `enact` (writes P1-P3 fields and the mirrors), windows, memories, buy-out, `applyFx` -> `world.lawFx` |
| `elections.js` | ruler succession, confidence, election results, cabinet eligibility and a shared legitimacy breakdown for proposals and the current government |
| `groups.js` | leanings, clout, approval (9 parts), moods, mood outputs, demands, leaders, temperament, calculated wants |
| `unrest.js` | unrest target and step (`1 - 0.8^w`), `composeOut` -> `outMult` / `offerMult` (S x 4 classes) |
| `campaigns.js` | Only cabinet parties and independents vote on laws and budget acts. Movements add separate pressure. Approval reflects all groups. Odds (S, W, p, q, a), weekly cost, draws, promises, `budgetAct` |
| `events.js` | L01 L02 H05 L06 L03 L07 L10 and the petition card; defiant actions; queued payments |
| `revolution.js` | L11, concede / crush / regime falls, `pushLaws` |
| `diplomacy.js` | `world.diplo`: relations, agreements, tariff wars, defaults, sway; the tariff / lending hooks |
| `commands.js` | startCampaign, cancelCampaign, concede, patronage, decree (card only), proposeAgreement, improveRelations, recallEmbassy, cancelAgreement, retaliate, truce, set_law |
| `checks.js` | law-mirror, clout-sum, ranges, one-campaign |

`core/stages/politics.js`: `initPolitics` (createSim), `runPolitics` (month end, after the book roll and research), the hooks of INDEX s.3, `COMMANDS`.

## Month-end order (s.3.2)

gather -> diplomacy -> mirrors -> clout (first run: leanings, leaders, ruling) -> year end (month 11) -> edges, approval, moods, defiant actions, mood outputs, demands -> temperament -> unrest -> queued payments, events -> revolution -> campaigns, promises, buy-out -> lawFx, outputs, expiry, rings.

## Known stand-ins and deviations

- `lendOpen` cannot tell who is lending: the owners' `agree >= 2` rule is not applied (relations rule only).
- Union members are not barred from embargoing each other (that check sits in `trade/tariffs.js`, not this package).
- L06 moratorium writes `loan.pausedUntil`; P3 does not read it yet.
- `lawWageFloor`: Wage boards = 1.2 x `households.basicCost[s]` (Basic basket per worker of the state's wage professions, written weekly by `households.setBudgets`, AUDIT-labour L5); union floor 0.
- AI answers proposals at once (`aiAccepts`); L11 and other cards of AI nations are answered by P7's cabinet at the next cards step.
- Scenario-tool `politics.fix` also takes `lsr` (living-standard ratio per state x profession) to pin the ratio of actual to expected living standards. Monthly gains use SRC_R and SRC_L in state percentage points, weighted by monthHeads. Weekly history stores thousands of radicals and loyalists for each state at 53 endpoints.
