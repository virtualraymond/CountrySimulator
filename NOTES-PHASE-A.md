# Phase A: what was actually built (APIs and notes)

Compiled from each package agent's final report. All six are merged into master (commit cbf280c). Read the section for any system you touch.

## shell (pkg-shell abc3dfb)

The shell package is done on pkg-shell: the plain brown look is replaced by an ornate interface. Panels are slate-blue with a paper-grain texture and a double brass edge with brass corner ornaments, titles sit on parchment bands, and body text is ivory. The new CSS is in the css-shell slot and the new JS in the js-shell slot. I also changed the HTML of #top and #ctrl and made a few small edits to existing code.

Contracts other packages can use:
- `openScreen(id, title?)` and `closeScreen(id?)`. id is one of market, tech, pol, dip, led, jour. The big panels now sit inside one framed window, `#screen` > `.scr-band` (title) + `#scrBody` > the asides. Only one is open at a time; #tech fills the screen.
- The frame watches each aside's style and contents, so the old `sideToggle()`, `style.display='block'/'none'`, the Escape key and the hotkeys M N R P D L J all still work.
- The band title comes from the aside's first direct `<h2>`, which is then hidden, or from `openScreen`'s title. Any `.x` close button directly inside an aside is hidden because the frame has its own close button.
- `tabsHTML(list, active, attr)`: list is `[[key, label, iconName?, count?], ...]`. It returns a brass tab bar; each button has class `.tab` (`.on` when active) and `data-<attr>=key`.
- `jourPanel()` fills the new `#jour` screen (rail button `#bJour`, key J). It shows a summary strip plus Ambitions / Great works tabs built from `ambHTML` and `wonHTML`, so the journal package can replace it. `SIDE` now includes 'jour'.
- Rich tooltips: put `data-tip="..."` (escaped HTML) on any element. A leading `<b>` becomes the title line. They show after about 200 ms, stay inside the window, and also work on keyboard focus and long-press. Existing `title=` attributes are turned into these tooltips on first hover. The map's own `#tip` keeps working and got the same look.
- Button classes: `.pri` is brass primary, `.on` is active, plain buttons are dark. Shared looks for `.tc`, `.bar` (with a gloss), `.bld`, `.chip` and h3 headings in `#panel`, `#scrBody` and `.card`.
- CSS variables: `--surf`, `--orn`, `--frame`, `--parch`, `--railW`, `--lensH`, `--label`, `--brass`, `--brassHi`, `--inkD`, `--warn`, plus the overridden `--ink --dim --gold --acc --good --bad --line`.
- `ui()` and `setSpeed()` are wrapped to also refresh the shell. The `window.icon` fallback line is at the top of the js-shell slot.

What was built:
- **Top bar:** your flag in a brass shield (click for My nation) with the nation name and a rank title. Stat widgets have an icon, a large value and a small label: treasury with its coloured weekly change, output, population, living standard with a small meter, prestige, research per week (new `#sRp`, click opens Research) and interest groups. Then a compact tax selector, a parchment date block with a season icon (panic, winter and harvest shown), and the pause and three speed buttons as icon buttons with an active state. Every widget has a tooltip, most of them live (budget change, studied field, group moods). All existing element ids are kept. When the window narrows, the bar drops detail in up to six steps until nothing is cut off.
- **Left rail:** large brass-ringed icon buttons with labels (Nation, Exchange, Research, Policies, Diplomacy, Journal, Ledger). The open screen's button gets a glowing ring and a side marker. Red dots appear when your scholars are idle, an interest group is angry, or a great work can be started. Save, Sound, Music and Help are smaller buttons at the bottom; sound and music show a red strike when off.
- **Map lens strip:** bottom right, one button per map mode (icon `mm-<value>`), with all resource modes behind one Resources button that opens a menu. The active lens is highlighted and stays in sync with V and Shift+V. `#mode` stays hidden in the page and still receives its change event. The legend sits above the strip and moves left when the state panel is open. The strip folds to one button while a screen is open and hides while Research fills the screen.
- **State panel:** parchment title that stays at the top while scrolling, brass frame, and its bottom edge stops above the lens strip.
- **Other chrome:** notices are framed, slide in, and get an icon chosen from the message (warnings red, triumphs gold). Decision events get a parchment title, a "date · A decision awaits" line, a large medallion with a symbol inferred from the event title, a drop cap, and wide framed option buttons. The help, end-of-game, title screen and guide box got the same treatment, and the help card now lists J.
- **Phone (760px and narrower):** the top bar becomes two rows (emblem, date and speed; then a stat strip that scrolls sideways plus the tax selector). The rail becomes a bottom bar with a ⋯ button holding Save, Sound, Music and Help. Screens go full width between the bars, and the lens strip becomes one button with a two-column menu.

Edits to existing code:
- The sound and music buttons now toggle an `off` class instead of rewriting their text.
- `goodPanel`'s "‹ Exchange" back button now calls `openScreen('market')`.
- J was added to the keyboard map.

### Tested
Tested on test-ff.html served from the worktree on port 5191, in the built-in browser.

- **Screenshots looked at and fixed:** title screen; new game; every screen (exchange, research full-screen, policies, diplomacy, ledger, journal on both tabs); a decision event; help card; the 1900 end screen; tooltips on top-bar widgets; the guide box. Desktop at 1024×768 and 1440×900; phone at 375×812 (title screen, map with state panel, exchange screen, the ⋯ menu and the lens menu, event card, journal). Since the icons package is not merged, I added a placeholder star sprite in some runs to check icon sizes and alignment.
- **Keys and buttons:** M, R, P, D, L and J each open the right screen with the right title and highlighted rail button. J again closes it. N opens My nation with its rail button highlighted. Escape closes the screen first, then the state panel. The close button works. Key 3 and Space change speed and the active speed button. V and Shift+V cycle lenses and the strip follows. Lens buttons and the Resources menu set the map mode and the legend updates.
- **Long runs:** `__dbg.auto` for 1,040 weeks (to 1855), then again to 1900 (end screen showed): no NaN or undefined anywhere in the page, journal included. Save, reload and Continue restored date, nation, flag, research per week and speed control.
- **Errors:** no console errors in any run.
- **Top-bar fitting:** checked at 800, 1024, 1280, 1440, 1781 and 1920 wide. No value cut off and no overflow; steps used ranged from none at 1920 to all six at 800.

### Gaps
- **Icons:** they render empty until the icons package is merged (expected). The fixed-size slots are in place. I use these names: treasury gdp population sol prestige rp ig tax nation market research politics diplomacy journal ledger save sound music help settings close pause play fast winter spring harvest warning info coin star crown pickaxe handshake construction, the event symbols (flood fire comet school factory ship train bank handshake scales flag star heart warning skull wheat pickaxe bolt gear drop book scroll), `mm-<map mode value>`, and the goods keys inside the Resources menu.
- **Test browser limits:** the test tab ran in the background, which slows timers and animations. Because of that I could not check the 120 ms delayed top-bar refit after a resize; the same fit also runs on every weekly refresh, and that path was tested. I took opacity out of the screen, toast and tooltip entrance animations so they cannot be caught half-transparent.
- **Not tested:** long-press tooltips on a real touch device (only the code path exists), and keyboard-focus tooltips by hand.
- **Narrow desktop windows:** around 1024 wide, a screen open next to the state panel shrinks to about 500px, and below that they overlap with the state panel on top.
- **Event symbols:** the symbol is guessed from the event title with patterns, so new events from other packages fall back to a scroll.
- **Guide box:** it is still centred at the top and can cover a screen's title band while the guide runs.
- **Merge risk:** the HTML of #top and #ctrl was rewritten, so another package that edited those blocks will conflict. The existing code that writes into them was otherwise left unchanged.

## icons (pkg-icons 65f0ec2)

I added one hidden SVG sprite with 162 `<symbol id="i-NAME">` entries, all in the js-icons slot of C:/Users/virtu.RAYMONDPC/lon/icons/index.html. The script injects it into document.body when it runs; the script tag sits at the end of the body, so the body exists by then. Every icon is drawn on the 24 grid with currentColor. A second tone at 40% gives depth, line work uses 1.3, 1.8 or 2.4 px strokes with round joins, and small dark details use a black overlay at about 35%. The motifs are 19th-century: a crown on a shield, a market stall, a pillared hall, a dove with an olive branch, a sealed chest for save, a laurel for prestige, a crane, a fist, and so on.

**Functions other packages can call:**
- `icon(name,size=18,cls='')`: exactly as BRIEF.md specifies.
- `goodIcon(g,size)`: the good's icon tinted with its colour from G. `goodCol(g)` supplies the colour and lightens very dark ones (coal, oil) so they stay readable on dark panels.
- `goodTok(g,size=26)`: the good's icon inside a round dark token (class `.ic-good`).
- `bIcon(k,size)`: building icon `b-<k>`.
- `ringIcon(name,size=36,cls)`: an icon inside a brass-ringed medallion (class `.ic-ring`).
- `iconGallery(sz=40)`: a developer-only gallery of every icon with its name. No player-facing UI calls it.
- The icon data is a global named `ICONS`.

**CSS (css-icons slot):**
- `.ic`, with a vertical-align fix.
- Size classes `.ic-14`, `.ic-16`, `.ic-20`, `.ic-24`, `.ic-32`.
- Colour classes `.ic-c-gold`, `.ic-c-dim`, `.ic-c-good`, `.ic-c-bad`.
- `.ic-gd` adds a drop shadow under good icons.
- `.ic-ring` and `.ic-good` are wrapper spans. Each shrinks the icon inside it to 60% / 70%.

**Small edits to existing code:**
- Grand exchange rows: the coloured dot is replaced by `goodTok(g,24)`, and the first `.mk` grid column widens from 16px to 24px.
- State panel Industry list: each building name now has `bIcon(k,17)` in front of it.

**Final icon names (162):**
- **Interface:** nation market research politics diplomacy journal ledger build save sound music help close pause play fast settings map lens info plus minus check cross lock up down star crown flag
- **Stats:** treasury gdp population sol prestige rp ig date construction unrest migration tax trade pact claim loan warning timer queue smoke winter harvest spring
- **Goods:** grain fish timber coal iron gold cotton rubber oil sulfur cloth steel tools furniture fertilizer machinery electricity canned autos
- **Buildings:** b-farm b-fish b-log b-coal b-iron b-gold b-cotton b-rubber b-oil b-sulfur b-textile b-steel b-tools b-furn b-chem b-rail b-machine b-power b-cannery b-autos b-port b-university b-levee b-hospital b-exchange
- **Interest groups:** ig-industrialists ig-landowners ig-workers
- **Law groups:** law-eco law-lab law-trade law-spend law-land law-air law-mig law-edu law-bank law-press
- **Tech categories:** tc-production tc-society tc-statecraft
- **Map lenses:** mm-political mm-terrain mm-sol mm-gdp mm-rel mm-infra mm-work mm-wage mm-ind mm-mig mm-cap mm-trade mm-grain mm-fish mm-timber mm-coal mm-iron mm-gold mm-cotton mm-rubber mm-oil mm-sulfur
- **Motifs:** flood fire comet school factory ship train coin scroll hammer gear flask globe handshake scales wheat pickaxe anvil bolt drop leaf skull heart book bank tower bridge

### Tested
Tests were run on test-ff.html, served from my worktree on port 5192, in my own browser tab (tab-18).

- **Icon review:** I put a gallery over the page and viewed every icon at 64 and 96 px. I also viewed all 162 at 18 px (cream) next to 28 px (gold) on the dark panel colour. The weak ones were redrawn and checked again: diplomacy, ledger, prestige (laurel now generated), warning (the "!" was being filled in by the stroke), cloth (twice), autos, b-cotton, b-furn (now a chest of drawers), b-levee, fire, mm-political, law-lab, harvest, b-rubber, ig-industrialists, machinery (now two gears) and unrest. I also checked the 19 good tokens with their colours and the ring medallions. My first `.ic-ring`, set directly on the svg, blew up to hundreds of pixels because percentage padding is measured against the container. I rebuilt it as a wrapper span and confirmed it renders correctly.
- **Data check:** a Node script loads the icon data and checks all 162 entries for undefined/NaN. None found.
- **Game run:** I started a game, skipped the guide and ran `__dbg.auto` to 1857 (about 21 game years). The page text had no NaN or undefined. The exchange showed 19 good tokens and the state panel's Industry list showed building icons. `read_console_messages` with onlyErrors returned no errors.
- **Save and load:** I saved, reloaded and clicked Continue. The game came back at the same date (1857) and the sprite was present again (162 symbols).
- **Screenshots:** the exchange and state panel at desktop size, and the exchange at the mobile preset. The preset was reset to desktop afterwards.

### Gaps
- **Weaker icons:** a few stay simpler or less certain to read than the rest. harvest, the grain ears and the gold coins blur into texture below about 16 px. cloth (folded stack plus needle) and b-rubber (tapped tree) are stylised and may need a second look.
- **Reused map lenses:** most map-lens icons are not separate drawings. mm-sol, mm-gdp, mm-rel, mm-infra, mm-work, mm-wage, mm-ind, mm-mig, mm-cap, mm-trade and the per-resource lenses reuse other symbols via `<use>`. Only mm-political and mm-terrain are their own drawings.
- **Shared drawings:** pact is a sealed treaty rather than a handshake; handshake and mm-rel are the handshake. hammer and build use the same hammer. flask and rp are nearly identical. bank and politics share the pillared-hall base.
- **Icons are not yet used in the interface:** apart from the exchange rows and the Industry list, the shell and other packages need to add them (top bar, nav buttons, map-mode selector).
- **Merge-conflict risk:** I edited the `.mk` grid column width and one line inside market() and the state panel's Industry template. These may conflict with packages that rewrite those panels; the change is small and easy to reapply.
- **Untested:** phone size for the state panel; I only checked the exchange at mobile size.
- **Not committed:** the editable source of the icon block is outside the repo, at C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/claude/s/886247152545/scratchpad/icons_src.js. The committed copy in index.html is the real one.

## sim (pkg-sim 8cc6818)

Worktree C:/Users/virtu.RAYMONDPC/lon/sim, all code in index.html (slot js-sim/css-sim plus surgical hooks in the existing sim functions). tools/bal.js is a new balance harness.

JOB 1, the modifier API (exactly as in BRIEF):
- addMod(target, spec): spec is {id, name, icon, desc, weeks, fx}. Adding an id that already exists replaces it and restarts the timer.
- removeMod(target, id), hasMod(target, id).
- modSum(nation, state, key): nation value plus state value for that key.
- modChips(target, {scope}) returns HTML chips. Each chip has a brass, green or red medallion with icon(spec.icon), the name and the weeks left. data-tip holds the name, description, each effect in plain English with signs and % in green or red, and "For N more weeks" or "Permanent". There is also an aria-label.
- Helpers other packages can call:
  - natSum(n, key): the nation's mods plus the mods on all its states.
  - modOut, modIdle, modFxText(key, value) → [text, isGood].
  - modRowHTML(t): the state-panel row.
  - natModHTML(n): the "National modifiers" section, with an "In your states" list you can click.
  - utilNote(t, k): the industry-row note.
  - staffF(d) and staffOf(d).
- Storage is n.mods / t.mods as {id, name, icon, desc, until, fx}. They are saved compactly as 'md' on every state and nation; old saves load with empty lists. modTick() runs weekly, removes expired mods and toasts the player's own: "<name> has ended in <state>." or "<name> has ended."
- Where each effect key is hooked:
  - out and out_<b>: stateEco output and estProfit.
  - build_cost: costOf(n, k, t), which now takes an optional state; the call sites that have a state pass it.
  - build_speed: construction progress per week. The build buttons show the shorter time through wkShow.
  - sol: one named line per modifier in t.why.
  - growth and unrest: the weekly pop and unrest updates.
  - tax: worked out per state in the finances.
  - research: rpWeek.
  - mig_in / mig_out: the migration flows.
  - smoke: multiplies the Factory smoke SoL penalty.
  - prestige: added to n.pp each week.
  - cap_<b>: depCap(n, k, r, t), used in canBuild, canInvest and resRow.
  - idle_<b>: that building gets no staff and no output.
  - upkeep: weekly expense, with one budget line per modifier.
  - pact: added to the per-pact output bonus.
  - ig_<group>: grpScore through igMods. Both ig_workers and ig_work style keys work.
- UI: a Modifiers row near the top of the state panel shows state mods, then a "Nation-wide" divider and the nation's mods. My nation has a National modifiers section. Production figures in the state panel include modifier effects.

JOB 2, utilisation and jobs:
- Employment formula: a plant employs staffOf(d) * lv * (0.35 + 0.65u), where staffOf = B.emp * 2.1. The 35% is a core crew that stays even when the plant is idle; the other 65% are hired in step with output. Farms and wharves are still staffed first.
- Why the 2.1 labour factor: once jobs follow output, the old staff numbers can only employ about 25% of the workforce, because labour productivity was far above what the continent consumes. 2.1 restores near-full employment.
- Investment capacity (CAP) is now potential, fully staffed capacity tracked in stateEco (CPOT). Queued plants count at the average yield per level (QCAP). Without this, a labour shortage looked like unmet demand and caused the overbuilding.
- glutCut is now 0.65 − 0.2 × jobless; it was 0.35 − 0.2 × jobless. The AI, private investors and foreign investors all use it.
- The player's "glutted market" warning and the Best investments filter use glutWarn = glutCut − 0.15. estProfit and investHTML paybacks are unchanged except for the modifier terms, and the free-workers check now uses busy-plant staffing.
- Public works spending (n.pwk) now buys building materials on the exchange, so the money hoarded by restrained AIs still creates demand.
- Industry rows show "N% in use" (amber and "idle capacity" below 50%). The data-tip explains why and gives jobs: "Employs Xk of a full staff of Yk". Idle-modifier rows show "idle · <modifier>".

BALANCE: one full bot game per build, __dbg.auto with {tech:1, rail:1, full:1}, 1836→1900, player = first nation. Columns are before → after.

| Year | Player GDP | World GDP | Player employment | World employment | Average utilisation | Player SoL | World SoL | Player treasury | AI treasury (avg) |
|---|---|---|---|---|---|---|---|---|---|
| ~1844 | 1259 → 1335 | 9310 → 8338 | .66 → 1.00 | .79 → 1.00 | .57 → .86 | 14.4 → 14.7 | 13.9 → 14.7 | 3009 → 1643 | 3702 → 4989 |
| ~1854 | 1936 → 2654 | 13453 → 16330 | .72 → 1.00 | .88 → .95 | .43 → .68 | 13.8 → 14.9 | 15.5 → 16.0 | — | — |
| ~1864 | 3380 → 4708 | 21803 → 21760 | 1.00 → 1.00 | .89 → 1.00 | .45 → .83 | 13.9 → 14.8 | 14.6 → 15.5 | — | — |
| ~1874 | 3658 → 6307 | 28989 → 28171 | .98 → 1.00 | 1.00 → 1.00 | .50 → .81 | 14.8 → 15.5 | 14.9 → 15.0 | — | — |
| ~1884 | 5176 → 8641 | 34953 → 35537 | .95 → 1.00 | .99 → 1.00 | .53 → .79 | 14.1 → 15.0 | 14.2 → 14.4 | — | — |
| ~1894 | 5964 → 9969 | 43494 → 45420 | .94 → 1.00 | .99 → .87 | .50 → .73 | 13.5 → 14.3 | 13.5 → 13.3 | — | — |
| 1900 | 5648 → 9922 | 47663 → 47840 | .88 → 1.00 | .98 → .84 | .47 → .70 | 12.8 → 13.6 | 13.1 → 12.8 | 13209 → 5336 | 32879 → 43306 |

- That table run used public-works rate 32; 24 was chosen afterwards.
- A run at the final settings (public-works rate 24, also first nation) gave for 1900: world GDP 46390 (−2.7%), player GDP 9844, world employment .86, player employment 1.0, utilisation .73, player SoL 13.77, world SoL 12.84.
- Prices in 1900, after vs before: fish 1.8 vs 1.75, cotton 1.9–2.3 vs 1.93, oil 1.8–2.6 vs 1.95. These are deposit-limited goods. Autos 1.2–1.65, machinery up to 1.7–2.3 in mid-century while those industries start. Everything else 0.91–1.08. Nothing goes above 2.56 (the price formula's ceiling) or below 0.88.
- Per-good utilisation in 1900 (after): grain .88; timber, coal and steel about .5; tools .42. Before, most goods sat at .20–.35.
- A second check, run before switching to the final settings, played a tiny nation (index 4). Before → after: world GDP 51905 → 54151, world SoL 12.97 → 13.18, utilisation .50 → .70, employment .99 → .96. That nation's GDP was 377 → 289; it shrinks in both runs.

### Tested
Tested in my own browser tab (port 5193) on test-ff.html, and on index.html for the build players actually load.
- Modifiers, each checked in the sim:
  - out_farm +.5: grain went from 79 to 120.
  - idle_steel: steel works had 0 staff and no output.
  - build_cost −.5: farm cost 200 → 100.
  - tax +.2: income went up. upkeep 50: a "Cholera −£50k" budget line appeared.
  - sol −2: shown as its own named line in "Why living standard".
  - research +.5: 16.0 → 24.0 research a week.
  - prestige +2 a week: added.
  - cap_farm +.5: "Deposit fully used" turned into buildable.
  - build_speed +1: weekly progress 0.88 → 1.68.
  - unrest +.05 and growth +.001: applied.
  - ig_workers / ig_ind: show up in the Policies interest-group lines.
  - hasMod / removeMod: work.
  - Expiry: after the weeks ran out the mods were removed, with toasts "Cholera has ended." and "Bumper soil has ended in Ostyorholm."
  - Not individually tested: mig_in / mig_out, a non-zero smoke modifier, pact.
- Save → reload → Continue: modifiers came back on the nation and the states with their end weeks. No NaN or undefined in the UI. No console errors on test-ff.html or index.html; index.html ran at fastest speed without errors.
- Seven full 1836–1900 bot games across tuning steps (plus the baseline) with no errors.
- Screenshots: state panel at desktop size (modifier row, why-SoL lines, industry utilisation and idle notes); My nation panel at desktop size (National modifiers, per-state rows, the modifier upkeep budget line); state panel at mobile size (375×812), then reset to desktop.
- Tooltips: the data-tip content is checked in the DOM only. The rich tooltip comes from package shell, which is not merged here, so hovering a chip in this branch shows nothing yet.

### Gaps
- Running each balance configuration once gives a lot of run-to-run noise. World GDP ranged from −3% to +4% across the final-config runs. At the final settings world employment dips to about .84–.86 around 1900, while player employment stays at 1.0. World SoL ends 0.1–0.35 lower in most runs; the player's SoL is higher.
- The debug bot (and a player who ignores the glut warning) now captures a larger share of the world economy. Player GDP is +60–90% in the bot runs, so the game is likely easier for a strong player. AI treasuries end about 30% larger.
- One tiny-nation run ended with lower player GDP (377 → 289). That nation shrinks in both runs.
- Some states are short of workers late in the game (about 10 of 60 states in one final-settings run, 55 at a higher public-works setting). The economy is now labour-bound rather than demand-bound.
- The Public works policy text still only mentions living standard; it now also buys timber, steel and tools. I left the description alone because package pol may rewrite POL.
- New buildings from package tech will use B.emp × 2.1 workers through staffOf. Any UI elsewhere that shows raw d.emp will under-report staff.
- The tooltip and icon visuals depend on the shell and icons packages. Until they merge, chips show an empty medallion and hovering shows no tooltip.
- I added window.__mod (only when the path matches test-) for testing, and tools/bal.js as a harness. test-base.html was deleted and test-ff.html is not committed.
- The modSum and natSum effects have no per-week caching. The cost is small.

## techc (pkg-techc ae952c2)

The research system is now a real tree of 38 technologies, and the discoveries change how the game plays instead of adding small percentages. All work is in C:/Users/virtu.RAYMONDPC/lon/techc/index.html.

**The tree**
- All 21 old keys are kept, and the 17 contract keys are added.
- Three categories: production (18 techs, 4 roots), society (10 techs, 2 roots) and statecraft (10 techs, 2 roots).
- Five eras starting 1836, 1848, 1860, 1872 and 1884.
- Every tech has `cat`, `era`, `row`, `col`, `req`, a name, a one-line description and `unlocks {buildings, laws, decisions}` (laws written as 'group:option', e.g. 'press:free').
- Prerequisites cross categories, and no prerequisite comes from a later era.
- Layout scheme (`TECH_LAYOUT`): x = `col` (0 to 9, two columns per era; a tech whose prerequisite is in its own era moves one column right). y = category band in `TECH_CATS` order (production, society, statecraft) plus `row`. Bands are 5, 3 and 4 rows deep. No two techs share a cell. Edges run from each key in `req` to the tech.

**What the discoveries do** (each is applied directly in the simulation, not through the modifier stand-in)
- New buildings, all with `svc:1`, a build-menu summary `sd`, extra upkeep `up`, build rules and AI use (`aiSvc`):
  - **port** (needs steamship): coastal states only, up to 3 levels. Per level: factories in that state +5%, fishing +12%, and every trade pact +0.3% (up to +1.5%).
  - **university**: states with at least 1.5M people, up to 2 levels, research +6% per level.
  - **hospital**: up to 3 levels, living standard +0.6 and faster growth per level, £10k a week upkeep per level.
  - **exchange**: capital only, 1 level, tax +5% and private investors save 50% more.
  - **levee**: no tech needed. Farms in its state +10%. It is hidden from the build menu unless the state has `t.levOK=1` (for the flood event or the levees decision), or that code can set `t.b.levee` directly.
- Tech effects:
  - joint: private investors save twice as much and can run 5 projects at once; every power gets one extra builder crew.
  - civil: tax +8%, construction takes 15% less time.
  - press: research +10%. school: research +5%. university: research +5%.
  - medicine, sanitation and hospitals: faster population growth.
  - dynamite: mines +20%, railways 25% cheaper.
  - steamship: fishing +10%, trade pacts +0.5%, faster ships on the map.
  - gin: cotton +30%. vulcan: rubber +25%, motor works need 40% less rubber.
  - electric: electricity speeds up factories 2.5 times as much (checked: +21% output in a real late game).
  - assembly: motor works +40%, machine works +20%.
  - massmedia: +0.15 prestige a week, and interest-group moods are 30% stronger.
  - customs: trade pacts +1.5%. tele: trade pacts 6% instead of 4%.
  - unions: unrest builds 30% more slowly, and Long hours costs only half the living standard.
  - gauge: a 4th railway level. rotation: one more level of farms and of each plantation per state.
- New living-standard line in a state's breakdown: "Hospitals and unions".
- New budget line: "Hospitals, universities, ports".

**Pace**
- Cost per tech: base cost × (1 + 0.16 × techs known)², with three extra factors:
  - Ahead of its time: +10% for each year before the tech's era begins.
  - Ahead of the age: 25% more per discovery a nation is ahead of an expected count for the year (2 in 1836, rising to 38 by 1900).
  - AI governments pay 15% more, adjusted for difficulty.
- Research a week is now less than proportional to output (output^0.75), which narrows the gap between rich and poor nations.
- When every tech is discovered, research still turns into prestige.
- AI governments pick techs that boost the buildings they actually have (`aiTechScore`, `aiPickTech`).

**Research queue**
- `n.rq` holds up to 4 techs behind the one being studied (`n.cur`), and is saved and loaded.
- When a tech finishes, the next one starts. The idle-scholar notices appear only when the queue is empty.
- Queueing a far-off tech adds its missing prerequisites in order.

**Functions for the UI wave**
- Data: `TECH`, `TK`, `TECH_CATS`, `TECH_ERAS`, `TECH_LAYOUT`.
- State: `techState(n,k)` returns 'done', 'cur', 'queued', 'open' or 'locked'. `techWeeksLeft(n,k)` allows for costs falling as the era arrives.
- Actions: `queueTech(n,k)` (adds prerequisites), `queueWhy(n,k)` ('' or the reason it can't be queued), `unqueueTech(n,k)` (also drops queued techs that needed it), `techPath(n,k)`.
- Costs and research: `techCost(n,x,yr?)`, `techAhead(x)`, `techFrontier()`, `techLead(n)`, `rpWeek(n)`, `rpBonus(n)`.
- Text: `techUnlockList(x)` returns {type, key, name} entries; `techUnlockText(x)`.
- Effect helpers: `techMul(n,b,t)`, `techTax`, `pvMul`, `pactRate`, `inMul`, `techSol`, `techGrowth`, `maxOf`, `bldRule`, `bldHide`, `svcNote`.

**Research panel** (list style, kept until the UI wave replaces it): a queue bar, cards grouped by category with era headers, and on each card what it opens, its prerequisites with the discovered ones in green, any "ahead of its time" or "ahead of the age" cost warning, and Add to queue / Remove buttons. The build menu shows the new buildings with their summaries, and a state's Industry list shows what each one does there.

### Tested
Everything was tested on test-ff.html in my own browser tab (port 5194), with a local copy that exposes the tech functions for testing.

- **Tree structure:** a script check found 38 techs, no two in the same cell, no prerequisite from a later era, no bad keys, no tech left unconnected, and 4/2/2 roots.
- **Each tech's effect:** I discovered each one (n.tech[k]=1) and compared a number before and after. All 38 moved:
  - Output bonuses for every tech that has one.
  - Room for farms: 2→3 with fert. Rotation now adds one level; at first it showed no change because of rounding, which I fixed.
  - Research bonus for school, press and university.
  - Growth for medicine and sanitation. Unions: +0.75 under Long hours. Massmedia: interest-group score 2→3.
  - joint: builder crews 14→15, investor savings ×2. civil: tax 1.08, build time 12→10 weeks. bank: tax 1.1.
  - gauge: railway limit 3→4. Trade pacts: tele, steamship and customs each raise the rate.
  - dynamite: railway cost 550→413. vulcan: rubber use 0.6.
  - The building gates for canning, parts, dynamo, combust, steamship, university, hospital and exchange open.
  - electric: tested in a real late game, factory output +21%.
- **New buildings:** I built a port, university, hospital, exchange and levee and ran the game until they were finished:
  - Fish in the port state rose 14.5→19.0, and factory goods rose too.
  - Research a week rose 26.8→29.9.
  - Tax 1.10→1.155 and investor savings ×1.5 from the exchange.
  - The hospital line showed +0.6 in the living-standard breakdown.
  - The levee state's grain rose 23.9→29.0.
  - The upkeep line appeared in the budget (−18).
  - The rules refused a university in a small state ("Needs 1.5M people") and an exchange outside the capital ("Capital only").
- **Queue:** prerequisites are added in order. Removing a tech also drops the queued techs that needed it. When Public schooling finished, the next tech started on its own, then the one after. I saved with a queue, reloaded, pressed Continue, and the queue was intact.
- **Two full bot games, 1836 to 1900** (`__dbg.auto`, tech + rail + full), techs per nation:
  - Game 1 (player is nation 4): 1860: 14,15,15,14,16,13,16,14,13 · 1880: 22,22,20,18,26,18,23,24,19 · 1900: 29,28,27,23,32,23,32,32,23. Player 32, AI average about 27, nobody reached 38.
  - Game 2 (player is nation 2, second run after the last changes): 1860: 14,14,14,14,16,13,15,12,13 · 1880: 19,21,24,21,25,20,21,20,18 · 1900: 24,26,29,28,38,32,28,26,22. Player 29, AI average about 28. The leading AI completed all 38 in October 1895.
  - In both games the AI built ports, universities, hospitals and exchanges.
  - No console errors (window error listener and the console reader), and no NaN or "undefined" in the page text.
- **Screenshots:** research panel at the pane's size and at the mobile preset, the build menu with the new buildings, and the state Industry list. After looking at them I shortened the port and university summaries and reworded the "ahead" warning.
- The research panel takes about 6 ms to draw.

### Gaps
- **Pace is at the top of the target:** the average AI ended on about 27–28 techs (target 20–28). In game 2 the strongest AI got all 38 in October 1895, right at the limit, and that AI was richer than the bot playing the player. The bot only studies the first open tech and builds no ports, universities or hospitals, so a well-played human should do better than its 29–32.
- **Things that depend on other packages:**
  - The law and decision gates (Free press, Factory acts, State enterprise, the canal, pass, wire, line, bourse and vaccinate decisions) must be applied by the politics and journal packages with hasT. The tech side only lists them in `unlocks`.
  - Until those packages merge, unlock names use fallback text. `techUnlockList` looks for the journal package's decisions under the guessed global name `DECS`; if it uses another name, it should change that lookup.
  - Nothing sets `t.levOK` yet, so the flood event or the levees decision has to set it (or set `t.b.levee` directly).
  - Research rate reads `modSum(n,null,'research')`, which assumes the sim package's modSum accepts null for the state.
- **Merge conflicts are likely** because I made small edits to shared lines: the main output line in stateEco and estProfit (techMul now takes the state, plus pactRate and inMul), the tax line (techTax), the living-standard, unrest and growth lines, private investors (pvMul and the 5-project limit with joint), canBuild/canInvest (maxOf, bldRule, service buildings cannot be built by foreign investors), slots (+1 with joint), costOf/wkOf (dynamite, civil), grpScore (massmedia), aiTurn (aiSvc), the build menu and the state Industry list, ship speed on the map, and save/load (`rq`).
- **Small issues:**
  - Week estimates hold the research rate steady, so they run long.
  - `n.rpt` (total research ever earned) is a new unsaved counter kept for tuning.
  - There is no separate visual test of the levee besides the grain check.

## polc (pkg-polc 31a1fa4)

Laws now change through campaigns, three new law groups have real effects in the sim, and interest groups have clout that changes over time. All work is in C:/Users/virtu.RAYMONDPC/lon/polc/index.html. The policies section was rewritten in place, the new code sits in the js-pol and css-pol slots, and the rest are small targeted edits in the sim.

LAWS
- POL has three new groups:
  - edu: church (default) / public (needs school) / compulsory (needs school + civil)
  - bank: free (default) / central (needs bank) / land "Land mortgage banks"
  - press: censor / licensed (default) / free (needs press)
- Gating is now on lab 'acts' (needs unions) and eco 'state' (needs civil). A tech key not yet in TECH counts as unmet, with no crash; the locked option shows "Requires <name>", using fallback names until the tech package adds them.
- pol(n,c) falls back to the group's `def`. New helpers: lawDef(c), lawOpt(c,o), lawName(c,o), lawReq(c,o), lawOk(n,c,o), lawLock(n,c,o) (returns "" or a "Requires X" string).
- Effects that work now, without the modifier API:
  - Research: polRes(n) multiplies rpWeek.
  - Weekly upkeep scales with population and output: polUpkParts(n)/polUpk(n), shown in n.bud as "Public schools", "Compulsory schooling", "Central bank", "Censors".
  - Prestige each week: polPrest(n).
  - Living standard: polSol. Tax: central bank +3% (polInc).
  - Output: compulsory schooling factories +4%; land banks farms/plantations +6% (polOut).
  - Panics: depth scales with panicMul(n) (free 1.3, central 0.5, land 1.15), for both output and treasury loss. The chance of a world panic scales with the share of world output under free banking (panicOdds()).
  - National bank runs (n.brun): output −7% for 8 weeks and 4% of the treasury lost; none under a central bank.
  - Loan interest: loanRate(n) is 9% with a central bank, otherwise 15%. Used for borrowing and its tooltip.
  - Private investment: pvRate is scaled by the banking law and by Industrialist mood.
  - Unrest: a censored press slows unrest growth (×0.6); a free press speeds it (×1.2).
  - Workers' clout grows under Factory acts, Free press and compulsory schooling.

CAMPAIGNS (player; AI changes laws instantly)
- startCampaign(n,c,o), cancelCampaign(n), campWhy(n,c,o) (returns "" or the reason a campaign cannot start).
- lawSupport(n,c,o) → {support −1..1, weeks, chance, setback, step, cost, supporters, opponents, boost}.
- lawCampaign(n) → {group, groupName, option, optionName, progress 0..1, weeks, weeksLeft, chance, setback, cost, support, supporters, opponents, boost, history (string of a/s/b per week), funded}.
- Support is the clout-weighted stance of the groups.
- Duration runs from 12 weeks (fully backed) to 40 weeks (fully opposed). Each week the campaign advances, stalls, or slips back; setbacks only happen under strong opposition.
- If the dominant group is Pleased and backs the law, the campaign gets 20% shorter and its weekly chance rises by 10 points.
- The weekly cost (campCost, about 4 + 1.2% of output) is paid from income and shown as "Law campaign" in the budget. With an empty treasury the campaign stalls.
- During a campaign, backers' approval rises and opponents' falls, and the shift grows with progress.
- Abandoning a campaign gives its backers −1 approval for 26 weeks.
- On completion the law takes effect with a notice, followed by a 26-week settle period. Data lives in n.camp.

INTEREST GROUPS
- GRP entries have k (ind/land/work), key (industrialists/landowners/workers) and col.
- Approval runs −10..+10 (IG_ANGRY = −5, IG_PLEASED = +4). Laws count ×2. Conditions:
  - Industrialists: taxes, factory use (igUtil), cheap labour, panic, seized capital.
  - Landowners: taxes, grain price, provinces lost to revolt.
  - Workers: living standard, jobs, nationalisation.
- Approval also counts the running campaign, temporary memories (igMem(n,g,v,weeks,why) stored in n.igx), and modSum(n,null,'ig_<key>').
- Clout (igClout(n), stored in n.clout) is computed monthly for every nation from factory/mine/railway jobs and output, farm and estate jobs, and industrial-town workforces, then adjusted by laws and smoothed. In testing, landowners start around 50–65% and industrialists and workers rise to about 45/30 by the 1890s.
- Mood effects scale with clout via igStr: building costs, investor fund, farm output, living standard.
- An Angry group with more than 25% clout:
  - adds unrest where it is strong (igUnr: industrial states for Workers, rural states for Landowners);
  - may trigger a decision event, at most once every 39 weeks per group: the Workers strike, a lockout, or unrest on the estates. Each has three choices: pay, use force, or wait. Waiting idles the largest factory type in that state for 8–10 weeks, or cuts the largest farm or plantation type there by 30% for 16 weeks (t.igs, applied directly in stateEco through igsMul). A descriptive modifier is also added with addMod (empty fx, so there is no double effect after the merge).
- The existing demand and grateful events now use the new thresholds, and the demand only asks for options that are open.
- igState(n) → [{key, k, name, col, icon:'ig-<key>', clout, approval, mood, dominant, reasons:[{v,why}], effects:[strings]}].

AI
- aiPolicies only picks options that are open.
- aiReview gates every change. aiLaws(n,set) handles the new groups sensibly: schools by treasury, central bank once researched (it stays), censorship under unrest, Factory acts and state enterprise when possible.
- The "passes new laws" notice no longer lists a law that was set and overridden within the same review.

UI
- polPanel (in the slot) shows:
  - a campaign card: progress bar, recent-week pips, weeks left, chance per week, setback risk, cost, supporter/opponent chips, Abandon button;
  - interest-group cards: clout bar, approval meter, reasons, active effects;
  - law-group cards: three option tiles (in force / selected / locked / running) with description, stance chips and a "Campaign for it" button giving weeks, cost and support, or the reason it is unavailable.
- CSS is in css-pol, scoped to #pol with pg- prefixes. It uses icon('law-<group>'), icon('ig-<key>'), icon('lock') and icon('check'); these are blank until the icons package merges.
- Help and guide text are updated.
- The diplomacy panel compares laws against each group's default.
- window.__pol exposes read-only test hooks.

SAVE
New fields: per nation cp (camp), ko (clout), ix (igx), ie (igev), br (brun), xr (txr), rw (rvw); per state ig (igs). Old saves load with defaults.

### Tested
Tested in the built-in browser on test-ff.html (port 5195, my own tab):
- Clout: tuned over 40–60-year bot runs for all nine powers. Final numbers are about 50–65% landowners at the start, moving to roughly 45/25/30 industrialists/landowners/workers by 1900.
- Campaigns:
  - Crown purchases, opposed by 63% of clout: estimated 35 weeks, with setbacks seen in the progress trace; completed with a notice.
  - Protective tariffs, backed: about 12–16 weeks; the dominant-group boost was shown.
  - Public schools and Central bank, with the techs forced on: completed; the new upkeep lines appeared in n.bud.
  - Cancel: removes the campaign and adds the −1 approval memories.
  - Unfunded: with the treasury below the weekly cost, the campaign stalls (history "sssss"), and both the warning notice and the panel warning appear.
- Locked options: the panel shows "Requires Public schooling", "Requires Public schooling and Civil service", "Requires Trade unions", "Requires Steam printing press" (civil, unions and press do not exist in TECH on this branch); no errors.
- Angry-group events: all three fire when a group is forced Angry with high clout.
  - Choosing "Wait them out" took Jorholm's cloth output from 2.71 to 0; it resumed with a notice after 10 weeks.
  - The estate revolt set farm output ×0.7 for 16 weeks.
  - Unrest from Angry groups was tuned down after a stress test showed it was too strong.
- AI: AI law changes looked sensible over full bot games (public schools, central banks once researched, land banks for agrarian powers, no gated options).
- Full bot game 1836→1900 with campaigns running: no NaN or undefined in the page text, no console errors from the new code. The only console error came from a page load before the politics code was added.
- Save → reload → Continue: the campaign (including progress and history), clout, memories and a state's idle effect are all restored. A save stripped of every new field, holding an old-style law set (Factory acts already in force), loads; defaults apply and Factory acts stays in force.
- Screenshots: the politics panel at desktop pane size (campaign card, group cards, law tiles) and at the mobile preset (law tiles and lock texts fit, no overflow); the strike event dialog. Fixed what they showed: the in-force tile was unreadable because of a clash with the global button.on style (now .inf), and the minus sign in the threshold text.
- The script passes a JavaScript syntax check. The file keeps the original CRLF line endings, so the diff is only my changes.

### Gaps
- Shared scratchpad: other agents write to the same scratchpad folder (C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/claude/s/886247152545/scratchpad). One file of mine (slot.js) was overwritten by the tech agent's file with the same name, and its tech code briefly ended up in my js-pol slot. I removed it, rebuilt my code from scratch in a subfolder (scratchpad/polc-only/), and checked that no other worktree contains my code. Other agents may hit the same name collisions.
- Pre-merge tech gaps: civil, unions and press are not in TECH on this branch, so in my tests Compulsory schooling, Factory acts, State enterprise and Free press could never be enacted (shown locked, which is correct). Their effects are coded but untested end to end. When the tech package merges they should unlock with no changes.
- Pre-merge icons and modifiers: icons (law-*, ig-*, lock, check) are blank until the icons package merges. Strike and lockout modifier chips only show once the sim package's modChips is rendered in the state panel. The effect itself already works without it.
- Not tuned: I did not balance law upkeep or prestige against the tech package's new upkeep and research bonuses. Compulsory schooling's upkeep (about 2% of output plus a population share) may need adjusting after the merge.
- Not covered by the bot run: __dbg.auto never starts campaigns or answers interest-group events the way a real player would. I drove those by hand in the browser, not through a full played game.
- AI scope: AI nations change laws instantly and get clout and approval, but not strikes, unrest from Angry groups or mood effects (same as before: only the player gets mood effects).
- Inherited behaviour: each AI law review can still override its own change in the same review (now reported correctly). Player states lost to AI claims during bot runs is existing behaviour, not caused by this change.
- Pending AI demand events: if the player triggers an angry-group demand event while a campaign for the same law group is running, choosing "Give way" cancels the campaign without the abandon penalty. This is intended.

## jourc (pkg-jourc 58b35a3)

Built in the journal slot, with small hooks elsewhere in index.html: national decisions, a journal of national situations, lasting consequences for player events, modifier medallions on the map, and a working Journal screen.

1. NATIONAL DECISIONS (list `DCS`)
- There are 14 decisions:
  - The 6 contract keys: canal, pass, wire, line, bourse, vaccinate.
  - 8 of my own: levees, mania (charter the railway companies), land (land reform), expo (national exhibition), frontier (settle the frontier), grain (emergency grain imports), academy (academy of sciences), rolls (reform the tax rolls).
- Each decision has a tech gate, conditions, a cost, often a project time with a progress bar, a cooldown or a one-time limit, and an optional target state.
- Effects are named modifiers added with `addMod`, plus structural changes:
  - Canal: sets `t.hub`, adds new shipping lanes with ships through the port, a "Canal port" modifier (output +20%) and a "Canal tolls" modifier, and +10 prestige.
  - Mountain pass: sets `t.xcap.rail` +2, so the railway cap goes from 3 to 5; `canBuild` now reads it. It also lays a free railway level and adds a modifier that boosts mines.
  - Levees: builds `B.levee` if it exists, otherwise sets `t.levee` plus a modifier. River floods no longer strike that state.
  - Railway mania: promoters lay a free railway about every 8 weeks for two years. When it ends there is a chance of a share crash; the crash is an event with a pay-or-suffer choice.
  - Stock exchange: private investors gain 1% of output each week, and a financial panic costs the treasury 4% more.
  - Vaccination: turns off the cholera event.
  - Land reform: adds farmland in every state of yours with grain.
  - Frontier: reveals hidden deposits and adds a free farm level.
  - Grain imports: cut the grain price by 18%.
  - Steamship line: adds lanes and a £20k-a-week subsidy modifier (`upkeep`).
- API:
  - `decisionsFor(n)` returns `[{key,name,desc,icon,status:'available'|'locked'|'running'|'cooldown',why,cost,weeks,needsState,effectsText,states:[{id,name}],progress,done,once,cd,state}]`.
  - `takeDecision(n,key,stateId?)` returns true when the decision is enacted.

2. JOURNAL ENTRIES (list `JE`, kept in `n.jour` = {a: active, h: history, cd: cooldowns})
- There are 10 entries: hungry (The Hungry Years), smoke, rail (The railway question), labour, bank (The banking crisis), indrev (An industrial revolution), exodus (The great exodus), motor (Race for the motorcar), electric, debt (The debt spiral).
- Each one starts when its conditions arise (checked monthly) and has goals with live progress, a deadline, a named reward modifier, a named penalty modifier and a hint.
- API:
  - `journalFor(n)` returns `[{key,title,desc,icon,hint,goals:[{text,progress,done}],deadline,total,reward,penalty,started}]`.
  - `journalPast(n)` returns the concluded entries.

3. EVENTS
- Every player event whose option only moved a number once now gives a named, timed or lasting modifier, a structural change, or both. The option text states the modifier name, how long it lasts and its effects.
- Examples: Flooded fields / levees, Burning seam (coal mines idle for 18 months), Comet fever, Temperance movement, Cholera, Ten-hour day, Tall chimneys, Bread riots, Gold payments suspended, Strikes and marches, Self-help societies. Backing the motor carriage company now also builds a motor works.
- Events no longer repeat where the fix is in place: no flood on leveed states, no cholera after vaccination, and so on.
- Modifier specs come from `JMS(key)`. `fxText(fx)` and `modText(spec)` produce the text.

4. MAP
- `jourMarks()` is called from `paint()` and draws up to 3 medallions above each state name at zoom 1.6 or more: gold ring for good modifiers, red for bad, a drawn motif inside, and "+N" for more.
- In the state panel, `jourStateHTML(t)` adds a Modifiers list (effects and time left) and a "Projects here" section with buttons for decisions that target a state. It is inserted after Industry.

5. JOURNAL SCREEN
- `jourPanel()` fills `#jour` with tabs: Situations, Decisions, Ambitions, Great works. It refreshes weekly while open and not while the mouse is over it.
- If the shell's `#jour` or `#bJour` is missing, I create stand-ins with the class `jfb` and their own CSS. After the merge the shell's elements take over.

Hooks in existing code (each one small):
- `jourTick()` in `tick()`.
- `jourMarks()` after `drawLife()`.
- The railway cap check in `canBuild` reads `t.xcap`.
- `jourStateHTML(t)` in `panel()`.
- `o.jr=jourSave()` in `saveGame` and `jourLoad(o.jr)` in `loadGame`.
- `MILE` now also matches "Journal:", so journal outcomes stay in the Ledger.
- The modifier stand-in from the brief: when `addMod` is not a function, I add the minimal shim and also save and expire modifiers myself (flag `JSHIM`).

### Tested
The shared browser pane had no free tab (9 tabs, all other agents'), so I drove the debug build in headless Chrome through Python Playwright instead. I injected a `window.__jr` hook into test-ff.html only, served on port 5196.
- Decisions: I unlocked every tech, including stand-in TECH entries for the missing contract techs, then took all 14 decisions and ticked until each finished. Results:
  - 12 ran and finished, and each attached the expected modifiers.
  - Canal: lanes went from 14 to 17, hub set.
  - Pass: `xcap.rail` +2, free railway level.
  - Levee: set.
  - Frontier: farm level +1.
  - Mania: 2 promoter railways laid, then the crash event fired.
  - Expo and grain imports were correctly locked by their conditions (too few factories; grain under 120% of normal at that moment).
- Journal: I forced all 10 entries and let each run past its deadline; all 10 failed and applied their penalties. For the win path I met the goals for 10 entries: 8 won with the expected reward modifier. Labour and motor stayed pending because my test setup did not actually meet their goals (workers stayed angry; the motor works lacked inputs).
- Events: I opened every player event and clicked every option, 26 of 30 events by hand. Each upgraded option attached the modifier its text describes. The angry-group hold-firm, grateful-group and panic options were checked in a separate run. The 4 events that need a diplomatic setup could not be forced by this script and fall back to their old code.
- Bot game: 30 game years (1836 to 1865) with the bot also taking decisions as they became available. Journal entries came and went naturally (railway question, smoke, banking crisis, hungry years, electric). No page errors, no NaN or undefined in the page text, and the Ambitions and Great works tabs were clean.
- Save and load: save, reload, Continue gave an identical journal, decisions, modifiers and structure; the canal lanes were rebuilt after reload (17, 17).
- Screenshots: I took and checked them at 1400×860 and at a 390×844 phone size. I fixed two layout bugs this way: the modifier grid broke while the icon sprite is missing, and the tabs were cut off on phones.
- `node --check` passes on the script.

### Gaps
- The modifier effects (output, living standard, unrest, growth and so on) only change the economy once the sim package's real `modSum` is merged; before that the shim returns 0. The structural effects work now: buildings, railway caps, lanes, revealed deposits, price changes, prestige, treasury, pool money, panic cost, free railways.
- Assumptions to check at merge:
  - Modifiers are stored as an array `t.mods` / `n.mods` of {id, name, icon, fx, until}. The map medallions and the panel Modifiers list read it directly.
  - The sim's `upkeep` key applies to nation modifiers; the steamship subsidy is a nation modifier with id `linesub<stateId>`.
  - Unrest values assume the "added weekly unrest" meaning, sized against the normal −0.01 weekly decay.
  - If the sim also draws modifier chips in the state panel, there will be two modifier lists; remove one.
- Canal, pass, line, bourse and vaccinate stay locked until the tech package adds those TECH keys. I tested them with stand-in tech entries.
- Icons stay blank until the icons package's sprite is merged (`jIc` renders nothing when `#i-<name>` is missing). The map medallions use their own drawn motifs, so they work now.
- No AI nation takes decisions or has journal entries; it is player only.
- Steamship-line lanes are only added if that port has none yet, so a port that is already a canal port gets no extra lanes.
- The 4 events that need a diplomatic setup (pact proposed, offer of trade, angry group, grateful group) could not be forced in the all-events sweep. The angry and grateful groups' upgraded options were checked separately; the two pact events were not changed.
- The UI is functional and tidy, not ornate; restyling is left to the UI wave.
- I never got a tab in the shared browser pane, so all testing was in headless Chrome.

## pkg-vis: visual-language helpers (index.html js-extra2 slot; spec in VISUAL-LANGUAGE.md)
- Written and ready but not yet called anywhere: `goodChip`, `bChip` (click finds the building in a state's build list),
  `lawChip`, `relChip`, `fxChips`, `money2`. Exchange/Diplomacy/Industry owners should adopt them. `relChip` uses `relTone`
  thresholds (Hostile < −40, Cool < −10, Neutral < 30, Cordial < 60, Friendly), which differ from the old `relCol`/`relName`:
  align those when Diplomacy adopts it.
- `toast(msg,{kind,icon,nat})`: typed at the journal, decision, ambition, great-work, revolt, defection, panic, debt and
  hegemony call sites. Others (AI, diplomacy actions, events, market) still fall back to `toastIcon(msg)`; pass a kind
  there when you next edit those lines.
- `pctBar` tone `'load'` = inverted meter (high is bad); literal kinds always paint that colour.
- Interest-group colours are identity hues (steel, olive brown, orchid) off the good/bad axis; use `var(--ig-<key>)`,
  not `GRP[i].col` (old values, kept only so other packages' data lines stay untouched).
- `artImg` draws only its fallback until `ART_OK=true` (set it when the art/ folder ships).
