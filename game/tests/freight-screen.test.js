// Freight screen (17 Dec 2026): own states' freight shortfalls, worst first, with Build buttons; legs over capacity.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freightModel, freightHtml } from '../ui/screens/freight.js';
import { vpState } from '../ui/kit/vpanel.js';

const need = (o) => ({ state: 's', name: 'S', kind: 'port', word: 'Port full', build: 'port', buildName: 'Port', goods: 10, short: 10, levels: 2, want: 2, coming: 0, blocked: 0, room: 5, idle: 0, ...o });

test('freight screen: own states only, worst first, Build N / +1, no room and enough coming shown without a button', () => {
  const reply = { states: [
    { needs: [need({ state: 'a', name: 'Aa', goods: 50, levels: 3 })] },
    { needs: [need({ state: 'b', name: 'Bb', goods: 400, kind: 'haulage', word: 'Haulage short', build: 'wagonyard', buildName: 'Wagon yard', levels: 0, coming: 4 })] },
    { needs: [need({ state: 'c', name: 'Cc', goods: 999 })] },
    { needs: [need({ state: 'd', name: 'Dd', goods: 20, levels: 0, blocked: 6, room: 0 })] },
  ], legs: [{ from: 0, to: 2, used: 30, modes: ['river'] }] };
  const m = freightModel(reply, 0, [0, 0, 1, 0]);
  assert.deepEqual(m.rows.map((r) => r.state), ['b', 'a', 'd']);
  assert.equal(m.other, 999);
  assert.equal(m.totals.all, 470);
  assert.equal(m.legs.length, 1);
  const tables = { states: { rows: [{ id: 'a', name: 'Aa' }, { id: 'b', name: 'Bb' }, { id: 'c', name: 'Cc' }, { id: 'd', name: 'Dd' }] } };
  const shut = freightHtml(m, tables, vpState('bottlenecks'));   // Build N sits on the folded row itself
  assert.match(shut, /data-build-direct="\{&quot;type&quot;:&quot;port&quot;,&quot;state&quot;:&quot;a&quot;,&quot;size&quot;:3\}"/);
  const st = vpState('bottlenecks');   // the fold adds Build 1 only and the reason when there is no button
  for (const r of m.rows) st.open.add(`${r.state}:${r.kind}`);
  const html = freightHtml(m, tables, st) + freightHtml(m, tables, Object.assign(vpState('routes'), { open: new Set(['leg:0:2']) }));
  assert.match(html, /data-build-direct="\{&quot;type&quot;:&quot;port&quot;,&quot;state&quot;:&quot;a&quot;,&quot;size&quot;:3\}"/);
  assert.match(html, /Build 1 only/);
  assert.match(html, /enough coming/);
  assert.match(html, /no room/);
  assert.match(html, /Build railway/);
});
