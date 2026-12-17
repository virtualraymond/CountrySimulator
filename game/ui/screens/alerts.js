// Alerts bar (P9 U2; s.8 T21; UI s.17). Every alert kind the core raises has a text and a lever map (ALERTS; the test
// checks every kind of C1–C3 and the later phases). Severity: red = --neg + warning (act soon), amber = --warn + timer
// (worth fixing), blue = --info + info (news / opportunity). At most 5 red groups shown; duplicates grouped by kind;
// up to 3 lever buttons that open the right screen with the lever highlighted (they never act); a Why? link
// (alert index in the worker history); right-click snoozes the kind for 26 weeks; ✕ dismisses.
//
// The bar also keeps the session's alert feed for the Ledger log: the log asks for it on the bus
// (bus.emit('alertsFeed', { reply(list) })), so the two screens never import each other.
//
//   ALERTS                      kind -> { sev, icon, text(a, N), levers(a), bar }
//   alertInfo(a, N) -> { sev, icon, text, levers, bar, known }   (unknown kind -> blue, "<kind>", no levers: never blank)
//   isMine(a, { me, meId, stateNation, stateIdx, buildingState }) -> true | false | null (null = continent-wide)
//   groupAlerts(list, { week }) -> [{ kind, sev, count, latest, info }] red, amber, blue; newest first
//   barHtml(groups, { maxRed = 5, snoozed, open }) -> HTML (pure; tests)

import { esc, attrs } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { tone } from '../kit/tone.js';
import { pct, money, num } from '../kit/fmt.js';

export const id = 'alerts';

export const SEV = Object.freeze({ red: { tone: 'neg', icon: 'warning', keep: 13 }, amber: { tone: 'warn', icon: 'timer', keep: 8 }, blue: { tone: 'info', icon: 'info', keep: 4 } });
export const MAX_RED = 5;
export const SNOOZE_WEEKS = 26;

const L = {
  budget: { screen: 'money', args: { tab: 'budget' }, label: 'Budget', icon: 'treasury' },
  works: { screen: 'money', args: { tab: 'budget', highlight: 'works' }, label: 'Public works', icon: 'shovel-rail' },
  debt: { screen: 'money', args: { tab: 'debt' }, label: 'Debt', icon: 'scroll' },
  credit: { screen: 'money', args: { tab: 'credit' }, label: 'Credit', icon: 'gauge' },
  rate: { screen: 'money', args: { tab: 'credit', highlight: 'bankRate' }, label: 'Bank rate', icon: 'bank' },
  cards: { screen: 'money', args: { tab: 'credit', highlight: 'crisisCard' }, label: 'Crisis cards', icon: 'cards' },
  banks: { screen: 'money', args: { tab: 'banks' }, label: 'Banks', icon: 'bank' },
  currency: { screen: 'money', args: { tab: 'currency' }, label: 'Currency', icon: 'gold' },
  invest: { screen: 'money', args: { tab: 'invest' }, label: 'Investment', icon: 'crane' },
  market: { screen: 'market', args: {}, label: 'Market', icon: 'market' },
  trade: { screen: 'trade', args: {}, label: 'Trade', icon: 'trade' },
  overrides: { screen: 'trade', args: { tab: 'overrides' }, label: 'Overrides', icon: 'shield' },
  tariff: { screen: 'trade', args: { tab: 'tariff' }, label: 'Tariffs', icon: 'tax' },
  laws: { screen: 'laws', args: {}, label: 'Laws', icon: 'laws' },
  interests: { screen: 'interests', args: {}, label: 'Interests', icon: 'interests' },
  diplomacy: { screen: 'diplomacy', args: {}, label: 'Diplomacy', icon: 'diplomacy' },
  workforce: { screen: 'workforce', args: {}, label: 'Workforce', icon: 'worker' },
  population: { screen: 'population', args: {}, label: 'Population', icon: 'people' },
  tech: { screen: 'techtree', args: {}, label: 'Tech tree', icon: 'tech' },
  verdict: { screen: 'verdict', args: {}, label: 'Verdict', icon: 'verdict' },
  paths: { screen: 'paths', args: {}, label: 'Paths', icon: 'paths' },
  log: { screen: 'log', args: {}, label: 'Log', icon: 'log' },
  gazette: { screen: 'gazette', args: {}, label: 'Gazette', icon: 'gazette' },
};
const st = (a) => (a.state != null ? { screen: 'state', args: { state: a.state }, label: 'State', icon: 'state' } : null);
const bld = (a) => (a.building != null ? { screen: 'building', args: { building: a.building }, label: 'Building', icon: 'building' } : null);
const words = (x) => String(x ?? '').replace(/_/g, ' ');

/** kind -> [sev, icon, text(a, N), levers(a), bar = true]. N = names(tables). */
const A = {
  // C1 (markets, production)
  'owners-overdrawn': ['amber', 'coin', (a, N) => `Owners in ${N.nation(a.nation)} are overdrawn (${money(a.amount)})`, () => [L.invest, L.market]],
  'building-worn': ['amber', 'wrench', (a) => `${a.building} has worn down to ${num(a.capacity)} of ${num(a.built)} built`, (a) => [bld(a), L.invest]],
  // C2 (trade)
  'override-expiring': ['amber', 'timer', (a, N) => `Your ${words(a.override)}${a.good ? ` on ${N.good(a.good)}` : ''} ends in 2 weeks`, () => [L.overrides]],
  'override-expired': ['blue', 'info', (a, N) => `Your ${words(a.override)}${a.good ? ` on ${N.good(a.good)}` : ''} has ended`, () => [L.overrides]],
  'command-rejected': ['amber', 'cross', (a) => `Order "${a.command}" was not carried out (${words(a.code)})`, () => [L.log]],
  'command-unknown': ['amber', 'cross', (a) => `Order "${a.command}" is not known yet`, () => [L.log]],
  // C3 (money)
  panic: ['red', 'broken-bank', (a, N) => `Panic in ${N.nation(a.nation)}'s banks: a year's losses are ${pct(a.loss_share)} of their capital`, () => [L.cards, L.rate, L.banks]],
  strain: ['amber', 'timer', (a, N) => `Strain in ${N.nation(a.nation)}'s banks: confidence fell ${num(a.conf_drop, 0)} points; ${a.timer ?? 13} weeks to steady them`, () => [L.rate, L.credit, L.banks]],
  'continent-crisis': ['red', 'broken-bank', (a) => `A continent-wide banking crisis: ${pct(a.panic_deposit_share)} of deposits are in panic`, () => [L.credit, L.banks]],
  'bank-failure': ['red', 'broken-bank', (a, N) => `Banks in ${N.nation(a.nation)} failed: deposits cut ${pct(a.cut_share)}${a.bailout ? ' (bailed out)' : ''}`, () => [L.banks, L.works, L.credit]],
  'tax-crisis': ['red', 'scroll', (a, N) => `Tax crisis in ${N.nation(a.nation)}: debt is ${pct(a.debt_output)} of yearly output`, () => [L.debt, L.budget]],
  'gold-drain': ['amber', 'gold', (a, N) => `Gold drain in ${N.nation(a.nation)}: the vault lost ${pct(a.lost)} in 13 weeks`, () => [L.currency, L.rate, L.trade]],
  // P4 (labour, population)
  unemployment: ['amber', 'worker', (a, N) => `Joblessness in ${N.nation(a.nation)} is ${pct(a.amount)}`, () => [L.works, L.workforce]],
  'servants-dismissed': ['amber', 'worker', (a, N) => `Servants dismissed in ${N.state(a.state)} (${num(a.amount, 0)})`, (a) => [st(a), L.workforce]],
  'plots-full': ['amber', 'grain', (a, N) => `Family plots in ${N.state(a.state)} are full: the jobless there stay jobless`, (a) => [st(a), L.workforce]],   // P10 s.12.1
  'mine-exhausted': ['amber', 'g-raw', (a, N) => `The ${N.good(a.good)} deposit in ${N.state(a.state)} is worked out`, (a) => [st(a), L.invest]],
  'disease-pressure': ['amber', 'warning', (a, N) => `Disease pressure is high in ${N.state(a.state)}`, (a) => [st(a), L.population, L.budget]],
  cholera: ['red', 'warning', (a, N) => `Cholera in ${N.state(a.state)}`, (a) => [st(a), L.population, L.budget]],
  famine: ['red', 'grain', (a, N) => `Famine in ${N.state(a.state)}: fed ${pct(a.fed)}`, (a) => [st(a), L.population, L.market]],
  // P5 (budget, politics, diplomacy)
  'treasury-overdrawn': ['red', 'treasury', (a, N) => `The treasury of ${N.nation(a.nation)} is overdrawn${a.amount != null ? ` (${money(a.amount)})` : ''}`, () => [L.budget, L.debt]],
  'works-advice': ['amber', 'shovel-rail', (a, N) => `Joblessness in ${N.nation(a.nation)} has stayed past the works line (${pct(a.avg3)})`, () => [L.works, L.workforce]],
  'budget-act': ['blue', 'tax', (a) => `A budget act for the ${words(a.tax)} tax goes to the Interests`, () => [L.budget, L.laws]],
  'relations-hit': ['amber', 'diplomacy', (a, N) => `${N.nation(a.nation)}'s partial default hurt relations`, () => [L.diplomacy]],
  'default-card': ['red', 'scroll', (a, N) => `${N.nation(a.nation)} must choose how to meet its debts`, () => [L.debt, L.budget]],
  'forced-budget': ['red', 'treasury', (a, N) => `${N.nation(a.nation)} is on a forced budget`, () => [L.budget, L.debt]],
  'law-enacted': ['blue', 'laws', (a, N) => `${N.nation(a.nation)} enacted ${a.law ? words(a.law) : `the ${words(a.tax)} tax`}`, () => [L.laws]],
  'campaign-stalled': ['amber', 'timer', (a, N) => `${N.nation(a.nation)}'s law campaign has stalled`, () => [L.laws, L.interests]],
  'campaign-failed': ['amber', 'cross', (a, N) => `${N.nation(a.nation)}'s law campaign failed`, () => [L.laws, L.interests]],
  'reserves-short': ['amber', 'gold', (a, N) => `${N.nation(a.nation)} lacks the reserves the law needs`, () => [L.currency, L.laws]],
  agreement: ['blue', 'diplomacy', (a, N) => `${N.nation(a.nation)} and ${N.nation(a.with)} signed ${a.agreement ? `a ${words(a.agreement)} agreement` : 'an agreement'}`, () => [L.diplomacy]],
  'agreement-strained': ['amber', 'diplomacy', (a, N) => `The ${words(a.agreement)} agreement with ${N.nation(a.with)} is strained`, () => [L.diplomacy]],
  'tariff-war': ['red', 'tax', (a, N) => `Tariff war with ${N.nation(a.with)}`, () => [L.tariff, L.diplomacy]],
  'secession-vote': ['red', 'flag', (a, N) => `${N.state(a.state)} votes on leaving ${N.nation(a.nation)}`, (a) => [st(a), L.laws]],
  'general-strike': ['red', 'unrest', (a, N) => `General strike in ${N.nation(a.nation)}`, () => [L.workforce, L.laws, L.interests]],
  strike: ['amber', 'unrest', (a, N) => `Strike in ${N.state(a.state)}`, (a) => [st(a), L.workforce]],
  'bread-riot': ['red', 'grain', (a, N) => `Bread riot in ${N.state(a.state)}`, (a) => [st(a), L.market, L.population]],
  defiant: ['red', 'interests', (a, N) => `The ${N.group(a.group)} defy the government`, () => [L.interests, L.laws]],
  'group-angry': ['amber', 'interests', (a, N) => `The ${N.group(a.group)} are angry`, () => [L.interests, L.laws]],
  temperament: ['blue', 'interests', (a, N) => `${a.leader ?? 'A new leader'} leads the ${N.group(a.group)}`, () => [L.interests]],
  'regime-fall': ['red', 'crown', (a, N) => `The government of ${N.nation(a.nation)} fell; the ${N.group(a.ruling)} rule`, () => [L.interests, L.laws]],
  'revolution-brewing': ['red', 'unrest', (a, N) => `Revolution is brewing in ${N.nation(a.nation)}`, () => [L.interests, L.laws, L.population]],
  revolution: ['red', 'unrest', (a, N) => `Revolution in ${N.nation(a.nation)}`, () => [L.interests, L.laws]],
  'regime-danger': ['red', 'unrest', (a, N) => `The regime in ${N.nation(a.nation)} is in danger (unrest ${num(a.unrest, 0)})`, () => [L.interests, L.laws, L.population]],
  // P6 (research, paths, verdict, losses)
  tech: ['blue', 'rp', (a, N) => `${N.nation(a.nation)} learned ${N.tech(a.tech)}`, () => [L.tech], false],
  'research-idle': ['amber', 'rp', (a, N) => `Scholars in ${N.nation(a.nation)} are idle: nothing to study`, () => [L.tech]],
  'fork-open': ['blue', 'paths', () => 'A fork in the national path is open', () => [L.paths, L.verdict]],
  'creditors-restless': ['red', 'scroll', (a) => `Creditors are restless: ${a.weeksLeft ?? ''} weeks to pay`, () => [L.debt, L.budget]],
  receivership: ['red', 'scroll', (a, N) => `${N.nation(a.nation)} is under a debt commission`, () => [L.debt, L.budget]],
  collapse: ['red', 'cross', (a, N) => `${N.nation(a.nation)} has collapsed`, () => [L.verdict]],
  'game-over': ['red', 'verdict', (a) => `The game is over (${words(a.end)})`, () => [L.verdict]],
  // P7 (AI) and the shared card store (toasts, cards.js and gazette.js show these; not on the bar)
  'ai-lead': ['blue', 'flag', (a, N) => `${N.nation(a.nation)} takes a new course`, () => [L.diplomacy], false],
  'event-card': ['blue', 'cards', (a, N) => `A decision is waiting: ${N.event(a.event)}`, () => [], false],
  gazette: ['blue', 'gazette', (a, N) => `Decided for you and reported in the Gazette: ${N.event(a.event)}`, () => [L.gazette], false],
};

export const ALERTS = Object.freeze(Object.fromEntries(Object.entries(A).map(([k, [sev, ic, text, levers, bar = true]]) => [k, Object.freeze({ sev, icon: ic, text, levers, bar })])));

/** The alert kinds the core contracts name (C1 s.6 market, C2 trade, C3 s.8 finance): each needs text + levers (test). */
export const CONTRACT_ALERTS = Object.freeze(['owners-overdrawn', 'building-worn', 'override-expiring', 'override-expired', 'command-rejected',
  'command-unknown', 'panic', 'strain', 'continent-crisis', 'bank-failure', 'tax-crisis', 'gold-drain']);

/** names(tables) -> N: ids or indices to player names (static labels, R1). */
export function names(tables) {
  const by = (t, x) => {
    const rows = tables?.[t]?.rows ?? [];
    const r = typeof x === 'number' ? rows[x] : rows.find((y) => y.id === x);
    return r?.name ?? (x == null ? '?' : String(x));
  };
  return { nation: (x) => by('nations', x), state: (x) => by('states', x), good: (x) => by('goods', x), tech: (x) => by('techs', x),
    group: (x) => by('interest_groups', x), event: (x) => (x == null ? 'an event' : by('events', x)) };
}

export function alertInfo(a, N = names(null)) {
  const d = ALERTS[a?.kind];
  if (!d) return { sev: 'blue', icon: 'info', text: words(a?.kind ?? 'alert').replace(/-/g, ' '), levers: [], bar: true, known: false };
  let text;
  try { text = d.text(a, N); } catch { text = String(a.kind).replace(/-/g, ' '); }
  return { sev: d.sev, icon: d.icon, text, levers: (d.levers(a) ?? []).filter(Boolean).slice(0, 3), bar: d.bar, known: true };
}

/** isMine(a, opts) -> true (about the player), false (about a rival), null (continent-wide / no owner). */
export function isMine(a, { me = 0, meId = null, stateNation = [], stateIdx = () => -1, buildingState = () => -1 } = {}) {
  if (a.nation != null) return a.nation === me || (meId != null && a.nation === meId);
  if (a.state != null) { const s = typeof a.state === 'number' ? a.state : stateIdx(a.state); return s >= 0 ? stateNation[s] === me : null; }
  if (a.building != null) { const s = buildingState(a.building); return s >= 0 ? stateNation[s] === me : null; }
  return null;
}

/** groupAlerts(list, { week }) -> groups by kind (still inside their keep window), red, amber, blue; newest first. */
export function groupAlerts(list, { week = Infinity } = {}) {
  const by = new Map();
  for (const a of list) {
    const info = a.info ?? alertInfo(a);
    if (week - (a.week ?? 0) > SEV[info.sev].keep) continue;
    const g = by.get(a.kind);
    if (!g) by.set(a.kind, { kind: a.kind, sev: info.sev, count: 1, latest: a, info });
    else { g.count++; if ((a.index ?? 0) >= (g.latest.index ?? 0)) { g.latest = a; g.info = info; } }
  }
  const order = { red: 0, amber: 1, blue: 2 };
  return [...by.values()].sort((x, y) => order[x.sev] - order[y.sev] || (y.latest.index ?? 0) - (x.latest.index ?? 0));
}

/** barHtml(groups, { maxRed, snoozed, open }) -> the bar (pure). */
export function barHtml(groups, { maxRed = MAX_RED, snoozed = 0, open = false } = {}) {
  const red = groups.filter((g) => g.sev === 'red');
  const nRed = open ? red.length : Math.min(red.length, maxRed);
  const shown = [...red.slice(0, nRed), ...groups.filter((g) => g.sev !== 'red')];
  const rows = shown.map((g) => {
    const S = SEV[g.sev];
    const t = tone(S.tone, { icon: S.icon });
    const levers = g.info.levers.map((l) => `<button type="button" class="al-lv"${attrs({ 'data-open': l.screen, 'data-args': JSON.stringify(l.args ?? {}) })}>${icon(l.icon)}${esc(l.label)}</button>`).join('');
    const why = g.latest.index != null ? `<button type="button" class="al-why" data-why="alert:${g.latest.index}" title="Why?">${icon('why')}Why?</button>` : '';
    return `<div class="al ${t.cls}" data-kind="${esc(g.kind)}" data-sev="${g.sev}" title="right-click: snooze this kind for ${SNOOZE_WEEKS} weeks">${icon(S.icon, { label: g.sev === 'red' ? 'act soon' : g.sev === 'amber' ? 'worth fixing' : 'news' })}`
      + `${icon(g.info.icon)}<span class="al-t">${esc(g.info.text)}</span>${g.count > 1 ? `<span class="count chip tn tn-neutral">×${g.count}</span>` : ''}`
      + `<span class="al-a">${levers}${why}<button type="button" class="al-x" data-dismiss="${esc(g.kind)}" aria-label="dismiss">${icon('close')}</button></span></div>`;
  });
  if (red.length > nRed) rows.push(`<button type="button" class="al-more tn tn-neg" data-more="1">${icon('warning')}${red.length - nRed} more urgent</button>`);
  if (snoozed > 0) rows.push(`<button type="button" class="al-more" data-unsnooze="1">${icon('timer')}${snoozed} kinds snoozed: show again</button>`);
  return rows.length ? `<div class="alb" role="region" aria-label="alerts">${rows.join('')}</div>` : '';
}

/** badgesHtml(groups) -> the top bar's alert medallions (V3): one per severity that has alerts, with its count (pure). */
export function badgesHtml(groups) {
  const WORD = { red: 'act soon', amber: 'worth fixing', blue: 'news' };
  return ['red', 'amber', 'blue'].map((sev) => {
    const n = groups.filter((g) => g.sev === sev).length;
    return n ? `<button type="button" class="al-md ${sev}" data-al-sev="${sev}" title="${n} ${WORD[sev]}: show in the outliner">${n}${sev === 'blue' ? '' : '<i>!</i>'}</button>` : '';
  }).join('');
}

// ------------------------------------------------------------------ screen

const CSS = `
.alb { display: flex; flex-direction: column; gap: 3px; padding: 4px 10px; background: var(--pan2); border-bottom: 1px solid var(--line); max-height: calc(var(--uih) * .3); overflow-y: auto; }
.al { display: flex; gap: 6px; align-items: center; padding: 3px 8px; border-left: 3px solid var(--tc); background: var(--tbg); border-radius: 4px; font-size: 13px; }
.al-t { flex: 1; min-width: 0; color: var(--ink); }
.al-a { display: inline-flex; gap: 4px; align-items: center; flex: none; }
.al-a button, .al-more { padding: 1px 7px; font-size: 12px; }
.al-x { background: transparent; border-color: transparent; }
.al-more { align-self: flex-start; }
`;
function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-u2-alerts')) return;
  const s = document.createElement('style'); s.id = 'css-u2-alerts'; s.textContent = CSS; document.head.append(s);
}

const FEED_MAX = 3000;
let el = null, C = null, offs = [], feed = [], count = 0, dismissed = new Map(), snooze = new Map(), openRed = false, dirty = true, lastWeek = null, seenReady = null;
const mySent = new Map();   // command kind -> week the player last sent it

function scopeOpts() {
  const S = C.store, stc = S.static ?? {};
  const bl = S.lists?.buildings ?? [];
  return { me: C.me, meId: C.meId, stateNation: stc.stateNation ?? [], stateIdx: (x) => S.idx('states', x),
    buildingState: (x) => { const b = bl.find((y) => y.id === x); return b ? b.state : -1; } };
}

function take(alerts) {
  if (!alerts?.length || !C) return;
  const N = names(C.tables), opts = scopeOpts();
  for (const a of alerts) {
    const rec = { ...a, index: count++ };
    rec.info = alertInfo(rec, N);
    rec.mine = isMine(rec, opts);
    // a rejected / unknown order has no nation: it is ours only if we sent that kind of order in the last 4 weeks
    if (rec.mine === null && (rec.kind === 'command-rejected' || rec.kind === 'command-unknown')) {
      const sent = mySent.get(rec.command);
      rec.mine = sent != null && (rec.week ?? 0) - sent <= 4;
    }
    feed.push(rec);
  }
  if (feed.length > FEED_MAX) feed.splice(0, feed.length - FEED_MAX);
  dirty = true;
}

function render() {
  if (!el || !dirty) return;
  dirty = false;
  const week = C.store.week ?? 0;
  for (const [k, until] of snooze) if (until <= week) snooze.delete(k);
  const list = feed.filter((a) => a.info.bar && a.mine !== false && !snooze.has(a.kind) && !(dismissed.get(a.kind) >= a.index));
  const groups = groupAlerts(list, { week });
  el.innerHTML = barHtml(groups, { snoozed: snooze.size, open: openRed });
  const bd = typeof document !== 'undefined' && document.getElementById('tb-badges');
  if (bd) bd.innerHTML = badgesHtml(groups);
  const on = typeof document !== 'undefined' && document.getElementById('ol-n');
  if (on) on.textContent = groups.length ? String(groups.length) : '';
}

export function mount(target, ctx) {
  injectCss();
  el = target; C = ctx; feed = []; count = 0; dismissed = new Map(); snooze = new Map(); dirty = true; seenReady = ctx.store.readyMsg;
  take(ctx.store.readyMsg?.full?.alerts ?? []);            // the ready snapshot's alerts are history indices 0..k-1
  const host = el;
  const onClick = (e) => {
    const w = e.target.closest('[data-why]');
    if (w) { e.stopPropagation(); ctx.bus.emit('whyLink', { ref: w.dataset.why }); ctx.why(w.dataset.why); return; }
    const d = e.target.closest('[data-dismiss]');
    if (d) { dismissed.set(d.dataset.dismiss, count - 1); dirty = true; render(); return; }
    if (e.target.closest('[data-more]')) { openRed = !openRed; dirty = true; render(); return; }
    if (e.target.closest('[data-unsnooze]')) { snooze.clear(); dirty = true; render(); }
    // lever buttons carry data-open: the router opens the screen with the lever highlighted (args.highlight); never acts
  };
  const onCtx = (e) => {
    const row = e.target.closest('.al[data-kind]');
    if (!row) return;
    e.preventDefault();
    snooze.set(row.dataset.kind, (ctx.store.week ?? 0) + SNOOZE_WEEKS);
    dirty = true; render();
  };
  host.addEventListener('click', onClick); host.addEventListener('contextmenu', onCtx);
  offs = [
    () => host.removeEventListener('click', onClick), () => host.removeEventListener('contextmenu', onCtx),
    ctx.store.subscribe((snap, S) => {                                 // every snapshot, even ones a frame skips
      // P10 final check: a new READY in the same page (new game, load, tutorial: ui/session.js restart) starts a new
      // feed, so the bar never shows the previous game's alerts
      if (S?.readyMsg !== seenReady) { seenReady = S?.readyMsg; feed = []; count = 0; dismissed = new Map(); snooze = new Map(); mySent.clear(); dirty = true; }
      take(snap?.alerts);
    }),
    ctx.bus.on('alertsFeed', (p) => p?.reply?.(feed.slice())),
    ctx.bus.on('command', (p) => { if (p?.kind) mySent.set(p.kind, ctx.store.week ?? 0); }),
  ];
  render();
}

export function update(snap) {
  if (snap?.week !== lastWeek) { lastWeek = snap?.week; dirty = true; }
  render();
}

export function unmount() { for (const f of offs) f?.(); offs = []; if (el) el.innerHTML = ''; el = null; C = null; }
