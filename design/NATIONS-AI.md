# Ledger of Nations: national archetypes and a competent AI

Design document only. Another agent implements it. Do not paste it in blindly: every hook below names the function in
`main/index.html` that it changes. Read with `main/BRIEF.md` (modifier API, law groups, tech keys, decisions) and
`V3-RESEARCH.md` §5, §6 and §7.9.

Written 15 Dec 2026 against `main/index.html` at commit 20a77cf. The `pol`, `tech`, `journal` and `sim` packages were
read in their worktrees (`polc/`, `techc/`, `jourc/`, `sim/`). `design/PM-DESIGN.md` did not exist yet, so section 1.4
uses a neutral PM format. Adapt it to that file when it lands.

---

## 0. What the code does today (findings that shape this design)

### 0.1 The nations are procedural but fixed

The world comes from the seed `let sd=1847;` (index.html line 216). Terrain, states, resources, capitals, names and
borders all come from the one `R()` stream. The seed is a constant, so **every game currently has the same 9 nations**.
Section 3 of the nation code picks the capitals: `caps[0]` is the most populous state, and each later capital is the
populous state farthest from those already chosen. Nations then grow 5 to 12 states by flood fill.

Seed 1847 produced these nations. I measured them by running the generation code in node; deposits count discovered
levels plus half the hidden ones:

| id | Nation | States | Pop | Coastal | Terrain | Stand-out deposits |
|---|---|---|---|---|---|---|
| 0 | Kingdom of Yorsevholm | 5 | 3,803 | 60% | 2 highlands, 2 plains | capital holds 34% of all people; coal 32, fish 15 |
| 1 | Republic of Wensolmark | 6 | 4,641 | 83% | 4 forest | timber 52, fish 22, grain 35 |
| 2 | Grand Duchy of Ulith | 6 | 4,256 | 83% | 3 plains, steppe | grain 35, fish 25 (the most), iron 17 |
| 3 | Empire of Ranova | 6 | 4,198 | 67% | mixed | coal 35, timber 42, cotton 12; nothing extreme |
| 4 | Commonwealth of Rosrosmark | 10 | 7,208 | 50% | mixed | the biggest by far: grain 50, iron 25 |
| 5 | Principality of Cascoren | 5 | 3,141 | 0% | all hills and highlands | coal 36, iron 18; the thinnest population |
| 6 | Kingdom of Joror | 6 | 4,418 | 67% | 4 forest, far south | cotton 20, rubber 9 (both the most) |
| 7 | Republic of Roslunsund | 7 | 4,835 | 29% | 4 highlands | gold 6, sulphur 6, iron 18 |
| 8 | Grand Duchy of Tirholm | 6 | 3,463 | 33% | 5 highlands | coal 34, gold 8 (the most), sulphur 6 |

**Decision: assign archetypes by rule, not by hand.** A scoring function plus the best one-to-one assignment (section 2.2)
gives each nation a fitting identity on seed 1847 and on any future seed. A seed picker is cheap to add and the brief
hints at it. The rule is deterministic, so a save reloads with the same archetypes. **The assignment must never call
`R()`.** One extra call would shift the stream and change every later random event; use the hash RNG in section 2.2
instead.

I tested the rule on seeds 1847, 7 and 2024. It always gives each archetype to a different nation, and the strong
fits are good: the biggest nation becomes the Teeming Empire, the cotton-and-rubber nation the Planters' Republic, the
nation with the most dominant capital the Counting-House Republic, and the mountain gold nation the Bullion State. Weak
fits (a z-score under 0) happen on about one nation in nine. The endowment top-up in section 2.3 covers them.

### 0.2 Gaps the AI and balance work must fix

These are confirmed in the code:

1. **Only the player earns ambitions.** `tick()` calls `ambTick(NAT[player])` only. AI powers never collect ambition
   prestige or the money reward, so their prestige is built differently from the player's. Fix: call `ambTick` for every
   nation; toasts only for the player.
2. **`n.s0` and `n.g0` are set only in `start()`** for the player. AI ambitions such as `land` and `gdp` need them. Set
   `s0`, `g0`, `r0` and a new `p0` (starting population) for every nation at world creation.
3. **Starting techs make later techs dearer.** `techCost = c*(1+.25*techN)^2`, so a nation that starts with 2 techs pays
   2.25× for its next tech. Fix: `techCost` uses `techN(n)-(n.t0||0)`, where `t0` counts the starting techs.
4. **AI laws.** `aiPolicies()` picks starting laws at random. `aiReview()` runs every 5 years, touches only lab, air,
   mig, spend and trade, and never touches eco, land, edu, bank or press.
5. **AI research.** It picks one of the first 3 open techs in array order, at random, with no direction.
6. **AI decisions.** The AI never uses decisions (`DCS` in the journal package), state decrees or university funding.
7. **AI public spending** skims a flat 1.5% of the treasury above £4,000k whatever its law, and gets the living-standard
   effect (`n.wel`) without the matching prestige.
8. **AI tax** jumps between .12, .2 and .3 at treasury thresholds, with nothing in between.
9. **Hard-coded starting industry.** `n.id%2===0` decides who gets steel and tools; `n.id%3===0` decides furniture.
10. **Temperaments** (`TEMP`: ind, agr, mer, amb, cau) are shuffled at random and change only small multipliers. They
    are not tied to geography.
11. **Late game.** When nothing pays back within the limit, the AI only builds railways, then hoards money, which the
    flat 1.5% skims away. Great works start only with a 5–20% chance a week, and only if treasury > cost × 1.15.

---

## 1. The nine archetypes

Each archetype has a **strong suit**, a **real weakness**, 3 traits (2 strengths and 1 weakness), a **unique decision**,
a **unique production-method variant**, starting laws and techs, a **Destiny** (3 archetype ambitions; section 1.3) and
an AI personality. The traits use the modifier API (`addMod(n,{id:'arch_'+trait.id,...})`, permanent). Keys not in the
brief are listed in section 1.1 with the exact place each one hooks in.

Design rules:
- Every archetype gets **two strong levers (+10–25%) in its niche and one weakness (−5–10%) outside it**. Specialising
  pays; copying another archetype's plan is possible but worse.
- Every archetype has **one main prestige route** (section 4). The routes do not overlap, so nine powers can each be
  first at something.
- Each unique decision is a **real choice with a cost**, not a free bonus: a timed boom with a bill, a reform that hurts
  one group, or a gamble.

### 1.1 New modifier keys (precise hooks)

The `sim` package's `modSum(n,t,key)` and `natSum(n,key)` read every key. These need a line each where noted:

| Key | Meaning (fractions: .1 = +10%) | Where it hooks |
|---|---|---|
| `out_coast`, `out_inland`, `out_cap` | output in coastal / inland / capital states | `stateEco` multiplier `m`, next to `modOut` |
| `out_ind` | output of every `IND` building | `stateEco`, if `IND.includes(k)` |
| `cost_<b>` | construction cost of one building type | `costOf(n,k)` × (1 + `build_cost` + `cost_<k>`) |
| `cost_ind` | construction cost of every `IND` building | `costOf` |
| `emp_<b>` | workers per level | `stateEco` jobs (`B[k].emp*(1+x)`) and `estProfit` `free` |
| `pact_max` | extra trade-pact slots | `PACTMAX` for the player; `n.ap.length<2` → `<2+x` in `aiPacts` |
| `div` | extra share of a foreign plant's profit paid to its owner (base .5) | `stateEco` `div`/`ad` lines |
| `inv_cost` | cost of investing abroad | `invCost` |
| `land_cost` | cost of buying unclaimed provinces | `landCost` |
| `claim` | player: subtracted from `claimNeed()`; AI: multiplier on the prestige ratio it needs, ×(1−x) | `claimNeed`, AI claim block in `tick`, `aiClaimTick` |
| `claim_def` | added to the ratio a rival needs to take a state from you | same three places, defender side |
| `admin` | state administration cost (base £2.2k per state per week) | finances: `mine.length*2.2*(1+x)` |
| `gold` | extra share of gold value paid to the treasury (base .5) | finances: `price.gold*(.5+x)` |
| `loan_rate` | interest change on money you borrow (absolute, −.05 = 5 points less) | `borrowAmt`/`canBorrow` repayment, AI loans |
| `lend` | size of loans you can offer | `loanAmt` |
| `tech_cost` | research cost | `techCost` |
| `uni` | research from funding the universities | `uniGain` |
| `won_cost` | great-work cost | `wonCan`/`wonStart` (`w.c*(1+x)`) |
| `export` | each week, this fraction of your export value (`n.xv`) goes to the treasury | finances, after `n.inc` |
| `price_<g>` | your producers get this much more for good g (as a tariff does) | `tp(n,g)`: multiply by (1+x) for outputs only |
| `floor_<g>` | your producers value g at no less than this share of its base price | `stateEco` output `va` line, for that good |
| `slots` | extra builder crews | `slots(n)` |
| `pool` | private investors save more | `pvRate(n)` × (1+x); for the AI, see 3.6 |
| `panic` | change in treasury and output loss in a panic | `tick()` panic lines |
| `prestige_tech` | extra prestige per discovery | `prestige()`: `techN(n)*(12+x)` |
| `out_per_tech` | output per discovery, at most +20% | `stateEco` m × (1 + min(.2, x·techN)) |
| `wage` | labour-cost weight used to choose production methods (1 = normal) | PM chooser (3.2) and the PM preview UI |
| `dec_cost` | cost of national decisions | journal `DCS` `cost()` wrapper |

**State-scoped traits.** A trait with `where:'plantation'` is applied as a state modifier to each state of yours with
cotton or rubber levels. It is refreshed every 13 weeks, so new plantations pick it up and an emancipation (1.2.4)
removes it.

### 1.2 The archetypes

Each archetype starts with its `KIND` prefix, starting buildings, laws, techs and treasury adjustment (applied after
`DF().gold`). The nation name stays `nm()`-generated; only the prefix changes, so no `R()` calls are added.

---

#### 1.2.1 `mar`: Merchant Admiralty (maritime trader)

*"Our fields are the sea lanes, and our harvest is other nations' trade."*

- **Strong suit:** trade pacts, coastal output, fisheries and canneries, investing abroad. It earns money from the
  world economy instead of out-producing it.
- **Weakness:** a thin hinterland. Inland states and mines are poor. Without friends it loses its main engine: if it
  becomes hegemon, its pacts lapse.
- **Traits**
  - **Sea Lanes** (`ship`): coastal states +6% output; each trade pact adds a further 2%; +1 trade-pact slot.
    `fx:{out_coast:.06, pact:.02, pact_max:1}`
  - **Chartered Companies** (`handshake`): foreign plants pay you 65% of their profit, not 50%; investing abroad costs
    15% less; 2% of your export value reaches the treasury each week. `fx:{div:.15, inv_cost:-.15, export:.02}`
  - **Shallow Hinterland** (`warning`): inland states −8% output; coal and iron mines cost 15% more.
    `fx:{out_inland:-.08, cost_coal:.15, cost_iron:.15}`
- **Unique decision: Charter the Grand Navigation Company.** Once, from 1840, needs a coastal capital. Cost
  £(2,500 + 1.5 × GDP)k, 26 weeks. For 10 years: +4% of export value to the treasury, +1% per pact, +1 builder crew and
  +0.05 prestige a week. When the charter ends, the shareholders want it renewed: a player event offers renewal at
  double the cost, or "let it lapse" (−5 prestige). Nobody else can run a monopoly company.
- **Unique PM, fishing wharf: Deep-water schooners.** Input timber 0.6, output fish 4.2 (base 3), 9 workers. Long-range
  hulls before steam trawlers exist.
- **Starting laws:** `trade:'free'`, `eco:'free'`, `mig:'open'`, `bank:'free'`, `press:'licensed'`.
- **Starting techs:** `saw`, `trawler`. **Starting buildings:** +1 fishing wharf in every coastal state with fish;
  furniture works in the capital. **Treasury:** +£200k.
- **Preferred ambitions:** `abroad`, `bank`, `corner` (fish or canned food), `first`.
- **Destiny:** Mistress of the Sea Lanes (3 pacts at once), The Carrying Trade (exports worth 30% of output), Ports of
  Call (4 port levels).
- **How it plays.** You win by being everyone's partner. Sign pacts early: each one is worth more to you than to anyone
  else. Turn your coasts into wharves and canneries, and send capital abroad into your partners' states, where it earns
  65% dividends. Your inland is weak, so buy its grain and ore instead of mining it. The tension is diplomatic: if you
  grow too strong you become the hegemon and partners drift away. The Navigation Company is your mid-game boom, and its
  renewal bill comes due just as the 1850s panic risk rises.
- **AI personality:** **Trader.** Seeks pacts 3× as often and keeps up to 3 (with `pact_max`). Invests abroad 2× as
  often. Builds wharves, canneries, ports, furniture and textiles. Research leans to the sea and statecraft. Lends to
  friendly powers. Never presses claims.

---

#### 1.2.2 `ind`: Forge Kingdom (heavy industry)

*"Coal below, iron beside it, and a furnace between them."*

- **Strong suit:** steel, tools, machinery, railways. It has the steepest GDP curve after 1855 and is the natural
  winner of `steel`, `power` and `motor`.
- **Weakness:** smoke, food and restless Workers. Farms are poor, factory towns choke and early capital is scarce, so it
  must import bread and carry a heavy smoke bill.
- **Traits**
  - **Blast Furnaces** (`anvil`): steel works +15%, tool works +10%, machine works +10%.
    `fx:{out_steel:.15, out_tools:.10, out_machine:.10}`
  - **Iron Roads** (`train`): railways cost 25% less, steel works 15% less; construction 10% faster.
    `fx:{cost_rail:-.25, cost_steel:-.15, build_speed:.10}`
  - **Black Country** (`smoke`): factory smoke harms living standards 40% more; farms −10%; Workers −1 approval.
    `fx:{smoke:.4, out_farm:-.10, ig_workers:-1}`
- **Unique decision: Proclaim the Iron Programme.** Once, from 1845, needs 2 steel works levels. Cost
  £(2,000 + GDP)k, 13 weeks. For 10 years: steel, tool, machine and railway building costs −20%, steel works +10%, but
  smoke +20% and Workers −1 more. Ending it early costs 10 prestige.
- **Unique PM, steel works: Puddling and rolling.** Available from the start, before `bessemer`. Inputs iron 3 and
  coal 3, output steel 4.0 (base 3.5), 16 workers. More steel for more coal and labour, so a coal-rich nation that owns
  its pits wins.
- **Starting laws:** `eco:'mid'`, `lab:'long'`, `trade:'tariff'`, `air:'dirty'`, `land:'mid'`.
- **Starting techs:** `pumps`. **Starting buildings:** steel works and tool works in the capital (this replaces
  `n.id%2`), one coal mine and one iron mine if there are deposits. **Treasury:** −£100k (it starts with dear plants).
- **Preferred ambitions:** `coal`, `steel`, `power`, `motor`, `gdp`.
- **Destiny:** Furnace of Aurelith (40 steel a week), The Machine Shop (6 machine works levels), Iron Network (a railway
  in every state you own).
- **How it plays.** The classic industrial climb: coal and iron, then steel, tools, machinery, power and motorcars.
  You are slow for 15 years while plants pay back, then pull away. Your problems are social and agricultural: bread is
  imported and the smoke law is a constant trade-off between 3% output and angry towns. Watch Workers, because the
  Black Country trait starts them grumbling.
- **AI personality:** **Rival.** Weights steel, tools, machinery, power and autos; follows chain templates (3.1); keeps
  tariffs while its industry is young and moves to moderate duties once its steel exports. Presses claims on weaker
  neighbours (as `amb`). Builds the Great Ship Canal or Transcontinental Railway if it can.

---

#### 1.2.3 `brd`: Granary Crown (agrarian breadbasket)

*"Every loaf in Aurelith passes through our fields first."*

- **Strong suit:** farms and grain, cheap food at home, high living standards, fast growth, migrants. Its prestige
  comes from people and good living.
- **Weakness:** grain gluts (the more it grows, the lower the price) and a squirearchy that makes factories dear.
- **Traits**
  - **Black Earth** (`wheat`): farms +15%; each state can hold 25% more farms. `fx:{out_farm:.15, cap_farm:.25}`
  - **Bread and Plenty** (`harvest`): living standard +0.4; towns grow about 0.4% a year faster; 30% more migrants
    arrive. `fx:{sol:.4, growth:.00008, mig_in:.3}`
  - **Squires' Parliament** (`scroll`): Landowners +2 approval, Industrialists −1; factories cost 10% more.
    `fx:{ig_landowners:2, ig_industrialists:-1, cost_ind:.10}`
- **Unique decision: Found the Grain Exchange.** Once, from 1840, in the capital. Cost £(1,200 + GDP × .8)k,
  26 weeks. Forward contracts: your farms value grain at no less than 85% of its base price (`floor_grain:.85`) for the
  rest of the game, and get +5% for sales abroad (`price_grain:.05`). This answers the glut weakness directly. The
  catch: from then on a bumper-harvest event costs your treasury £(grain output × .3)k, because the Exchange honours
  its floor.
- **Unique PM, farm: Bonanza estate.** Needs `reaper`. Input tools 0.3, output grain 5.5 (base 4), 7 workers. A
  labour-saving farm that frees hands for the towns.
- **Starting laws:** `land:'encl'`, `trade:'tariff'`, `eco:'mid'`, `mig:'open'`, `bank:'land'`.
- **Starting techs:** `rotation`. **Starting buildings:** +1 farm in each of the 2 grain-richest states; a logging
  camp. **Treasury:** ±0.
- **Preferred ambitions:** `bread`, `sol`, `work`, `land`.
- **Destiny:** Feed the Continent (grow 25% of the world's grain), A Prosperous Countryside (living standard 11), A
  Million Mouths (population 60% above the start).
- **How it plays.** Grow, feed, attract. Your farms are the best on the map, but the more grain you grow, the cheaper it
  gets, so you must either open the Grain Exchange or turn grain into fertiliser demand and canned food. High living
  standards draw migrants from neighbours: your prestige comes from people (`pop/150`) and ambitions. The political
  game is breaking the squires' grip without losing the Landowners' bonus. Land reform and the Bonanza estate are your
  late-game pivots.
- **AI personality:** **Provider.** Weights farms, chemical plants, canneries, logging and furniture. Keeps enclosure
  and tariffs until 1870, then moderate duties. Signs many pacts and never presses claims. Opens the Grain Exchange when
  grain is under 90% of base.

---

#### 1.2.4 `pla`: Planters' Republic (plantation exporter)

*"Cotton is our currency, rubber our future, and the price of both our politics."*

- **Strong suit:** cotton and rubber, high early export earnings and cheap textile inputs. It is often richest in cash
  in 1840–1860 and the natural `corner` winner.
- **Weakness:** gang labour. Plantation states have poor living standards and simmering unrest, research is slow, and
  the Landowners hold power. It must eventually reform or stall.
- **Traits**
  - **Staple Crops** (`leaf`): cotton and rubber plantations +20%; each state holds 30% more of them.
    `fx:{out_cotton:.2, out_rubber:.2, cap_cotton:.3, cap_rubber:.3}`
  - **Export Wharves** (`coin`): your cotton and rubber fetch 10% more; 2% of export value reaches the treasury each
    week. `fx:{price_cotton:.1, price_rubber:.1, export:.02}`
  - **Gang Labour** (`warning`, `where:'plantation'`): in plantation states living standard −0.6 and unrest +0.001 a
    week; research −10% nationally. `fx:{sol:-.6, unrest:.001}` (state) plus `{research:-.1}` (nation).
- **Unique decision: The Emancipation Act** (the reform arc). Once, from 1850. Cost £(1,500 + GDP)k, 52 weeks.
  Removes Gang Labour and grants **Free Labour** (`fx:{sol:.4, research:.05, growth:.00006, out_cotton:-.05}`) and +25
  prestige. Landowners −3 for 5 years (`ig_landowners:-3`, 260 weeks), so expect an angry group in that time. The best
  late-game swing in the game, at a price.
  - **Second decision: Mortgage the Harvest.** Repeatable, cooldown 156 weeks. Cash now equal to 20 weeks of your
    plantation output value; plantations −15% for 52 weeks. It is credit for a planter economy: use it to fund the mills.
- **Unique PM, textile mill: Calico printing.** Needs `gin`. Inputs cotton 3 and sulphur 0.3, output cloth 4.6 (base 4).
- **Starting laws:** `land:'encl'`, `eco:'free'`, `trade:'free'`, `lab:'long'`, `bank:'land'`, `edu:'church'`,
  `press:'censor'`.
- **Starting techs:** `loom`, `gin`. **Starting buildings:** a cotton plantation in every state with cotton (instead of
  `R()<.6`; keep the `R()` call so the stream is unchanged); a rubber plantation in the rubber-richest state.
  **Treasury:** +£100k.
- **Preferred ambitions:** `corner`, `mill`, `chest`, `abroad`.
- **Destiny:** King Cotton (grow 40% of the world's cotton), The Rubber Boom (15 rubber a week), Mills of Our Own
  (4 textile mill levels).
- **How it plays.** Money early, a reckoning later. Cotton and rubber pour out and your treasury swells, but your
  plantation provinces are poor and unrest builds. The game asks one question: when do you emancipate? Too early and
  the Landowners revolt while you are still poor. Too late and research and living standards leave you behind the
  industrial powers. Late game, rubber feeds every motor works on the map, so `vulcan` and `combust` make your second
  fortune.
- **AI personality:** **Exporter.** Weights plantations heavily and textiles moderately. Enacts Emancipation when
  `year≥1858` and (unrest in a plantation state > .3, or research rank in the bottom 3), or at 1870 at the latest.
  Trades freely and seeks pacts with industrial archetypes (`ind`, `pop`), which import its goods.

---

#### 1.2.5 `min`: Bullion State (mining and finance)

*"What the mountains give, the counting-house multiplies."*

- **Strong suit:** mines (gold, coal, iron, sulphur, oil), gold income, cheap credit, lending and panic resistance. It
  is the banker of Aurelith, with natural `gold`, `chest` and `bank` ambitions.
- **Weakness:** company towns and a weak industrial base. Factories are a little weaker, miners live poorly, and
  growth is slow.
- **Traits**
  - **Deep Shafts** (`pickaxe`): coal, iron, gold and sulphur mines +15%; gold deposits +30% capacity; coal and iron
    +15% capacity.
    `fx:{out_coal:.15, out_iron:.15, out_gold:.15, out_sulfur:.15, cap_gold:.3, cap_coal:.15, cap_iron:.15}`
  - **Hard Money** (`bank`): 70% of gold value goes to the treasury (not 50%); you borrow 5 points cheaper; panics cost
    you 40% less; loans you offer are 50% larger. `fx:{gold:.2, loan_rate:-.05, panic:-.4, lend:.5}`
  - **Company Towns** (`warning`): living standard −0.3; factories −5%. `fx:{sol:-.3, out_ind:-.05}`
- **Unique decision: Adopt Gold Convertibility.** Once; needs tech `bank` and 15 gold mined a week. Cost: you must
  hold £6,000k, of which £2,000k is locked in a reserve and can be withdrawn (that revokes the decision). While it
  stands: tax +5%, panics hit half as hard, and +0.08 prestige a week while the treasury stays above £8,000k. Other
  powers seek your loans: AI borrowing from you is 3× as likely. If the treasury falls below £2,000k you must suspend
  convertibility (−15 prestige).
- **Unique PM, gold mine: Hydraulic sluicing.** Inputs tools 0.2 and timber 0.4, output gold 1.5 (base 1). Living
  standard −0.2 in that state (silted rivers).
- **Starting laws:** `eco:'free'`, `bank:'free'`, `land:'crown'`, `trade:'mid'`, `air:'dirty'`.
- **Starting techs:** `joint`. **Starting buildings:** one level of every mine with a discovered deposit (up to 3
  mines). **Treasury:** +£400k.
- **Preferred ambitions:** `gold`, `coal`, `chest`, `bank`.
- **Destiny:** Bottomless Pits (mine 60 goods a week of coal, iron, gold and sulphur combined), Banker of Aurelith
  (receive £10,000k in loan repayments), Sovereign Reserve (hold £20,000k).
- **How it plays.** Dig, then lend. Mines fill the treasury fast, and gold is paid at par forever. Use the money as a
  weapon: lend to rivals and neighbours for interest and goodwill, buy distressed provinces, and win great works with
  cash. Your weak spot is your own people: miners live poorly and your factories lag, so spend on living standards and
  sanitation before the 1860s expectation creep bites.
- **AI personality:** **Banker.** Weights mines and the stock exchange. Keeps a large reserve (×1.5). Lends to AI
  powers (a new AI-to-AI loan; see 3.7). Buys distressed states (2× the base chance). Adopts Convertibility as soon as
  it qualifies.

---

#### 1.2.6 `sch`: Lyceum Realm (scholarly and innovative)

*"We do not have the most coal. We have the men who know what to do with it."*

- **Strong suit:** research, cheap discoveries, prestige from science, and being first to the late production methods
  (electric, assembly). It is the natural `science` and `learn` winner, and each discovery is worth more prestige.
- **Weakness:** ivory towers. Lower tax (academic endowments), slower construction, and an average to poor resource
  base.
- **Traits**
  - **Learned Societies** (`book`): research +25%; discoveries cost 10% less; funding the universities gives 50% more.
    `fx:{research:.25, tech_cost:-.1, uni:.5}`
  - **Patent Office** (`gear`): each discovery is worth 3 more prestige; +0.4% output per discovery (at most +15%).
    `fx:{prestige_tech:3, out_per_tech:.004}`
  - **Ivory Towers** (`scroll`): tax income −6%; construction 10% slower. `fx:{tax:-.06, build_speed:-.10}`
- **Unique decision: Convene the Congress of Sciences.** Needs `university`; cooldown 520 weeks. Cost
  £(800 + GDP × .6)k, 13 weeks. Gives research equal to 30 weeks of output, +15 prestige, and relations +10 with every
  power. For 5 years every other power's research on the tech you are studying costs them 10% less: knowledge spreads,
  which buys goodwill and keeps you in front without breaking the race.
- **Unique PM, university: Polytechnic institute.** Each level adds 8% research (not 6%) and the state's factories get
  +2%. Needs `university` and `parts`.
- **Starting laws:** `edu:'public'` (needs `school`), `press:'free'` (needs `press`), `lab:'acts'`, `eco:'mid'`.
- **Starting techs:** `school`, `press`. **Starting buildings:** standard. **Treasury:** ±0.
- **Preferred ambitions:** `learn`, `science`, `sol`, `power`.
- **Destiny:** Age of Reason (20 discoveries by 1870), First Light (the first power to discover Electrification), A
  Republic of Letters (4 university levels).
- **How it plays.** Out-think the map. You reach every production-method tier first, and at 15 prestige per discovery
  science alone is a winning route. Pick a lane: race to the dynamo and electric age, or to fertiliser and the reaper.
  Your weakness is cash, because taxes are light and building is slow, so build where it matters and let private
  investors fill the gaps. The Congress gives up a little of your lead for goodwill and a large research burst.
- **AI personality:** **Scholar.** Funds universities whenever the treasury allows (above its reserve). Research by
  value (3.3), with bonuses for `university`, `dynamo`, `electric`, `hospital`. Builds universities, power stations,
  machine works and chemical plants. Signs pacts freely, guarantees small neighbours (a flavour toast only, for the AI)
  and never presses claims.

---

#### 1.2.7 `fro`: Frontier Union (expansionist frontier)

*"There is always more land past the next ridge."*

- **Strong suit:** cheap land, easier claims, fast settlement, hidden deposits. It grows its states count (`states*4`)
  and `pop/150` fastest, and is the natural `land` winner.
- **Weakness:** roughness. Railways cost more, living standards are lower, and scholars are few.
- **Traits**
  - **Manifest Horizon** (`flag`): unclaimed provinces cost 35% less; your claims need 0.25× less standing; AI rivals
    need 15% more to claim from you (`claim_def:.15`); every newly acquired state gets **Promote settlement** free for
    5 years. `fx:{land_cost:-.35, claim:.25, claim_def:.15}`
  - **Homesteads** (`leaf`): towns grow about 0.4% a year faster; 50% more migrants arrive; each state holds 15% more
    farms and 25% more logging camps. `fx:{growth:.00008, mig_in:.5, cap_farm:.15, cap_log:.25}`
  - **Rough and Ready** (`warning`): railways cost 15% more; living standard −0.3; research −5%.
    `fx:{cost_rail:.15, sol:-.3, research:-.05}`
- **Unique decision: Survey the Interior.** Cooldown 260 weeks, available from 1836. Cost £(300 + 60 × states)k,
  13 weeks. Reveals every hidden deposit in your 3 least-surveyed states and adds +1 total to each one's richest raw
  resource. Because of the endowment top-up (2.3), frontier states always hold hidden wealth.
- **Unique PM, logging camp: River drive.** No inputs; output timber 5.5 (base 4); 9 workers; −30% in Winter.
- **Starting laws:** `land:'crown'`, `mig:'open'`, `eco:'free'`, `air:'dirty'`, `trade:'mid'`.
- **Starting techs:** `saw`. **Starting buildings:** +1 farm and +1 logging camp in the 2 most populous non-capital
  states. **Treasury:** +£300k (for land).
- **Preferred ambitions:** `land`, `rail`, `bread`, `work`.
- **Destiny:** Sea to Sea (own 6 more states than at the start), The Settled West (population 80% above the start),
  Rails to the Edge (a railway in every state).
- **How it plays.** Grow outward, then fill in. Buy every unclaimed province you border and press claims the moment
  your standing allows, while it is still cheap. Each new state comes with free settlement and hidden deposits to
  survey. Your weakness is quality: rails are dear, people are rough-living and science lags. The mid-game job is
  turning a big, thin country into a rich one before the industrial powers leave you behind.
- **AI personality:** **Expander.** Buys land at 2× the base chance (no 15% roll cap). Presses claims at
  2.5 × (1 − .25) = 1.9× standing against AI neighbours and at 1.5× against the player (as `amb`). Uses Survey and
  settlement decrees. Builds farms, logging, mines and railways in new states.

---

#### 1.2.8 `pop`: Teeming Empire (populous, labour-rich)

*"We have hands enough to build anything. The question is only what."*

- **Strong suit:** a huge workforce, more builder crews, fast construction, and labour-heavy plants (textiles,
  furniture, farms) that are cheap to run. Its prestige comes from people and great construction.
- **Weakness:** crowding. Living standards run low, unrest is higher, and research per head is poor. The old
  bureaucracy is costly.
- **Traits**
  - **Countless Hands** (`population`): +1 builder crew; construction 15% faster; textile mills and furniture works
    +10%; labour costs count 20% less when choosing production methods.
    `fx:{slots:1, build_speed:.15, out_textile:.1, out_furn:.1, wage:-.2}`
  - **Mandarin Bureaucracy** (`crown`): tax income +6%; state administration 25% dearer; research −10%.
    `fx:{tax:.06, admin:.25, research:-.1}`
  - **Crowded Provinces** (`warning`): living standard −0.4; unrest +0.0005 a week; towns grow 0.2% a year faster.
    `fx:{sol:-.4, unrest:.0005, growth:.00004}`
- **Unique decision: Call the Great Levy.** Cooldown 520 weeks, from 1840. Cost £(500 + GDP × .5)k. For 26 weeks:
  construction 50% faster and everything already in the queue 30% cheaper (refunded on start). Workers −2 for the
  duration, unrest +0.002 a week. A war-time-style build sprint without a war.
- **Unique PM, textile mill: Putting-out workshops.** Input cotton 3, output cloth 3.6 (base 4), 18 workers (base 12),
  and machinery and electricity boost it not at all. It only pays where wages are low, which is the point.
- **Starting laws:** `lab:'long'`, `mig:'closed'`, `press:'censor'`, `edu:'church'`, `eco:'mid'`.
- **Starting techs:** `civil`. **Starting buildings:** +1 textile mill in the capital and +1 farm in every state with
  4+ grain discovered. **Treasury:** −£100k.
- **Preferred ambitions:** `work`, `gdp`, `mill`, `first`.
- **Destiny:** Work for the Multitude (12 textile and furniture levels combined), Ten Thousand Towns (population 50%
  above the start), Lift the Masses (living standard 10 by 1880).
- **How it plays.** Scale. You have more people and crews than anyone, so you can build three things while a rival
  builds two. Cheap labour makes the old methods profitable longer: run putting-out workshops while rivals pay for
  machinery. Your weakness is living standards, and the third Destiny goal is exactly the reform you must make. Expect
  to fight Workers and unrest all game, and use Factory acts and sanitation to earn the late game.
- **AI personality:** **Colossus.** Hires builders aggressively (threshold ×1.5 instead of ×2.5). Weights textiles,
  furniture, farms, plantations and railways. Keeps `lab:'long'` until living standard < 7 or unrest > .3, then
  `'acts'`. Cautious with claims (uses `cau` thresholds) but defends hard.

---

#### 1.2.9 `city`: Counting-House Republic (small rich city-state)

*"Small in acres, great in ledgers."*

- **Strong suit:** a powerhouse capital, high living standards, finance (private investment, dividends) and cheap
  great works. Its prestige comes from great works (60 each!), `sol` and finance ambitions.
- **Weakness:** walls and water. Few states, weak claims, dear land and poor farms. It cannot win by size.
- **Traits**
  - **Merchant Princes** (`bank`): capital +20% output; tax +5%; private investors save 50% more; foreign plants pay you
    10% more. `fx:{out_cap:.2, tax:.05, pool:.5, div:.1}`
  - **Patrons of the Arts** (`star`): great works cost 20% less; +0.06 prestige a week; living standard +0.5.
    `fx:{won_cost:-.2, prestige:.06, sol:.5}`
  - **Walls and Water** (`warning`): your claims need 0.5× more standing; land costs 25% more; farms −10%.
    `fx:{claim:-.5, land_cost:.25, out_farm:-.1}`
- **Unique decision: Proclaim a Free Port.** Once, needs a coastal capital (inland: "Free Fair", same effect without
  the pact bonus). Cost £(1,000 + GDP)k, 26 weeks. Permanent: the capital counts as free-trade even under other trade
  laws (+8% coastal output there), each pact +1%, and 3% of export value reaches the treasury. Industrialists +1,
  Landowners −1.
- **Unique PM, stock exchange (`exchange`): Merchant bank house.** Available before the `exchange` tech, capital only,
  1 level. Tax +3% and private investors save +25%. Once the tech arrives the level converts to a normal exchange.
- **Starting laws:** `trade:'free'`, `eco:'free'`, `bank:'central'` (needs `bank`), `edu:'public'` (needs `school`),
  `lab:'acts'`.
- **Starting techs:** `school`, `bank`. **Starting buildings:** +1 furniture works and +1 railway level in the capital.
  **Treasury:** +£600k.
- **Preferred ambitions:** `sol`, `chest`, `abroad`, `bank`.
- **Destiny:** Jewel of Aurelith (living standard 14), Patron of Wonders (own 2 great works), A Paper Empire (8 factory
  levels in other nations' states).
- **How it plays.** Get rich, then get remembered. Your capital out-produces whole provinces, your people live best, and
  great works cost you a fifth less: two wonders are worth 120 prestige. You cannot out-grow the big powers, so you
  out-invest them. Pacts open their states to your capital, and dividends flow home. Your weakness is food and land,
  so import bread and never pick a fight.
- **AI personality:** **Patron.** Reserve ×1.3. The great-work chance rises to 50% a week once it can afford a wonder
  with 15% to spare. Invests abroad 2×. Seeks pacts. Never claims.

### 1.3 Destiny ambitions (the main balancing lever)

Each archetype gets 3 extra ambitions in `AMB` with a field `arch:'<key>'`; only that archetype sees and earns them.
Prestige is **15 / 25 / 40** for every archetype (80 in total), so the reward is the same and the difficulty is what
gets tuned (section 4). Money rewards are 300 / 600 / 1000 on the same steps. Each sits in the Ambitions list under a
"Destiny of <archetype>" header with the archetype icon.

Helpers to add: `shareOf(n,g)` (share of world production; copy the logic in the `corner` ambition, with the same
4-week cache) and `n.p0` (starting population, set for every nation).

### 1.4 Unique PM variants (format to reconcile with PM-DESIGN.md)

Until PM-DESIGN.md exists, write each variant as:
`{b:'<building>', k:'<pmKey>', n:'<name>', grp:'method', in:{...}, out:{...}, emp:<workers>, req:{arch:'<a>', tech:'<k>'|null}}`.
The chooser in 3.2 treats a variant like any other method of that building. If PM-DESIGN uses groups (method / variant /
labour), put these in the **method** group, except Putting-out workshops, which goes in the **labour** group.

---

## 2. Data block and the assignment rule

### 2.1 `ARCH` (ready to paste into a JS slot)

Notes for the implementer:
- `fx` uses the keys in 1.1. `where:'plantation'` marks a state-scoped trait.
- `ai.build` multiplies a building's estimated profit when the AI ranks investments. It **replaces `tpMul`**.
- `ai.laws[grp][opt]` is a prior added to the law utility in 3.4. Positive means the AI wants it.
- `ai.tech` multiplies a tech's research score in 3.3.
- `ai.dec` multiplies a decision's score in 3.5.
- `ai.dip` is one of `trader`, `rival`, `provider`, `exporter`, `banker`, `scholar`, `expander`, `colossus`, `patron`
  (behaviour in 3.7).
- `tp` maps the archetype to the old temperament, so code that still reads `n.tp` keeps working.
- `go` and `begin` functions use only `addMod`, `removeMod`, `hasMod`, `mineOf`, `lvls`, `prodOf` and existing fields.

```js
/* ---------- national archetypes ---------- */
// factory levels a nation owns in other nations' states: the player's are in t.fi, the AI's in t.ao[k][id]
const abroadLv=n=>ST.reduce((a,t)=>{if(t.owner===n.id)return a;if(n.id===player&&t.fi)a+=Object.values(t.fi).reduce((x,y)=>x+y,0);if(t.ao)for(const k in t.ao)a+=t.ao[k][n.id]||0;return a},0);
const shareOf=(n,g)=>{let tot=0,me=0;for(const t of ST){if(t.owner<0||!t.prod)continue;const v=t.prod[g]||0;tot+=v;if(t.owner===n.id)me+=v}return tot>0?me/tot:0};
const ARCH=[
 {k:'mar',n:'Merchant Admiralty',icon:'ship',kind:'Commonwealth of ',tp:'mer',
  desc:'A seafaring trading power: rich from pacts, fisheries and capital abroad.',
  strong:'Trade pacts, coastal output, fisheries, investing abroad',weak:'A thin hinterland: inland states and mines are poor',
  traits:[
   {id:'sealanes',name:'Sea Lanes',icon:'ship',desc:'Coastal states +6% output; each trade pact adds a further 2%; one more trade-pact slot.',fx:{out_coast:.06,pact:.02,pact_max:1}},
   {id:'charter',name:'Chartered Companies',icon:'handshake',desc:'Plants abroad pay you 65% of their profit; investing abroad costs 15% less; 2% of export value reaches the treasury each week.',fx:{div:.15,inv_cost:-.15,export:.02}},
   {id:'shallow',name:'Shallow Hinterland',icon:'warning',desc:'Inland states −8% output; coal and iron mines cost 15% more.',fx:{out_inland:-.08,cost_coal:.15,cost_iron:.15}}],
  laws:{trade:'free',eco:'free',mig:'open',bank:'free',press:'licensed'},
  tech:['saw','trawler'],treas:200,
  start:{everyCoast:{fish:1},cap:{furn:1}},
  pm:{b:'fish',k:'schooner',n:'Deep-water schooners',grp:'method',in:{timber:.6},out:{fish:4.2},emp:9,req:{arch:'mar',tech:null}},
  decision:{k:'navco',n:'Charter the Grand Navigation Company',icon:'ship',once:1,
   d:'A royal monopoly on the long-haul routes: convoys, consulates and a share of every cargo.',
   need:n=>date.getFullYear()<1840?'Available from 1840':!S[n.cap].coast?'Needs a coastal capital':'',
   cost:n=>Math.round((2500+(n.gdp||0)*1.5)/10)*10,wk:26,
   fx:'For 10 years: +4% of export value to the treasury, +1% output per pact, +1 builder crew, +0.05 prestige a week',
   go:n=>addMod(n,{id:'navco',name:'Grand Navigation Company',icon:'ship',weeks:520,desc:'Monopoly charter on the long-haul routes.',fx:{export:.04,pact:.01,slots:1,prestige:.05}})},
  destiny:[
   {k:'d_mar1',n:'Mistress of the Sea Lanes',d:'Hold 3 trade pacts at once.',v:n=>pactN(n)/3,p:15,m:300},
   {k:'d_mar2',n:'The Carrying Trade',d:'After 1850, export goods worth 30% of your output.',v:n=>date.getFullYear()<1850?0:((n.xv||0)/Math.max(1,n.gdp||1))/.3,p:25,m:600},
   {k:'d_mar3',n:'Ports of Call',d:'Run 4 levels of ports.',v:n=>lvls(n,'port')/4,p:40,m:1000}],
  amb:['abroad','bank','corner','first'],
  ai:{build:{fish:1.4,cannery:1.4,port:1.5,furn:1.15,textile:1.1,coal:.8,iron:.8,gold:.9},
      laws:{trade:{free:3,tariff:-3},eco:{free:2},mig:{open:1},bank:{central:1}},
      tech:{trawler:1.5,canning:1.5,steamship:2,canal:1.3,refrig:1.5,tele:1.4,customs:2,exchange:1.4,joint:1.3},
      dec:{navco:3,line:2,canal:2,bourse:1.3},dip:'trader',reserve:1}},

 {k:'ind',n:'Forge Kingdom',icon:'anvil',kind:'Kingdom of ',tp:'ind',
  desc:'Coal, iron and the furnace between them: the great industrial climb.',
  strong:'Steel, tools, machinery and railways; the steepest growth after 1855',weak:'Smoke, food imports and restless Workers',
  traits:[
   {id:'furnace',name:'Blast Furnaces',icon:'anvil',desc:'Steel works +15%, tool works +10%, machine works +10%.',fx:{out_steel:.15,out_tools:.1,out_machine:.1}},
   {id:'ironroads',name:'Iron Roads',icon:'train',desc:'Railways cost 25% less and steel works 15% less; construction 10% faster.',fx:{cost_rail:-.25,cost_steel:-.15,build_speed:.1}},
   {id:'blackcountry',name:'Black Country',icon:'smoke',desc:'Factory smoke harms living standards 40% more; farms −10%; Workers less approving.',fx:{smoke:.4,out_farm:-.1,ig_workers:-1}}],
  laws:{eco:'mid',lab:'long',trade:'tariff',air:'dirty',land:'mid'},
  tech:['pumps'],treas:-100,
  start:{cap:{steel:1,tools:1},mines:['coal','iron']},
  pm:{b:'steel',k:'puddling',n:'Puddling and rolling',grp:'method',in:{iron:3,coal:3},out:{steel:4},emp:16,req:{arch:'ind',tech:null}},
  decision:{k:'ironprog',n:'Proclaim the Iron Programme',icon:'anvil',once:1,
   d:'A ten-year plan of furnaces, rolling mills and trunk lines, paid for by the crown.',
   need:n=>date.getFullYear()<1845?'Available from 1845':lvls(n,'steel')<2?'Needs 2 levels of steel works':'',
   cost:n=>Math.round((2000+(n.gdp||0))/10)*10,wk:13,
   fx:'For 10 years: steel, tool, machine and railway building −20%, steel works +10%; smoke +20%, Workers −1',
   go:n=>addMod(n,{id:'ironprog',name:'The Iron Programme',icon:'anvil',weeks:520,desc:'Crown-funded heavy industry.',fx:{cost_steel:-.2,cost_tools:-.2,cost_machine:-.2,cost_rail:-.2,out_steel:.1,smoke:.2,ig_workers:-1}})},
  destiny:[
   {k:'d_ind1',n:'Furnace of Aurelith',d:'Make 40 steel a week.',v:n=>prodOf(n,'steel')/40,p:15,m:300},
   {k:'d_ind2',n:'The Machine Shop',d:'Run 6 levels of machine works.',v:n=>lvls(n,'machine')/6,p:25,m:600},
   {k:'d_ind3',n:'Iron Network',d:'Lay a railway in every state you own (at least 8).',v:n=>{const m=mineOf(n);return Math.min(m.filter(t=>t.infra>0).length/Math.max(1,m.length),m.filter(t=>t.infra>0).length/8)},p:40,m:1000}],
  amb:['coal','steel','power','motor','gdp'],
  ai:{build:{steel:1.5,tools:1.4,machine:1.5,coal:1.3,iron:1.3,rail:1.3,power:1.3,autos:1.25,chem:1.1,farm:.7,cotton:.8},
      laws:{lab:{long:2},trade:{tariff:2},air:{dirty:1},eco:{mid:1,state:1}},
      tech:{pumps:1.5,bessemer:2,parts:2,gauge:1.6,dynamo:1.6,dynamite:1.5,turbine:1.5,electric:1.6,combust:1.6,assembly:1.8,civil:1.2},
      dec:{ironprog:3,pass:1.8,mania:1.5,wire:1.2},dip:'rival',reserve:1}},

 {k:'brd',n:'Granary Crown',icon:'wheat',kind:'Grand Duchy of ',tp:'agr',
  desc:'Black earth and full barns: cheap bread, good living and growing towns.',
  strong:'Farms, cheap food, high living standards, growth and migrants',weak:'Grain gluts and a squirearchy that makes factories dear',
  traits:[
   {id:'blackearth',name:'Black Earth',icon:'wheat',desc:'Farms +15%; each state can hold 25% more farms.',fx:{out_farm:.15,cap_farm:.25}},
   {id:'plenty',name:'Bread and Plenty',icon:'harvest',desc:'Living standard +0.4; towns grow faster; 30% more migrants arrive.',fx:{sol:.4,growth:.00008,mig_in:.3}},
   {id:'squires',name:'Squires\' Parliament',icon:'scroll',desc:'Landowners more approving, Industrialists less; factories cost 10% more.',fx:{ig_landowners:2,ig_industrialists:-1,cost_ind:.1}}],
  laws:{land:'encl',trade:'tariff',eco:'mid',mig:'open',bank:'land'},
  tech:['rotation'],treas:0,
  start:{grainTop:2,log:1},
  pm:{b:'farm',k:'bonanza',n:'Bonanza estate',grp:'method',in:{tools:.3},out:{grain:5.5},emp:7,req:{arch:'brd',tech:'reaper'}},
  decision:{k:'grainex',n:'Found the Grain Exchange',icon:'scales',once:1,
   d:'Forward contracts and a trading floor: the harvest is sold before it is reaped.',
   need:n=>date.getFullYear()<1840?'Available from 1840':'',
   cost:n=>Math.round((1200+(n.gdp||0)*.8)/10)*10,wk:26,
   fx:'Your farms value grain at no less than 85% of its normal price, and +5% for grain sold abroad. Bumper harvests now cost the treasury',
   go:n=>{addMod(n,{id:'grainex',name:'Grain Exchange',icon:'scales',desc:'Forward contracts hold up the grain price for your farms.',fx:{floor_grain:.85,price_grain:.05}});n.gex=1}},
  destiny:[
   {k:'d_brd1',n:'Feed the Continent',d:'Grow a quarter of all the grain on Aurelith.',v:n=>shareOf(n,'grain')/.25,p:15,m:300},
   {k:'d_brd2',n:'A Prosperous Countryside',d:'Raise national living standard to 11.',v:n=>(n.sol||0)/11,p:25,m:600},
   {k:'d_brd3',n:'A Million Mouths',d:'Grow your population 60% above its 1836 size.',v:n=>(n.pop||0)/(1.6*(n.p0||1)),p:40,m:1000}],
  amb:['bread','sol','work','land'],
  ai:{build:{farm:1.5,chem:1.3,cannery:1.25,log:1.1,furn:1.1,steel:.85,machine:.85},
      laws:{land:{encl:2},trade:{tariff:1},mig:{open:2},spend:{works:1},lab:{acts:1}},
      tech:{rotation:1.5,fert:2,reaper:2,canal:1.4,organic:1.4,medicine:1.5,refrig:1.3,sanit:1.4,canning:1.3},
      dec:{grainex:3,land:2,levees:1.5,vaccinate:1.3},dip:'provider',reserve:1}},

 {k:'pla',n:'Planters\' Republic',icon:'leaf',kind:'Republic of ',tp:'agr',
  desc:'Cotton is currency and rubber the future, and the price of both is politics.',
  strong:'Cotton, rubber and early export wealth',weak:'Gang labour: poor, restless plantation provinces and slow research',
  traits:[
   {id:'staple',name:'Staple Crops',icon:'leaf',desc:'Cotton and rubber plantations +20%; each state holds 30% more of them.',fx:{out_cotton:.2,out_rubber:.2,cap_cotton:.3,cap_rubber:.3}},
   {id:'wharves',name:'Export Wharves',icon:'coin',desc:'Your cotton and rubber fetch 10% more; 2% of export value reaches the treasury each week.',fx:{price_cotton:.1,price_rubber:.1,export:.02}},
   {id:'gang',name:'Gang Labour',icon:'warning',where:'plantation',desc:'Plantation states: living standard −0.6 and unrest rising. Research −10%.',fx:{sol:-.6,unrest:.001},natFx:{research:-.1}}],
  laws:{land:'encl',eco:'free',trade:'free',lab:'long',bank:'land',edu:'church',press:'censor'},
  tech:['loom','gin'],treas:100,
  start:{allCotton:1,rubberTop:1},
  pm:{b:'textile',k:'calico',n:'Calico printing',grp:'method',in:{cotton:3,sulfur:.3},out:{cloth:4.6},emp:12,req:{arch:'pla',tech:'gin'}},
  decision:{k:'emancip',n:'The Emancipation Act',icon:'scales',once:1,
   d:'Free every bonded hand on the plantations, with wages, contracts and the right to leave.',
   need:n=>date.getFullYear()<1850?'Available from 1850':'',
   cost:n=>Math.round((1500+(n.gdp||0))/10)*10,wk:52,
   fx:'Removes Gang Labour; grants Free Labour (living standard +0.4, research +5%, faster growth, cotton −5%); +25 prestige; Landowners furious for 5 years',
   go:n=>{removeMod(n,'arch_gang_n');for(const t of ST)if(t.owner===n.id)removeMod(t,'arch_gang');n.emancip=1;
     addMod(n,{id:'freelab',name:'Free Labour',icon:'heart',desc:'Wages and contracts on the plantations.',fx:{sol:.4,research:.05,growth:.00006,out_cotton:-.05}});
     addMod(n,{id:'planterrage',name:'Planters\' fury',icon:'warning',weeks:260,desc:'The old estates have lost their labour.',fx:{ig_landowners:-3}});n.pp=(n.pp||0)+25}},
  decision2:{k:'mortgage',n:'Mortgage the harvest',icon:'coin',cd:156,
   d:'Sell next season\'s crop to the factors for ready money.',
   cost:()=>0,wk:1,
   fx:'Cash now equal to 20 weeks of plantation output; plantations −15% for a year',
   go:n=>{const v=(prodOf(n,'cotton')*price.cotton+prodOf(n,'rubber')*price.rubber)*20;n.treas+=Math.round(v);
     addMod(n,{id:'mortgage',name:'Harvest mortgaged',icon:'coin',weeks:52,desc:'This year\'s crop is already sold.',fx:{out_cotton:-.15,out_rubber:-.15}})}},
  destiny:[
   {k:'d_pla1',n:'King Cotton',d:'Grow 40% of the cotton on Aurelith.',v:n=>shareOf(n,'cotton')/.4,p:15,m:300},
   {k:'d_pla2',n:'The Rubber Boom',d:'Grow 15 rubber a week.',v:n=>prodOf(n,'rubber')/15,p:25,m:600},
   {k:'d_pla3',n:'Mills of Our Own',d:'Run 4 levels of textile mills.',v:n=>lvls(n,'textile')/4,p:40,m:1000}],
  amb:['corner','mill','chest','abroad'],
  ai:{build:{cotton:1.6,rubber:1.6,textile:1.3,farm:1,cannery:1.1,steel:.8,machine:.8},
      laws:{land:{encl:2},eco:{free:2},trade:{free:2},lab:{long:1}},
      tech:{loom:1.3,gin:1.5,vulcan:2,fert:1.4,organic:1.4,drill:1.3,combust:1.4,steamship:1.3},
      dec:{emancip:1,mortgage:1,line:1.3},dip:'exporter',reserve:.9}},

 {k:'min',n:'Bullion State',icon:'pickaxe',kind:'Principality of ',tp:'cau',
  desc:'What the mountains give, the counting-house multiplies.',
  strong:'Mines, gold income, cheap credit, lending, panic resistance',weak:'Company towns: poor miners and weaker factories',
  traits:[
   {id:'shafts',name:'Deep Shafts',icon:'pickaxe',desc:'Coal, iron, gold and sulphur mines +15%; richer gold, coal and iron seams.',fx:{out_coal:.15,out_iron:.15,out_gold:.15,out_sulfur:.15,cap_gold:.3,cap_coal:.15,cap_iron:.15}},
   {id:'hardmoney',name:'Hard Money',icon:'bank',desc:'70% of gold value to the treasury; borrow 5 points cheaper; panics cost 40% less; your loans are 50% larger.',fx:{gold:.2,loan_rate:-.05,panic:-.4,lend:.5}},
   {id:'company',name:'Company Towns',icon:'warning',desc:'Living standard −0.3; factories −5%.',fx:{sol:-.3,out_ind:-.05}}],
  laws:{eco:'free',bank:'free',land:'crown',trade:'mid',air:'dirty'},
  tech:['joint'],treas:400,
  start:{mines:['coal','iron','gold','sulfur'],maxMines:3},
  pm:{b:'gold',k:'sluice',n:'Hydraulic sluicing',grp:'method',in:{tools:.2,timber:.4},out:{gold:1.5},emp:8,stateFx:{sol:-.2},req:{arch:'min',tech:null}},
  decision:{k:'convert',n:'Adopt gold convertibility',icon:'bank',once:1,
   d:'Every note redeemable in gold at the counter: the soundest money on Aurelith.',
   need:n=>!hasT(n,'bank')?'Needs Central banking':prodOf(n,'gold')<15?'Needs 15 gold mined a week':n.treas<6000?'Needs £6,000k in the treasury':'',
   cost:()=>2000,wk:13,
   fx:'Locks £2,000k as a reserve. Tax +5%, panics half as hard, +0.08 prestige a week above £8,000k; other powers seek your loans',
   go:n=>{n.conv=2000;addMod(n,{id:'convert',name:'Gold convertibility',icon:'bank',desc:'The soundest money on Aurelith.',fx:{tax:.05,panic:-.5}})}},
  destiny:[
   {k:'d_min1',n:'Bottomless Pits',d:'Mine 60 a week of coal, iron, gold and sulphur together.',v:n=>(prodOf(n,'coal')+prodOf(n,'iron')+prodOf(n,'gold')+prodOf(n,'sulfur'))/60,p:15,m:300},
   {k:'d_min2',n:'Banker of Aurelith',d:'Receive £10,000k in loan repayments.',v:n=>(n.lent||0)/10000,p:25,m:600},
   {k:'d_min3',n:'Sovereign Reserve',d:'Hold £20,000k in the treasury.',v:n=>n.treas/20000,p:40,m:0}],
  amb:['gold','coal','chest','bank'],
  ai:{build:{gold:1.6,coal:1.3,iron:1.3,sulfur:1.3,oil:1.3,chem:1.1,exchange:1.5,textile:.85,furn:.85},
      laws:{bank:{central:2},eco:{free:1},land:{crown:1}},
      tech:{pumps:1.5,bank:2,dynamite:1.8,drill:1.5,exchange:2,civil:1.2,sanit:1.3},
      dec:{convert:3,bourse:2,pass:1.8,rolls:1.5},dip:'banker',reserve:1.5}},

 {k:'sch',n:'Lyceum Realm',icon:'book',kind:'Electorate of ',tp:'cau',
  desc:'Not the most coal, but the people who know what to do with it.',
  strong:'Research, cheap discoveries, prestige from science, first to new methods',weak:'Ivory towers: lighter taxes and slower building',
  traits:[
   {id:'learned',name:'Learned Societies',icon:'book',desc:'Research +25%; discoveries cost 10% less; university grants give 50% more.',fx:{research:.25,tech_cost:-.1,uni:.5}},
   {id:'patent',name:'Patent Office',icon:'gear',desc:'Each discovery is worth 3 more prestige; +0.4% output per discovery (up to +15%).',fx:{prestige_tech:3,out_per_tech:.004}},
   {id:'ivory',name:'Ivory Towers',icon:'scroll',desc:'Tax income −6%; construction 10% slower.',fx:{tax:-.06,build_speed:-.1}}],
  laws:{edu:'public',press:'free',lab:'acts',eco:'mid'},
  tech:['school','press'],treas:0,
  start:{},
  pm:{b:'university',k:'poly',n:'Polytechnic institute',grp:'method',in:{},out:{},emp:6,levelFx:{research:.08},stateFx:{out:.02},req:{arch:'sch',tech:'parts'}},
  decision:{k:'congress',n:'Convene the Congress of Sciences',icon:'flask',cd:520,
   d:'Savants from every power gather in your capital to read papers and argue until dawn.',
   need:n=>!hasT(n,'university')?'Needs Research universities':'',
   cost:n=>Math.round((800+(n.gdp||0)*.6)/10)*10,wk:13,
   fx:'Research equal to 30 weeks of output, +15 prestige, relations +10 with every power; for 5 years rivals pay 10% less for the field you study',
   go:n=>{n.rp=(n.rp||0)+rpWeek(n)*30;n.pp=(n.pp||0)+15;n.cgk={k:n.cur,until:week+260};
     // relations are kept only between the player and each AI (o.rel): the player convening pleases every AI; an AI convening pleases the player
     if(n.id===player){for(const o of NAT)if(o.id!==player)o.rel=Math.min(100,relOf(o)+10)}else if(player>=0)n.rel=Math.min(100,relOf(n)+10)}},
  destiny:[
   {k:'d_sch1',n:'Age of Reason',d:'Make 20 discoveries by 1870.',v:n=>date.getFullYear()>1870&&techN(n)<20?0:techN(n)/20,p:15,m:300},
   {k:'d_sch2',n:'First Light',d:'Be the first power to discover Electrification.',v:n=>hasT(n,'electric')&&NAT.every(o=>o===n||!o.tech||!o.tech.electric||(o.tw||{}).electric>(n.tw||{}).electric)?1:0,p:25,m:600},
   {k:'d_sch3',n:'A Republic of Letters',d:'Run 4 levels of universities.',v:n=>lvls(n,'university')/4,p:40,m:1000}],
  amb:['learn','science','sol','power'],
  ai:{build:{university:2,power:1.25,machine:1.2,chem:1.2,hospital:1.3,exchange:1.1},
      laws:{edu:{public:2,compulsory:3},press:{free:2},lab:{acts:1}},
      tech:{university:2,dynamo:1.6,electric:2,hospital:1.4,massmedia:1.3,press:1.3,school:1.3},
      dec:{congress:3,academy:3,wire:1.3,vaccinate:1.2},dip:'scholar',reserve:1,uni:1}},

 {k:'fro',n:'Frontier Union',icon:'flag',kind:'Union of ',tp:'amb',
  desc:'There is always more land past the next ridge.',
  strong:'Cheap land, easier claims, fast settlement, hidden deposits',weak:'Rough living: dear railways, low living standards, few scholars',
  traits:[
   {id:'horizon',name:'Manifest Horizon',icon:'flag',desc:'Provinces cost 35% less; your claims need less standing and rivals need more against you; new states settle faster for 5 years.',fx:{land_cost:-.35,claim:.25,claim_def:.15}},
   {id:'homestead',name:'Homesteads',icon:'leaf',desc:'Towns grow faster; 50% more migrants arrive; each state holds 15% more farms and 25% more logging camps.',fx:{growth:.00008,mig_in:.5,cap_farm:.15,cap_log:.25}},
   {id:'rough',name:'Rough and Ready',icon:'warning',desc:'Railways cost 15% more; living standard −0.3; research −5%.',fx:{cost_rail:.15,sol:-.3,research:-.05}}],
  laws:{land:'crown',mig:'open',eco:'free',air:'dirty',trade:'mid'},
  tech:['saw'],treas:300,
  start:{popTop:2,each:{farm:1,log:1}},
  pm:{b:'log',k:'riverdrive',n:'River drive',grp:'method',in:{},out:{timber:5.5},emp:9,winter:.7,req:{arch:'fro',tech:null}},
  decision:{k:'survey',n:'Survey the interior',icon:'map',cd:260,
   d:'Survey parties with chains, theodolites and mules map the unknown country.',
   cost:n=>Math.round((300+60*mineOf(n).length)/10)*10,wk:13,
   fx:'Reveals every hidden deposit in your 3 least-surveyed states and adds one more of each state\'s richest resource',
   go:n=>{const L=mineOf(n).sort((a,b)=>Object.values(b.res).reduce((x,r)=>x+r.tot-r.disc,0)-Object.values(a.res).reduce((x,r)=>x+r.tot-r.disc,0)).slice(0,3);
     for(const t of L){let bk=null;for(const k in t.res){const r=t.res[k];r.disc=r.tot;if(!bk||r.tot>t.res[bk].tot)bk=k}if(bk){t.res[bk].tot++;t.res[bk].disc++}t.prospected=1}dirtyO=1}},
  destiny:[
   {k:'d_fro1',n:'Sea to Sea',d:'Own 6 more states than in 1836.',v:n=>(mineOf(n).length-(n.s0||0))/6,p:15,m:300},
   {k:'d_fro2',n:'The Settled West',d:'Grow your population 80% above its 1836 size.',v:n=>(n.pop||0)/(1.8*(n.p0||1)),p:25,m:600},
   {k:'d_fro3',n:'Rails to the Edge',d:'Lay a railway in every state you own (at least 10).',v:n=>{const m=mineOf(n),r=m.filter(t=>t.infra>0).length;return Math.min(r/Math.max(1,m.length),r/10)},p:40,m:1000}],
  amb:['land','rail','bread','work'],
  ai:{build:{farm:1.2,log:1.3,coal:1.1,iron:1.1,gold:1.15,rail:1.2,furn:1.1,machine:.85},
      laws:{land:{crown:2},mig:{open:2},eco:{free:1}},
      tech:{saw:1.3,canal:1.4,gauge:1.5,dynamite:1.4,reaper:1.5,medicine:1.3,drill:1.3},
      dec:{survey:2.5,frontier:2,mania:1.6,pass:1.4,land:1.3},dip:'expander',reserve:.9}},

 {k:'pop',n:'Teeming Empire',icon:'population',kind:'Empire of ',tp:'amb',
  desc:'Hands enough to build anything. The question is only what.',
  strong:'Huge workforce, more builder crews, fast building, cheap labour-heavy plants',weak:'Crowding: low living standards, unrest, slow research, costly bureaucracy',
  traits:[
   {id:'hands',name:'Countless Hands',icon:'population',desc:'One more builder crew; construction 15% faster; textile mills and furniture works +10%; labour counts 20% cheaper when choosing methods.',fx:{slots:1,build_speed:.15,out_textile:.1,out_furn:.1,wage:-.2}},
   {id:'mandarin',name:'Mandarin Bureaucracy',icon:'crown',desc:'Tax income +6%; state administration costs 25% more; research −10%.',fx:{tax:.06,admin:.25,research:-.1}},
   {id:'crowded',name:'Crowded Provinces',icon:'warning',desc:'Living standard −0.4; unrest rises a little; towns grow a little faster.',fx:{sol:-.4,unrest:.0005,growth:.00004}}],
  laws:{lab:'long',mig:'closed',press:'censor',edu:'church',eco:'mid'},
  tech:['civil'],treas:-100,
  start:{cap:{textile:1},grainMin:4},
  pm:{b:'textile',k:'putout',n:'Putting-out workshops',grp:'labour',in:{cotton:3},out:{cloth:3.6},emp:18,noBoost:1,req:{arch:'pop',tech:null}},
  decision:{k:'levy',n:'Call the Great Levy',icon:'hammer',cd:520,
   d:'Every district sends its quota of labourers to the national works.',
   need:n=>date.getFullYear()<1840?'Available from 1840':'',
   cost:n=>Math.round((500+(n.gdp||0)*.5)/10)*10,wk:1,
   fx:'For 26 weeks: construction 50% faster and everything in the queue 30% cheaper (refunded now); Workers −2 and unrest rising',
   go:n=>{let rf=0;for(const c of n.q)if(!c.pv&&!c.fi&&!c.ao)rf+=costOf(n,c.k)*.3;n.treas+=Math.round(rf);
     addMod(n,{id:'levy',name:'The Great Levy',icon:'hammer',weeks:26,desc:'Conscripted labour on the national works.',fx:{build_speed:.5,ig_workers:-2,unrest:.002}})}},
  destiny:[
   {k:'d_pop1',n:'Work for the Multitude',d:'Run 12 levels of textile mills and furniture works together.',v:n=>(lvls(n,'textile')+lvls(n,'furn'))/12,p:15,m:300},
   {k:'d_pop2',n:'Ten Thousand Towns',d:'Grow your population 50% above its 1836 size.',v:n=>(n.pop||0)/(1.5*(n.p0||1)),p:25,m:600},
   {k:'d_pop3',n:'Lift the Masses',d:'Raise national living standard to 10 by 1880.',v:n=>date.getFullYear()>1880&&(n.sol||0)<10?0:(n.sol||0)/10,p:40,m:1000}],
  amb:['work','gdp','mill','first'],
  ai:{build:{textile:1.3,furn:1.3,farm:1.2,cotton:1.2,rail:1.2,cannery:1.1,university:.8},
      laws:{lab:{long:2},mig:{closed:1},press:{censor:1},eco:{state:1}},
      tech:{civil:1.3,loom:1.4,saw:1.2,rotation:1.3,sanit:1.5,unions:1.4,medicine:1.3,gauge:1.3},
      dec:{levy:2.5,mania:1.5,wire:1.3,vaccinate:1.4},dip:'colossus',reserve:1,hire:1.5}},

 {k:'city',n:'Counting-House Republic',icon:'bank',kind:'Free City of ',tp:'mer',
  desc:'Small in acres, great in ledgers.',
  strong:'A powerhouse capital, high living standards, finance and cheap great works',weak:'Few states, weak claims, dear land and poor farms',
  traits:[
   {id:'princes',name:'Merchant Princes',icon:'bank',desc:'Capital +20% output; tax +5%; private investors save 50% more; plants abroad pay 10% more.',fx:{out_cap:.2,tax:.05,pool:.5,div:.1}},
   {id:'patrons',name:'Patrons of the Arts',icon:'star',desc:'Great works cost 20% less; +0.06 prestige a week; living standard +0.5.',fx:{won_cost:-.2,prestige:.06,sol:.5}},
   {id:'walls',name:'Walls and Water',icon:'warning',desc:'Your claims need half again as much standing; land costs 25% more; farms −10%.',fx:{claim:-.5,land_cost:.25,out_farm:-.1}}],
  laws:{trade:'free',eco:'free',bank:'central',edu:'public',lab:'acts'},
  tech:['school','bank'],treas:600,
  start:{cap:{furn:1,rail:1}},
  pm:{b:'exchange',k:'merchbank',n:'Merchant bank house',grp:'method',in:{},out:{},emp:4,levelFx:{tax:.03,pool:.25},capOnly:1,max:1,req:{arch:'city',tech:null}},
  decision:{k:'freeport',n:'Proclaim a free port',icon:'globe',once:1,
   d:'No duties, no questions: every flag is welcome at the city wharves.',
   cost:n=>Math.round((1000+(n.gdp||0))/10)*10,wk:26,
   fx:'Your capital trades as if under free trade (+8% there if coastal); each pact +1%; 3% of export value to the treasury; Industrialists +1, Landowners −1',
   go:n=>{const c=S[n.cap];addMod(c,{id:'freeport',name:'Free port',icon:'globe',desc:'A duty-free city.',fx:{out:c.coast?.08:.03}});
     addMod(n,{id:'freeportn',name:'Free port charter',icon:'globe',desc:'Merchants of every flag.',fx:{pact:.01,export:.03,ig_industrialists:1,ig_landowners:-1}})}},
  destiny:[
   {k:'d_city1',n:'Jewel of Aurelith',d:'Raise national living standard to 14.',v:n=>(n.sol||0)/14,p:15,m:300},
   {k:'d_city2',n:'Patron of Wonders',d:'Own 2 great works.',v:n=>wonN(n)/2,p:25,m:600},
   {k:'d_city3',n:'A Paper Empire',d:'Own 8 factory levels in other nations\' states.',v:n=>abroadLv(n)/8,p:40,m:1000}],
  amb:['sol','chest','abroad','bank'],
  ai:{build:{furn:1.2,textile:1.1,machine:1.2,exchange:1.6,university:1.2,power:1.15,farm:.7,coal:.8,iron:.8},
      laws:{trade:{free:3},eco:{free:2},bank:{central:2},lab:{acts:2},edu:{public:1,compulsory:2},spend:{works:1}},
      tech:{bank:1.3,exchange:2,tele:1.5,customs:1.6,joint:1.4,sanit:1.4,hospital:1.3,steamship:1.3},
      dec:{freeport:3,bourse:2.5,expo:2,academy:1.3,wire:1.3},dip:'patron',reserve:1.3,won:.5}}];
const ARK=Object.fromEntries(ARCH.map(a=>[a.k,a]));
```

Checked: this block and `assignArch` (2.2) were run in node against the real seed-1847 world, with stubs for the game
helpers. They parse, every Destiny `v` returns a number, and every decision's `need`, `cost` and `go` run without errors.

Implementation notes on the block:
- Relations exist only between the player and each AI (`o.rel`). The Congress therefore raises every AI's relation when
  the player convenes it, and the convener's relation with the player when an AI does.
- `abroadLv(n)` counts both the player's plants abroad (`t.fi`) and an AI's (`t.ao[k][id]`). Make the existing `abroad`
  ambition use it too. Today that ambition only works for the player, because AI plants are recorded in `t.ao`.
- `d_sch2` needs a discovery week per tech (`n.tw[k]=week` in `researchTick`). Without it, use "you have it and no other
  power has it".
- The `start` fields drive the new starting-economy code (2.3). They replace the `n.id%2` and `n.id%3` lines.
- `kind` replaces `KIND[k%KIND.length]`. `n.short` stays the generated name.

### 2.2 The assignment rule (deterministic, no `R()`)

Run it right after the nation-growth flood fill and **before** the starting-economy loop. It computes features per
nation, scores every archetype on them, z-scores each archetype's column across the 9 nations (so no archetype wins by
scale), then tries all 9! = 362,880 assignments and keeps the one with the highest total. That takes about 40 ms. There
are no ties in practice; if one occurs, the first permutation found wins, which is deterministic.

```js
function assignArch(){
  const RAWK=['grain','timber','fish','coal','iron','gold','cotton','rubber','oil','sulfur'];
  const F=NAT.map(n=>{const mine=ST.filter(t=>t.owner===n.id),r={};let pop=0,coast=0,area=0,mtn=0,lo=0,south=0;const front=new Set();
    for(const t of mine){pop+=t.pop;area+=t.area;if(t.coast)coast++;if(t.terrain==='Highlands'||t.terrain==='Hills')mtn++;
      if(t.terrain==='Plains'||t.terrain==='Steppe'||t.terrain==='Wetlands')lo++;if(t.y>H*.55)south++;
      for(const g in t.res)r[g]=(r[g]||0)+t.res[g].disc+(t.res[g].tot-t.res[g].disc)*.5;
      for(const b of t.nb)if(S[b].owner<0)front.add(b)}
    const k=mine.length||1;return{n,k,pop,area,coast:coast/k,mtn:mtn/k,lo:lo/k,south:south/k,front:front.size,capShare:S[n.cap].pop/Math.max(1,pop),r}});
  const avg={};for(const f of F)for(const g in f.r)avg[g]=(avg[g]||0)+f.r[g]/F.length;
  const mp=F.reduce((a,f)=>a+f.pop,0)/F.length,ma=F.reduce((a,f)=>a+f.area/f.pop,0)/F.length;
  const rel=(f,g)=>(f.r[g]||0)/Math.max(1,avg[g]||1);
  const spec=f=>{const v=RAWK.map(g=>rel(f,g)),m=v.reduce((a,b)=>a+b)/v.length;return Math.sqrt(v.reduce((a,b)=>a+(b-m)**2,0)/v.length)};
  const SC={
    mar:f=>2*f.coast+rel(f,'fish')+.5*rel(f,'timber'),
    ind:f=>rel(f,'coal')+rel(f,'iron')+.5*(1-f.coast),
    brd:f=>1.6*rel(f,'grain')+f.lo-.4*f.mtn,
    pla:f=>1.4*rel(f,'cotton')+1.2*rel(f,'rubber')+f.south,
    min:f=>1.5*rel(f,'gold')+.6*rel(f,'sulfur')+.5*rel(f,'oil')+f.mtn,
    sch:f=>-spec(f)+.5*f.capShare,               // the least specialised land: wins by learning, not deposits
    fro:f=>.4*f.front+1.5*(f.area/f.pop)/ma+.3*f.lo, // open borders and thin settlement
    pop:f=>1.8*f.pop/mp+.15*f.k,
    city:f=>4*f.capShare+.5*f.coast-.15*f.k};
  const AK=ARCH.map(a=>a.k),M=F.map(f=>AK.map(a=>SC[a](f))),Z=M.map(r=>r.slice());
  for(let j=0;j<AK.length;j++){const col=M.map(r=>r[j]),m=col.reduce((a,b)=>a+b)/col.length,s=Math.sqrt(col.reduce((a,b)=>a+(b-m)**2,0)/col.length)||1;for(let i=0;i<F.length;i++)Z[i][j]=(M[i][j]-m)/s}
  let best=null,bs=-1e9;const p=[...AK.keys()];
  (function perm(l){if(l===p.length){let s=0;for(let i=0;i<F.length;i++)s+=Z[i][p[i]];if(s>bs){bs=s;best=p.slice()}return}
    for(let i=l;i<p.length;i++){[p[l],p[i]]=[p[i],p[l]];perm(l+1);[p[l],p[i]]=[p[i],p[l]]}})(0);
  NAT.forEach((n,i)=>{n.arch=AK[best[i]];n.archFit=Z[i][best[i]]})}
```

**Result on seed 1847** (run with the real generation code in node):

| Nation | Archetype | Fit (z) | Why it fits |
|---|---|---|---|
| Yorsevholm | **city** Counting-House Republic | 2.12 | capital holds 34% of the people; small and coastal |
| Wensolmark | **mar** Merchant Admiralty | 1.27 | 83% coastal, timber 52, fish 22 |
| Ulith | **brd** Granary Crown | 1.19 | plains and steppe, grain 35, 83% coastal (exports) |
| Ranova | **sch** Lyceum Realm | 0.24 | a balanced, unspecialised resource base |
| Rosrosmark | **pop** Teeming Empire | 2.56 | 10 states, 7,208 people |
| Cascoren | **fro** Frontier Union | 0.93 | thinnest settlement, landlocked uplands, an unclaimed neighbour |
| Joror | **pla** Planters' Republic | 2.31 | the most cotton and rubber, deep south |
| Roslunsund | **min** Bullion State | 1.37 | gold 6, sulphur 6, 71% mountains |
| Tirholm | **ind** Forge Kingdom | 0.74 | coal 34, iron 18, highlands |

Seeds 7 and 2024 give similarly clean results. On seed 2024 two nations land at z ≈ −0.1 and −0.3 (Brikelsund as
Granary, Haleck as Admiralty). The endowment top-up covers them.

**Pinning for a fixed seed.** Keep `assignArch()` as the rule. If playtests show that Cascoren plays better as Forge and
Tirholm as Bullion, add `ARCHPIN={1847:{5:'ind',8:'min',7:'fro'}}`, applied after the rule. The design does not depend
on it.

### 2.3 Endowment top-up and starting economy

After `assignArch()`, guarantee each archetype its key resource **only when it is below the floor**. Use a hash RNG, not
`R()`: `const hr=(id,s)=>((id*2654435761+s*40503)>>>0)%1000/1000;`.

| Archetype | Floor (national total of discovered deposits) | Where to add (deterministic) |
|---|---|---|
| mar | fish ≥ 3 in every coastal state | each coastal state |
| ind | coal ≥ 12 and iron ≥ 10 | highest-elevation states first |
| brd | grain ≥ 1.2× the 9-nation average | plains and steppe first |
| pla | cotton ≥ 12, rubber ≥ 5 | moistest states first |
| min | gold ≥ 5, sulphur ≥ 4 | most mountainous states first |
| sch | — | capital population +10% ("university town") |
| fro | every state gets hidden deposits: `tot += 1 + floor(hr*2)` of its richest raw | all, left undiscovered for Survey |
| pop | — | — |
| city | capital population +15% | capital |

Then run the starting economy from `ARCH[].start`, apply `laws` (honouring tech `req`s: drop an option whose techs are
missing), grant `tech`, set `n.t0=tech.length`, add `treas`, apply the traits with `addMod(n,{id:'arch_'+id,...})`, and
set `n.s0`, `n.g0`, `n.r0`, `n.p0` for **every** nation. `aiPolicies()` (random laws) is deleted. The `TEMP` shuffle
becomes `n.tp=ARK[n.arch].tp`. Keep one dummy `R()` call per nation where the old shuffle consumed them, or accept that
later random events change; they are not map-relevant.

**Saves.** Persist `n.arch`, `n.t0`, `n.p0`, `n.emancip`, `n.gex`, `n.conv`, `n.cgk`, `n.tw`. In an old save without
`n.arch`, run `assignArch()` (same map, same result) and add the traits, but **not** the starting bonuses.

### 2.4 Nation-pick screen (`#nlist`, `data-n`)

Each card adds:
- the archetype name and icon under the nation name;
- one line each for "Strong:" and "Weak:", with the two `strong`/`weak` strings;
- three trait chips (`modChips` style), each with a `data-tip` holding its desc;
- "Plays like:" with the first sentence of the how-it-plays text;
- a difficulty pip (1 to 3). Initial guesses: brd, mar, ind = 1; city, min, pop = 2; pla, sch, fro = 3. Re-rate them
  from the bot-run win rates in section 4.

Diplomacy cards show the archetype instead of the temperament. The Ledger shows the Destiny progress of each rival.

---

## 3. AI competence plan

The new `aiTurn` is a scheduler. Each job has a period and a per-nation offset, so 8 AIs never all think in the same
week:

```js
function aiTurn(n){const A=ARK[n.arch],o=n.id*7;
  aiFinance(n,A);                                   // weekly: tax, reserve, debt
  if((week+o)%4===0) aiBuild(n,A);                  // monthly: construction (was weekly; up to 3 starts a month)
  if((week+o)%26===0) aiPM(n,A);                    // half-yearly: production methods
  if((week+o)%13===0){aiResearch(n,A);aiDecisions(n,A);aiDecrees(n,A)}
  if(week>52&&(week+o)%104===0) aiReview(n,A);      // every two years: laws
  if((week+o)%8===0) aiDiplomacy(n,A);              // pacts, loans, investment abroad, land, claims
  aiStall(n,A)}                                     // weekly: late-game money sinks
```

### 3.1 (a) Building profitable chains, not just raw goods

Today `estProfit` values a plant from current prices and the market's spare demand, with a crude labour check, and the
AI takes the fastest payback. Three gaps: it does not look past this week's price, it does not see its own chains, and
it has no strategic patience.

**1. Projected price.** Replace `price[g]` in `estProfit` with `pHat(g, dq)`, the price after the new output enters the
market (the same 0.75 elasticity the tick uses):

```js
const pHat=(g,dq)=>G[g][1]*Math.pow(clamp(((lastD[g]||0)+2)/((lastS[g]||0)+(QCAP[g]||0)*.6+dq+2),.3,3.5),.75);
// outputs: pHat(g,+q) ; inputs: pHat(g,-q)   (our extra demand raises the input price)
```

**2. Chain bonus.** This is the core of "chains". Compute a multiplier on profit per candidate (`n.net` already holds
the nation's net balance per good):

```js
function chainBonus(n,k){const d=B[k];let b=1;
  for(const g in d.out){const net=(n.net||{})[g]||0;
    if(net<-.5) b*=1+.3*Math.min(1,-net/(d.out[g]*2))*(pol(n,'trade')==='tariff'?1.5:1);   // import substitution
    const gap=((lastD[g]||0)-(lastS[g]||0)-(QCAP[g]||0)*.8)/Math.max(4,lastD[g]||0);
    if(gap>0) b*=1+.5*Math.min(1,gap)}                                                     // world shortage nobody is filling
  for(const g in d.in||{}){const net=(n.net||{})[g]||0;
    if(net>d.in[g]) b*=1.15;                       // we already make the input: processing it at home keeps its price up
    else if(avail[g]<.85&&!upstreamQueued(n,g)) b*=.7}  // a scarce input with nobody building more of it
  return b}
const upstreamQueued=(n,g)=>n.q.some(c=>B[c.k].out&&B[c.k].out[g]);
```

**3. Upstream first.** If the best candidate is held back by a scarce input (`avail<.85`), the AI ranks that input's
producers in its own states. If one pays back within 1.5× the limit, it builds that first and marks the downstream plant
as the next plan step.

**4. Chain templates (strategic patience).** Each archetype has an ordered plan; `ai.build` weights act inside it:

```js
const CHAIN={mar:['fish','cannery','port','furn','textile'], ind:['coal','iron','steel','tools','machine','power','autos'],
  brd:['farm','chem','cannery','furn'], pla:['cotton','textile','rubber','autos'], min:['coal','iron','gold','sulfur','chem','exchange'],
  sch:['tools','university','machine','power','chem'], fro:['farm','log','furn','coal','iron','steel'],
  pop:['farm','textile','furn','cotton','tools'], city:['furn','textile','tools','machine','exchange','power']};
// the first template step the nation does not yet run at 2+ levels and can build is "strategic":
// it is accepted up to payLimit*1.5, and if no candidate is found at all the AI prospects or researches its unlock
```

**5. Labour fit.** Profit is ×0.5 today when a state lacks free workers. Keep that, and add: if national joblessness is
above 12%, high-employment plants get `×(1+.5*jobless)`, which is the private investors' existing rule. A `wage`-cheap
archetype (`pop`) adds a further ×1.1 to plants with 12+ workers.

**6. Ambition pull.** For every unfulfilled ambition or Destiny with progress ≥ 0.5, a plant that raises it gets ×1.25.
Map each ambition to the building keys it rewards, e.g. `steel:['steel']`, `mill:['textile']`, `d_mar3:['port']`.

**7. The score.** `wk = costOf(n,k) / (e.p * A.ai.build[k] * chainBonus * labour * ambition) * (1 + R()*.15)`. It is
built if `wk < payLimit(n)` (3.6). `tpMul` is retired.

### 3.2 (b) Choosing production methods

The rule: **per nation, per building type, per PM group**. This matches the brief and V3-RESEARCH §7.12, so the AI has
at most about 40 decisions every 26 weeks.

```js
function aiPM(n,A){
  const W=wageOf(n)*(1+modSum(n,null,'wage'));          // £k per worker-week; see below
  for(const k of BK){const lv=lvls(n,k);if(!lv||!PMS[k])continue;
    for(const grp of PMS[k].groups){const cur=pmOf(n,k,grp.k);let best=cur,bv=-1e9,cv=0;
      for(const o of grp.opts){if(!pmOpen(n,k,o))continue;
        let v=0;for(const g in o.out)v+=o.out[g]*pHat(g,o.out[g]*lv)*(1+techMul(n,k));
        for(const g in o.in||{}){v-=o.in[g]*pHat(g,-o.in[g]*lv);if(avail[g]<.9)v*=avail[g]**2}  // input risk
        v-=W*labourShadow(n)*o.emp;
        if(o===cur)cv=v;if(v>bv){bv=v;best=o}}
      // hysteresis: switch only for a clear gain, at most every 26 weeks per building type
      if(best!==cur&&bv>cv*1.08+switchCost(k,grp)/26&&week-(n.pmw?.[k]||-999)>=26){setPM(n,k,grp.k,best.k);(n.pmw||(n.pmw={}))[k]=week}}}}
// wage proxy: value added per worker in the nation, against the continent (WAGEAVG is already computed in tick)
const wageOf=n=>Math.exp(WAGEAVG)*clamp(n.gdp/Math.max(1,mineOf(n).reduce((a,t)=>a+t.wf,0))/Math.exp(WAGEAVG),.5,2)*.15;
// labour is cheap when people lack work and dear when plants lack hands
const labourShadow=n=>{const j=jobless(n);return j>.15?.5:j<.03?1.5:1};
```

What this produces:
- cheap-labour `pop` keeps putting-out workshops and manual methods longer;
- `city` and `sch` (high wages, few hands) automate first;
- any nation short of tools or machinery holds back tier-2 methods until it builds that chain, which is exactly the
  Victoria-style puzzle;
- the 8% hysteresis plus the 26-week lock stop flip-flopping when prices wobble.

### 3.3 (c) Research toward the archetype

Replace the "random one of the first 3 open" line in `researchTick` with `aiResearch`, which sets `n.cur` when it is
empty:

```js
function techValue(n,x){let v=0;
  for(const b in x.mul||{}){const lv=lvls(n,b);if(lv)v+=x.mul[b]*lv*unitVA(n,b)*520}      // 10 years of extra value added
  for(const b of (x.unlocks&&x.unlocks.buildings)||BK.filter(b=>B[b].tech===x.k)){
    const e=bestEst(n,b);if(e>0)v+=e*3*260}                                               // 3 levels over 5 years
  v+=(TECHFX[x.k]||0)(n);                                                                 // flat effects, below
  return v}
function aiResearch(n,A){if(n.cur)return;const o=TECH.filter(x=>techOpen(n,x));if(!o.length)return;
  const sc=x=>{const own=techValue(n,x),kids=TECH.filter(y=>y.req.includes(x.k)).reduce((a,y)=>Math.max(a,techValue(n,y)),0);
    return (A.ai.tech[x.k]||1)*(own+.5*kids)/techCost(n,x)*(1+R()*.1)};
  n.cur=o.sort((a,b)=>sc(b)-sc(a))[0].k}
```

`TECHFX` estimates the flat-effect techs in £k of yearly value, so they compete fairly:
- `school`, `sanit`: `n.pop/100*1.5` (living standard → growth and stability);
- `bank`: `.1*n.inc*52`;
- `civil`: `.08*n.inc*52 + queued build value`;
- `gauge`: `.06*Σ rail levels*state gdp*52`;
- `tele`, `steamship`, `customs`: `pact gain*gdp*52`;
- `press`, `university`: `rpWeek*value of research` (value of research = mean remaining tech value / mean cost);
- `medicine`: as school;
- `unions`: `unrest exposure`;
- `joint`: `builder crew value`.

Plus a gate value of +25% for any tech that unlocks a law, decision or PM listed in the archetype's `ai.laws`, `ai.dec`
or `pm.req`.

**Universities.** `fundUni` is called when `uniWait(n)===0`, `n.treas > reserve(n)*1.5 + uniCost(n)`, and either
`A.ai.uni` is set or the nation's discovery count is under the median.

### 3.4 (d) Laws that fit

Replace `aiPolicies` (random) with the archetype's starting laws, and replace `aiReview` with a utility comparison
every 104 weeks, making at most 2 changes per review:

```js
function aiReview(n,A){n.conc=n.conc||{};const ch=[];
  const U=(c,o)=>{const fx=LAWFX[c][o](n);                   // estimated effects of that option
    return 10*(A.ai.laws[c]?.[o]||0)                        // archetype prior (worth £10k a week per point)
      + (fx.out||0)*n.gdp + (fx.tax||0)*taxBase(n) + (fx.cost||0)*-buildSpend(n)
      + (fx.sol||0)*solValue(n) + (fx.rp||0)*rpWeek(n)*rpVal(n) + (fx.pp||0)*ppVal
      + igValue(n,c,o)};                                    // how the angriest group's mood changes (3x weight if it is Angry)
  const cand=[];for(const c of POL){if((n.plock?.[c.k]||0)>week||(n.conc[c.k]||-1e9)>week-520)continue;
    const cur=pol(n,c.k),uc=U(c.k,cur);
    for(const o of c.o){if(o.k===cur||(o.req||[]).some(r=>!hasT(n,r)))continue;const d=U(c.k,o.k)-uc;
      if(d>Math.max(15,.12*Math.abs(uc)))cand.push({c:c.k,o:o.k,d})}}  // hysteresis: a clear gain or none
  for(const x of cand.sort((a,b)=>b.d-a.d).slice(0,2)){n.pol[x.c]=x.o;n.plock=n.plock||{};n.plock[x.c]=week+POLLOCK;ch.push(x)}
  emergencyLaws(n);   // living standard < 6 → lab 'acts'; unrest > .4 in 2+ states → press 'censor' or spend 'works'
  ...toast as today}
const solValue=n=>(n.sol<7?40:n.sol<10?20:8)*(n.pop/1000);   // living standard matters most when people are poor
```

Build `LAWFX` straight from the effect functions so the AI and the tooltips never disagree: `polOut`, `polSol`,
`polInc`, `costOf`, `wkOf`, `pvRate`, and the edu, bank and press effects in the pol package. Example entries:
- `eco.free` → `{cost:-.15, tax:-.05, pool:+1}`;
- `lab.acts` → `{out:-.05*indShare, sol:+1.5, growth:+}`;
- `edu.public` → `{rp:+.12, sol:+.4, upkeep:...}`;
- `bank.central` → `{tax:+.03, panic:-.5}`.

Interest groups now exist for the AI too: `grpScore` works on any nation; keep `n.gm` for display. The concession rule
stays: the angriest group (−2 or lower) wins its best concession first.

Expected outcomes, which also serve as test assertions:
- `pla` stays on `encl` and `long` until Emancipation, then moves to `acts`;
- `sch` and `city` adopt `compulsory` within 5 years of `civil`;
- `ind` drops `tariff` for `mid` once its net steel export exceeds 20% of its output;
- `pop` stays on `long` until living standard < 7.

### 3.5 (e) Using decisions and decrees

Every journal decision (`DCS`) and every archetype decision gets an AI scorer, `ai:(n)=>{value, t}`: an estimated £k
of value over 10 years plus a state target if needed. `aiDecisions` runs every 13 weeks:

```js
function aiDecisions(n,A){if(n.jd)return;                              // one national decision at a time
  let best=null;for(const d of [...DCS,...archDecs(n)]){const why=decWhy(n,d);if(why)continue;
    const c=d.cost(n);if(n.treas-c<reserve(n))continue;
    const r=d.ai?d.ai(n):null;if(!r)continue;const s=(A.ai.dec[d.k]||1)*r.value/c;
    if(s>1.2&&(!best||s>best.s))best={d,s,t:r.t}}
  if(best)startDecision(n,best.d,best.t)}
```

Scorer rules (value per 10 years, short form):

| Decision | AI takes it when | Value |
|---|---|---|
| `levees` | farms ≥ 3 in a state | flood risk × farm value |
| `canal` | coastal state with the most output | 5 extra pacts' worth + 10 prestige |
| `pass` | highlands state with mine deposits used ≥ 80% | rail levels × state output |
| `wire` | states ≥ 5 | per its modifier |
| `line` | `mar`/`city`/`pla`, coastal | export value × .05 |
| `bourse` | `city`/`min` early, others after 1870 | pool gain |
| `vaccinate` | population > median | as `medicine` |
| `mania` | 3+ states with infra < 2 and treasury < 3× rail cost | free rails − crash risk × 300 |
| `land` | `brd`/`fro`/`pla`; Landowners not Angry | farm cap value |
| `expo` | 6+ factory levels, treasury > 2× reserve | prestige |
| `frontier` | `fro`/`pop`, a state with sol > 8 and low population | growth |
| `grain` | grain `avail` < .8 | living standard |
| `academy` | `sch` first, others once rich | research |
| `rolls` | tax law and Landowners not Angry | tax gain |
| `navco`, `ironprog`, `grainex`, `convert`, `congress`, `survey`, `levy`, `freeport` | as soon as allowed and affordable | always ≥ 3× cost |
| `emancip` | rule in 1.2.4 | — |
| `mortgage` | treasury < cost of the best queued strategic build and no mortgage active | — |

`ppVal` (the £k value of a point of prestige to the AI) is the hinge between money and prestige. Start it at 40 and
tune it (section 4).

**State decrees** (`aiDecrees`, using the existing `t.dc` and `decCost`):
- `relief` where unrest > .35 or living standard < 5.5;
- `order` where unrest > .6;
- `health` where the smoke part is below −0.8;
- `settle` in `fro`/`brd` states with living standard > 9;
- revoke when the condition has cleared for 26 weeks, or the treasury is below reserve.

### 3.6 (f) Treasury and debt

```js
const weeklyCost=n=>mineOf(n).length*2.2*(1+modSum(n,null,'admin'))+n.pop/100*.12+lvlsAll(n)*.35;
const reserve=n=>Math.max(400,16*weeklyCost(n)+.02*n.gdp*52*(PANIC?1:.25))*(ARK[n.arch]?.ai.reserve||1); // ~4 months of costs plus panic cover
const payLimit=n=>{const x=n.treas/reserve(n);return clamp(55+45*x,55,300)*DF().ai*(ARK[n.arch].ai.reserve>1.2?.9:1)};
function aiFinance(n,A){const R0=reserve(n),x=n.treas/R0;
  // tax as a smooth controller, not a three-step switch: aim for 1.5x to 3x the reserve
  const tgt=x<.5?.32:x<1?.26:x<1.5?.22:x<3?.18:.12;n.tax+=clamp(tgt-n.tax,-.01,.01);   // at most 1 point a week
  // borrowing: only to fund a strategic or quick-paying build, only while debt service stays light
  if(n.treas<R0*.7&&bestPayback(n)<120&&debtService(n)<.15*Math.max(1,n.inc+debtService(n)))aiBorrow(n);
  // emergency: in the red, stop all new spending, revoke decrees, lift tax to .3 and set spending to frugal
  if(n.treas<0){n.freeze=8;for(const t of mineOf(n))t.dc=null;n.tax=Math.max(n.tax,.3);n.pol.spend='mid'}
  if(n.freeze)n.freeze--}
```

- `aiBuild` refuses any start that would take the treasury below `reserve/2`. Strategic chain steps may go to
  `reserve/3`.
- **AI-to-AI loans.** Create `n.owe` for AIs, using the player's structure: lender = the richest power with treasury >
  £4,000k that has a pact or relation proxy, amount `borrowAmt`, 15% interest (minus `loan_rate`), repaid over 104
  weeks. The lender adds to `n.lent`, which feeds `bank` and `d_min2`. Bullion States lend at twice the base rate.
- **The flat 1.5% AI public-spending skim is removed.** AIs follow their own `spend` law like the player. Grand
  projects give prestige to AIs too.

**Measures:**
- no AI below −£500k for more than 26 weeks in a row;
- fewer than 5% of AI-weeks spent below £0;
- median AI tax between .15 and .25.

### 3.7 Diplomacy by personality (`aiDiplomacy`)

| `dip` | Pacts (base chance ×) | Partner preference | Investing abroad | Lending | Land purchase | Claims |
|---|---|---|---|---|---|---|
| trader | ×3, keeps up to `2+pact_max` | complementary: high match between its imports and their exports | ×2 | yes | ×1 | never |
| rival | ×1 | any | ×1 | no | ×1 | `amb` thresholds |
| provider | ×2 | food importers | ×1 | no | ×1 | never |
| exporter | ×2 | `ind`/`pop` | ×1 | no | ×1 | rarely |
| banker | ×1 | rich powers | ×1.5 | ×2, to anyone with relations ≥ 0 | distressed ×2 | `cau` |
| scholar | ×2 | any | ×1 | no | ×1 | never |
| expander | ×1 | — | ×0.5 | no | ×2, plus unclaimed | 1.9× AI, 1.5× player |
| colossus | ×1 | — | ×1 | no | ×1.5 | `cau` |
| patron | ×2 | rich powers | ×2 | yes | ×0.5 | never |

Complementarity: `match(a,b) = Σ_g min(max(0,-a.net[g]), max(0,b.net[g]))*price[g]`. `aiPacts` picks the partner with
the highest `match` among those allowed, instead of choosing at random. This also makes "trade pact" meaningful in the
story: the Planters sign with the Forge, the Granary with the Teeming Empire.

### 3.8 (g) No late-game stall (`aiStall`)

A stall is a free builder crew, a treasury above 2× reserve, and nothing started for 8 weeks. When it is detected, the
AI walks the sinks in this order and stops at the first that takes the money:

1. Lift `payLimit` by 50% for 26 weeks (longer paybacks are fine for a rich power).
2. Upgrade production methods, ignoring the 26-week lock once.
3. Lay railways (busiest, least-linked state first; as today).
4. Hire builders, if 3+ candidates are blocked only by "All builders busy".
5. Start a great work: deterministic once affordable with 15% to spare, not a 5% roll. The Patron is fastest.
6. A decision: the best scorer with `s > 0.8` (lower bar).
7. Fund the universities.
8. Invest abroad (needs a pact) or lend.
9. Buy a province or press a claim, if the personality allows.
10. Spending law `works`, then `grand`. Grand converts money into prestige at the worst rate, so it is the last resort,
    but it is never idle.

Also: once every discovery is made, research turns into prestige (this already happens). The Patent Office trait keeps
`sch` competitive there.

**Measure:** stalled weeks as a share of AI-weeks after 1870 < 10%, and no AI with a treasury above £40,000k in 1900
(that would be hoarding).

### 3.9 Smaller fixes that matter

- `ambTick(n)` for every nation, and Destiny for every nation. AI toasts only when the player is "watching" (as today
  with an `R()<.25` throttle).
- The AI claim block in `tick` uses `claim` and `claim_def` and the personality thresholds, and requires a common
  border, as today.
- The AI respects `n.freeze`: no builds and no decisions while frozen.
- `estProfit` reads `costOf` with `cost_<k>` and `emp` with `emp_<k>`, so traits change AI choices automatically.

---

## 4. Balance: every archetype can win by 1900

### 4.1 Prestige routes

`prestige = 60·wonders + .15·GDP + pop/150 + (12+prestige_tech)·techs + 4·states + pp`, where `pp` collects ambitions,
Destiny, decisions, claims and spending. Each archetype has a different main route, and every archetype still collects
GDP prestige.

| Archetype | Main route | Secondary routes | What should limit it |
|---|---|---|---|
| mar | GDP via pacts and dividends; `abroad`, `bank` | wonders (canal) | hegemon wariness (pacts lapse) |
| ind | GDP (largest after 1860) | `steel`, `power`, `motor`, `first` | living standard and smoke; slow start |
| brd | population and living standard | `bread`, `sol`, Destiny | low GDP per head (grain is cheap) |
| pla | early GDP and cash, `corner`, `chest` | Emancipation +25 | research and unrest until reform |
| min | treasury → great works and `chest`, `bank` | gold income | weak factories, poor miners |
| sch | techs × 15 | `science`, `learn` | low cash and slow building |
| fro | states × 4, population | `land`, Destiny | living standard, research |
| pop | population and GDP by volume | `work`, `first` | living standard, unrest, research |
| city | wonders × 60 and `pp` (Patrons) | `sol`, finance | size: few states and people |

### 4.2 Balancing levers (in the order to turn them)

1. **Destiny difficulty.** The prestige per goal is fixed at 15/25/40; tune the thresholds. This is the cleanest lever
   because it only moves the archetype's own prestige.
2. **Trait magnitudes**, in steps of ±0.02 (output) or ±0.05 (costs).
3. **Starting treasury** (`treas`), in steps of ±100.
4. **AI-only weights** (`ai.build`, `reserve`, `ppVal`). These change AI competence, not the archetype, so use them
   when the player wins easily with an archetype but the AI loses with it.
5. **Endowment floors** (2.3), only if an archetype fails on more than one seed.
6. **Global:** hegemon threshold (1.35×) and the great-work count. Touch these only if one route (wonders, for example)
   dominates every archetype.

### 4.3 How to measure (bot runs)

Add to the debug build (`tools/mkff.sh`, `__dbg`) a headless league:

```js
__dbg.league({runs:30, years:64, shuffle:true, seed:null, player:-1|k, bot:{tech:1,rail:1,full:1}})
// player:-1 = all nine are AI (spectator run: ambTick, relTick and claims run with player<0 guards removed)
// shuffle:true = archetypes permuted across nations each run (a deterministic permutation from the run index),
//                so archetype strength is measured apart from geography on the fixed seed
// seed: when a seed option exists, also vary the map
// returns per run: [{arch, nation, prestige, rank, gdp, pop, sol, techs, states, wonders, treasMin,
//                    weeksNegative, stallWeeks, destinyDone, ambDone}]
```

Run 3 batches: (A) 30 runs all-AI with shuffle; (B) 30 runs all-AI on the natural assignment; (C) 9 × 5 runs where the
auto-bot plays each archetype in turn. A run of 64 game years at full speed with no rendering should take well under a
minute; if not, add a `__dbg.fast` flag that skips `draw()` and `ui()`.

**Pass criteria for balance:**
- every archetype's mean final prestige is within ±12% of the 9-archetype mean (batch A);
- every archetype is in the top 3 in at least 20% of runs and wins at least 5% and at most 25% (batch A);
- the 1900 spread is not flat: max/min prestige between 1.6 and 3.0 (the race must feel like one);
- in batch B, the natural-fit nation does better than its batch-A average (the assignment helps);
- identity check: the archetype is top 3 of the world in its signature metric in at least 60% of runs:

| Archetype | Signature metric |
|---|---|
| mar | export share and dividends |
| ind | steel output |
| brd | grain output |
| pla | cotton plus rubber share |
| min | mined goods and treasury |
| sch | discoveries |
| fro | states gained |
| pop | population |
| city | living standard |

**Pass criteria for AI competence:**
- no AI bankrupt (3.6 measures), and no stall above 10% (3.8);
- AI GDP grows 4× to 12× between 1836 and 1900 for every AI;
- the spread of AI GDP in 1900 (max/min) is at most 4×;
- each AI completes on average at least 6 standard ambitions and 1.5 Destiny goals;
- each AI builds at least 2 processing chains (a factory level whose main input it also produces);
- the AI picks the best production method in at least 80% of building-type checks, measured against a brute-force
  oracle over the PM options at current prices;
- auto-bot (batch C) median rank 2 to 5 on Standard. If the bot wins more than 50% of runs, the AI is still too weak;
  if it never reaches the top 3, the AI is too strong for a casual player and `DF().ai` must ease it on Gentle.

**Tuning loop.** Run batch A, then change one lever per run for the worst-scoring archetype (the archetype furthest from
the mean). Keep a CSV of `lever, value, mean prestige by archetype` in `design/balance-log.csv`. Stop when two
consecutive batches pass.

---

## 5. Implementation order (for the implementer)

1. Mechanics first: the keys in 1.1, `assignArch`, the endowment top-up, `ARCH`, starting economy, traits, the techCost
   fix, `s0`/`g0`/`p0` for all nations, and `ambTick` for all. Test that seed 1847 assigns as in 2.2 and the game runs
   20 years without NaN.
2. Pick screen, diplomacy cards and Destiny UI.
3. AI: finance (3.6) and stall (3.8) first, because they prevent bankrupt and hoarding AIs. Then build (3.1), research
   (3.3), laws (3.4), decisions (3.5) and diplomacy (3.7).
4. PM chooser (3.2), once PM-DESIGN lands.
5. `__dbg.league`, then the tuning loop in 4.3.
