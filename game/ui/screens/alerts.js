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
import { kHeads } from './topbar.js';
import { actButtonsHtml, installActs } from '../kit/acts.js';
import { staplePick } from './population.js';
import { bestActHtml, leverTitle } from '../kit/acts.js';
import { qtyText } from '../kit/fmt.js';
import { POP } from '../../core/pop/params.js';
import { installSituation, situationHtml, rowKey } from './situation.js';

// night 3: 'The Leagues' already has its article ("The The Leagues are angry")
const theGroup = (n) => (/^the /i.test(String(n)) ? n : `The ${n}`);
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
  interests: { screen: 'interests', args: {}, label: 'Interest Groups', icon: 'interests' },
  diplomacy: { screen: 'diplomacy', args: {}, label: 'Diplomacy', icon: 'diplomacy' },
  workforce: { screen: 'workforce', args: {}, label: 'Workforce', icon: 'worker' },
  population: { screen: 'population', args: {}, label: 'Population', icon: 'people' },
  radicals: { screen: 'radicals', args: {}, label: 'Radicals', icon: 'unrest' },
  famine: { screen: 'population', args: { tab: 'food' }, label: 'Food Security', icon: 'grain' },   // Raymond 18 Dec: a famine alert leads to the Food Security tab
  tech: { screen: 'techtree', args: {}, label: 'Technology', icon: 'tech' },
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
  // C2 (trade)
  'override-expiring': ['amber', 'timer', (a, N) => `Your ${words(a.override)}${a.good ? ` on ${N.good(a.good)}` : ''} ends in 2 weeks`, () => [L.overrides]],
  'override-expired': ['blue', 'info', (a, N) => `Your ${words(a.override)}${a.good ? ` on ${N.good(a.good)}` : ''} has ended`, () => [L.overrides]],
  'command-rejected': ['amber', 'cross', (a) => `Decision "${a.command}" was not carried out (${words(a.code)})`, () => [L.log]],
  'command-unknown': ['amber', 'cross', (a) => `Decision "${a.command}" is not known yet`, () => [L.log]],
  // C3 (money)
  panic: ['red', 'broken-bank', (a, N) => `Panic in ${N.nation(a.nation)}'s banks: a year's losses are ${pct(a.loss_share)} of their capital`, () => [L.cards, L.rate, L.banks]],
  strain: ['amber', 'timer', (a, N) => `Strain in ${N.nation(a.nation)}'s banks: confidence fell ${num(a.conf_drop, 0)} points; ${a.timer ?? 13} weeks to steady them`, () => [L.rate, L.credit, L.banks]],
  'continent-crisis': ['red', 'broken-bank', (a) => `A continent-wide banking crisis: ${pct(a.panic_deposit_share)} of deposits are in panic`, () => [L.credit, L.banks]],
  'bank-failure': ['red', 'broken-bank', (a, N) => {
    const title = `Banks in ${N.nation(a.nation)} failed`;
    if (a.recap == null) return `${title}. Deposits cut ${pct(a.cut_share)}${a.bailout ? ' (bailed out)' : ''}`;
    const jobs = a.professions?.map((p) => N.prof(p)).join(', ');
    return `${title}. Owners paid ${money(a.recap)}. Treasury lost ${money(a.treasuryLoss)} in deposits and paid ${money(a.rescued)} in aid. `
      + `Deposit cut ${pct(a.cut_share)}. Businesses lost ${money(a.businesses)}. Households lost ${money(a.households)}${jobs ? ' (' + jobs + ')' : ''}.`
      + (a.shortfall > 0 ? ` Capital still needed ${money(a.shortfall)}.` : '');
  }, () => [L.budget, L.banks, L.credit]],
  'tax-crisis': ['red', 'scroll', (a, N) => `Tax crisis in ${N.nation(a.nation)}: debt is ${pct(a.debt_output)} of yearly output`, () => [L.debt, L.budget]],
  'gold-drain': ['amber', 'gold', (a, N) => `Gold drain in ${N.nation(a.nation)}: the vault lost ${pct(a.lost)} in 13 weeks`, () => [L.currency, L.rate, L.trade]],
  // P4 (labour, population)
  unemployment: ['amber', 'worker', (a, N) => `Unemployment in ${N.nation(a.nation)} is ${pct(a.amount)}`, () => [L.works, L.workforce]],
  'servants-dismissed': ['amber', 'worker', (a, N) => `Servants dismissed in ${N.state(a.state)}: a quarter or more of their places gone this month (about ${kHeads(a.amount)} people)`, (a) => [st(a), L.workforce]],
  'plots-full': ['amber', 'grain', (a, N) => `Subsistence Farming in ${N.state(a.state)} is full: the unemployed there stay unemployed`, (a) => [st(a), L.workforce]],   // P10 s.12.1
  'mine-exhausted': ['amber', 'g-raw', (a, N) => `The ${N.good(a.good)} deposit in ${N.state(a.state)} is worked out`, (a) => [st(a), L.invest]],
  'disease-pressure': ['amber', 'warning', (a, N) => `Disease pressure is high in ${N.state(a.state)}`, (a) => [st(a), L.population, L.budget]],
  cholera: ['red', 'warning', (a, N) => `Cholera in ${N.state(a.state)}`, (a) => [st(a), L.population, L.budget]],
  famine: ['red', 'grain', (a, N) => `Famine in ${N.state(a.state)}: ${a.starving != null ? `${pct(a.starving)} starving, ${pct(a.severe ?? 0)} severely` : `fed ${pct(a.fed)}`}`, (a) => [L.famine, st(a), a.state != null ? { acts: true, state: a.state, screen: 'state', args: { state: a.state, tab: 'prices' }, label: 'Act', icon: 'shield' } : null]],   // workflow audit: Guarantee / Ban export / Build the staple's building, right on the card
  // P5 (budget, politics, diplomacy)
  'treasury-overdrawn': ['red', 'treasury', (a, N) => `The treasury of ${N.nation(a.nation)} is overdrawn${a.amount != null ? ` (${money(a.amount)})` : ''}`, () => [L.budget, L.debt]],
  'works-advice': ['amber', 'shovel-rail', (a, N) => `Unemployment in ${N.nation(a.nation)} has stayed past the works line (${pct(a.avg3)})`, () => [L.works, L.workforce]],
  // night 3: these three fire for every nation; a rival's now names it (the log showed rivals' forks as ours)
  'budget-act': ['blue', 'tax', (a, N) => `A budget act for the ${words(a.tax)} tax goes to the Interest Groups${N?.notMe?.(a.nation) ? ` in ${N.nation(a.nation)}` : ''}`, () => [L.budget, L.laws]],
  'relations-hit': ['amber', 'diplomacy', (a, N) => `${N.nation(a.nation)}'s partial default hurt relations`, () => [L.diplomacy]],
  'default-card': ['red', 'scroll', (a, N) => `${N.nation(a.nation)} must choose how to meet its debts`, () => [L.debt, L.budget]],
  'forced-budget': ['red', 'treasury', (a, N) => `${N.nation(a.nation)} is on a forced budget`, () => [L.budget, L.debt]],
  'law-enacted': ['blue', 'laws', (a, N) => `${N.nation(a.nation)} enacted ${a.law ? words(a.law) : `the ${words(a.tax)} tax`}`, () => [L.laws]],
  'campaign-stalled': ['amber', 'timer', (a, N) => `${N.nation(a.nation)}'s law enactment has stalled`, () => [L.laws, L.interests]],
  'movement-formed': ['blue', 'interests', (a, N) => `A ${words(a.movement)} movement formed in ${N.nation(a.nation)}`, () => [L.interests, L.laws]],
  'campaign-failed': ['amber', 'cross', (a, N) => `${N.nation(a.nation)}'s law enactment failed`, () => [L.laws, L.interests]],
  'reserves-short': ['amber', 'gold', (a, N) => `${N.nation(a.nation)} lacks the reserves the law needs`, () => [L.currency, L.laws]],
  bloc: ['blue', 'crown', (a, N) => ({ bloc_form: `${N.nation(a.nation)} formed a Trade League`, bloc_joined: `${N.nation(a.nation)} joined the Trade League of ${N.nation(a.with)}`, bloc_joined_invited: `${N.nation(a.nation)} joined the Trade League of ${N.nation(a.with)}`,
    bloc_leave: `${N.nation(a.nation)} left the Trade League of ${N.nation(a.with)}`, bloc_disband: `The Trade League of ${N.nation(a.with)} is disbanded`, bloc_invite_declined: `${N.nation(a.nation)} declined the Trade League invitation of ${N.nation(a.with)}`,
    bloc_principle_added: `${N.nation(a.nation)}'s Trade League adopted a principle`, bloc_principle_upgraded: `${N.nation(a.nation)}'s Trade League upgraded a principle`,
    bloc_principle_removed: `${N.nation(a.nation)}'s Trade League removed a principle`, bloc_principle_swapped: `${N.nation(a.nation)}'s Trade League swapped a principle`,
    bloc_ask_declined: `${N.nation(a.nation)} declined the request of ${N.nation(a.with)} to join its Trade League`,
    impose_demand: `${N.nation(a.leader)} demands that ${N.nation(a.target)} adopt ${a.lawName ?? 'the Education System law'} (Education System)`, impose_enact: `${N.nation(a.target)} began enacting ${a.lawName ?? 'the Education System law'} at the demand of ${N.nation(a.leader)}`,
    impose_defer: `${N.nation(a.target)} put off the demand of ${N.nation(a.leader)} to adopt ${a.lawName ?? 'the Education System law'}`, impose_refused: `${N.nation(a.target)} refused to adopt ${a.lawName ?? 'the Education System law'}: relations ${a.rel}, cohesion ${a.coh}`,
    impose_done: `${N.nation(a.target)} adopted ${a.lawName ?? 'the Education System law'} as ${N.nation(a.leader)} demanded: relations +${a.rel}`, impose_ended: `The demand of ${N.nation(a.leader)} that ${N.nation(a.target)} adopt ${a.lawName ?? 'the Education System law'} lapsed` })[a.act] ?? 'A Power Bloc changed', () => [L.diplomacy]],
  agreement: ['blue', 'diplomacy', (a, N) => `${N.nation(a.nation)} and ${N.nation(a.with)} signed ${a.agreement ? `a ${words(a.agreement)} agreement` : 'an agreement'}`, () => [L.diplomacy]],
  'agreement-strained': ['amber', 'diplomacy', (a, N) => `The ${words(a.agreement)} agreement with ${N.nation(a.with)} is strained`, () => [L.diplomacy]],
  'embassy-ended': ["blue", 'diplomacy', (a, N) => `Your embassy to ${N.nation(a.with)} ended${a.why ? `: ${words(a.why)}` : ''}`, () => [L.diplomacy]],
  'tariff-war': ['red', 'tax', (a, N) => `Tariff war with ${N.nation(a.with)}`, () => [L.tariff, L.diplomacy]],
  'secession-vote': ['red', 'flag', (a, N) => `${N.state(a.state)} votes on leaving ${N.nation(a.nation)}`, (a) => [st(a), L.laws]],
  'general-strike': ['red', 'unrest', (a, N) => `General strike in ${N.nation(a.nation)}`, () => [L.workforce, L.laws, L.interests]],
  strike: ['amber', 'unrest', (a, N) => `Strike in ${N.state(a.state)}`, (a) => [st(a), L.workforce]],
  'bread-riot': ['red', 'grain', (a, N) => `Bread riot in ${N.state(a.state)}`, (a) => [st(a), L.market, L.population]],
  defiant: ['red', 'interests', (a, N) => `${theGroup(N.group(a.group))} defy the government${N.notMe?.(a.nation) ? ` of ${N.nation(a.nation)}` : ''}`, () => [L.interests, L.laws]],
  // night 3: "The Grange are angry" twice in one week: two nations' Granges; a rival's now names its nation
  'group-angry': ['amber', 'interests', (a, N) => `${theGroup(N.group(a.group))}${N.notMe?.(a.nation) ? ` in ${N.nation(a.nation)}` : ''} are unhappy`, () => [L.interests, L.laws]],
  temperament: ['blue', 'interests', (a, N) => `${a.leader ?? 'A new leader'} leads ${theGroup(N.group(a.group)).replace(/^The /, "the ")}${N.notMe?.(a.nation) ? ` in ${N.nation(a.nation)}` : ''}`, () => [L.interests]],
  'regime-fall': ['red', 'crown', (a, N) => `The government of ${N.nation(a.nation)} fell; ${theGroup(N.group(a.ruling)).replace(/^The /, "the ")} rule`, () => [L.interests, L.laws]],
  'revolution-brewing': ['red', 'unrest', (a, N) => `Revolution is brewing in ${N.nation(a.nation)}`, () => [L.interests, L.laws, L.population]],
  revolution: ['red', 'unrest', (a, N) => `Revolution in ${N.nation(a.nation)}`, () => [L.interests, L.laws]],
  'regime-danger': ['red', 'unrest', (a, N) => `The regime in ${N.nation(a.nation)} is in danger (${num(a.unrest, 0)}% of the people radical)`, () => [L.radicals, L.interests, L.laws]],
  // P6 (research, paths, verdict, losses)
  tech: ['blue', 'rp', (a, N) => `${N.nation(a.nation)} learned ${N.tech(a.tech)}`, () => [L.tech], false],
  'methods-law': ['blue', 'laws', (a, N) => `${N.nation(a.nation)}: a law in force forbids a production method; ${num(a.count, 0)} building${a.count === 1 ? '' : 's'} switched back`, () => [L.laws], false],
  'methods-auto': ['blue', 'gear-run', (a, N) => `${N.nation(a.nation)} moved ${num(a.count, 0)} building${a.count === 1 ? '' : 's'} to the newest production method`, () => [L.tech], false],
  'research-idle': ['amber', 'rp', (a, N) => `Innovation in ${N.nation(a.nation)} is unused: nothing to study`, () => [L.tech]],
  'fork-open': ['blue', 'paths', (a, N) => (N?.notMe?.(a.nation) ? `${N.nation(a.nation)} reaches a fork in its national path` : 'A fork in the national path is open'), () => [L.paths, L.verdict]],
  // night 3: weeksLeft is the Receivership window (core/progress/losses.js WINDOW), not a deadline to pay: a second
  // default inside it means a debt commission (the game ends for the player on Standard or harder)
  'creditors-restless': ['red', 'scroll', (a, N) => `${N.nation(a.nation)} defaulted: creditors are restless. Another default within ${a.weeksLeft >= 52 ? `${num(a.weeksLeft / 52, 0)} years` : `${a.weeksLeft ?? '?'} weeks`} means receivership`, () => [L.debt, L.budget]],
  receivership: ['red', 'scroll', (a, N) => `${N.nation(a.nation)} is under a debt commission`, () => [L.debt, L.budget]],
  collapse: ['red', 'cross', (a, N) => `${N.nation(a.nation)} has collapsed`, () => [L.verdict]],
  'game-over': ['red', 'verdict', (a) => `The game is over (${words(a.end)})`, () => [L.verdict]],
  // P7 (AI) and the shared card store (toasts, cards.js and gazette.js show these; not on the bar)
  'ai-lead': ['blue', 'flag', (a, N) => `${N.nation(a.nation)} takes a new course`, () => [L.diplomacy], false],
  'event-card': ['blue', 'cards', (a, N) => (N.notMe?.(a.nation) ? `${N.nation(a.nation)} faces a decision: ${N.event(a.event)}` : `A decision is waiting: ${N.event(a.event)}`), () => [], false],
  // forecasts (worker/forecast.js; bible s.17): amber with the timer icon, edge-triggered
  'shortage-forecast': ['amber', 'timer', (a, N) => `${N.good(a.good)} in ${N.state(a.state)} is on course to be rationed (every stock in the state empty) in about ${num(a.weeks, 0)} week${a.weeks === 1 ? '' : 's'}`,
    (a) => [{ screen: 'market', args: { good: a.good, state: a.state }, label: 'Good in this state', icon: 'market' }, a.maker ? { screen: 'planner', args: { type: a.maker, state: a.state }, label: 'Build a maker here', icon: 'crane' } : st(a), a.maker ? st(a) : L.trade]],
  'debt-nearing': ['amber', 'timer', (a, N) => `Debt in ${N.nation(a.nation)} is ${pct(a.debt_output)} of yearly output: a tax crisis comes at 80%`, () => [L.debt, L.budget]],
  'service-nearing': ['amber', 'timer', (a, N) => `Debt service takes ${pct(a.service_share)} of ${N.nation(a.nation)}'s revenue: default comes at 40%`, () => [L.debt, L.budget]],
  'overheat-nearing': ['amber', 'timer', (a) => `Bank lending is up ${num((a.growth ?? 0) * 100, 0)}% on the year and still rising: past 15% the boom overheats`, () => [L.rate, L.credit]],
  'rent-squeeze': ['amber', 'timer', (a) => `Rents are squeezing: lodging at ${num(a.ratio, 2)}× its usual level in ${num(a.count, 0)} of your states`, () => [L.population, L.laws, L.budget]],
  'bread-dear': ['amber', 'timer', (a, N) => `${N.good(a.good)} is expensive (1.4× normal or more) in ${num(a.count, 0)} of your states`, () => [L.market, L.overrides, L.trade]],
  // night 3: rivals' cards settled by default read "Decided for you" in the log (a strike in Ranova's Verethard)
  gazette: ['blue', 'gazette', (a, N) => (N.notMe?.(a.nation) ? `${N.event(a.event)} in ${N.nation(a.nation)}: settled without a card` : `Decided for you and reported in the Gazette: ${N.event(a.event)}`), () => [L.gazette], false],
};

export const ALERTS = Object.freeze(Object.fromEntries(Object.entries(A).map(([k, [sev, ic, text, levers, bar = true]]) => [k, Object.freeze({ sev, icon: ic, text, levers, bar })])));

/** The alert kinds the core contracts name (C1 s.6 market, C2 trade, C3 s.8 finance): each needs text + levers (test). */
export const CONTRACT_ALERTS = Object.freeze(['owners-overdrawn', 'override-expiring', 'override-expired', 'command-rejected',
  'command-unknown', 'panic', 'strain', 'continent-crisis', 'bank-failure', 'tax-crisis', 'gold-drain']);

/** names(tables) -> N: ids or indices to player names (static labels, R1). */
export function names(tables, meId = null) {
  const by = (t, x) => {
    const rows = tables?.[t]?.rows ?? [];
    const r = typeof x === 'number' ? rows[x] : rows.find((y) => y.id === x);
    return r?.name ?? (x == null ? '?' : String(x));
  };
  return { nation: (x) => by('nations', x), state: (x) => by('states', x), good: (x) => by('goods', x), tech: (x) => by('techs', x),
    group: (x) => by('interest_groups', x), prof: (x) => by('professions', x),
    // night 3: building ids are '<state>:<type>' ("ethay:trade_centre" read raw in the log)
    building: (x) => { const [s, k] = String(x ?? '').split(':'); return k ? `${by('buildings', k)} in ${by('states', s)}` : by('buildings', s); },
    event: (x) => (x == null ? 'an event' : by('events', x)),
    // night 3: false only when the nation is known and is not the player's (rivals' cards then name their nation)
    notMe: (x) => meId != null && x != null && x !== meId && by('nations', x) !== by('nations', meId) };
}

export function alertInfo(a, N = names(null)) {
  const d = ALERTS[a?.kind];
  if (!d) return { sev: 'blue', icon: 'info', text: words(a?.kind ?? 'alert').replace(/-/g, ' '), levers: [], bar: true, known: false };
  let text;
  try { text = d.text(a, N); } catch { text = String(a.kind).replace(/-/g, ' '); }
  return { sev: d.sev, icon: d.icon, text, levers: (d.levers(a) ?? []).filter(Boolean).slice(0, 3), bar: d.bar, known: true };
}

/**
 * famineText(a, N, now) -> the famine card's line, with the state's numbers agreeing (workflow audit 17 Dec).
 * now = { starving, severe } of the state this week (snapshot starveS / severeS: shares of its people under 40% / 20% food security);
 * a state is in famine at 35% and 15% (Victoria 3, core/pop/starve.js), so the line gives both shares.
 */
export function famineText(a, N, now = null) {
  const where = N.state(a.state);
  const x = now && now.starving >= 0 ? now : a.starving >= 0 ? a : null;
  if (!x) return `Famine in ${where}: fed ${pct(a.fed)}`;
  return `Famine in ${where}: ${pct(x.starving)} starving, ${pct(x.severe ?? 0)} severely`;
}

/** isMine(a, opts) -> true (about the player), false (about a rival), null (continent-wide / no owner). */
export function isMine(a, { me = 0, meId = null, stateNation = [], stateIdx = () => -1, buildingState = () => -1 } = {}) {
  if (a.nation != null) return a.nation === me || (meId != null && a.nation === meId);
  if (a.state != null) { const s = typeof a.state === 'number' ? a.state : stateIdx(a.state); return s >= 0 ? stateNation[s] === me : null; }
  if (a.building != null) { const s = buildingState(a.building); return s >= 0 ? stateNation[s] === me : null; }
  return null;
}

/** NOISE: kind -> test; an alert that passes is kept in the feed (Ledger log) but not shown in the bar. Night 3: the
 * core's servants-dismissed fires on a 25% fall from ANY base, so 0.00 staff units read as an amber alert. */
export const NOISE = Object.freeze({ 'servants-dismissed': (a) => !(a.amount >= 0.05) });

/** groupAlerts(list, { week }) -> groups by kind (still inside their keep window), red, amber, blue; newest first. */
export function groupAlerts(list, { week = Infinity } = {}) {
  const by = new Map();
  for (const a of list) {
    const info = a.info ?? alertInfo(a);
    if (week - (a.week ?? 0) > SEV[info.sev].keep) continue;
    if (NOISE[a.kind]?.(a)) continue;
    let g = by.get(a.kind);
    if (!g) { g = { kind: a.kind, sev: info.sev, count: 1, latest: a, info, states: new Map() }; by.set(a.kind, g); }
    else { g.count++; if ((a.index ?? 0) >= (g.latest.index ?? 0)) { g.latest = a; g.info = info; } }
    // night 3: a repeat in the same state is the same problem; other states are named on the chip (bible s.17 grouping)
    if (a.state != null) { const k = String(a.state), o = g.states.get(k); if (!o || (a.index ?? 0) >= (o.index ?? 0)) g.states.set(k, { index: a.index, text: info.text }); }
  }
  const order = { red: 0, amber: 1, blue: 2 };
  return [...by.values()].sort((x, y) => order[x.sev] - order[y.sev] || (y.latest.index ?? 0) - (x.latest.index ?? 0));
}

/** countChip(g): "in N states" (title: each state's line) when the group spans states, else ×count of repeats. */
function countChip(g) {
  const n = g.states?.size ?? 0;
  if (n > 1) {
    const lines = [...g.states.values()].sort((x, y) => (y.index ?? 0) - (x.index ?? 0)).map((s) => s.text).join('\n');
    return `<span class="count chip tn tn-neutral" title="${esc(lines)}">in ${n} states</span>`;
  }
  return g.count > 1 ? `<span class="count chip tn tn-neutral" title="raised ${g.count} times while it lasts">×${g.count}</span>` : '';
}

/** barHtml(groups, { maxRed, snoozed, open, tables }) -> the bar (pure). An 'acts' lever draws the staple's Guarantee / Ban export / Build buttons (kit/acts.js). */
/**
 * recoveryText(x) -> "Fed 72% this week, 60% four weeks ago: recovering" (pure): fed now against fed four weeks ago (x.fedThen: the worker's history,
 * else the value this card kept), 3 points either way is a change.
 */
export function recoveryText(x) {
  if (!(x.fedThen >= 0)) return `Fed ${pct(x.fed)} this week`;
  const d = x.fed - x.fedThen, word = d >= 0.03 ? 'recovering' : d <= -0.03 ? 'getting worse' : 'no change';
  return `Fed ${pct(x.fed)} this week, ${pct(x.fedThen)} four weeks ago: ${word}`;
}

/**
 * famineRowHtml(g, triage, tables) -> the famine card (worker/famine.js triage, docs/ledger/FAMINE-CAUSES.md): the worst state's line (cause and size), the first
 * option as the large button, up to two more small ones (cost, time and side effect in their titles; the first's under the line), the recovery readout,
 * levers that do not exist as plain notes, and one compact line per other starving state (pure).
 */
function famineRowHtml(g, triage, tables) {
  const N = names(tables), top = triage[0];
  const line = (x) => `${x.name}: ${kHeads(x.hungry)} hungry${x.short >= 0.5 ? `, ${qtyText(x.short)} ${x.goodName} a week short` : ''}`;
  const sub = famineText({ state: top.state }, N, { starving: top.share, severe: top.severe ?? 0 });
  const notes = (top.notes ?? []).map((n) => `<small class="al-note">${esc(n)}</small>`).join('');
  const why1 = top.best ? `<small class="al-fx">${esc(leverTitle(top.best))}</small>` : '<small class="al-fx">No order needed: it lifts by itself.</small>';
  const others = triage.slice(1).map((x) => `<div class="al-s" data-state="${esc(x.state)}"><span>${esc(line(x))}. Cause: ${esc(x.text)}. ${esc(recoveryText(x))}.</span>${bestActHtml(tables, x.best)}</div>`).join('');
  return `<span class="al-t"><b>Famine in ${esc(top.name)}: ${esc(kHeads(top.hungry))} hungry${top.short >= 0.5 ? `, ${esc(qtyText(top.short))} ${esc(top.goodName)} a week short` : ''}.</b> Cause: ${esc(top.text)}.`
    + `<small class="al-sub">${esc(sub)}. ${esc(recoveryText(top))}.</small>${why1}${notes}${others}</span>${countChip(g)}`
    + `<span class="al-a"><button type="button" class="al-lv"${attrs({ 'data-open': 'population', 'data-args': JSON.stringify({ tab: 'food' }) })}>${icon('grain')}Open Food Security</button>${bestActHtml(tables, top.best, { main: true })}${(top.also ?? []).slice(0, 2).map((b) => bestActHtml(tables, b)).join('')}`;
}

export function barHtml(groups, { maxRed = MAX_RED, snoozed = 0, open = false, tables = null, triage = null } = {}) {
  const red = groups.filter((g) => g.sev === 'red');
  const nRed = open ? red.length : Math.min(red.length, maxRed);
  const shown = [...red.slice(0, nRed), ...groups.filter((g) => g.sev !== 'red')];
  const rows = shown.map((g) => {
    const S = SEV[g.sev];
    const t = tone(S.tone, { icon: S.icon });
    const tri = g.kind === 'famine' && triage?.length ? triage : null;
    const levers = tri ? '' : g.info.levers.map((l) => l.acts ? actButtonsHtml(tables, { state: l.state, good: staplePick(tables) }) : `<button type="button" class="al-lv"${attrs({ 'data-open': l.screen, 'data-args': JSON.stringify(l.args ?? {}) })}>${icon(l.icon)}Open ${esc(l.label)}</button>`).join('');
    const wref = g.latest.whyRef ?? (g.latest.index != null ? `alert:${g.latest.index}` : null);
    const why = wref ? `<button type="button" class="al-why" data-why="${esc(wref)}" title="Why?">${icon('why')}Why?</button>` : '';
    return `<div class="al ${t.cls}" data-kind="${esc(g.kind)}" data-sev="${g.sev}" title="right-click: snooze this kind for ${SNOOZE_WEEKS} weeks">${icon(S.icon, { label: g.sev === 'red' ? 'act soon' : g.sev === 'amber' ? 'worth fixing' : 'news' })}`
      + `${icon(g.info.icon)}${tri ? famineRowHtml(g, tri, tables) : `<span class="al-t">${esc(g.info.text)}</span>${countChip(g)}<span class="al-a">${levers}`}${why}<button type="button" class="al-x" data-dismiss="${esc(g.kind)}" aria-label="dismiss">${icon('close')}</button></span></div>`;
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
    return n ? `<button type="button" class="al-md ${sev}" data-al-sev="${sev}" title="${n} ${WORD[sev]}: open Current Situation">${n}${sev === 'blue' ? '' : '<i>!</i>'}</button>` : '';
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
.al-sub { display: block; opacity: .75; font-size: 12px; }
.al-fx, .al-note { display: block; opacity: .7; font-size: 11.5px; }
.al-note { font-style: italic; }
.al-s { display: flex; gap: 6px; align-items: center; justify-content: space-between; margin-top: 2px; font-size: 12px; }
.al .act-main { font-size: 13px; font-weight: 600; padding: 3px 10px; }
.al-a .act-2 { font-size: 11px; opacity: .85; }
`;
function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-u2-alerts')) return;
  const s = document.createElement('style'); s.id = 'css-u2-alerts'; s.textContent = CSS; document.head.append(s);
}

const FEED_MAX = 3000;
let el = null, C = null, offs = [], feed = [], count = 0, dismissed = new Map(), snooze = new Map(), openRed = false, dirty = true, lastWeek = null, seenReady = null;
const mySent = new Map();   // command kind -> week the player last sent it
let sit = null, rowGone = new Map();   // the Current Situation popover (situation.js); 'kind|row' -> last alert index dismissed there

function scopeOpts() {
  const S = C.store, stc = S.static ?? {};
  const bl = S.lists?.buildings ?? [];
  return { me: C.me, meId: C.meId, stateNation: stc.stateNation ?? [], stateIdx: (x) => S.idx('states', x),
    buildingState: (x) => { const b = bl.find((y) => y.id === x); return b ? b.state : -1; } };
}

function take(alerts) {
  if (!alerts?.length || !C) return;
  const N = names(C.tables, C.meId), opts = scopeOpts();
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

/**
 * standingFamine(week) -> famine alerts for the player's states that are still in famine after their alert aged out.
 * night 3: core raises 'famine' once, when it starts (core/pop/vital.js note); a red alert keeps 13 weeks, so at week 45
 * Kelquinsund (fed 19%) had dropped off the bar. The snapshot's famineS (0/1, the state is
 * in famine) keeps it there. It carries the index of the state's last real famine alert, so a dismiss still hides it.
 */
function standingFamine(week) {
  const A = C.store.snap?.arrays, fs = A?.famineS, ids = C.store.static?.ids?.states, sn = C.store.static?.stateNation;
  if (!fs || !ids || !sn) return [];
  const N = names(C.tables, C.meId), out = [];
  for (let s = 0; s < fs.length; s++) {
    if (sn[s] !== C.me || !(fs[s] > 0)) continue;
    let last = null;
    for (let i = feed.length - 1; i >= 0; i--) if (feed[i].kind === 'famine' && feed[i].state === ids[s]) { last = feed[i]; break; }
    if (last && week - (last.week ?? 0) <= SEV.red.keep) continue;          // its own alert is still on the bar
    const rec = { kind: 'famine', state: ids[s], fed: A.fed?.[s], starving: A.starveS?.[s], severe: A.severeS?.[s], week, index: last?.index ?? -1, mine: true, standing: true, whyRef: `explain:fed:${ids[s]}` };
    const info = alertInfo(rec, N);
    rec.info = info;   // render() words it with this week's starving shares (famineText)
    out.push(rec);
  }
  return out;
}

const fedMemo = new Map();   // state -> [{ week, fed }]: the card's own record of fed, for the four-weeks-ago readout when the worker has no history
let triage = null, triageWeek = -1;   // the famine triage (worker/famine.js), asked once a week while a famine card is on the bar
function wantTriage(groups, week) {
  if (!C?.detail || triageWeek === week || !groups.some((g) => g.kind === 'famine')) return;
  triageWeek = week;
  const mine = C;
  mine.detail('famine').then((d) => {
    if (C !== mine) return;
    triage = Array.isArray(d) ? d : null;
    for (const x of triage ?? []) {
      const m = fedMemo.get(x.state) ?? [];
      if (!(x.fedThen >= 0)) { const old = m.filter((r) => r.week <= week - 4).pop(); if (old) x.fedThen = old.fed; }
      if (!m.length || m[m.length - 1].week !== week) m.push({ week, fed: x.fed });
      fedMemo.set(x.state, m.slice(-12));
    }
    dirty = true; render();
  }).catch(() => {});
}

function render() {
  if (!el || !dirty) return;
  dirty = false;
  const week = C.store.week ?? 0;
  for (const [k, until] of snooze) if (until <= week) snooze.delete(k);
  const A = C.store.snap?.arrays, sIds = C.store.static?.ids?.states, NN = names(C.tables, C.meId);
  const fresh = (a) => {   // a famine card reads this week's starving shares, not the week it was raised
    if (a.kind !== 'famine' || !A?.fed || !sIds) return a;
    const s = sIds.indexOf(a.state);
    return s < 0 ? a : { ...a, info: { ...a.info, text: famineText(a, NN, A.starveS ? { starving: A.starveS[s], severe: A.severeS?.[s] ?? 0 } : null) } };
  };
  const list = [...feed, ...standingFamine(week)].map(fresh).filter((a) => a.info.bar && a.mine !== false && !snooze.has(a.kind) && !(dismissed.get(a.kind) >= a.index) && !(rowGone.get(`${a.kind}|${rowKey(a)}`) >= a.index));
  const groups = groupAlerts(list, { week });
  wantTriage(groups, week);
  el.innerHTML = barHtml(groups, { snoozed: snooze.size, open: openRed, tables: C.tables, triage });
  sit?.update((folded) => situationHtml(list, { tables: C.tables, triage, folded, meId: C.meId }));
  const bd = typeof document !== 'undefined' && document.getElementById('tb-badges');
  if (bd) bd.innerHTML = badgesHtml(groups);
  const on = typeof document !== 'undefined' && document.getElementById('ol-n');
  if (on) on.textContent = groups.length ? String(groups.length) : '';
}

export function mount(target, ctx) {
  injectCss();
  installActs(ctx);   // Guarantee / Ban export / works buttons (data-order) work anywhere on the page
  import('./why.js').then((m) => m.installWhyActs?.(ctx)).catch(() => {});   // acting buttons on Why? chains in the Explain drawer
  el = target; C = ctx; feed = []; count = 0; dismissed = new Map(); snooze = new Map(); triage = null; triageWeek = -1; dirty = true; seenReady = ctx.store.readyMsg;
  rowGone = new Map();
  sit = installSituation(ctx, {
    dismissRow: (kind, key) => { rowGone.set(`${kind}|${key}`, count - 1); dirty = true; render(); },
    snooze: (kind) => { snooze.set(kind, (ctx.store.week ?? 0) + SNOOZE_WEEKS); dirty = true; render(); },
    refresh: () => { dirty = true; render(); },
  });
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
      if (S?.readyMsg !== seenReady) { seenReady = S?.readyMsg; feed = []; count = 0; dismissed = new Map(); snooze = new Map(); mySent.clear(); rowGone = new Map(); triage = null; triageWeek = -1; dirty = true; }
      take(snap?.alerts);
    }),
    // the Why? page asks for the alerts the bar still shows: not the snoozed or dismissed ones
    ctx.bus.on('alertsFeed', (p) => p?.reply?.(feed.filter((x) => !snooze.has(x.kind) && !(dismissed.get(x.kind) >= x.index) && !(rowGone.get(`${x.kind}|${rowKey(x)}`) >= x.index)))),
    ctx.bus.on('command', (p) => { if (p?.kind) mySent.set(p.kind, ctx.store.week ?? 0); }),
  ];
  render();
}

export function update(snap) {
  if (snap?.week !== lastWeek) { lastWeek = snap?.week; dirty = true; }
  render();
}

export function unmount() { for (const f of offs) f?.(); offs = []; sit?.off?.(); sit = null; if (el) el.innerHTML = ''; el = null; C = null; }
