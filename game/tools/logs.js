// Play-log reader (docs/ledger/LOGS.md): summarises a session written by worker/playlog.js + tools/serve.js POST /log.
//
//   node tools/logs.js                       newest session: overview, yearly table per nation, labour-saving adoption,
//                                            shakeout, deficits, research, anomalies, event counts, player orders
//   node tools/logs.js --list                every session folder, newest first, with its span
//   node tools/logs.js <session|dir> ...     a given session (folder name, or a path)
//   --nation <id>                            only this nation (yearly table and series)
//   --series <field[,field]>                 monthly series of nation fields (gdp, jobless, peasants, balWk, conf,
//                                            mothShare, techs, rp, wIdx.hands, prices.grain, wages.hands ...)
//   --state <id>                             monthly series of one state (pop, jobless, peasants, city, fed, gdpWk, moth)
//   --builds [--good iron] [--nation ID] [--state ID]   construction audit at the local price ceiling
//   --events <regex>                         event lines whose kind (k) matches, e.g. "retool|method" or "bank/"
//   --cmds                                   every player order with its outcome
//   --limit <n>                              lines printed for --events / --cmds (default 60)
// Output is plain text, short by default. Logs live in lon/v2/logs/<session>/{meta,nations,states,events}.jsonl.

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LOG_ROOT = resolve(fileURLToPath(new URL('../../logs', import.meta.url)));

/** parseLines(text) -> objects (bad lines become { t: 'bad', raw }). */
export function parseLines(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { out.push({ t: 'bad', raw: line.slice(0, 200) }); }
  }
  return out;
}

/** readSession(dir) -> { dir, session, meta: [], nations: [], states: [], events: [] } */
export function readSession(dir) {
  const read = (f) => { const p = join(dir, f + '.jsonl'); return existsSync(p) ? parseLines(readFileSync(p, 'utf8')) : []; };
  return { dir, session: basename(dir), meta: read('meta'), nations: read('nations'), states: read('states'), events: read('events') };
}

/** sessions(root) -> [{ name, dir, mtime }] newest first. */
export function sessions(root = LOG_ROOT) {
  if (!existsSync(root)) return [];
  return readdirSync(root).map((name) => ({ name, dir: join(root, name) }))
    .filter((x) => statSync(x.dir).isDirectory())
    .map((x) => ({ ...x, mtime: Math.max(...readdirSync(x.dir).map((f) => statSync(join(x.dir, f)).mtimeMs), 0) }))
    .sort((a, b) => b.mtime - a.mtime);
}

/** get(obj, 'a.b') -> nested value. */
export const get = (o, path) => path.split('.').reduce((x, k) => (x == null ? undefined : x[k]), o);
const num = (x) => (typeof x === 'number' ? x : NaN);

/** byNation(rows) -> Map nation -> rows sorted by week. */
export function byNation(rows) {
  const m = new Map();
  for (const r of rows) { if (!m.has(r.n)) m.set(r.n, []); m.get(r.n).push(r); }
  for (const a of m.values()) a.sort((x, y) => x.wk - y.wk);
  return m;
}

/** yearly(rows) -> the last month-end row of each year (rows of one nation, sorted). */
export function yearly(rows) {
  const m = new Map();
  for (const r of rows) m.set(String(r.date).slice(0, 4), r);
  return [...m.values()];
}

/** groupKeys(o) -> the method-group keys of one type's methods record (every object-valued field: technique, power, any step group). */
const groupKeys = (o) => Object.keys(o).filter((g) => o[g] && typeof o[g] === 'object');

/**
 * adoption(nations) -> [{ n, type, group, step, date, wk, levels, share, wIdx }]: the first month end each step of any
 * step group above 0 (and each technique not held at the first line) shows in a nation's method mix. wIdx = that
 * month's wage index (wage ÷ 1836 anchor) of laborers and operatives, the professions the labour steps save.
 */
export function adoption(nations) {
  const out = [];
  for (const [n, rows] of byNation(nations)) {
    const seen = new Set();
    const first = rows[0]?.methods ?? {};
    for (const [type, o] of Object.entries(first)) for (const g of groupKeys(o)) for (const k of Object.keys(o[g] ?? {})) seen.add(`${type}|${g}|${k}`);
    for (const r of rows) {
      for (const [type, o] of Object.entries(r.methods ?? {})) {
        for (const g of groupKeys(o)) {
          for (const [k, lv] of Object.entries(o[g] ?? {})) {
            const key = `${type}|${g}|${k}`;
            if (seen.has(key) || !(lv > 0) || (g !== 'technique' && k === '0')) continue;
            seen.add(key);
            out.push({ n, type, group: g, step: k, date: r.date, wk: r.wk, levels: lv, share: o.levels > 0 ? lv / o.levels : NaN,
              wIdx: { operatives: r.wIdx?.operatives, hands: r.wIdx?.hands } });
          }
        }
      }
    }
  }
  return out.sort((a, b) => a.wk - b.wk);
}

/** stepShare(rows, group) -> per row, the share of levels (all types) on a step above 0 of that group. */
export function stepShare(r, group) {
  let on = 0, all = 0;
  for (const o of Object.values(r.methods ?? {})) {
    const m = o[group];
    if (!m) continue;
    for (const [k, lv] of Object.entries(m)) { all += lv; if (k !== '0') on += lv; }
  }
  return all > 0 ? on / all : NaN;
}

/** nonFinitePaths(obj) -> paths of every 'NaN' / 'Infinity' value (the log writes non-finite numbers as strings). */
export function nonFinitePaths(o, path = '', out = []) {
  if (o === 'NaN' || o === 'Infinity' || o === '-Infinity') out.push(path || '(value)');
  else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) nonFinitePaths(v, path ? `${path}.${k}` : k, out);
  return out;
}
const badPath = (r) => nonFinitePaths(r).find((p) => !NAN_OK.test(p));

/** NaN-as-none fields of a nation / state line (not anomalies): unemployment shares where no one is in the labour force, etc. */
const NAN_OK = /^(priceLevel|joblessTop|farmShare|studyLeft|jobless|peasants|onPlot|mothShare|wIdx\..*|prices\..*|px\.\d+|city|fed|lit|rent)$/;

/**
 * anomalies(data) -> [{ kind, date, where, text }]: non-finite numbers, negative stocks, negative building cash, money total
 * jumps over 5% in a month, tick / ledger errors, capped files, dropped events, unreadable lines.
 */
export function anomalies(data, { moneyJump = 0.05 } = {}) {
  const out = [];
  const add = (kind, r, where, text) => out.push({ kind, date: r?.date ?? '', wk: r?.wk ?? -1, where, text });
  for (const r of data.nations) { const p = badPath(r); if (p && r.n !== 'unclaimed') add('nan', r, r.n, p); }
  for (const r of data.states) { const p = badPath(r); if (p) add('nan', r, r.s, p); }
  let prevMoney = null;
  for (const r of data.events) {
    if (r.t === 'err') add('error', r, r.where, String(r.msg).slice(0, 160));
    else if (r.t === 'capped') add('capped', r, 'file', 'a log file reached its size cap');
    else if (r.t === 'bad') add('bad-line', r, 'events', r.raw);
    else if (r.t === 'counts' && r.dropped > 0) add('dropped', r, 'events', `${r.dropped} event lines over the weekly cap`);
    else if (r.t === 'check') {
      if (r.negStock > 0) add('neg-stock', r, r.minAt, `${r.negStock} negative stocks, lowest ${r.minStock}`);
      if (r.nonFinite > 0) add('nan', r, (r.nonFiniteIn ?? []).join(','), `${r.nonFinite} non-finite numbers in the snapshot`);
      if (r.negCashBuildings > 0) add('neg-cash', r, 'buildings', `${r.negCashBuildings} buildings with negative cash`);
      if (typeof r.money === 'number' && prevMoney > 0 && Math.abs(r.money / prevMoney - 1) > moneyJump) add('money', r, 'total', `money total ${prevMoney} -> ${r.money} (${((r.money / prevMoney - 1) * 100).toFixed(1)}%)`);
      if (typeof r.money === 'number') prevMoney = r.money;
    }
  }
  for (const f of ['nations', 'states']) for (const r of data[f]) { if (r.t === 'capped') add('capped', r, f, 'size cap reached'); if (r.t === 'bad') add('bad-line', r, f, r.raw); }
  return out;
}

/** extremes(rows, field) -> { max, maxDate, min, minDate } over a nation's rows. */
export function extremes(rows, field) {
  let max = -Infinity, min = Infinity, maxDate = '', minDate = '';
  for (const r of rows) {
    const v = num(get(r, field));
    if (!Number.isFinite(v)) continue;
    if (v > max) { max = v; maxDate = r.date; }
    if (v < min) { min = v; minDate = r.date; }
  }
  return { max, maxDate, min, minDate };
}

/** summarise(data) -> plain object with everything the default report prints (tests read it). */
export function summarise(data) {
  const meta = data.meta.at(-1) ?? {};
  const nat = byNation(data.nations.filter((r) => r.t === 'nation'));
  const perNation = {};
  for (const [n, rows] of nat) {
    const def = rows.filter((r) => num(r.balWk) < 0).length;
    perNation[n] = {
      player: rows.some((r) => r.player), months: rows.length,
      first: rows[0], last: rows.at(-1),
      jobless: extremes(rows, 'jobless'), moth: extremes(rows, 'mothShare'), peasants: extremes(rows, 'peasants'),
      deficitMonths: def, treasuryMin: extremes(rows, 'treasury'),
      techs: [rows[0]?.techs, rows.at(-1)?.techs],
      labourShare: stepShare(rows.at(-1), 'labour'), powerShare: stepShare(rows.at(-1), 'power'),
    };
  }
  const counts = {};
  for (const r of data.events) {
    if (r.t === 'ev') counts[r.k] = (counts[r.k] ?? 0) + 1;
  }
  const cmds = data.events.filter((r) => r.t === 'cmd');
  const evs = data.events.filter((r) => r.wk != null);
  return {
    session: data.session, meta, perNation, adoption: adoption(data.nations.filter((r) => r.t === 'nation')), anomalies: anomalies(data), counts,
    commands: { total: cmds.length, rejected: cmds.filter((c) => !c.ok).length, byKind: cmds.reduce((m, c) => ((m[c.k] = (m[c.k] ?? 0) + 1), m), {}) },
    span: { from: data.nations[0]?.date ?? evs[0]?.date, to: data.nations.at(-1)?.date ?? evs.at(-1)?.date, months: new Set(data.nations.map((r) => r.wk)).size },
  };
}

// ---------------------------------------------------------------- text output
const f = (x, d = 2) => (typeof x === 'number' && Number.isFinite(x) ? (Math.abs(x) >= 1e5 ? x.toExponential(2) : x.toFixed(d)) : x === undefined ? '-' : String(x));
const pc = (x) => (typeof x === 'number' && Number.isFinite(x) ? (x * 100).toFixed(1) + '%' : '-');
const padR = (s, n) => String(s).padEnd(n);
const padL = (s, n) => String(s).padStart(n);

function table(head, rows) {
  const w = head.map((h, i) => Math.max(String(h).length, ...rows.map((r) => String(r[i]).length)));
  return [head.map((h, i) => (i ? padL(h, w[i]) : padR(h, w[i]))).join('  '), ...rows.map((r) => r.map((c, i) => (i ? padL(c, w[i]) : padR(c, w[i]))).join('  '))].join('\n');
}

export function report(data, { nation = null } = {}) {
  const S = summarise(data), out = [];
  const m = S.meta;
  out.push(`Session ${S.session}  player ${m.me ?? '?'}  map ${m.map ?? '?'}  game ${m.game ?? '?'}  ${S.span.from} -> ${S.span.to} (${S.span.months} month ends)`);
  if (data.meta.length > 1) out.push(`  ${data.meta.length} starts/loads in this folder`);
  const nat = byNation(data.nations.filter((r) => r.t === 'nation'));
  out.push('\nYearly (last month end of each year): GDP £/yr, jobless, peasants (share of people), on plots, wage index laborers/operatives (÷1836), balance £/wk, treasury, bank confidence, techs, levels, mothballed share, labour/power steps share');
  for (const [n, rows] of nat) {
    if (nation && n !== nation) continue;
    if (n === 'unclaimed') continue;
    out.push(`\n${n}${rows.some((r) => r.player) ? '  (player)' : ''}`);
    out.push(table(['date', 'gdp', 'jobless', 'peas', 'plot', 'wFh', 'wOp', 'bal/wk', 'treas', 'conf', 'techs', 'lv', 'moth', 'lab', 'pow'],
      yearly(rows).map((r) => [r.date, f(r.gdp, 0), pc(r.jobless), pc(r.peasants), pc(r.onPlot), f(r.wIdx?.hands), f(r.wIdx?.operatives),
        f(r.balWk, 1), f(r.treasury, 0), f(r.conf, 0), r.techs ?? '-', f(r.levels, 0), pc(r.mothShare), pc(stepShare(r, 'labour')), pc(stepShare(r, 'power'))])));
  }
  out.push('\nShakeout and budgets (whole log): peak jobless, peak mothballed share, months in deficit, lowest treasury');
  out.push(table(['nation', 'jobless max', 'when', 'moth max', 'when', 'deficit months', 'treasury min', 'when'],
    Object.entries(S.perNation).filter(([n]) => n !== 'unclaimed' && (!nation || n === nation)).map(([n, p]) => [n, pc(p.jobless.max), p.jobless.maxDate, pc(p.moth.max), p.moth.maxDate,
      `${p.deficitMonths}/${p.months}`, f(p.treasuryMin.min, 0), p.treasuryMin.minDate])));
  const ad = S.adoption.filter((a) => a.group !== 'technique' && (!nation || a.n === nation));
  out.push(`\nFirst appearance of each power / labour / secondary step (${ad.length}; wage index laborers / operatives that month)`);
  if (ad.length) out.push(table(['date', 'nation', 'building', 'group', 'step', 'levels', 'wFh', 'wOp'],
    ad.slice(0, 80).map((a) => [a.date, a.n, a.type, a.group, a.step, f(a.levels, 0), f(a.wIdx.hands), f(a.wIdx.operatives)])));
  if (ad.length > 80) out.push(`  ... ${ad.length - 80} more (use --nation)`);
  const tech = S.adoption.filter((a) => a.group === 'technique' && (!nation || a.n === nation));
  out.push(`  new techniques adopted: ${tech.length}${tech.length ? ` (first ${tech[0].date} ${tech[0].n} ${tech[0].step})` : ''}`);
  out.push(`\nAnomalies: ${S.anomalies.length}`);
  const ak = {}; for (const a of S.anomalies) (ak[a.kind] ??= []).push(a);
  for (const [k, list] of Object.entries(ak)) {
    out.push(`  ${k}: ${list.length}, first ${list[0].date} ${list[0].where ?? ''}: ${list[0].text}`);
  }
  const top = Object.entries(S.counts).sort((a, b) => b[1] - a[1]).slice(0, 25);
  out.push(`\nEvent lines by kind (top ${top.length}): ` + top.map(([k, c]) => `${k} ${c}`).join(', '));
  out.push(`Player orders: ${S.commands.total} (${S.commands.rejected} rejected): ` + Object.entries(S.commands.byKind).map(([k, c]) => `${k} ${c}`).join(', '));
  return out.join('\n');
}

export function seriesText(data, fields, { nation = null } = {}) {
  const out = [];
  for (const [n, rows] of byNation(data.nations.filter((r) => r.t === 'nation'))) {
    if (nation ? n !== nation : n === 'unclaimed') continue;
    out.push(`\n${n}`);
    out.push(table(['date', ...fields], rows.map((r) => [r.date, ...fields.map((k) => {
      if (k === 'labourShare') return pc(stepShare(r, 'labour'));
      if (k === 'powerShare') return pc(stepShare(r, 'power'));
      return f(get(r, k), 3);
    })])));
  }
  return out.join('\n');
}

export function stateText(data, id) {
  const rows = data.states.filter((r) => r.s === id).sort((a, b) => a.wk - b.wk);
  if (!rows.length) return `no state "${id}"`;
  const profs = data.meta.at(-1)?.profs ?? [];
  const iF = profs.indexOf('hands'), iO = profs.indexOf('operatives');
  return `${id} (${rows[0].n})\n` + table(['date', 'pop', 'jobless', 'peas', 'plot', 'city', 'fed', 'unrest', 'gdp/wk', 'wFh', 'wOp', 'lv', 'moth'],
    rows.map((r) => {
      let lv = 0; for (const v of Object.values(r.levels ?? {})) lv += v;
      return [r.date, f(r.pop, 0), pc(r.jobless), pc(r.peasants), pc(r.onPlot), pc(r.city), pc(r.fed), f(r.unrest), f(r.gdpWk, 0), f(r.wages?.[iF], 3), f(r.wages?.[iO], 3), lv, f(r.moth, 1)];
    }));
}

export function eventsText(data, re, limit = 60) {
  const rx = new RegExp(re);
  const rows = data.events.filter((r) => r.t === 'ev' && rx.test(r.k));
  const shown = rows.slice(-limit).map((r) => `${r.date} ${r.k} ${r.n ?? ''} ${r.s ?? ''} ${r.tgt ?? ''} amt=${f(r.amt)}` +
    (r.why ? ' ' + Object.entries(r.why).map(([k, v]) => `${k}=${f(v, 3)}`).join(' ') : '') +
    (r.retool ? ` | ${r.retool.from} -> ${r.retool.to}` + (r.retool.breakEven?.any ? ` pays at ${r.retool.breakEven.any} wages` : r.retool.breakEven?.factor != null ? ` break-even at x${f(r.retool.breakEven.factor)} the wage now (${r.retool.breakEven.side})` : '') + (r.retool.wIdx != null ? ` wIdx ${f(r.retool.wIdx)}` : '') : ''));
  return `${rows.length} matching event lines${rows.length > limit ? ` (last ${limit})` : ''}\n` + shown.join('\n');
}

export function cmdsText(data, limit = 60) {
  const rows = data.events.filter((r) => r.t === 'cmd');
  return `${rows.length} player orders${rows.length > limit ? ` (last ${limit})` : ''}\n` +
    rows.slice(-limit).map((r) => `${r.date} ${r.ok ? 'ok ' : 'NO '}${r.k} ${r.why ?? ''} ${JSON.stringify(r.args ?? {})}`).join('\n');
}

// Return as it stood before the chosen project was added to the forecast.
function returnAt(d, index) {
  return d.changes?.find(x => x.after > index)?.before ?? d.ret;
}

export function buildsText(rows, { nation, good, state, limit = 10 } = {}) {
  const pct = x => Number.isFinite(x) ? (100 * x).toFixed(3) + '%' : 'n/a';
  const num = x => Number.isFinite(x) ? x.toFixed(2) : 'n/a';
  const reason = d => ({
    highest_priority: 'highest eligible priority', best_available_return: 'highest available return', limit: 'no room for another level',
    site_limit: 'construction slots full (' + d.open + ' open against ' + num(d.limit) + ')',
    state_return: 'local return ' + pct(d.localReturn) + ' below hurdle',
    owners_cash: 'cash and credit insufficient', no_staff: 'too few available workers',
    below_hurdle: 'return did not clear hurdle', different_output_method: 'current method does not produce this good',
    low_employment: 'existing levels understaffed and not hiring',
  })[d.why] ?? d.why;
  const label = d => d.type + '@' + d.state;
  const match = x => (!good || x.good === good) && (!state || x.state === state);
  const result = [];
  for (const r of rows) {
    if (!r.caps || (nation && r.n !== nation)) continue;
    const caps = r.caps.filter(match);
    if (!caps.length && (good || state)) continue;
    const lines = [r.date + ' ' + r.n + ' ' + r.source + (r.why ? ' ' + r.why : '')];
    const selected = r.decisions.filter(d => d.selected);
    if (!selected.length) lines.push('  No project selected');
    for (const d of selected) lines.push((r.source === 'ai' ? '  AI preference ' : '  Pick ') + label(d) + ' ' + reason(d) + ' ' + pct(d.ret) +
      ' hurdle ' + pct(d.hurdle) + ' annual profit ' + num(d.exp) + ' cost ' + num(d.cost) +
      (d.skipped == null ? '' : ' skipped ' + d.skipped + ' blocked projects') +
      (d.score == null ? '' : ' score ' + num(d.score) + ' bar ' + num(d.bar)));
    for (const cap of caps) {
      const prefix = '  +75% ' + cap.good + '@' + cap.state + (cap.rationed ? ' rationed' : ' unrationed');
      if (cap.why) lines.push(prefix + ' ' + cap.why);
      for (const x of r.excluded) if (x.good === cap.good && x.state === cap.state) lines.push(prefix + ' ' + x.type + ' ' + reason(x));
      for (const [i, d] of r.decisions.entries()) {
        if (d.state !== cap.state || !d.goods?.includes(cap.good)) continue;
        const comparisons = [];
        for (const [j, pick] of r.decisions.entries()) {
          if (!pick.selected || j === i || (r.source === 'auto' && pick.site !== d.site)) continue;
          if (r.source === 'owners' && j > i && d.selected) continue;
          const ret = returnAt(d, j);
          const rank = ret > pick.ret ? 'higher' : ret < pick.ret ? 'lower' : 'equal';
          if (r.source === 'owners' && j < i && ret > pick.ret) comparisons.push('REVIEW higher return still in queue');
          comparisons.push(rank + ' (' + pct(ret) + ') vs ' + label(pick) +
            (r.source === 'owners' && j > i ? ' [already rejected]' : ''));
        }
        lines.push(prefix + ' ' + d.type + ' ' + reason(d) + ' return ' + pct(d.ret) +
          ' hurdle ' + pct(d.hurdle) + ' annual profit ' + num(d.exp) + ' cost ' + num(d.cost) +
          ' build years ' + num(d.T) + (d.run == null ? '' : ' expected utilisation ' + pct(d.run)) + (d.score == null ? '' : ' score ' + num(d.score)) +
          (comparisons.length ? ' | ' + comparisons.join(', ') : ''));
      }
    }
    result.push(lines.join('\n'));
  }
  return result.slice(-limit).join('\n') || 'No matching construction decisions';
}

function main(argv) {
  const opt = { limit: 60 };
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--builds') opt.builds = true;
    else if (a === '--list') opt.list = true;
    else if (a === '--cmds') opt.cmds = true;
    else if (['--good', '--nation', '--series', '--state', '--events', '--limit', '--root'].includes(a)) opt[a.slice(2)] = argv[++i];
    else pos.push(a);
  }
  const root = opt.root ? resolve(opt.root) : LOG_ROOT;
  if (opt.list) {
    const all = sessions(root);
    if (!all.length) return `no logs in ${root}`;
    return all.map((s) => {
      const meta = existsSync(join(s.dir, 'meta.jsonl')) ? parseLines(readFileSync(join(s.dir, 'meta.jsonl'), 'utf8')).at(-1) : {};
      return `${s.name}  ${new Date(s.mtime).toISOString().slice(0, 16)}  player ${meta?.me ?? '?'}  from ${meta?.date ?? '?'}`;
    }).join('\n');
  }
  let dir;
  if (pos[0]) dir = existsSync(pos[0]) ? resolve(pos[0]) : join(root, pos[0]);
  else dir = sessions(root)[0]?.dir;
  if (!dir || !existsSync(dir)) return `no session found (root ${root})`;
  if (opt.builds) {
    const files = readdirSync(dir).filter(x => /^builds(-\d{4})?\.jsonl$/.test(x)).sort().reverse();
    // A dev server already running at upgrade time keeps these records in events.
    if (existsSync(join(dir, 'events.jsonl'))) files.push('events.jsonl');
    const rows = [];
    for (const file of files) {
      const text = readFileSync(join(dir, file), 'utf8');
      const year = parseLines(file === 'events.jsonl' ? text.split('\n').filter(l => l.startsWith('{"t":"build",')).join('\n') : text).filter(r => r.caps &&
        (!opt.nation || opt.nation === r.n) && ((!opt.good && !opt.state) ||
          r.caps.some(c => (!opt.good || opt.good === c.good) && (!opt.state || opt.state === c.state))));
      rows.unshift(...year.slice(-opt.limit));
      if (rows.length >= opt.limit) break;
    }
    return buildsText(rows, opt);
  }
  const data = readSession(dir);
  if (opt.series) return seriesText(data, opt.series.split(','), { nation: opt.nation });
  if (opt.state) return stateText(data, opt.state);
  if (opt.events) return eventsText(data, opt.events, Number(opt.limit));
  if (opt.cmds) return cmdsText(data, Number(opt.limit));
  return report(data, { nation: opt.nation });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(main(process.argv.slice(2)));
