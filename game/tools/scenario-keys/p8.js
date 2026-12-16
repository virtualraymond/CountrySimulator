// Scenario-tool plug-in of package p8 (P8-map, wave 1; tools/scenario-keys/registry.js).
//   key reserve   [{ state, good, reserve, reserve0? }]  set a state's mineral reserve (reserve0 defaults to reserve);
//                 creates world.states.reserve* on a map without them (core/map/reserves.js). Not money or goods.
//   key passBuilt [legId, ...]                           mark mountain passes built (legs.buildPass; road 2.5, rail 3.5)
//   pseudo freight.<road|river|canal|rail>[<a>><b>]      freight units of one unit of bulk 1 (bulk class) over the leg
//                 between states a and b, from a (legs.legUnitsAt: length x terrain x mode; a built pass counts);
//                 "n/a" when the mode is absent (no rail level, not navigable, no rail before a pass)
//   pseudo freight.sea[<a>><b>]                          coast at port a + the sail a -> b (sea_legs) + coast at port b
//   pseudo leglen[<a>><b>]                               the leg's length (legs row)
// P8-start (wave 2):
//   key harvest   { on?, regime?: normal|wet|dry, draw?: true }  switch the harvest rules, set the weather regime, or
//                 draw a harvest year now (core/events/harvest.js drawYear; changes mods.output, not money or goods)
//   pseudo continent.unemployment   Σ households.jobless ÷ Σ households.labour over every state
//   pseudo continent.priceRatio     mean over traded (state, good) cells of price ÷ local base (markets.base); traded =
//                                   a building makes the good there or the start stock is above 0
//   pseudo continent.closedShare    Σ built of closed or mothballed buildings ÷ Σ built (plots left out)
//   pseudo continent.capacity       Σ capacity of buildings (plots left out)
// P10 s.11.3 stage B (B3 / B5 of p8_start_year; a snapshot of the start is taken after the start block):
//   pseudo continent.minConf        lowest bank confidence over playable nations with banks
//   pseudo continent.panics         playable nations with banks in Panic now
//   pseudo continent.budgetWorst    min over playable nations of (treasury now - treasury at the start) ÷ yearly
//                                   revenue (nations.revenueYear; n/a with no revenue)
//   pseudo continent.debtStepMax    max over playable nations of debt ÷ yearly output now minus at the start
// Paths without a plug-in: states.reserve[<state>][<good>], states.reserve0[...], legs.railLevels[<leg>],
// legs.passBuilt[<leg>], markets.base[<state>][<good>], harvest.q[<state>], harvest.mult[<state>][<good>],
// harvest.disaster[<state>], harvest.regime, harvest.contQ.
import { registerScenarioKeys } from './registry.js';
import { legGraph, legUnitsAt, buildPass, MODE, CLS } from '../../core/trade/legs.js';
import { initReserves } from '../../core/map/reserves.js';
import { drawYear, REGIME } from '../../core/events/harvest.js';
import { dateOf } from '../../core/state.js';
import { recipeOf } from '../../core/production.js';
import { BANKING } from '../../core/finance/banks.js';

const MODES = { road: MODE.ROAD, river: MODE.RIVER, canal: MODE.CANAL, rail: MODE.RAIL };

/** legBetween(tables, a, b) -> { l, sa, sb } (leg and state indices) or throws. */
function legBetween(tables, a, b) {
  const sa = tables.states.index.get(a), sb = tables.states.index.get(b);
  if (sa === undefined || sb === undefined) throw new Error(`p8: unknown state in "${a}>${b}"`);
  const G = legGraph(tables);
  for (let j = G.adjStart[sa]; j < G.adjStart[sa + 1]; j++) if (G.adjTo[j] === sb) return { l: G.adjLeg[j], sa, sb };
  throw new Error(`p8: no leg between ${a} and ${b}`);
}

const na = (u) => (u === Infinity ? 'n/a' : u);

registerScenarioKeys('p8', {
  keys: {
    reserve(run, list) {
      const { world, tables } = run.sim;
      if (!world.states.reserve0) initReserves(world, tables);
      const nG = world.dims.nGoods;
      for (const r of list) {
        const s = tables.states.index.get(r.state), g = tables.goods.index.get(r.good);
        if (s === undefined || g === undefined) throw new Error(`reserve: unknown state or good ${r.state} / ${r.good}`);
        if (!(r.reserve >= 0)) throw new Error('reserve: reserve must be >= 0');
        world.states.reserve[s * nG + g] = r.reserve;
        world.states.reserve0[s * nG + g] = r.reserve0 ?? r.reserve;
        world.states.reserveNote[s * nG + g] = 0;
      }
    },
    harvest(run, v) {
      const { world, tables, rng } = run.sim, H = world.harvest;
      if (!H) throw new Error('harvest: this world has no harvest state');
      if (v.on != null) H.on = v.on ? 1 : 0;
      if (v.regime != null) {
        const r = { normal: REGIME.NORMAL, wet: REGIME.WET, dry: REGIME.DRY }[v.regime];
        if (r === undefined) throw new Error(`harvest: regime "${v.regime}" (normal, wet or dry)`);
        H.regime = r;
      }
      if (v.draw) {
        const ctx = { world, tables, rng, date: dateOf(world.week, world.startYear), reason() {}, alert() {}, issue() {} };
        drawYear(ctx);
      }
    },
    passBuilt(run, list) {
      const { world, tables } = run.sim;
      const ctx = { world, tables, reason() {} };
      for (const id of list) {
        const l = tables.legs?.index.get(id);
        if (l === undefined) throw new Error(`passBuilt: no leg "${id}"`);
        buildPass(ctx, l);
      }
    },
  },
  pseudo: [
    { re: /^freight\.(road|river|canal|rail)\[([\w-]+)>([\w-]+)\]$/, read(run, m) {
      const { world, tables } = run.sim, { l, sa } = legBetween(tables, m[2], m[3]);
      return na(legUnitsAt(world, tables, l, MODES[m[1]], sa, 1, CLS.BULK));
    } },
    { re: /^freight\.sea\[([\w-]+)>([\w-]+)\]$/, read(run, m) {
      const { world, tables } = run.sim;
      const a = tables.states.index.get(m[1]), b = tables.states.index.get(m[2]);
      if (a === undefined || b === undefined) return undefined;
      return na(legUnitsAt(world, tables, a, MODE.COAST, a, 1, CLS.BULK) + legUnitsAt(world, tables, -1, MODE.SEA, a, 1, CLS.BULK, b)
        + legUnitsAt(world, tables, b, MODE.COAST, b, 1, CLS.BULK));
    } },
    { re: /^leglen\[([\w-]+)>([\w-]+)\]$/, read(run, m) {
      const { tables } = run.sim, { l } = legBetween(tables, m[1], m[2]);
      return legGraph(tables).length[l];
    } },
  ],
  checks: [],
});

// P8-start pseudo paths (continent-wide reads for p8_start_year / p8_seed_year)
const tradedCache = new WeakMap();
function tradedCells(world, tables) {
  let m = tradedCache.get(world);
  if (m) return m;
  const nG = world.dims.nGoods;
  m = new Uint8Array(world.markets.price.length);
  for (const bd of world.buildings) for (const o of recipeOf(tables, bd).outputs) if (o.item.kind === 'good') m[bd.state * nG + o.item.idx] = 1;
  for (let i = 0; i < m.length; i++) if (world.stocks.qty[i] > 0) m[i] = 1;
  tradedCache.set(world, m);
  return m;
}
const startSnap = new WeakMap();
const debtRatio = (N, n) => (N.outputYear?.[n] > 0 ? (N.debt?.[n] ?? 0) / N.outputYear[n] : 0);
const playable = (tables, n) => tables.nations.rows[n]?.playable !== false;
const banked = (world, n) => (world.nations.banking?.[n] ?? BANKING.CHARTERED) !== BANKING.NONE;
registerScenarioKeys('p8start', {
  afterStart(run) {
    const N = run.sim.world.nations;
    startSnap.set(run.sim.world, { treasury: Float64Array.from(N.treasury), debt: Array.from(N.treasury, (_, n) => debtRatio(N, n)) });
  },
  pseudo: [
    { re: /^continent\.minConf$/, read(run) {
      const { world, tables } = run.sim;
      if (!world.banks) return undefined;
      let m = Infinity;
      for (let n = 0; n < world.dims.nNations; n++) if (playable(tables, n) && banked(world, n)) m = Math.min(m, world.banks.conf[n]);
      return Number.isFinite(m) ? m : undefined;
    } },
    { re: /^continent\.panics$/, read(run) {
      const { world, tables } = run.sim;
      let k = 0;
      for (let n = 0; n < world.dims.nNations; n++) if (playable(tables, n) && banked(world, n) && world.banks?.panic?.[n]) k++;
      return k;
    } },
    { re: /^continent\.budgetWorst$/, read(run) {
      const { world, tables } = run.sim, N = world.nations, S = startSnap.get(world);
      if (!S) return undefined;
      let m = Infinity;
      for (let n = 0; n < world.dims.nNations; n++) {
        const rev = N.revenueYear?.[n] ?? 0;
        if (playable(tables, n) && rev > 0) m = Math.min(m, (N.treasury[n] - S.treasury[n]) / rev);
      }
      return Number.isFinite(m) ? m : undefined;
    } },
    { re: /^continent\.debtStepMax$/, read(run) {
      const { world, tables } = run.sim, S = startSnap.get(world);
      if (!S) return undefined;
      let m = -Infinity;
      for (let n = 0; n < world.dims.nNations; n++) if (playable(tables, n)) m = Math.max(m, debtRatio(world.nations, n) - S.debt[n]);
      return Number.isFinite(m) ? m : undefined;
    } },
    { re: /^continent\.unemployment$/, read(run) {
      const H = run.sim.world.households;
      let j = 0, l = 0;
      for (let s = 0; s < H.labour.length; s++) { j += H.jobless[s]; l += H.labour[s]; }
      return l > 0 ? j / l : 0;
    } },
    { re: /^continent\.priceRatio$/, read(run) {
      const { world, tables } = run.sim, m = world.markets, T = tradedCells(world, tables);
      let s = 0, k = 0;
      for (let i = 0; i < m.price.length; i++) if (T[i] && m.base[i] > 0) { s += m.price[i] / m.base[i]; k++; }
      return k ? s / k : 1;
    } },
    { re: /^continent\.closedShare$/, read(run) {
      let c = 0, t = 0;
      for (const bd of run.sim.world.buildings) { if (bd.plot) continue; t += bd.built; if (bd.closed || bd.mothballed) c += bd.built; }
      return t > 0 ? c / t : 0;
    } },
    { re: /^continent\.capacity$/, read(run) {
      let t = 0;
      for (const bd of run.sim.world.buildings) if (!bd.plot) t += bd.capacity;
      return t;
    } },
  ],
});
