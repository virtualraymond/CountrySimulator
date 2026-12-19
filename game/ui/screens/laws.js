// Laws (P9 U8; specs/P9-screens.md s.8 T14, design ui_screens.md s.10), politics-screen layout (design/v3-reference
// 9-11): tabs Overview / Laws / Interest Groups.
//   Laws: the 17 law groups in three category columns (LAW_COLUMNS) under dim painted banners; each card the law in
//         force with its bronze statuette (law-<id>), grey group name, law name, step pips, campaign status.
//         Click a card: the law-group view (one group opened): the law in force on the left with For / Indifferent /
//         Against as Interest medallion rows with voice-share bars and its effects; every step on the right as a
//         wide card with for / against / indifferent bars and the campaign button.
//   Interest Groups: the full board (one row per group, every step, every Interest's table stances).
//   Overview: the campaign, each Interest against the laws in force, the Joint-stock / Taxation pointers.
// Campaigns go to P5-politics `startCampaign { lawGroup, step }` / `cancelCampaign {}` (P5-politics s.12). Reads `law`,
// `voice` (NL, NI) with ?. (R8): before P5 the board shows "not yet". Support shares: table stances weighted by Voice.
//
// Pure builders (Node-testable): lawModel(tables, snap, me), lawsHtml(model, tables, { me, tab, open }),
// groupHtml(model, tables, lg, { me }), supportOf(step, igs, voice), stanceMark(v), campaignOf(snap, me).

import { esc, attrs } from '../kit/html.js';
import { icon, iconTier } from '../kit/icons.js';
import { knownIn } from '../kit/known.js';
import { notYet, lockChip, chip, value } from '../kit/chips.js';
import { tone } from '../kit/tone.js';
import { pct, money } from '../kit/fmt.js';
import { sortRows, nextSort, sortAttrs, sortMark, SORT_CSS } from '../kit/sort.js';
import { openDialog } from '../kit/dialog.js';

import { lawEffects, effectCount, SOON } from '../kit/laweffects.js';

function effectsHtml(st) {
  const rows = lawEffects(st);
  const count = `<strong class="lw-count">${effectCount(rows)}</strong>`;
  return count + (rows.length ? `<dl class="lw-effects">${rows.map(([label, value, soon]) =>
    `<div${soon ? ' class="lw-soon"' : ''}><dt>${esc(label)}</dt><dd>${esc(value)}${soon ? ` <small>${esc(SOON)}</small>` : ''}</dd></div>`).join('')}</dl>` : '');
}

export const id = 'laws';

/** Law-group glyphs (law group ids, laws table): fallback when the bronze statuette art is missing. */
export const LG_GLYPH = Object.freeze({
  economic_system: '⚙', tariff: '🛃', monetary_standard: '🪙', banking: '🏦', working_hours: '⏱', combination: '✊',
  poor_relief: '🍲', land_reform: '🌾', immigration: '🧳', education: '📖', press: '📰', public_spending: '🏗',
  factory_smoke: '🏭', franchise: '🗳', patents: '💡', housing: '🏠', health_system: '⚕', bureaucracy: '🗂', church_and_state: '⛪', policing: '⚖', internal_security: '🛡',
});
/** Interest glyphs (interest_groups ids), drawn in the Interest's own colour (--ig-<id>). */
export const IG_GLYPH = Object.freeze({ millmasters: '🏭', squires: '🐎', exchange: '🏦', leagues: '✊', grange: '🌾', reform_clubs: '📢',
  petty_bourgeoisie: '🏪', armed_forces: '⚔️', devout: '⛪' });

/** The three category columns of the laws grid (law group ids) with their banner art. */
export const LAW_COLUMNS = Object.freeze([
  { id: 'state', name: 'Power Structure', banner: 'bn-parliament', groups: ['franchise', 'press', 'public_spending', 'immigration', 'bureaucracy', 'church_and_state', 'internal_security'] },
  { id: 'economy', name: 'Economy', banner: 'bn-bank', groups: ['economic_system', 'tariff', 'monetary_standard', 'banking', 'patents', 'land_reform'] },
  { id: 'society', name: 'Human Rights', banner: 'bn-street', groups: ['working_hours', 'combination', 'poor_relief', 'education', 'health_system', 'policing', 'factory_smoke', 'housing'] },
]);

/** glyph(g, label, colourVar?) -> an icon element (.ic, role img, aria-label) like the kit's third tier. */
export function glyph(g, label, colourVar = null) {
  return `<span class="ic ic-glyph" role="img" aria-label="${esc(label)}"${colourVar ? ` style="color:var(${colourVar})"` : ''}>${g}</span>`;
}
// night 3: the stance dots and the campaign dialog showed emoji (🏭 🐎 🏦) while the Interests screen and top bar use the
// enamel ig-<id> art; the art when it exists, the glyph otherwise
export const igIcon = (r) => (iconTier(`ig-${r.id}`) === 'art' ? icon(`ig-${r.id}`, { size: 18, label: r.name ?? r.id })
  : glyph(IG_GLYPH[r.id] ?? '👥', r.name ?? r.id, `--ig-${r.id}`));

/** lawIconId('tariff.free_trade_0') -> 'law-tariff-free_trade_0' (art id of the bronze statuette). */
export const lawIconId = (stepId) => `law-${String(stepId).replace(/\./g, '-')}`;

/** lawArt(step, group, size) -> the statuette (art) or the group glyph on a bronze disc. */
export function lawArt(step, g, size = 56) {
  const aid = lawIconId(step?.id ?? '');
  if (step && iconTier(aid) === 'art') return `<span class="lw-art" style="--sz:${size}px">${icon(aid, { size, label: step.name })}</span>`;
  return `<span class="lw-art lw-art-g" style="--sz:${size}px" role="img" aria-label="${esc(step?.name ?? g.name)}">${g.glyph}</span>`;
}

/** igMedal(r, size, extraAttrs) -> the Interest's enamel medallion (ig-<id> art, else its glyph on its colour). */
export function igMedal(r, size = 30, extra = '') {
  const aid = `ig-${r.id}`;
  const inner = iconTier(aid) === 'art' ? icon(aid, { size: Math.round(size * 0.9), label: r.name ?? r.id })
    : glyph(IG_GLYPH[r.id] ?? '👥', r.name ?? r.id);
  return `<span class="ig-med" style="--igc:var(--ig-${esc(r.id)});--sz:${size}px"${extra}>${inner}</span>`;
}

/** stanceMark(v) -> { sign, kind, word }: +2 ▲▲, +1 ▲ (pos, for), 0 · (neutral), −1 ▼, −2 ▼▼ (neg, against). */
export function stanceMark(v) {
  const x = Number.isFinite(v) ? Math.max(-2, Math.min(2, Math.round(v))) : 0;
  if (x > 0) return { sign: '▲'.repeat(x), kind: 'pos', word: x > 1 ? 'strongly for' : 'for' };
  if (x < 0) return { sign: '▼'.repeat(-x), kind: 'neg', word: x < -1 ? 'strongly against' : 'against' };
  return { sign: '·', kind: 'neutral', word: 'indifferent' };
}

/** campaignOf(snap, me) -> the player's campaign record when the snapshot carries one (P5 `campaign`, plain), else undefined. */
export function campaignOf(snap, me) {
  const c = snap?.campaign ?? snap?.arrays?.campaign;
  if (c === undefined) return undefined;
  if (Array.isArray(c)) return c[me] ?? null;
  return c;
}

/** lawModel(tables, snap, me) -> { groups: [{ id, name, glyph, steps, cur }], hasLaw, campaign, voice: { igId: share } | null }. */
export function lawModel(tables, snap, me = 0) {
  const rows = tables?.laws?.rows ?? [];
  const techs = new Map(tables?.techs?.rows?.map((t) => [t.id, t.name]));
  const known = knownIn(snap?.arrays?.tech, [...techs.keys()], me);
  const campaign = campaignOf(snap, me);
  const groups = [];
  const byId = new Map();
  for (const [row, r] of rows.entries()) {
    let g = byId.get(r.group);
    if (!g) { g = { id: r.group, name: r.groupName ?? r.group, order: r.groupOrder ?? groups.length + 1, steps: [] }; byId.set(r.group, g); groups.push(g); }
    const needs = known ? (r.needs ?? []).filter((id) => techs.has(id) && !known(id)) : [];
    const needNames = needs.map((id) => techs.get(id) ?? id);
    const lock = snap?.arrays?.lawLock?.[me * rows.length + row] ?? 0;
    g.steps.push({ cabinet:snap?.arrays?.cabinet?.[me], votes:snap?.government?.nation===me ? snap.government.votes?.[r.id] : null, movementRequired:snap?.government?.nation===me && snap.government.blocked.includes(r.id), lock, id: r.id, name: r.name ?? r.id, order: r.order, stances: r.stances ?? {}, needs, needNames, effects: r.effects ?? '' });
  }
  groups.sort((a, b) => a.order - b.order);
  for (const g of groups) g.steps.sort((a, b) => a.order - b.order);
  const law = snap?.arrays?.law;
  const nLG = groups.length;
  const hasLaw = !!law && nLG > 0 && law.length >= (me + 1) * nLG;
  groups.forEach((g, lg) => {
    g.glyph = LG_GLYPH[g.id] ?? '📜';
    const v = hasLaw ? law[me * nLG + lg] : undefined;
    g.cur = Number.isInteger(v) && v >= 0 && v < g.steps.length ? v : null;
    g.busy = !!campaign;
  });
  if (hasLaw && byId.get('press')?.cur < 2) {
    const liberties = byId.get('internal_security')?.steps.find(r => r.id === 'internal_security.guaranteed_liberties');
    if (liberties) {
      liberties.needs.push('press');
      liberties.needNames.push('Right of Assembly or Protected Speech');
    }
  }
  const igs = tables?.interest_groups?.rows ?? [];
  const vs = snap?.arrays?.voice, nI = igs.length;
  const voice = vs && nI && vs.length >= (me + 1) * nI ? Object.fromEntries(igs.map((r, g) => [r.id, vs[me * nI + g]])) : null;
  return { groups, hasLaw, campaign, voice };
}

/** canCampaign(group, step index) -> available for a new enactment on the Laws screen. */
const needMovement = `<small class="lw-needs">Below 25 legitimacy, an active movement must support this law. <button data-open="interests">Reform Government</button> <button data-open="laws" data-args='{"tab":"movements"}'>Movements</button></small>`;
export function canCampaign(g, k) {
  return g.cur != null && k !== g.cur && !g.busy && !g.steps?.[k]?.movementRequired && !g.steps?.[k]?.lock && !g.steps?.[k]?.needs?.length;
}

/** supportOf(step, igs, voice) -> { for, against, indiff (voice shares), igsFor, igsAgainst, igsIndiff: [{ r, s, v }], known }. */
export function supportOf(step, igs, voice) {
  const out = { for: 0, against: 0, indiff: 0, igsFor: [], igsAgainst: [], igsIndiff: [], known: !!voice };
  for (const [i,r] of igs.entries()) {
    if (step?.cabinet!=null && !(step.cabinet & (1<<i))) continue;
    const s = step?.votes?.[i] ?? step?.stances?.[r.id] ?? 0, v = voice ? (voice[r.id] ?? 0) : 0;
    const item = { r, s, v };
    if (s > 0) { out.for += v; out.igsFor.push(item); } else if (s < 0) { out.against += v; out.igsAgainst.push(item); } else { out.indiff += v; out.igsIndiff.push(item); }
  }
  for (const k of ['igsFor', 'igsAgainst', 'igsIndiff']) out[k].sort((a, b) => b.v - a.v || Math.abs(b.s) - Math.abs(a.s));
  return out;
}

/** gainDots(gains, igs) -> the dots of a campaign's stance gains (target minus current), as the running panel's "stance" figure. */
export function gainDots(gains, igs) {   // night 3: the dialog showed table stances (0 = indifferent) while the panel showed the gain (-1.0)
  return `<span class="lw-dots">${igs.map((r) => {
    const m = stanceMark(gains?.[r.id]);
    const t = tone(m.kind, { sign: m.sign });
    return `<span class="lw-dot ${t.cls}" title="${esc(`${r.name}: ${m.word} (${(gains?.[r.id] ?? 0).toFixed(1)} stance)`)}">${igIcon(r)}<b>${m.sign}</b></span>`;
  }).join('')}</span>`;
}

export function stanceDots(step, igs) {
  return `<span class="lw-dots">${igs.map((r) => {
    const m = stanceMark(step.stances?.[r.id]);
    const t = tone(m.kind, { sign: m.sign });
    return `<span class="lw-dot ${t.cls}" title="${esc(`${r.name}: ${m.word}`)}">${igIcon(r)}<b>${m.sign}</b></span>`;
  }).join('')}</span>`;
}

/** pips(k, n, cls) -> n small pips, the first k lit (V3 enactment phases and setbacks). Pure. */
export const pips = (k, n, cls) => `<span class="en-pips ${cls}" aria-label="${k} of ${n}">${Array.from({ length: n }, (_, i) => `<i${i < k ? ' class="on"' : ''}></i>`).join('')}</span>`;

const OUTCOME = Object.freeze({ pass: ['pos', 'passed', 'check'], advance: ['pos', 'advanced a phase', 'up-arrow'], debate: ['neutral', 'debated: no change', 'scales'], stall: ['neg', 'setback', 'warning'] });

/** chanceBar(o) -> the odds of one checkpoint (V3 enactment tooltip) as a stacked bar and a legend: passes, advances, debate, setback. Pure. */
export function chanceBar(o, { legend = true } = {}) {
  if (!o || !Number.isFinite(o.pass)) return '';
  const parts = [['pass', 'passes', o.pass, 'check'], ['adv', 'advances', o.adv, 'up-arrow'], ['debate', 'debate', o.debate, 'scales'], ['stall', 'setback', o.stall, 'warning']];
  return `<span class="en-odds" title="${esc(parts.map(([, w, v]) => `${w} ${pct(v)}`).join(', '))}">${parts.map(([k, , v]) => `<i class="en-${k}" style="width:${(Math.max(0, v) * 100).toFixed(1)}%"></i>`).join('')}</span>`
    + (legend ? `<span class="en-leg">${parts.map(([k, w, v, ic]) => `<span class="en-${k}">${icon(ic, { size: 12 })}${esc(w)} <b>${esc(pct(v))}</b></span>`).join('')}</span>` : '');
}

/** enactPanel(c, groups, me) -> the running enactment as V3 shows it: law, phases, setbacks, next checkpoint, its odds, the end chance, cost. */
export function enactPanel(c, groups, me = 0) {
  const lg = typeof c.lg === 'number' ? groups[c.lg] : null, target = lg?.steps?.[c.target];
  const nP = c.phases ?? 3, nS = c.maxSetbacks ?? 3, ph = c.phase ?? 0, sb = c.setbacks ?? 0;
  const iv = Number.isFinite(c.interval) ? c.interval : null, next = Number.isFinite(c.next) ? c.next : iv;
  const out = c.last ? OUTCOME[c.last] : null;
  const yrs = Math.round((c.cooldown ?? 104) / 52);
  return `<div class="en-panel">`
    + `<div class="en-top">${lg ? lawArt(target, lg, 48) : icon('tax', { size: 30 })}<div><small>${lg ? `Enacting · ${esc(lg.name)}` : 'Budget act'}</small><b>${esc(target?.name ?? (typeof c.lg === 'string' ? `${c.lg.slice(4)} tax` : '—'))}</b></div>`
    + (Number.isFinite(c.win) ? `<span class="en-win tn tn-${c.win >= 0.6 ? 'pos' : c.win >= 0.35 ? 'warn' : 'neg'}" data-explain="campaign:${esc(String(me))}" tabindex="0" title="Chance the law passes in the end, at today's odds">${icon('check', { size: 14 })}<b>${esc(pct(c.win))}</b><small>to pass</small></span>` : '')
    + `</div>`
    + `<div class="en-rows"><span class="en-k">${icon('up-arrow', { size: 13 })}Phase</span>${pips(ph, nP, 'ph')}<small>${ph} of ${nP}: the law passes when the last is reached</small>`
    + `<span class="en-k">${icon('warning', { size: 13 })}Setbacks</span>${pips(sb, nS, 'sb')}<small>${sb} of ${nS}: ${nS} setbacks fail it${sb === nS - 1 ? ' — one more fails it' : ''}</small>`
    + `<span class="en-k">${icon('timer', { size: 13 })}Checkpoint</span><span class="en-tbar"><i style="width:${iv && next != null ? Math.round(Math.max(0, Math.min(1, (iv - next) / iv)) * 100) : 0}%"></i></span>`
    + `<small>${next != null ? `in <b>${esc(String(Math.max(0, next)))}</b> paid week${next === 1 ? '' : 's'}` : '—'}${iv ? ` (every ${iv})` : ''}</small></div>`
    + (out ? `<p class="en-last">Last checkpoint: ${chip(out[0], out[1], { icon: out[2] })} <small>${esc(String(c.checks ?? 0))} checkpoint${c.checks === 1 ? '' : 's'} so far</small></p>` : '')
    + (Number.isFinite(c.pass) ? `<h4 class="lw-sub">At the next checkpoint</h4>${chanceBar(c)}` : '')
    + `<p class="en-foot">${Number.isFinite(c.W) ? `${icon('calendar')}about <b>${esc(String(Math.max(1, Math.round(c.W))))}</b> weeks left` : ''}`
    + (Number.isFinite(c.cost) ? ` · ${icon('coin')}${value(c.cost, 'money', { icon: null })} a week <small>(spent ${esc(money(c.spent ?? 0))})</small>` : '')
    + `${c.stalled ? ` ${chip('neg', 'halted: the treasury cannot pay', { icon: 'warning' })}` : ''}</p>`
    + oppHtml(c)
    + `<p class="en-act"><button type="button" data-cancel="1">${icon('cross')}Abandon enactment</button>`
    + `<small class="lw-dim">${lg && (c.checks ?? 0) > 0 ? `${icon('lock', { size: 12 })}after a checkpoint, abandoning locks ${esc(target?.name ?? 'this law')} for ${yrs} years; money spent is gone` : 'money spent is gone'}</small></p></div>`;
}

function campaignPanel(model, me, groups) {
  const c = model.campaign;
  const head = `<h3 class="sect-h">${icon('scales')}Enactment</h3>`;
  if (c === undefined) {
    return `<section class="lw-camp">${head}<p>${notYet('enactment status')}</p></section>`;
  }
  if (c === null) return `<section class="lw-camp">${head}<p>${icon('info')}No enactment running. Open a law and press Enact on a step next to the one in force. One enactment at a time: every 14 paid weeks a checkpoint passes it, advances it a phase (three pass it), debates it, or sets it back (three fail it).</p></section>`;
  return `<section class="lw-camp">${head}${enactPanel(c, groups, me)}</section>`;
}

/** The groups a running campaign hurts, each with Concede (one per campaign) and Patronage (s.6.3). */
function oppHtml(c) {
  if (!Array.isArray(c.opp)) return '';
  if (!c.opp.length) return `<p class="lw-dim">${icon('info')}No group loses from this law: nobody to win over.</p>`;
  const igName = (id) => (ctxRef?.tables?.interest_groups?.rows ?? []).find((r) => r.id === id)?.name ?? id;
  const pat = Number.isFinite(c.cost) ? c.cost * (c.patronMult ?? 10) : null;
  return `<h4 class="sect-h">${icon('ig')}Against it</h4><ul class="lw-opp">${c.opp.map((o) => `<li><span class="lw-ig" style="color:var(--ig-${esc(o.id)})">${igIcon({ id: o.id, name: igName(o.id) })}</span><b>${esc(igName(o.id))}</b>`
    + `<small>${esc((o.gain ?? 0).toFixed(1))} stance</small>`
    + (o.conceded ? chip('pos', 'conceded: opposition halved', { icon: 'check' })
      : `<button type="button" data-concede="${esc(o.id)}"${c.concededAny || !o.promise ? ' disabled' : ''} title="${esc(o.promise ? `promise ${o.promise.name} within ${Math.round((c.promiseWeeks ?? 520) / 52)} years; their opposition halves. One concession per enactment; a broken promise angers them for 5 years.` : 'nothing they want to be promised')}">${icon('scroll')}Concede</button>`)
    + (o.patron ? chip('pos', 'patronage paid: silenced', { icon: 'check' })
      : `<button type="button" data-patron="${esc(o.id)}" title="${esc(`pay ${pat != null ? money(pat) : '10 weeks of enactment cost'} to their owners: their weight in the odds falls to 0. Intelligentsia approve less for 2 years.`)}">${icon('coin')}Pay patronage${pat != null ? ` ${esc(money(pat))}` : ''}</button>`)
    + `</li>`).join('')}</ul>`;
}

function concede(id) {
  const c = campaignOf(ctxRef.store.snap, ctxRef.me), o = c?.opp?.find((x) => x.id === id);
  if (!o?.promise) return;
  ctxRef.send({ kind: 'concede', args: { group: id, lawGroup: o.promise.law.split('.')[0], step: o.promise.law } });   // the button's title carries the terms
}

function patron(id) {
  ctxRef.send({ kind: 'patronage', args: { group: id } });   // the button's title carries the cost and the price in goodwill
}

const campaignLg = (model) => (model.campaign && typeof model.campaign.lg === 'number' ? model.campaign.lg : -1);

/** One law-group card of the grid (V3 9.webp): statuette, grey group name, law name, level, pips, status. */
function lawCard(model, g, lg, me, igs = []) {
  const st = g.cur != null ? g.steps[g.cur] : null;
  const camp = campaignLg(model) === lg ? model.campaign : null;
  const ex = model.hasLaw ? `lawstep:${me}:${lg}` : null;
  const open = g.cur == null ? 0 : g.steps.filter((_, k) => canCampaign(g, k)).length;
  const alts = Math.max(0, g.steps.length - 1);
  const altWord = `${alts} ${alts === 1 ? 'alternative' : 'alternatives'}, ${open} can be enacted`;
  const status = camp ? `<span class="lw-st camp" title="enactment running: phases and setbacks">${icon('scales', { size: 13 })}enacting ${pips(camp.phase ?? 0, camp.phases ?? 3, 'ph')}${pips(camp.setbacks ?? 0, camp.maxSetbacks ?? 3, 'sb')}</span>`
    : g.cur == null ? `<span class="lw-st">${icon('lock', { size: 12 })}not yet</span>`
    : `<span class="lw-st" title="other laws in this group, and how many an enactment can reach now">${icon('scales', { size: 12 })}${altWord}</span>`;
  const sp = st && igs.length && model.voice ? supportOf(st, igs, model.voice) : null;
  const ig = (list) => list.slice(0, 4).map(({ r }) => igIcon(r)).join('');
  const support = sp ? `<span class="lw-sup">${sp.igsFor.length ? `<span class="tn tn-pos" title="Interest groups for this law">${icon('check', { size: 12 })}${ig(sp.igsFor)}</span>` : ''}${sp.igsAgainst.length ? `<span class="tn tn-neg" title="Interest groups against this law">${icon('warning', { size: 12 })}${ig(sp.igsAgainst)}</span>` : ''}</span>` : '';
  return `<div class="lw-card" role="button" tabindex="0" data-open-lg="${lg}" aria-label="${esc(`${g.name}: ${st?.name ?? 'not yet'}`)}">`
    + `<span${attrs({ class: 'lw-card-art', 'data-explain': ex })}>${lawArt(st ?? g.steps[0], g, 84)}</span>`
    + `<span class="lw-card-t"><small>${esc(g.name)}${st ? ` · ${effectCount(lawEffects(st))}` : ''}</small><b>${esc(st?.name ?? '—')}</b>${status}${support}</span>`
    + `</div>`;
}

let lawSort = { key: null, dir: -1 };   // the card grid sort strip, kept for the session
const LAW_SORT = { name: (c) => c.g.name, law: (c) => c.g.cur != null ? c.g.steps[c.g.cur]?.name : null, level: (c) => (c.g.cur != null ? c.g.cur + 1 : null),
  reach: (c) => (c.g.cur == null ? null : c.g.steps.filter((_, k) => canCampaign(c.g, k)).length) };
const lawSortStrip = (sort) => `<p class="lw-sortbar"><small class="lw-dim">Sort</small>${[['name', 'Group'], ['law', 'Law in force'], ['level', 'Level'], ['reach', 'Can be enacted']].map(([k, l]) => `<button type="button" class="sm" ${sortAttrs('laws', k, sort, l)}>${l}${sortMark(sort, k)}</button>`).join('')}</p>`;

function gridHtml(model, me, igs = []) {
  if (lawSort.key) {   // sorted: one flat grid of cards, no thematic columns
    const all = sortRows(model.groups.map((g, lg) => ({ g, lg })), lawSort, LAW_SORT);
    return `${lawSortStrip(lawSort)}<div class="lw-flat">${all.map((c) => lawCard(model, c.g, c.lg, me, igs)).join('')}</div>`;
  }
  const byId = new Map(model.groups.map((g, lg) => [g.id, lg]));
  const used = new Set();
  const cols = LAW_COLUMNS.map((c) => ({ ...c, lgs: c.groups.filter((gid) => byId.has(gid)).map((gid) => { used.add(gid); return byId.get(gid); }) }));
  const rest = model.groups.map((g, lg) => (used.has(g.id) ? -1 : lg)).filter((lg) => lg >= 0);
  if (rest.length) cols[cols.length - 1].lgs.push(...rest);
  return `${lawSortStrip(lawSort)}<div class="lw-grid">${cols.map((c) => `<section class="lw-col" style="--bn:var(--${c.banner}, none)">`
    + `<h3 class="lw-col-h">${esc(c.name)}</h3><div class="lw-col-b">${c.lgs.map((lg) => lawCard(model, model.groups[lg], lg, me, igs)).join('')}</div></section>`).join('')}</div>`;
}

const shareTxt = (v, known) => (known ? pct(v) : '—');
const barW = (v, known) => (known ? Math.min(100, Math.max(0, v * 100)) : 0).toFixed(1);

function medalRow(kind, label, share, items, known) {
  const mark = kind === 'for' ? '✓' : kind === 'against' ? '✕' : '·';
  return `<div class="lw-mrow lw-${kind}"><span class="lw-mrow-n"><span><b class="sg">${mark}</b> ${esc(label)}</span><b class="lw-big">${shareTxt(share, known)}</b>`
    + `<span class="lw-bar"><i style="width:${barW(share, known)}%"></i></span></span>`
    + `<span class="lw-meds">${items.length ? items.map(({ r, s, v }) => `<span class="lw-medw">${igMedal(r, 36, ` title="${esc(`${r.name}: ${stanceMark(s).word}${known ? `, clout ${pct(v)}` : ''}`)}"`)}`
      + `${Math.abs(s) > 1 ? `<b class="lw-strong">${stanceMark(s).sign}</b>` : ''}</span>`).join('') : '<small class="lw-dim">none</small>'}</span></div>`;
}

function supportBars(sp) {
  const one = (k, m, v) => `<span class="lw-sb lw-${k}"><b class="sg">${m}</b><span class="lw-sbn">${shareTxt(v, sp.known)}</span><span class="lw-bar"><i style="width:${barW(v, sp.known)}%"></i></span></span>`;
  return `<span class="lw-sbars">${one('for', '✓', sp.for)}${one('against', '✕', sp.against)}${one('indiff', '·', sp.indiff)}</span>`;
}

/**
 * previewHtml(p, igs) -> the step's cost and benefit (worker detail lawpreview; V3 law tooltip): the treasury lines at this step
 * against the law in force with the worker's caveat, the net a week, the enactment (weeks, cost a week, total; only for a
 * step one away) and each Interest's approval change. Empty when the worker sent nothing.
 */
export function previewHtml(p, igs = []) {
  const lines = p?.lines ?? [], en = p?.enact, gains = p?.approval;
  const moved = gains ? igs.filter((r) => Math.abs(gains[r.id] ?? 0) >= 0.05) : [];
  if (!lines.length && !en && !moved.length) return '';
  const fmt = (v, unit) => (typeof v !== 'number' || !Number.isFinite(v) ? '' : unit === 'money_week' ? `${money(v)} a week` : money(v));
  const sgn = (v) => `${v >= 0 ? '+' : '−'}${money(Math.abs(v))}`;
  // V3's law tooltip, in one block: the budget before people react, the enactment's price and time, who approves more or less
  const net = typeof p?.net === 'number' && Number.isFinite(p.net) && Math.abs(p.net) >= 0.005
    ? `<div class="lw-prev-l lw-prev-net tn-${p.net >= 0 ? 'pos' : 'neg'}">${icon('treasury', { size: 13 })}<span>Treasury: <b>${esc(sgn(p.net))} a week</b> <i>net of the lines above</i></span></div>` : '';
  const enact = en && Number.isFinite(en.W) ? `<div class="lw-prev-l">${icon('scales', { size: 13 })}<span>Enactment: about <b>${esc(String(Math.max(1, Math.round(en.W))))} weeks</b>`
    + (Number.isFinite(en.win) ? `, <b>${esc(pct(en.win))}</b> to pass` : '')
    + (Number.isFinite(en.cost) ? `, ${esc(money(en.cost))} a week (about <b>${esc(money(en.cost * en.W))}</b> in all)` : '')
    + (Number.isFinite(en.pass) ? ` <i>${esc(`each checkpoint: ${pct(en.pass)} pass, ${pct(en.adv)} advance, ${pct(en.stall)} setback`)}</i>` : '') + `</span></div>` : '';
  const appr = moved.length ? `<div class="lw-prev-l">${icon('ig', { size: 13 })}<span>Approval: ${moved.map((r) => {
    const v = gains[r.id], m = stanceMark(v), t = tone(m.kind, { sign: m.sign });
    return `<span class="lw-dot ${t.cls}" title="${esc(`${r.name}: ${v > 0 ? '+' : ''}${v.toFixed(1)} approval from this law`)}">${igIcon(r)}<b>${esc(`${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}`)}</b></span>`;
  }).join(' ')}</span></div>` : '';
  return `<div class="lw-prev"><small>${icon('gdp', { size: 12 })}Cost and benefit, in your economy now</small>${lines.map((x) => `<div class="lw-prev-l tn-${esc(x.tone ?? 'info')}">${icon(x.icon ?? 'info', { size: 13 })}<span>${esc(x.text)}`
    + (x.unit ? `: <b>${esc(fmt(x.value, x.unit))}</b>${typeof x.was === 'number' ? ` <s>(now ${esc(fmt(x.was, x.unit))})</s>` : ''}${typeof x.perWeek === 'number' ? ` (${esc(money(x.perWeek))} a week)` : ''}` : '')
    + `${x.note ? ` <i>${esc(x.note)}</i>` : ''}</span></div>`).join('')}${net}${enact}${appr}</div>`;
}

/** noEnact(p, can) -> p without its enactment line when the step cannot be campaigned for. */
const noEnact = (p, can) => (p && !can ? { ...p, enact: null } : p);

/** groupHtml(model, tables, lg, { me, previews }) -> one law group opened (V3 10.webp). */
export function groupHtml(model, tables, lg, { me = 0, previews = null } = {}) {
  const g = model.groups[lg];
  if (!g) return '';
  const igs = tables?.interest_groups?.rows ?? [];
  const cur = g.cur != null ? g.steps[g.cur] : null;
  const sp = cur ? supportOf(cur, igs, model.voice) : null;
  const camp = campaignLg(model) === lg ? model.campaign : null;
  const left = `<aside class="lw-active">`
    + `<div class="lw-active-h">${lawArt(cur ?? g.steps[0], g, 96)}<div><small>${cur ? 'Law in force' : 'Law in force: not yet'}</small>`
    + `<h3${attrs({ 'data-explain': model.hasLaw ? `lawstep:${me}:${lg}` : null })}>${esc(cur?.name ?? g.name)}</h3></div></div>`
    + (cur?.cabinet!=null ? '<h4>Government positions</h4><small>Only groups in government vote. Each share is national clout.</small>' : '')
    + (sp ? medalRow('for', 'For', sp.for, sp.igsFor, sp.known) + medalRow('indiff', 'Indifferent', sp.indiff, sp.igsIndiff, sp.known) + medalRow('against', 'Against', sp.against, sp.igsAgainst, sp.known)
      + (sp.known ? '' : `<p>${notYet('clout shares')}</p>`) : `<p>${notYet()}</p>`)
    + (cur ? effectsHtml(cur) : '')
    + (camp ? `<h4 class="lw-sub">${icon('scales', { size: 13 })}Enactment</h4>${enactPanel(camp, model.groups, me)}` : '')
    + `</aside>`;
  const cards = g.steps.map((st, k) => {
    const on = g.cur === k;
    const can = model.hasLaw && canCampaign(g, k);
    const tgt = camp && camp.target === k;
    const act = on ? `<span class="lw-tag on">${icon('check', { size: 13 })}Active law</span>`
      : tgt ? `<span class="lw-tag camp">${icon('scales', { size: 13 })}Enactment running</span> ${pips(camp.phase ?? 0, camp.phases ?? 3, 'ph')}${pips(camp.setbacks ?? 0, camp.maxSetbacks ?? 3, 'sb')}`
      : can ? `<button type="button" class="lw-go" ${attrs({ 'data-lg': lg, 'data-step': k })}>${icon('scales')}Enact</button>`
      : model.hasLaw && st.lock > 0 && k !== g.cur ? `<small class="lw-dim">${icon('lock', { size: 12, label: 'locked' })}locked ${st.lock} wk</small>`
      : model.hasLaw && model.imposed?.interference === 'start' ? `<small class="lw-dim">${icon('lock', { size: 12, label: 'busy' })}a Trade League demand is open: enact it or refuse it first</small>`
      : model.hasLaw && model.campaign ? `<small class="lw-dim">${icon('lock', { size: 12, label: 'busy' })}one enactment at a time</small>`
      : '';
    const needs = st.movementRequired && k!==g.cur ? needMovement : st.needs?.length ? `<small class="lw-needs">${icon('lock', { size: 12, label: 'needs research' })}needs ${esc((st.needNames ?? st.needs).join(', '))}</small>` : '';
    return `<article class="lw-alt${on ? ' on' : ''}${!on && !can && !tgt ? ' far' : ''}" data-step-k="${k}">`
      + `${on ? '<span class="lw-arrow" aria-hidden="true"></span>' : ''}${lawArt(st, g, 54)}`
      + `<div class="lw-alt-t"><b>${esc(st.name)}</b><span class="lw-alt-a">${act} ${needs}</span>${effectsHtml(st)}${on ? '' : previewHtml(noEnact(previews?.get(`${g.id}:${k}`), can), igs)}`
      + `<span class="lw-alt-ig" aria-label="Government votes">${igs.map((r,i) => { if (st.cabinet!=null && !(st.cabinet & (1<<i))) return ''; const m = stanceMark(st.votes?.[i] ?? st.stances?.[r.id]); return `<span class="lw-ist lw-${m.kind}" title="${esc(`${r.name}: ${m.word}`)}">${igMedal(r, 22)}<b>${m.sign}</b></span>`; }).join('')}</span></div>`
      + `${supportBars(supportOf(st, igs, model.voice))}</article>`;
  }).join('');
  return `<div class="lw-gv"><div class="lw-gv-top"><button type="button" class="lw-back" data-close-lg="1">${icon('back')}All laws</button><h3>${esc(g.name)}</h3>`
    + `<small class="lw-dim">${icon('info')}Shares of your Clout by each Interest Group's table stance (leaders and wants can shift them).</small></div>`
    + `<div class="lw-gv-b">${left}<div class="lw-alts">${cards}</div></div></div>`;
}

/** Board of every step (the T14 board, kept as the "Interest Groups" tab). */
function boardHtml(model, igs, me) {
  const legend = `<p class="lw-legend">${igs.map((r) => `<span>${igIcon(r)}${esc(r.name)}</span>`).join('')}`
    + ` <span class="tn tn-pos"><b>▲</b> for</span> <span class="tn tn-neg"><b>▼</b> against</span> <span class="tn tn-neutral"><b>·</b> indifferent</span>`
    + ` <small>(table stances; leaders and wants can shift them)</small></p>`;
  const rows = model.groups.map((g, lg) => {
    const cells = g.steps.map((st, k) => {
      const on = g.cur === k;
      const can = model.hasLaw && canCampaign(g, k);
      const top = on ? chip('pos', 'in force', { icon: 'check', explain: `lawstep:${me}:${lg}` })
        : can ? `<button type="button" class="lw-go" ${attrs({ 'data-lg': lg, 'data-step': k })}>${icon('scales')}Enact</button>` : '';
      const needs = st.movementRequired && k!==g.cur ? needMovement : st.lock ? `<small class="lw-needs">${icon('lock')}Retry in ${st.lock} wk</small>` : st.needs?.length ? `<small class="lw-needs">${icon('lock', { label: 'needs research' })}${esc((st.needNames ?? st.needs).join(', '))}</small>` : '';
      return `<td class="lw-step${on ? ' on' : ''}"><div class="lw-name">${lawArt(st, g, 26)}${esc(st.name)}</div>${needs}${stanceDots(st, igs)}<div class="lw-act">${top}</div></td>`;
    }).join('');
    const pad = Math.max(0, 4 - g.steps.length);
    return `<tr data-lg="${lg}"><th scope="row"><button type="button" class="lw-rowh" data-open-lg="${lg}">${lawArt(g.steps?.[g.cur], g, 22)}${esc(g.name)}</button>${g.cur == null ? `<div>${notYet()}</div>` : ''}</th>${cells}${'<td class="lw-empty"></td>'.repeat(pad)}</tr>`;
  }).join('');
  return `${legend}<div class="lw-wrap"><table class="kt lw"><tbody>${rows}</tbody></table></div>`;
}

function overviewHtml(model, igs, me) {
  const voice = model.voice;
  const rows = igs.map((r, g) => {
    const proL = [], conL = [];
    model.groups.forEach((gr, lg) => {
      if (gr.cur == null) return;
      const st = gr.steps[gr.cur], s = st.stances?.[r.id] ?? 0;
      if (s > 0) proL.push({ st, gr, s, lg }); else if (s < 0) conL.push({ st, gr, s, lg });
    });
    const few = (L) => L.sort((a, b) => Math.abs(b.s) - Math.abs(a.s)).slice(0, 6).map(({ st, gr, lg }) =>
      `<button type="button" class="lw-mini" data-open-lg="${lg}" title="${esc(`${gr.name}: ${st.name}`)}">${lawArt(st, gr, 30)}</button>`).join('');
    return `<div class="lw-ov-r">${igMedal(r, 42)}<div class="lw-ov-n"><b>${esc(r.name)}</b>`
      + `<span>${icon('people', { size: 13 })}clout ${value(voice ? voice[r.id] : undefined, 'pct', { icon: null, explain: voice ? `voice:${me}:${g}` : null })}</span></div>`
      + `<div class="lw-ov-l lw-for" title="laws in force they back"><b class="sg">✓ ${proL.length}</b>${few(proL)}</div>`
      + `<div class="lw-ov-l lw-against" title="laws in force they oppose"><b class="sg">✕ ${conL.length}</b>${few(conL)}</div></div>`;
  }).join('');
  return `<div class="lw-ov">${campaignPanel(model, me, model.groups)}`
    + `<section><h3 class="sect-h">${icon('interests')}Interest Groups and the laws in force</h3>`
    + (model.hasLaw ? `<div class="lw-ov-list">${rows}</div>` : `<p>${notYet()}</p>`) + `</section></div>`;
}

export const LAW_TABS = Object.freeze([['overview', 'Overview'], ['laws', 'Laws'], ['board', 'Interest Groups']]);

/** lawsHtml(model, tables, { me, tab, open }) -> the screen; every tab is in the document (inactive ones hidden). */
/**
 * imposedHtml(v, tables) -> the open Trade League demand on the player (V3 je_law_imposition; worker/blocview.js imposeView): who demands which law, what it
 * blocks now, and Enact / Refuse with their effects on hover. '' when there is none or it is still on its card. Pure.
 */
export function imposedHtml(v, tables) {
  if (!v || v.stage !== 'open') return '';
  const from = tables?.nations?.rows?.find((r) => r.id === v.from)?.name ?? v.from;
  const block = v.interference === 'start' ? 'Until you enact it or refuse, you can start no other law (foreign legislative interference).'
    : v.interference === 'cancel' ? 'You have begun enacting it: until the demand ends you can\'t abandon an enactment.' : '';
  const why = { enacting: 'already being enacted', locked: 'it failed recently: it can\'t be tried again yet', gate: 'you can\'t enact this law now' }[v.enact] ?? v.enact;
  const enactTip = [`Start enacting ${v.lawName} with +${Math.round(v.success * 100)}% Success.${v.busy ? ' The law you are enacting now is cancelled first.' : ''}`,
    `Chance a checkpoint moves it on: ${Math.round((v.chance ?? 0) * 100)}%.`, `Once it is in force: relations +${v.done} with ${from}.`, ...(v.principle ?? [])].join('\n');
  const refuseTip = `Refuse the demand: relations ${v.refuse.rel} with ${from}, Trade League cohesion ${v.refuse.coh}.${v.interference === 'cancel' ? ' Its enactment is cancelled.' : ''}`;
  return `<section class="lw-camp tn tn-warn" role="region" aria-label="Foreign legislative demand"><h3 class="sect-h">${icon('crown')}Demand from ${esc(from)}: adopt ${esc(v.lawName)}</h3>`
    + `<p>${icon('warning')}${esc(block)}</p><p class="en-act">`
    + (v.enact ? `<button type="button" disabled title="${esc(`${enactTip}\nNot now: ${why}.`)}">${icon('lock')}Enact (${esc(why)})</button>` : `<button type="button" data-impose="enact" title="${esc(enactTip)}">${icon('check')}Enact ${esc(v.lawName)}</button>`)
    + ` <button type="button" data-impose="refuse" title="${esc(refuseTip)}">${icon('cross')}Refuse (relations ${v.refuse.rel}, cohesion ${v.refuse.coh})</button></p></section>`;
}

export function lawsHtml(model, tables, { me = 0, tab = 'laws', open = null, previews = null } = {}) {
  const igs = tables?.interest_groups?.rows ?? [];
  const pointers = `<div class="lw-ptr">`
    + `<p>${icon('tech')}<b>Joint-stock companies</b> are not a law: they open with research in finance and industry. <button type="button" data-open="techtree">${icon('tech')}Open Technology</button></p>`
    + `<p>${icon('tax')}<b>Taxation</b> is not a law: research opens new taxes (Profit tax T-36, Income tax T-42) and the Budget sets them. <button type="button" data-open="techtree">${icon('tech')}Open Technology</button> <button type="button" data-open="money" data-args='{"tab":"budget"}'>${icon('money')}Open Budget</button></p></div>`;
  const status = model.hasLaw ? '' : `<p class="note tn tn-neutral">${icon('lock')}Laws in force: not yet (the politics system is not running). Interest groups below come from the laws table.</p>`;
  const tabs = `<nav class="lw-tabs" role="tablist">${LAW_TABS.map(([k, n]) => `<button type="button" role="tab" class="lw-tab${k === tab ? ' on' : ''}" data-tab="${k}" aria-selected="${k === tab}">${esc(n)}</button>`).join('')}</nav>`;
  const lawsPane = open != null && model.groups[open] ? groupHtml(model, tables, open, { me, previews }) : gridHtml(model, me, tables?.interest_groups?.rows ?? []);
  const pane = (k, html) => `<div class="lw-pane" data-pane="${k}"${k === tab ? '' : ' hidden'}>${html}</div>`;
  return `<h2 class="lw-h2">${icon('laws', { size: 20 })}Laws</h2>${tabs}${status}${model.campaign?.movementRequired ? '<p>Enactment paused. '+needMovement+'</p>' : ''}${imposedHtml(model.imposed, tables)}`
    + pane('overview', overviewHtml(model, igs, me) + pointers)
    + pane('laws', lawsPane)
    + pane('board', boardHtml(model, igs, me));
}

// ---------------------------------------------------------------- banners (dim painted section backgrounds)

const BANNERS = new Map();
let bannerLoad = null;
/** loadBanners() -> Map bn-<topic> -> url (widest file of each bn- image in art/manifest.json); browser only, once. */
export function loadBanners() {
  if (bannerLoad) return bannerLoad;
  if (typeof fetch === 'undefined' || typeof document === 'undefined') return Promise.resolve(BANNERS);
  const base = new URL('art/', document.baseURI);
  bannerLoad = fetch(new URL('manifest.json', base)).then((r) => (r.ok ? r.json() : { images: [] })).then((m) => {
    for (const img of m.images ?? []) {
      if (!/^(bn|bg)-/.test(img.id)) continue;   // bn- banners, bg- panel background paintings
      const f = [...(img.files ?? [])].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0];
      if (f) BANNERS.set(img.id, new URL(f.file, base).href);
    }
    if (!BANNERS.size) bannerLoad = null;   // art not generated yet: look again next time a screen opens
    return BANNERS;
  }).catch(() => { bannerLoad = null; return BANNERS; });
  return bannerLoad;
}
/** applyBanners(node): sets --bn-<topic> on the node for every banner found. */
export function applyBanners(node) {
  loadBanners().then((b) => { if (node?.style) for (const [k, u] of b) node.style.setProperty(`--${k}`, `url("${u}")`); });
}

// ---------------------------------------------------------------- styles (shared politics look; interests.js reuses .ig-med)

export const POLITICS_CSS = `.ig-med{display:inline-grid;place-items:center;width:var(--sz);height:var(--sz);flex:none;border-radius:50%;font-size:calc(var(--sz)*.5);overflow:hidden;
 background:radial-gradient(circle at 50% 30%,color-mix(in srgb,var(--igc) 80%,#fff),color-mix(in srgb,var(--igc) 55%,#0b1a26) 55%,#0d1822);
 border:2px solid var(--gold);box-shadow:0 0 0 1px #000,inset 0 2px 3px #fff4,inset 0 -3px 5px #0009}
.ig-med .ic-glyph{filter:drop-shadow(0 1px 1px #000)}.ig-med .ic-art{width:100%!important;height:100%!important}
.lw-art{display:inline-grid;place-items:center;width:var(--sz);height:var(--sz);flex:none}
.lw-art .ic-art{width:var(--sz)!important;height:var(--sz)!important;filter:drop-shadow(0 2px 3px #000d)}
.lw-art-g{border-radius:50%;font-size:calc(var(--sz)*.46);background:radial-gradient(circle at 40% 28%,#f0d6a8,#b48650 42%,#6b4622 80%,#3c2511);
 border:1px solid #e0b987;box-shadow:inset 0 2px 3px #fff8,inset 0 -4px 7px #000a,0 2px 5px #000c;filter:sepia(.5) saturate(.8)}
.pol-tabs{display:flex;gap:4px;margin:-4px 0 10px;border-bottom:2px solid var(--gold-lo)}
.pol-tab,.lw-tab{flex:1;justify-content:center;border-radius:4px 4px 0 0;border:1px solid var(--gold-lo);border-bottom:none;font:600 14px var(--title);font-variant:small-caps;letter-spacing:.05em;color:#c9bfa5;
 background:linear-gradient(180deg,#3e4950,#1a252d)}
.pol-tab.on,.lw-tab.on{color:var(--gold-hi);background:linear-gradient(180deg,#3c5466,#414d54);border-color:var(--gold)}
.pol-bar{position:relative;display:block;width:96px;height:6px;border-radius:3px;background:#0006;overflow:hidden;box-shadow:inset 0 1px 1px #000a}.pol-bar i,.lw-bar i{position:absolute;left:0;top:0;bottom:0;background:var(--k,var(--gold))}`;

const CSS = `.scr-laws{--for:#86c46e;--against:#d9695a;--indiff:#9aa7b0}
.scr-laws .lw-h2{display:none}
.lw-tabs{display:flex;gap:4px;margin:-4px 0 10px;border-bottom:2px solid var(--gold-lo)}
.lw-sortbar{display:flex;gap:6px;align-items:center;margin:0 0 8px}
.lw-flat{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.lw-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.lw-col{border:1px solid #6f6a55;border-radius:3px;background:linear-gradient(180deg,#2c2d27c8,#26272210 160px,#24251ff0),var(--bn) center top/cover no-repeat,#26271f;box-shadow:inset 0 0 0 1px #f6e3a61a,0 2px 6px #0009}
.lw-col-h{margin:0;padding:5px 10px;text-align:center;font:600 16px var(--title);font-variant:small-caps;letter-spacing:.06em;color:#d9cfb4;
 background:linear-gradient(180deg,#5c6b79,#3f4a55);border-bottom:2px solid var(--gold-lo);text-shadow:0 1px 2px #000}
.lw-col-b{display:flex;flex-direction:column;gap:6px;padding:8px}
.lw-card{display:flex;align-items:center;gap:14px;min-height:98px;padding:6px 14px 6px 6px;border-radius:3px;cursor:pointer;
 border:1px solid #1e252c;background:var(--row);box-shadow:inset 0 1px 0 #ffffff38,inset 0 -2px 4px #0006,0 2px 3px #000a}
.lw-card:hover,.lw-card:focus-visible{border-color:var(--silver);background:var(--row-hi)}
.lw-swap{color:var(--gold);filter:drop-shadow(0 1px 1px #000)}
.lw-card-t{flex:1;display:flex;flex-direction:column;min-width:0;gap:1px}
.lw-card-t small{color:#b9c1c8;font-size:13px}.lw-card-t b{font:600 19px/1.2 var(--serif);color:#fbf6e8;text-shadow:0 1px 2px #000}
.lw-card-r{display:flex;flex-direction:column;align-items:center;gap:5px;flex:none}
.lw-lvl{font:700 22px/1 var(--serif);color:#fbf6e8;text-shadow:0 1px 2px #000}.lw-lvl small{font-size:11px;color:#a6b0b8}
.lw-pips{display:flex;gap:3px}.lw-pips i{width:8px;height:8px;border-radius:50%;background:#0007;border:1px solid #c8a76077}
.lw-pips i.on{background:radial-gradient(circle at 40% 35%,var(--gold-hi),var(--gold) 60%,var(--gold-lo));border-color:var(--gold-hi)}
.lw-pips i.tg{box-shadow:0 0 0 2px var(--for)}
.lw-st{display:inline-flex;gap:3px;align-items:center;font-size:12px;color:#a6b0b8}.lw-st.camp{color:var(--gold-hi)}
.lw-sup{display:flex;gap:8px;flex-wrap:wrap;margin-top:3px;font-size:12px}.lw-sup .tn{display:inline-flex;gap:3px;align-items:center}
.lw-gv-top{display:flex;align-items:center;gap:12px;margin-bottom:10px}.lw-gv-top h3{margin:0;font:600 22px var(--title);font-variant:small-caps;letter-spacing:.06em;color:#f4ecd6;text-shadow:0 2px 3px #000}
.lw-gv-top .lw-dim{margin-left:auto;display:flex;gap:5px;align-items:center}
.lw-gv-b{display:grid;grid-template-columns:minmax(320px,400px) minmax(0,1fr);gap:16px;align-items:start}
.lw-active{padding:12px 14px;border:1px solid var(--gold-lo);border-radius:3px;background:var(--noise),linear-gradient(180deg,#46535b,#374147);box-shadow:inset 0 0 0 1px #f6e3a61a,0 2px 6px #0009}
.lw-active-h{display:flex;gap:14px;align-items:center;margin-bottom:10px}.lw-active-h small{color:#c9bfa5;font-variant:small-caps;font-size:15px}
.lw-active-h h3{margin:2px 0 0;font:600 25px var(--serif);color:#f4ecd6;text-shadow:0 1px 2px #000}
.lw-mrow{display:flex;gap:10px;align-items:center;padding:7px 9px;margin:6px 0;border:1px solid #ffffff1e;border-radius:3px;background:#00000033;box-shadow:inset 0 1px 0 #ffffff10}
.lw-mrow-n{display:flex;flex-direction:column;gap:2px;width:104px;flex:none;font-size:13px;color:#c9c2ae}.lw-big{font:600 17px var(--serif);color:#f4ecd6}
.lw-meds{display:flex;flex-wrap:wrap;gap:5px}.lw-medw{position:relative}.lw-strong{position:absolute;right:-4px;bottom:-4px;font-size:9px;padding:0 2px;border-radius:3px;background:#000c;color:var(--k)}
.lw-bar{position:relative;display:block;width:96px;height:6px;border-radius:3px;background:#0007;overflow:hidden;box-shadow:inset 0 1px 1px #000a}
.lw-for{--k:var(--for)}.lw-against{--k:var(--against)}.lw-indiff{--k:var(--indiff)}
.scr-laws .sg{color:var(--k);font-weight:700}
.lw-sub{margin:12px 0 2px;font-size:14px;color:#c9bfa5;font-variant:small-caps}
.lw-count{display:block;font:600 13px/1.4 var(--serif);color:var(--gold-hi);margin-top:4px}
.lw-effects{margin:0;background:#10182055;font:13px/1.36 var(--serif);color:#fff8e8;overflow-wrap:anywhere}
.lw-effects .lw-soon{opacity:.55}.lw-effects .lw-soon dt{color:#c9c2b0}.lw-effects .lw-soon small{font:italic 11px var(--serif);color:#d8cfb8;margin-left:6px}
.lw-effects>div{display:grid;grid-template-columns:minmax(0,30%) minmax(0,1fr);gap:10px;padding:4px 8px;border-top:1px solid #fff2}
.lw-effects dt{color:#f4da9b;font-weight:600}.lw-effects dd{margin:0}
.lw-active .lw-effects>div{grid-template-columns:1fr;gap:1px}
@media(max-width:950px){.lw-effects>div{grid-template-columns:1fr;gap:1px}}
.lw-campnote{display:flex;gap:6px;align-items:center;margin-top:8px}
.en-panel{display:flex;flex-direction:column;gap:6px}.en-top{display:flex;gap:10px;align-items:center}.en-top>div{display:flex;flex-direction:column;flex:1}.en-top small{color:var(--dim)}.en-top b{font-size:16px;color:var(--gold-hi)}
.en-win{display:flex;flex-direction:column;align-items:center;padding:2px 8px;border:1px solid currentColor;border-radius:4px;line-height:1.1}.en-win b{font-size:18px;color:inherit}
.en-rows{display:grid;grid-template-columns:auto auto 1fr;gap:4px 10px;align-items:center}.en-k{display:flex;gap:4px;align-items:center;color:var(--dim)}.en-rows small{color:var(--dim)}
.en-tbar{display:block;width:72px;height:7px;background:#0007;border:1px solid #fff2;border-radius:3px;overflow:hidden}.en-tbar i{display:block;height:100%;background:var(--gold-hi,#e0c070)}
.en-odds{display:flex;height:12px;border:1px solid #fff3;border-radius:3px;overflow:hidden;background:#0006}.en-odds i{display:block;height:100%}
.en-odds .en-pass,.en-leg .en-pass .ic{background:#4fa64a}.en-odds .en-adv{background:#86c46e}.en-odds .en-debate{background:#7d8790}.en-odds .en-stall{background:#d9695a}
.en-leg{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12px;margin-top:3px}.en-leg>span{display:flex;gap:3px;align-items:center}.en-leg .en-pass b,.en-leg .en-adv b{color:#a8e0a0}.en-leg .en-stall b{color:#ffb0a0}.en-leg .en-pass .ic{background:none}
.en-foot,.en-act,.en-last{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0}
.en-dlg{display:flex;flex-direction:column;gap:8px;max-width:560px}.en-dlg .en-top span{font-size:12.5px}
.lw-alts{display:flex;flex-direction:column;gap:8px;padding-left:12px}
.lw-alt{position:relative;display:flex;gap:14px;align-items:center;padding:8px 10px 8px 12px;border-radius:3px;border:1px solid #7f9ab255;
 background:linear-gradient(180deg,#3f5b78 0%,#4f5b67 45%,#434d57 100%);box-shadow:inset 0 1px 0 #ffffff30,0 2px 3px #000a}
.lw-alt.on{border:2px solid var(--gold);background:linear-gradient(180deg,#4f5e4b 0%,#38463b 50%,#3f5045 100%);box-shadow:0 0 0 1px #000,0 0 14px #e6c66f40}
.lw-alt.far{filter:saturate(.5) brightness(.8)}
.lw-arrow{position:absolute;left:-13px;top:50%;margin-top:-14px;border-style:solid;border-width:14px 11px 14px 0;border-color:transparent var(--gold) transparent transparent}
.lw-alt-t{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}.lw-alt-t>b{font:600 19px var(--serif);color:#f4ecd6;text-shadow:0 1px 2px #000}
.lw-alt-a{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.lw-prev{margin:4px 0 2px;padding:4px 6px;border-left:3px solid var(--gold-lo);background:#00000030;font-size:12.5px}.lw-prev>small{color:var(--dim);display:flex;gap:4px;align-items:center}.lw-prev-l{display:flex;gap:5px;align-items:baseline}.lw-prev-l b{color:var(--gold-hi)}.lw-prev-l s{color:var(--dim);text-decoration:none}.lw-prev-l i{color:var(--dim);font-size:11.5px}.lw-prev-l.tn-neg b{color:#ffb0a0}.lw-prev-l.tn-pos b{color:#a8e0a0}
.lw-alt-ig{display:flex;gap:8px;flex-wrap:wrap;margin-top:2px}.lw-ist{display:inline-flex;gap:2px;align-items:center;font-size:11px}
.lw-ist.lw-pos b{color:var(--for)}.lw-ist.lw-neg b{color:var(--against)}.lw-ist.lw-neutral{opacity:.55}
.lw-tag{display:inline-flex;gap:4px;align-items:center;font-variant:small-caps;color:var(--gold-hi)}
.lw-sbars{display:flex;flex-direction:column;gap:3px;flex:none;padding:5px 9px;border:1px solid #ffffff1a;background:#0000003a;border-radius:2px}
.lw-sb{display:flex;gap:6px;align-items:center;font-size:13px;font-variant-numeric:tabular-nums}.lw-sb .sg{width:12px;text-align:center}.lw-sbn{width:46px;text-align:right}
.lw-ov-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.lw-ov-r{display:flex;gap:12px;align-items:center;padding:7px 12px;border-radius:3px;background:var(--row);border:1px solid #6f603888;box-shadow:inset 0 1px 0 #ffffff14,0 2px 4px #0009}
.lw-ov-n{display:flex;flex-direction:column;width:150px;flex:none}.lw-ov-n b{font-size:16px}
.lw-ov-l{display:flex;gap:3px;align-items:center;flex:1;min-width:0}.lw-ov-l>b{width:36px;flex:none}
.lw-mini{padding:0;border:none;background:none;box-shadow:none;min-height:0}
.lw-camp p{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:4px 6px}
.lw-opp{list-style:none;margin:4px 6px;padding:0;display:grid;gap:4px}.lw-opp li{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.lw-opp small{opacity:.75}.lw-opp .lw-ig{font-size:16px}
.lw-cbar{height:8px;margin:6px;border-radius:4px;background:#0008;box-shadow:inset 0 1px 2px #000;overflow:hidden}.lw-cbar i{display:block;height:100%;background:linear-gradient(90deg,#b8892f,#e3c069)}
.lw-wrap{overflow-x:auto}.lw th{vertical-align:top;white-space:nowrap}.lw td.lw-step{vertical-align:top;white-space:normal;min-width:150px;border-left:1px solid var(--line)}
.lw td.lw-step.on{background:#e2c27c14;box-shadow:inset 0 0 0 1px var(--gold)}.lw-name{font-weight:600;display:flex;gap:6px;align-items:center}.lw-needs{display:inline-flex;gap:3px;align-items:center;color:var(--dim)}
.lw-rowh{background:none;border:none;box-shadow:none;padding:0;color:var(--gold);font:inherit;font-weight:600;cursor:pointer}
.lw-dots{display:flex;flex-wrap:wrap;gap:2px 6px;margin:3px 0;font-size:12px}.lw-dot{display:inline-flex;gap:1px;align-items:center}
.lw-act{min-height:24px}.lw-go{padding:1px 7px;font-size:12px}.lw-legend{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;font-size:12.5px}
.lw-legend small,.lw-dim{color:var(--dim)}.lw-ptr p{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
@media (max-width:1100px){.lw-grid,.lw-flat{grid-template-columns:1fr 1fr}.lw-gv-b{grid-template-columns:1fr}.lw-ov-list{grid-template-columns:1fr}}`;

/** ensureStyle(id, css) -> one <style> per screen (rewritten on mount so a reload of the module takes effect). */
export function ensureStyle(sid, css) {
  if (typeof document === 'undefined') return;
  let s = document.getElementById(sid);
  if (!s) { s = document.createElement('style'); s.id = sid; document.head.append(s); }
  if (s.textContent !== css) s.textContent = css;
}

let el = null, ctxRef = null, lastKey = null, onClick = null, onKey = null, tab = 'laws', openLg = null;
let mountCtx = null, previews = new Map(), prevKey = null;

/** fetchPreviews(model): the open group's step previews from the worker, once a week per group. */
function fetchPreviews(model) {
  const g = openLg != null ? model.groups[openLg] : null;
  const wk = ctxRef?.store?.snap?.week;
  if (!g || !mountCtx?.detail) return;
  const key = `${g.id}:${wk}:${g.cur}`;
  if (key === prevKey) return;
  prevKey = key;
  Promise.all(g.steps.map((st, k) => (k === g.cur ? null : mountCtx.detail('lawpreview', null, { group: g.id, step: k }).then((p) => previews.set(`${g.id}:${k}`, p), () => {}))))
    .then(() => { if (el && prevKey === key) { lastKey = null; render(true); } });
}

function render(fromFetch = false) {
  if (!el || !ctxRef) return;
  const model = lawModel(ctxRef.tables, ctxRef.store.snap, ctxRef.me);
  el.firstElementChild.innerHTML = lawsHtml(model, ctxRef.tables, { me: ctxRef.me, tab, open: openLg, previews });
  if (!fromFetch) fetchPreviews(model);
}

export function captureVisit() { return { tab, openLg }; }
export function restoreVisit(v) { if (!v) return; tab = v.tab ?? tab; openLg = v.openLg ?? null; lastKey = null; }

export function mount(target, ctx) {
  el = target; ctxRef = ctx; lastKey = null; mountCtx = ctx; prevKey = null;
  const args = ctx?.args ?? {};
  if (args.tab && LAW_TABS.some(([k]) => k === args.tab)) tab = args.tab;
  if (Number.isInteger(args.lg)) { openLg = args.lg; tab = 'laws'; }
  else if (typeof args.group === 'string' && ctx?.store?.snap) {   // other screens link a law group by its id
    const k = lawModel(ctx.tables, ctx.store.snap, ctx.me).groups.findIndex((g) => g.id === args.group);
    if (k >= 0) { openLg = k; tab = 'laws'; }
  }
  ensureStyle('css-politics', POLITICS_CSS);
  ensureStyle('css-laws', CSS + SORT_CSS);
  el.innerHTML = `<section class="scr-laws"></section>`;
  applyBanners(el.firstElementChild);
  onClick = (e) => {
    const so = e.target.closest('[data-sort-scope="laws"]');
    if (so) { lawSort = nextSort(lawSort, so.dataset.sort, so.dataset.sort !== 'name' && so.dataset.sort !== 'law'); render(); return; }
    const go = e.target.closest('.lw-go');
    if (go) { enact(Number(go.dataset.lg), Number(go.dataset.step)); return; }
    if (e.target.closest('[data-cancel]')) { ctxRef.send({ kind: 'cancelCampaign', args: {} }); return; }
    const imp = e.target.closest('[data-impose]');
    if (imp) { ctxRef.send({ kind: 'imposeAnswer', args: { choice: imp.dataset.impose } }); return; }
    const cz = e.target.closest('[data-concede]');
    if (cz && !cz.disabled) { concede(cz.dataset.concede); return; }
    const pt = e.target.closest('[data-patron]');
    if (pt) { patron(pt.dataset.patron); return; }
    const t = e.target.closest('[data-tab]');
    if (t) {
      tab = t.dataset.tab;
      for (const b of el.querySelectorAll('[data-tab]')) { const on = b.dataset.tab === tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); }
      for (const p of el.querySelectorAll('[data-pane]')) p.hidden = p.dataset.pane !== tab;
      return;
    }
    const o = e.target.closest('[data-open-lg]');
    if (o) { openLg = Number(o.dataset.openLg); tab = 'laws'; render(); el.closest('#screen')?.scrollTo?.(0, 0); return; }
    if (e.target.closest('[data-close-lg]')) { openLg = null; render(); }
  };
  onKey = (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.lw-card')) { e.preventDefault(); e.target.click(); } };
  el.addEventListener('click', onClick);
  el.addEventListener('keydown', onKey);
}

/**
 * oddsHtml(o, treasury) -> the enactment's outlook from the worker's campaignOdds detail (V3 checkpoints): chance to pass,
 * weeks, checkpoint interval, cost a week, support; warns when the treasury cannot pay a week. Pure.
 */
export function oddsHtml(o, treasury = null) {
  if (!o || !Number.isFinite(o.W)) return `${icon('info')}Odds not known (politics is not running).`;
  const sup = Number.isFinite(o.S) ? (o.S > 0.05 ? chip('pos', `support ${pct(o.S)}`, { icon: 'check' }) : o.S < -0.05 ? chip('neg', `opposed ${pct(-o.S)}`, { icon: 'warning' }) : chip('neutral', 'support split', { icon: 'scales' })) : '';
  return (Number.isFinite(o.win) ? `${icon('check')}<b>${esc(pct(o.win))}</b> chance it passes · ` : '')
    + `${icon('calendar')}about <b>${esc(String(Math.max(1, Math.round(o.W))))} weeks</b>${Number.isFinite(o.interval) ? ` <small>(a checkpoint every ${o.interval} paid weeks)</small>` : ''}`
    // night 3: before the first week has run the revenue rings are empty and the cost reads 0; say so instead of £0.00
    + (Number.isFinite(o.cost) ? (o.cost > 0 ? ` · ${icon('coin')}costs ${value(o.cost, 'money', { icon: null })} a week` : ` · ${icon('coin')}<small>cost not known until the first week has run</small>`) : '') + ` ${sup}`
    + (Number.isFinite(o.cost) && Number.isFinite(treasury) && treasury < o.cost ? `<br>${chip('neg', 'would halt', { icon: 'warning' })} <small>Your treasury (${esc(money(treasury))}) cannot pay it: the checkpoint clock waits in a week it is not paid.</small>` : '');
}

/** enactDialogBody(g, st, o, igs, treasury) -> the Enact confirmation (V3): the law, its effects, checkpoint odds, outlook, approval changes. Pure. */
export function enactDialogBody(g, st, o, igs = [], treasury = null) {
  const gains = o?.gains ?? {};
  const moved = igs.filter((r) => Math.abs(gains[r.id] ?? 0) >= 0.05);
  return `<div class="en-dlg"><div class="en-top">${lawArt(st, g, 64)}<div><small>${esc(g.name)}</small><b>${esc(st.name)}</b></div></div>${effectsHtml(st)}`
    + `<p>${oddsHtml(o, treasury)}</p>`
    + (o && Number.isFinite(o.pass) ? `<h4 class="lw-sub">At each checkpoint</h4>${chanceBar(o)}` : '')
    + `<p class="lw-dim">${icon('info')}Three advances pass the law; three setbacks fail it. Opposing groups' clout makes setbacks, more when they are Angry. A failed enactment, or one abandoned after a checkpoint, locks only ${esc(st.name)} for 2 years. One enactment at a time.</p>`
    + (moved.length ? `<p>${icon('ig')}Approval if it passes: ${moved.map((r) => { const v = gains[r.id], m = stanceMark(v), t = tone(m.kind, { sign: m.sign });
      return `<span class="lw-dot ${t.cls}" title="${esc(`${r.name}: ${v > 0 ? '+' : ''}${v.toFixed(1)}`)}">${igIcon(r)}<b>${esc(`${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}`)}</b></span>`; }).join(' ')}</p>` : '')
    + `</div>`;
}

function enact(lg, k) {
  const model = lawModel(ctxRef.tables, ctxRef.store.snap, ctxRef.me);
  const g = model.groups[lg], st = g?.steps[k];
  if (!st) return;
  // V3: Enact opens a confirmation with the checkpoint odds; tutorial ch6 reads the 'preview' event, then the command
  ctxRef.bus?.emit?.('preview', { kind: 'law', id: st.id });
  const igs = ctxRef.tables?.interest_groups?.rows ?? [];
  const treasury = ctxRef.store?.snap?.arrays?.treasury?.[ctxRef.me];
  const show = (o) => openDialog({ title: `Enact ${st.name}?`, icon: 'scales', body: enactDialogBody(g, st, o, igs, Number.isFinite(treasury) ? treasury : null),
    actions: [{ label: 'Start enactment', kind: 'pos', icon: 'scales', onClick: () => { ctxRef?.send({ kind: 'startCampaign', args: { lawGroup: g.id, step: st.id } }); } },
      { label: 'Cancel', kind: 'neutral' }] });
  if (!mountCtx?.detail) { show(null); return; }
  mountCtx.detail('campaignOdds', null, { lawGroup: g.id, step: st.id }).then(show, () => show(null));
}

export function update(snap, ctx) {
  if (!el) return;
  ctxRef = ctx;
  const model = lawModel(ctx.tables, snap, ctx.me);
  const meId = ctx.meId ?? ctx.store?.id?.('nations', ctx.me);
  model.imposed = (ctx.store?.lists?.impose ?? []).find((v) => v.target === meId) ?? null;
  if (model.imposed?.interference === 'start') for (const g of model.groups) g.busy = true;   // V3 foreign_legislative_interference: no law may be started
  const vKey = model.voice ? Object.values(model.voice).map((v) => Math.round(v * 1000)) : null;
  const key = JSON.stringify([model.groups.map((g) => [g.cur, g.steps.map((st) => [st.lock, st.needs, st.movementRequired, st.cabinet, st.votes])]), model.hasLaw, model.campaign ?? 'x', vKey, model.imposed]);
  if (key === lastKey) return;          // redraw only when a law, eligibility, the campaign or a voice share (0.1%) changes
  lastKey = key;
  el.firstElementChild.innerHTML = lawsHtml(model, ctx.tables, { me: ctx.me, tab, open: openLg, previews });
  fetchPreviews(model);
}

export function unmount() {
  if (el && onClick) el.removeEventListener('click', onClick);
  if (el && onKey) el.removeEventListener('keydown', onKey);
  if (el) el.innerHTML = '';
  el = null; ctxRef = null; onClick = null; onKey = null;
}
