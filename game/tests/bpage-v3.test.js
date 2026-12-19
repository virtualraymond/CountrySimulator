// Building page in Victoria 3's layout: Owners on the Information tab (bar by share, Owner / Levels Owned / Dividends),
// Vacancies per profession or "Building Is Fully Employed", the employment and cash bars, and the coin-stack price mark.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ownersHtml, vacanciesHtml, barsHtml, coinStack, TABS } from '../ui/screens/bpage.js';

const store = { snap: { arrays: { bCash: [120], bDebt: [0] } }, static: { nationColour: ['#aa3333', '#3355aa'], ids: { nations: ['rus', 'gbr'] } } };
const tables = { nations: { rows: [{ id: 'rus', name: 'Russia' }, { id: 'gbr', name: 'Britain' }] } };
const site = { i: 0, type: 'food_industry' };

test('owners show each share with its nation, levels owned and last dividend, in its nation colour', () => {
  const rec = { shares: [{ kind: 'state', nation: 0, lv: 2, pct: 0.8, div: 1700 }, { kind: 'owners', nation: 1, lv: 0.5, pct: 0.2, div: 0 }], nudges: null };
  const html = ownersHtml(rec, site, store, tables, 0);
  assert.match(html, /Levels Owned/); assert.match(html, /Dividends/);
  assert.match(html, /--oc:#aa3333/); assert.match(html, /--oc:#3355aa/);
  assert.match(html, /width:80\.0%/);
  assert.ok(!/\b(NaN|undefined)\b/.test(html.replace(/<[^>]*>/g, ' ')));
});

test('Owners is part of Information, not its own tab', () => {
  assert.ok(!TABS.some(([k]) => k === 'owners'));
});

test('vacancies list the professions short of staff, each opening where its unemployed are; else fully employed', () => {
  const short = vacanciesHtml({ workforce: [{ prof: 'clerk', name: 'Clerks', employed: 0.5, need: 1, wage: 3 }, { prof: 'lab', name: 'Labourers', employed: 2, need: 2, wage: 1 }] });
  assert.match(short, /Clerks/); assert.doesNotMatch(short, /Labourers/); assert.match(short, /data-open="workforce"/);
  assert.match(vacanciesHtml({ workforce: [{ prof: 'lab', name: 'Labourers', employed: 2, need: 2, wage: 1 }] }), /Building Is Fully Employed/);
  assert.equal(vacanciesHtml(null), '');
});

test('bars fill by jobs filled and by the cash reserve; the coin stack grows with the price', () => {
  const b = barsHtml({ emp: 5, need: 10 }, null, 50, 0.25);
  assert.match(b, /width:50\.0%/); assert.match(b, /width:25\.0%/);
  assert.ok(coinStack('dear').split('<i>').length > coinStack('cheap').split('<i>').length);
});
