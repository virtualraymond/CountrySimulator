// tools/start-taxes.mjs: set each nation's start tax rates so its revenue just covers its start spending (raised when short,
// lowered when in surplus: since peasants earn cash, 18 Dec 2026, the maxima brought in 5-10x spending), subsidies of
// the carriers included (Raymond, 17 Dec 2026: "Raise start taxes" — the start ran a deficit of ~£40 a week in
// Yorsevholm because wagon yards, ports and railways start fully subsidised). The warm-up's own last step does the
// same (tools/warmup.js measureStart + balanceBudget); this tool reruns only that step on the written start, so the
// start need not be rebuilt. It measures as the game runs (worker host, ledger checks off): measureStart runs every
// ledger check and on 17 Dec 2026 stopped at week 6 on an employment check, before its window opened.
//
//   node tools/start-taxes.mjs            measure, balance, write data/aurelith/startNations.json, re-measure
//   node tools/start-taxes.mjs --dry      measure and print only
//
// Head tax first, then land tax, each between the AI floor (V3 min_tax_level = low) and its maximum (core/fiscal/consts.js RATE), as the warm-up's
// balanceBudget orders them. What the bounds cannot close stays as a gap and is printed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RATE, TAX, N_TAX_SLOTS, N_LINE, LINE, LINE_IDS } from '../core/fiscal/consts.js';
import { createHost } from '../worker/host.js';
import { IN } from '../worker/protocol.js';
import { ruleSetStartOnly } from './start-guard.mjs';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
ruleSetStartOnly(GAME, 'start-taxes');
const DIR = path.join(GAME, 'data/aurelith');
const FILE = path.join(DIR, 'startNations.json');
const dry = process.argv.includes('--dry');
const sig = (x) => Number(x.toPrecision(6));

const FROM = 8, TO = 34;   // tools/warmup.js WARM.MEASURE_FROM / MEASURE_END: the start's own settling left out
/**
 * measure() -> per nation { id, spend, taxes } a year, as measureStart counts them (weeks FROM-TO scaled to 52; spending
 * leaves out works, state works, interest and repayment), but run by the worker host with the ledger checks off and
 * the start's tax rates and spending levels held.
 */
async function measure() {
  const h = createHost({ post: () => {} });
  const G = new URL('../', import.meta.url).href;
  await h.handle({ type: IN.INIT, seed: '1', sources: [G + 'data/tables/', G + 'data/aurelith/'], checks: false });
  const w = h.sim.world, F = w.fiscal, ids = h.sim.tables.nations.rows.map((r) => r.id);
  const skip = new Set([LINE.WORKS, LINE.STATE_WORKS, LINE.INTEREST, LINE.REPAY]);
  // the start's budget held as it is (a player who changes nothing): every week the AI treasury desks' tax and level
  // changes are put back, so the year measures the start's own rates, not the ones the desks move to
  const hold = ['on', 'rate', 'band', 'level', 'duty'].filter((x) => F[x]).map((x) => [x, F[x].slice()]);
  const step = async (n) => { for (let i = 0; i < n; i++) { await h.handle({ type: IN.STEP, weeks: 1 }); for (const [x, a] of hold) F[x].set(a); } };
  await step(FROM - w.week);
  const rv0 = Float64Array.from(F.revTotal), sp0 = Float64Array.from(F.spendTotal);
  await step(TO - FROM);
  const k = 52 / (w.week - FROM);
  return ids.map((id, n) => {
    const taxes = Array.from({ length: N_TAX_SLOTS }, (_, t) => (F.revTotal[n * N_TAX_SLOTS + t] - rv0[n * N_TAX_SLOTS + t]) * k);
    let spend = 0;
    for (let l = 0; l < N_LINE; l++) if (!skip.has(l)) spend += (F.spendTotal[n * N_LINE + l] - sp0[n * N_LINE + l]) * k;
    return { id, spend, taxes };
  });
}
const text = () => fs.readFileSync(FILE, 'utf8');
const rowsOf = () => JSON.parse(text()).rows;
/** write(rows): replace each row's taxRate in place (revenueWeek, the warm-up's freeze figure, is left as it is), one row a line, keeping the file's layout. */
function write(rows) {
  let s = text();
  for (const r of rows) {
    const re = new RegExp(`(\\{"id":"${r.id}",[^\\n]*?)"taxRate":\\{[^}]*\\}`);
    if (!re.test(s)) throw new Error(`row ${r.id}: no taxRate`);
    s = s.replace(re, `$1"taxRate":${JSON.stringify(r.taxRate)}`);
  }
  fs.writeFileSync(FILE, s);
}
const sum = (a) => a.reduce((x, y) => x + y, 0);
const report = (M, rows, label) => {
  console.log(`-- ${label}: a year, from the start's first months`);
  for (const m of M) {
    const r = rows.find((x) => x.id === m.id), tx = sum(m.taxes ?? []);
    if (!r?.taxOn || !(m.spend > 0)) continue;
    console.log(`${m.id.padEnd(12)} taxes ${tx.toFixed(0).padStart(5)}  spend ${m.spend.toFixed(0).padStart(5)}  gap ${(m.spend - tx).toFixed(0).padStart(5)}  head ${r.taxRate.head}  land ${r.taxRate.land}`);
  }
};

let rows = rowsOf();
const start = new Map(rows.map((r) => [r.id, { ...r.taxRate }]));
let M = await measure();
report(M, rows, 'now');
if (dry) process.exit(0);

// Passes, per nation off its spending: the head tax is searched between the highest rate found short (lo) and the lowest
// found in surplus (hi): a step by the gap's share of the head tax's yield until both sides are seen, then halving. Head
// tax is paid out of what households hold and at the collection rate (core/fiscal/taxes.js), so yield does not follow the
// rate and a measure is a little noisy: a straight scaling swung Joror between 0.37 and 1.1. Within TOL of spending counts
// as balanced. Short at the head tax's maximum, the land tax goes to its 10% default (no nation needed it on 17 Dec 2026);
// in surplus at the head tax's minimum, the land tax is lowered by the surplus's share of its yield, once.
const PASSES = 12, TOL = 0.03;
const box = new Map(rows.map((r) => [r.id, { lo: null, hi: null, done: false }]));
for (let pass = 1; pass <= PASSES; pass++) {
  let moved = false;
  rows = rows.map((r) => {
    const m = M.find((x) => x.id === r.id), bx = box.get(r.id);
    if (!m || !r.taxOn?.head || !(m.spend > 0) || bx.done) return r;
    const gap = m.spend - sum(m.taxes), h = r.taxRate.head;
    if (Math.abs(gap) <= TOL * m.spend) { bx.done = true; return r; }
    if (gap > 0) bx.lo = h; else bx.hi = h;
    const HMIN = RATE.AI_MIN[TAX.HEAD], HMAX = RATE.MAX[TAX.HEAD];
    let to;
    if (bx.hi != null && bx.lo != null) to = (bx.lo + bx.hi) / 2;
    else if (gap > 0 && h >= HMAX - 1e-9) {
      bx.done = true;
      return r.taxOn.land && !(r.taxRate.land > 0) ? (moved = true, { ...r, taxRate: { ...r.taxRate, land: RATE.START[TAX.LAND] } }) : r;
    } else if (gap < 0 && h <= HMIN + 1e-9) {
      bx.done = true;
      const ld = r.taxRate.land, ly = m.taxes[TAX.LAND];
      if (!(ld > 0) || !(ly > 0)) return r;
      moved = true;
      return { ...r, taxRate: { ...r.taxRate, land: sig(Math.max(RATE.AI_MIN[TAX.LAND], ld * (1 + gap / ly))) } };
    } else to = Math.min(HMAX, Math.max(HMIN, h * (1 + gap / Math.max(1e-9, m.taxes[TAX.HEAD]))));
    moved = true;
    return { ...r, taxRate: { ...r.taxRate, head: sig(to) } };
  });
  if (!moved) break;
  write(rows);
  M = await measure();
  report(M, rows, `pass ${pass}`);
}
