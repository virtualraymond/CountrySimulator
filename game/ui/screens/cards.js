// Event and crisis cards (P9 U2; s.8 T22; UI s.18; INDEX R9). Two sources:
//  - event cards: the one shared card store world.events.cards (sent in `lists.cards` when it changes); the player's
//    open cards show as a card with its medallion, a Why? link (the 'event-card' alert), the choices from the events
//    table (static labels, R1) as 2–4 options with their effect chips; answered with `event_choose { card, choice }`.
//  - the bank-panic crisis card: shown iff panic == 1 && card == 0 for the player (s.8 T8–T13): lend, bail out, let
//    fail, suspend gold; each option's lines from `explain crisis:<n>:<card>`; "if no card is played, the banks are let
//    fail"; answered with `crisisCard { card }`.
// Pause rules: panic, default (tax crisis / default card), famine and revolution pause the game (ctx.setSpeed(0)).
//
//   parseChoices(text) -> [{ id: 'A', label, text, chips: [..] }]   (pure; tests)
//   PAUSE_KINDS, pauseFor(alert, isMine) -> true when the alert pauses the game
//   crisisOptions(get, { me, techs }) -> [{ card, label, icon, locked: null | reason }]
//   eventCardHtml(card, row, { chosen, weeksLeft, whyRef }), crisisCardHtml(options, entries, { nid })  (pure)

import { esc, attrs } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { lockChip } from '../kit/chips.js';
import { entryLines } from '../kit/tooltip.js';
import { tone } from '../kit/tone.js';

export const id = 'cards';

/** Alert kinds that always pause (UI s.18: revolution, panic, default and famine). */
export const PAUSE_KINDS = Object.freeze(['panic', 'tax-crisis', 'default-card', 'famine', 'revolution']);
export const pauseFor = (a, mine) => PAUSE_KINDS.includes(a?.kind) && mine === true;

/** parseChoices("A) Wait: nothing now. B) Buy forward: ...") -> options; numbers with a sign or £ become chips. */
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
    const chips = [...rest.matchAll(/[+−-]\s?£?\d+(?:[.,]\d+)*\s?%?|£\d+(?:[.,]\d+)*\s?[kM]?/g)].map((x) => x[0].replace('-', '−').replace(/\s/g, '')).slice(0, 4);
    parts.push({ id: k.id, label, text: rest, chips });
  });
  return parts;
}

/**
 * Cards whose code choice ids are not the table's letters (P5-budget M09: stage 'crisis' raise / cut / risk; stage
 * 'default' reschedule / partial / full; table M09 lists A forced budget, B reschedule, C partial, D full).
 */
export const CODE_CHOICES = Object.freeze({
  M09: {
    crisis: [
      { id: 'raise', label: 'Raise taxes', text: 'Every tax that is on rises a quarter of the way to its maximum.', chips: [] },
      { id: 'cut', label: 'Cut spending', text: 'Forced budget: spending is cut and the works programme slows.', chips: [] },
      { id: 'risk', label: 'Ride it out', text: 'Change nothing now and risk a default test.', chips: [] },
    ],
    default: [
      { id: 'reschedule', label: 'Reschedule', text: 'holders −20%, premium +3%', chips: ['−20%', '+3%'] },
      { id: 'partial', label: 'Partial default', text: 'holders −50%, premium +6%, creditor relations −30', chips: ['−50%', '+6%', '−30'] },
      { id: 'full', label: 'Full default', text: 'no foreign lending for 15 years', chips: [] },
    ],
  },
});

/** optionsFor(card, row) -> the options to show (code ids where they differ from the table letters). */
export function optionsFor(card, row) {
  const code = CODE_CHOICES[card?.event];
  if (code) return code[card.stage] ?? code[Object.keys(code)[0]];
  return parseChoices(row?.choices);
}

const CRISIS = [
  ['lend', 'Lend as last resort', 'life-ring'], ['bailout', 'Bail the banks out', 'treasury'],
  ['fail', 'Let the banks fail', 'broken-bank'], ['suspend_gold', 'Suspend gold payments', 'gold'],
];
const BANKING_CHARTERED = 2, STANDARD_PAPER = 3, LOLR_TECH = 'T-38';

/** crisisOptions(get, { me, techs }) -> the four cards with a lock reason when the command would refuse it. */
export function crisisOptions(get, { me = 0, techs = [] } = {}) {
  const tech = get('tech'), cbOn = get('cbOn'), banking = get('banking'), standard = get('standard');
  const t = techs.indexOf(LOLR_TECH);
  return CRISIS.map(([card, label, ic]) => {
    let locked = null;
    if (card === 'lend') {
      if (cbOn && !cbOn[me]) locked = 'needs a central bank';
      else if (tech && t >= 0 && !tech[me * techs.length + t]) locked = `needs ${LOLR_TECH}`;
    }
    if (card === 'bailout' && banking && banking[me] < BANKING_CHARTERED) locked = 'needs chartered banks';
    if (card === 'suspend_gold' && standard && standard[me] === STANDARD_PAPER) locked = 'already on paper money';
    return { card, label, icon: ic, locked };
  });
}

function chipHtml(c) {
  return `<span class="chip tn tn-neutral">${icon(c.includes('£') ? 'coin' : 'info')}${esc(c)}</span>`;
}

export function eventCardHtml(card, row, { chosen = null, weeksLeft = null, whyRef = null } = {}) {
  const opts = optionsFor(card, row);
  const title = row?.name ?? card.event;
  const body = opts.length
    ? opts.map((o) => `<button type="button" class="cd-opt${chosen === o.id ? ' on' : ''}" data-choose="${esc(o.id)}" data-card="${card.id}">`
      + `<b>${o.id.length === 1 ? `${esc(o.id)}) ` : ''}${esc(o.label)}</b><small>${esc(o.text)}</small>${o.chips.length ? `<span class="cd-chips">${o.chips.map(chipHtml).join('')}</span>` : ''}</button>`).join('')
    : `<p>${lockChip('not yet')} This card's choices are not in the events table.</p>`;
  const t = tone('warn', { icon: 'timer' });
  return `<div class="cd" data-cardid="${card.id}"><div class="cd-h"><span class="cd-med">${icon('cards', { size: 22, label: 'event' })}</span><h3>${esc(title)}</h3>`
    + (weeksLeft != null ? `<span class="chip ${t.cls}">${icon('timer')}${esc(String(Math.max(0, weeksLeft)))} wk to choose</span>` : '')
    + (whyRef ? `<button type="button" data-why="${esc(whyRef)}">${icon('why')}Why?</button>` : '')
    + `</div>${row?.trigger ? `<p class="cd-trig">${icon('info')}${esc(row.trigger)}</p>` : ''}<div class="cd-opts">${body}</div>`
    + `${chosen ? `<p class="cd-trig">${icon('check')}Chosen: ${esc(chosen)}; it takes effect next week.</p>` : `<p class="cd-trig">${icon('info')}If you do not choose, the first option that is open is taken.</p>`}</div>`;
}

export function crisisCardHtml(options, entries = {}, { nid = '' } = {}) {
  const opt = options.map((o) => {
    const e = entries[o.card];
    let lines = '';
    if (e && !e.pending) {
      const { rows, total } = entryLines(e);
      lines = `<span class="cd-lines"><span class="num ex" data-explain="crisis:${esc(nid)}:${esc(o.card)}">${icon(e.icon ?? 'info')}${esc(total)}</span>`
        + rows.slice(0, 3).map((r) => `<small>${icon(r.icon ?? 'info', { size: 12 })}${esc(r.label)} <b>${esc(r.text)}</b></small>`).join('') + '</span>';
    }
    return `<button type="button" class="cd-opt" ${o.locked ? 'disabled' : `data-crisis="${esc(o.card)}"`}>`
      + `<b>${icon(o.icon)}${esc(o.label)}</b>${o.locked ? lockChip(o.locked) : ''}${lines}</button>`;
  }).join('');
  const t = tone('neg', { icon: 'broken-bank' });
  return `<div class="cd cd-crisis"><div class="cd-h"><span class="cd-med ${t.cls}">${icon('broken-bank', { size: 22, label: 'panic' })}</span><h3>Panic in your banks</h3>`
    + `<button type="button" data-why="explain:conf:${esc(nid)}">${icon('why')}Why?</button></div>`
    + `<p class="cd-trig">${icon('warning')}If no card is played, the banks are let fail.</p><div class="cd-opts">${opt}</div></div>`;
}

// ------------------------------------------------------------------ screen

const CSS = `
.cds { position: fixed; right: 14px; top: calc(var(--topbar-h) + 50px); z-index: 45; display: flex; flex-direction: column; gap: 10px; max-height: calc(100vh - 120px); overflow-y: auto; width: 420px; }
.cd { background: var(--pan); border: 1px solid var(--gold); border-radius: 10px; padding: 10px 12px; box-shadow: 0 8px 22px #000a; }
.cd-crisis { border-color: var(--neg); }
.cd-h { display: flex; gap: 8px; align-items: center; } .cd-h h3 { margin: 0; flex: 1; font-size: 15px; }
.cd-med { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 50%; border: 2px solid var(--gold); }
.cd-trig { color: var(--dim); font-size: 12px; display: flex; gap: 5px; margin: 6px 0; }
.cd-opts { display: flex; flex-direction: column; gap: 6px; }
.cd-opt { flex-direction: column; align-items: flex-start; text-align: left; gap: 3px; white-space: normal; }
.cd-opt small { color: var(--dim); }
.cd-chips, .cd-lines { display: flex; gap: 4px; flex-wrap: wrap; align-items: center; }
`;
function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-u2-cards')) return;
  const s = document.createElement('style'); s.id = 'css-u2-cards'; s.textContent = CSS; document.head.append(s);
}

let el = null, C = null, offs = [], count = 0, cardAlert = new Map(), chosen = new Map(), crisisEntries = {}, crisisWeek = null, played = null;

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
    if (pauseFor(a, mineAlert(a)) && C.speed !== 0) C.setSpeed?.(0);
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
  for (const card of S.lists?.cards ?? []) {
    if (card.nation !== me) continue;
    const row = rows.find((r) => r.id === card.event) ?? null;
    const ai = cardAlert.get(card.id);
    parts.push(eventCardHtml(card, row, { chosen: chosen.get(card.id) ?? null, weeksLeft: card.due != null ? card.due - (S.week ?? 0) : null,
      whyRef: ai != null ? `alert:${ai}` : null }));
  }
  el.innerHTML = parts.length ? `<div class="cds" role="dialog" aria-label="decisions">${parts.join('')}</div>` : '';
}

export function mount(target, ctx) {
  injectCss();
  el = target; C = ctx; count = 0; cardAlert = new Map(); chosen = new Map();
  takeAlerts(ctx.store.readyMsg?.full?.alerts ?? []);
  const host = el;
  const click = (e) => {
    const w = e.target.closest('[data-why]');
    if (w) { e.stopPropagation(); ctx.bus.emit('whyLink', { ref: w.dataset.why }); ctx.why(w.dataset.why); return; }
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
  offs = [() => host.removeEventListener('click', click), ctx.store.subscribe((snap) => takeAlerts(snap?.alerts))];
  render();
}

export function update() { render(); }

export function unmount() { for (const f of offs) f?.(); offs = []; if (el) el.innerHTML = ''; el = null; C = null; }
