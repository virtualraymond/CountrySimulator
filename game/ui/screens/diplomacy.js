// Diplomacy (P9 U8; specs/P9-screens.md s.8 T19, design ui_screens.md s.15). Relations web = matrix of every nation
// pair from P5 `relations` (NN, −100..100) with the relation word and signed number (VL --rel-*: Hostile < −40 ≤ Cool
// < −10 ≤ Neutral < 30 ≤ Cordial < 60 ≤ Friendly); nation card with relations to you, credit phase, Recent moves (the
// last 20 reason records of that nation via `detail reasons {actor}`), private plans behind a lock "Plans: unknown
// (no pact)". Agreements go to P5-politics `proposeAgreement { to, kind }`; embargo to P2 `override { kind: 'embargo' }`.
//
// Pure builders (Node-testable): relBand(v), relChip(v, explain), matrixHtml(...), nationCardHtml(...).

import { esc, attrs } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { notYet, lockChip, chip, value } from '../kit/chips.js';
import { phaseTone, PHASE_ICON } from '../kit/tone.js';
import { reasonText } from '../kit/reasons.js';
import { num, MINUS } from '../kit/fmt.js';
import { openDialog } from '../kit/dialog.js';

export const id = 'diplomacy';

/** Static mirror of core/finance/banks.js PHASE_IDS (pinned by tests/p9-politics-people.test.js). */
export const PHASE_IDS = Object.freeze(['recovery', 'expansion', 'overheating', 'panic', 'depression']);
/** Agreement kinds (P5-politics s.10.2) with the relations each needs. */
export const AGREEMENTS = Object.freeze([
  { kind: 'treaty', label: 'Commercial treaty', icon: 'scroll', rel: 20 }, { kind: 'pact', label: 'Trade pact', icon: 'trade', rel: 40 },
  { kind: 'union', label: 'Customs union', icon: 'diplomacy', rel: 60 }, { kind: 'guarantee', label: 'Guarantee', icon: 'shield', rel: 40 },
  { kind: 'alliance', label: 'Alliance', icon: 'diplomacy', rel: 60 },
]);
export const MOVES = 20;

const BANDS = [
  { k: 'hostile', word: 'Hostile', hi: -40 }, { k: 'cool', word: 'Cool', hi: -10 }, { k: 'neutral', word: 'Neutral', hi: 30 },
  { k: 'cordial', word: 'Cordial', hi: 60 }, { k: 'friendly', word: 'Friendly', hi: Infinity },
];

/** relBand(v) -> { k, word } (left-closed: −40 is Cool, −10 Neutral, 30 Cordial, 60 Friendly); null when absent. */
export function relBand(v) {
  if (!Number.isFinite(v)) return null;
  return BANDS.find((b) => v < b.hi);
}

/** relSigned(v) -> '+15' / '−15' / '±0' (whole points). */
export function relSigned(v) {
  const r = Math.round(v);
  return r === 0 ? '±0' : `${r > 0 ? '+' : MINUS}${num(Math.abs(r), 0)}`;
}

/** relChip(v, explain) -> word + signed number in --rel-<band> (colour never alone: the word and the sign go with it). */
export function relChip(v, explain = null) {
  const b = relBand(v);
  if (!b) return notYet();
  return `<span${attrs({ class: `chip rel rel-${b.k}`, 'data-explain': explain, tabindex: explain ? 0 : null })}>${icon('diplomacy', { label: 'relations' })}${b.word} · ${relSigned(v)}</span>`;
}

/** matrixHtml(ids, names, rel, me, sel) -> the relations web (rows and columns in nations order). */
export function matrixHtml(ids, names, rel, me = 0, sel = -1) {
  const nN = ids.length;
  const has = !!rel && rel.length >= nN * nN;
  const head = `<tr><th></th>${ids.map((nid, m) => `<th scope="col">${icon('flag', { label: names[m] })}${esc(names[m])}${m === me ? ' <small>(you)</small>' : ''}</th>`).join('')}</tr>`;
  const body = ids.map((nid, n) => `<tr class="${n === me ? 'me' : ''}${n === sel ? ' sel' : ''}"><th scope="row"><button type="button" class="dp-pick" data-n="${n}">${icon('flag')}${esc(names[n])}</button></th>`
    + ids.map((_, m) => `<td>${n === m ? '<span class="na">·</span>' : has ? relChip(rel[n * nN + m], `relations:${ids[n]}:${ids[m]}`) : notYet()}</td>`).join('') + '</tr>').join('');
  return `<div class="dp-wrap"><table class="kt dp-mx"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
}

/** nationCardHtml({ ...}) -> the card of nation m seen by the player (me). moves = reason records (null = loading). */
export function nationCardHtml({ ids, names, me, m, rel, phase, conf, moves, ctxName }) {
  const nN = ids.length, nid = ids[m];
  if (m == null || m < 0 || m >= nN) return `<p class="lw-dim">${icon('info')}Pick a nation in the table to see its card.</p>`;
  const self = m === me;
  const r = !self && rel && rel.length >= nN * nN ? rel[me * nN + m] : undefined;
  const ph = Number.isInteger(phase?.[m]) ? PHASE_IDS[phase[m]] : null;
  const phHtml = ph ? (() => { const t = phaseTone(ph); return `<span class="chip ${t.cls}" data-explain="phase:${esc(nid)}">${icon(PHASE_ICON[ph])}${esc(ph)}</span>`; })() : notYet();
  const movesHtml = moves == null ? `<p class="lw-dim">${icon('timer')}loading…</p>`
    : moves.length ? `<ul class="dp-moves">${moves.slice(0, MOVES).map((rec) => {
      const t = reasonText(rec, { name: ctxName });
      return `<li>${icon(t.icon)}<small class="count">wk ${esc(rec.week)}</small> ${esc(t.text)}</li>`;
    }).join('')}</ul>`
      : `<p class="lw-dim">${icon('info')}No recorded moves yet.</p>`;
  const acts = self ? '' : `<div class="dp-acts">${AGREEMENTS.map((a) => {
    const off = !Number.isFinite(r);
    return `<button type="button" class="dp-prop" ${attrs({ 'data-kind': a.kind, 'data-to': nid, disabled: off, title: `needs relations ${a.rel} or more` })}>${icon(a.icon)}${esc(a.label)} <small>≥ ${a.rel}</small></button>`;
  }).join('')}<button type="button" class="dp-emb" data-to="${esc(nid)}">${icon('barred-gate')}Embargo…</button> ${lockChip('loans, bonds, claims: not yet')}</div>`;
  return `<article class="dp-card"><h3>${icon('flag', { size: 20 })}${esc(names[m])}${self ? ' <small>(you)</small>' : ''}</h3>`
    + (self ? '' : `<p class="ig-row">Relations with you ${relChip(r, `relations:${ids[me]}:${nid}`)}</p>`)
    + `<p class="ig-row">${icon('bank')}Credit phase ${phHtml} ${icon('gauge')}confidence ${value(conf?.[m], 'qty', { icon: null, explain: `conf:${nid}` })}</p>`
    + `<p class="ig-row">${icon('scroll')}Agreements ${notYet('agreements list')}</p>`
    + (self ? '' : `<p class="ig-row">${lockChip('Plans: unknown (no pact)')}</p>`)
    + `<h4>${icon('log')}Recent moves</h4>${movesHtml}${acts}</article>`;
}

const CSS = `.dp-wrap{overflow-x:auto}.dp-mx td,.dp-mx th{text-align:center}.dp-mx tr.me th{color:var(--gold)}.dp-mx tr.sel{background:#e2c27c14}
.dp-pick{background:transparent;border-color:transparent}.chip.rel{border-color:var(--rc);color:var(--rc)}
.rel-hostile{--rc:var(--rel-hostile)}.rel-cool{--rc:var(--rel-cool)}.rel-neutral{--rc:var(--rel-neutral)}.rel-cordial{--rc:var(--rel-cordial)}.rel-friendly{--rc:var(--rel-friendly)}
.dp-card{border:1px solid var(--line);border-radius:8px;padding:6px 12px;margin-top:10px;background:var(--card)}.dp-card h3,.dp-card h4{display:flex;gap:6px;align-items:center;margin:4px 0}
.ig-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:4px 0}.dp-moves{margin:0;padding-left:4px;list-style:none;max-height:260px;overflow-y:auto}
.dp-moves li{display:flex;gap:6px;align-items:center}.dp-acts{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:8px 0}.lw-dim{color:var(--dim)}`;

let el = null, ctxRef = null, sel = -1, moves = null, movesWeek = -99, movesFor = -1, onClick = null, lastKey = null;

const namesOf = (ctx) => {
  const rows = ctx.tables?.nations?.rows ?? [];
  const ids = ctx.store.static?.ids?.nations ?? rows.map((r) => r.id);
  return { ids, names: ids.map((nid, i) => rows.find((r) => r.id === nid)?.name ?? rows[i]?.name ?? nid) };
};

function namer(ctx) {
  const st = ctx.store.static?.ids ?? {};
  const rows = (t) => ctx.tables?.[t]?.rows ?? [];
  return (type, x) => {
    const pick = (table, list) => { const r = typeof x === 'number' ? rows(table)[x] ?? { id: list?.[x] } : rows(table).find((q) => q.id === x); return r?.name ?? r?.id ?? String(x); };
    if (type === 'nation') return pick('nations', st.nations);
    if (type === 'state') return pick('states', st.states);
    if (type === 'good') return pick('goods', st.goods);
    return x == null ? '' : String(x);
  };
}

async function loadMoves(ctx, m, week) {
  const { ids } = namesOf(ctx);
  movesFor = m; movesWeek = week; moves = null;
  try {
    const [a, b] = await Promise.all([
      ctx.detail('reasons', null, { actor: { id: ids[m] }, limit: MOVES }),
      ctx.detail('reasons', null, { actor: { id: m }, limit: MOVES }),
    ]);
    if (movesFor !== m) return;
    const all = [...(a ?? []), ...(b ?? [])];
    const seen = new Set();
    moves = all.filter((r) => { const k = JSON.stringify(r); if (seen.has(k)) return false; seen.add(k); return true; })
      .sort((x, y) => y.week - x.week).slice(0, MOVES);
  } catch { if (movesFor === m) moves = []; }
  lastKey = null;
  if (el && ctxRef?.store?.snap) draw(ctxRef.store.snap, ctxRef);
}

function draw(snap, ctx) {
  const { ids, names } = namesOf(ctx);
  const rel = snap?.arrays?.relations;
  const note = rel ? '' : `<p class="note tn tn-neutral">${icon('lock')}Relations: not yet (the diplomacy system is not running).</p>`;
  el.firstElementChild.innerHTML = `<h2>${icon('diplomacy', { size: 20 })}Diplomacy</h2>${note}`
    + `<p class="lw-dim">${icon('info')}Relations run from −100 to +100: Hostile below −40, Cool below −10, Neutral below 30, Cordial below 60, Friendly from 60.</p>`
    + matrixHtml(ids, names, rel, ctx.me, sel)
    + nationCardHtml({ ids, names, me: ctx.me, m: sel, rel, phase: snap?.arrays?.phase, conf: snap?.arrays?.conf, moves, ctxName: namer(ctx) });
}

export function mount(target, ctx) {
  el = target; ctxRef = ctx; lastKey = null; moves = null; movesFor = -1;
  if (typeof document !== 'undefined' && !document.getElementById('css-diplomacy')) {
    const s = document.createElement('style'); s.id = 'css-diplomacy'; s.textContent = CSS; document.head.append(s);
  }
  const { ids } = namesOf(ctx);
  sel = ids.length > 1 ? (ctx.me === 0 ? 1 : 0) : 0;
  if (ctx.args?.nation != null) { const i = ids.indexOf(ctx.args.nation); if (i >= 0) sel = i; }
  el.innerHTML = '<section class="scr-diplomacy"></section>';
  onClick = (e) => {
    const p = e.target.closest('.dp-pick');
    if (p) { sel = Number(p.dataset.n); ctxRef.bus?.emit?.('select', { type: 'nation', id: namesOf(ctxRef).ids[sel] }); loadMoves(ctxRef, sel, ctxRef.store.week ?? 0); return; }
    const pr = e.target.closest('.dp-prop');
    if (pr && !pr.disabled) { ctxRef.send({ kind: 'proposeAgreement', args: { to: pr.dataset.to, kind: pr.dataset.kind } }); return; }
    const em = e.target.closest('.dp-emb');
    if (em) {
      openDialog({ title: 'Embargo', icon: 'barred-gate',
        body: `<p>${icon('warning')}Stop all trade with ${esc(em.dataset.to)} for 52 weeks? Relations fall (−35 while it lasts). You can lift it on the Trade screen.</p>`,
        actions: [{ label: 'Embargo', icon: 'barred-gate', kind: 'neg', onClick: () => ctxRef.send({ kind: 'override', args: { kind: 'embargo', target: em.dataset.to } }) },
          { label: 'Not now', icon: 'close' }] });
    }
  };
  el.addEventListener('click', onClick);
  draw(ctx.store.snap, ctx);
  loadMoves(ctx, sel, ctx.store.week ?? 0);
}

export function update(snap, ctx) {
  if (!el) return;
  ctxRef = ctx;
  if (sel >= 0 && (snap?.week ?? 0) - movesWeek >= 4) loadMoves(ctx, sel, snap?.week ?? 0);   // live, once a month
  const key = JSON.stringify([Array.from(snap?.arrays?.relations ?? [], (v) => Math.round(v)), Array.from(snap?.arrays?.phase ?? []),
    Array.from(snap?.arrays?.conf ?? [], (v) => Math.round(v)), sel]);
  if (key === lastKey) return;
  lastKey = key;
  draw(snap, ctx);
}

export function unmount() {
  if (el && onClick) el.removeEventListener('click', onClick);
  if (el) el.innerHTML = '';
  el = null; ctxRef = null; onClick = null; movesFor = -1;
}
