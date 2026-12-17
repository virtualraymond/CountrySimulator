// Explain entries: buildings (P9 s.5.2 rows bprofit, buse, decay). Read-only.

import { line, info, ledger, buildingIdx } from './lines.js';
import { recipeOf, SHORT_THROUGHPUT, isWorks, DECAY_MONTH, DECAY_MONTH_WORKS, WEEKS_PER_MONTH } from '../../core/production.js';
import { listServices } from '../../core/state.js';

/** bname(t, bd) -> "Grain farm in Elelard" for titles (ids stay in links). */
const bname = (t, bd) => `${t.buildings?.rows?.[t.buildings.index.get(bd.type)]?.name ?? bd.type} in ${t.states.rows[bd.state]?.name ?? bd.state}`;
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
  return { id, title: `Profit: ${bname(sim.tables, bd)}`, icon: `b-${bd.type}`, unit: 'money', value: a.profit, sum: true, lines, links,
    spark: null, hint: 'This week.' };
}

function buse(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, b = buildingIdx(w, args), bd = w.buildings[b];
  const r = recipeOf(t, bd);
  const shortageSlots = bd.acct.shortInputs ?? [];
  const factor = bd.short ? SHORT_THROUGHPUT : 1;
  const lines = [info('run', 'Staffed run', 'gear-run', bd.run, { unit: 'pct' })];
  const links = [];
  r.inputs.forEach((x, i) => {
    const name = itemId(t, x.item);
    const hit = shortageSlots.includes(i);
    lines.push(info(`fill_${i}`, `${name} delivered${hit ? ' · +75% price at production' : ''}`,
      x.item.kind === 'good' ? `g-${name}` : 'crate', bd.inFill[i] ?? 1, { unit: 'pct' }));
    if (hit && x.item.kind === 'good') links.push(`price:${t.states.rows[bd.state].id}:${name}`);
  });
  lines.push(info('factor', 'Throughput · halved once if any input reaches +75%', 'gauge', factor, { unit: 'pct' }));
  return { id, title: `Use: ${bname(sim.tables, bd)}`, icon: 'gauge', unit: 'pct', value: bd.run * factor, sum: false, lines, links };
}

function decay(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, b = buildingIdx(w, args), bd = w.buildings[b];
  const row = t.buildings?.rows?.[t.buildings.index.get(bd.type)];
  const rate = row && isWorks(row) ? DECAY_MONTH_WORKS : DECAY_MONTH;
  let keep = 1; for (let k = 0; k < 12; k++) keep *= 1 - rate;
  const yearIdle = 1 - keep;
  return { id, title: `Wear while idle: ${bname(sim.tables, bd)}`, icon: 'timer', unit: 'qty', value: bd.decayMonth ?? 0, sum: false,
    lines: [info('capacity', 'Capacity', 'gear-run', bd.capacity), info('idle', 'Idle share (1 − run)', 'gear-idle', 1 - bd.run, { unit: 'pct' }),
      info('rate', 'Wear a month when fully idle', 'wrench', rate, { unit: 'pct' }), info('weeks', 'Weeks a month', 'timer', WEEKS_PER_MONTH),
      info('year', 'A year fully idle', 'timer', yearIdle, { unit: 'pct' })],
    links: [`buse:${bd.id}`] };
}

/**
 * output:<s>  night 3, bible s.4 Overview "Explain: … output": the State view's "output a week" (Σ building sales this
 * week in the state's money), one line per building type, largest first; past 9 types the rest is one line.
 */
function output(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables;
  const s = t.states.index?.get?.(args[0]) ?? t.states.rows.findIndex((r) => r.id === args[0]);
  if (!(s >= 0)) throw new Error(`explain output: unknown state "${args[0]}"`);
  const by = new Map();
  for (const bd of w.buildings) {
    if (bd.state !== s) continue;
    const v = bd.acct?.revenue ?? 0, k = by.get(bd.type) ?? { v: 0, n: 0 };
    k.v += v; k.n += 1; by.set(bd.type, k);
  }
  const rows = [...by.entries()].filter(([, k]) => k.v !== 0).sort((a, b) => b[1].v - a[1].v);
  const nm = (type) => t.buildings?.rows?.[t.buildings.index.get(type)]?.name ?? type;
  const total = rows.reduce((a, [, k]) => a + k.v, 0);
  const lines = rows.slice(0, 9).map(([type, k]) => line(`b:${type}`, `${nm(type)}${k.n > 1 ? ` (${k.n})` : ''}`, `b-${type}`, k.v));
  if (rows.length > 9) lines.push(line('rest', `${rows.length - 9} other building types`, 'building', rows.slice(9).reduce((a, [, k]) => a + k.v, 0)));
  return { id, title: `Output: ${t.states.rows[s].name ?? t.states.rows[s].id}`, icon: 'gdp', unit: 'money', value: total, sum: true, lines, links: [], spark: { field: 'sOutput', axis: 'S', index: s },
    hint: 'What the buildings here sold this week. Farms in subsistence farming and pops\' own work are not in it.' };
}

/** sprofit:<state> -> profit of all buildings in a state this week, building by building (night 3: the State screen's figure had no ledger). */
function sprofit(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables;
  const s = t.states.index?.get?.(args[0]) ?? t.states.rows.findIndex((r) => r.id === args[0]);
  if (!(s >= 0)) throw new Error(`explain sprofit: unknown state "${args[0]}"`);
  const rows = w.buildings.filter((bd) => bd.state === s).map((bd) => [bd, bd.acct?.profit ?? 0]).filter(([, v]) => v !== 0)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  const total = rows.reduce((a, [, v]) => a + v, 0);
  const nm = (type) => t.buildings?.rows?.[t.buildings.index.get(type)]?.name ?? type;
  const lines = rows.slice(0, 10).map(([bd, v]) => line(`b:${bd.id}`, nm(bd.type), `b-${bd.type}`, v, { link: `bprofit:${bd.id}` }));
  if (rows.length > 10) lines.push(line('rest', `${rows.length - 10} other buildings`, 'building', rows.slice(10).reduce((a, [, v]) => a + v, 0)));
  return { id, title: `Building profit: ${t.states.rows[s].name ?? t.states.rows[s].id}`, icon: 'coin', unit: 'money', value: total, sum: true, lines,
    links: [`output:${t.states.rows[s].id}`], hint: 'Sales less wages, inputs, upkeep and the rest, this week. Each building opens its own ledger.' };
}

export const EXPLAIN = { bprofit, buse, decay, output, sprofit };
void ledger;
