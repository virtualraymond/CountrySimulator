// Price triage reader: covariance decomposition and report on synthetic logs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse, swingOf, decompose, report } from '../tools/price-triage-read.mjs';

const mk = (w, s, g, p, buys, sells, extra = {}) => ({ t: 'mkt', w, s, g, p, p0: p, base: 1, band: 0,
  buy: Object.values(buys).reduce((a, b) => a + b, 0), sell: Object.values(sells).reduce((a, b) => a + b, 0), rat: false, buys, sells, got: {}, ...extra });
const build = (fn) => { const L = [{ t: 'meta', weeks: 52, seed: '1', switches: { a: 1 }, states: ['s1'], goods: ['grain'] }]; for (let w = 1; w <= 52; w++) L.push(...fn(w)); return L; };
const write = (lines) => { const f = path.join(os.tmpdir(), `pt-${process.pid}-${Math.random()}.jsonl`); fs.writeFileSync(f, lines.map((x) => JSON.stringify(x)).join('\n')); return f; };

const load = (lines) => parse(fs.readFileSync(write(lines), 'utf8'));

test('alternating trd sells attribute to trd', () => {
  const log = load(build((w) => [mk(w, 's1', 'grain', w % 2 ? 1 : 2, { hh: 10 }, { bld: 5, trd: w % 2 ? 0 : 20 })]));
  const rows = log.mkt.get('s1:grain');
  const d = decompose(rows);
  assert.equal(d.top[0][0], 'trd');
  assert.ok(d.shares.trd > 0.99);
  assert.ok(Math.abs(Object.values(d.shares).reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.ok(Math.abs(swingOf(rows).swing - Math.log(2)) < 1e-9);
});

test('alternating building inputs attribute to in, and report names movers', () => {
  const lines = build((w) => [
    mk(w, 's1', 'grain', w % 2 ? 1 : 1.5, { hh: 10, in: w % 2 ? 0 : 30 }, { bld: 12 }),
    { t: 'bld', w, b: 'b1', id: 'b1', type: 'mill', s: 's1', m: 'x', run: 1, cap: 1, made: {}, sold: {}, in: { grain: [w % 2 ? 0 : 30, 10, 1] }, cash: 0 },
    { t: 'pol', w, strikes: w === 30 ? ['s1'] : [], mods: 0 },
  ]);
  const log = load(lines);
  const d = decompose(log.mkt.get('s1:grain'));
  assert.equal(d.top[0][0], 'in');
  assert.ok(d.shares.in > 0.99);
  const out = report(log, { from: 26, to: 52, top: 3 });
  assert.match(out, /s1:grain/);
  assert.match(out, /bld b1/);
  assert.match(out, /strikes in s1 at weeks 30/);
});

test('flat market has no swing and no cause', () => {
  const rows = load(build((w) => [mk(w, 's1', 'grain', 1, { hh: 5 }, { bld: 5 })])).mkt.get('s1:grain');
  assert.equal(swingOf(rows).swing, 0);
  assert.deepEqual(decompose(rows).top, []);
});
