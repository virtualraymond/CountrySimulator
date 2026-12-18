// Price triage reader: from a 1-year JSONL log, find markets whose prices swing and who causes it.
// Usage: node tools/price-triage-read.mjs <file.jsonl> [--from 26] [--to 52] [--top 8] [--market s:g] [--good g]
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export function parse(text) {
  const o = { meta: {}, mkt: new Map(), bld: [], route: [], pol: [], tr: [] };
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const r = JSON.parse(line);
    if (r.t === 'meta') o.meta = r;
    else if (r.t === 'mkt') { const k = r.s + ':' + r.g; (o.mkt.get(k) || o.mkt.set(k, []).get(k)).push(r); }
    else if (o[r.t]) o[r.t].push(r);
  }
  for (const rows of o.mkt.values()) rows.sort((a, b) => a.w - b.w);
  return o;
}

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
const deltas = (a) => a.slice(1).map((x, i) => x - a[i]);
const inWin = (rows, from, to) => rows.filter((r) => r.w >= from && r.w <= to);
const sum = (o) => Object.values(o || {}).reduce((s, x) => s + x, 0);

// Mean |delta ln p| week to week, plus share of weeks at floor (band -1) and ceiling (band 1).
export function swingOf(rows) {
  const d = deltas(rows.map((r) => Math.log(r.p))).map(Math.abs);
  const n = rows.length || 1;
  return {
    swing: mean(d),
    floor: rows.filter((r) => r.band === -1).length / n,
    ceil: rows.filter((r) => r.band === 1).length / n,
    flow: mean(rows.map((r) => (r.buy || 0) + (r.sell || 0))),
  };
}

// Net demand per class name: buys[c] - sells[c] (same-named buy/sell classes such as trd net together).
export function decompose(rows) {
  const names = new Set();
  for (const r of rows) for (const c of [...Object.keys(r.buys || {}), ...Object.keys(r.sells || {})]) names.add(c);
  const net = (r) => (r.buy || 0) - (r.sell || 0);
  const dTot = deltas(rows.map(net));
  const v = mean(dTot.map((x) => x * x)) - mean(dTot) ** 2;
  if (!(v > 1e-12)) return { shares: {}, top: [] };
  const shares = {};
  for (const c of names) {
    const dx = deltas(rows.map((r) => ((r.buys || {})[c] || 0) - ((r.sells || {})[c] || 0)));
    const m = mean(dx), mt = mean(dTot);
    shares[c] = mean(dx.map((x, i) => (x - m) * (dTot[i] - mt))) / v;
  }
  const top = Object.entries(shares).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 2);
  return { shares, top };
}

const pct = (x) => Math.round(x * 100) + '%';
const f = (x, d = 1) => Number(x).toFixed(d);

function series(recs, pick) { // week -> value, filled with 0 for missing weeks, over [from,to]
  return (from, to) => { const m = new Map(recs.map((r) => [r.w, pick(r)])); const o = []; for (let w = from; w <= to; w++) o.push(m.get(w) || 0); return o; };
}

function movers(log, s, g, cls, from, to) {
  const out = [];
  if (cls === 'trd') {
    const by = new Map();
    for (const r of log.route) if (r.dst === s && r.g === g) (by.get(r.key) || by.set(r.key, []).get(r.key)).push(r);
    const rows = [...by.entries()].map(([key, rs]) => {
      const flow = series(rs, (r) => r.flow)(from, to), arr = series(rs, (r) => r.arrived)(from, to);
      return { key, src: rs[0].src, mf: mean(flow), sdf: sd(deltas(flow)), sda: sd(deltas(arr)) };
    }).sort((a, b) => Math.max(b.sdf, b.sda) - Math.max(a.sdf, a.sda)).slice(0, 3);
    for (const r of rows) out.push(`    route ${r.key} from ${r.src}: mean flow ${f(r.mf)}, sd(dflow) ${f(r.sdf)}, sd(darrived) ${f(r.sda)}`);
  } else if (cls === 'bld' || cls === 'in' || cls === 'sector') {
    const by = new Map();
    for (const r of log.bld) if (r.s === s) (by.get(r.id) || by.set(r.id, []).get(r.id)).push(r);
    const rows = [...by.entries()].map(([id, rs]) => {
      const q = cls === 'bld' ? series(rs, (r) => (r.made || {})[g] || 0)(from, to) : series(rs, (r) => ((r.in || {})[g] || [])[0] || 0)(from, to);
      // a seller ('bld'): its worst-delivered input and that input's bid; a buyer: its order of this good
      const worst = (r) => {
        if (cls !== 'bld') { const a = (r.in || {})[g]; return a && a[0] > 0 ? [a[1] / a[0], a[2], g] : [0, 0, g]; }
        let best = [1, 0, '-'];
        for (const [k, a] of Object.entries(r.in || {})) if (a[0] > 0 && a[1] / a[0] < best[0]) best = [a[1] / a[0], a[2], k];
        return best;
      };
      const fill = series(rs, (r) => worst(r)[0])(from, to);
      const bid = series(rs, (r) => worst(r)[1])(from, to);
      const short = new Map(); for (const r of rs) { const k = worst(r)[2]; if (k !== '-') short.set(k, (short.get(k) || 0) + 1); }
      const inp = [...short].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '-';
      return { id, type: rs[0].type, q, sdq: sd(deltas(q)), mq: mean(q), sdfill: sd(fill), sdbid: sd(bid), inp };
    }).filter((r) => r.mq > 0).sort((a, b) => b.sdq - a.sdq).slice(0, 3);
    for (const r of rows) out.push(`    bld ${r.id} (${r.type}): mean ${cls === 'bld' ? 'made' : 'ordered'} ${f(r.mq)}, sd(d) ${f(r.sdq)}, sd(fill${cls === 'bld' ? ` of worst input ${r.inp}` : ''}) ${f(r.sdfill, 2)}, sd(bid) ${f(r.sdbid, 2)}`);
  } else if (cls === 'site' || cls === 'sector') out.push(`    ${cls}: construction demand, no per-building drill in this log`);
  const hit = log.pol.filter((p) => p.w >= from && p.w <= to && (p.strikes || []).includes(s)).map((p) => p.w);
  if (hit.length) out.push(`    strikes in ${s} at weeks ${hit.join(',')}`);
  return out;
}

export function report(log, o = {}) {
  const from = o.from ?? 26, to = o.to ?? 52, top = o.top ?? 8, L = [];
  const sw = new Map();
  for (const [k, all] of log.mkt) {
    const rows = inWin(all, from, to);
    if (rows.length < 3) continue;
    const s = swingOf(rows);
    if (s.flow >= 0.5 && (!o.good || k.split(':')[1] === o.good)) sw.set(k, { ...s, rows });
  }
  const per = new Map();
  for (const [k, s] of sw) { const g = k.split(':')[1]; (per.get(g) || per.set(g, []).get(g)).push(s.swing); }
  L.push(`switches ${JSON.stringify(log.meta.switches || {})} weeks ${log.meta.weeks} window ${from}-${to} markets ${sw.size}`);
  L.push(`mean |dln p| all ${f(mean([...sw.values()].map((s) => s.swing)), 4)}`);
  L.push('per good: ' + [...per].map(([g, a]) => [g, mean(a)]).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([g, m]) => `${g} ${f(m, 3)}`).join(', '));
  L.push('', `Top ${top} swinging markets`);
  const ranked = [...sw].sort((a, b) => b[1].swing - a[1].swing).slice(0, top);
  for (const [k, s] of ranked) {
    const [st, g] = k.split(':');
    const d = decompose(s.rows);
    const cause = d.top.map(([c, x]) => `${c} ${pct(x)}`).join(', ') || 'none (no demand variance)';
    L.push(`${k}  swing ${f(s.swing, 3)}  floor ${pct(s.floor)} ceil ${pct(s.ceil)}  cause: ${cause}`);
    if (d.top[0]) for (const line of movers(log, st, g, d.top[0][0], from, to)) L.push(line);
    else for (const line of movers(log, st, g, '', from, to)) L.push(line);
  }
  if (o.market) L.push('', ...drill(log, o.market, from, to));
  return L.join('\n');
}

function drill(log, key, from, to) {
  const [s, g] = key.split(':'), rows = inWin(log.mkt.get(key) || [], from, to), L = [`Market ${key}`];
  const cl = [...new Set(rows.flatMap((r) => [...Object.keys(r.buys || {}).map((c) => 'b.' + c), ...Object.keys(r.sells || {}).map((c) => 's.' + c)]))];
  L.push(['w', 'p', 'band', 'buy', 'sell', ...cl].join('\t'));
  for (const r of rows) L.push([r.w, f(r.p, 3), r.band, f(r.buy), f(r.sell), ...cl.map((c) => f((c[0] === 'b' ? r.buys : r.sells || {})[c.slice(2)] || 0))].join('\t'));
  const blds = new Set(log.bld.filter((b) => b.s === s && ((b.made || {})[g] || (b.in || {})[g])).map((b) => b.id));
  L.push(`buildings: ${[...blds].join(', ') || 'none'}`);
  const rts = new Set(log.route.filter((r) => r.g === g && (r.dst === s || r.src === s)).map((r) => `${r.key}(${r.src}>${r.dst})`));
  L.push(`routes: ${[...rts].join(', ') || 'none'}`);
  return L;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), opt = (n) => { const i = a.indexOf('--' + n); return i >= 0 ? a[i + 1] : undefined; };
  if (!a[0] || a[0].startsWith('--')) { console.log('usage: price-triage-read.mjs <file.jsonl> [--from N] [--to N] [--top N] [--market s:g] [--good g]'); process.exit(1); }
  const num = (n, d) => (opt(n) !== undefined ? Number(opt(n)) : d);
  console.log(report(parse(fs.readFileSync(a[0], 'utf8')), { from: num('from', 26), to: num('to', 52), top: num('top', 8), market: opt('market'), good: opt('good') }));
}
