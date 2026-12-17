import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { goodFacts, goodCardHtml } from '../ui/screens/goodcard.js';

const tables = Object.fromEntries(['goods', 'methods', 'buildings'].map(name =>
  [name, JSON.parse(readFileSync(new URL('../data/tables/' + name + '.json', import.meta.url)))]));
function setup(week, gid, count) {
  const buildings = Array.from({length: count}, (_, i) => ({ id: 'farm' + i, state: 0, type: 'farm', method: 'farm.open_fields' }));
  buildings.push({ id: 'foreign', state: 1, type: 'farm', method: 'farm.open_fields' });
  const store = {
    static: { ids: { states: ['here','away'], goods: [gid] }, stateNation: [0,1] },
    lists: { buildings },
    snap: { week, arrays: { bMade: buildings.map(() => week ? 17 : 0), made: [count * 17 * week, 100], used: [0,0] } },
  };
  const facts = goodFacts(store, tables, 0, gid);
  const html = goodCardHtml({ row: { gid, name: gid }, model: {}, tables, facts });
  return { facts, html, args: Array.from(html.matchAll(/data-args="([^"]+)"/g), m => JSON.parse(m[1].replaceAll('&quot;', '"'))) };
}
test('opening grain shows five installed sites with comparison and independent plans', () => {
  const { facts, html, args } = setup(0, 'grain', 5);
  assert.equal(facts.output.find(g => g.type === 'farm').sites.length, 5);
  assert.match(html, /No weekly activity/);
  assert.ok(args.some(a => a.type === 'farm' && a.plan === false && a.role === 'output'));
  assert.ok(args.some(a => a.type === 'farm' && a.plan && a.state === 'here'));
  assert.ok(args.some(a => a.type === 'farm' && a.plan && !a.state));
  assert.ok(args.some(a => a.good === 'grain' && a.role === 'input'));
});
test('all domestic operations stay reachable past the eighth row', () => {
  const { facts, args } = setup(1, 'grain', 13);
  assert.equal(facts.output.find(g => g.type === 'farm').amount, 221);
  assert.equal(args.filter(a => a.building && a.role === 'output').length, 13);
  assert.ok(args.some(a => a.building === 'farm12' && a.good === 'grain'));
  assert.ok(!args.some(a => a.building === 'foreign'));
});
test('unbuilt producer types remain plannable for industrial goods', () => {
  const { args } = setup(1, 'tools', 0);
  assert.ok(args.some(a => a.type === 'toolworks' && a.plan && a.good === 'tools' && a.role === 'output'));
});
