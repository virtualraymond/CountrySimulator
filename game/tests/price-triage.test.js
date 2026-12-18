import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runTriage } from '../tools/price-triage.mjs';

test('price-triage writes parsable lines of each record type', async () => {
  const out = path.join(os.tmpdir(), `triage-test-${process.pid}.jsonl`);
  const res = await runTriage({ weeks: 3, out });
  const rows = fs.readFileSync(out, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  fs.unlinkSync(out);
  assert.equal(rows.length, res.lines);
  assert.equal(rows[0].t, 'meta');
  const types = new Set(rows.map((r) => r.t));
  for (const t of ['mkt', 'bld', 'pol']) assert.ok(types.has(t), t);
  const m = rows.find((r) => r.t === 'mkt');
  assert.ok(m.p > 0 && m.base > 0 && 'sells' in m && 'buys' in m);
});
