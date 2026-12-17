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
import { reasonText, reasonNamer } from '../kit/reasons.js';
import { num, MINUS, money } from '../kit/fmt.js';
import { openDialog } from '../kit/dialog.js';
import { table } from '../kit/table.js';

export const id = 'diplomacy';

/** Static mirror of core/finance/banks.js PHASE_IDS (pinned by tests/p9-politics-people.test.js). */
export const PHASE_IDS = Object.freeze(['recovery', 'expansion', 'overheating', 'panic', 'depression']);
/** Agreement kinds (P5-politics s.10.2) with the relations each needs. */
export const AGREEMENTS = Object.freeze([
  { kind: 'treaty', label: 'Treaty', icon: 'scroll', rel: 20 }, { kind: 'pact', label: 'Trade Agreement', icon: 'trade', rel: 40 },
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

/**
 * answerHtml(ans, igName) -> bible s.15 "each answer's score": once relations pass a proposal's line, the nation answers
 * by its Interests' clout x (stance on Free trade - stance on its own tariff law); accept iff the sum is 0 or more. Lists
 * the two largest parts each way. Pure.
 */
export function answerHtml(ans, igName = (x) => x) {
  if (!ans || !Number.isFinite(ans.score)) return '';
  const yes = ans.score >= 0;
  const parts = (ans.parts ?? []).filter((p) => Math.abs(p.v) >= 0.005);
  const pos = parts.filter((p) => p.v > 0).sort((a, b) => b.v - a.v).slice(0, 2), neg = parts.filter((p) => p.v < 0).sort((a, b) => a.v - b.v).slice(0, 2);
  const say = (p, w) => `${esc(igName(p.id))} ${w} (${p.v > 0 ? '+' : '−'}${num(Math.abs(p.v), 2)})`;
  const why = [...pos.map((p) => say(p, 'want freer trade')), ...neg.map((p) => say(p, 'want their tariffs kept'))].join('; ');
  if (ans.freeTrade) return `<p class="ig-row">${icon('check')}<span class="tn tn-pos">Their answer: accepts</span> once relations reach a proposal's line <small>(their tariff law is already Free Trade, so no Interest Group objects)</small></p>`;
  return `<p class="ig-row">${icon(yes ? 'check' : 'cross')}<span class="tn tn-${yes ? 'pos' : 'neg'}">Their answer: ${yes ? 'accepts' : 'refuses'}</span> once relations reach a proposal's line <small>(score ${yes ? '+' : '−'}${num(Math.abs(ans.score), 2)}${why ? `: ${why}` : ''})</small></p>`;
}

/** swayHtml(sway, nid) -> "Sway: yours over them N · theirs over you M" (bible s.15), with the orbit line called out. */
export function swayHtml(sway, nid, meId = null) {
  const o = sway.over?.[nid], u = sway.under?.[nid], line = sway.orbit ?? 60;
  if (!Number.isFinite(o) || !Number.isFinite(u)) return '';
  // night 3: each figure opens its sway ledger (pull:a:b = imports share + bonds held + union; the bible s.3 Spheres lens's "sway ledger")
  const part = (v, who, ex) => `<span class="num${v >= line ? ' tn tn-warn' : ''}${ex ? ` ex" data-explain="${esc(ex)}" tabindex="0` : ''}">${esc(num(v, 0))}</span> ${who}${v >= line ? ' (in Power Bloc)' : ''}`;
  return `<p class="ig-row">${icon('crown')}Sway: yours over them ${part(o, '', meId ? `pull:${meId}:${nid}` : null)}· theirs over you ${part(u, '', meId ? `pull:${nid}:${meId}` : null)}<small> (of 100; Power Bloc at ${esc(num(line, 0))})</small></p>`;
}

/** matrixHtml(ids, names, rel, me, sel) -> the relations web (rows and columns in nations order). */
export function matrixHtml(ids, names, rel, me = 0, sel = -1, filt = 'all', hide = null) {
  const nN = ids.length;
  const has = !!rel && rel.length >= nN * nN;
  // night 3: rows and columns skip non-nations (the 'unclaimed' unorganised territory, playable false); indices stay
  const vis = (n) => !hide?.has?.(n);
  const head = `<tr><th></th>${ids.map((nid, m) => !vis(m) ? '' : `<th scope="col"${m === me ? ' class="mec"' : ''} title="${esc(names[m])}">${icon('flag', { label: names[m] })}${esc(shortName(names[m]))}${m === me ? ' <small>(you)</small>' : ''}</th>`).join('')}</tr>`;
  const body = ids.map((nid, n) => !vis(n) ? '' : `<tr class="${n === me ? 'me' : ''}${n === sel ? ' sel' : ''}"><th scope="row"><button type="button" class="dp-pick" data-n="${n}" title="${esc(names[n])}">${icon('flag')}${esc(shortName(names[n]))}</button></th>`
    + ids.map((_, m) => !vis(m) ? '' : `<td${m === me ? ' class="mec"' : ''}>${n === m ? '<span class="na">·</span>' : has ? relChip(rel[n * nN + m], `relations:${ids[n]}:${ids[m]}`) : notYet()}</td>`).join('') + '</tr>').join('');
  // bible s.15 "filter to 'my relations' or 'between others'": my row only, or every row and column but mine
  const fb = [['all', 'All'], ['my', 'My relations'], ['oth', 'Between others']].map(([k, l]) => `<button type="button" class="dp-f${k === filt ? ' on' : ''}" data-f="${k}" aria-pressed="${k === filt}">${esc(l)}</button>`).join('');
  return `<div class="dp-fs">${icon('flag')}${fb}</div><div class="dp-wrap f-${esc(filt)}"><table class="kt dp-mx"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
}

/** nationCardHtml({ ...}) -> the card of nation m seen by the player (me). moves = reason records (null = loading). */
export function nationCardHtml({ ids, names, me, m, rel, phase, conf, moves, ctxName, ag = null, debts = null, igName = (x) => x, tables = null }) {
  const nN = ids.length, nid = ids[m];
  if (m == null || m < 0 || m >= nN) return `<p class="lw-dim">${icon('info')}Pick a nation in the table to see its card.</p>`;
  const self = m === me;
  const r = !self && rel && rel.length >= nN * nN ? rel[me * nN + m] : undefined;
  const ph = Number.isInteger(phase?.[m]) ? PHASE_IDS[phase[m]] : null;
  const phHtml = ph ? (() => { const t = phaseTone(ph); return `<span class="chip ${t.cls}" data-explain="phase:${esc(nid)}">${icon(PHASE_ICON[ph])}${esc(ph)}</span>`; })() : notYet();
  const movesHtml = moves == null ? `<p class="lw-dim">${icon('timer')}loading…</p>`
    : moves.length ? `<ul class="dp-moves">${groupMoves(moves.map((rec) => ({ week: rec.week, t: reasonText(rec, { name: ctxName }) }))).slice(0, MOVES).map((m) =>
      `<li>${icon(m.t.icon)}<small class="count">wk ${esc(m.week)}</small> ${esc(m.t.text)}${m.n > 1 ? ` <b class="count">×${m.n}</b>` : ''}</li>`).join('')}</ul>`
      : `<p class="lw-dim">${icon('info')}No recorded moves yet.</p>`;
  const acts = self ? '' : `<div class="dp-acts">${AGREEMENTS.map((a) => {
    // night 3: below the relations line the button sent a proposal that was always rejected ("relations too poor")
    const low = Number.isFinite(r) && r < a.rel, off = !Number.isFinite(r) || low;
    return `<button type="button" class="dp-prop${low ? ' dp-low' : ''}" ${attrs({ 'data-kind': a.kind, 'data-to': nid, disabled: off, title: low ? `relations ${Math.round(r)}: needs ${a.rel} or more` : `needs relations ${a.rel} or more` })}>${icon(low ? 'lock' : a.icon)}${esc(a.label)} <small>≥ ${a.rel}</small></button>`;
  }).join('')}<button type="button" class="dp-emb" data-to="${esc(nid)}">${icon('barred-gate')}Embargo…</button><button type="button" class="dp-claim" data-to="${esc(nid)}">${icon('flag')}Claim a state…</button> <small class="lw-dim">loans and bonds are in Money</small></div>`;
  return `<article class="dp-card"><h3>${icon('flag', { size: 20 })}${esc(names[m])}${self ? ' <small>(you)</small>' : ''}</h3>`
    + (self ? '' : `<p class="ig-row">Relations with you ${relChip(r, `relations:${ids[me]}:${nid}`)}</p>`)
    + `<p class="ig-row">${icon('bank')}Credit phase ${phHtml} ${icon('gauge')}confidence ${value(conf?.[m], 'qty', { icon: null, explain: `conf:${nid}` })}</p>`
    + `<p class="ig-row">${icon('scroll')}Agreements ${self || !ag ? (self ? '<small>(see Trade › Agreements)</small>' : '…') : (() => {
      const a = ag.list.find((x) => x.nation === nid), w = ag.wars.find((x) => x.with === nid), k = ag.risk.find((x) => x.nation === nid);
      const bits = [];
      if (a?.kind) bits.push(`<b>${esc(a.kind)}</b> (tariffs cut ${Math.round(a.cut * 100)}%)`);
      if (a?.ally) bits.push(esc(a.ally));
      if (w) bits.push(`<span class="tn-neg">${icon('barred-gate', { size: 13 })}tariff war, ${esc(num(w.rounds, 0))} rounds</span>`);
      if (k) bits.push(`<span class="tn-warn">sells ${Math.round(k.share * 100)}% of its exports to you: retaliation likely</span>`);
      return bits.length ? bits.join(' · ') : '<small>none</small>';
    })()}</p>`
    + (self || !ag?.sway ? '' : swayHtml(ag.sway, nid, ids[me]))
    + (self || !ag?.answers ? '' : answerHtml(ag.answers[m], igName))
    + (self ? '' : debtsHtml(debts))
    + (ag?.intents ? intentionsHtml(ag.intents[m], tables) : '')
    + (self ? '' : (() => {   // bible s.15: private plans visible to pact partners only; the AI keeps no plan record to show yet
      const k = ag?.list?.find((x) => x.nation === nid)?.kind;
      return `<p class="ig-row">${lockChip(k === 'pact' || k === 'union' ? 'Private plans: not shared yet (the rival desks keep no plan record)' : 'Private plans: hidden (shared with Trade Agreement partners only)')}</p>`;
    })())
    + `<h4>${icon('log')}Recent moves</h4>${movesHtml}${acts}</article>`;
}

/**
 * intentionsHtml(intent, tables) -> bible s.15 "Intentions" from public plans: the nation's running law campaign
 * (law, progress) and the head of its State works queue ("Railway in Elelard to Halsund"). '' when none. Pure (night 3).
 */
export function intentionsHtml(intent, tables) {
  if (!intent) return '';
  const sName = (id) => tables?.states?.rows?.find((r) => r.id === id)?.name ?? id;
  const bName = (id) => tables?.buildings?.rows?.find((r) => r.id === id)?.name ?? String(id ?? '').replace(/_/g, ' ');
  const bits = [];
  if (intent.campaign) bits.push(`${icon('scales', { size: 13 })}enacts <b>${esc(intent.campaign.law ?? intent.campaign.group)}</b>${Number.isFinite(intent.campaign.progress) ? ` <small>(${esc(String(Math.round(Math.min(1, intent.campaign.progress) * 100)))}%)</small>` : ''}`);
  for (const w of intent.building ?? []) bits.push(`${icon('crane', { size: 13 })}is building a ${esc(bName(w.type).toLowerCase())} in ${esc(sName(w.state))}`);
  for (const w of intent.works ?? []) bits.push(`${icon('crane', { size: 13 })}plans a ${esc(bName(w.type).toLowerCase())} in ${esc(sName(w.state))}${w.to ? ` to ${esc(sName(w.to))}` : ''}`);
  return `<p class="ig-row dp-intent">${icon('log')}Intentions ${bits.length ? bits.join(' · ') : '<small>none announced</small>'}</p>`;
}

// night 3: matrix columns by short name ("Wensolmark", full name in the title): full names showed 3 of 9 columns at 1280
export const shortName = (n) => String(n ?? '').replace(/^.* of /, '');
const CSS = `.dp-mx td .chip.rel svg.ic{display:none}.dp-mx td{padding-left:3px;padding-right:3px}.dp-mx td .tn,.dp-mx td .chip{font-size:11px;padding:0 4px}.dp-mx thead th{font-size:12px}.dp-fs{display:flex;gap:4px;align-items:center;margin:6px 0}.dp-f{font-size:12px;padding:2px 8px}.dp-f.on{outline:1px solid var(--gold)}.dp-wrap.f-my tbody tr:not(.me){display:none}.dp-wrap.f-oth tr.me,.dp-wrap.f-oth .mec{display:none}.dp-wrap{overflow-x:auto}.dp-mx td,.dp-mx th{text-align:center}.dp-mx tr.me th{color:var(--gold)}.dp-mx tr.sel{background:#e2c27c14}
.dp-pick{background:transparent;border-color:transparent}.chip.rel{border-color:var(--rc);color:var(--rc)}
.rel-hostile{--rc:var(--rel-hostile)}.rel-cool{--rc:var(--rel-cool)}.rel-neutral{--rc:var(--rel-neutral)}.rel-cordial{--rc:var(--rel-cordial)}.rel-friendly{--rc:var(--rel-friendly)}
.dp-card{border:1px solid var(--line);border-radius:8px;padding:6px 12px;margin-top:10px;background:var(--card)}.dp-card h3,.dp-card h4{display:flex;gap:6px;align-items:center;margin:4px 0}
.ig-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:4px 0}.dp-moves{margin:0;padding-left:4px;list-style:none;max-height:260px;overflow-y:auto}
.dp-moves li{display:flex;gap:6px;align-items:center}.dp-acts{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:8px 0}.lw-dim{color:var(--dim)}`;

let debts = null;
let filt = 'all';
let el = null, ctxRef = null, sel = -1, moves = null, movesWeek = -99, movesFor = -1, onClick = null, lastKey = null, ag = null, agBusy = false;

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
    return reasonNamer(ctx.tables)(type, x);
  };
}

/** groupMoves(list of {week, t}) -> same week and same text folded into one line with n (night 3: "opened a credit line … 7.6%" ×3). */
export function groupMoves(list) {
  const out = [];
  for (const m of list) { const p = out[out.length - 1]; if (p && p.week === m.week && p.t.text === m.t.text) p.n++; else out.push({ ...m, n: 1 }); }
  return out;
}

/** Kinds that are a nation's own decisions (the card's "Recent moves"); building-level records (owners covering
 *  losses, levels reopening, wages, hiring) belong on the building and state pages, not here. */
const MOVE_KINDS = ['ai', 'law', 'research', 'diplo', 'bond', 'budget', 'event', 'central', 'politics', 'lend', 'bank', 'verdict'];

/** collapseRepeats(recs newest first) -> drops a record repeating a kept one (same kind, act, target) within 4 weeks
 *  ("campaigns for Parish relief" at wk 28 and wk 29: ai.campaign then law.campaign). Night 3. Pure; exported for tests. */
export function collapseRepeats(recs, weeks = 4) {
  const last = new Map();
  return recs.filter((r) => {
    // act + target, not kind: the cabinet's 'ai.campaign' and the applied 'law.campaign' a week later are one move
    const k = `${r.act}|${r.target?.type ?? ''}:${r.target?.id ?? ''}`;
    const w = last.get(k);
    last.set(k, r.week);   // a run of weekly repeats chains into one entry
    return !(w != null && w - r.week <= weeks);
  });
}

async function loadMoves(ctx, m, week) {
  const { ids } = namesOf(ctx);
  movesFor = m; movesWeek = week; moves = null;
  try {
    const [a, b, g] = await Promise.all([
      ctx.detail('reasons', null, { actor: { id: ids[m] }, kinds: MOVE_KINDS, limit: MOVES }),
      ctx.detail('reasons', null, { actor: { id: m }, kinds: MOVE_KINDS, limit: MOVES }),
      ctx.detail('agreements', null, {}).catch(() => null),
    ]);
    ag = g;
    debts = await ctx.detail('debtsWith', null, { other: ids[m] }).catch(() => null);
    if (movesFor !== m) return;
    const all = [...(a ?? []), ...(b ?? [])];
    const seen = new Set();
    // night 3: an AI event choice is two records, the cabinet's 'ai.event' and the card's 'event.choose' a week later;
    // keep the applied one ("chose Wait in Poor outlook" showed twice)
    const applied = new Set(all.filter((r) => r.kind === 'event' && r.act === 'choose').map((r) => `${r.target?.id}:${r.amount}`));
    moves = all.filter((r) => !(r.kind === 'ai' && r.act === 'event' && applied.has(`${r.target?.id}:${r.amount}`)))
      .filter((r) => { const k = JSON.stringify(r); if (seen.has(k)) return false; seen.add(k); return true; })
      .sort((x, y) => y.week - x.week);
    moves = collapseRepeats(moves).slice(0, MOVES);
  } catch { if (movesFor === m) moves = []; }
  lastKey = null;
  if (el && ctxRef?.store?.snap) draw(ctxRef.store.snap, ctxRef);
}

/** hegemonHtml(h, names) -> bible s.15 hegemon warning: crown + warning once a nation passes 1.5x the next or 20% of
 *  the continent's output (the others then draw together, relations +10); before that, how close the leader is. Pure. */
/** debtsHtml(d) -> bible s.15 "loans owed and held": their bonds and loans your banks hold, and yours they hold. Pure. */
// night 3: bible s.15 lists lend / borrow / buy bonds as actions; the engine leaves these to the banks (lendOpen), so say how it works
const LEND_NOTE = `<p class="ig-row">${icon('info')}<small class="lw-dim">Banks on both sides lend and buy bonds across the border on their own while relations stay above \u221225 and no embargo stands; an embargo stops it.</small></p>`;
export function debtsHtml(d) {
  if (!d) return '';
  if (!(d.theyOwe > 0) && !(d.weOwe > 0)) return `<p class="ig-row">${icon('bank')}<span>Money between you</span><small class="lw-dim">no bonds or loans either way</small></p>${LEND_NOTE}`;
  const part = (b, l) => [b > 0 ? `bonds ${money(b)}` : '', l > 0 ? `loans ${money(l)}` : ''].filter(Boolean).join(', ');
  return `<p class="ig-row">${icon('bank')}<span>Money between you</span>`
    + (d.theyOwe > 0 ? ` <span class="tn tn-pos" title="${esc(part(d.bondsHeld, d.loansHeld))}">they owe your banks ${esc(money(d.theyOwe))}</span>` : '')
    + (d.weOwe > 0 ? ` <span class="tn tn-warn" title="${esc(part(d.bondsOwed, d.loansOwed))}">you owe their banks ${esc(money(d.weOwe))}</span>` : '')
    + `</p>${LEND_NOTE}`;
}

export function hegemonHtml(h, nameOf, me) {
  if (!h) return '';
  if (h.nation) return `<p class="note tn tn-warn">${icon('crown')}${icon('warning', { size: 13 })}<b>${esc(nameOf(h.nation))}</b> is the continent's hegemon: ${Math.round(h.share * 100)}% of its output${h.ratio ? `, ${num(h.ratio, 1)}× the next` : ''}. `
    + `${h.nation === me ? 'The other nations draw together against you' : 'The other nations draw together against it'} (relations +${num(h.bonus, 0)} between them).</p>`;
  // night 3: at week 0 no output is counted yet, so the line read "the largest economy … has 0% of the continent's output"
  if (!(h.share > 0)) return `<p class="lw-dim">${icon('crown')}No hegemon. Output shares are counted from the first weeks of play; a hegemon needs ${Math.round((h.shareLine ?? 0.2) * 100)}% of the continent's output or ${num(h.next ?? 1.5, 1)}× the next.</p>`;
  return `<p class="lw-dim">${icon('crown')}No hegemon. The largest economy, ${esc(nameOf(h.leader))}, has ${Math.round(h.share * 100)}% of the continent's output${h.ratio ? ` and ${num(h.ratio, 2)}× the next` : ''}; a hegemon needs ${Math.round(h.shareLine * 100)}% or ${num(h.next, 1)}×.</p>`;
}

function draw(snap, ctx) {
  const { ids, names } = namesOf(ctx);
  if (!ag && !agBusy) { agBusy = true; ctx.detail('agreements', null, {}).then((g) => { ag = g; agBusy = false; lastKey = null; if (el) draw(ctxRef.store.snap, ctxRef); }).catch(() => { agBusy = false; }); }
  const nameOf = (nid) => names[ids.indexOf(nid)] ?? nid;
  const rel = snap?.arrays?.relations;
  const note = rel ? '' : `<p class="note tn tn-neutral">${icon('lock')}Relations: not yet (the diplomacy system is not running).</p>`;
  el.firstElementChild.innerHTML = `<h2>${icon('diplomacy', { size: 20 })}Diplomacy</h2>${note}`
    + `<p class="lw-dim">${icon('info')}Relations run from −100 to +100: Hostile below −40, Cool below −10, Neutral below 30, Cordial below 60, Friendly from 60.</p>`
    + hegemonHtml(ag?.hegemon, nameOf, ids[ctx.me])
    + matrixHtml(ids, names, rel, ctx.me, sel, filt, new Set(ids.map((nid, i) => (ctx.tables?.nations?.rows?.find((r) => r.id === nid)?.playable === false ? i : -1)).filter((i) => i >= 0)))
    + nationCardHtml({ ids, names, me: ctx.me, m: sel, rel, phase: snap?.arrays?.phase, conf: snap?.arrays?.conf, moves, ctxName: namer(ctx), ag, debts, tables: ctx.tables, igName: (g) => ctx.tables?.interest_groups?.rows?.find((r) => r.id === g)?.name ?? g });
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
    const f = e.target.closest('.dp-f');
    if (f) { filt = f.dataset.f; lastKey = null; draw(ctxRef.store.snap, ctxRef); return; }
    const p = e.target.closest('.dp-pick');
    if (p) { sel = Number(p.dataset.n); ctxRef.bus?.emit?.('select', { type: 'nation', id: namesOf(ctxRef).ids[sel] }); loadMoves(ctxRef, sel, ctxRef.store.week ?? 0); return; }
    const pr = e.target.closest('.dp-prop');
    if (pr && !pr.disabled) { ctxRef.send({ kind: 'proposeAgreement', args: { to: pr.dataset.to, kind: pr.dataset.kind } }); return; }
    const cl = e.target.closest('.dp-claim');
    if (cl) { claimDialog(cl.dataset.to); return; }
    const em = e.target.closest('.dp-emb');
    if (em) {
      openDialog({ title: 'Embargo', icon: 'barred-gate',
        body: `<p>${icon('warning')}Stop all trade with ${esc(namesOf(ctxRef).names?.[namesOf(ctxRef).ids.indexOf(em.dataset.to)] ?? em.dataset.to)} for 26 weeks? Relations fall (−35 while it lasts). You can lift it or renew it on the Trade screen.</p>`,
        actions: [{ label: 'Embargo', icon: 'barred-gate', kind: 'neg', onClick: () => ctxRef.send({ kind: 'override', args: { kind: 'embargo', target: em.dataset.to } }) },
          { label: 'Not now', icon: 'close' }] });
    }
  };
  el.addEventListener('click', onClick);
  draw(ctx.store.snap, ctx);
  loadMoves(ctx, sel, ctx.store.week ?? 0);
}

/**
 * claimHtml(d) -> the body of the claim dialog: the holder's states on the player's border, each with the power ratio
 * (yours ÷ theirs with allies and guarantors; >= bar takes the state at month end) and a Press button or the refusal.
 */
const CLAIM_WHY = { no_border: 'not on your border', capital: 'their capital', last_state: 'their last state', pending: 'a claim is already pending',
  cooldown: 'one claim a year', not_foreign: 'already yours', politics: 'diplomacy not running', nation: '—' };
export function claimHtml(d) {
  if (!d || !Array.isArray(d.states)) return `<p>${notYet('claims')}</p>`;
  if (!d.states.length) return `<p class="lw-dim">${icon('info')}None of their states borders yours.</p>`;
  const head = `<p>Your claim power ${esc(money(d.power ?? 0))} (a year's output, yours and your allies'). A claim takes the state at the month end only if your power is at least ${esc(String(d.bar))}× theirs; either way relations fall by ${esc(String(-(d.rel ?? -25)))} for 5 years.`
    + `${d.coolLeft > 0 ? ` <b>Next claim in ${esc(String(d.coolLeft))} weeks.</b>` : ''}${d.pending?.length ? ` <b>Pending: ${esc(d.pending.join(', '))}.</b>` : ''}</p>`;
  const rows = d.states.map((s) => {
    const ok = Number.isFinite(s.ratio) && s.ratio >= d.bar;
    const r = Number.isFinite(s.ratio) ? `${num(s.ratio, 2)}×` : '—';
    return { key: s.state, sv: { s: s.name.toLowerCase(), p: Number.isFinite(s.ratio) ? s.ratio : null }, cells: { s: `${icon('state')}${esc(s.name)}`, p: `<span class="tn ${ok ? 'tn-pos' : 'tn-neg'}">${esc(r)}</span>`,
      a: `${s.code ? `<small class="lw-dim">${esc(CLAIM_WHY[s.code] ?? s.code)}</small>` : `<button type="button" data-press="${esc(s.state)}">${icon('flag')}Press claim${ok ? '' : ' (will fail)'}</button>`}` } };
  });
  return head + table({ sortId: 'claims', cols: [{ key: 's', sort: true, label: 'State' }, { key: 'p', sort: true, label: 'Power ratio', num: true }, { key: 'a', label: '' }], rows });
}

function claimDialog(holder) {
  const send = (state) => ctxRef.send({ kind: 'press_claim', args: { state } });
  ctxRef.detail('claims', null, { holder }).then((d) => {
    const name = namesOf(ctxRef).names?.[namesOf(ctxRef).ids.indexOf(holder)] ?? holder;
    openDialog({ title: `Claim a state of ${name}`, icon: 'flag', body: claimHtml(d), actions: [{ label: 'Close', icon: 'close' }] });
    const root = [...document.querySelectorAll('.dlg')].at(-1);
    root?.addEventListener?.('click', (e) => {
      const b = e.target.closest?.('[data-press]');
      if (!b) return;
      send(b.dataset.press);
      b.replaceWith(Object.assign(document.createElement('small'), { textContent: 'claim pressed: judged at the month end' }));
    });
  }).catch(() => openDialog({ title: 'Claim a state', icon: 'flag', body: `<p>${notYet('claims (worker detail)')}</p>`, actions: [{ label: 'Close', icon: 'close' }] }));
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
