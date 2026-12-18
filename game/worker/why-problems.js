// The player's standing problems (docs/ledger/design/ui.md Why? trail): hungry states, goods with empty shelves, buildings losing money,
// each with its Why? trail and the orders that act on its cause. Read-only on the world.
//
//   problems(env) -> { week, groups: [{ id: 'hunger' | 'shelves' | 'losses', rows: [row], more }] }   (player's nation only)
//   row = { key, icon, title, text, size, unit, sizeLabel, ref, trail, acts, open }
//     trail = whyTrail(env, ref); acts = levers (worker/famine.js shape); open = { screen, args } | null
//   rows are sorted by size, largest first; at most MAX_ROWS a group, `more` = how many were cut; empty groups are left out.
import { whyTrail } from './why.js';
import { famineTriage } from './famine.js';
import { stapleGood, labourParams } from '../core/labour/params.js';

const MAX_ROWS = 6;
const typeName = (t, type) => t.buildings?.rows?.[t.buildings.index.get(type)]?.name ?? type;

function hunger(env) {
  return famineTriage(env).map((x) => ({ key: `fed:${x.state}`, size: x.hungry, make: () => {
    const ref = x.good ? `explain:price:${x.state}:${x.good}` : `explain:fed:${x.state}`, trail = whyTrail(env, ref);   // the chain follows the good the triage names
    return { key: `fed:${x.state}`, icon: 'basket', title: `${x.name}: hungry`, text: x.text ?? null, size: x.hungry, unit: 'heads', sizeLabel: 'hungry', ref, trail,
      acts: [x.best, ...(x.also ?? []).slice(0, 2)].filter(Boolean), open: { screen: 'population', args: { tab: 'famine' } } };
  } }));
}

function shelves(env, hungryStates) {
  const { sim, me } = env, w = sim.world, t = sim.tables, M = w.markets, nG = w.dims.nGoods;
  if (!M?.band) return [];
  let staple = -1;
  try { const LP = labourParams(t); staple = stapleGood(t, LP); } catch { staple = -1; }
  const byGood = new Map();
  for (let s = 0; s < w.dims.nStates; s++) {
    if (w.states.nation[s] !== me) continue;
    for (let g = 0; g < nG; g++) {
      const i = s * nG + g;
      if (!(M.band[i] > 0) || !(M.demand?.[i] > 0)) continue;
      if (g === staple && hungryStates.has(s)) continue;
      const v = M.demand[i] * (1 - (M.fill?.[i] ?? 0)) * M.price[i];
      if (!(v > 0)) continue;
      const k = byGood.get(g) ?? { g, size: 0, states: [], worst: s, worstV: -1 };
      k.size += v; k.states.push(s);
      if (v > k.worstV) { k.worstV = v; k.worst = s; }
      byGood.set(g, k);
    }
  }
  return [...byGood.values()].map((k) => ({ key: `shelves:${t.goods.rows[k.g].id}`, size: k.size, make: () => {
    const gId = t.goods.rows[k.g].id, gName = t.goods.rows[k.g].name ?? gId;
    const ref = `explain:price:${t.states.rows[k.worst].id}:${gId}`, trail = whyTrail(env, ref);
    const where = k.states.length === 1 ? t.states.rows[k.states[0]].name ?? t.states.rows[k.states[0]].id : `${k.states.length} states`;
    return { key: `shelves:${gId}`, icon: `g-${gId}`, title: `${gName} short in ${where}`, text: null, size: k.size, unit: 'money', sizeLabel: 'of orders unfilled a week', ref, trail,
      acts: trail.acts ?? [], open: { screen: 'market', args: { good: gId } } };
  } }));
}

function losses(env) {
  const { sim, me } = env, w = sim.world, t = sim.tables;
  const by = new Map();
  for (const bd of w.buildings) {
    if (bd.plot || bd.closed || bd.mothballed || !(bd.capacity > 0) || w.states.nation[bd.state] !== me) continue;
    const k = by.get(bd.type) ?? { type: bd.type, n: 0, losers: 0, loss: 0, worst: null };
    k.n += 1;
    const p = bd.acct?.profit ?? 0;
    if (p < 0) { k.losers += 1; k.loss -= p; if (!k.worst || p < k.worst.acct.profit) k.worst = bd; }
    by.set(bd.type, k);
  }
  return [...by.values()].filter((k) => k.losers > 0).map((k) => ({ key: `loss:${k.type}`, size: k.loss, make: () => {
    const name = typeName(t, k.type), bd = k.worst, ref = `explain:bprofit:${bd.id}`, trail = whyTrail(env, ref);
    const st = t.states.rows[bd.state];
    return { key: `loss:${k.type}`, icon: `b-${k.type}`, title: `${name}: ${k.losers} of ${k.n} lose money`, text: `Largest loss: ${name} in ${st.name ?? st.id}`, size: k.loss, unit: 'money',
      sizeLabel: 'lost a week', ref, trail, acts: trail.acts ?? [], open: { screen: 'building', args: { building: bd.id } } };
  } }));
}

/** problems(env) -> { week, groups } for the player's nation. */
export function problems(env) {
  const w = env.sim.world, week = w.week;
  if (!Number.isInteger(env.me) || env.me < 0) return { week, groups: [] };
  const hungerRows = hunger(env);
  const hungryStates = new Set(hungerRows.map((r) => env.sim.tables.states.index.get(r.key.slice(4))));
  const groups = [['hunger', hungerRows], ['shelves', shelves(env, hungryStates)], ['losses', losses(env)]]
    .map(([id, rows]) => { rows.sort((a, b) => b.size - a.size); return { id, rows: rows.slice(0, MAX_ROWS).map((r) => r.make()), more: Math.max(0, rows.length - MAX_ROWS) }; })
    .filter((g) => g.rows.length);
  return { week, groups };
}
