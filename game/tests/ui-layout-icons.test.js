import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { icon, iconTier, loadArt } from '../ui/kit/icons.js';
import { stepIconId } from '../ui/screens/bmodel.js';
import { checkClipped } from '../ui/selfcheck.js';
import { scaleFor } from '../ui/kit/scale.js';

test('a tall preview leaves room for both the clock and national statistics', () => {
  assert.equal(scaleFor(900, 1440), 1);
  assert.equal(scaleFor(1800, 2880), 2);
  assert.ok(1452 / scaleFor(1836, 1452) >= 1439);
  assert.equal(scaleFor(1224, 968), 0.8);
});

test('a phone on its side keeps the top bar on one row', () => {
  for (const [w, h] of [[932, 430], [852, 393], [811, 360], [780, 360]]) assert.ok(w / scaleFor(h, w) >= 1109, `${w}x${h}`);   // iPhone Pro Max, Pro, in-app viewer
  assert.equal(scaleFor(430, 932), 0.8);
  assert.equal(scaleFor(932, 430), 0.7);   // portrait: never below SCALE_FIT (the page asks to turn the phone)
});

test('a 4K screen gets a bigger UI, and the interface size grows it down to the compact top bar', () => {
  assert.ok(scaleFor(1290, 2560) >= 1.65);   // 4K at 150% Windows scaling (was 1.43)
  assert.equal(scaleFor(1290, 2560, 1.6), Math.round(2560 / 1110 * 1000) / 1000);   // capped by the 1,110-px top bar (strip + notifications + compact clock)
  assert.ok(scaleFor(2000, 3840, 1.2) > scaleFor(2000, 3840));
  assert.equal(scaleFor(900, 1440, 0.8), 0.8);
});

test('screen checks catch a cut-off label even when the list scrolls vertically', (t) => {
  const style = globalThis.getComputedStyle;
  globalThis.getComputedStyle = el => el;
  t.after(() => { if (style) globalThis.getComputedStyle = style; else delete globalThis.getComputedStyle; });
  const row = { tagName: 'SPAN', className: 'name', textContent: 'Cotton plantation',
    clientWidth: 80, scrollWidth: 94, clientHeight: 20, scrollHeight: 40,
    overflowX: 'hidden', overflowY: 'auto', closest: () => null };
  const root = { querySelectorAll: () => [row] };
  assert.deepEqual(checkClipped(root), ['span.name']);
  row.scrollWidth = row.clientWidth;
  assert.deepEqual(checkClipped(root), []);
  row.overflowY = 'clip';
  assert.deepEqual(checkClipped(root), ['span.name']);
  row.closest = selector => selector === '.sr';
  assert.deepEqual(checkClipped(root), []);
});

test('all goods, services, buildings and people have usable icons', async (t) => {
  const read = url => JSON.parse(readFileSync(url, 'utf8'));
  const manifest = new URL('../art/manifest.json', import.meta.url);
  t.mock.method(globalThis, 'fetch', async url => ({ ok: true, json: () => read(url) }));
  await loadArt(manifest);
  const prefixes = { goods: 'g', services: 'g', buildings: 'b', professions: 'pf', interest_groups: 'ig' };
  for (const [table, prefix] of Object.entries(prefixes)) {
    const data = read(new URL('../data/tables/' + table + '.json', import.meta.url));
    for (const { id } of data.rows) {
      const key = prefix + '-' + id;
      assert.ok(['art', 'svg'].includes(iconTier(key)), key);
      const html = icon(key);
      assert.doesNotMatch(html, /undefined|ic-missing/, key);
      for (const [, file] of html.matchAll(/(file:[^" ,]+)/g)) {
        assert.ok(existsSync(new URL(file)), file);
      }
    }
  }
});

test('dedicated paintings reach every building and only active luxury options', async (t) => {
  const rows = table => JSON.parse(readFileSync(new URL('../data/tables/' + table + '.json', import.meta.url))).rows;
  const types = rows('buildings').map(row => row.id);
  const images = [...types, 'garment_luxury', 'furniture_luxury'].map(type => ({
    id: `bi-${type}`, files: [{ use: 'icon', width: 48, file: `bi-${type}-48.webp` }],
  }));
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: () => ({ images }) }));
  await loadArt(new URL('../art/manifest.json', import.meta.url));
  for (const type of types) assert.ok(icon(`b-${type}`).includes(`bi-${type}-48.webp`), type);
  for (const row of rows('methodsteps').filter(r => r.group === 'luxury')) {
    const painting = `bi-${row.building}_luxury`;
    assert.equal(stepIconId(row, row.group) === painting, row.step > 0 && ['garment', 'furniture'].includes(row.building), row.id);
  }
});
