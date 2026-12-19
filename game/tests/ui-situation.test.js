// Current Situation (V3 alert popover, ui/screens/situation.js): sections by kind, one row per state, rows open their screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { situationHtml, situationGroups, markText, titleHtml, TITLES } from '../ui/screens/situation.js';
import { alertInfo, ALERTS, names } from '../ui/screens/alerts.js';

const tables = { states: { rows: [{ id: 'kuban', name: 'Kuban' }, { id: 'crimea', name: 'Crimea' }] }, nations: { rows: [{ id: 'ru', name: 'Russia' }] } };
const mk = (a, index) => { const r = { ...a, index }; r.info = alertInfo(r, names(tables)); return r; };

test('one section per kind, one row per state (latest wins), red before amber', () => {
  const list = [
    mk({ kind: 'strike', state: 'kuban' }, 0),
    mk({ kind: 'famine', state: 'kuban', starving: 0.4, severe: 0.1 }, 1),
    mk({ kind: 'famine', state: 'crimea', starving: 0.5, severe: 0.2 }, 2),
    mk({ kind: 'famine', state: 'kuban', starving: 0.45, severe: 0.12 }, 3),
  ];
  const g = situationGroups(list);
  assert.deepEqual(g.map((x) => x.kind), ['famine', 'strike']);
  assert.equal(g[0].rows.length, 2); assert.equal(g[0].rows[0].index, 3);   // Kuban's newer alert replaces its older one
  const html = situationHtml(list, { tables });
  assert.match(html, /class="cs-g" data-sev="red" data-kind="famine"/);
  assert.match(html, /<b class="cs-n tn-red">2<\/b>/);
  assert.match(html, /data-open="population"/);                              // a famine row opens Food Security
  assert.match(html, /data-cs-x/);                                           // each row can be dismissed
  assert.match(html, /<span class="cs-p">Kuban<\/span>/);
});

test('folded sections hide their rows; empty says so', () => {
  const list = [mk({ kind: 'strike', state: 'kuban' }, 0)];
  assert.match(situationHtml(list, { tables, folded: new Set(['strike']) }), /class="cs-g folded"/);
  assert.match(situationHtml([], {}), /Nothing needs you/);
});

test('text marks places gold, concepts orange, figures bright; titles mark their concept', () => {
  const h = markText('Famine in Kuban: 40% starving', ['Kuban']);
  assert.equal(h, '<span class="cs-c">Famine</span> in <span class="cs-p">Kuban</span>: <span class="cs-n">40%</span> <span class="cs-c">starving</span>');
  assert.equal(titleHtml('unemployment'), 'High <span class="cs-c">Unemployment</span>');
  for (const k of Object.keys(ALERTS)) if (ALERTS[k].bar) assert.ok(TITLES[k], `title for ${k}`);
});
