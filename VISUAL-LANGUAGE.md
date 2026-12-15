# Ledger of Nations: visual language (icons and colour hints)

Owner's request: "I want a lot of icons in places and color should have hints too."
Reference feel: Victoria 3. Almost every number, good, building, group, law and stat has an icon, and every colour means something. We copy that principle, not their art, names or layouts.

Audit basis: `main/index.html` (3,575 lines) on 15 Dec, debug build `test-ff.html`. I played Rosrosmark with `__dbg.auto` from 1836 to 1900 and checked every screen at 1280×800, plus the phone preset (375×812). I read the DOM of each panel with every `<svg><use>` replaced by its icon name, so the "missing" lists below come from rendered output, not guesses. There were no console errors.

---

## 0. Ground rules (read first)

1. **Colour always means something.** If a colour does not encode good/bad, a category or a scale value, use the neutral ink (`--ink`, `--dim`, `--label`). Decorative brass (`--gold`, `--brass*`) is for frames, headers and chrome only, never for data.
2. **Never colour alone.** Every coloured value also carries a shape: a sign (+/−), an arrow (▲▼), an icon, a pattern or a word. That way a red/green colour-blind player loses nothing. The test: in greyscale, can you still tell good from bad?
3. **Text contrast ≥ 4.5:1** on the surface it sits on. All text tokens below are checked against the lightest dark surface, `--pan2 #1f2f3a`. On parchment (event titles, date block, end-screen header) use the `-d` (dark) variants, which are checked against `--parch2 #d8c393`.
4. **Fills may be darker than text.** Bar fills, map tints and chip borders only need 3:1 against their neighbour (WCAG non-text). Rarity steps r1/r2 and the raw IG colour for workers are fill-only.
5. **One number, one unit icon.** A number with no unit icon is a bug, unless it sits in a column whose header already has that icon.
6. **Icons are the last thing to drop.** On narrow screens, hide the caption label ("TREASURY") before the icon. Today it is the other way round (see 3.1).

---

## a) COLOUR SEMANTICS

Add one block to `:root` in the **css-shell** slot. It goes after the existing shell `:root` line (index.html:82), so it wins over the legacy `--good/--bad` in the first `<style>`. The existing names `--good --bad --warn` stay as aliases, so nothing breaks.

```css
:root{
 /* --- semantic (text-safe on --pan/--pan2; ratio vs #1f2f3a in comments) --- */
 --pos:#86d68f;   /* 7.9  good / gain / surplus / approve       */
 --neg:#ec6f5e;   /* 4.6  bad / loss / deficit / oppose         */
 --warn:#e3a55a;  /* 6.4  needs attention / idle / dear / timer low */
 --neutral:#b3ab9a;/* 6.0 no change / not applicable            */
 --info:#7fb6d9;  /* 6.3  informational, research, neutral news  */
 --fame:#e2c27c;  /* 8.0  prestige, ambitions, great works, "you" */
 --good:var(--pos);--bad:var(--neg);           /* legacy aliases */
 /* dark variants for parchment surfaces (ratio vs #d8c393) */
 --pos-d:#245a28; /* 4.7 */ --neg-d:#8a2519; /* 5.2 */ --warn-d:#6e420a; /* 5.0 */
 --info-d:#1a4c6c;/* 5.3 */ --fame-d:#5a4320; /* 5.4 */
 /* translucent washes for row/chip backgrounds (never carry text colour alone) */
 --pos-bg:#86d68f1f;--neg-bg:#ec6f5e1f;--warn-bg:#e3a55a1f;--info-bg:#7fb6d91a;--fame-bg:#e2c27c1a;

 /* --- goods categories (text-safe) --- */
 --gc-raw:#c9a27a;      /* 5.9 grain fish timber iron gold cotton rubber sulfur */
 --gc-energy:#e8c547;   /* 8.2 coal oil electricity                            */
 --gc-industrial:#8fb0cc;/*6.1 steel tools fertilizer machinery                */
 --gc-consumer:#e08fa6; /* 5.7 cloth furniture canned                          */
 --gc-luxury:#c39be6;   /* 6.0 autos                                           */

 /* --- tech categories, also law-group families (see below) --- */
 --tc-production:#c98a5a;/* copper, kept darker than --warn */ --tc-society:#6fb6de;/* 6.2 */ --tc-statecraft:#b994e0;/* 5.5 */
 /* era tints: background washes for era bands in the tree, timeline ticks */
 --era1:#8a7a5c;--era2:#6f8a5a;--era3:#7a8696;--era4:#c9b45a;--era5:#a0644a;

 /* --- interest groups (identity only: icon, clout fill, card edge; text = -t variant).
        Hues kept off the pos/neg/warn/info/fame axis so a group never reads as good or bad; mood carries that. --- */
 --ig-industrialists:#9fb0c4;/* steel */  --ig-industrialists-t:#a9bacd;
 --ig-landowners:#b89c6a;    /* olive brown */ --ig-landowners-t:#c4a978;
 --ig-workers:#c487b8;       /* orchid */ --ig-workers-t:#cf98c4;

 /* --- scales (5 steps each, low→high) --- */
 --rel-hostile:#ec6f5e;--rel-cool:#e3a55a;--rel-neutral:#b3ab9a;--rel-cordial:#b5d47a;--rel-friendly:#6fd08a;
 --sol-0:#ec6f5e;--sol-1:#e3a55a;--sol-2:#d8c27a;--sol-3:#a8d27a;--sol-4:#6fd08a;
 --px-cheap:#6fd08a;--px-low:#a8d27a;--px-norm:#b3ab9a;--px-high:#e3a55a;--px-dear:#ec6f5e;
 --rar-1:#8a8170;--rar-2:#a88a5a;--rar-3:#d4b06a;--rar-4:#ecd28c;--rar-5:#fff1c4; /* 1–2 fill only */
}
```

### Where each one applies

| Token(s) | Meaning | Text | Chip border | Bar fill | Medallion ring | Map | Non-colour pair (required) |
|---|---|---|---|---|---|---|---|
| `--pos` / `--neg` | gain/loss, surplus/deficit, approve/oppose, effect good/bad for the player | yes | yes | yes | yes (modChip, event option) | migration, wages, work lenses | sign **+/−** and **▲/▼**; `check`/`cross`/`warning` icon on states |
| `--warn` | needs attention but not lost: idle capacity, "dear", low funds, short deadline, uneasy group | yes | yes | yes (striped `u` overlay) | yes | — | `warning` icon or word ("idle", "dear") |
| `--neutral` | no change, ±0, not applicable | yes | yes | track colour | — | — | "±0", "—" |
| `--info` | research, discoveries, neutral news, tips | yes | yes | research progress | — | — | `rp`/`info` icon |
| `--fame` | prestige, ambitions, great works, the player's own row ("you") | yes | yes | prestige bars | gold ring | player highlight | `prestige`/`star`/`crown` icon |
| `--gc-*` | **category** of a good (not its own colour) | category label only | `goodChip` left border, exchange group header rule | exchange category subtotals | `goodTok` ring tint (2px) | — | the good's own icon; category name in header |
| `G[g][2]` via `goodCol(g)` | the **individual** good | no (name stays `--ink`) | — | resource bars, price chart line | icon fill (goodIcon) | resource lenses | the icon itself |
| `--tc-*` | tech category | category header text | tech card left border (3px) | category progress "8/18" bar | `tc-*` ring | — | `tc-*` icon |
| `--era1..5` | era of a tech/time band | no | — | era band background at 10–14% alpha | — | — | era label "1848 · Railway age" |
| `--ig-*` | which interest group | name text (`-t` variant for workers) | IG chip border | clout bar (already uses `GRP.col`) | ig icon tint | — | `ig-*` icon + name |
| law families | law group domain: **Economy** (eco, trade, bank) = `--tc-production`; **Society** (lab, edu, mig, air) = `--tc-society`; **State** (spend, land, press) = `--tc-statecraft` | group title | law card left border | — | `law-*` icon tint | — | `law-*` icon |
| `--rel-*` | relation −100..100: Hostile < −40 ≤ Cool < −10 ≤ Neutral < 30 ≤ Cordial < 60 ≤ Friendly | relation word | nation card border | relation bar (diverging from 0) | — | rel lens | word + signed number ("Cool · −15") |
| `--sol-*` | living standard 0..20: <5 Destitute (unrest), 5–8 Poor, 8–12 Modest, 12–16 Comfortable, 16+ Prosperous | value | — | SoL meter | — | sol lens | word in tooltip; `unrest` icon below 5 |
| `--px-*` | price vs normal (r = price/base): <0.75 cheap, <0.9 low, 0.9–1.15 normal, <1.3 high, ≥1.3 dear | price | — | sparkline stroke | — | — | ▲▼ plus "cheap"/"dear" word (already there for the extremes) |
| `--rar-*` | resource abundance in a state (deposit levels: 1–2, 3–5, 6–9, 10–14, 15+) | r3+ only | — | deposit bar fill **behind** the good colour (thin underline) | — | resource lenses (replace the "brighter is richer" ad-hoc ramp) | 1–5 pips `●●●○○` |
| `--parch*` + `-d` variants | parchment surfaces | only `-d` and `--inkD` | | | | | |

**Consolidation (do with the tokens):**
- Remove the stray hex values for the same meanings: `#d9a05a` (9 uses → `--warn`), `#e05a48` (3, fails contrast at 3.75 → `--neg`), `#e2685a` and `#8fcf86` (the legacy `--bad`/`--good` values, 3 and 6 uses → tokens), and `var(--ink2,#bbb)` (an undefined variable used for the "Content" mood in `igState` text, the top-bar IG tooltip and diplomacy → `--neutral`).
- `relCol()` (index.html:1100) cuts at 30/−10, but `relName()` cuts at 60/30/−10/−40. Replace both with `relTone(v)`, which returns `{word, cls, col}` using the five steps above.
- The map legend gradients in `legend()` (index.html:1777–1782) use eight different hand-made reds and greens. Route sol, wage, mig, work and rel through the scale tokens (read them with `getComputedStyle` once at start-up and use them for the canvas too), so the map and the panels agree.

---

## b) ICON PLACEMENT RULEBOOK

### b1. Units: every number gets its unit icon

| Quantity | Icon | Size rule | Example output |
|---|---|---|---|
| money (£k), costs, prices, budget lines | `treasury` for stocks (the treasury), `coin` for flows and prices | 14 px inline, 16 px in stat rows | `[coin] £480k` |
| weekly money change | `coin` + delta arrow | | `[coin] ▲ +£292k/wk` (green) |
| population, people | `population` | | `[population] 1.33M` |
| workers, jobs, unemployed | **new** `worker` (see c-missing) | | `[worker] 547k of 560k` |
| living standard | `sol` | | `[sol] 13.5` with `--sol-*` colour |
| research points | `rp` | | `[rp] 15.9/wk` |
| prestige | `prestige` | | `[prestige] 659` |
| output / GDP | `gdp` | | `[gdp] £288k/wk` |
| time: weeks, months, deadlines | `timer` (deadline < 13 weeks → `--warn`, < 4 → `--neg`) | | `[timer] 12 wk` |
| construction time and queue | `construction` | | |
| unrest | `unrest` | | |
| migration | `migration` + arrow (▲ arriving, ▼ leaving) | | |
| infrastructure (railway levels) | `b-rail` | | `[b-rail] +3` |
| goods quantities | `goodIcon(g,14)` before the number; the unit word drops | | `[grain] 76.8` (not "76.8 grain") |
| trade pacts | `pact` | | |
| tax | `tax` | | |
| percentages of capacity ("63% in use") | **new** `gauge` | | |

### b2. Things get their own icon, always

- **Goods:** any mention of a good in a list, table, chip, tooltip or effect text uses `goodTok(g)` (lists, ≥22 px) or `goodIcon(g,14)` (inline). In running prose sentences (event text, descriptions), keep the word, but chips and effect lists get icons.
- **Buildings:** `bIcon(k)` before every building name: lists, build buttons, construction queue, investment suggestions, "Made by / Used by", tech "Opens:", toasts that name a building.
- **Laws:** `icon('law-<group>')` before every law name, including in the diplomacy "Laws:" line and IG preference lines.
- **Interest groups:** `icon('ig-<key>')` tinted with the IG colour, always followed by the name or mood. They never appear as text alone ("Industrialists: Pleased" → `[ig-industrialists] Pleased`).
- **Nations:** `flag(n)` before every nation name (already done in most places; still missing in toasts and Gazette lines).
- **Techs:** the `tc-<cat>` icon on every tech card and wherever a tech is named in a "Needs …" line.
- **Modifiers:** `modChip` (already done). An effect list inside a tooltip uses `fxIcon(key)` per line.

### b3. Deltas

- Any change value: `delta(v)` → `▲ +4%` in `--pos`, `▼ −2%` in `--neg`, `± 0` in `--neutral`.
- When up is bad (costs, unrest, prices for a buyer, people leaving), pass `{invert:true}`. The arrow still shows the direction; the colour shows good/bad. Price changes on the exchange are **neutral-coloured with arrow**, because whether a rise is good depends on whether you sell or buy. Only the dear/cheap state is coloured (`--px-*`).
- Never show an unsigned change.

### b4. Headers, buttons, notices, empty states

- **Section headers** (`#panel h3`, screen `h3`): leading icon 16 px in `--label` colour, made by `h3i(icon, text)`. Mapping: Natural resources `pickaxe`, Industry `factory`, Projects here / Build `build`, Under construction `construction`, State decree `scroll`, Diplomacy `diplomacy`, Modifiers `star`, Weekly budget `treasury`, Private investors `bank`, Trade `trade`, Your states `map`, Great works `tower`, Prestige `prestige`, Ambitions `crown`, Best investments `coin`, Goods `market`, Biggest producers `factory`, Biggest buyers `trade`, Uses `gear`, National reserve `bank`, Interest groups `ig`, Laws `scales`, Notices `info`, Chronicle `scroll`, Final standings `crown`.
- **Buttons:** leading 16 px icon for every action button. Build `build`, Survey **new** `survey`, Enact `scroll`, Lend/Borrow `loan`, Gift **new** `gift`, Sign trade pact `pact`, Guarantee **new** `guard`, Buy state `claim`, Press a claim `claim`, Buy/Sell reserve `plus`/`minus`, Hire builders `hammer`, Fund the universities `school`, Queue `queue`, Remove `cross`, Close `close`. A cost inside a button uses `money()` with the coin icon: `[build] Build · [coin] £480k`.
- **Notices (toasts, Ledger log, Chronicle):** typed by kind, not by regex. `toast(msg, {kind, icon})`; the kinds are `good`(star, `--pos` frame), `bad`(warning, `--neg`), `warn`(warning, `--warn`), `build`(the building's bIcon), `tech`(rp, `--info`), `trade`(coin), `dip`(flag of the other nation or handshake), `event`(event medallion symbol), `fame`(prestige, `--fame`). The left border is 3px in the kind colour. Keep `toastIcon()` only as the fallback when no kind is passed.
- **Empty states:** a 48 px icon at 25% opacity, centred, with one line of dim text and, if possible, a call-to-action button. Examples: no construction ("No builders at work", `construction`); research queue empty ("Scholars idle: pick a discovery", `rp`, `--warn`); no pacts (`pact`); no modifiers (`star`); journal with no situations (`journal`); reserve empty (`bank`).

### b5. Sizes and alignment

| Context | Size | Notes |
|---|---|---|
| inline in text, chips | 14 px | `vertical-align:-.2em` (already `.ic`) |
| table row lead | 18 px or `goodTok(g,22)` | fixed-width first column |
| section header | 16 px | `--label` colour |
| stat block (panel header stats, end screen) | `ringIcon(name,28)` | above or left of the value |
| top bar | ring 32 px (shell) | |
| empty state | 48 px, 25% opacity | |
| event medallion | 64 px+ (already done) | |

---

## c) PER-SCREEN CHECKLIST (ranked by visibility)

The format is: **selector or function (index.html line)**, what is there today, then what to add.

### P1: seen every few seconds

**1. Top bar: `shellUI()` (2545), `topFit()` (2570), CSS 209–215**
- [ ] **The icons disappear at ordinary desktop widths.** At 1280×800 `topFit` applies c1 c2 c3, and `#top.c3 .tw-ic{display:none}` hides *every* stat icon, so the bar reads "£50,552k TREASURY · £1,652k GDP / WEEK" with no icons at all. Research `#sRpW` is also hidden by c2. Reorder the steps so they hide the caption labels (`.tw-v span`) at c2 and shrink the icon rings at c3. Icons should only go at c6, if ever. The labels move into the tooltip.
- [ ] Interest groups `#sGrp`: three grey/green dots coloured by **mood** only. Draw `icon('ig-<key>',14)` tinted with the IG colour inside a ring whose **border** is the mood tone (`--pos` pleased, `--neutral` content, `--warn` uneasy, `--neg` angry). Add the mood glyph (▲ / · / ! / ✕) for colour-blind players.
- [ ] Treasury delta "+292": use `delta()` with an arrow and the /wk unit.
- [ ] Prestige "#1 · 659": add a medal tint for rank 1–3 (`--fame`) and the `prestige` icon in front of the number.
- [ ] Living standard meter: fill it with `--sol-*` by value (today it is always green).
- [ ] Tooltips for Output, Population and Living standard are static text. Add a live breakdown with icons: top 3 producing goods with goodIcon, growth and migration with `delta()`.

**2. State panel: `panel()` (2287), `resRow()` (2274)**
- [ ] Header stat row (People / Living standard / Output): `ringIcon('population'|'sol'|'gdp',28)` per block. Colour the SoL value by `--sol-*`. On phones the icons replace the wrapped two-line labels ("OUTPUT / WEEK"), which saves a row.
- [ ] "6k a year arriving" / "61k a year leaving": `migration` icon + ▲/▼.
- [ ] Natural resources (`resRow`): replace `<span class="dot">` with `goodTok(k,22)`. Price "£2.1" → `priceTag(g)` (coloured by `--px-*` with an arrow). Add abundance pips (`--rar-*`). "more may lie hidden" → `survey` icon in `--info`. "room for 14" is already green; add ▲.
- [ ] Industry rows: output "76.8 grain" → `[grain] 76.8`. "63% in use" → `pctBar` mini-meter, `--warn` below 75%, `--neg` below 50%. "idle capacity" already uses `#d9a05a` → token + `warning` icon.
- [ ] "Jobs 547k of 560k workers · 12k without paid work": add the `worker` icon. Unemployment above 5% → `--warn`, above 15% → `--neg`. "short of workers" (foreign view) → `--warn` + icon.
- [ ] Build list ("Projects here" `.opts button`): **no building icons at all.** Add `bIcon(k,20)` before every option. "pays back ~66 wk" is coloured; add a `coin` icon. "Deposit fully used" / "At maximum" / "Needs X" → `lock` icon, with the tech's `tc-*` icon in "Needs". Duration "6 wk" → `timer`.
- [ ] "Under construction": `bIcon` + `construction` progress bar + `timer` weeks.
- [ ] "Why living standard is…": each line gets `fxIcon` and `delta()` arrows (the colours are already there).
- [ ] State decree options: a `scroll` header icon, an icon per decree (Relief works `heart`, Promote settlement `leaf`, Keep the peace `unrest`, Public health `drop`), and the cost per week with `coin`.
- [ ] Survey: `survey` icon on the button.
- [ ] Foreign state, Diplomacy block: "regards you as cool (−15)" → `relChip(v)`; buy/claim buttons get `claim`/`coin` icons; "Must border your nation." → `lock` + `--warn`.
- [ ] Owner line `.chip` square → `flag(owner,18)`.

**3. Notices / toasts: `toast()` (2261), `toastIcon()` (2615)**
- [ ] The most frequent notice, "X completed in Y.", falls through to the generic `info` icon, because the regex has `built` but not `completed`. Pass `{kind:'build', icon:'b-'+k}` from the construction-complete call site.
- [ ] "Your power now overshadows all others…" shows `info`. It is a warning (relations cool) → `warn`.
- [ ] Nation names in toasts ("Tirholm and Joror sign a trade pact") → flags.
- [ ] Add the left border in the kind colour (see b4).

**4. Map lens strip and legend: `legend()` (1775), `lensBuild()` (2576)**
- [ ] The legend title has no icon. Add `icon('mm-'+mode,16)`.
- [ ] The legend title overflows its frame ("Migration (share of people a year)" is clipped at 1280). Shorten it to "Migration" and move the unit into the subtitle.
- [ ] Swatches → tokens (see Consolidation). Relations get a 5-step legend matching `relName`.
- [ ] Resource lenses: the swatch is the good's own hex `#3d3d42` (coal), which is invisible on dark. Use `goodTok(g,18)` in the title and the `--rar-*` ramp for richness.

### P2: opened every session

**5. Exchange: `market()` (2413), `investHTML()` (2405), `pIdxHTML()` (2411)**
- [ ] Goods list: group the 19 rows under category headers (Raw, Energy, Industrial, Consumer, Luxury). Each header has a 2px rule in `--gc-*` and the `goodTok` ring tinted with the category colour.
- [ ] Price change "+14%" is `--dim` with no arrow → `delta(ch,{neutral:true})`. Only the price itself takes the `--px-*` tone.
- [ ] Supply/demand "240 / 579": colour the larger side. Shortage (demand > supply × 1.1) → `--warn` with ▼ and the word "short"; glut → `--info` with ▲ and "glut". Add a thin two-tone balance bar (`pctBar`).
- [ ] The sparkline stroke has only gold or red. Use `--px-*` for the 5 steps.
- [ ] Best investments: add a `bIcon` per row. "+£8k/wk" → `--pos` with `coin`. "short of workers" → `--warn` + `worker`.
- [ ] Price level "147% of normal" uses `#d9a05a` → `--px-*` + arrow.
- [ ] Top producer share line: fine. "you" → `--fame`.

**6. Good detail: `goodPanel()` (2433)**
- [ ] The title has a plain circle (`○ Cotton`) → `goodTok(g,32)` + category label in `--gc-*`.
- [ ] "£4.3 now (normal £2.4)" → `priceTag`. "supply 240 / demand 579" → the balance bar from item 5.
- [ ] "Short supply: …" note → `notice('warn', …)` with an icon.
- [ ] Biggest producers/buyers: bars are all green / all red. Keep them, but tint the player's row `--fame`.
- [ ] "Uses: Made by: Cotton plantation. Used by: Textile mill." is plain text → `bChip(k)` chips (bIcon + name, clickable).
- [ ] National reserve: "You hold 0 · worth £0k" → empty state; Buy/Sell buttons → `plus`/`minus` + `coin`.

**7. Research: `techPanel()` (924), CSS 445–455**
- [ ] **Zero icons on the whole screen** (in this build it is still a list). Every card gets a `tc-<cat>` medallion tinted with `--tc-*` and a 3px left border in the category colour.
- [ ] Category headers ("PRODUCTION · Farms, mills… · 8/18") → `tc-*` icon + progress bar in the category colour.
- [ ] Era headers ("1848 · Railway age") → an `--eraN` tinted band background.
- [ ] States: Discovered → `check` + `--pos`; Studying → `rp` + `--info` + progress bar; Locked → `lock` + `--neutral`; Queued → `queue` + number.
- [ ] Effect text "Farms produce 20% more grain" → add icons: `bIcon('farm')` and `goodIcon('grain')`. Use `techUnlockList()` (2922) to render "Opens:" as `bChip`s.
- [ ] "Ahead of its time: +150% cost until 1860" → `--warn` + `timer`.
- [ ] Header "15.9 research a week · 1,422 banked" → `num(…,{icon:'rp'})`.
- [ ] "Fund the universities" button → `school` icon + cost with coin.

**8. Policies: `polPanel()` (3100), `igState()` (3014), `stanceChips()` (3099)**
- [ ] The IG card icon is brass. Tint it with the IG colour (`--ig-*`) and ring it with the mood tone.
- [ ] "Content +2" mood label → `moodChip(mood, v)` with a glyph and tone. Today it uses the undefined `--ink2`.
- [ ] Approval bar marker: fine. Colour the bar track segments by angry/uneasy/content/pleased zones (already partly there).
- [ ] Reasons "+2 factories running full" → `delta()` arrows + `fxIcon` where they map.
- [ ] Law cards: add a family colour border (Economy/Society/State). On each option button show the IG stance mini-chips (`stanceChips` already exists; use the IG icon, not the name, at 14 px: `[ig-workers]▲2`).
- [ ] "No special effects." → neutral dim with `—`. Locked options already show `lock` icons; add the `tc-*` icon of the tech they need in the tooltip.

**9. Journal: `jourPanel()` (3494), `jPanelHTML`, `decisionsFor()`, `ambHTML()` (1401), `wonHTML()` (1393)**
- [ ] **Tabs have no icons.** The journal hand-rolls `<button role=tab>` instead of `tabsHTML(list, active, attr)`, which takes an icon. Use Situations `journal`, Decisions `scroll`, Ambitions `crown`, Great works `tower`. Show the count as a badge.
- [ ] Situation goals use "○" text bullets → `check` (`--pos`) / `timer` (`--warn`) icons + `pctBar` progress. The "20 months left" deadline → `timer` + tone by urgency.
- [ ] "If you succeed: …" / "If time runs out: …" → two framed rows, `--pos-bg` with `star` and `--neg-bg` with `warning`.
- [ ] Decisions: cost and duration → `coin` and `timer`. "Not yet possible · Needs Canal engineering" → `lock` + `tc-*` icon. State pick buttons (Arlunova, Jorholm…) → mini SoL tone dot + name.
- [ ] Ambitions: "✓ Mill town Done" is a text check → `check` icon in a `--pos` ring. Each ambition needs its own motif icon (Coal and iron `pickaxe`, Mill town `b-textile`, Iron horse `train`, Gold standard `gold`, Granary `grain`, Work for all `worker`, Learned nation `book`, Room to grow `claim`, Age of steel `steel`, Good living `sol`, Engine of industry `factory`, War chest `treasury`, Banker to the world `bank`, Capital abroad `globe`, Electric age `electricity`, Motor age `autos`, Age of science `rp`, Corner the market `market`, First among powers `crown`). Reward "+10 prestige · £300k" → `num` with `prestige` and `coin`. Progress bars for unfinished ambitions.
- [ ] Great works: no icon, no progress. Royal Observatory `rp`/`tower`, Crystal Palace **new** `palace`, Great Ship Canal `ship`, Transcontinental Railway `train`. Show the winner's flag; the cost and weeks get icons.

**10. Decision events: `playerEvent()` (1344), `#evt .opt`**
- [ ] The medallion and parchment are good. The option `<small>` effect lines are uniform dim text. Render effects as chips via `fxChips(fx)`: `[coin] −£200k` (`--neg`), `[sol] +0.4` (`--pos`), `[population] −4%` (`--neg`). Also add a small tone stripe on the option's left edge from `jTone(fx)` (good/mixed/bad), so the player can read the trade-off at a glance.

**11. My nation: `showNation()` (2373), `tradeHTML()` (2352)**
- [ ] "Weekly budget" rows (Taxes, Gold mines, Public services, State administration, Building upkeep, Public works) have no icons → `tax`, `gold`, `heart`, `politics`, `construction`, `hammer`. Balance → `delta()`.
- [ ] Trade exports/imports "Grain 142/wk £295k" → `goodTok` + qty + value. Headers "Exports"/"Imports" → `up`/`down` icons (already green/red).
- [ ] "Trade · deficit £1,572k a week" → `--neg` + ▼.
- [ ] Your states list "£361k · SoL 13.9" → `gdp` icon, SoL value coloured by `--sol-*`, and a tiny meter.
- [ ] Great powers list → add a prestige medal for the top 3.
- [ ] Private investors "Saved £4,675k" → `bank` icon; the queued plant → `bIcon` + `timer`.

**12. Diplomacy: `dipPanel()` (1196)**
- [ ] The relation bar is a grey track with a gold knob, so it carries no colour meaning. Draw a diverging bar (centre = 0) filled with `--rel-*`, using the same word and number.
- [ ] "Neutral · 5" in `--acc` → `relChip(v)`.
- [ ] Character "· Mercantile" → trait icon (Mercantile `coin`, Industrious `factory`, Ambitious `crown`, Agrarian `wheat`, Cautious `scales`).
- [ ] "Industrialists: Pleased · Landowners: Uneasy …" → three `igMood` mini-chips (icon + mood glyph).
- [ ] "Laws: Laissez-faire, Enclosure, …" → `law-*` icons with the name in the tooltip (saves a whole line).
- [ ] Buttons: five full-width text buttons per nation is the biggest visual block. Make them a compact row of icon buttons with labels: `loan` Lend, `loan` Borrow, **new** `gift` Gift, `pact` Pact, **new** `guard` Guarantee. Cost goes in the tooltip and a small caption.
- [ ] "Pacts with Wensolmark, Tirholm" → flags. "Shares a border with you" → `claim` icon.

**13. Ledger: `ledPanel()` (2460), `gazette()` (1111)**
- [ ] Gazette bullets "•" → typed icons (good/bad/neutral news), with nation flags.
- [ ] Chart tabs (Prestige, Output, Living standard, Population, Production) → `tabsHTML` with icons `prestige gdp sol population factory`.
- [ ] Notices log: date + text only → the same kind icon as the toast (store `kind` in `LOG`). Filters "All notices / Decisions and milestones" get icons.

### P3: once per game

**14. Nation pick: `#intro .nlist button`**
- [ ] "10 states · 7.21M people · output £390k/wk" → `num` with `map`, `population`, `gdp` icons.
- [ ] "Rich in gold, cotton, rubber" → three `goodTok(g,20)`.
- [ ] Difficulty buttons Gentle/Standard/Hard → icons `leaf` / `scales` / `skull`.
- [ ] "Just look at the map" → `map` icon.

**15. End screen: `endGame()` (1036)**
- [ ] Four stat blocks → a `ringIcon` above each (prestige, gdp, population, sol).
- [ ] Chronicle lines are all `--gold` → kind icons (Ambition `crown`, Great work `tower`, discovery `rp`, crisis `warning`) and colours.
- [ ] Final standings → medals for 1–3 and `--fame` on the player's row. "Your century" growth figures → `delta`.

**16. Help, guide, tooltips.** Not fully audited. The `#help` key list could use `kbd` + the icon of the screen each key opens. The rich tooltips (`tipShow`) should accept the same `num()`/`delta()` output; no change to the tooltip engine is needed.

**17. Phone (375×812).** The top bar keeps ringed icons (good). The state panel header stats wrap to two-line labels; the icon change in item 2 fixes this. The rail at the bottom has icons and labels (good).

### Missing icons the sprite needs (add to `ICONS`, js-icons slot)

| Name | Drawing (24 grid, currentColor, 19th-century motif) | Used by |
|---|---|---|
| `worker` | a figure in a flat cap, shoulders and a shovel handle | jobs, unemployment, "short of workers", Work for all |
| `gauge` | a semicircular pressure gauge with a needle | "% in use", efficiency |
| `survey` | a theodolite on a tripod | Survey button, hidden deposits |
| `gift` | a tied purse or ribboned box | diplomacy Gift |
| `guard` | a shield with a small star | Guarantee |
| `palace` | a glass hall with a barrel vault | Crystal Exhibition Palace |
| `medal` | a round medal on a ribbon (tint for 1–3) | rankings |
| `price` | a hanging price tag with £ | price columns, price level |
| `supply` / `demand` | a crate with an out-arrow / a basket with an in-arrow | exchange balance |
| `idle` | a gear with a pause bar | idle capacity, idle buildings |
| `decree` | an unrolled edict with a wax seal (distinct from `scroll`) | state decrees |
| `trend` | a zig-zag line with an arrowhead | price-level and growth headers |
| `era-1`…`era-5` (optional) | windmill, locomotive, steam hammer, light bulb, motor wheel | era bands |

**Weak existing icons** (from NOTES-PHASE-A plus this audit):
- `harvest`, `grain`, `gold`: blur into texture below 16 px. Draw simplified 14 px variants (`grain` = one bold ear; `gold` = one ingot), or never use them below 16 px.
- `cloth`, `b-rubber`: hard to read; consider a bolt of cloth on its side and a latex cup on a tree.
- `rp` ≈ `flask`, `bank` ≈ `politics`, `build` = `hammer`, `pact` vs `handshake`: when two icons appear side by side (research header + flask motif; policies rail + bank budget row) players cannot tell them apart. Give `rp` an open book with a spark, or `flask` a round-bottom shape, and give `bank` a coin pediment.
- `mm-*` lenses are mostly `<use>` reuse; that is acceptable, but `mm-rel` (handshake) and `mm-trade` should differ from the diplomacy rail icon.
- `info` (the default toast icon) is overused; see item 3.

---

## d) REUSABLE HELPERS

Put them in the **js-shell** slot (shared by everyone), next to `icon()`. They return HTML strings like the rest of the UI, and all text is escaped by the caller as it is today. CSS goes in css-shell.

```js
// tone helpers ---------------------------------------------------------
tone(v,{invert=false,eps=1e-9}={})        // → 'pos'|'neg'|'neutral'; invert when up is bad
chipTone(kind)                            // kind: 'pos'|'neg'|'warn'|'info'|'fame'|'neutral'
                                          // → class string 'tn tn-<kind>' (sets color, border-color, --tbg)
relTone(v)  // → {k:'hostile'|'cool'|'neutral'|'cordial'|'friendly', word:'Cool', col:'var(--rel-cool)'}
solTone(v)  // → {k:0..4, word:'Comfortable', col:'var(--sol-3)'}
pxTone(g)   // → {k:'cheap'|'low'|'norm'|'high'|'dear', r:price/base, col, word}  (gold → 'norm')
rarTone(levels) // → {k:1..5, col:'var(--rar-k)', pips:'●●●○○'}
gcat(g)     // → 'raw'|'energy'|'industrial'|'consumer'|'luxury' (one const map GCAT; also exported for the exchange grouping)

// numbers --------------------------------------------------------------
num(v,{icon,unit,fmt='f0',delta=false,invert=false,size=14,tip})
  // → '<span class="num">[icon] 1,588<small>/wk</small></span>'
  // fmt: 'f0' | 'money' | 'pop' | 'pct' | 'dec1' | fn. delta:true → sign + arrow + tone (via delta()).
  // tip: optional data-tip. Never prints NaN: non-finite → '—' in --neutral.
delta(v,{fmt='pct'|'money'|'dec1'|'int',invert=false,neutral=false,unit=''})
  // → '<span class="dl tn-pos">▲ +4%</span>' ; '▼ −2%' ; '± 0'. neutral:true keeps the arrow, drops the colour.
money2(v,{flow=false})  // money() plus the coin icon (treasury for stocks); flow → '/wk' suffix

// chips ----------------------------------------------------------------
goodChip(g,amt,{price=false,size=18})
  // → '<span class="gchip" style="--gc:var(--gc-<cat>)">goodIcon(g) Name <b>amt</b></span>'
  // left border = category colour; price:true appends priceTag(g)
priceTag(g)  // → '[price] £4.3 ▲' coloured by pxTone; data-tip "Normal £2.4 · 179%"
bChip(k,lvl)           // bIcon(k) + B[k].n (+ ' ' + lvl); clickable to the build list
lawChip(group,opt)     // icon('law-'+group) + POL name; border in the law family colour
igChip(key,{mood,v})   // icon('ig-'+key) tinted --ig-*, ring border = mood tone, glyph ▲·!✕ ; text uses --ig-*-t
relChip(v)             // word + signed number, --rel-* tone, a small diverging bar
fxIcon(key)            // modifier effect key → icon name: out→factory, out_<b>→'b-'+b, build_cost→construction,
                       //   build_speed→construction, sol→sol, growth→population, unrest→unrest, tax→tax,
                       //   research→rp, mig_in/mig_out→migration, smoke→smoke, prestige→prestige,
                       //   cap_<b>→'b-'+b, idle_<b>→idle, upkeep→coin, pact→pact, ig_<g>→'ig-'+g
fxChips(fx)            // per effect: fxIcon + fxText fragment, tone from jBad(k) and sign (reuse fxText/jBad at 3140)

// bars -----------------------------------------------------------------
pctBar(v,scale={min:0,max:1,tone:'auto'|'pos'|'sol'|'rel'|'px'|<css colour>,diverge=false,marks=[]})
  # as built: tone 'auto' (≥75% pos, ≥50% warn, else neg) for 'more is better' meters; 'load' is the inverse (high is bad);
  # pos/neg/warn/info/fame/neutral always paint that colour. Progress toward a goal never uses red: info or fame below 75%, pos from 75%.
  // → '<div class="bar"><i style="width:..;background:.."></i></div>' (reuses the existing .bar CSS)
  // diverge:true draws from the centre (relations, approval); marks = thresholds as thin ticks
pips(n,max=5,col)      // ●●●○○ abundance / difficulty

// headers, notices, empty states ---------------------------------------
h3i(iconName,text,{extra})   // section header with a leading 16px icon (keeps the existing #panel h3 rule)
notice(kind,html,{icon})     // inline framed note: left border + icon by kind (warn/bad/good/info)
emptyState(iconName,text,{action})   // 48px faded icon + dim line + optional button HTML
toast(msg,{kind,icon})       // extend the existing toast(): store kind in LOG, render border + icon; fall back to toastIcon()
```

CSS skeleton (css-shell):

```css
.tn{color:var(--tc);border-color:var(--tc)}
.tn-pos{--tc:var(--pos);--tbg:var(--pos-bg)}.tn-neg{--tc:var(--neg);--tbg:var(--neg-bg)}
.tn-warn{--tc:var(--warn);--tbg:var(--warn-bg)}.tn-info{--tc:var(--info);--tbg:var(--info-bg)}
.tn-fame{--tc:var(--fame);--tbg:var(--fame-bg)}.tn-neutral{--tc:var(--neutral)}
.num,.dl{display:inline-flex;align-items:center;gap:3px;font-variant-numeric:tabular-nums;white-space:nowrap}
.gchip,.bchip,.lchip,.igchip{display:inline-flex;align-items:center;gap:4px;padding:1px 7px 1px 4px;border:1px solid #ffffff1a;
  border-left:3px solid var(--gc,var(--line));border-radius:10px;background:#0000002e;font-size:12.5px}
.empty{display:grid;place-items:center;gap:6px;padding:18px 8px;color:var(--dim);text-align:center}
.empty>.ic{width:48px;height:48px;opacity:.25}
.note{display:flex;gap:8px;padding:7px 10px;border-left:3px solid var(--tc);background:var(--tbg);border-radius:4px}
#log .toast{border-left:3px solid var(--tc,var(--gold))}
```

### Rollout order (smallest diff, biggest effect)

1. Tokens + `tone/delta/num/goodChip/bChip/h3i/pctBar` in the shell slot, then the top-bar `topFit` reorder (item 1).
2. State panel (item 2) and toasts (item 3). These are the two surfaces a player looks at most.
3. Exchange grouping by category + price tones (5, 6).
4. Research card tones (7). Coordinate with the tech package if it is rewriting `techPanel` as a tree; give it the tokens and `tc-*` rules only.
5. Policies, journal, events, nation, diplomacy, ledger (8–13). Then the nation pick and end screen (14–15).
6. Sprite additions and redraws of the weak icons (icons package).

Every step: build `test-ff.html`, run `__dbg.auto(1040,{tech:1,rail:1,full:1})`, then grep the page text for NaN/undefined. Check a greyscale screenshot (`filter:grayscale(1)` on `body` via devtools) to prove "never colour alone", and check the 1280×800 and 375×812 screenshots.
