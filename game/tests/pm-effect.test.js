// Every production method lists its effect in the method dropdowns (bmodel pmEffect, bpage effectHtml): a technique its goods
// and jobs, any other option what it changes over the group's base option. Raymond 18 Dec 2026: Horse machinery listed nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { pmEffect, pmOptions, methodRows } from '../ui/screens/bmodel.js';
import { effectHtml } from '../ui/screens/bpage.js';
import { stepsOf } from '../core/pm.js';

const G = (p) => new URL(`../${p}`, import.meta.url);
const { tables } = await loadTables([G('data/tables/'), G('data/aurelith/')]);

test('Steam threshers list their tools and coal and the hands they save', () => {
  const mix = methodRows(tables, 'farm')[0].id, e = pmEffect(tables, mix, 'farm.harvesting_process.steam_powered_thresher_machines', 'harvesting_process');
  assert.ok(e.inputs.some((x) => x.good === 'tools' && x.qty > 0) && e.inputs.some((x) => x.good === 'coal' && x.qty > 0));
  assert.ok(e.staff.some((x) => x.prof === 'hands' && x.qty < 0));
  const html = effectHtml(tables, e, true);
  assert.match(html, /uses/); assert.match(html, /−1\.5k/);
});

test('every method option of every building type lists an effect', () => {
  const bare = [];
  for (const type of new Set(tables.methods.rows.map((r) => r.building))) {
    const techs = methodRows(tables, type);
    if (!techs.length) continue;
    const mix = techs[0].id;
    for (const g of ['technique', ...[...new Set(tables.methodsteps.rows.filter((r) => r.building === type && r.groupOrder != null).map((r) => r.group))]]) {
      const opts = g === 'technique' ? techs : stepsOf(tables, type, g);
      if (g !== 'technique' && opts.length < 2) continue;
      for (const o of pmOptions(tables, type, g)) {
        if (g !== 'technique' && o.id === opts[0].id) continue;   // the base option changes nothing by definition
        const e = pmEffect(tables, mix, o.id, g);
        if (!e.inputs.length && !e.outputs.length && !e.staff.length) bare.push(`${type} ${g} ${o.id}`);
      }
    }
  }
  assert.deepEqual(bare, []);
});
