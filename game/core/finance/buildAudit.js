import { baseOf } from '../state.js';
import { CEILING, isShortage } from '../market/shortage.js';

// The player retains one planning pass even when disk logging is off. Never put audit data in saves, snapshots, the reason ring or the simulation hash.
const buffers = new WeakMap();
const lastPlan = new WeakMap();
export function ownerPlan(world, n) {
  const plan = lastPlan.get(world);
  return plan?.nation === n ? plan : null;
}
export function stopWatchingBuilds(world) { buffers.delete(world); }
export function watchBuilds(world) {
  const rows = [];
  buffers.set(world, rows);
  return rows;
}

export function buildAudit({ world, tables }, n, source) {
  const preview = source === 'preview';
  const rows = preview ? null : buffers.get(world);
  const player = source === 'owners' && world.setup?.player === n;
  if (!rows && !player && !preview) return null;
  const ranking = player || preview ? [] : null;
  const state = s => tables.states.rows[s].id;
  const row = { n: tables.nations.rows[n].id, source, caps: [], excluded: [], decisions: [] };
  const local = new Map(), matches = new Map(), forecasts = new Map();
  const outputs = r => (r?.outputs ?? []).filter(o => o.item.kind === 'good' && o.perCap > 0).map(o => o.item.idx);
  function scan(h) {
    for (let s = 0; s < world.dims.nStates; s++) {
      if (world.states.nation[s] !== h) continue;
      const goods = new Map();
      for (let g = 0; g < world.dims.nGoods; g++) {
        const i = s * world.dims.nGoods + g, base = baseOf(world, tables, s, g), price = world.markets.price[i];
        if (!(base > 0 && price >= CEILING * base * (1 - 1e-9))) continue;
        const good = tables.goods.rows[g].id;
        goods.set(g, good);
        row.caps.push({ state: state(s), good, rationed: isShortage(world.markets.band?.[i]) });
      }
      if (goods.size) local.set(s, goods);
    }
  }
  scan(n);
  return {
    scan,
    inspect(s, type, recipe, c, reason, possible, forecast) {
      if (c) forecasts.set(c, { method: recipe.id, ...forecast });
      const goods = local.get(s);
      if (!goods) return;
      const active = new Set(outputs(recipe));
      const hits = [...active].filter(g => goods.has(g)).map(g => goods.get(g));
      if (c && hits.length) matches.set(c, { goods: hits, changes: [] });
      for (const g of possible(type)) {
        if (!goods.has(g) || (c && active.has(g))) continue;
        row.excluded.push({ state: state(s), type, good: goods.get(g), why: reason ?? 'different_output_method' });
      }
    },
    utilisation(c, run) { forecasts.get(c).run = run; },
    changed(c, before) {
      if (matches.has(c) && before !== c.perUnit.ret)
        matches.get(c).changes.push({ after: row.decisions.length, before, ret: c.perUnit.ret });
    },
    record(c, why, extra = {}, selected = false) {
      const hit = matches.get(c);
      if (ranking) {
        const { exp, cost, ret, T, hurdle } = c.perUnit;
        ranking.push({ funding: c.funding, priority: c.priority, state: state(c.state), type: c.type, leg: c.leg, exp, cost, ret, T, hurdle,
          goods: hit?.goods ?? [], why, selected, prior: hit?.changes[0]?.before });
      }
      if (!rows || (!selected && !hit)) return;
      const { ret, raw, exp, cost, T, hurdle, rev, bal } = c.perUnit;
      const p = c.place;
      row.decisions.push({ state: state(c.state), type: c.type, ...forecasts.get(c), leg: c.leg,
        why, selected, funding: c.funding, priority: c.priority, ...hit, ret, raw, exp, cost, T, hurdle, rev, bal, localReturn: p?.own?.ret,
        ...(why === 'no_staff' ? { staff: { ...p?.staff } } : {}),
        ...extra });
    },
    switch(it, why) {
      if (!rows) return;
      const b = world.buildings[it.b];
      row.decisions.push({ state: state(b.state), type: b.type, method: it.alt.id, why, cost: it.equipVal, gain: it.gain, ret: it.ret });
    },
    finish(why) {
      if (preview) return { week: world.week, why, ranking, excluded: row.excluded, preview };
      if (ranking) lastPlan.set(world, { nation: n, week: world.week, why, ranking, excluded: row.excluded });
      if (!rows || (!row.caps.length && !row.decisions.length)) return;
      const covered = new Set(row.excluded.map(x => x.state + '/' + x.good));
      for (const d of row.decisions) for (const g of d.goods ?? []) covered.add(d.state + '/' + g);
      for (const cap of row.caps) if (!covered.has(cap.state + '/' + cap.good)) cap.why = why ?? 'no_matching_building';
      rows.push({ ...row, why });
    },
  };
}
