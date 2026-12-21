// Pass/fail evaluation of scenario checks and the plain-text report.

const fmt = (v) => (v === null || v === undefined ? 'n/a' : typeof v === 'number'
  ? (Number.isInteger(v) ? String(v) : v.toFixed(Math.abs(v) >= 100 ? 1 : 4)) : String(v));

function judge(c, v) {
  if (v === null || v === undefined) return 'n/a';
  if (c.equals !== undefined) return v === c.equals ? 'pass' : 'fail';
  if (typeof v !== 'number' || Number.isNaN(v)) return 'fail';
  if (c.min !== undefined && v < c.min) return 'fail';
  if (c.max !== undefined && v > c.max) return 'fail';
  return 'pass';
}

const band = (c) => (c.equals !== undefined ? `= ${c.equals}`
  : [c.min !== undefined ? `>= ${c.min}` : null, c.max !== undefined ? `<= ${c.max}` : null].filter(Boolean).join(' and '));

/**
 * evaluateChecks(checks, results) -> [{ id, metric, band, status, values: [{seed, value, status}] , value? }]
 * results: [{ seed, summary }]. status: pass | fail | n/a. "each": fail if any seed fails; n/a if all n/a.
 */
export function evaluateChecks(checks, results) {
  return checks.map((c) => {
    const values = results.map((r) => ({ seed: r.seed, value: r.summary[c.metric] ?? null }));
    if ((c.over ?? 'each') === 'mean') {
      const nums = values.map((x) => x.value).filter((x) => typeof x === 'number');
      const value = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
      return { id: c.id, metric: c.metric, band: band(c), over: 'mean', value, status: judge(c, value), values };
    }
    for (const x of values) x.status = judge(c, x.value);
    const st = values.some((x) => x.status === 'fail') ? 'fail' : values.every((x) => x.status === 'n/a') ? 'n/a' : 'pass';
    return { id: c.id, metric: c.metric, band: band(c), over: 'each', status: st, values };
  });
}

const SIGN = { pass: '[PASS]', fail: '[FAIL]', 'n/a': '[ n/a]' };

/** Plain-text report. Every status has a sign, not only a colour (there is no colour). */
export function formatReport({ scenario, tablesHash, notes, results, checks, golden }) {
  const L = [];
  L.push(`scenario ${scenario.name}  map ${scenario.fixture ?? scenario.map}  ${scenario.startYear}+${results[0]?.years ?? scenario.years}y  seeds ${results.map((r) => r.seed).join(',')}  tables ${tablesHash}`);
  for (const n of notes) L.push(`  note: ${n}`);
  L.push('seed  weeks  ms/week(mean/max)  ms/month(mean/max)  price idx(first->last)  stocks(last)  unempl  ledger  golden');
  for (const r of results) {
    const s = r.summary; const g = golden?.[r.seed];
    L.push([r.seed.padEnd(4), String(s['weeks.run']).padStart(5),
      `${fmt(s['tick.msPerWeek.mean'])}/${fmt(s['tick.msPerWeek.max'])}`.padStart(18),
      `${fmt(s['tick.msPerMonth.mean'])}/${fmt(s['tick.msPerMonth.max'])}`.padStart(19),
      `${fmt(s['price.index.first'])}->${fmt(s['price.index.last'])}`.padStart(23),
      fmt(s['stocks.total.last']).padStart(13), fmt(s['unemployment.avg']).padStart(7),
      (s['ledger.breaks'] ? 'BREAK' : 'ok').padStart(7), g ? `${g.matches === true ? 'same' : g.matches === false ? 'DIFF' : 'n/a'}` : ''].join(' '));
    if (r.error) L.push(`      stopped: ${r.error}`);
    for (const m of scenario.show ?? []) L.push(`      ${m}: ${fmt(s[m])}`);
    if (g && g.matches !== true) L.push(`      golden: ${g.note}`);
  }
  L.push('checks:');
  for (const c of checks) {
    const detail = c.over === 'mean' ? `mean ${fmt(c.value)}`
      : c.values.map((x) => `${x.seed}:${fmt(x.value)}`).join(' ');
    L.push(`  ${SIGN[c.status]} ${c.id.padEnd(22)} ${c.metric} ${c.band}  (${detail})`);
  }
  const failed = checks.filter((c) => c.status === 'fail').length;
  const na = checks.filter((c) => c.status === 'n/a').length;
  L.push(failed ? `RESULT: FAIL (${failed} of ${checks.length} checks failed${na ? `, ${na} n/a` : ''})`
    : `RESULT: PASS (${checks.length - na} checks passed${na ? `, ${na} n/a` : ''})`);
  return { text: L.join('\n'), pass: failed === 0 };
}
