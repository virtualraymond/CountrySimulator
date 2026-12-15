# Scenarios, tutorial chapters, test runs and first-time hints (package tut)

All code lives in the `js-tut` / `css-tut` slots of `index.html`. Hooks outside the slots:
- the last start-up line calls `if(typeof tutBoot==='function')tutBoot();`
- a quoting fix in `sbldBtn` (js-sbld): the state panel's Buildings button had `data-sbld=""12"`, so it opened state 0.

## Quick start (debug build)

```
bash tools/mkff.sh                 # builds test-ff.html
python -m http.server 5247 --bind 127.0.0.1
# open http://127.0.0.1:5247/test-ff.html, wait ~3 s for the map, then in the console:
__scen.list()                      // [{id,title,nation,seed,years,goals:[text]}]
__scen.load('food-short')          // {ok,id,nation,seed,years,date}  (test mode: no end card)
__scen.run(2)                      // play 2 years headless, returns metrics (below)
__scen.run(1,{bot:{full:1}})       // let __dbg.auto play the player's side too
__scen.run(0,{weeks:13})           // a quarter
```

The same seed and the same choices give the same world: `run()` returns `sig`, a hash of every
nation's treasury and output plus all prices. Two runs of `load('x'); run(1)` give the same `sig`.
Keep each console call under ~40 s (one year takes about 1 s early on).

## window.__scen

| call | returns |
|---|---|
| `list()` | registered scenarios (hidden ones included) |
| `load(id,{fresh})` | starts the scenario in place, in test mode (no end card, no toast). `fresh:true` reloads the page first and starts it after boot (strictest clean start). |
| `run(years,{weeks,bot,choice,maxMs})` | plays headless and returns metrics plus `{ran,ms,ended}`. Events are answered with `choice`: `'last'` (default), `'first'` or an index. `bot`: `true` or options for `__dbg.auto` (debug build only). Stops after `maxMs` (30000). |
| `metrics()` | metrics now |
| `goals()` | `[{id,text,icon,keep,done,prog}]` |
| `active()` | id of the running scenario or `null` |
| `reg(scenario)` | add or replace a scenario (see format) |
| `seed(n)` | reseed the game RNG and `Math.random` now |
| `ctx()` | the setup helper object (below), for poking the world from the console |
| `errors()` | errors caught while the scenario ran |
| `hints.list() / show(k) / hide() / on(bool) / reset() / seen() / current()` | first-time hints (part C) |

### Metrics JSON

```
{scenario, seed, nation, date, week, years,          // years = years since the scenario started
 treasury, income, gdp, sol, rank, prestige, jobless,
 unrest:{avg,max,state}, pop, states, techs, levels, queue, tax,
 goals:[...], errors:[...],
 nan:{ok, values:[keys that are NaN/Infinity], text:[on-screen snippets with NaN/undefined/Infinity]},
 sig,                                                // determinism hash
 change:{treasury,gdp,sol,rank,jobless}}             // against the moment setup finished
```

## Scenario format

```js
scenReg({
  id:'coal-unused', title:'An unused coal deposit',
  nation:'Cascoren',           // short name, full name or NAT index
  seed:6606,                   // seeds the game RNG (sd / R()) and Math.random
  years:2,                     // the end card shows after this long (UI runs only)
  diff:'std',                  // optional difficulty
  hidden:false,                // true: not on the Practice scenarios screen (tests, tutorial chapters)
  art:{ev:'smoke', b:'coal'},  // card art: ev-<name> painting, or bArt(b) / goodArt(good) / icon
  desc:'Card text.', brief:'One-line toast when it starts.',
  setup:x=>{ ... },            // runs after a normal new game has started (see helpers)
  goals:[{id:'mine', text:'Build a coal mine in Garranova', icon:'b-coal',
          test:x=>bool,        // met?  Goals are sticky once met...
          prog:x=>0..1,        // optional progress bar
          keep:true}]          // ...unless keep:true: then it must still hold at the end
});
```

### What `scenLoad` does

1. Captures (once, at boot) the untouched 1836 world: the save object (`snapshotSave()` if the save
   package is present, else the existing `saveGame` output) plus a full copy of every nation and state.
2. Redirects the save store so the player's real saved game is never written while a scenario runs
   (`scenActive()` is true; reload the page to leave a scenario).
3. Restores the opening world (`applySave(o)` if present, else `loadGame()` reading the captured text),
   seeds the RNGs, calls the normal `start(nation)`, then runs `setup(x)`, then primes the market once
   (same pass as at start-up) so prices reflect the setup before the first week.

### Setup helpers (`x`)

`x.n` the player nation, `x.cap` capital state, `x.mine()` owned states, `x.st(nameOrIdOrObject)`,
`x.setB(t,k,levels)`, `x.addB(t,k,delta)`, `x.setRes(t,good,total,discovered)`, `x.unrest(t,0..1)`,
`x.tax(.12|.2|.3)`, `x.treas(v)`, `x.law(group,option)`, `x.tech(key)`, `x.price(good,v)`,
`x.mod(target,{id,name,icon,desc,weeks,fx})` (addMod), `x.world(fn)` every live state, `x.owned(fn)`,
`x.lv(k)` player levels of a building, `x.queued(k,t)` queued projects, `x.prod(good)` weekly output,
`x.levels()` all player levels, `x.canBuild(t,k)` ('' = allowed, else the reason),
`x.build(t,k)` queue one level as the player would (pays), `x.freeze(k)` rivals may not add levels of `k` (every
foreign deposit for it is capped at what is built now). Raw: `x.NAT, x.ST, x.S, x.G, x.B, x.avail, x.util`,
`x.prices` (the price table; `x.price(g,v)` is the setter).
`x.start` = figures taken right after setup: `{gdp,levels,farms,iron,grain}` (grain = its price).

## The hand-made scenarios (all Cascoren)

| id | problem | goals |
|---|---|---|
| `tax-cascoren` | taxes set to High in week 1 | £6,000 treasury; output +20%; every state under 25% unrest to the end |
| `revolt` | Valmaray at 70% unrest plus "Agitators" (26 wk) | keep Valmaray; its unrest under 30% |
| `cloth-glut` | many textile mills at home and abroad | output +15%; start 3 non-cloth buildings |
| `rich-idle` | £15,000 in the treasury | every builder crew busy; output +30% |
| `food-short` | half of all farms in Aurelith removed | 3 more farm levels; grain under 130% of normal |
| `coal-unused` | Garranova gets a coal seam (12 found), world coal mines halved | build a coal mine there; mine 5 coal a week |
| `iron-short` | 2 steel works in Jorosum, iron mines cut | build an iron mine; make 6 steel a week |

The map is generated from a fixed seed, so state names are stable.

## Shared helpers for the tutorial chapters (part B)

- `scenLoad(id,{test})`, `scenActive()`, `scenGoals()`, `scenMetrics(lite)`, `scenCtx()`, `scenBox()` (redraws the
  in-game scenario card #scnBox), `scenEnd()` (end card #scnEnd), `scenListShow(bool)` (the list screen).
  `SCN.cur` = `{id,s,w0,done,endShown,test,m0,x0}`. A chapter can set `SCN.cur.endShown=1` to suppress the end card,
  or register its setups with `hidden:true` and its own goals.
- `tutSpot(elementOrSelector,{label,ms,pad})` draws the pulsing "Show me" ring (#tutRing) around a control and
  follows it until `ms` (4.5 s) passes or the player clicks; `tutSpotOff()`.
- `tutShowMe(fn,selectors,{label})` runs `fn` (open a screen), then rings the first visible selector.
- `tutHintsMute(true)` keeps first-time hints away while a chapter runs.

## Tutorial chapters (part B)

Six chapters, about 3 minutes each, all for Cascoren. Each is a hidden scenario `ch-<id>` (a prepared world)
plus 3 or 4 steps. Opened from **Tutorials** on the title screen (next to Practice scenarios) and from the
How to play card in game (the Help button). Finished chapters are ticked in localStorage `lon_tut_ch` = `{id:1}`.

| # | id | setup | steps (goal) |
|---|---|---|---|
| 1 | `feed` | a third of all farms gone; rivals build no farms (`freeze('farm')`) | open the exchange; point at grain; queue 3 farm levels; the 3 new levels open (success card: farm levels, grain you grow, grain price) |
| 2 | `mine` | as `coal-unused` | click Garranova; open its Buildings screen; build a coal mine; mine 1 coal a week |
| 3 | `chain` | as `iron-short`; rivals open no iron mines (`freeze('iron')`) | point at iron ore on the steel works page; (read) the bottleneck; queue 2 iron mine levels; both open and steel reaches 5 a week |
| 4 | `pm` | power loom known, 3 textile mills in Jorosum, owners do not choose | open the Weaving method; pick Power looms; 6 weeks of retooling (before/after table) |
| 5 | `law` | public schools known | open Policies; (read) who holds power; campaign for Public schools; it becomes law (about 30 weeks) |
| 6 | `trade` | 3 mills in Jorosum, cotton plantations gone except Marane, Joror at relations 45 | open Diplomacy; trade pact with Joror; invest in a cotton plantation in Marane; it opens |

The step card (`#chBox`) shows the chapter goal, step dots, the step text with live figures, a progress bar,
**Show me** (rings the exact control via `tutShowMe`), **Skip 3 months** on waiting steps, Back / Next (Skip on an
unfinished step), Restart, Chapters and Title screen. A step with a goal ticks itself and moves on after a moment.
Meeting the last goal opens the success card (`#chEnd`): art, a before/now table, "What you learned", Next chapter.
The card keeps clear of an open screen and the state panel; with no room between them it sits on the side away
from the control Show me points at. On a phone it sits at the bottom, or at the top when that control is low.
First-time hints are muted while a chapter runs. Loading any scenario or chapter during a normal game saves that
game first.

Chapters 1 and 3 freeze rival building of the good in question, so a run with no player action cannot win them
(checked: `feed` stays on its last step for 52 weeks; `chain` keeps steel at about 3 a week). Their last goals need the
player's own new levels open, so skipping the build step does not win them either.

## Saving while a scenario runs (contract for the save package)

A practice world (any scenario or chapter) is never saved. While `typeof scenActive==='function'&&scenActive()`:

- the Save button shows "Practice worlds are not saved. Your own game is safe." instead of saving
  (a capture-phase click listener in js-tut; the button itself is not changed);
- `store.get/set/del` are redirected to no-ops, so the old single-slot `saveGame`/autosave writes nothing;
- the scenario card, chapter card and both end cards carry a "Practice world · not saved" tag or line.

The save package must do the same for its own storage: **skip rolling autosaves and manual slot saves while
`scenActive()` is true** (it does not go through `store`, so the redirect does not protect it), and loading a slot
or a file should leave scenario mode (simplest: store the chosen slot, then `location.reload()` and load it at boot,
or call `applySave` after a reload). Leaving a scenario is always a page reload (Title button).

Chapter format (in `TCH`):

```js
{id, title, art:{img|ev|b|good|icon}, goal:'one line', blurb, learn:['...'],
 scen:{seed, setup(x)},            // registered as hidden scenario 'ch-'+id
 start(x), result(x)->html,        // optional: figures taken at start / shown on the success card
 steps:[{t, ic, d:html|x=>html, goal(x), prog(x), show:{fn, sel:[selector|fn], label}, skip:weeks, enter(x), on(x)}]}
```

Functions: `chListShow(on)`, `chLoad(id)`, `chActive()`, `chGo(+1|-1)`, `chWin()`, `chTick()` (from the 400 ms poll),
`chRes(rows,h0,h1)` (before/now table).

Test API: `__scen.ch.list()`, `.load(id)`, `.state()` -> `{id,step,title,done:[step indexes],won}`, `.tick()` (check now and
move on at once, through every step already met), `.go(d)`, `.active()`, `.show()` (the list).

```
__scen.ch.load('law'); __scen.ch.go(2)                                // jump to "Start a campaign"
__pol.startCampaign(__scen.ctx().n,'edu','public'); __scen.ch.tick()  // -> step 3, "See it through"
__scen.run(0,{weeks:39}); __scen.ch.tick()                            // -> won:true, success card open
```

## First-time "Why?" hints (part C)

`TUT_HINTS` entries `{k,ic,t,when(n),at(c),body(c),show(c),dom}`. Keys: `event, pmlock, deficit, food, input,
crew, unrest, glut, depfull, campaign, jobs`. A 400 ms poll checks UI hints (`dom:1`) all the time and economy
hints once a week, with at least 6 weeks between economy hints. One card at a time, each once
(localStorage `lon_hints` = `{seen:{k:1},off:bool}`), never while the first-run guide runs, the title screen
is open or `tutHintsMute(true)` is set. Buttons: Show me, Got it, Turn hints off. The switch also sits on the
How to play card (#tutHelpRow) and in Options via `optReg({id:'hints',...})` when the bq package is present.
An open economy hint is checked again every week: it goes away when its situation has passed (`keep(c)` if the
hint has one, else `when(n)`), and its numbers are redrawn otherwise. A decision on screen comes first: an open
economy hint steps aside for the `event` hint. `depfull` only fires for a deposit the player has added levels to
since hints first looked at this game (starting buildings do not count), and points at the state panel only when
that state is selected.
API: `tutHintShow(k,force)`, `tutHintHide()`, `tutHintsOn(bool)`, `tutHintsReset()`.

## Randomness

The simulation uses only the game's seeded `R()` (state `sd`). `Math.random` is used only by sound effects and
the ships drawn on trade lanes, so replacing it with a seeded stream in a scenario changes nothing in the sim; it is
replaced anyway so any future use stays repeatable. It stays seeded until the page reloads.
