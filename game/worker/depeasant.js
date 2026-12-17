// Depeasanting views (docs/ledger/DEPEASANTING.md s.9): detail 'depeasant' = the peasant pool gauge per state and the
// binding factor of the player's nation; methodExtras / hiresOf feed the building card. Read-only on the world.
import { labourParams, DEP, P10, stapleGood } from '../core/labour/params.js';
import { plotWorkers, effLand } from '../core/labour/plots.js';
import { wageWeek } from '../core/labour/market.js';
import { recipeOf, recipeById, rampMonths } from '../core/production.js';
import { equipBill } from '../core/finance/investment.js';
import { staffNumbers } from './explain/staff.js';
import { piWeek } from '../core/labour/params.js';

const samples = new WeakMap();   // world -> Map(state -> [{ week, P, price }]) a few weeks apart, for the channel read

const num = (x) => (Number.isFinite(x) ? x : 0);

/** stapleIdx(tables, LP) -> goods index of the staple (the plot's crop), or -1. */
function stapleIdx(tables) { return stapleGood(tables, labourParams(tables)); }

/** channelOf(...) -> the turning-point channel moving most, with the evidence (DEPEASANTING s.3). */
function channels(world, tables, s, P, P0, now) {
  const m = samples.get(world) ?? new Map(); samples.set(world, m);
  const arr = m.get(s) ?? []; m.set(s, arr);
  if (!arr.length || world.week - arr[arr.length - 1].week >= 4) { arr.push({ week: world.week, P, price: now.price }); if (arr.length > 5) arr.shift(); }
  const old = arr[0], span = world.week - old.week;
  const out = [];
  const poolLow = P0 > 0 && P / P0 < 0.3;
  const dP = old.P > 0 ? P / old.P - 1 : 0, dPrice = old.price > 0 ? now.price / old.price - 1 : 0;
  // threshold contribution of each: ln change of the average product (crowding) and of the staple price (about 90% of income)
  const crowd = P > 0 && old.P > 0 && P0 > 0 ? Math.log((effLand(old.P, P0) / old.P) ** -1 * (effLand(P, P0) / P)) : 0;
  const food = 0.9 * Math.log(old.price > 0 && now.price > 0 ? now.price / old.price : 1);
  if (span >= 4) {
    if (crowd > 0.02) out.push({ id: 'crowding', label: 'Crowding easing', value: crowd, note: `fewer peasants on the plot (${(dP * 100).toFixed(1)}% in ${span} weeks) lift what each one earns` });
    if (food > 0.02) out.push({ id: 'food', label: 'Food price', value: food, note: `the staple price is up ${(dPrice * 100).toFixed(1)}% in ${span} weeks; about 90% of peasant income is grain` });
  }
  if (poolLow) out.push({ id: 'pool', label: 'Pool running out', value: 1 - P / (0.3 * P0), note: 'few peasants are left on the plot: labour turns scarce and wages must rise' });
  out.sort((a, b) => b.value - a.value);
  return out;
}

/** poolOf(env) -> { states: [...], nation: {...} } the peasant pool for the player's nation. */
function pool(env) {
  const w = env.sim.world, t = env.sim.tables, LP = labourParams(t), L = w.labour, me = env.me;
  const nat = w.states.nation, nP = LP.nP, g = stapleIdx(t), nG = w.dims.nGoods;
  const laborer = t.professions?.index?.get('hands') ?? -1;
  const states = [];
  let sumP = 0, sumP0 = 0, sumInc = 0, sumLab = 0;
  for (let s = 0; s < w.dims.nStates; s++) {
    if (nat[s] !== me || LP.co < 0) continue;
    const P = plotWorkers(w, t, s, 0), P0 = L.plotP0?.[s] ?? 0;
    const heads = w.households.heads[s * nP + LP.co] ?? 0;
    if (!(P > 0) && !(P0 > 0)) continue;
    const income = L.plotWage?.[s] ?? 0, threshold = P10.JOB_SWITCH * income;
    const wage = laborer >= 0 ? wageWeek(w, t, s, laborer) : 0;
    const price = g >= 0 ? w.markets.price[s * nG + g] : 0;
    const ch = channels(w, t, s, P, P0, { price });
    states.push({ s, id: t.states.rows[s].id, name: t.states.rows[s].name ?? t.states.rows[s].id, peasants: P, heads, P0, crowd: P0 > 0 ? P / P0 : 0,
      income, threshold, wage, gap: wage - threshold, channels: ch, quota: L.quotaHit?.[s] === 1, hasLaw: undefined });
    sumP += P; sumP0 += P0; sumInc += income * P; sumLab += wage * P;
  }
  const inc = sumP > 0 ? sumInc / sumP : 0, lab = sumP > 0 ? sumLab / sumP : 0;
  const top = states.flatMap((x) => x.channels).sort((a, b) => b.value - a.value)[0] ?? null;
  return { states, nation: { peasants: sumP, P0: sumP0, crowd: sumP0 > 0 ? sumP / sumP0 : 0, income: inc, threshold: P10.JOB_SWITCH * inc, wage: lab, channel: top } };
}

/** binding(env) -> the player's binding factor: capital, labour, or resources (DEPEASANTING s.8, s.9). */
function binding(env) {
  const w = env.sim.world, me = env.me, nat = w.states.nation;
  const unf = w.invest?.unfunded?.[me] ?? 0, cost = w.invest?.unfundedCost?.[me] ?? 0;
  let vac = 0, short = 0, loss = 0, quota = 0;
  for (const bd of w.buildings) {
    if (bd.plot || bd.closed || nat[bd.state] !== me) continue;
    if ((bd.vacWk ?? 0) >= DEP.VAC_WEEKS) vac += 1;
    if (bd.short) short += 1;
    else if ((bd.acct?.profit ?? 0) < 0 && (bd.acct?.revenue ?? 0) > 0) loss += 1;
  }
  for (let s = 0; s < w.dims.nStates; s++) if (nat[s] === me && w.labour.quotaHit?.[s]) quota += 1;
  const kind = unf > 0 ? 'capital' : vac > 0 ? 'labour' : 'resources';
  return { kind, capital: { count: unf, cost }, labour: { count: vac, quotaStates: quota }, resources: { short, loss } };
}

export function depeasant(env) {
  return { week: env.sim.world.week, ...pool(env), binding: binding(env) };
}

/** hiresOf(env, bd) -> demand from hires on the building card: staff x (wage - what a peasant spends in the market). */
export function hiresOf(env, bd) {
  const w = env.sim.world, t = env.sim.tables, LP = labourParams(t);
  if (bd.plot || LP.test || LP.co < 0 || !(bd.wage > 0)) return null;
  const n = staffNumbers(w, t, bd), cash = DEP.CASH_PI * piWeek(t, bd.state);
  const peas = plotWorkers(w, t, bd.state, 0);
  const wagePer = n.E > 0 ? wageOfStaff(w, t, bd) / n.E : 0;
  return { staff: n.E, peasantsLeft: peas, wage: wagePer, peasantSpend: cash, demand: n.E * Math.max(0, wagePer - cash) };
}
function wageOfStaff(w, t, bd) {
  const LP = labourParams(t), prof = (q) => (q < 0 ? LP.generic : q);
  const r = recipeOf(t, bd); let tot = 0, i = 0;
  for (const x of [...r.staff, ...r.upkeepStaff]) { tot += (bd.emp?.[i] ?? 0) * w.labour.wage[bd.state * LP.nP + prof(x.prof)]; i++; }
  return tot;
}

/**
 * methodExtras(env, bd, cards) -> adds equipBill, equipCost, rampMonths, breakEven to each non-current card (mutates).
 * card.unskilled (a card that saves workers: labour steps, and technique steps that need fewer hands) = the break-even
 * wage of the profession it saves most, at LOCAL prices: the weekly wage at which the card's mix and the active mix earn
 * the same with every other price and wage as now. { prof, wStar, wageNow, pays }: it pays when the wage is above wStar.
 */
export function methodExtras(env, bd, cards, rows) {
  const w = env.sim.world, t = env.sim.tables, s = bd.state, nG = w.dims.nGoods, n = w.states.nation[s];
  const row = t.buildings?.rows[t.buildings.index.get(bd.type)];
  let total = 0; const by = new Map();
  for (const o of w.buildings) {
    if (o.closed || o.plot || o.type !== bd.type || w.states.nation[o.state] !== n || !(o.capacity > 0)) continue;
    const id = recipeOf(t, o).id; total += o.capacity; by.set(id, (by.get(id) ?? 0) + o.capacity);
  }
  const cap = bd.capacity, cur = cards.find((c) => c.current);
  const recipeFor = (c) => recipeById(t, c.mix ?? c.id) ?? recipeOf(t, { type: bd.type, method: c.id });
  for (const c of cards) {
    const k = total > 0 ? (by.get(recipeFor(c).id) ?? 0) / total : 0;
    c.knowHow = k; c.rampMonths = rampMonths(k);
    if (c.current) continue;
    const bill = row ? equipBill(t, row, c.mix ?? c.id, bd.method).map((x) => ({ good: x.id, qty: x.q * cap, cost: x.q * cap * w.markets.price[s * nG + x.g] })) : [];
    c.equip = bill; c.equipCost = bill.reduce((a, x) => a + x.cost, 0);
    if (!cur) continue;
    const saved = Object.entries(c.staffDelta ?? {}).filter(([, d]) => d < -1e-9).sort((a, b) => a[1] - b[1])[0];
    if (saved) {
      const pid = t.professions.index.get(saved[0]), wU = pid === undefined ? 0 : wageWeek(w, t, s, pid);
      const rest = (x) => x.inputCost + x.upkeep + x.wages - (x.staff[saved[0]] ?? 0) * wU - x.revenue;   // costs but the unskilled wage, less revenue
      const dL = (cur.staff[saved[0]] ?? 0) - (c.staff[saved[0]] ?? 0);
      if (dL > 1e-9 && wU > 0) { const wStar = (rest(c) - rest(cur)) / dL; c.unskilled = { prof: saved[0], wStar, wageNow: wU, pays: wU >= wStar }; }
    }
    // profit at a wage level f x today's: fixed - f x wages, where fixed = revenue - inputs - upkeep (wages are the only part that moves)
    const wC = cur.wages, wM = c.wages, fixedM = c.profit + c.wages, fixedC = cur.profit + cur.wages;
    const staffC = Object.values(cur.staff).reduce((x, y) => x + y, 0), wavg = staffC > 0 ? wC / staffC : 0;
    if (Math.abs(wC - wM) < 1e-9) c.breakEven = { any: fixedM >= fixedC ? 'always' : 'never', wageNow: wavg, pays: fixedM > fixedC };
    else if (wM < wC) {   // labour-saving: it pays fewer wages, so it wins above the break-even wage f x wavg
      const f = (fixedC - fixedM) / (wC - wM);
      c.breakEven = f <= 0 ? { any: 'always', factor: f, wage: null, wageNow: wavg, pays: true } : { factor: f, wage: f * wavg, wageNow: wavg, pays: f <= 1, side: 'above' };
    } else {              // labour-using: it wins below the break-even wage
      const f = (fixedM - fixedC) / (wM - wC);
      c.breakEven = f <= 0 ? { any: 'never', factor: f, wage: null, wageNow: wavg, pays: false } : { factor: f, wage: f * wavg, wageNow: wavg, pays: f >= 1, side: 'below' };
    }
  }
}
