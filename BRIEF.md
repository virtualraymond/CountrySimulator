# Ledger of Nations — shared brief for every agent

## The game
An ORIGINAL economic grand-strategy browser game, inspired by the feel of Victoria 3 but with its own world, names and art.
Fictional continent **Aurelith**, 1836–1900, nine powers. The player picks a nation, builds industry in states, trades
19 goods on one shared exchange, researches, sets policies, handles events, pursues ambitions and great works.
Highest prestige in 1900 wins. Everything lives in ONE file: `index.html` (~1950 lines, CSS + HTML + one big script).
Canvas map with painted terrain; HTML panels on top.

**Never** copy Victoria 3 (or any game's) names, icons, art, text, or exact layouts. "Victoria-3-like" means: a rich,
ornate, information-dense grand-strategy UI (brass trim, banners, icon-driven stats, tabs, tooltips, grids, real
tech tree) — made from our own CSS/SVG. British spelling in all player-facing text. Plain, clear English.

## The owner's verdict we are fixing (Dec 15, 08:00)
"Make the UI fancy, similar to Victoria 3. The current one is just a list. It's really, really not nice. The tech tree
should be a tree. The modifiers it provides or the decisions should have a real impact instead of just moving some
values. Features fully fleshed out, actually fun, and works. Quality must be high."

## How the file is organised
- Sections start with `/* ---------- name ---------- */` (terrain, states, goods/buildings, technology, policies, end,
  guide, diplomacy, decisions, ambitions, great works, economy tick, rendering, HD terrain, map life, sound, input, UI, saving).
- Key globals: `NAT` (nations; `player` is the player's index), `ST` (states, `t.owner`, `t.b` building levels, `t.res`),
  `G` goods, `B` buildings, `BK`, `TECH`/`TK`, `POL`, `PEV` (player events), `WON` great works, `price`, `util`, `week`, `date`.
- `$(id)` = getElementById. `toast(msg)` = notice + Ledger log. `money(v)`, `f0(v)`, `clamp`, `esc(s)` helpers exist.
- `ui()` refreshes the top bar; `panel()`/`select(t)` = state panel; `market()`, `showNation()`, `techPanel()`,
  `polPanel()`, `dipPanel()`, `ledPanel()` fill the side panels; `playerEvent()` shows a decision event (`#evt`).
- `saveGame()`/`loadGame()`: every new persistent field must be saved and must default sensibly when absent (old saves
  must still load).

## SLOTS — where your code goes (to keep parallel merges clean)
The file has marker comments, one per package:
- CSS: `<style id="css-PKG">/* @@SLOT css-PKG ... */</style>` in `<head>` — put ALL your new CSS inside your own block.
- JS: `/* @@SLOT js-PKG ... */` just above `/* ---------- saving ---------- */` — put your NEW top-level code right
  below your own marker (functions are hoisted; top-level consts there are initialised before the game starts).
- Packages: shell, icons, sim, tech, pol, journal, state, screens, extra1, extra2.
- You MAY edit existing code anywhere when your task needs it (rewrite a panel function, hook a multiplier into the
  tick), but keep edits surgical and do not reformat or move code you are not changing. Never delete another
  package's slot marker.

## Shared contracts (all packages rely on these names; implement or use exactly)
- `icon(name, size=18, cls='')` → string `<svg class="ic ${cls}" width=.. height=.. viewBox="0 0 24 24" aria-hidden="true"><use href="#i-${name}"/></svg>`.
  Provided by package **icons** (SVG `<symbol id="i-NAME">` sprite injected into the DOM). Until merged, other packages
  may add at the top of their slot: `window.icon=window.icon||((n,s=18,c='')=>\`<svg class="ic ${c}" width="${s}" height="${s}" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-${n}"/></svg>\`);`
  Icon names: see ICON NAMES below.
- Rich tooltips: any element with `data-tip="..."` (plain text or simple HTML, already escaped) shows a styled tooltip on
  hover/focus/long-press. Provided by package **shell**. Others just set `data-tip`.
- Modifiers: provided by package **sim**: `addMod(target, spec)`, `removeMod(target,id)`, `hasMod(target,id)`,
  `modSum(nation, state, key)`, `modChips(target)` → HTML chips (icon + name, `data-tip` with effects and time left).
  `spec = {id, name, icon, desc, weeks (omit = permanent), fx:{key:value,...}}`. Targets are a nation object or a
  state object. Effect keys (fractions are relative: .1 = +10%):
  `out` (all output), `out_<buildingKey>` (one building type), `build_cost`, `build_speed`, `sol` (added living
  standard), `growth` (added weekly pop growth fraction), `unrest` (added weekly unrest), `tax` (tax income),
  `research` (research a week), `mig_in`, `mig_out`, `smoke` (smoke harm), `prestige` (added prestige a week),
  `cap_<buildingKey>` (how many levels a state's resources allow), `idle_<buildingKey>` (1 = that building produces
  nothing while the modifier lasts), `upkeep` (added weekly cost, £k), `pact` (output per trade pact), `ig_<group>`
  (interest-group approval added: industrialists/landowners/workers).
- Screens: package **shell** provides `openScreen(id)` / `closeScreen(id)` and the visual frame for the big panels
  (`#market #tech #pol #dip #led` and a new `#jour` journal), plus a tab bar helper `tabsHTML(list, active, attr)`.

## ICON NAMES (package icons draws all; others use only these)
- Nav/UI: nation market research politics diplomacy journal ledger build save sound music help close pause play fast
  settings map lens info plus minus check cross lock up down star crown flag
- Stats: treasury gdp population sol prestige rp ig date construction unrest migration tax trade pact claim loan
  warning timer queue smoke winter harvest spring
- Goods (one per G key): grain fish timber coal iron gold cotton rubber oil sulfur cloth steel tools furniture
  fertilizer machinery electricity canned autos
- Buildings: b-<key> for every B key: b-farm b-fish b-log b-coal b-iron b-gold b-cotton b-rubber b-oil b-sulfur
  b-textile b-steel b-tools b-furn b-chem b-rail b-machine b-power b-cannery b-autos, plus b-port b-university
  b-levee b-hospital b-exchange
- Interest groups: ig-industrialists ig-landowners ig-workers
- Law groups: law-eco law-lab law-trade law-spend law-land law-air law-mig law-edu law-bank law-press
- Tech categories: tc-production tc-society tc-statecraft
- Map lenses: one per map mode value in `#mode` (`mm-<value>`)
- Modifier/event motifs: flood fire comet school factory ship train coin scroll hammer gear flask globe handshake
  scales wheat pickaxe anvil bolt drop leaf skull heart book bank tower bridge

## Testing (mandatory — do not report success without it)
1. `bash tools/mkff.sh` builds `test-ff.html` (debug build) from `index.html` in your worktree. Never commit
   test-ff.html (git-ignored) and never publish it.
2. Serve your worktree: `C:/Python313/python.exe -m http.server <YOUR PORT> --bind 127.0.0.1` in the background
   (run_in_background) from your worktree root. Your port is given in your task.
3. Use the built-in browser tools (`mcp__Claude_Browser__*`; load them with ToolSearch if deferred). Open YOUR OWN tab
   with `tabs_create` and pass that `tabId` to every browser call (other agents share the browser). Never close or
   navigate other tabs.
4. Debug hooks on test-ff.html: `__dbg.tick()`, `__dbg.auto(weeks,{tech:1,rail:1,full:1})` (bot plays the player),
   `__dbg.NAT`, `__dbg.ST`, `__dbg.player`, `__dbg.PEV`, `__dbg.sel(t)`, `__V` (view), `__dt()` (date), `__tl`
   (toast log). Start a game: `document.querySelector('[data-n]').click()`; skip the guide via the "Skip guide" button.
   Wait ~2.5 s after load before clicking.
5. Check: no console errors (`read_console_messages` onlyErrors, filter by your URL), run at least 20 game years with
   `__dbg.auto` and confirm no NaN/undefined in the UI, save → reload → Continue works, screenshots of every UI you
   touched at the pane's size AND at a phone size (`resize_window` preset mobile on YOUR tab, then preset desktop).
   Look at your screenshots critically: alignment, overflow, contrast, clipped text, empty states.
6. Performance: the map must stay smooth; per-frame work you add must be tiny; panel re-renders not every frame.

## Finishing
- Commit your work in your worktree: `git add -A && git commit -m "<package>: <summary>"` (never commit test-ff.html).
- Your final message: branch name (`git branch --show-current`), commit hash, what you built, what you tested and how,
  known gaps. Be honest about anything untested.

## CONTENT CONTRACT (fixed keys shared by the tech, politics and journal packages)
Technologies (TECH keys). The 21 existing keys stay (saves depend on them): rotation pumps loom saw school trawler fert
gauge bessemer parts bank drill canning dynamo combust sanit tele organic turbine reaper refrig.
New keys (package tech adds them; other packages may gate on them with hasT(n,key)):
press joint gin steamship university civil medicine dynamite exchange canal unions vulcan electric hospital assembly
massmedia customs.
Each TECH entry gains: cat ('production'|'society'|'statecraft'), era (1..5), and optional unlocks
{buildings:[...], laws:[...], decisions:[...]} (descriptive, used by the tree UI).
Gates other packages rely on:
- Laws: law group 'press' needs tech press for its 'free' option; group 'edu' option 'public' needs school, option
  'compulsory' needs school+civil; group 'bank' option 'central' needs bank; labour option 'acts' (Factory acts) needs
  unions; economy option 'state' (State enterprise) needs civil.
- Decisions: 'canal' needs canal; 'pass' (blast a mountain railway pass) needs dynamite; 'wire' (national telegraph)
  needs tele; 'line' (subsidised steamship line) needs steamship; 'bourse' (open the stock exchange) needs exchange;
  'vaccinate' needs medicine.
- New buildings (package tech adds to B with tech gating and real effects): port (tech steamship), university (tech
  university), hospital (tech hospital), exchange (tech exchange); levee (no tech; built via the river-flood event or the
  'levees' decision; only in states with farms).
Law groups (POL keys): existing eco lab trade spend land air mig; package pol adds edu bank press.

## PAINTED ART (added 08:40)
Painted raster art made with Codex image generation lives in C:/Users/virtu.RAYMONDPC/lon/art/out/*.webp (sources in art/raw, scripts art/gen.py + art/process.py). It ships as files next to index.html under art/ (the artifact is multi-file). Names: g-<goodKey> (192px icons, transparent), b-<buildingKey> (192px), ig-ind/ig-land/ig-work, tc-production/tc-society/tc-statecraft (emblems), ev-<motif> (768x512 event illustrations: flood fire harvest famine strike exodus panic railway expo goldrush epidemic science parliament smoke), arch-<archetype> (768x512 nation vignettes: merchant forge granary planter bullion lyceum frontier teeming counting), title (1600x900).
Use painted art for large/hero places (good tiles, building tiles, picker cards, event cards, nation pick, title, IG banners); keep the SVG sprite for small inline glyphs (<20px), buttons and text runs. Always set width/height, loading="lazy", decoding="async", alt="" and fall back to the SVG icon if the image fails (onerror).
Art hooks (pkg-art, js-art slot, documented at its top): `art(name,{size,w,h,cls,fallbackIcon,fc})` returns a sized lazy `<img>` that swaps to `icon(fallbackIcon)` if the file fails (names not in `ART_HAVE`, or failed once, return the icon directly); wrappers `goodArt(g,size)`, `bArt(k,size)`, `igArt('ind'|'land'|'work' or group key,size)`, `tcArt(cat,size)`, `archArt(k,w)`, `evArt(motif,{cls,cap})` (framed wide banner, '' if unavailable), `artFrame(html)`, `evMotif(title)` with the event→art table `EV_ART`. CSS: `.art-fr` brass frame + vignette + parchment edge, `.art-ban` banner. Add a new file's name to `ART_HAVE` when you add art. A failed image falls back for 30 s and is retried (3 failures and it stays on the fallback); pass `eager:true` for art that is on screen when inserted. Title backdrop is an opt-in hook: js-art adds class `has-art` to `#intro`; the owner of `#intro` can remove it or set `--intro-art`/`--intro-pos` (phones skip it). For the 4K Unity build the title master must be redone at 2560px or wider (current title.webp is 1600x900 and goes soft when stretched).
