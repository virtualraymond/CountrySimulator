// The tech-learned pop-up (ui/kit/techunlocks.js): every grant of the tech is explained, laid out as V3's "<tech> Unlocked".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { techUnlocks, techUnlocksHtml, techLeadsTo, treeUnlocksHtml, unlockCount } from '../ui/kit/techunlocks.js';

const { tables } = await loadTables();

test('Telephone exchanges: one item per grant, the building first, methods with what they use, make and hire', () => {
  const u = techUnlocks(tables, 'T-21');
  const r = tables.techs.rows[tables.techs.index.get('T-21')];
  assert.equal(u.items.length, r.grants.length);
  assert.equal(u.items[0].kind, 'building');
  assert.match(u.items[0].title, /Electrics industry/);
  const lamps = u.items.find((i) => /Telephone production/.test(i.title));
  assert.ok(lamps.lines.some((l) => l.startsWith('Uses:')) && lamps.lines.some((l) => l.startsWith('Makes:')) && lamps.lines.some((l) => l.startsWith('Hires:')));
});

test('every tech explains every grant, and a law shows its effects', () => {
  for (const r of tables.techs.rows) assert.equal(techUnlocks(tables, r.id).items.length, (r.grants ?? []).length, r.id);
  const t = tables.techs.rows.find((r) => (r.grants ?? []).some((g) => g.kind === 'law'));
  const html = techUnlocksHtml(tables, t.id);
  assert.match(html, /law/);
  assert.equal(techUnlocks(tables, 'nope'), null);
});

test('V3 layout: era numeral, "Unlocks <method> for <building> (Production Method)", and "Leads to <tech> (Technology)" opening the tree', () => {
  const r = tables.techs.rows.find((t) => (t.grants ?? []).some((g) => g.kind === 'method') && techLeadsTo(tables, t.id).length);
  const html = techUnlocksHtml(tables, r.id);
  assert.match(html, new RegExp(`class="tu-tier">${r.tier}<`));
  assert.match(html, /Unlocks <b>[^<]+<\/b> for <b>[^<]+<\/b> \(<span class="tu-k">Production Method<\/span>\)/);
  const next = techLeadsTo(tables, r.id);
  assert.equal((html.match(/class="tu-lead"/g) ?? []).length, next.length);
  assert.ok(html.includes(`data-open="techtree" data-args="${JSON.stringify({ tech: next[0].id }).replace(/"/g, '&quot;')}"`));
});

test('every popup line hovers into the game tooltip: unlocks with their detail, later techs with what they bring', async () => {
  const { unlockTipHtml } = await import('../ui/kit/techunlocks.js');
  const r = tables.techs.rows.find((t) => (t.grants ?? []).some((g) => g.kind === 'method') && techLeadsTo(tables, t.id).length);
  const html = techUnlocksHtml(tables, r.id);
  const ids = [...html.matchAll(/data-explain="unlock:([^"]+)"/g)].map((m) => m[1]);
  assert.equal(ids.length, r.grants.length + techLeadsTo(tables, r.id).length);   // one per line
  for (const id of ids) assert.match(unlockTipHtml(tables, id) ?? '', /class="tip"/, id);
  const m = techUnlocks(tables, r.id).items.findIndex((i) => i.kind === 'method');   // lines run in display order
  assert.match(unlockTipHtml(tables, `${r.id}:${m}`), /Makes:/);
  assert.ok(!/ title="/.test(html));   // no browser title tooltips left
});

test('every method unlock explains itself, every step group (methodsteps) included', () => {
  for (const r of tables.techs.rows) for (const it of techUnlocks(tables, r.id).items.filter((i) => i.kind === 'method'))
    assert.ok(it.lines.length >= 2, `${r.id}: ${it.title}`);   // more than the "switch to it" hint
  const thresher = techUnlocks(tables, 'P-39').items[0];
  assert.match(thresher.lines.join(' '), /Uses: \+8\.7 Tools, \+4\.3 Coal.*Hires: −1\.5 Laborers/);
});

test('tree, hover and discovery count the same direct grants, including projects without building icons', () => {
  for (const r of tables.techs.rows.filter(r => r.tier !== 'retired')) {
    const n = r.grants.length;
    const side = treeUnlocksHtml(tables, r.id);
    for (const html of [side, treeUnlocksHtml(tables, r.id, true), techUnlocksHtml(tables, r.id)]) {
      assert.ok(html.includes(unlockCount(n)), r.id);
      assert.doesNotMatch(html, /undefined|\[object Object\]/, r.id);
    }
    assert.equal((side.match(/data-explain="unlock:/g) ?? []).length, n, r.id);
  }
  assert.match(treeUnlocksHtml(tables, 'P-01'), /8 unlocks.*Atmospheric engine pump.*For Coal/i);
  assert.match(treeUnlocksHtml(tables, 'P-01'), /Coal \+60% vs. Picks and shovels/);
  assert.match(treeUnlocksHtml(tables, 'P-39'), /−1.5 Laborers per level/);
  assert.match(treeUnlocksHtml(tables, 'T-29'), /data-open="laws".*banking.*5 effects if enacted/);
  assert.match(treeUnlocksHtml(tables, 'T-02'), /2 unlocks.*Canal project.*River dredging/);
  assert.match(treeUnlocksHtml(tables, 'S-PT1'), /2 unlocks.*Total Separation.*State Atheism/);
  assert.match(treeUnlocksHtml(tables, 'S-ED5'), /Method upgrade.*University/);
});

test('law choices, confirmation and research show the same named effects, including neutral laws', async () => {
  const { lawModel, groupHtml, enactDialogBody } = await import('../ui/screens/laws.js');
  const { lawEffects, effectCount } = await import('../ui/kit/laweffects.js');
  const model = lawModel(tables, { arrays: { law: new Uint8Array(16) } });
  for (const [lg, g] of model.groups.entries()) {
    const comparison = groupHtml(model, tables, lg);
    for (const step of g.steps) {
      const rows = lawEffects(step);
      const dialog = enactDialogBody(g, step, null);
      assert.equal((dialog.match(/<dt>/g) ?? []).length, rows.length, step.id);
      assert.ok(dialog.includes(effectCount(rows)) && comparison.includes(effectCount(rows)), step.id);
      // the marker may appear only on a row of a Victoria 3 effect the game does not simulate yet, and in the count
      const soon = rows.filter(r => r[2] === 'soon').length;
      assert.equal((dialog.match(/class="lw-soon"/g) ?? []).length, soon, step.id);
      assert.doesNotMatch(dialog.replace(/<small>Not yet in the game<\/small>/g, '').replace(effectCount(rows), ''), /Victoria 3|Decided|money\.md|s\.4|Not yet in the game/);
      for (const [label] of rows) assert.ok(comparison.includes(`<dt>${label}</dt>`), step.id);
    }
  }
  assert.equal(effectCount(lawEffects({id: 'patents.registry'})), 'No special effects');
  // Economic System lists every Victoria 3 effect (01_economic_system.txt), the unbuilt ones marked
  assert.match(effectCount(lawEffects({ id: 'economic_system.market_economy' })), /^7 effects · 2 not yet in the game$/);
  assert.ok(lawEffects({ id: 'economic_system.market_economy' }).some(([l, v]) => l === 'Government loan interest' && v.startsWith('−25%')));
  // every other V3-matched group lists its Victoria 3 effects too (common/laws/*.txt), live rows before unbuilt ones
  for (const id of ['tariff.moderate_10', 'poor_relief.parish_relief', 'land_reform.serfdom', 'education.board_schools', 'press.outlawed_dissent']) {
    const r = lawEffects({ id }), first = r.findIndex(x => x[2] === 'soon');
    assert.ok(first > 0 && r.slice(first).every(x => x[2] === 'soon'), id);
  }
  assert.ok(lawEffects({ id: 'press.outlawed_dissent' }).some(([l, v, s]) => l === 'Resistance to foreign leverage' && v === '+50%' && !s));
  assert.ok(lawEffects({ id: 'tariff.free_trade_0' }).some(([l, v, s]) => l === 'Resistance to foreign leverage' && v === '−25%' && !s));
  assert.match(techUnlocks(tables, 'T-29').items.find(i => i.name === 'Paper money').lines.join(' '), /Bond premium · \+1\.5/);
});
