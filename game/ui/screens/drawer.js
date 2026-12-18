// Explain drawer + Why? trail (P9 U11; specs/P9-screens.md s.5, s.7; UI s.16, AIUI s.9). Fixed slot 'drawer'.
//
// Right side, stays open while the game runs. A breadcrumb of entries (at most 8; the back arrow pops); each entry
// shows its ledger lines (exact-sum display from the kit: last line the named residual, a 'rounding' line only for
// display rounding), band bar, sparkline (`series` detail), at most 3 links and the hint. The open entry is
// re-requested every week (live). A Why? trail (`why` detail: newest first, at most 5 links, plus "also" and where
// the walk stopped) is a crumb too; its links open their explain entry or the trail behind a record.
// Opens on bus 'pin' {explainId} (tooltip click) and 'why' {ref}. Emits crumb {length, last}, back {}, whyLink {ref}.
// Every number comes from the worker (R2); nothing here computes a sim number.
//
// Pure helpers (Node-testable): crumbPush, crumbBack, trailRows, refTarget, entryHtml, trailHtml.

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { notYet } from '../kit/chips.js';
import { entryLines } from '../kit/tooltip.js';
import { spark } from '../kit/spark.js';
import { fmtOf, ok, clean } from '../kit/fmt.js';
import { alertInfo, names } from './alerts.js';
import { reasonText, reasonNamer } from '../kit/reasons.js';
import { FACTOR_WORDS } from './gazette.js';
import { bestActHtml } from '../kit/acts.js';

export const id = 'drawer';
export const MAX_CRUMB = 8;
export const MAX_TRAIL = 5;
export const SPARK_WEEKS = 26;

const WHY = 'why:';                // crumb items: an explain id, or 'why:<ref>' for a Why? trail

/** crumbPush(crumb, item) -> new crumb (same item on top: unchanged; more than 8: the oldest drops). */
export function crumbPush(crumb, item) {
  if (crumb.at(-1) === item) return crumb;
  return [...crumb, item].slice(-MAX_CRUMB);
}
/** crumbBack(crumb) -> crumb without its top (the last one stays). */
export const crumbBack = (crumb) => (crumb.length > 1 ? crumb.slice(0, -1) : crumb);

export const STOP = {
  event: ['scroll', 'Stopped at an event'],
  decision: ['scales', 'Stopped at a decision'],
  law: ['laws', 'Stopped at a law'],
  start: ['flag', 'Stopped at the start of the record held'],
  depth: ['info', 'Stopped after five links'],
};

export const LEAF_STOP = ['info', 'Nothing lies behind this record'];
export const valText = (v, unit) => (unit === 'word' || v == null || !ok(v) ? '' : fmtOf(unit)(v));
const UNIT_ICON = { money: 'coin', weeks: 'timer' };

/** trailRows(trail) -> { links (newest first, ≤ 5), also, stop: { icon, text }, because, acts (worker levers), leaf } ready to draw. */
export function trailRows(trail) {
  const row = (l) => ({ week: l.week ?? null, icon: l.icon ?? 'info', label: l.label ?? '', text: valText(l.value, l.unit), unit: l.unit, ref: l.ref ?? null });
  // night 3: the worker sends the chain effect-first (whyTrail keeps its start on top); keep that order, newest first after it
  const [head, ...rest] = trail?.links ?? [];
  const links = (head ? [head, ...rest.slice().sort((a, b) => (b.week ?? 0) - (a.week ?? 0))] : []).slice(0, MAX_TRAIL).map(row);
  const [ic, text] = STOP[trail?.stop] ?? ['info', 'Stopped'];
  return { links, also: (trail?.also ?? []).map(row), stop: { icon: ic, text }, because: trail?.because ?? [], acts: (trail?.acts ?? []).filter((a) => a?.kind), leaf: trail?.leaf === true };
}

const go = (target, html, title = null) => `<button type="button" class="dw-go" data-go="${esc(target)}"${title ? ` title="${esc(title)}"` : ''}>${html}</button>`;
/** refTarget(ref) -> the crumb item a trail ref opens (explain:<id> -> the entry; alert / reason -> the trail behind it). */
export const refTarget = (ref) => (ref == null ? null : String(ref).startsWith('explain:') ? String(ref).slice(8) : `${WHY}${ref}`);

/** entryHtml(entry, { series }) -> drawer body for an Explain entry (pure). */
export function entryHtml(entry, { series = null, tables = null } = {}) {
  if (!entry) return '';
  const head = (total) => `<div class="dw-head">${icon(entry.icon ?? 'info', { size: 20 })}<h3>${esc(entry.title ?? entry.id)}</h3>${total}</div>`;
  if (entry.pending) return `${head('')}<p class="dw-r">${notYet(entry.phase ?? null)}</p>${entry.hint ? `<p class="dw-hint">${icon('info')}${esc(entry.hint)}</p>` : ''}`;
  const { rows, total } = entryLines(entry);
  const uIc = UNIT_ICON[entry.unit];
  // night 3: an entry with no single number (value null: "What people buy") showed a bare "—" headline
  const out = [head(entry.value == null && !entry.sum ? '' : `<b class="dw-total num">${uIc ? icon(uIc) : ''}${esc(total)}</b>`)];
  if (rows.length) {
    out.push('<div class="dw-lines">');
    for (const r of rows) {
      const label = `${icon(r.icon ?? 'info')}<span>${esc(r.label)}</span>`;
      const body = r.link ? go(r.link, `${label}<b class="ar">▶</b>`, 'open this line') : `<span class="dw-lab">${label}</span>`;
      out.push(`<div class="dw-line${r.info ? ' info' : ''}${r.key === 'rounding' ? ' rnd' : ''}">${body}<b class="num">${esc(r.text)}</b></div>`);
    }
    if (entry.sum) out.push(`<div class="dw-line dw-sum"><span class="dw-lab">${icon('scales')}<span>total</span></span><b class="num">= ${esc(total)}</b></div>`);
    out.push('</div>');
  }
  const bb = entry.bandBar;
  if (bb && ok(bb.at) && ok(bb.lo) && ok(bb.hi) && bb.hi > bb.lo) {
    const f = fmtOf(entry.unit);
    const span = bb.hi - bb.lo, lo = Math.min(bb.lo - span * 0.5, ok(bb.floor) ? bb.floor : Infinity), hi = Math.max(bb.hi + span * 0.5, ok(bb.ceil) ? bb.ceil : -Infinity);
    const pc = (v) => Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
    const side = bb.at < bb.lo ? '▼ below the band' : bb.at > bb.hi ? '▲ above the band' : '· inside the band';
    out.push(`<div class="dw-band"><div class="dw-bar" role="img" aria-label="band bar"><i class="dw-in" style="left:${pc(bb.lo).toFixed(1)}%;width:${(pc(bb.hi) - pc(bb.lo)).toFixed(1)}%"></i>`
      + `${ok(bb.floor) ? `<i class="dw-mk" style="left:${pc(bb.floor).toFixed(1)}%" title="floor"></i>` : ''}${ok(bb.ceil) ? `<i class="dw-mk" style="left:${pc(bb.ceil).toFixed(1)}%" title="ceiling"></i>` : ''}`
      + `<i class="dw-at" style="left:${pc(bb.at).toFixed(1)}%"></i></div><div class="dw-bandt">${icon('scales')}${esc(f(bb.lo))} … ${esc(f(bb.hi))}: now ${esc(f(bb.at))} <small>${esc(side)}</small></div></div>`);
  }
  if (entry.spark) {
    const vals = series?.values?.[0] ?? null;
    if (series?.error) out.push(`<div class="dw-spark">${icon('trend')}<small>no history kept for this line</small></div>`);
    else if (vals) {
      const since = vals.length < SPARK_WEEKS && series.fromWeek != null ? `since week ${series.fromWeek}` : `last ${vals.length} weeks`;
      out.push(`<div class="dw-spark">${icon('trend')}${spark(vals, { width: 220, height: 36, label: 'trend' })}<small>${esc(since)}</small></div>`);
    }
  }
  const links = (entry.links ?? []).slice(0, 3);
  if (links.length) out.push(`<div class="dw-links">${links.map((l) => go(l, `${icon('info')}${esc(linkLabel(l, tables))}`, 'open')).join('')}</div>`);
  if (entry.hint) out.push(`<p class="dw-hint">${icon('info')}${esc(entry.hint)}</p>`);
  out.push(`<div class="dw-act">${go(`${WHY}explain:${entry.id}`, `${icon('why')}Why?`, 'follow the cause back')}</div>`);
  return clean(out.join(''));
}

/** factorWord('lend_growth') -> 'lend growth'; factorNum(x) -> the factor as recorded, 3 significant places at most. */
export const factorWord = (f) => FACTOR_WORDS[f] ?? String(f).replace(/_/g, ' ');   // night 3: the Gazette's plain words
export const factorNum = (v) => (!ok(v) ? '' : Math.abs(v) >= 100 ? String(Math.round(v)) : Math.abs(v) >= 1 ? v.toFixed(1) : v === 0 ? '0' : v.toFixed(3)).replace('-', '\u2212');

/** trailHtml(trail, ref) -> drawer body for a Why? trail (pure). */
export function trailHtml(trail, ref = '', tables = null) {
  const t = trailRows(trail);
  const row = (l) => {
    const uIc = UNIT_ICON[l.unit];
    const inner = `${icon(l.icon)}<span>${esc(l.label)}</span><b class="num">${l.text ? `${uIc ? icon(uIc) : ''}${esc(l.text)}` : ''}</b><small>${l.week != null ? `week ${esc(l.week)}` : ''}</small>`;
    const tgt = refTarget(l.ref);
    return `<li>${tgt ? go(tgt, inner, 'open this link') : `<span class="dw-lab">${inner}</span>`}</li>`;
  };
  const out = [`<div class="dw-head">${icon('why', { size: 20 })}<h3>Why?</h3>${/^(alert|reason):/.test(ref) ? '' : `<small>${esc(ref)}</small>`}</div>`];
  out.push(t.links.length ? `<ol class="dw-trail">${t.links.map(row).join('')}</ol>` : `<p class="dw-r">${icon('info')}Nothing in the record held explains this yet.</p>`);
  // night 3: a decision's named factors (its record's `because`), so the trail says what it was taken on
  if (t.because.length) out.push(`<div class="dw-also"><div class="dw-sub">${icon('scales')}Taken on</div><ul class="dw-trail">${t.because.map((b) => `<li><span class="dw-lab">${icon('info')}<span>${esc(factorWord(b.factor))}</span><b class="num">${b.value == null ? '' : esc(factorNum(b.value))}</b><small></small></span></li>`).join('')}</ul></div>`);
  if (t.also.length) out.push(`<div class="dw-also"><div class="dw-sub">${icon('info')}Also (20% or more of the change)</div><ul class="dw-trail">${t.also.map(row).join('')}</ul></div>`);
  const stop = t.leaf && t.links.length <= 1 ? { icon: LEAF_STOP[0], text: LEAF_STOP[1] } : t.stop;
  out.push(`<p class="dw-stop">${icon(stop.icon)}${esc(stop.text)}</p>`);
  // the worker's own orders for this trail (levers, same shape as the famine card's); decorate() in why.js adds nothing that these already draw
  if (t.acts.length) out.push(`<div class="why-acts entry" data-trail-acts>${t.acts.map((a, i) => bestActHtml(tables, a, { main: i === 0 })).join('')}</div>`);
  return clean(out.join(''));
}

// ---------------------------------------------------------------- the drawer slot (browser)

const CSS = `
#drawer .dw { padding: 8px 10px 14px; display: flex; flex-direction: column; gap: 8px; }
#drawer .dw-top { display: flex; gap: 6px; align-items: center; }
#drawer .dw-top .sp { flex: 1; }
#drawer .dw-crumb { display: flex; flex-wrap: wrap; gap: 3px; align-items: center; font-size: 11.5px; }
#drawer .dw-crumb button { padding: 1px 6px; font-size: 11.5px; max-width: 100%; white-space: normal; text-align: left; }
#drawer .dw-crumb button.on { border-color: var(--gold); }
#drawer .dw-head { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
#drawer .dw-head h3 { margin: 0; font-size: 15px; flex: 1; }
#drawer .dw-total { font-size: 15px; display: inline-flex; gap: 3px; align-items: center; }
#drawer .dw-lines { display: flex; flex-direction: column; gap: 2px; border-top: 1px solid var(--line); padding-top: 4px; }
#drawer .dw-line { display: flex; align-items: center; gap: 6px; min-height: 24px; }
#drawer .dw-line > .dw-lab, #drawer .dw-line > .dw-go { flex: 1; display: flex; gap: 6px; align-items: center; text-align: left; }
#drawer .dw-line > .dw-go { background: none; border: 1px dashed transparent; padding: 1px 4px; }
#drawer .dw-line > .dw-go:hover { border-color: var(--gold); }
#drawer .dw-line > .dw-go span, #drawer .dw-line > .dw-lab span { flex: 1; }
#drawer .dw-line.info, #drawer .dw-line.rnd { color: var(--dim); }
#drawer .dw-sum { border-top: 1px solid var(--line); font-weight: 700; padding-top: 3px; }
#drawer .dw-band { display: flex; flex-direction: column; gap: 3px; }
#drawer .dw-bar { position: relative; height: 10px; background: var(--pan2); border-radius: 5px; }
#drawer .dw-bar i { position: absolute; top: 0; height: 10px; }
#drawer .dw-in { background: #b3ab9a44; border-radius: 5px; }
#drawer .dw-mk { width: 2px; background: var(--dim); }
#drawer .dw-at { width: 4px; margin-left: -2px; background: var(--gold); border-radius: 2px; }
#drawer .dw-bandt, #drawer .dw-spark, #drawer .dw-hint, #drawer .dw-stop, #drawer .dw-sub { display: flex; gap: 6px; align-items: center; color: var(--dim); font-size: 12px; margin: 0; flex-wrap: wrap; }
#drawer .dw-links, #drawer .dw-act { display: flex; flex-wrap: wrap; gap: 4px; }
#drawer .dw-links button, #drawer .dw-act button { font-size: 12px; padding: 2px 8px; }
#drawer .dw-trail { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 3px; }
#drawer .dw-trail li > * { display: flex; gap: 6px; align-items: center; width: 100%; text-align: left; flex-wrap: wrap; }
#drawer .dw-trail li span { flex: 1 1 60%; min-width: 0; text-align: left; }
#drawer .dw-trail li > .dw-go { justify-content: flex-start; padding: 2px 6px; }   /* night 3: a long record name sat centred in a narrow column */
#drawer .dw-trail small { color: var(--dim); }
#drawer .dw-r { margin: 0; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
`;

let el = null, ctxRef = null, offs = [], crumb = [], body = '', lastWeek = null, inFlight = false, seq = 0;
const titles = new Map();

function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('dw-css')) return;
  const s = document.createElement('style'); s.id = 'dw-css'; s.textContent = CSS; document.head.append(s);
}

// night 3: a Why? crumb names what it explains (its trail's first link), not "Why?" six times over
const crumbLabel = (item) => (item.startsWith(WHY) ? `${icon('why')}${titles.has(item) ? esc(shortTitle(titles.get(item))) : 'Why?'}` : `${icon('info')}${esc(titles.get(item) ?? item)}`);
const shortTitle = (s) => (String(s).length > 28 ? `${String(s).slice(0, 27)}…` : String(s));

// night 3: the drawer's click-through links printed raw explain ids ("route:yorsevholm:elelard>old_realms:grain")
const LINK_KIND = { egap: 'Gap to Expected Standard of Living', route: 'Trade route', price: 'Price', wage: 'Wage', rent: 'Rent', fed: 'Fed share', buse: 'Building', bprofit: 'Profit',
  balance: 'Treasury balance', spend: 'Spending', debt: 'Debt', disease: 'Disease', jobless: 'Unemployed', plots: 'Subsistence Farming', conf: 'Credit confidence',
  relations: 'Relations', campaign: 'Enactment', verdict: 'Verdict', rp: 'Innovation', unrest: 'Turmoil', leg: 'Freight leg', tariff: 'Tariff',
  cashband: 'Cash band', bond: 'Bond', needs: 'Standard of Living', sprice: 'Service price', ration: 'Rationing', deaths: 'Deaths', phase: 'Credit phase',
  pull: 'Sway', mix: 'What people buy', output: 'Output', literacy: 'Literacy', migration: 'Migration', realwage: 'Real wage', pool: "Investment Pool",
  vital: 'Population rate', works: 'Works programme', bmargin: 'Margin', breserve: 'Reserve', bstaff: 'Staff', bwage: 'Wages paid', health: 'Bank health',
  lawstep: 'Law', mood: 'Approval', standing: 'Prestige', taxrate: 'Tax rate', techcost: 'Tech cost', voice: 'Clout', wants: 'Wants', crisis: 'Crisis',
  gold: 'Gold', coming: 'Coming', project: 'Project', glut: 'Glut', oprice: 'Overseas price', fx: 'Exchange rate', typeret: 'Return by type', decay: 'Wear',
  moves: 'Profession moves', answer: 'Answer', gap: 'Gap to the leader', pop: 'People', sprofit: 'Building profit', gdp: 'Output a year', plevel: 'Price level' };
/** linkLabel(id, tables) -> "Trade route: Elelard → old realms, grain" (pure). The owner nation of a route is dropped. */
export function linkLabel(id, tables = null) {
  const parts = String(id).split(':');
  const kind = LINK_KIND[parts[0]];
  if (!kind || parts.length < 2) return String(id);
  const rest = parts[0] === 'route' && parts.length > 3 ? parts.slice(2) : parts.slice(1);
  const said = rest.map((x) => humanize(x.replace(/>/g, ' > '), tables).replace(/ > /g, ' \u2192 ').replace(/_/g, ' ')).join(', ');
  return `${kind}: ${said}`;
}

/**
 * humanize(label, tables) -> a worker trail label with its ids said as names: building ids "<state>:<type>" ->
 * "<State> <building name>", then whole-word state, good and nation ids -> their names. Pure (night 3).
 */
export function humanize(label, tables) {
  if (!tables || typeof label !== 'string') return label;
  const nm = (kind) => new Map((tables[kind]?.rows ?? []).map((r) => [r.id, r.name ?? r.id]));
  const S = nm('states'), G = nm('goods'), Bt = nm('buildings'), Nn = nm('nations'), R = nm('overseas_regions');
  const Ig = nm('interest_groups'), Pf = nm('professions');
  let s = label.replace(/\b([a-z][a-z0-9_]*):([a-z][a-z0-9_]*)\b/g, (m, a, b) => (S.has(a) && Bt.has(b) ? `${S.get(a)} ${Bt.get(b).toLowerCase()}` : m));
  s = s.replace(/\b[a-z][a-z0-9_]*\b/g, (w) => S.get(w) ?? Nn.get(w) ?? R.get(w) ?? Ig.get(w) ?? Pf.get(w) ?? (G.has(w) ? G.get(w).toLowerCase() : w));
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** sayAlerts(trail, N, tables) -> the trail with alert links in words (alerts.js alertInfo) and ids as names. Pure. */
export function sayAlerts(trail, N, tables = null) {
  if (!trail?.links) return trail;
  // night 3: a record link reads as the log reads it (its amount is in the words, so no bare number beside it)
  const nameOf = l => reasonText(l.rec, { name: reasonNamer(tables) });
  const say = (l) => (l?.alert ? { ...l, label: alertInfo(l.alert, N).text } : l?.rec ? { ...l, label: nameOf(l).text, icon: nameOf(l).icon, value: null, unit: 'word' }
    : l?.label ? { ...l, label: humanize(l.label, tables) } : l);
  return { ...trail, links: trail.links.map(say), also: (trail.also ?? []).map(say) };
}

function paint() {
  if (!el) return;
  const top = crumb.at(-1);
  el.innerHTML = `<div class="dw" data-screen="drawer"><div class="dw-top">`
    + `<button type="button" class="dw-back" ${crumb.length > 1 ? '' : 'disabled'} aria-label="back" title="back">${icon('back')}</button>`
    + `${icon('pin')}<b>Explain</b><span class="sp"></span>`
    + `<button type="button" class="dw-x" aria-label="close" title="close (Escape)">${icon('close')}</button></div>`
    + `<nav class="dw-crumb" aria-label="breadcrumb">${crumb.map((c, i) => `<button type="button" data-crumb="${i}"${c === top ? ' class="on"' : ''}>${crumbLabel(c)}</button>`).join('<span aria-hidden="true">▶</span>')}</nav>`
    + `<div class="dw-body">${body}</div></div>`;
}

async function load({ quiet = false } = {}) {
  const top = crumb.at(-1);
  if (!el || !top) return;
  const my = ++seq;
  inFlight = true;
  try {
    if (top.startsWith(WHY)) {
      const ref = top.slice(WHY.length);
      const trail = sayAlerts(await ctxRef.detail('why', ref), names(ctxRef.tables, ctxRef.meId), ctxRef.tables);
      if (my !== seq) return;
      const head = trail?.links?.find((l) => l.alert) ?? trail?.links?.[0];
      if (head?.label) titles.set(top, head.label);
      body = trailHtml(trail, ref, ctxRef.tables);
    } else {
      const entry = await ctxRef.detail('explain', top);
      if (my !== seq) return;
      titles.set(top, entry?.title ?? top);
      let series = null;
      if (entry?.spark && !entry.pending) {
        try { series = await ctxRef.detail('series', null, { field: entry.spark.field, axis: entry.spark.axis, index: entry.spark.index, weeks: SPARK_WEEKS }); }
        catch (e) { series = /busy/.test(e.message) ? null : { error: e.message }; }
        if (my !== seq) return;
      }
      body = entryHtml(entry, { series, tables: ctxRef.tables });
    }
  } catch (e) {
    if (my !== seq) return;
    if (quiet && /busy/.test(e.message)) return;            // keep last week's view when the queue is full
    body = `<p class="dw-r">${icon('info')}${esc(top)}: ${notYet()}</p><p class="dw-hint">${icon('info')}${esc(clean(e.message))}</p>`;
  } finally {
    if (my === seq) inFlight = false;
  }
  paint();
}

function show(item) {
  crumb = crumbPush(crumb, item);
  if (el) el.hidden = false;
  ctxRef.bus.emit('crumb', { length: crumb.length, last: crumb.at(-1) });
  body = `<p class="dw-r">${icon('timer')}…</p>`;
  paint();
  load();
}

function onClick(e) {
  const b = e.target.closest('button');
  if (!b || !el?.contains(b)) return;
  if (b.classList.contains('dw-x')) { el.hidden = true; return; }
  if (b.classList.contains('dw-back')) {
    if (crumb.length < 2) return;
    crumb = crumbBack(crumb);
    ctxRef.bus.emit('back', {});
    ctxRef.bus.emit('crumb', { length: crumb.length, last: crumb.at(-1) });
    paint(); load();
    return;
  }
  if (b.dataset.crumb != null) {
    const i = Number(b.dataset.crumb);
    if (i < crumb.length - 1) { crumb = crumb.slice(0, i + 1); ctxRef.bus.emit('crumb', { length: crumb.length, last: crumb.at(-1) }); paint(); load(); }
    return;
  }
  if (b.dataset.go) {
    const tgt = b.dataset.go;
    if (crumb.at(-1)?.startsWith(WHY)) ctxRef.bus.emit('whyLink', { ref: tgt.startsWith(WHY) ? tgt.slice(WHY.length) : `explain:${tgt}` });
    show(tgt);
  }
}

export function mount(target, ctx) {
  el = target; ctxRef = ctx; crumb = []; body = ''; lastWeek = null;
  injectCss();
  el.hidden = true;
  el.addEventListener('click', onClick);
  offs = [
    ctx.bus.on('pin', ({ explainId }) => { if (explainId) show(String(explainId)); }),
    ctx.bus.on('why', ({ ref }) => { if (ref != null) show(`${WHY}${ref}`); }),
  ];
}

/** update(snap): the open explain entry is re-requested once a week (live); a trail stays as it was walked. */
export function update(snap) {
  if (!el || el.hidden || !crumb.length) return;
  if (snap?.week === lastWeek) return;
  lastWeek = snap?.week ?? null;
  if (!crumb.at(-1).startsWith(WHY) && !inFlight) load({ quiet: true });
}

export function unmount() {
  for (const off of offs) off?.();
  offs = [];
  el?.removeEventListener('click', onClick);
  if (el) el.innerHTML = '';
  el = null; crumb = []; body = '';
}
