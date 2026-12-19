// Event and crisis cards (P9 U2; s.8 T22; UI s.18; INDEX R9). Two sources:
//  - event cards: the one shared card store world.events.cards (sent in `lists.cards` when it changes); the player's
//    open cards show as a card with its medallion, a Why? link (the 'event-card' alert), the choices from the events
//    table (static labels, R1) as 2–4 options with their effect chips; answered with `event_choose { card, choice }`.
//  - the bank-panic crisis card: shown iff panic == 1 && card == 0 for the player (s.8 T8–T13): lend, bail out, let
//    fail, suspend gold; each option's lines from `explain crisis:<n>:<card>`; "if no card is played, the banks are let
//    fail"; answered with `crisisCard { card }`.
// Pause rules: a tech learned pauses the game (ctx.setSpeed(0)) and opens a pop-up of what it unlocked; event cards never do;
// the clock then reads "(Paused: <reason>)" and a .tn-pause note stays until the game runs again (app.js setSpeed).
//
//   parseChoices(text) -> [{ id: 'A', label, text, chips: [..] }]   (pure; tests)
//   PAUSE_KINDS, pauseFor(alert, isMine) -> true when the alert pauses the game
//   crisisOptions(get, { me, techs }) -> [{ card, label, icon, locked: null | reason }]
//   eventCardHtml(card, row, { chosen, weeksLeft, whyRef }), crisisCardHtml(options, entries, { nid })  (pure)

import { esc, attrs } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { lockChip } from '../kit/chips.js';
import { entryLines, registerTip } from '../kit/tooltip.js';
import { tone } from '../kit/tone.js';
import { money } from '../kit/fmt.js';
import { reasonText, reasonNamer } from '../kit/reasons.js';
import { names } from './alerts.js';
import { openDialog } from '../kit/dialog.js';
import { techUnlocksHtml, unlockTipHtml, TECH_UNLOCKS_CSS } from '../kit/techunlocks.js';
import { knownIn } from '../kit/known.js';
import { BANKING, STANDARD } from '../../core/finance/consts.js';

/** The reasons namer pauseReason takes: (type, id) -> display name, from the alerts namer. */
const nameFn = (tables) => { const N = names(tables); return (t, x) => (t === 'tech' ? N.tech(x) : t === 'event' ? N.event(x) : ''); };

export const id = 'cards';

/** Alert kinds that pause (Raymond, 17 Dec): only a tech learned (pauseFor checks mine). Pausing is for very important things; before this, event cards
 * (Poor outlook and the rest, the default card too) never pause. The bank panic, famine, tax crisis, revolution and the
 * other red alerts are Victoria 3 notifications (toasts.js). */
export const PAUSE_KINDS = Object.freeze(['tech']);   // Raymond 17 Dec: tech learned only; own event cards were tried and dropped 17 Dec
export const pauseFor = (a, mine) => PAUSE_KINDS.includes(a?.kind) && mine === true;

/** Why the game paused, for the clock and the pause note: { icon, text }. `name(type, id)` is the reasons namer. */
export function pauseReason(a, name = () => '') {
  switch (a?.kind) {
    case 'tech': { const t = a.tech != null ? name('tech', a.tech) : ''; return { icon: 'rp', text: t ? `Your nation learned ${t}` : 'Your nation learned a technology' }; }
    case 'event-card': { const e = a.event != null ? name('event', a.event) : ''; return { icon: 'cards', text: e ? `Event: ${e}` : 'A new event' }; }
    case 'panic': return { icon: 'broken-bank', text: 'Bank panic: choose a crisis card' };
    default: return { icon: 'warning', text: 'Something needs your attention' };
  }
}

/** Pause and say why: the clock reads "(Paused: …)" and a note stays in #toasts until the game runs again. */
function pauseWith(a) {
  C.setSpeed?.(0);
  const r = pauseReason(a, nameFn(C.tables));
  const rs = document.getElementById('runstate');
  if (rs) rs.textContent = `(Paused: ${r.text})`;
  const box = document.getElementById('toasts');
  if (!box) return;
  const t = document.createElement('div');
  t.className = `note tn ${a.kind === 'panic' ? 'tn-neg' : 'tn-info'} tn-pause`;
  t.innerHTML = `${icon(r.icon)}<b>Game paused:</b> ${esc(r.text)}. Press play to go on.`;
  box.append(t);
  if (a.kind === 'tech' && a.tech != null) techPopup(a.tech);
}

/** The tech-learned pop-up: everything the tech unlocked, explained (ui/kit/techunlocks.js). */
function techPopup(techId) {
  const ctx = C;
  registerTip('unlock', (rest) => unlockTipHtml(ctx.tables, rest));   // each line's hover: what it brings, where to act
  const close = openDialog({ title: `${nameFn(ctx.tables)('tech', techId) || techId} Unlocked`, icon: null, cls: 'tu-dlg', body: techUnlocksHtml(ctx.tables, techId),
    actions: [{ label: 'OK' }] });
  // a linked line (a later tech, the laws) opens its screen through app.js's [data-open] handler; the pop-up gets out of the way
  for (const a of document.querySelectorAll('.tu-dlg [data-open]')) a.addEventListener('click', () => close());
}

// Effect chips (bible s.18): "unrest +15", "relations −10", "£ cost". The sign alone does not say good or bad, so the
// subject word does: these are bad when they rise (for you), the GOOD list is good when it rises; anything else neutral.
const BAD_UP = /\b(unrest|deaths?|emigration|premium|freight|rents?|cost|disease|slums?|debt|prices?|food cost|attack rate|seeding)\b/i;
const GOOD_UP = /\b(relations|confidence|approval|prestige|revenue|growth|research|output|incomes?|exports?|Leagues|Grange|Reform Clubs|Millmasters|Gentry|Proprietors|Exchange|group|stocks|living standard|investment|profits)\b/i;

/** effectChips(text) -> { chips: ['unrest +15', '£ cost'], chipTones: ['neg', 'neg'] } (at most 4). */
export function effectChips(text) {
  const chips = [], chipTones = [];
  const add = (c, t) => { if (chips.length < 4 && !chips.includes(c)) { chips.push(c); chipTones.push(t); } };
  for (const m of String(text).matchAll(/((?:[A-Za-z'’]+\s){0,2}[A-Za-z'’]+)\s([+−-]\s?\d+(?:[.,]\d+)?\s?%?)/g)) {
    const subj = m[1].trim(), num = m[2].replace('-', '−').replace(/\s/g, ''), up = num.startsWith('+');
    const words = subj.split(/\s+/), short = words.slice(-2).join(' ');
    const tn = BAD_UP.test(short) ? (up ? 'neg' : 'pos') : GOOD_UP.test(short) ? (up ? 'pos' : 'neg') : 'neutral';
    add(`${short} ${num}`, tn);
  }
  const money = String(text).match(/£\s?\d+(?:[.,]\d+)*\s?[kM]?/);
  if (money) add(money[0].replace(/\s/g, ''), /revenue|lump sum|income/i.test(text) ? 'pos' : 'neg');
  else if (/£|treasury (buys|pays)/.test(text)) add(/£ revenue|lump sum/i.test(text) ? '£ revenue' : '£ cost', /£ revenue|lump sum/i.test(text) ? 'pos' : 'neg');
  // night 3: "Let it vote: may defect." had no chip at all (bible s.18: each option shows its effects as chips)
  if (/\b(may defect|defects?|secedes?|breaks? away)\b/i.test(text)) add('the state may leave', 'neg');
  return { chips, chipTones };
}

/**
 * plainChoice(text) -> the design table's wording made readable (night 3): design notes in brackets ("(existing rule)",
 * "(decided lever)", "(adopted rule)") go, and a bare "£" with no amount ("cost £.", "Relief: £,", "£ per farm level")
 * becomes words. The amounts themselves are missing from the events table (finding for Raymond).
 */
export function plainChoice(text) {
  return String(text ?? '')
    .replace(/\s*\((?:existing|decided|adopted|survey)\s+(?:rule|lever)\)/gi, '')
    .replace(/\bcost £(?=[.,;]|$)/g, 'costs the treasury')
    .replace(/(^|[:\s])£(?=[.,;]|$)/g, '$1the treasury pays')
    .replace(/(^|[:\s])£ (per|to)\b/g, '$1the treasury pays $2')
    .replace(/\s{2,}/g, ' ').trim();
}

/** parseChoices("A) Wait: nothing now. B) Buy forward: ...") -> options; signed numbers and £ become toned chips. */
export function parseChoices(text) {
  const s = String(text ?? '');
  const parts = [];
  const re = /(?:^|\s)([A-F])\)\s/g;
  let m;
  const marks = [];
  while ((m = re.exec(s))) marks.push({ id: m[1], at: m.index + m[0].length, start: m.index });
  marks.forEach((k, i) => {
    const body = s.slice(k.at, i + 1 < marks.length ? marks[i + 1].start : s.length).trim();
    const colon = body.indexOf(':');
    const label = colon > 0 && colon < 60 ? body.slice(0, colon).trim() : body.split(/[.;]/)[0].trim();
    const rest = colon > 0 && colon < 60 ? body.slice(colon + 1).trim() : body;
    const { chips, chipTones } = effectChips(rest);
    parts.push({ id: k.id, label: plainChoice(label), text: plainChoice(rest), chips, chipTones });
  });
  return parts;
}

/**
 * Cards whose code choice ids are not the table's letters (P5-budget M09: stage 'default' reschedule / partial / full; table M09 lists A forced budget, B reschedule, C partial, D full).
 */
export const CODE_CHOICES = Object.freeze({
  BLOC_INVITE: { default: [
    { id: 'A', label: 'Accept', text: 'join the Trade League: tariff-free trade with its members, its leader\'s tariff for outsiders', chips: [], tone: 'good' },
    { id: 'B', label: 'Decline', text: 'relations −50 with the leader, no new invite for 2 years', chips: ['−50'], chipTones: ['neg'], tone: 'bad' }] },
  BLOC_ASK: { default: [
    { id: 'A', label: 'Accept', text: 'they join your Trade League', chips: [], tone: 'good' },
    { id: 'B', label: 'Decline', text: 'relations −20, your leverage advantage over them resets', chips: ['−20'], chipTones: ['neg'], tone: 'bad' }] },
  BLOC_IMPOSE: { default: [
    { id: 'defer', label: 'Not now', text: 'the demand stays open on the Laws screen; until you enact it or refuse it you can start no other law', chips: [], tone: 'mixed' },
    { id: 'enact', label: 'Enact it now', text: 'start enacting it with +10% Success; once begun, you can\'t abandon an enactment until the demand ends', chips: ['+10%'], chipTones: ['pos'], tone: 'good' },
    { id: 'enact_cancel', label: 'Drop the current law and enact it', text: 'the law you are enacting is cancelled; this one starts with +10% Success', chips: ['+10%'], chipTones: ['pos'], tone: 'mixed' },
    { id: 'refuse', label: 'Refuse', text: 'relations −30 with the leader, Trade League cohesion −5, no new demand for a year', chips: ['−30', '−5'], chipTones: ['neg', 'neg'], tone: 'bad' }] },
  M09: {
    default: [
      { id: 'reschedule', label: 'Reschedule', text: 'holders −20%, premium +3%', chips: ['−20%', '+3%'], chipTones: ['pos', 'neg'], tone: 'mixed' },
      { id: 'partial', label: 'Partial default', text: 'holders −50%, premium +6%, creditor relations −30', chips: ['−50%', '+6%', '−30'], chipTones: ['pos', 'neg', 'neg'], tone: 'bad' },
      { id: 'full', label: 'Full default', text: 'no foreign lending for 15 years', chips: [], tone: 'bad' },
    ],
  },
});

/** optionsFor(card, row) -> the options to show (code ids where they differ from the table letters). */
export function optionsFor(card, row) {
  const code = CODE_CHOICES[card?.event];
  if (code) return code[card.stage] ?? code[Object.keys(code)[0]];
  const opts = parseChoices(row?.choices);
  // night 3: an amount the worker knows (snapshot cardCosts) replaces the bare "£ cost" chip
  for (const o of opts) {
    const c = card?.costs?.[o.id], k = o.chips.indexOf('£ cost');
    if (k >= 0 && Number.isFinite(c) && c > 0) o.chips[k] = `−${money(c)}`;
  }
  return opts;
}

const CRISIS = [
  ['lend', 'Lend as last resort', 'life-ring'], ['bailout', 'Bail the banks out', 'treasury'],
  ['fail', 'Let the banks fail', 'broken-bank'], ['suspend_gold', 'Suspend gold payments', 'gold'],
];
const LOLR_TECH = 'T-38';

/** crisisOptions(get, { me, techs }) -> the four cards with a lock reason when the command would refuse it. */
export function crisisOptions(get, { me = 0, techs = [] } = {}) {
  const tech = get('tech'), cbOn = get('cbOn'), banking = get('banking'), standard = get('standard');
  const t = techs.indexOf(LOLR_TECH);
  return CRISIS.map(([card, label, ic]) => {
    let locked = null;
    if (card === 'lend') {
      if (cbOn && !cbOn[me]) locked = 'needs a central bank';
      else if (t >= 0 && !(knownIn(tech, techs, me)?.(LOLR_TECH) ?? true)) locked = `needs ${LOLR_TECH}`;
    }
    if (card === 'bailout' && banking && banking[me] < BANKING.CHARTERED) locked = 'needs chartered banks';
    if (card === 'suspend_gold' && standard && standard[me] === STANDARD.PAPER) locked = 'already on paper money';
    return { card, label, icon: ic, locked };
  });
}

/**
 * chipTone(c) -> 'pos' | 'neg' | 'neutral' (bible s.18: effect chips coloured by what they do to you). Money is read
 * from the treasury's side (−£ a cost, +£ a gain); other numbers carry no sign meaning on their own, so neutral unless
 * the option says (chipTones).
 */
export function chipTone(c) {
  if (/^[−-]\s?£/.test(c)) return 'neg';
  if (/^\+\s?£/.test(c)) return 'pos';
  return 'neutral';
}

/** optionTone(o) -> 'good' | 'mixed' | 'bad' | null: the option's own tone, else from its chips. */
export function optionTone(o) {
  if (o.tone) return o.tone;
  const ts = o.chips.map((c, i) => o.chipTones?.[i] ?? chipTone(c));
  const neg = ts.includes('neg'), pos = ts.includes('pos');
  return neg && pos ? 'mixed' : neg ? 'bad' : pos ? 'good' : null;
}

export function chipHtml(c, tn = chipTone(c)) {
  // night 3: the arrow follows the number's sign and the colour says good or bad ("unrest −20" was green with ⬆)
  const dir = /[−-]\s?\d/.test(c) ? 'down-arrow' : /\+\s?\d/.test(c) ? 'up-arrow' : null;
  return `<span class="chip tn tn-${tn}">${icon(c.includes('£') ? 'coin' : dir ?? (tn === 'pos' ? 'up-arrow' : tn === 'neg' ? 'down-arrow' : 'info'))}${esc(c)}</span>`;
}

/** Events whose card unit is a state index (core/politics/events.js and core/events/harvest.js openCard calls), not
 *  the nation. Night 3; the harvest cards (H01 poor outlook, H02 harvest failure, H08/H09 disasters) were missing, so
 *  "Harvest failure: August harvest quality under 0.80 in a state" never said which state. */
export const STATE_UNIT = Object.freeze(new Set(['L01', 'L02', 'H05', 'L10', 'H01', 'H02', 'H08', 'H09']));

/** whereHtml(card, tables, stateIds) -> "In <state>" with a link that selects it, for state-level cards; '' otherwise. */
export function whereHtml(card, tables, stateIds = [], unrest = null) {
  if (!STATE_UNIT.has(card?.event) || !Number.isInteger(card.unit) || card.unit < 0) return '';
  const id = stateIds[card.unit] ?? tables?.states?.rows?.[card.unit]?.id;
  if (id == null) return '';
  const name = tables?.states?.rows?.[card.unit]?.name ?? id;
  // bible s.18 "what happened": the state's unrest now beside the rule that fired the card
  const u = unrest?.[card.unit];
  const uTxt = Number.isFinite(u) ? ` · turmoil <b class="${u >= 25 ? 'neg' : u >= 12 ? 'warn' : ''}">${Math.round(u)}</b> now` : '';
  return `<p class="cd-trig">${icon('map', { size: 13 })}<span>In <button type="button" class="cd-where" data-state="${esc(id)}">${esc(name)}</button>${uTxt}</span></p>`;
}

/** CARD_TITLES: titles of cards the code defines (no row in the events table). */
export const CARD_TITLES = Object.freeze({ BLOC_INVITE: 'Trade League invitation', BLOC_ASK: 'Request to join your Trade League', BLOC_IMPOSE: 'Foreign legislative demand' });
const SCORE_LABEL = { base: 'Starting score', leverage: 'Leverage advantage (halved)', own: 'Your own bloc\'s cohesion', bloc: 'Their bloc\'s cohesion', cohesion: 'Cohesion lost by taking them in',
  trade: 'Trade between you', relations: 'Relations', dependence: 'Their dependence on you' };

/** blocScoreHtml(card, nameOf) -> the score parts of a Power Bloc invitation or request card (what the answer would be if the game decided). '' for other cards. Pure. */
/** imposeCardHtml(v, nameOf) -> the BLOC_IMPOSE card's line: who demands which law, its enactment chance, and the principle behind it (hover). Pure. */
export function imposeCardHtml(v, nameOf = (x) => x) {
  if (v?.kind !== 'impose') return '';
  const tip = [`${nameOf(v.from)} leads your Trade League and demands its own Education System law of its members (Victoria 3 law imposition).`, ...(v.principle ?? []),
    `Chance a checkpoint moves the law on: ${Math.round((v.chance ?? 0) * 100)}%, +${Math.round(v.success * 100)}% Success if you enact it now.`,
    `Once the law is in force: relations +${v.done} with ${nameOf(v.from)}.`].join('\n');
  return `<p class="cd-trig" title="${esc(tip)}">${icon('crown', { size: 13 })}<span>${esc(nameOf(v.from))} demands that you adopt <b>${esc(v.lawName)}</b> · chance a checkpoint moves it on <b>${Math.round((v.chance ?? 0) * 100)}%</b></span></p>`;
}

export function blocScoreHtml(card, nameOf = (x) => x) {
  const v = card?.view;
  if (!v?.parts) return '';
  const rows = Object.entries(v.parts).map(([k, x]) => `${SCORE_LABEL[k] ?? k} ${x > 0 ? '+' : ''}${x}`).join(' · ');
  const who = nameOf(v.from);
  return `<p class="cd-trig" title="${esc(`The V3 answer score of an AI nation to this ${v.kind === 'invite' ? 'invitation' : 'request'}: ${v.accept} or more accepts`)}">${icon('crown', { size: 13 })}<span>${v.kind === 'invite' ? `${esc(who)} invites you into its Trade League` : `${esc(who)} asks to join your Trade League`}: score <b>${v.score}</b> (accept at ${v.accept}) = ${esc(rows)}</span></p>`;
}

export function eventCardHtml(card, row, { chosen = null, weeksLeft = null, whyRef = null, where = '' } = {}) {
  const opts = optionsFor(card, row);
  const title = row?.name ?? CARD_TITLES[card.event] ?? card.event;

  // night 3: options core does not offer now (no rule yet, or a `needs` that fails) are locked, not sent to be refused
  const off = Array.isArray(card.offered) ? new Set(card.offered) : null;
  const body = opts.length
    ? opts.map((o) => { const ot = optionTone(o), shut = off && !off.has(o.id); return `<button type="button" class="cd-opt${chosen === o.id ? ' on' : ''}${ot ? ` cd-${ot}` : ''}"${shut ? ' disabled title="not open: the game has no rule for this choice here yet, or its condition is not met"' : ` data-choose="${esc(o.id)}" data-card="${card.id}"`}>`
      + `<b>${o.id.length === 1 ? `${esc(o.id)}) ` : ''}${esc(o.label)}</b>${shut ? lockChip('not open') : ''}<small>${esc(o.text)}</small>${o.chips.length ? `<span class="cd-chips">${o.chips.map((c, i) => chipHtml(c, o.chipTones?.[i] ?? chipTone(c))).join('')}</span>` : ''}</button>`; }).join('')
    : `<p>${lockChip('not yet')} This card's choices are not in the events table.</p>`;
  const t = tone('warn', { icon: 'timer' });
  return `<div class="cd" data-cardid="${card.id}"><div class="cd-h"><span class="cd-med">${icon('cards', { size: 22, label: 'event' })}</span><h3>${esc(title)}</h3>`
    + (weeksLeft != null ? `<span class="chip ${t.cls}">${icon('timer')}${esc(String(Math.max(0, weeksLeft)))} wk to choose</span>` : '')
    + (whyRef ? `<button type="button" data-why="${esc(whyRef)}">${icon('why')}Why?</button>` : '')
    + (chosen ? `<button type="button" class="cd-x" data-close-card="${card.id}" title="Close this card: your choice is in, and it takes effect next week" aria-label="close">${icon('close', { size: 14 })}Close</button>` : '')
    + `</div>${where}${row?.trigger ? `<p class="cd-trig">${icon('info')}${esc(row.trigger)}</p>` : ''}<div class="cd-opts">${body}</div>`
    + `${chosen ? `<p class="cd-trig">${icon('check')}Chosen: ${esc(chosen)}; it takes effect next week.</p>` : `<p class="cd-trig">${icon('info')}If you do not choose, the first option that is open is taken.</p>`}</div>`;
}

/**
 * enactCardHtml(card, { chosen, weeksLeft, whyRef }) -> a law-enactment event card (core/politics/enactevents.js view: the
 * title, description, "Because" line, and each option with its effects as chips; options the game cannot offer are locked).
 */
export function enactCardHtml(card, { chosen = null, weeksLeft = null, whyRef = null } = {}) {
  const v = card.view;
  if (!v) return '';
  const body = v.options.map((o) => {
    const shut = o.open === false;
    const chips = o.lines.map((l) => chipHtml(l.text, l.tone)).join('');
    return `<button type="button" class="cd-opt${chosen === o.id ? ' on' : ''}"${shut ? ' disabled title="not open: the treasury cannot pay for it"' : ` data-choose="${esc(o.id)}" data-card="${card.id}"`}>`
      + `<b>${esc(o.id)}) ${esc(o.text)}</b>${shut ? lockChip('not open') : ''}${chips ? `<span class="cd-chips">${chips}</span>` : ''}</button>`;
  }).join('');
  const t = tone('warn', { icon: 'timer' });
  return `<div class="cd" data-cardid="${card.id}"><div class="cd-h"><span class="cd-med">${icon('scales', { size: 22, label: 'enactment event' })}</span><h3>${esc(v.title)}</h3>`
    + (weeksLeft != null ? `<span class="chip ${t.cls}">${icon('timer')}${esc(String(Math.max(0, weeksLeft)))} wk to choose</span>` : '')
    + (whyRef ? `<button type="button" data-why="${esc(whyRef)}">${icon('why')}Why?</button>` : '')
    + (chosen ? `<button type="button" class="cd-x" data-close-card="${card.id}" title="Close this card" aria-label="close">${icon('close', { size: 14 })}Close</button>` : '')
    + `</div><p>${esc(v.desc)}</p><p class="cd-trig">${icon('info')}Because: ${esc(v.because)}</p><div class="cd-opts">${body}</div>`
    + `${chosen ? `<p class="cd-trig">${icon('check')}Chosen: ${esc(chosen)}; it takes effect next week.</p>` : `<p class="cd-trig">${icon('info')}If you do not choose, the first option that is open is taken.</p>`}</div>`;
}

/** noticeHtml(n) -> the "made no choice in X: Y was taken" notice (cards.js keeps it until closed), with links to the Log and the Why? trail. */
export function noticeHtml(n) {
  return `<div class="cd cd-note" data-noteid="${esc(n.id)}"><div class="cd-h"><span class="cd-med">${icon('scroll', { size: 20, label: 'decided for you' })}</span><h3>${esc(n.text)}</h3>`
    + `<button type="button" class="cd-x" data-close-note="${esc(n.id)}" title="Close" aria-label="close">${icon('close', { size: 14 })}</button></div>`
    + `<p class="cd-trig">${icon('info')}The card ran out of time, so the first open option was taken. `
    + `<button type="button" data-open="log" data-args="{}" title="the Ledger log lists every decision">${icon('log')}Open Log</button>`
    + (n.ref ? `<button type="button" data-why="${esc(n.ref)}">${icon('why')}Why?</button>` : '') + `</p></div>`;
}

export function crisisCardHtml(options, entries = {}, { nid = '' } = {}) {
  const opt = options.map((o) => {
    const e = entries[o.card];
    let lines = '';
    if (e && !e.pending) {
      const { rows, total } = entryLines(e);
      lines = `<span class="cd-lines"><span class="num ex" data-explain="crisis:${esc(nid)}:${esc(o.card)}">${icon(e.icon ?? 'info')}${esc(total)}</span>`
        + rows.map((r) => `<small>${icon(r.icon ?? 'info', { size: 12 })}${esc(r.label)} <b>${esc(r.text)}</b></small>`).join('') + '</span>';
    }
    return `<button type="button" class="cd-opt" ${o.locked ? 'disabled' : `data-crisis="${esc(o.card)}"`}>`
      + `<b>${icon(o.icon)}${esc(o.label)}</b>${o.locked ? lockChip(o.locked) : ''}${lines}</button>`;
  }).join('');
  const t = tone('neg', { icon: 'broken-bank' });
  return `<div class="cd cd-crisis"><div class="cd-h"><span class="cd-med ${t.cls}">${icon('broken-bank', { size: 22, label: 'panic' })}</span><h3>Panic in your banks</h3>`
    + `<button type="button" data-why="explain:conf:${esc(nid)}">${icon('why')}Why?</button></div>`
    + `<p class="cd-trig">${icon('warning')}If no card is played, the banks are let fail. Costs use current balances and can change before failure. Owners pay first, then any chosen bailout. All depositors share remaining losses.</p><div class="cd-opts">${opt}</div></div>`;
}

// ------------------------------------------------------------------ screen

const CSS = `
/* The card column hangs from the bottom edge of the construction strip, whatever its height, so a card can never cover it. Before the strip has painted, it starts at the outliner's top. */
#slot-conbar { anchor-name: --conbar; }
#slot-cards { position: fixed; right: 14px; top: calc(var(--topbar-h) + 8px); top: anchor(--conbar bottom, calc(var(--topbar-h) + 8px)); bottom: 12px; z-index: 45; display: flex; flex-direction: column; align-items: flex-end; pointer-events: none; }
#slot-cards:empty { display: none; }
.cds { pointer-events: auto; margin-top: 6px; display: flex; flex-direction: column; gap: 10px; min-height: 0; overflow-y: auto; width: 420px; }
#app:has(#panel:not([hidden])[data-size="wide"]) .cds, #app:has(#panel:not([hidden])[data-size="full"]) .cds { width: var(--outliner-w); }
#app:has(#slot-cards .cds > *) #panel[data-size="full"]:not([hidden]) { right: calc(var(--outliner-w) + 22px); }   /* night 3: a 420px card covered a wide panel's close button; the panel leaves the outliner's width */
.cd { background: var(--pan); border: 1px solid var(--gold); border-radius: 10px; padding: 10px 12px; box-shadow: 0 8px 22px #000a; }
.cd-crisis { border-color: var(--neg); }
.cd-x { display: inline-flex; gap: 3px; align-items: center; padding: 1px 7px; font-size: 12px; }
.cd-note { border-color: var(--warn); }
.cd-note .cd-trig button { padding: 1px 7px; font-size: 12px; }
.cd-h { display: flex; gap: 8px; align-items: center; } .cd-h h3 { margin: 0; flex: 1; font-size: 15px; }
.cd-med { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 50%; border: 2px solid var(--gold); }
.cd-trig { color: var(--dim); font-size: 12px; display: flex; gap: 5px; margin: 6px 0; }
.cd-where { background: none; border: 0; padding: 0; color: var(--link, var(--info)); font: inherit; font-weight: 600; cursor: pointer; text-decoration: underline; }
.cd-opts { display: flex; flex-direction: column; gap: 6px; }
.cd-opt { flex-direction: column; align-items: flex-start; text-align: left; gap: 3px; white-space: normal; }
.cd-opt:disabled { opacity: .55; cursor: not-allowed; }
.cd-opt small { color: var(--dim); }
.cd-opt.cd-good { border-left: 4px solid var(--pos); } .cd-opt.cd-mixed { border-left: 4px solid var(--warn); } .cd-opt.cd-bad { border-left: 4px solid var(--neg); }
.cd-chips, .cd-lines { display: flex; gap: 4px; flex-wrap: wrap; align-items: center; }
`;
function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-u2-cards')) return;
  const s = document.createElement('style'); s.id = 'css-u2-cards'; s.textContent = CSS + TECH_UNLOCKS_CSS; document.head.append(s);
}

let el = null, C = null, offs = [], count = 0, cardAlert = new Map(), chosen = new Map(), crisisEntries = {}, crisisWeek = null, played = null;
let closed = new Set(), notes = [];   // closed: answered cards the player has closed; notes: "made no choice" notices (event.default records of the player's nation)

const actorNation = (w) => (w && (w.type === 'nation' || w.type === 'bank' || w.type === 'owners' || w.type === 'central' || w.type === 'trader') ? w.id : w?.nation ?? undefined);
/** takeDefaults(snap): a card left to its due week is decided for you; keep the notice until it is closed (it links to the Log). */
function takeDefaults(snap) {
  if (!C) return;
  const name = reasonNamer(C.tables);
  (snap?.reasons ?? []).forEach((rec, i) => {
    if (rec.kind !== 'event' || rec.act !== 'default') return;
    const n = actorNation(rec.actor);
    if (n === undefined || !(n === C.me || (C.meId != null && n === C.meId))) return;
    const week = rec.week ?? snap.week, r = { ...rec, week, i: rec.i ?? i };   // i: the index in the week's full list (worker/page-reasons.js)
    notes.push({ id: `${week}:${r.i}`, text: reasonText(r, { name }).text, ref: `reason:${week}:${r.i}` });
  });
  if (notes.length > 3) notes.splice(0, notes.length - 3);
}

function mineAlert(a) {
  const S = C.store, sn = S.static?.stateNation ?? [];
  if (a.nation != null) return a.nation === C.me || a.nation === C.meId;
  if (a.state != null) { const s = typeof a.state === 'number' ? a.state : S.idx('states', a.state); return s >= 0 && sn[s] === C.me; }
  return null;
}

function takeAlerts(alerts) {
  for (const a of alerts ?? []) {
    const i = count++;
    if (a.kind === 'event-card' && a.card != null) cardAlert.set(a.card, i);
    if (pauseFor(a, mineAlert(a)) && C.speed !== 0) pauseWith(a);
  }
}

async function loadCrisis(nid) {
  const out = {};
  for (const [card] of CRISIS) {
    try { out[card] = await C.detail('explain', `crisis:${nid}:${card}`); } catch { out[card] = null; }
  }
  crisisEntries = out;
  render();
}

function render() {
  if (!el || !C) return;
  const S = C.store, me = C.me, nid = C.meId ?? S.id('nations', me);
  const parts = [];
  const panic = S.get('panic'), cardArr = S.get('card');
  if (panic?.[me] === 1 && cardArr?.[me] === 0 && played !== S.week) {
    if (crisisWeek !== S.week) { crisisWeek = S.week; loadCrisis(nid); }
    parts.push(crisisCardHtml(crisisOptions((f) => S.get(f), { me, techs: S.static?.ids?.techs ?? [] }), crisisEntries, { nid }));
  }
  const rows = C.tables?.events?.rows ?? [];
  for (const n of notes) parts.push(noticeHtml(n));
  for (const card of S.lists?.cards ?? []) {
    if (card.nation !== me || closed.has(card.id)) continue;
    const row = rows.find((r) => r.id === card.event) ?? null;
    const ai = cardAlert.get(card.id);
    if (card.kind === 'enactment') { parts.push(enactCardHtml(card, { chosen: chosen.get(card.id) ?? null, weeksLeft: card.due != null ? card.due - (S.week ?? 0) : null, whyRef: ai != null ? `alert:${ai}` : null })); continue; }
    parts.push(eventCardHtml(card, row, { chosen: chosen.get(card.id) ?? null, weeksLeft: card.due != null ? card.due - (S.week ?? 0) : null,
      whyRef: ai != null ? `alert:${ai}` : null, where: blocScoreHtml(card, (id) => C.tables?.nations?.rows?.find((r) => r.id === id)?.name ?? id) + imposeCardHtml(card.view, (id) => C.tables?.nations?.rows?.find((r) => r.id === id)?.name ?? id) + whereHtml(card, C.tables, S.static?.ids?.states ?? [], S.get('unrest')) }));
  }
  el.innerHTML = parts.length ? `<div class="cds" role="dialog" aria-label="decisions">${parts.join('')}</div>` : '';
}

export function mount(target, ctx) {
  injectCss();
  el = target; C = ctx; count = 0; cardAlert = new Map(); chosen = new Map(); closed = new Set(); notes = [];
  takeAlerts(ctx.store.readyMsg?.full?.alerts ?? []);
  const host = el;
  const click = (e) => {
    const st = e.target.closest('[data-state]');
    if (st) { e.stopPropagation(); ctx.bus.emit('select', { type: 'state', id: st.dataset.state }); return; }
    const w = e.target.closest('[data-why]');
    if (w) { e.stopPropagation(); ctx.bus.emit('whyLink', { ref: w.dataset.why }); ctx.why(w.dataset.why); return; }
    const cc = e.target.closest('[data-close-card]');
    if (cc) { closed.add(Number(cc.dataset.closeCard)); render(); return; }
    const cn = e.target.closest('[data-close-note]');
    if (cn) { notes = notes.filter((n) => n.id !== cn.dataset.closeNote); render(); return; }
    const ch = e.target.closest('[data-choose]');
    if (ch) {
      const card = Number(ch.dataset.card), choice = ch.dataset.choose;
      chosen.set(card, choice);
      ctx.send({ kind: 'event_choose', args: { card, choice } });
      render(); return;
    }
    const cr = e.target.closest('[data-crisis]');
    if (cr) {
      played = ctx.store.week;
      ctx.send({ kind: 'crisisCard', args: { card: cr.dataset.crisis } });
      render();
    }
  };
  host.addEventListener('click', click);
  offs = [() => host.removeEventListener('click', click), ctx.store.subscribe((snap) => { takeAlerts(snap?.alerts); takeDefaults(snap); })];
  render();
}

export function update() { render(); }

export function unmount() { for (const f of offs) f?.(); offs = []; if (el) el.innerHTML = ''; el = null; C = null; }
