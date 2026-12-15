# Scenarios, test runs and first-time hints (package tut)

All code lives in the `js-tut` / `css-tut` slots of `index.html`. One hook outside the slots:
the last start-up line calls `if(typeof tutBoot==='function')tutBoot();`.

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
`x.build(t,k)` queue one level as the player would (pays). Raw: `x.NAT, x.ST, x.S, x.G, x.B, x.avail, x.util`.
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

## First-time "Why?" hints (part C)

`TUT_HINTS` entries `{k,ic,t,when(n),at(c),body(c),show(c),dom}`. Keys: `event, pmlock, deficit, food, input,
crew, unrest, glut, depfull, campaign, jobs`. A 400 ms poll checks UI hints (`dom:1`) all the time and economy
hints once a week, with at least 6 weeks between economy hints. One card at a time, each once
(localStorage `lon_hints` = `{seen:{k:1},off:bool}`), never while the first-run guide runs, the title screen
is open or `tutHintsMute(true)` is set. Buttons: Show me, Got it, Turn hints off. The switch also sits on the
How to play card (#tutHelpRow) and in Options via `optReg({id:'hints',...})` when the bq package is present.
API: `tutHintShow(k,force)`, `tutHintHide()`, `tutHintsOn(bool)`, `tutHintsReset()`.

## Randomness

The simulation uses only the game's seeded `R()` (state `sd`). `Math.random` is used only by sound effects and
the ships drawn on trade lanes, so replacing it with a seeded stream in a scenario changes nothing in the sim; it is
replaced anyway so any future use stays repeatable. It stays seeded until the page reloads.
