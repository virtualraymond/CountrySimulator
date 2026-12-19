// The tech-learned pop-up (ui/kit/techunlocks.js): every grant of the tech is explained, laid out as V3's "<tech> Unlocked".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { techUnlocks, techUnlocksHtml, techLeadsTo } from '../ui/kit/techunlocks.js';

const { tables } = await loadTables();

test('Telephone exchanges: one item per grant, the building first, methods with what they use, make and hire', () => {
  const u = techUnlocks(tables, 'T-21');
  const r = tables.techs.rows[tables.techs.index.get('T-21')];
  assert.equal(u.items.length, r.grants.length);
  assert.equal(u.items[0].kind, 'building');
  assert.match(u.items[0].title, /Electrics industry/);
  const lamps = u.items.find((i) => /Telephones/.test(i.title));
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
