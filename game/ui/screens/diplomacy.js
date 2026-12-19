// Diplomacy (P9 U8; specs/P9-screens.md s.8 T19, design ui_screens.md s.15), in Victoria 3's nation-panel shape: a head plate
// (our average standing, then tiles for the largest economy, agreements, tariff wars and your bloc), two tabs (Nations, Moves),
// and one sortable row per nation that unfolds into its card: credit phase, agreements, sway, their answer, money between you,
// intentions, private plans, its relations with the others, recent moves and the pact buttons. Relations are P5 `relations`
// (NN, −100..100) with the word and signed number (VL --rel-*: Hostile < −40 ≤ Cool < −10 ≤ Neutral < 30 ≤ Cordial < 60 ≤ Friendly).
// Agreements go to P5-politics `proposeAgreement { to, kind }`; embargo to P2 `override { kind: 'embargo' }`.
//
// Pure builders (Node-testable): relBand(v), relChip(v, explain), relListHtml(...), nationCardHtml(...).

import { esc, attrs } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { notYet, lockChip, value } from '../kit/chips.js';
import { phaseTone, PHASE_ICON } from '../kit/tone.js';
import { reasonText, reasonNamer } from '../kit/reasons.js';
import { num, MINUS, money } from '../kit/fmt.js';
import { openDialog } from '../kit/dialog.js';
import { table } from '../kit/table.js';
import { goodName, openLink } from '../kit/pricetip.js';
import { crossBorder } from './trade.js';
import { vpState, vpTile, vpHead, vpTabs, vpStrip, vpRow, vpSorted, vpBind, vpEmpty, vpCss } from '../kit/vpanel.js';
import { AGREEMENTS, weeksToReach, countryActions, actionsHtml, relBreakdown, breakdownHtml, driftArrow, COUNTRY_CSS } from './country.js';

export const id = 'diplomacy';

/** Static mirror of core/finance/banks.js PHASE_IDS (pinned by tests/p9-politics-people.test.js). */
export const PHASE_IDS = Object.freeze(['recovery', 'expansion', 'overheating', 'panic', 'depression']);
/** Agreement kinds (P5-politics s.10.2) with the relations each needs: defined in country.js (the country panel and the right-click menus share them). */
export { AGREEMENTS, weeksToReach };
export const MOVES = 20;
const CARD_MOVES = 6;

const BANDS = [
  { k: 'hostile', word: 'Hostile', hi: -40, ar: '▼' }, { k: 'cool', word: 'Cool', hi: -10, ar: '▼' }, { k: 'neutral', word: 'Neutral', hi: 30, ar: '■' },
  { k: 'cordial', word: 'Cordial', hi: 60, ar: '▲' }, { k: 'friendly', word: 'Friendly', hi: Infinity, ar: '▲' },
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

/** relMini(v) -> the short chip of a row: arrow and signed number, the band word on hover. */
export function relMini(v) {
  const b = relBand(v);
  if (!b) return '<span class="na">—</span>';
  return `<span class="chip rel rel-${b.k}" title="${esc(`${b.word}: relations ${relSigned(v)}`)}"><b class="ar">${b.ar}</b>${relSigned(v)}</span>`;
}

const sayIg = (p, w, igName) => `${igName(p.id)} ${w} (${p.v > 0 ? '+' : MINUS}${num(Math.abs(p.v), 2)})`;

/**
 * answerHtml(ans, igName) -> the nation's answer to a proposal once relations pass its line, one line with the score in its hover:
 * its Interests' clout x (stance on Free trade - stance on its own tariff law); accept iff the sum is 0 or more.
 */
export function answerHtml(ans, igName = (x) => x) {
  if (!ans || !Number.isFinite(ans.score)) return '';
  const yes = ans.score >= 0;
  const parts = (ans.parts ?? []).filter((p) => Math.abs(p.v) >= 0.005);
  const pos = parts.filter((p) => p.v > 0).sort((a, b) => b.v - a.v).slice(0, 2), neg = parts.filter((p) => p.v < 0).sort((a, b) => a.v - b.v).slice(0, 2);
  const why = [...pos.map((p) => sayIg(p, 'want freer trade', igName)), ...neg.map((p) => sayIg(p, 'want their tariffs kept', igName))].join('; ');
  const tip = ans.freeTrade ? `Once relations reach a proposal's line they accept: their tariff law is already Free Trade, so no Interest Group objects.`
    : `Once relations reach a proposal's line: score ${yes ? '+' : MINUS}${num(Math.abs(ans.score), 2)}${why ? `: ${why}` : ''}. They accept when the score is 0 or more.`;
  const ok = ans.freeTrade || yes;
  return `<p class="ig-row" title="${esc(tip)}">${icon(ok ? 'check' : 'cross')}<span class="tn tn-${ok ? 'pos' : 'neg'}">Their answer: ${ok ? 'accepts' : 'refuses'}</span></p>`;
}

/** swayHtml(sway, nid) -> "Sway: yours over them N · theirs over you M"; the Power Bloc line is in the hover. */
export function swayHtml(sway, nid, meId = null) {
  const o = sway.over?.[nid], u = sway.under?.[nid], line = sway.orbit ?? 60;
  if (!Number.isFinite(o) || !Number.isFinite(u)) return '';
  const part = (v, ex) => `<span class="num${v >= line ? ' tn tn-warn' : ''}${ex ? ` ex" data-explain="${esc(ex)}" tabindex="0` : ''}">${v >= line ? icon('crown', { size: 12 }) : ''}${esc(num(v, 0))}</span>`;
  return `<p class="ig-row" title="${esc(`Sway is out of 100; a nation at ${num(line, 0)} or more is in the other's Power Bloc.`)}">${icon('crown')}Sway: yours over them ${part(o, meId ? `pull:${meId}:${nid}` : null)} · theirs over you ${part(u, meId ? `pull:${nid}:${meId}` : null)}</p>`;
}

/** relListHtml(ids, names, rel, n, hide) -> nation n's relations with every other nation, one compact chip each (the old matrix row). */
export function relListHtml(ids, names, rel, n, hide = null) {
  const nN = ids.length;
  if (!rel || rel.length < nN * nN) return notYet();
  return `<div class="dp-rl">${ids.map((nid, m) => (m === n || hide?.has?.(m) ? '' : `<span class="dp-rr" title="${esc(`${names[n]} and ${names[m]}`)}"><span class="dp-rn">${icon('flag', { size: 12 })}${esc(shortName(names[m]))}</span>${relMini(rel[n * nN + m])}</span>`)).join('')}</div>`;
}

const dpKv = (ic, label, html, tip = '') => `<div class="vp-kv"${tip ? ` title="${esc(tip)}"` : ''}>${icon(ic, { size: 14 })}<span class="k">${esc(label)}</span>${html}</div>`;

/** nationCardHtml({ ...}) -> the unfolded card of nation m seen by the player (me). moves = reason records (null = loading). */
export function nationCardHtml({ ids, names, me, m, rel, phase, conf, moves, ctxName, ag = null, debts = null, igName = (x) => x, tables = null, hide = null, trade = null, bare = false }) {
  const nN = ids.length, nid = ids[m];   // bare: the country view shows relations, the answer and the actions itself
  if (m == null || m < 0 || m >= nN) return `<p class="vp-empty">${icon('info')}Pick a nation.</p>`;
  const self = m === me;
  const r = !self && rel && rel.length >= nN * nN ? rel[me * nN + m] : undefined;
  const ph = Number.isInteger(phase?.[m]) ? PHASE_IDS[phase[m]] : null;
  const phHtml = ph ? (() => { const t = phaseTone(ph); return `<span class="chip ${t.cls}" data-explain="phase:${esc(nid)}">${icon(PHASE_ICON[ph])}${esc(ph)}</span>`; })() : notYet();
  const shown = moves == null ? null : groupMoves(moves.map((rec) => ({ week: rec.week, t: reasonText(rec, { name: ctxName }) }))).slice(0, MOVES);
  const movesHtml = shown == null ? `<p class="vp-empty">${icon('timer')}loading…</p>`
    : shown.length ? `<ul class="dp-moves">${shown.slice(0, CARD_MOVES).map((x) => `<li title="${esc(x.t.text)}">${icon(x.t.icon)}<small class="count">wk ${esc(x.week)}</small> <span>${esc(x.t.text)}${x.n > 1 ? ` <b class="count">×${x.n}</b>` : ''}</span></li>`).join('')}</ul>`
      + (shown.length > CARD_MOVES ? `<button type="button" class="dp-allmoves" data-mv="${esc(nid)}">${icon('log', { size: 13 })}All ${shown.length} moves</button>` : '')
      : `<p class="vp-empty">${icon('info')}No recorded moves yet.</p>`;
  const emb = self ? null : ag?.embassy?.to?.[nid] ? { ...ag.embassy, ...ag.embassy.to[nid] } : null;
  const acts = self || bare ? '' : `<div class="vp-acts dp-acts">${AGREEMENTS.map((a) => {
    // below the relations line the button would send a proposal that is always rejected: locked, with the reason on hover
    const low = Number.isFinite(r) && r < a.rel, off = !Number.isFinite(r) || low;
    const wk = low ? weeksToReach(a.rel - r, emb) : null;
    return `<button type="button" class="dp-prop${low ? ' dp-low' : ''}" ${attrs({ 'data-kind': a.kind, 'data-to': nid, disabled: off, title: low ? `relations ${Math.round(r)}: needs ${a.rel} or more${wk ? `; ${wk.title}` : ''}` : `needs relations ${a.rel} or more` })}>${icon(low ? 'lock' : a.icon)}${esc(a.label)}${low ? `<small class="dp-need"> needs ${a.rel}${wk ? ` · ${wk.short}` : ''}</small>` : ''}</button>`;
  }).join('')}<button type="button" class="dp-emb" data-to="${esc(nid)}" title="Stops all trade with them for 26 weeks; relations fall (−35) while it lasts. Lift or renew it on the Trade screen.">${icon('barred-gate')}Embargo</button>${embassyButton(emb, nid)}<button type="button" class="dp-claim" data-to="${esc(nid)}" title="Press a claim on one of their border states">${icon('flag')}Claim a state…</button></div>`;
  const agLine = self || !ag ? (self ? '<small>(see Trade › Agreements)</small>' : '…') : (() => {
    const a = ag.list.find((x) => x.nation === nid), w = ag.wars.find((x) => x.with === nid), k = ag.risk.find((x) => x.nation === nid);
    const bits = [];
    if (a?.kind) bits.push(`<b title="tariffs cut ${Math.round(a.cut * 100)}%">${esc(a.kind)}</b>`);
    if (a?.ally) bits.push(esc(a.ally));
    if (w) bits.push(`<span class="tn tn-neg" title="tariff war, ${esc(num(w.rounds, 0))} rounds">${icon('barred-gate', { size: 13 })}tariff war</span>`);
    if (k) bits.push(`<span class="tn tn-warn" title="it sells ${Math.round(k.share * 100)}% of its exports to you">${icon('warning', { size: 13 })}retaliation likely</span>`);
    return bits.length ? bits.join(' · ') : '<small>none</small>';
  })();
  return `<article class="dp-card" data-nation="${esc(nid)}">`
    + (self || bare ? '' : dpKv('diplomacy', 'Relations', relChip(r, `relations:${ids[me]}:${nid}`)))
    + dpKv('bank', 'Credit', `${phHtml} ${icon('gauge', { size: 13 })}${value(conf?.[m], 'qty', { icon: null, explain: `conf:${nid}` })}`, 'Credit phase and bank confidence')
    + dpKv('scroll', 'Agreements', agLine)
    + (self || !ag?.sway ? '' : swayHtml(ag.sway, nid, ids[me]))
    + (self || bare || !ag?.answers ? '' : answerHtml(ag.answers[m], igName))
    + (self ? '' : debtsHtml(debts))
    + (self ? '' : embassyHtml(emb))
    + (self ? '' : tradeWithHtml(trade))
    + (ag?.intents ? intentionsHtml(ag.intents[m], tables) : '')
    + (self ? '' : (() => {   // private plans visible to pact partners only; the AI keeps no plan record to show yet
      const k = ag?.list?.find((x) => x.nation === nid)?.kind;
      return `<p class="ig-row" title="${esc('Plans are shared with Trade Agreement partners only.')}">${lockChip(k === 'pact' || k === 'union' ? 'Private plans: not shared yet' : 'Private plans: hidden')}</p>`;
    })())
    + `<div class="vp-kv dp-rel-h">${icon('flag', { size: 14 })}<span class="k">Their relations</span></div>${relListHtml(ids, names, rel, m, hide)}`
    + `<div class="vp-kv dp-rel-h">${icon('log', { size: 14 })}<span class="k">Recent moves</span></div>${movesHtml}${acts}</article>`;
}

// ---------------------------------------------------------------- Improve relations (V3 increase_relations)

const EMB_WHY = { self: 'that is you', decentralized: 'no government to open an embassy with', exists: 'already open', relations: 'relations are already 50 or more',
  goodwill: 'the embassy has earned all the goodwill it can (50)', war: 'a tariff war stands between you', embargo: 'an embargo stands between you' };

/** embassyButton(emb, nid) -> "Improve relations" (weekly cost) / "Recall embassy"; a disabled button says why in words. Pure. */
export function embassyButton(emb, nid) {
  if (!emb) return '';
  const cost = `${money(emb.cost ?? 0)} a week`;
  if (emb.on) return `<button type="button" class="dp-recall" data-to="${esc(nid)}" title="${esc(`Stop paying ${cost}. The goodwill earned stays.`)}">${icon('close')}Recall embassy <small>${esc(cost)}</small></button>`;
  const why = emb.blocked ? (EMB_WHY[emb.blocked] ?? emb.blocked) : null;
  return `<button type="button" class="dp-improve${why ? ' dp-low' : ''}" ${attrs({ 'data-to': nid, disabled: !!why, title: why ? `Improve relations: ${why}` : `An embassy lifts relations by ${num(emb.gain, 2)} a week for ${cost}, until they reach ${num(emb.end ?? 50, 0)}` })}>${icon(why ? 'lock' : 'diplomacy')}Improve relations <small>${esc(cost)}</small></button>`;
}

/** embassyHtml(emb) -> the card's embassy line: gain, goodwill earned, a stalled week; or the refusal in words. '' without data. Pure. */
export function embassyHtml(emb) {
  if (!emb) return '';
  const gw = num(emb.goodwill ?? 0, 1), tip = 'Goodwill is what Improve relations has earned between you; it stays when the embassy ends and counts toward where relations head.';
  if (emb.on) {
    return `<p class="ig-row" title="${esc(tip)}">${icon('diplomacy')}<span>Embassy</span> ${emb.stalled
      ? `<span class="tn tn-warn">${icon('warning', { size: 12 })}unpaid: the treasury is short, no gain this week</span>`
      : `<span class="tn tn-pos">${icon('up-arrow', { size: 12 })}+${esc(num(emb.gain, 2))} a week</span>`} · <span class="num">goodwill ${esc(gw)} / ${esc(num(emb.max ?? 50, 0))}</span></p>`;
  }
  return emb.goodwill > 0 ? `<p class="ig-row" title="${esc(tip)}">${icon('diplomacy')}<span>Goodwill earned</span> <span class="num">${esc(gw)} / ${esc(num(emb.max ?? 50, 0))}</span></p>` : '';
}

/**
 * tradeWithModel(store, tables, me, nid) -> { buy: [{ gid, name, value }], sell: [...] } the three largest goods you buy from and sell to
 * nation nid, £ a week at your prices: the same border-crossing shipments as the Trade tab's partner charts (trade.js crossBorder). Pure.
 */
export function tradeWithModel(store, tables, me, nid) {
  const st = store?.static, sn = st?.stateNation, ids = st?.ids ?? {};
  if (!sn || !store?.snap?.trade) return null;
  const by = { in: new Map(), out: new Map() };
  for (const c of crossBorder(store, me)) {
    if (c.other < 0 || ids.nations?.[sn[c.other]] !== nid) continue;
    const gid = ids.goods?.[c.g];
    if (gid) by[c.dir].set(gid, (by[c.dir].get(gid) ?? 0) + c.value);
  }
  const top = (m) => [...m].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([gid, value]) => ({ gid, name: goodName(tables, gid), value }));
  return { buy: top(by.in), sell: top(by.out) };
}

/** tradeWithHtml(trade) -> "Trade with them": top goods you buy and sell, £ a week, each opening Trade > Tariffs on that good. Pure. */
export function tradeWithHtml(trade) {
  if (!trade) return '';
  const row = (ic, ar, label, list) => `<p class="ig-row dp-tw">${icon(ic, { size: 14 })}<span>${label}</span> ${list.length ? list.map((g) => `<span class="dp-tg" title="${esc(`${g.name}: ${money(g.value)} a week. Open its tariffs`)}">${openLink('trade', { tab: 'tariff', good: g.gid }, `${icon(`g-${g.gid}`, { size: 16, label: g.name })}${esc(g.name)}`)} <b class="ar">${ar}</b><span class="num">${esc(money(g.value))}</span></span>`).join(' · ') : '<small class="lw-dim">nothing</small>'}</p>`;
  return `<div class="vp-kv dp-rel-h">${icon('trade', { size: 14 })}<span class="k">Trade with them</span><small class="lw-dim">£ a week</small></div>`
    + row('crate', '▼', 'You buy', trade.buy) + row('ship', '▲', 'You sell', trade.sell);
}

/**
 * intentionsHtml(intent, tables) -> "Intentions" from public plans: the nation's running law campaign
 * (law, progress) and the head of its State works queue ("Railway in Elelard to Halsund"). '' when none. Pure.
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

// short names ("Wensolmark"; the full name stays in the hover)
export const shortName = (n) => String(n ?? '').replace(/^.* of /, '');
const CSS = `${COUNTRY_CSS}
.chip.rel { border-color: var(--rc); color: var(--rc); }
.rel-hostile{--rc:var(--rel-hostile)}.rel-cool{--rc:var(--rel-cool)}.rel-neutral{--rc:var(--rel-neutral)}.rel-cordial{--rc:var(--rel-cordial)}.rel-friendly{--rc:var(--rel-friendly)}
.dp-card { display: flex; flex-direction: column; gap: 3px; min-width: 0; } .dp-card .ig-row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin: 2px 0; }
.dp-rel-h { margin-top: 4px; } .dp-rl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 2px 8px; } .dp-rr { display: flex; justify-content: space-between; gap: 4px; align-items: center; min-width: 0; }
.dp-rn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: flex; gap: 3px; align-items: center; min-width: 0; } .dp-rr .chip { font-size: 11px; padding: 0 4px; flex: none; }
.dp-moves { margin: 0; padding: 0; list-style: none; } .dp-moves li { display: flex; gap: 5px; align-items: baseline; } .dp-moves li > span { min-width: 0; overflow-wrap: anywhere; }
.dp-f { display: flex; flex-wrap: wrap; gap: 4px; margin: 4px 0 6px; } .dp-f button { font-size: 12px; padding: 1px 7px; } .dp-f button.on { outline: 1px solid var(--gold); }
.dp-feed { list-style: none; margin: 0; padding: 0; } .dp-feed li { display: flex; gap: 5px; align-items: center; padding: 3px 4px; border-bottom: 1px solid #00000055; font-size: 12.5px; min-width: 0; }
.dp-feed li > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .dp-feed b { flex: none; }
.dp-need { opacity: .8; } .dp-embic { display: inline-flex; vertical-align: middle; margin-left: 3px; color: var(--gold); } .dp-tg { white-space: nowrap; } .dp-tw { align-items: baseline; }
.dp-allmoves { align-self: flex-start; margin-top: 2px; } .lw-dim { color: var(--dim); }`;

const TABS = [{ id: 'nations', label: 'Nations' }, { id: 'moves', label: 'Moves' }];

let debts = {};
let el = null, ctxRef = null, ST = vpState('nations'), unbind = null, onClick = null, onRow = null, lastKey = null, ag = null, agBusy = false;
let country = null, brkBy = {}, sent = {};   // the country view: the nation open (id), its relations breakdown (explain entries), proposals sent this session
let movesBy = {}, movesWeek = -99, mvFilter = 'all', agDirty = null;   // agDirty: the week an embassy order was sent; the next week reloads the agreements

const namesOf = (ctx) => {
  const rows = ctx.tables?.nations?.rows ?? [];
  const ids = ctx.store.static?.ids?.nations ?? rows.map((r) => r.id);
  return { ids, names: ids.map((nid, i) => rows.find((r) => r.id === nid)?.name ?? rows[i]?.name ?? nid) };
};
const hideOf = (ctx, ids) => new Set(ids.map((nid, i) => (ctx.tables?.nations?.rows?.find((r) => r.id === nid)?.playable === false ? i : -1)).filter((i) => i >= 0));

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

/** groupMoves(list of {week, t}) -> same week and same text folded into one line with n ("opened a credit line … 7.6%" ×3). */
export function groupMoves(list) {
  const out = [];
  for (const m of list) { const p = out[out.length - 1]; if (p && p.week === m.week && p.t.text === m.t.text) p.n++; else out.push({ ...m, n: 1 }); }
  return out;
}

/** Kinds that are a nation's own decisions (the card's "Recent moves"); building-level records (owners covering
 *  losses, levels reopening, wages, hiring) belong on the building and state pages, not here. */
const MOVE_KINDS = ['ai', 'law', 'research', 'diplo', 'bond', 'budget', 'event', 'central', 'politics', 'lend', 'bank', 'verdict'];

/** collapseRepeats(recs newest first) -> drops a record repeating a kept one (same kind, act, target) within 4 weeks
 *  ("campaigns for Parish relief" at wk 28 and wk 29: ai.campaign then law.campaign). Pure; exported for tests. */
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

/** tidyMoves(a, b) -> two record lists of one nation, merged newest first without doubles. */
function tidyMoves(a, b) {
  const all = [...(a ?? []), ...(b ?? [])];
  const seen = new Set();
  // an AI event choice is two records, the cabinet's 'ai.event' and the card's 'event.choose' a week later; keep the applied one
  const applied = new Set(all.filter((r) => r.kind === 'event' && r.act === 'choose').map((r) => `${r.target?.id}:${r.amount}`));
  const moves = all.filter((r) => !(r.kind === 'ai' && r.act === 'event' && applied.has(`${r.target?.id}:${r.amount}`)))
    .filter((r) => { const k = JSON.stringify(r); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((x, y) => y.week - x.week);
  return collapseRepeats(moves).slice(0, MOVES);
}

async function loadMoves(ctx, week) {
  const { ids } = namesOf(ctx);
  movesWeek = week;
  try {
    const [g, ...per] = await Promise.all([ctx.detail('agreements', null, {}).catch(() => null), ...ids.flatMap((nid, m) => [
      ctx.detail('reasons', null, { actor: { id: nid }, kinds: MOVE_KINDS, limit: MOVES }).catch(() => []),
      ctx.detail('reasons', null, { actor: { id: m }, kinds: MOVE_KINDS, limit: MOVES }).catch(() => [])])]);
    if (g) ag = g;
    const next = {};
    ids.forEach((nid, m) => { next[nid] = tidyMoves(per[m * 2], per[m * 2 + 1]); });
    movesBy = next;
  } catch { /* keep the last */ }
  lastKey = null;
  if (el && ctxRef?.store?.snap) draw(ctxRef.store.snap, ctxRef);
}

function loadDebts(ctx, nid) {
  if (debts[nid] !== undefined) return;
  debts[nid] = null;
  ctx.detail('debtsWith', null, { other: nid }).then((d) => { debts[nid] = d; lastKey = null; if (el) draw(ctxRef.store.snap, ctxRef); }).catch(() => {});
}

const LEND_NOTE = 'Banks on both sides lend and buy bonds across the border on their own while relations stay above −25 and no embargo stands; an embargo stops it.';
/** debtsHtml(d) -> "loans owed and held": their bonds and loans your banks hold, and yours they hold (the lending rule on hover). Pure. */
export function debtsHtml(d) {
  if (!d) return '';
  if (!(d.theyOwe > 0) && !(d.weOwe > 0)) return `<p class="ig-row" title="${esc(LEND_NOTE)}">${icon('bank')}<span>Money between you</span><small class="lw-dim">nothing owed</small></p>`;
  const part = (b, l) => [b > 0 ? `bonds ${money(b)}` : '', l > 0 ? `loans ${money(l)}` : ''].filter(Boolean).join(', ');
  return `<p class="ig-row" title="${esc(LEND_NOTE)}">${icon('bank')}<span>Money between you</span>`
    + (d.theyOwe > 0 ? ` <span class="tn tn-pos" title="${esc(part(d.bondsHeld, d.loansHeld))}">${icon('up-arrow', { size: 12 })}they owe ${esc(money(d.theyOwe))}</span>` : '')
    + (d.weOwe > 0 ? ` <span class="tn tn-warn" title="${esc(part(d.bondsOwed, d.loansOwed))}">${icon('down-arrow', { size: 12 })}you owe ${esc(money(d.weOwe))}</span>` : '')
    + `</p>`;
}

/** hegemonText(h, nameOf, me) -> { warn, word, label, tip } for the standing tile: who leads, the hegemon rule as hover text. Pure. */
export function hegemonText(h, nameOf, me) {
  if (!h) return null;
  if (h.nation) {
    return { warn: true, word: `${nameOf(h.nation)} ${Math.round(h.share * 100)}%`, label: 'hegemon',
      tip: `${nameOf(h.nation)} is the continent's hegemon: ${Math.round(h.share * 100)}% of its output${h.ratio ? `, ${num(h.ratio, 1)}× the next` : ''}. ${h.nation === me ? 'The other nations draw together against you' : 'The other nations draw together against it'} (relations +${num(h.bonus, 0)} between them).` };
  }
  const rule = `A hegemon needs ${Math.round((h.shareLine ?? 0.2) * 100)}% of the continent's output or ${num(h.next ?? 1.5, 1)}× the next economy.`;
  if (!(h.share > 0)) return { warn: false, word: '—', label: 'largest economy', tip: `No hegemon. Output shares are counted from the first weeks of play. ${rule}` };
  return { warn: false, word: `${nameOf(h.leader)} ${Math.round(h.share * 100)}%`, label: 'largest economy',
    tip: `No hegemon. The largest economy, ${nameOf(h.leader)}, has ${Math.round(h.share * 100)}% of the continent's output${h.ratio ? ` and ${num(h.ratio, 2)}× the next` : ''}. ${rule}` };
}

const PH_ORDER = Object.fromEntries(PHASE_IDS.map((p, i) => [p, i]));

function plateHtml(ctx, ids, rel, hide, nameOf) {
  const nN = ids.length, me = ctx.me;
  const others = ids.map((_, m) => m).filter((m) => m !== me && !hide.has(m));
  const has = rel && rel.length >= nN * nN && others.length;
  const avg = has ? others.reduce((a, m) => a + rel[me * nN + m], 0) / others.length : null;
  const b = relBand(avg);
  const big = b ? `<span class="chip rel rel-${b.k}"><b class="ar">${b.ar}</b>${b.word} · ${relSigned(avg)}</span>` : '<span class="na">—</span>';
  const held = (ag?.list ?? []).filter((x) => x.kind || x.ally), wars = ag?.wars ?? [];
  const hg = hegemonText(ag?.hegemon, nameOf, ids[me]);
  const bloc = ag?.sway?.over ? others.filter((m) => ag.sway.over[ids[m]] >= (ag.sway.orbit ?? 60)).length : null;
  const tiles = [
    vpTile(hg?.warn ? 'warning' : 'crown', esc(hg?.word ?? '—'), hg?.label ?? 'largest economy', hg?.tip ?? 'The continent\'s largest economy, and the hegemon rule.', hg?.warn ? 'warn' : ''),
    vpTile('scroll', esc(num(held.length, 0)), 'agreements', 'Treaties, trade agreements, unions, guarantees and alliances you hold'),
    vpTile('barred-gate', esc(num(wars.length, 0)), 'tariff wars', 'Tariff wars you are fighting', wars.length ? 'neg' : ''),
    bloc == null ? '' : vpTile('diplomacy', esc(num(bloc, 0)), 'in your bloc', `Nations your sway over reaches ${num(ag.sway.orbit ?? 60, 0)} of 100: they sit in your Power Bloc`),
  ].filter(Boolean);
  return vpHead({ ic: 'diplomacy', big, label: 'average relations', tip: 'Average of your relations with the other nations. Relations run from −100 to +100: Hostile below −40, Cool below −10, Neutral below 30, Cordial below 60, Friendly from 60.' }, tiles);
}

function nationsHtml(ctx, ids, names, rel, hide, snap) {
  const nN = ids.length, me = ctx.me;
  if (!rel) return vpEmpty(`${icon('lock')}Relations are not running yet.`);
  const rows = ids.map((_, m) => m).filter((m) => m !== me && !hide.has(m)).map((m) => {
    const nid = ids[m], a = ag?.list?.find((x) => x.nation === nid);
    const ph = Number.isInteger(snap?.arrays?.phase?.[m]) ? PHASE_IDS[snap.arrays.phase[m]] : null;
    return { m, nid, name: names[m], emb: ag?.embassy?.to?.[nid]?.on === true, r: rel[me * nN + m], npacts: (a?.kind ? 1 : 0) + (a?.ally ? 1 : 0), w: !!ag?.wars?.some((x) => x.with === nid), ph };
  });
  const sorted = vpSorted(rows, 'nations', ST, { name: (x) => x.name, rel: (x) => x.r, pacts: (x) => x.npacts, phase: (x) => (x.ph ? PH_ORDER[x.ph] : null) });
  const body = sorted.map((x) => {
    const t = x.ph ? phaseTone(x.ph) : null;
    return vpRow(ST, { id: x.nid, ic: 'flag', name: `<span${attrs({ 'data-open': 'diplomacy', 'data-args': JSON.stringify({ nation: x.nid }) })}>${esc(x.name)}</span>${x.emb ? ` <span class="dp-embic" title="${esc('You keep an embassy there (Improve relations)')}">${icon('diplomacy', { size: 12, label: 'your embassy' })}</span>` : ''}`, tip: `${x.name}: click to open its country panel and diplomatic actions`,
      cols: [relMini(x.r), `<span title="${esc(x.w ? 'agreements held, and a tariff war' : 'agreements held with them')}">${icon('scroll', { size: 13 })}${esc(num(x.npacts, 0))}${x.w ? ` <span class="tn tn-neg">${icon('barred-gate', { size: 12 })}</span>` : ''}</span>`,
        t ? `<span class="${t.cls}" title="${esc(`credit phase: ${x.ph}`)}">${icon(PHASE_ICON[x.ph])}</span>` : '<span class="na">—</span>'],
      more: '' });
  }).join('');
  return vpStrip('nations', [{ key: 'name', label: 'Nation', num: false }, { key: 'rel', label: 'Relation', tip: 'Relations with you' }, { key: 'pacts', label: 'Pacts', tip: 'Agreements held' }, { key: 'phase', label: 'Credit', tip: 'Credit phase' }], ST) + body;
}

function movesTabHtml(ctx, ids, names, hide) {
  const nm = namer(ctx);
  const list = [];
  ids.forEach((nid, m) => {
    if (hide.has(m) || (mvFilter !== 'all' && mvFilter !== nid)) return;
    for (const rec of movesBy[nid] ?? []) list.push({ name: shortName(names[m]), week: rec.week, t: reasonText(rec, { name: nm }) });
  });
  list.sort((a, b) => b.week - a.week);
  const opts = [['all', 'All'], ...ids.map((nid, m) => (hide.has(m) ? null : [nid, shortName(names[m])])).filter(Boolean)];
  const chips = opts.map(([k, l]) => `<button type="button" class="dp-mf${k === mvFilter ? ' on' : ''}" data-mf="${esc(k)}" aria-pressed="${k === mvFilter}">${esc(l)}</button>`).join('');
  return `<div class="dp-f">${chips}</div>` + (list.length
    ? `<ul class="dp-feed">${list.slice(0, 120).map((x) => `<li title="${esc(`${x.name}, week ${x.week}: ${x.t.text}`)}">${icon(x.t.icon, { size: 14 })}<small class="count">wk ${esc(x.week)}</small><b>${esc(x.name)}</b><span>${esc(x.t.text)}</span></li>`).join('')}</ul>`
    : vpEmpty(`${icon('info')}No recorded moves yet.`));
}

/** countryHeadHtml(...) -> the country panel's head: back arrow, flag, name, share of continent output, relations chip with its drift, their answer. Pure. */
export function countryHeadHtml({ name, nid, r, share, rank, drift, answer, me }) {
  const rc = relChip(r, me ? `relations:${me}:${nid}` : null);
  const dr = drift ? ` <span class="tn ${drift.cls}" title="Where relations are heading: the target of the terms below"><b class="ar">${drift.ar}</b> ${esc(drift.word)}</span>` : '';
  return `<div class="cp-head"><button type="button" class="cp-back" data-cp-back title="Back to the nations">${icon('back', { label: 'back' })}</button>${icon('flag', { size: 30 })}<span class="cp-nm"><b class="cp-n">${esc(name)}</b>`
    + `<small>${Number.isFinite(share) ? `${esc(num(share * 100, 0))}% of the continent's output${rank ? ` · #${esc(String(rank))}` : ''}` : 'output not counted yet'}</small></span></div>`
    + `<div class="cp-chips">${rc}${dr}${answer ?? ''}</div>`;
}

function countryHtml(ctx, ids, names, rel, hide, snap) {
  const nid = country, m = ids.indexOf(nid), me = ctx.me, nN = ids.length;
  const r = rel && rel.length >= nN * nN ? rel[me * nN + m] : NaN;
  const out = snap?.arrays?.outputYear, tot = out ? ids.reduce((a, _, k) => a + (out[k] || 0), 0) : 0;
  const rank = out && tot > 0 ? 1 + ids.filter((_, k) => out[k] > out[m]).length : null;
  const entry = brkBy[nid]?.entry, bd = relBreakdown(entry);
  const igName = (g) => ctx.tables?.interest_groups?.rows?.find((x) => x.id === g)?.name ?? g;
  const env = { store: ctx.store, me, agreements: ag };
  return countryHeadHtml({ name: names[m], nid, r, share: tot > 0 ? out[m] / tot : NaN, rank, drift: bd ? driftArrow(r, bd.target) : null, me: ids[me],
    answer: ag?.answers ? answerHtml(ag.answers[m], igName) : '' })
    + `<div class="vp-kv cp-h">${icon('diplomacy', { size: 14 })}<span class="k">Diplomatic actions</span></div>${actionsHtml(countryActions(env, nid, sent))}`
    + `<div class="vp-kv cp-h">${icon('scales', { size: 14 })}<span class="k">Why relations are ${Number.isFinite(r) ? esc(relSigned(r)) : '—'}</span></div>${breakdownHtml(bd)}`
    + tradeWithHtml(tradeWithModel(ctx.store, ctx.tables, me, nid))
    + nationCardHtml({ ids, names, me, m, rel, phase: snap?.arrays?.phase, conf: snap?.arrays?.conf, moves: movesBy[nid] ?? null, ctxName: namer(ctx), ag, debts: debts[nid] ?? null, tables: ctx.tables, hide, trade: null, bare: true, igName });
}

function loadBreak(ctx, nid) {
  const { ids } = namesOf(ctx), wk = ctx.store.snap?.week ?? 0;
  if (brkBy[nid]?.week === wk || brkBy[nid]?.busy === wk) return;
  brkBy[nid] = { ...(brkBy[nid] ?? {}), busy: wk };
  ctx.detail('explain', `relations:${ids[ctx.me]}:${nid}`).then((entry) => { brkBy[nid] = { entry, week: wk }; lastKey = null; if (el) draw(ctxRef.store.snap, ctxRef); }).catch(() => { brkBy[nid] = { ...(brkBy[nid] ?? {}), week: wk }; });
}

function openCountry(nid) {
  country = nid; loadDebts(ctxRef, nid); loadBreak(ctxRef, nid);
  ctxRef.bus?.emit?.('select', { type: 'nation', id: nid });
  lastKey = null; draw(ctxRef.store.snap, ctxRef);
}

function draw(snap, ctx) {
  if (!el) return;
  const { ids, names } = namesOf(ctx);
  if (!ag && !agBusy) { agBusy = true; ctx.detail('agreements', null, {}).then((g) => { ag = g; agBusy = false; lastKey = null; if (el) draw(ctxRef.store.snap, ctxRef); }).catch(() => { agBusy = false; }); }
  const nameOf = (nid) => names[ids.indexOf(nid)] ?? nid;
  const rel = snap?.arrays?.relations, hide = hideOf(ctx, ids);
  if (country && (!ids.includes(country) || hide.has(ids.indexOf(country)) || ids.indexOf(country) === ctx.me)) country = null;
  if (country) { el.firstElementChild.innerHTML = countryHtml(ctx, ids, names, rel, hide, snap); return; }
  const body = ST.tab === 'moves' ? movesTabHtml(ctx, ids, names, hide) : nationsHtml(ctx, ids, names, rel, hide, snap);
  el.firstElementChild.innerHTML = `${plateHtml(ctx, ids, rel, hide, nameOf)}${vpTabs(TABS, ST.tab)}${body}`;
}

export function mount(target, ctx) {
  el = target; ctxRef = ctx; lastKey = null; movesBy = {}; debts = {}; ST = vpState('nations'); mvFilter = 'all'; country = null; brkBy = {}; sent = {};
  vpCss('css-vp-diplomacy');
  if (typeof document !== 'undefined' && !document.getElementById('css-diplomacy')) {
    const s = document.createElement('style'); s.id = 'css-diplomacy'; s.textContent = CSS; document.head.append(s);
  }
  const { ids } = namesOf(ctx);
  if (ctx.args?.nation != null && ids.includes(ctx.args.nation) && ids.indexOf(ctx.args.nation) !== ctx.me) { country = ctx.args.nation; loadDebts(ctx, country); loadBreak(ctx, country); }
  el.innerHTML = '<section class="scr-diplomacy"></section>';
  const redraw = () => { lastKey = null; draw(ctxRef.store.snap, ctxRef); };
  unbind = vpBind(el, ST, redraw);
  onRow = (e) => {   // capture: a nation row opens its country panel instead of folding (V3: a country has its own panel)
    const row = e.target.closest?.('[data-vp-row]');
    if (row && !e.target.closest('button,a')) { e.stopPropagation(); openCountry(row.dataset.vpRow); }
  };
  el.addEventListener('click', onRow, true);
  onClick = (e) => {
    if (e.target.closest('[data-cp-back]')) { country = null; redraw(); return; }
    const tile = e.target.closest('.cp-tile');
    if (tile) {
      if (tile.disabled) return;
      if (tile.dataset.cpDialog === 'claim') { claimDialog(country); return; }
      if (tile.dataset.cpCmd) {
        const wk = ctxRef.store.snap?.week ?? 0;
        ctxRef.send(JSON.parse(tile.dataset.cpCmd));
        if (tile.dataset.cpSent) sent[tile.dataset.cpSent] = wk;
        if (tile.dataset.cpRefresh) agDirty = wk;
        redraw();
      }
      return;
    }
    const mv = e.target.closest('[data-mv]');
    if (mv) { mvFilter = mv.dataset.mv; ST.tab = 'moves'; redraw(); return; }
    const mf = e.target.closest('.dp-mf');
    if (mf) { mvFilter = mf.dataset.mf; redraw(); return; }
    const pr = e.target.closest('.dp-prop');
    if (pr && !pr.disabled) { ctxRef.send({ kind: 'proposeAgreement', args: { to: pr.dataset.to, kind: pr.dataset.kind } }); return; }
    const im = e.target.closest('.dp-improve');
    if (im && !im.disabled) { ctxRef.send({ kind: 'improveRelations', args: { to: im.dataset.to } }); agDirty = ctxRef.store.snap?.week ?? 0; return; }
    const rc = e.target.closest('.dp-recall');
    if (rc) { ctxRef.send({ kind: 'recallEmbassy', args: { to: rc.dataset.to } }); agDirty = ctxRef.store.snap?.week ?? 0; return; }
    const cl = e.target.closest('.dp-claim');
    if (cl) { claimDialog(cl.dataset.to); return; }
    const em = e.target.closest('.dp-emb');
    if (em) {
      ctxRef.send({ kind: 'override', args: { kind: 'embargo', target: em.dataset.to } });
    }
  };
  el.addEventListener('click', onClick);
  draw(ctx.store.snap, ctx);
  loadMoves(ctx, ctx.store.week ?? 0);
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
  if ((snap?.week ?? 0) - movesWeek >= 4) loadMoves(ctx, snap?.week ?? 0);   // live, once a month
  if (country) loadBreak(ctx, country);
  if (agDirty != null && (snap?.week ?? 0) > agDirty) {   // an embassy order was sent: the new state shows once it ran
    agDirty = null;
    ctx.detail('agreements', null, {}).then((g) => { ag = g; lastKey = null; if (el) draw(ctxRef.store.snap, ctxRef); }).catch(() => {});
  }
  const key = JSON.stringify([Array.from(snap?.arrays?.relations ?? [], (v) => Math.round(v)), Array.from(snap?.arrays?.phase ?? []),
    Array.from(snap?.arrays?.conf ?? [], (v) => Math.round(v)), Object.values(ag?.embassy?.to ?? {}).map((x) => (x.on ? 1 : 0) + (x.stalled ? 2 : 0)).join(''), country, snap?.week, (ctx.store.lists?.overrides ?? []).length]);
  if (key === lastKey) return;
  lastKey = key;
  draw(snap, ctx);
}

export function unmount() {
  if (el && onClick) el.removeEventListener('click', onClick);
  if (el && onRow) el.removeEventListener('click', onRow, true);
  unbind?.(); unbind = null;
  if (el) el.innerHTML = '';
  el = null; ctxRef = null; onClick = null; onRow = null;
}
