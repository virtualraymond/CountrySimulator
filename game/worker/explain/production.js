// Explain entries: buildings (P9 s.5.2 rows bprofit, buse, decay). Read-only.

import { line, info, ledger, buildingIdx } from './lines.js';
import { recipeOf, inputFactor, isWorks, DECAY_MONTH, DECAY_MONTH_WORKS, WEEKS_PER_MONTH } from '../../core/production.js';
import { listServices } from '../../core/state.js';

const itemId = (t, it) => (it.kind === 'good' ? t.goods.rows[it.idx].id : listServices(t)[it.idx].id);

function bprofit(env, args, id) {
  const { sim } = env, w = sim.world, b = buildingIdx(w, args), bd = w.buildings[b], a = bd.acct;
  const lines = ledger(a.profit, [
    line('revenue', 'Sales', 'coin', a.revenue ?? 0),
    line('wages', 'Wages', 'worker', -(a.wages ?? 0)),
    line('inputs', 'Inputs', 'crate', -(a.inputs ?? 0)),
    line('upkeep', 'Upkeep', 'wrench', -(a.upkeep ?? 0)),
  ], { key: 'other', label: 'Other (interest, taxes, covers)', icon: 'coin' });
  const r = recipeOf(sim.tables, bd), s = bd.state;
  const links = r.inputs.filter((x) => x.item.kind === 'good').map((x) => `price:${sim.tables.states.rows[s].id}:${itemId(sim.tables, x.item)}`);
  return { id, title: `Profit: ${bd.id}`, icon: `b-${bd.type}`, unit: 'money', value: a.profit, sum: true, lines, links,
    spark: null, hint: 'This week.' };
}

function buse(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, b = buildingIdx(w, args), bd = w.buildings[b];
  const r = recipeOf(t, bd), f = inputFactor(bd, r);
  const lines = [info('run', 'Planned run', 'gear-run', bd.run, { unit: 'pct' })];
  r.inputs.forEach((x, i) => lines.push(info(`fill_${i}`, `Input ${itemId(t, x.item)} filled`, x.item.kind === 'good' ? `g-${itemId(t, x.item)}` : 'crate',
    bd.inFill[i] ?? 1, { unit: 'pct', share: x.costShare })));
  lines.push(info('factor', 'Input factor (cost-weighted fills)', 'gauge', f.factor, { unit: 'pct' }));
  const worst = f.worst >= 0 ? r.inputs[f.worst] : null;
  return { id, title: `Use: ${bd.id}`, icon: 'gauge', unit: 'pct', value: bd.run * f.factor, sum: false, lines,
    links: worst && worst.item.kind === 'good' ? [`price:${t.states.rows[bd.state].id}:${itemId(t, worst.item)}`] : [] };
}

function decay(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, b = buildingIdx(w, args), bd = w.buildings[b];
  const row = t.buildings?.rows?.[t.buildings.index.get(bd.type)];
  const rate = row && isWorks(row) ? DECAY_MONTH_WORKS : DECAY_MONTH;
  let keep = 1; for (let k = 0; k < 12; k++) keep *= 1 - rate;
  const yearIdle = 1 - keep;
  return { id, title: `Wear while idle: ${bd.id}`, icon: 'timer', unit: 'qty', value: bd.decayMonth ?? 0, sum: false,
    lines: [info('capacity', 'Capacity', 'gear-run', bd.capacity), info('idle', 'Idle share (1 − run)', 'gear-idle', 1 - bd.run, { unit: 'pct' }),
      info('rate', 'Wear a month when fully idle', 'wrench', rate, { unit: 'pct' }), info('weeks', 'Weeks a month', 'timer', WEEKS_PER_MONTH),
      info('year', 'A year fully idle', 'timer', yearIdle, { unit: 'pct' })],
    links: [`buse:${bd.id}`] };
}

export const EXPLAIN = { bprofit, buse, decay };
void ledger;
