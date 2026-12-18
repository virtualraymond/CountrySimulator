// The tech-learned pop-up (ui/kit/techunlocks.js): every grant of the tech is explained.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { techUnlocks, techUnlocksHtml } from '../ui/kit/techunlocks.js';

const { tables } = await loadTables();

test('Dynamo: one item per grant, the building first, methods with what they use, make and hire', () => {
  const u = techUnlocks(tables, 'P-04');
  const r = tables.techs.rows[tables.techs.index.get('P-04')];
  assert.equal(u.items.length, r.grants.length);
  assert.equal(u.items[0].kind, 'building');
  assert.match(u.items[0].title, /Electrical works/);
  const lamps = u.items.find((i) => /Lamps and wire/.test(i.title));
  assert.ok(lamps.lines.some((l) => l.startsWith('Uses:')) && lamps.lines.some((l) => l.startsWith('Makes:')) && lamps.lines.some((l) => l.startsWith('Hires:')));
});

test('every tech explains every grant, and a law shows its effects', () => {
  for (const r of tables.techs.rows) assert.equal(techUnlocks(tables, r.id).items.length, (r.grants ?? []).length, r.id);
  const t = tables.techs.rows.find((r) => (r.grants ?? []).some((g) => g.kind === 'law'));
  const html = techUnlocksHtml(tables, t.id);
  assert.match(html, /law/);
  assert.equal(techUnlocks(tables, 'nope'), null);
});
