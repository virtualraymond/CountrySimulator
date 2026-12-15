# Production methods: design for Ledger of Nations

Status: design, ready for implementation. The data block is in `design/pm-data.js` (`PMG` plus four shared groups). It has been machine-checked against `main/index.html`:
- every key in `B` (all 25, including rail and the five service buildings) has an entry;
- every tech key is in the CONTENT CONTRACT;
- every law option exists in `POL`;
- the 1836 defaults reproduce today's `B` recipes exactly.

Names and numbers are our own. Victoria 3 informed only the structure (see `V3-RESEARCH.md` §1 and §7).

---

## 1. Goals

1. **Every building has a choice.** Each building gets one *method* group (the technology tier) and one or two *secondary* groups: power, soil, fuel, finishing or haulage. Factories and mines also get two compact "house rules" groups, the working day and ownership.
2. **Techs unlock, they do not multiply.** Every production `mul:` in `TECH` becomes a method unlock, so the gain now comes with an input bill (see §7). Flat bonuses stay only on non-production techs.
3. **Laws open and close the menu.**
   - Economy sets who owns the works.
   - Labour sets the working day.
   - Land sets farm tenure.
   - Smoke bans the dirtiest methods.
   - Education unlocks skilled machining.
   - Banking and Trade gate exchange and port rules.
4. **Industrialisation creates demand chains.** Each tier up swaps labour for an industrial good, in this order:
   - tools;
   - coal (steam);
   - steel and machinery (engines, rails, presses);
   - electricity, oil and rubber (1880s+).

   A nation that modernises pulls up the price of those goods everywhere. That rewards whoever builds the supply chain and punishes whoever upgrades without one.
5. **The 1836 economy is unchanged.** All defaults are neutral, and the default base method equals today's recipe.
6. **Not much to manage.** Choices are made **per nation per building type**, with optional per-state overrides and an "owners choose" auto mode.

No new goods. All 19 existing goods get new demand from methods: coal, steel, tools, machinery, electricity, oil, rubber, sulphur, fertiliser, cloth, furniture and timber all get new sinks. A new good such as explosives, glass or paper would add a production chain the UI must explain without adding a new decision, so I left them out. Sulphur stands in for explosives and acids.

---

## 2. Data shape

```
PMG[buildingKey] = [ group, ... ]
group  = { g, n, o:[option...], meta? }
option = { k, n, d, req, in, out, emp, icon, om?, im?, fx? }
```

- **`g`** is the group id, unique within the building.
  - `'base'` is the method and carries the **full recipe**.
  - `'own'` is ownership.
  - Any other id (`power soil tenure fuel finish shift haul grounds store latex uph lube grid line fit yard traffic bunker customs admit fund list`) is a **secondary** group, and its options carry **deltas**.
- **`meta:1`** marks a compact group: working day, ownership, tenure, customs, admissions, funding or listing. These show as a slim row of chips under the building, not as full method cards.
- **`req`** is `null` or `{tech, law}`. Every part must hold.
  - `tech` is a key or an array of keys.
  - `law` is `'grp:opt'`, `'grp:a|b'` (any of these) or `'grp:!opt'` (anything but this). `pol(n,grp)` already gives the default (`def`) for the new groups.
- **`in` / `out`**: on base options, the full per-level weekly recipe. On secondary options, signed deltas.
- **`emp`** multiplies `B[k].emp`. Base and secondary multipliers stack multiplicatively.
- **`om` / `im`**: multipliers on all outputs and all inputs, applied after the deltas are summed.
- **`fx`**: non-goods effects. Keys: `sol smoke infra svc pool treas wage ig panic` (see §5).
- **`icon`**: a name from the BRIEF icon list or a good key.

The four shared groups are defined once and reused by reference: `PM_SHIFT`, `PM_OWN`, `PM_POWER(s)` and `PM_HAUL` (through `pmMain(grp, good)`). They must be pasted above `PMG`, and the code must never mutate them. **Rule:** the first option of every group is the 1836 default and needs no tech. Secondary defaults are exactly neutral.

### Effective recipe (per state, per building type)

```
recipe(t,k):                      // cached in t._rc[k]; cleared when a choice, tech or law changes
  sel   = active option of every group (see section 3)
  base  = sel.base
  in    = base.in  + sum(sec.in)     out = base.out + sum(sec.out)   (each good clamped at 0)
  in   *= prod(im)                   out *= prod(om)
  emp   = B[k].emp * prod(all emp)
  fx    = merge: sol/smoke/infra/treas add; svc/pool/wage multiply; ig adds
  return {in,out,emp,fx,sel}
```

Worked example: a textile mill in 1885 with power looms, electric motors and coal-tar dyes.
- in = cotton 3.6, tools .15, electricity .5, sulphur .2, coal .3
- out = cloth (5.2 + .8) × 1.25 = 7.5
- emp = 12 × .8 × .95 = 9.1

---

## 3. Storage, validity, switching

**Storage (save fields; old saves default sensibly):**
- `n.pm = {bk:{g:optKey}}` holds the nation-wide default. Only non-first choices are stored.
- `t.pm = {bk:{g:optKey}}` holds per-state overrides, sparse.
- `n.pmAuto = {bk:1}` means "owners choose" for that building type. It is on for AI nations always and on by default for the player. Changing anything by hand turns it off for that type.
- `t.rt = {bk:{w,m}}` tracks retooling: weeks left and the output factor.
- `t.pmw = {bk:week}` is the week of the last change, for the lock.

**Resolution:** `t.pm[bk][g]`, then `n.pm[bk][g]`, then the first option, then the **first valid** option in list order.

**Validity:** `pmOK(n,opt)` passes when all required techs are known and the law clause holds. When a law or tech change invalidates an active option, the building falls back to the first valid option in that group. It does so silently for AI nations; the player gets a toast such as "Smoke abatement closes the beehive coke ovens in 3 states." Every group always has a valid option. Ownership is the one subtle case: under State enterprise, *Private proprietors* and *Joint-stock* are invalid, so the fallback is *State-run works*.

**Switching cost:**

| Change | Cost |
|---|---|
| Method (`base`) | Retooling: the state's levels of that building produce 50% for 4 weeks. Inputs are bought in full, because machines are being installed. |
| Secondary group | Output 80% for 2 weeks. |
| Meta groups (working day, tenure, customs, admissions, funding, listing) | Immediate, no retooling. |
| Ownership to State-run | The treasury compensates the owners: 15% of the building's build cost × levels. |
| State-run to Private or Joint-stock | The treasury receives 10% (a sale). |
| Co-operative | Free. |
| Fallback forced by a law change | Free. The law change already cost £200k. |

Lock: a state cannot change the same group of the same building type again for 8 weeks.

Changing the nation-wide default retools every state that has no override. The confirm dialog shows the total temporary loss.

**Preview (essential, the "half the fun"):** every option card shows:
- the change in weekly profit at current prices (with tariffs through `tp`);
- the change in jobs, and the jobless people that change would create in this nation;
- the change in each input in the national ledger ("coal +3.4/wk, 9% of the exchange");
- the change in smoke;
- for a gated option, a lock icon plus the tech or law name.

---

## 4. How the AI (and "owners choose") picks

This runs every 13 weeks per nation, staggered by `n.id`, and only for building types the nation owns.

For each building type, use coordinate descent over groups (base first, then each secondary, then the meta groups) for two passes. It is cheap: there are at most four groups of up to four options. Score each candidate selection over the nation's levels of that type:

```
score = sum over states [ levels * ( value(out) - cost(in) - w_n * emp ) ]  +  10 * sum(fx.sol*levels)  - smokePenalty
value(out) = sum out[g] * price[g] * tp(n,g) * min(1, sellable[g])     // sellable = ((lastD+1)/(lastS+1))^.5, as estProfit
cost(in)   = sum in[g]  * price[g] * tp(n,g) / max(.35, avail[g])     // scarce inputs look dearer, so nobody upgrades into a shortage
w_n        = shadow wage = clamp( avgVAperWorker(n) * (1 + 1.5*labourShort - 2*jobless(n)), .15, 4 )
labourShort = share of the nation's states with t.eff < 1
smokePenalty = for states over the smoke threshold: 2 * extra smoke weight * levels (0 under Unchecked industry)
```

Then:
- **Hysteresis:** switch only if the score rises by more than 8%, and by more than the retooling loss ÷ 26 weeks.
- **Meta groups:**
  - AI nations pick ownership by economy law (Private, then Joint-stock once `joint` is known; State-run under State enterprise).
  - They pick the working day from their law: Twelve-hour shifts under Long hours only if national living standard > 9.
  - Tenure is chosen by score.
- **Per-state overrides:** the AI never sets them. "Owners choose" for the player sets the nation default only.
- **Cost:** about 25 types × 2 passes × ~12 evaluations × 9 nations every 13 weeks. That is negligible.

Why this produces Victoria-style divergence: `w_n` is the live labour cost. A crowded, jobless agrarian nation keeps hand methods (cheap labour, scarce machinery). A labour-short industrial nation automates. Both move with the market.

---

## 5. Where it hooks into the simulation (implementation notes)

All of this goes in `js-sim` or a new `js-pm` slot. Edits stay surgical.

1. **`stateEco`.** Replace `const d=B[k]` with `const d=recipe(t,k)`.
   - `jobs` uses `d.emp`.
   - Inputs, outputs and the `utilOf(d)` check use `d.in` and `d.out`.
   - Multiply `m` by `t.rt?.[k]?.m ?? 1`.
   - Drop the `boost` loop: soil groups and power groups replace fertiliser and machinery/electricity boosts. Delete the `B[k].boost=...` loop and `B.farm.boost`.
   - Per building, record `vaK = va - va0` for the fx below.
2. **Railways.** Replace `(1+(hasT(nn,'gauge')?.14:.08)*t.infra)` (in both `stateEco` and `estProfit`) with `(1+t.infraB)`, where `t.infraB = rail levels × recipe(t,'rail').fx.infra`. The `infra` term sums base and traffic. The living-standard "Railways" line keeps using `t.infra`.
3. **Smoke.** `k = sum over buildings of levels × (baseSmoke + fx.smoke)`, where `baseSmoke` is 1 for `IND` and 0 otherwise. Keep the threshold of 12 and the existing formula.
4. **Living standard.** Add a part `['Working conditions', clamp(sum fx.sol × levels, -1.5, 1.5)]` to `t.why`.
5. **Ownership.**
   - **Investor pool:** `n.pool += sum(vaK × fx.pool) × pvRate × (1-tax)`, replacing `gdp × pvRate`. This also fixes State enterprise so it feeds nothing.
   - **Treasury:** `n.treas += sum(vaK × fx.treas)`, shown as a "State works" budget line.
   - **Wages:** the wage line uses `t.gdpW = sum(vaK × fx.wage)` in place of `t.gdp`.
   - **IG:** for each `fx.ig` option used by ≥25% of the nation's levels of a type, add a reason to `grpScore` (for example "twelve-hour shifts in the mills"). Each group is capped at ±2 from PMs.
6. **Service buildings.** Multiply each service effect by `fx.svc`:
   - port +5%/+12%/pact per level;
   - university research 6% per level;
   - hospital +0.6 living standard;
   - exchange tax +5% and pool ×1.5;
   - levee farms +10%.

   `fx.panic` scales the panic damage factor.
7. **Everywhere that reads `B[k].in/out/emp`:**
   - `estProfit`, `valueOf`, `utilNote`, `staffOf`, `stShares`, `QCAP`, the market "makes/uses" lists and the state panel.

   These should call `recipe(t,k)`, or `recipeN(n,k)` (the nation default) when no state is in scope. "Uses" must list goods used by **any** option a nation has unlocked, marked "(with <method>)".
8. **Load migration.** If a save has no `n.pm`, run the AI chooser once for every nation, the player included, with no retooling. Otherwise a 1880 save would lose its tech multipliers and fall back to hand methods.

---

## 6. Laws and methods

| Law group | Option | Effect on methods |
|---|---|---|
| **Economy** | Laissez-faire | Private and Joint-stock only (State-run and Co-op locked). Investors build more. |
| | Mixed economy | All four ownerships possible. State-run works pay 25% of value added to the treasury. |
| | State enterprise | Private and Joint-stock become invalid, so all works fall back to **State-run**. The treasury takes its cut and investors get nothing, which matches the law's "investors build nothing". Co-ops possible with `unions`. |
| **Labour** | Long hours | Unlocks **Twelve-hour shifts**: throughput +15% (inputs too), no new jobs, −0.06 living standard per level, Industrialists +1, Workers −1. *Migration: drop the law's blanket +10% output and cut its −1.5 living standard to −0.5; the hit now scales with how hard you actually work the mills.* |
| | Customary hours | Customary day only. **Relay shifts** (from `dynamo`) are available under every labour law. |
| | Factory acts | Twelve-hour shifts become invalid. Unlocks **Eight-hour day** (+15% jobs, +0.06 living standard per level, Workers +1). *Migration: drop the law's −5% output; keep +1.5 living standard and growth.* |
| **Land** | Enclosure | Unlocks **Enclosed estates** for farm tenure (out ×1.08, −15% hands, −0.04 living standard per level, Landowners +1). Smallholdings become invalid. *Migration: drop the law's +15% farm output.* |
| | Common land / Crown purchases | Unlock **Smallholdings** (+20% farm jobs, +0.04 living standard per level), a jobs sink for crowded farm states. |
| **Factory smoke** | Smoke abatement | Bans the cheap, dirty methods: beehive coke ovens (steel), pyrite roasting (sulphur) and hydraulic sluicing (gold). Each forced fallback is a real output loss, so "clean air" has a visible industrial price. |
| | Unchecked industry | Keeps today's effects. The AI ignores smoke when choosing. |
| **Education** | Public or Compulsory schooling | Unlocks **Precision lathes** in machine works, the only mid-tier machinery method, and **Open admission** at universities. Education is industrial policy. |
| **Banking** | Land mortgage banks | Unlock **Mortgaged improvements** (farm tenure: out ×1.1 for tools). |
| | Free banking | Unlocks the **Kerb market** at the exchange: effects +20%, panics 15% harder. |
| | Central bank | Unlocks **Regulated listings**: panics 30% gentler. |
| **Trade** | Protective tariffs | `tp()` already makes imported goods 20% dearer at home, and the chooser and preview price inputs with `tp`. A tariff-protected nation that imports machinery finds automation dearer, so protection slows mechanisation unless it builds its own machine works. Tariffs also bar **Bonded warehouses**. |
| | Free trade | Unlocks the **Free port** customs option (port effects +20%). |
| **Public spending** | Public works or Grand projects | Unlock **Public infirmary** funding (hospital effects +25%, +40% staff). |
| Borders, Press | – | No method gates. These stay political levers. |

---

## 7. Tech to method unlock map, and the `mul` migration

Each tech's `d` text should become "Unlocks …" and list the methods; the tree UI can use `unlocks.methods`. Remove a production `mul` only where the methods replace it. Keep capacity effects (`cap_*`), oil reveal and non-production effects.

| Tech | Methods unlocked (building: option) | Remove from TECH |
|---|---|---|
| rotation | farm: Crop rotation | `mul.farm .2` |
| pumps | coal/iron: Steam-pumped shafts · gold: Stamp mills · sulfur: Pyrite roasting · oil: Steam cable-tool rigs · steel: Beehive coke ovens · levee: Steam drainage pumps · **all light industry: Stationary steam engines** | `mul` mines .2 |
| loom | textile: Power looms | `mul.textile .25` |
| saw | log: Steam sawmills · fish: Decked smacks · furn: Machine joinery | `mul` log .25, furn .15 |
| trawler | fish: Steam trawlers | `mul.fish .3` |
| gin | cotton: Gin houses | `mul` cotton .3, textile .1 |
| fert | farm: Heavy dressing · cotton: Heavy dressing · chem: Superphosphate · rubber: Planted groves · textile: Chemical bleaching | `mul` chem .3, farm .1 (keep +25% cap) |
| gauge | rail: Standard gauge · log: Logging railways | the .14 rail rule |
| bessemer | steel: Converter steel · coal/iron: Underground rails · oil: Steel tank farms · furn: Sprung upholstery · rail: Heavy steel rails · gold: Hydraulic sluicing | `mul.steel .3` |
| parts | tools: Drop forging · steel: Open-hearth · coal/iron: Steam winding engines · log: Steam yarders · cotton: Steam gins · furn: Bentwood · oil: Pipelines · cannery: Machine-made tins · port: Steam cranes (machine works building stays) | `mul.tools .3` |
| drill | oil: Rotary drilling · machine: Mineral-oil lubrication | `mul` oil .35, rubber .2 (keep reveal) |
| dynamite | coal/iron: Blasting and deep levels | `mul` mines .2 (keep −25% rail cost) |
| canal | log: Flumes · levee: Masonry revetments | `mul` log/coal/farm |
| steamship | fish: Distant-water voyages (port building stays) | `mul.fish .1` |
| organic | chem: Contact process · rubber: Selected seedlings · textile: Coal-tar dyes · steel: By-product coke · gold: Chemical leaching · sulfur: Superheated-water wells · university: Teaching laboratories | `mul` chem .3, rubber .25 |
| vulcan | rubber: Acid coagulation · power: Rubber-insulated cables · motor works: Pneumatic tyres | `mul.rubber .25` and the −40% rubber rule |
| dynamo | **light industry: Electric motors** · all shifts: Relay shifts (power station building stays) | `mul.power .1` |
| turbine | power: Steam turbines | `mul` power .4, steel .15 |
| electric | **light industry: Unit-drive wiring** · textile: Ring frames · steel: Arc furnaces · tools: Machine-pressed · chem: Electro-chemical nitrogen · coal: Coal-cutters · iron: Rock drills · power: Hydro, AC grid · rail: Electric traction · port: Electric gantries · university: Electrical labs · hospital: Electric wards | the "electricity ×2.5" rule and `mul.power .2` |
| reaper | farm: Reapers and threshers | `mul.farm .25` (keep +35% cap) |
| refrig | fish: Iced holds · cannery: Refrigerated lines | `mul` fish .25, cannery .2 (keep +40% wharf cap) |
| combust | farm: Motor tractors · fish: Motor drifters · oil: Engine pumpjacks · power: Oil-fired generators · port: Oil bunkers (motor works building stays) | – |
| assembly | machine: Assembly line · motor works: Moving assembly line | `mul` autos .4, machine .2 |
| tele | rail: Block signalling · exchange: Ticker tape | keep the pact effect |
| medicine | hospital: Antiseptic surgery | keep growth |
| joint | ownership: Joint-stock company | keep |
| unions | ownership: Workers' co-operative | keep |
| customs | port: Bonded warehouses | keep |
| school, civil, bank, sanit, press, university, hospital, exchange, massmedia, canning | – (buildings, laws and flat society effects) | keep |

The result: about 60% of techs now unlock methods; the rest unlock buildings or laws, or keep society effects. That matches `V3-RESEARCH.md` §7.4.

---

## 8. Per-building rationale (short)

- **Farm.** Three axes:
  - *Cultivation* swaps labour for tools, machinery and later oil. Reapers give a farm the same value with 40% fewer hands, and the freed workers are the industrial workforce.
  - *Soil* turns the old fertiliser boost into an explicit purchase, with a +1.6 or +2.8 grain delta.
  - *Tenure* puts the Land law on the farm card.
- **Fishing wharf.** Labour against coal, then oil. The *Grounds* group adds coal and electricity sinks.
- **Logging camp.** Coal and steel sinks. Timber stays cheap because construction devours it.
- **Coal and iron mines.** The backbone. Pumps make a coal mine burn some of its own coal, so the colliery needs less hauled in. Blasting creates the first big **sulphur** demand outside chemicals. Electric cutters and drills link mining to electricity and machinery. *Haulage* is a steel and machinery sink.
- **Gold mine.** The output is fixed-price, so the methods are pure cost/jobs trade-offs. Sluicing is the dirtiest option and is banned by Smoke abatement.
- **Sulphur pit.** Roasting is the smoky early boost. Superheated wells (organic) nearly double output, which feeds blasting, dyes, leaching and acid.
- **Oil derrick.** Few hands and high value. Each tier eats steel or machinery. Combustion turns oil from a niche need into fuel for tractors, drifters, generators and bunkers, so oil prices swing hard after 1880.
- **Cotton and rubber plantations.** Gin and steam gins follow the farm logic. Rubber methods eat fertiliser and sulphur. The real rubber demand comes from insulated cables, tyres and motor works.
- **Textile mill.**
  - *Weaving:* hand → power → automatic looms.
  - *Motive power:* water → steam → motors → unit drive. The power group is the main coal and then electricity sink across light industry.
  - *Finishing:* sulphur and coal for more cloth.
- **Steel works.** Four furnaces with real differences:
  - Converter is the default upgrade.
  - Open-hearth uses less ore and more coal: choose it when iron is dear.
  - The arc furnace has the highest productivity and a big electricity bill.
  - *Fuel:* beehive coke is cheap and dirty; by-product coke makes fertiliser on the side, a second output.
- **Tool works, furniture works, chemical plant, machine works.** One tier per era and a power group. Furniture upholstery is a cloth sink. The chemical plant's base method is very poor (0.28 value per worker), so Superphosphate is a big win, and electro-chemical nitrogen moves demand from sulphur to electricity. Machine works get Precision lathes from education, not tech.
- **Power station.** Coal, turbine, hydro or oil: a fuel hedge. Hydro makes the least current but is immune to coal prices and smoke-free. *Distribution* is a rubber and steel sink.
- **Cannery.** Grain-and-fish rations is an input substitution that pays when fish is dear. The can line adds machinery and electricity.
- **Motor works.** The assembly line makes motorcars profitable; the coachbuilt default barely pays. Timber-framed bodies are a steel-price hedge that is negative at base prices.
- **Railway.** The method sets the per-level `infra` bonus (.08 → .14 → .17 → .20, +.03 for signalling). Each tier eats more coal and steel, so railways become a large steady steel and coal customer.
- **Port, university, hospital, exchange, levee.** Methods multiply the service effect (`svc`) for coal, oil, electricity, sulphur or cloth. Meta groups tie them to the Trade, Education, Spending and Banking laws.

---

## 9. Strategic trade-offs and the demand chain

**Era showcase:**

| Era | Typical move | New demand it creates |
|---|---|---|
| 1836–45 | Crop rotation, steam pumps in mines, steam engines in mills | tools, coal |
| 1845–60 | Power looms, converter steel, standard gauge, steam sawmills, trawlers | coal, iron, steel, tools |
| 1860–80 | Drop forging, reapers, winding engines, open hearth, blasting | machinery, steel, sulphur |
| 1880–1900 | Electric motors and unit drive, arc furnaces, coal-cutters, tractors, oil generators | electricity, oil, rubber, machinery |

**Order of magnitude:**
- Switching 20 textile levels from water to steam adds about 10 coal a week, the output of about 2½ coal-mine levels.
- Switching 15 farm levels to reapers needs 4.5 machinery a week (1½ machine-works levels) and 3 tools. It frees **60 workers**.
- One level of arc furnace needs 1.4 electricity, a third of a coal-fired power level.

So a modernisation wave visibly moves coal, machinery and electricity prices on the exchange. Nations that built those industries first profit from everyone else's upgrades.

**Labour is the hidden currency.**
- Labour-heavy methods keep jobs and keep the Workers content ("work for all").
- Capital-heavy methods raise value added per worker (and wages, through the log-wage line) but throw people out of work unless new factories absorb them.
- The AI's shadow wage and the preview's "jobless it would create" make this readable.

**Tuning knobs (if simulation shows runaway supply):**
- Scale each upper tier's output by 0.9.
- Raise retooling to 6 weeks.
- Raise the AI hysteresis.

Watch these in `__dbg.auto` 30-year runs:
- price index, and the grain price in particular, since farms more than double their potential grain;
- national joblessness;
- coal price after 1850;
- electricity price after 1885.

---

## 10. Interesting decisions the player will face

1. **Steam the mills or not (1840s).** Steam engines give +15% cloth for 0.5 coal per level. If your coal mines are small, the whole continent's mills bidding for coal can make the upgrade a loss. Do you build collieries first, or buy coal and hope?
2. **Reapers and the empty village.** Reapers keep farm value but drop 40% of farm jobs. With factories waiting for hands, it is a windfall. With no factories, joblessness turns the Workers angry. Smallholdings (Common land) can soak up the surplus instead.
3. **Converter or open-hearth.** Iron is dear and coal cheap? Open-hearth. Coal spiking after a modernisation wave? Converter. With electricity cheap, arc furnaces beat both, if you built the power stations.
4. **Twelve-hour shifts.** +15% throughput from every works without building anything, under Long hours. The cost is up to −1.5 living standard in industrial states, angry Workers and border states eyeing better-off neighbours. Passing Factory acts takes the option away and offers the Eight-hour day, which creates jobs.
5. **Who owns the works.**
   - Joint-stock companies feed the investor pool, so private builders do your building.
   - State-run works pay a quarter of value added to the treasury but starve the pool, and the Industrialists sulk.
   - Co-operatives raise local wages and please Workers but fund neither.
   - Switching the Economy law re-papers every factory in the nation.
6. **Clean air has a price.** Smoke abatement closes beehive coke ovens, pyrite kilns and hydraulic sluicing at once. You lose that output overnight. In exchange, industrial towns stop losing living standard to smoke, and electric methods (negative smoke) become the way to grow without it.
7. **Education as industrial policy.** The only mid-tier machinery method, Precision lathes, needs Public schooling. Schooling costs upkeep, yet without it your machine works stay on hand fitting until the assembly line.
8. **The coal hedge in power stations.** Coal dynamos are the cheapest to start. Turbines give more current but eat more coal. Hydro makes less current but never suffers a coal spike. Oil generators help when coal is dear and oil is yours.
9. **Tariffs slow automation.** Protective tariffs make every *imported* input 20% dearer at home. If you import machinery, tractors and unit drive stop paying, so protection only works with your own machine works.
10. **Substitution in a squeeze.** When fish prices spike, canneries switch to grain-and-fish rations. When steel spikes, motor works use timber-framed bodies. Watching the exchange and flipping these secondary methods is the trader's game.

---

## 11. Full table

The table below is generated from `pm-data.js` and checked by script.
- Units are per building level per week.
- **Jobs** is the absolute job count for that option alone (`B.emp × emp`). Multipliers from the other groups stack on top.
- **VA** is value added (outputs minus inputs) at 1836 base prices, before efficiency, railways and laws.
- **ΔVA** is the change from a secondary option.
- Buildings list their shared groups under the name. The power group shows its fuel scale (×s).

| Building | Group | Option | Unlock | Inputs /lvl/wk | Outputs /lvl/wk | Jobs /lvl | Value added at base prices · notes |
|---|---|---|---|---|---|---|---|
| **Farm** | Cultivation | Open-field tillage | 1836 default | – | grain 4 | 10 | VA 8.0 (0.80/worker) |
|  |  | Crop rotation | rotation | tools 0.1 | grain 4.8 | 10 | VA 9.0 (0.90/worker) |
|  |  | Reapers and threshers | reaper | tools 0.2, machinery 0.3 | grain 6 | 6 | VA 8.5 (1.42/worker) |
|  |  | Motor tractors | combust | tools 0.1, machinery 0.3, oil 0.5 | grain 7 | 4 | VA 8.8 (2.20/worker) |
|  | Soil | Manure and fallow | 1836 default | – | – | 10 |  |
|  |  | Fertilised fields | none | fertilizer +0.5 | grain +1.6 | 10 | ΔVA 1.45 |
|  |  | Heavy dressing | fert | fertilizer +1 | grain +2.8 | 10 | ΔVA 2.10 |
|  | Tenure | Customary tenancies | 1836 default | – | – | 10 |  |
|  |  | Enclosed estates | law land:encl | – | – | 8.5 | out ×1.08; sol -0.04 |
|  |  | Smallholdings | law land:!encl | – | – | 12 | sol 0.04 |
|  |  | Mortgaged improvements | law bank:land | tools +0.15 | – | 10 | ΔVA -0.82; out ×1.1 |
| **Fishing wharf** | Fleet | Sail and oar boats | 1836 default | – | fish 3 | 8 | VA 6.6 (0.83/worker) |
|  |  | Decked smacks | saw | timber 0.3 | fish 3.7 | 7.6 | VA 7.6 (1.00/worker) |
|  |  | Steam trawlers | trawler | coal 0.6, tools 0.1 | fish 4.6 | 6 | VA 8.1 (1.34/worker) |
|  |  | Motor drifters | combust | oil 0.5, machinery 0.1 | fish 5.4 | 4.4 | VA 8.8 (2.01/worker) |
|  | Grounds | Inshore grounds | 1836 default | – | – | 8 |  |
|  |  | Distant-water voyages | steamship | coal +0.4 | fish +0.9 | 8 | ΔVA 0.98 |
|  |  | Iced holds | refrig | electricity +0.3 | fish +1.1 | 8 | ΔVA 0.92 |
| **Logging camp** | Felling | Axe and saw gangs | 1836 default | – | timber 4 | 8 | VA 7.2 (0.90/worker) |
|  |  | Steam sawmills | saw | coal 0.4, tools 0.1 | timber 5.4 | 7.2 | VA 8.2 (1.13/worker) |
|  |  | Logging railways | gauge | coal 0.5, steel 0.15, tools 0.15 | timber 6.4 | 5.6 | VA 8.5 (1.53/worker) |
|  | Log haulage | Ox teams | 1836 default | – | – | 8 |  |
|  |  | Flumes and river drives | canal | tools +0.05 | timber +0.6 | 8 | ΔVA 0.81 |
|  |  | Steam yarders | parts | machinery +0.15, coal +0.2 | timber +1.1 | 7.2 | ΔVA 0.28 |
| **Coal mine** <br>+ Haulage, Working day, Ownership | Mining | Pick and shovel | 1836 default | tools 0.3 | coal 4 | 10 | VA 8.3 (0.83/worker) |
|  |  | Steam-pumped shafts | pumps | tools 0.3, coal 0.4 | coal 5.6 | 10 | VA 11.3 (1.14/worker) |
|  |  | Blasting and deep levels | dynamite | tools 0.4, sulfur 0.3, coal 0.4 | coal 6.8 | 9.5 | VA 12.8 (1.34/worker) |
|  |  | Mechanical coal-cutters | electric | tools 0.2, machinery 0.25, electricity 0.5 | coal 8 | 6.5 | VA 14.4 (2.22/worker) |
| **Iron mine** <br>+ Haulage, Working day, Ownership | Mining | Pick and shovel | 1836 default | tools 0.3 | iron 4 | 10 | VA 10.3 (1.03/worker) |
|  |  | Steam-pumped shafts | pumps | tools 0.3, coal 0.4 | iron 5.4 | 10 | VA 13.6 (1.36/worker) |
|  |  | Blasting and deep levels | dynamite | tools 0.4, sulfur 0.3, coal 0.3 | iron 6.6 | 9.5 | VA 15.8 (1.66/worker) |
|  |  | Pneumatic rock drills | electric | tools 0.2, machinery 0.25, electricity 0.5 | iron 7.8 | 6.5 | VA 17.8 (2.74/worker) |
| **Gold mine** <br>+ Working day, Ownership | Workings | Placer workings | 1836 default | tools 0.3 | gold 1 | 8 | VA 8.3 (1.04/worker) |
|  |  | Stamp mills | pumps | tools 0.3, coal 0.5 | gold 1.3 | 8 | VA 10.1 (1.26/worker) |
|  |  | Hydraulic sluicing | bessemer, law air:!clean | tools 0.2, steel 0.1 | gold 1.5 | 4.8 | VA 13.3 (2.77/worker); sol -0.03 |
|  |  | Chemical leaching | organic | tools 0.3, coal 0.3, sulfur 0.4 | gold 1.7 | 7.2 | VA 13.2 (1.83/worker) |
| **Sulphur pit** <br>+ Working day, Ownership | Extraction | Hand-dug pits | 1836 default | tools 0.3 | sulfur 3 | 8 | VA 8.8 (1.11/worker) |
|  |  | Pyrite roasting kilns | pumps, law air:!clean | tools 0.3, coal 0.6 | sulfur 4.2 | 8 | VA 11.6 (1.44/worker); smoke 1, sol -0.03 |
|  |  | Superheated-water wells | organic | tools 0.2, coal 1, machinery 0.15 | sulfur 5.5 | 4.8 | VA 14.4 (3.01/worker) |
| **Oil derrick** <br>+ Working day, Ownership | Drilling | Spring-pole wells | 1836 default | tools 0.5 | oil 3 | 6 | VA 10.8 (1.79/worker) |
|  |  | Steam cable-tool rigs | pumps | tools 0.5, coal 0.4 | oil 3.8 | 6 | VA 13.3 (2.22/worker) |
|  |  | Rotary drilling | drill | tools 0.3, steel 0.3, coal 0.5 | oil 5.2 | 5.4 | VA 18.7 (3.46/worker) |
|  |  | Engine pumpjacks | combust | tools 0.2, steel 0.2, machinery 0.25 | oil 6 | 4.2 | VA 22.7 (5.40/worker) |
|  | Storage | Wooden barrels | 1836 default | – | – | 6 |  |
|  |  | Steel tank farms | bessemer | steel +0.15 | oil +0.5 | 6 | ΔVA 1.35 |
|  |  | Pipelines | parts | steel +0.3 | oil +0.9 | 5.4 | ΔVA 2.25 |
| **Cotton plantation** <br>+ Ownership | Cultivation | Hand-picked fields | 1836 default | – | cotton 4 | 12 | VA 9.6 (0.80/worker) |
|  |  | Gin houses | gin | tools 0.15 | cotton 5.2 | 10.8 | VA 11.7 (1.08/worker) |
|  |  | Steam gins and presses | parts | tools 0.1, coal 0.3, machinery 0.15 | cotton 6 | 8.4 | VA 11.9 (1.42/worker) |
|  | Soil | Unimproved soil | 1836 default | – | – | 12 |  |
|  |  | Fertilised rows | none | fertilizer +0.4 | cotton +1.2 | 12 | ΔVA 1.48 |
|  |  | Heavy dressing | fert | fertilizer +0.8 | cotton +2.1 | 12 | ΔVA 2.24 |
| **Rubber plantation** <br>+ Ownership | Cultivation | Wild tapping | 1836 default | – | rubber 2.5 | 12 | VA 10.0 (0.83/worker) |
|  |  | Planted groves | fert | fertilizer 0.2, tools 0.1 | rubber 3.3 | 12 | VA 11.9 (1.00/worker) |
|  |  | Selected seedlings | organic | fertilizer 0.3, tools 0.15 | rubber 4.3 | 10.8 | VA 15.3 (1.42/worker) |
|  | Latex | Smoked sheets | 1836 default | – | – | 12 |  |
|  |  | Acid coagulation | vulcan | sulfur +0.15 | rubber +0.6 | 12 | ΔVA 1.88 |
| **Textile mill** <br>+ Motive power (x1), Working day, Ownership | Weaving | Hand looms | 1836 default | cotton 3 | cloth 4 | 12 | VA 8.8 (0.73/worker) |
|  |  | Power looms | loom | cotton 3.6, tools 0.15 | cloth 5.2 | 9.6 | VA 11.3 (1.18/worker) |
|  |  | Ring frames and automatic looms | electric | cotton 4.4, machinery 0.3, tools 0.1 | cloth 6.6 | 6.6 | VA 12.9 (1.95/worker) |
|  | Finishing | Grey cloth | 1836 default | – | – | 12 |  |
|  |  | Chemical bleaching | fert | sulfur +0.2 | cloth +0.4 | 12 | ΔVA 0.90 |
|  |  | Coal-tar dyes | organic | sulfur +0.2, coal +0.3 | cloth +0.8 | 12 | ΔVA 1.75 |
| **Steel works** <br>+ Working day, Ownership | Furnaces | Puddling furnaces | 1836 default | iron 3, coal 2 | steel 3.5 | 14 | VA 7.0 (0.50/worker) |
|  |  | Converter steel | bessemer | iron 3.6, coal 2.2 | steel 5.2 | 11.2 | VA 14.9 (1.33/worker) |
|  |  | Open-hearth furnaces | parts | iron 3.2, coal 3, machinery 0.15 | steel 5.8 | 11.2 | VA 16.5 (1.47/worker) |
|  |  | Electric arc furnaces | electric | iron 3.4, coal 0.5, electricity 1.4 | steel 6.2 | 7.7 | VA 18.8 (2.44/worker); smoke -0.5 |
|  | Fuel | Raw coal | 1836 default | – | – | 14 |  |
|  |  | Beehive coke ovens | pumps, law air:!clean | coal +0.6 | steel +0.8 | 14 | ΔVA 3.30; smoke 0.8, sol -0.04 |
|  |  | By-product coke ovens | organic | coal +0.8, machinery +0.1 | steel +0.8, fertilizer +0.5 | 14 | ΔVA 3.75; smoke 0.2 |
| **Tool works** <br>+ Motive power (x1), Working day, Ownership | Forging | Smithies | 1836 default | steel 1, iron 0.6, timber 1.2 | tools 3.5 | 10 | VA 9.3 (0.93/worker) |
|  |  | Drop forging | parts | steel 1.4, iron 0.4, timber 1, coal 0.4 | tools 4.8 | 8 | VA 14.0 (1.75/worker) |
|  |  | Machine-pressed tools | electric | steel 1.8, timber 0.8, machinery 0.25 | tools 5.6 | 5.5 | VA 16.6 (3.01/worker) |
| **Furniture works** <br>+ Motive power (x0.8), Working day, Ownership | Workshop | Cabinetmakers | 1836 default | timber 2.5 | furniture 3 | 10 | VA 9.0 (0.90/worker) |
|  |  | Machine joinery | saw | timber 3, tools 0.1 | furniture 3.9 | 8.5 | VA 11.6 (1.36/worker) |
|  |  | Bentwood and mass assembly | parts | timber 3.4, tools 0.1, machinery 0.2 | furniture 4.8 | 6 | VA 13.3 (2.22/worker) |
|  | Upholstery | Plain wood | 1836 default | – | – | 10 |  |
|  |  | Upholstered | none | cloth +0.4 | furniture +0.6 | 10 | ΔVA 1.10 |
|  |  | Sprung upholstery | bessemer | cloth +0.4, steel +0.1 | furniture +0.9 | 10 | ΔVA 1.85 |
| **Chemical plant** <br>+ Motive power (x1), Working day, Ownership | Process | Lead-chamber acid | 1836 default | sulfur 2, coal 1 | fertilizer 3.5 | 10 | VA 2.8 (0.28/worker) |
|  |  | Superphosphate works | fert | sulfur 2.2, coal 1 | fertilizer 5 | 9 | VA 7.3 (0.81/worker) |
|  |  | Contact process | organic | sulfur 2.4, coal 0.8, machinery 0.1 | fertilizer 6 | 7.5 | VA 9.8 (1.31/worker) |
|  |  | Electro-chemical nitrogen | electric | sulfur 1, electricity 1.5 | fertilizer 6.2 | 5.5 | VA 10.7 (1.95/worker); smoke -0.3 |
| **Machine works** <br>+ Motive power (x1.3), Working day, Ownership | Shop floor | Hand fitting | 1836 default | steel 1.5, tools 0.5 | machinery 3 | 12 | VA 12.3 (1.02/worker) |
|  |  | Precision lathes | law edu:public or compulsory | steel 1.8, tools 0.6 | machinery 4 | 10.8 | VA 17.9 (1.66/worker) |
|  |  | Assembly line | assembly | steel 2.2, tools 0.4, electricity 0.6 | machinery 5 | 7.2 | VA 21.6 (3.00/worker) |
|  | Lubrication | Tallow and lard | 1836 default | – | – | 12 |  |
|  |  | Mineral-oil lubrication | drill | oil +0.2 | machinery +0.35 | 12 | ΔVA 1.90 |
| **Power station** <br>+ Ownership | Generation | Coal-fired dynamos | 1836 default | coal 2 | electricity 4 | 6 | VA 15.0 (2.50/worker) |
|  |  | Steam turbines | turbine | coal 2.4, machinery 0.1 | electricity 6 | 4.8 | VA 23.2 (4.83/worker) |
|  |  | Hydro-electric dam | electric | steel 0.2, tools 0.1 | electricity 3.4 | 3 | VA 15.3 (5.08/worker); smoke -1 |
|  |  | Oil-fired generators | combust | oil 1.4, machinery 0.1 | electricity 5.2 | 3.6 | VA 18.9 (5.25/worker); smoke -0.4 |
|  | Distribution | Local mains | 1836 default | – | – | 6 |  |
|  |  | Rubber-insulated cables | vulcan | rubber +0.2 | electricity +0.6 | 6 | ΔVA 2.20 |
|  |  | Alternating-current grid | electric | steel +0.2, rubber +0.1 | electricity +1.2 | 6 | ΔVA 4.40 |
| **Cannery** <br>+ Working day, Ownership | Recipe | Tinned fish | 1836 default | fish 2, steel 0.3 | canned 3 | 10 | VA 5.8 (0.58/worker) |
|  |  | Grain-and-fish rations | none | fish 1, grain 1.6, steel 0.3 | canned 3 | 10 | VA 4.8 (0.48/worker) |
|  | Can line | Hand-soldered tins | 1836 default | – | – | 10 |  |
|  |  | Machine-made tins | parts | machinery +0.15, steel +0.05 | canned +1 | 7.5 | ΔVA 2.50 |
|  |  | Refrigerated lines | refrig | electricity +0.4, machinery +0.1 | canned +1.5 | 7 | ΔVA 3.20 |
| **Motor works** <br>+ Working day, Ownership | Assembly | Coachbuilt motorcars | 1836 default | steel 2, rubber 1, oil 0.8, machinery 0.8 | autos 1.5 | 14 | VA 4.0 (0.29/worker) |
|  |  | Moving assembly line | assembly | steel 2.6, rubber 1.3, oil 0.9, machinery 1, electricity 0.5 | autos 2.7 | 9.1 | VA 18.6 (2.05/worker) |
|  | Body and tyres | Pressed-steel bodies | 1836 default | – | – | 14 |  |
|  |  | Timber-framed bodies | none | steel -0.6, timber +1.2 | autos -0.1 | 14 | ΔVA -0.56 |
|  |  | Pneumatic tyres | vulcan | rubber +0.3 | autos +0.15 | 14 | ΔVA 1.80 |
| **Railway** | Track and engines | Iron rails | 1836 default | tools 0.6, steel 0.3 | – | 4 | infra 0.08 |
|  |  | Standard gauge | gauge | tools 0.5, steel 0.4, coal 0.6 | – | 4 | infra 0.14 |
|  |  | Heavy steel rails | bessemer | tools 0.4, steel 0.7, coal 0.9 | – | 4.4 | infra 0.17 |
|  |  | Electric traction | electric | tools 0.3, steel 0.5, electricity 0.8 | – | 3.6 | infra 0.2 |
|  | Traffic control | Timetable working | 1836 default | – | – | 4 |  |
|  |  | Block signalling | tele | tools +0.1 | – | 4 | ΔVA -0.55; infra 0.03 |
| **Port** | Cargo handling | Sailing wharves | 1836 default | timber 0.4, tools 0.2 | – | 8 |  |
|  |  | Steam cranes | parts | timber 0.2, tools 0.2, coal 0.5, machinery 0.1 | – | 6 | svc 1.3 |
|  |  | Electric gantries | electric | tools 0.2, electricity 0.5, machinery 0.15 | – | 4.4 | svc 1.5 |
|  | Bunkers | Ships fend for themselves | 1836 default | – | – | 8 |  |
|  |  | Coaling station | none | coal +1 | – | 8.8 | ΔVA -2.50; svc 1.15 |
|  |  | Oil bunkers | combust | oil +0.6 | – | 8 | ΔVA -2.70; svc 1.25 |
|  | Customs | Customs house | 1836 default | – | – | 8 |  |
|  |  | Free port | law trade:free | – | – | 8 | svc 1.2 |
|  |  | Bonded warehouses | customs, law trade:!tariff | timber +0.1 | – | 8.8 | ΔVA -0.18; svc 1.25 |
| **University** | Teaching | Lecture halls | 1836 default | furniture 0.3 | – | 4 |  |
|  |  | Teaching laboratories | organic | furniture 0.3, sulfur 0.2, coal 0.3 | – | 4.4 | svc 1.35 |
|  |  | Electrical laboratories | electric | furniture 0.3, electricity 0.5, machinery 0.1 | – | 4.8 | svc 1.6 |
|  | Admissions | Gentlemen scholars | 1836 default | – | – | 4 |  |
|  |  | Open admission | law edu:public or compulsory | furniture +0.2 | – | 6 | ΔVA -0.90; svc 1.25 |
| **Hospital** | Practice | Charity wards | 1836 default | cloth 0.2 | – | 5 |  |
|  |  | Antiseptic surgery | medicine | cloth 0.3, sulfur 0.15 | – | 5 | svc 1.4 |
|  |  | Electric wards | electric | cloth 0.3, sulfur 0.1, electricity 0.4 | – | 5.5 | svc 1.7 |
|  | Funding | Charitable subscription | 1836 default | – | – | 5 |  |
|  |  | Public infirmary | law spend:works or grand | cloth +0.1 | – | 7 | ΔVA -0.40; svc 1.25 |
| **Stock exchange** | Trading floor | Open-outcry floor | 1836 default | – | – | 3 |  |
|  |  | Ticker tape | tele | electricity 0.2, furniture 0.1 | – | 3 | svc 1.3 |
|  | Listing rules | Open listing | 1836 default | – | – | 3 |  |
|  |  | Kerb market | law bank:free | – | – | 3 | svc 1.2, panic 0.15 |
|  |  | Regulated listings | law bank:central | – | – | 3.9 | panic -0.3 |
| **Levee** | Works | Earthen banks | 1836 default | – | – | 2 |  |
|  |  | Masonry revetments | canal | timber 0.3, tools 0.1 | – | 2 | svc 1.5 |
|  |  | Steam drainage pumps | pumps | coal 0.6, tools 0.1 | – | 2 | svc 1.8 |

Shared groups (multipliers; deltas scale as shown):

| Group | Option | Unlock | Inputs | Outputs | Jobs × | Effects |
|---|---|---|---|---|---|---|
| Working day | Customary day | 1836 default | – | – | 1 |  |
|  | Twelve-hour shifts | law lab:long | – | – | 1 | out ×1.15; in ×1.15; sol:-0.06, ig:ind:1, work:-1 |
|  | Relay shifts | dynamo | – | – | 1.45 | out ×1.35; in ×1.35; sol:-0.02 |
|  | Eight-hour day | law lab:acts | – | – | 1.15 | sol:0.06, ig:work:1 |
| Ownership | Private proprietors | law eco:!state | – | – | 1 | pool:1 |
|  | Joint-stock company | joint, law eco:!state | – | – | 0.95 | pool:1.5, ig:ind:1 |
|  | State-run works | law eco:mid or state | – | – | 1.08 | pool:0, treas:0.25, ig:ind:-1 |
|  | Workers’ co-operative | unions, law eco:mid or state | – | – | 1 | pool:0, wage:1.25, ig:work:1, ind:-1 |
| Motive power (s=1) | Water wheels and muscle | 1836 default | – | – | 1 |  |
|  | Stationary steam engines | pumps | coal +0.5 | – | 1 | out ×1.15; smoke:0.3 |
|  | Electric motors | dynamo | electricity +0.5 | – | 0.95 | out ×1.25; smoke:-0.3 |
|  | Unit-drive wiring | electric | electricity +0.8, machinery +0.1 | – | 0.9 | out ×1.45; smoke:-0.4 |
| Haulage | Pit ponies and tubs | 1836 default | – | – | 1 |  |
|  | Underground rails | bessemer | steel +0.15 | mined good +0.7 | 1 |  |
|  | Steam winding engines | parts | machinery +0.1, coal +0.2 | mined good +1 | 0.9 |  |


## Implementation notes (pkg-pm)

Tuning added while balancing, all in the js-extra2 slot:

- **Shortage penalty.** A short input now cuts output in proportion to its share of the input bill: `1-.65*(1-avail)*share`. Before, every input had a flat `.35+.65*avail` factor, so one scarce minor input sank a whole chain.
- **Pent-up demand (`PEND`).** When a chooser runs its dry pass and finds a better set that it cannot adopt because an input is missing, it records the extra inputs. `PEND` raises the price target and the investors' future-demand estimate. This is how power stations, machine works and chemical plants get built before anyone can use them.
- **Productivity and demand (`_rho`).** `_rho` is a nation's labour productivity: the jobs its 1836 methods would need divided by the jobs its current methods need. Consumption of manufactures scales with `_rho^PM_RHO` (PM_RHO = 1.5).
- **Cheap goods find buyers (`pmEl`).** Manufactures priced below their base price gain extra buyers, capped at ×2.2.
- **Price target.** The price target is also scaled by `sqrt(util)`.
- **Self-inputs.** Goods a building both uses and makes (coal in a coal mine) are netted inside the recipe.
- **Pace of change.** Each nation retools at most 2 building types per quarter. Hysteresis is 8% of costs or half of revenue.

Results: three `__dbg.auto` games to 1900 ({tech,rail,full}), as player nations 0, 3 and 6. World GDP in 1900 was 131k, 139k and 125k, against 84k, 88k and 76k before methods. 1836–45 stayed within about ±10% of the old figures. No NaN in any game.

## Review fixes (pkg-pm, second pass)

These supersede the matching numbers in section 11 and in `design/pm-data.js`. `index.html` is the source of truth.

- **Top tiers are trade-offs.** In 1836 the shadow wage sits at its floor (two thirds of the workforce has no paid work), so before this pass every new tier won on profit alone. The electric-era top tiers now make *less* profit per level than the tier before them at 1836 prices and use far fewer hands. They pay once wages are about 0.2–0.4 (£k per thousand workers) or once machinery and electricity are cheap. Re-priced: coal-cutters (machinery 0.5, electricity 0.9), rock drills (0.5, 1.0), sulphur wells (coal 1.6, machinery 0.5), pumpjacks (steel 0.4, machinery 0.7), motor drifters (oil 0.8, machinery 0.15), logging railways (coal 0.7, steel 0.3), steam gins (machinery 0.35), selected seedlings (rubber 3.5, fertiliser 0.5), ring frames (machinery 0.75), open hearth (coal 3.4, machinery 0.2), arc furnaces (electricity 2.4), pressed tools (steel 2.1, machinery 0.6), bentwood (timber 3.8, machinery 0.5), nitrogen fixation (electricity 2), assembly line (steel 2.6, electricity 1.4), motor tractors (oil 0.6). `pmTierCheck()` (logged on test pages) fails if a top tier again beats the tier before it on both profit and hands.
- **Scoring sees gluts.** `pmScore` caps a good's output at what the type sells today (`util`). The plant then runs part-time on the new method and buys inputs and keeps its core crew to match. An upgrade into a glut is judged on the inputs and labour it saves.
- **PEND.** The strict pass measures input scarcity against capacity (`0.9×CAP`), not throttled sales. PEND is recorded only for inputs whose capacity is really short (`util ≥ 0.9`). It is smoothed 50/50 each quarter rather than reset, and its price effect is capped at half of demand plus 10. It is saved (`pd`).
- **Hydro needs highlands** (`req.geo:'hydro'`, `mtn > 0.3`). Elsewhere a station whose nation default is hydro falls back to turbines, or to coal-fired dynamos.
- **Demand.** The productivity term `_rho^1.5` and `pmEl` apply only to manufactures (cloth, furniture, canned food, motorcars), not to oil and rubber.
- **Prices.** The price target uses `sqrt(max(0.64, util))`, so idle capacity cuts owners' margins rather than pushing the price down twice.
- **Retooling** halves inputs as well as output. A railway's bonus is also halved while it retools.
- **Ownership changes.** A state that changes owner drops its method overrides, retooling and locks. Its new owner's defaults apply from the next week.
- **Locks and payments** are enforced in `pmApply` for hand-made changes. A state changed in the last 8 weeks keeps its method as an override. A buy-out the treasury cannot pay is refused.
- **Labour law AI.** With Trade unions, living standard ≥ 10 and under 6% jobless, an AI may pass Factory acts. The working-conditions living standard cap is ±3 per state.
