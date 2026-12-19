// Reason records -> words and icons (P9 s.6 reasons.js; ARCHITECTURE s.6). Every kind/act of C1 s.6, C2 s.6 and
// C3 s.8 has a template (test T-K3); anything else -> info icon + "<kind> <act>" (never blank). Pure.
//
//   reasonText(rec, ctx?) -> { icon, text, tone }      ctx.name(type, id) may turn ids into names

import { money, num, pct, kHeads } from './fmt.js';

const who = (rec, ctx) => (rec.actor ? (ctx?.name?.(rec.actor.type, rec.actor.id) ?? String(rec.actor.id ?? '')) : '');
const what = (rec, ctx) => (rec.target ? (ctx?.name?.(rec.target.type, rec.target.id) ?? String(rec.target.id ?? '')) : '');
const amt = (rec, f = num) => (rec.amount == null ? '' : f(rec.amount));
const fac = (rec, k) => rec.because?.find?.((b) => b.factor === k)?.value;
const nm = (c, type, id) => (id == null ? '' : c?.name?.(type, id) ?? String(id));
// night 3: route ends were raw ids ("elelard → southern_isles"); a 'place' is a state or an overseas region
const place = (c, x) => { if (x == null) return ''; const a = c?.name?.('place', x); return a && a !== x ? a : (c?.name?.('state', x) ?? String(x)); };
const where = (rec, c) => (rec.where ? `${place(c, rec.where.from ?? rec.where.state)}${rec.where.to ? ` → ${place(c, rec.where.to)}` : ''}` : '');

const ROWS = { nation: 'nations', bank: 'nations', owners: 'nations', central: 'nations', trader: 'nations', state: 'states', good: 'goods',
  tech: 'techs', profession: 'professions', law: 'laws', event: 'events', region: 'overseas_regions' };
const rowName = (tables, t, x) => {
  const rows = tables?.[t]?.rows ?? [];
  return (typeof x === 'number' ? rows[x] : rows.find((y) => y.id === x))?.name ?? null;
};
const plainId = (x) => String(x ?? '').replace(/_/g, ' ');

/**
 * reasonNamer(tables) -> (type, id) -> display name, shared by the log, gazette and toasts. Buildings and groups are
 * "<state>:<type>" ids ("Brickworks in Halsund"); a group id is an interest group, or "<state>:<profession>";
 * a law group is laws.groupName; bands, outlooks, taxes and the rest read as their id with spaces.
 */
export function reasonNamer(tables) {
  return (type, x) => {
    if (x == null) return '';
    const t = ROWS[type];
    if (t) return rowName(tables, t, x) ?? plainId(x);
    if ((type === 'building' || type === 'group') && typeof x === 'string' && x.includes(':')) {
      const [s, k] = x.split(':');
      const st = rowName(tables, 'states', s) ?? s;
      const kind = rowName(tables, 'buildings', k) ?? rowName(tables, 'professions', k) ?? plainId(k);
      return `${kind} in ${st}`;
    }
    if (type === 'building') return rowName(tables, 'buildings', x) ?? plainId(x);
    if (type === 'group') return rowName(tables, 'interest_groups', x) ?? plainId(x);
    if (type === 'place') return rowName(tables, 'states', x) ?? rowName(tables, 'overseas_regions', x) ?? plainId(x);
    if (type === 'lawGroup') return (tables?.laws?.rows ?? []).find((r) => r.group === x)?.groupName ?? plainId(x);
    if (type === 'choice') return choiceName(tables, x);
    return plainId(x);
  };
}

/**
 * choiceName(tables, "<event>:<letter>") -> the choice's short label from events.json ("A) Wait: nothing now. B) Buy
 * forward: …" -> "Wait" for A); the letter when the row or the letter is not found. Night 3: the log and the Diplomacy
 * card read "chose A in \"Poor outlook\"". Exported for tests.
 */
export function choiceName(tables, x) {
  const [ev, letter] = String(x).split(':');
  if (!letter) return String(x);
  const text = (tables?.events?.rows ?? []).find((r) => r.id === ev)?.choices;
  if (typeof text !== 'string') return letter;
  const m = text.match(new RegExp(`(?:^|\\s)${letter}\\)\\s*(.+?)\\s*(?:[:.;]|(?=\\s[A-E]\\))|$)`));
  const label = m ? m[1].replace(/\s*\([^)]*\)?/g, '').trim() : '';   // drop design notes: "(central bank only)"
  return label || letter;
}
const chose = (r, c) => { const l = fac(r, 'choice'); if (l == null) return ''; const n = c?.name?.('choice', `${r.target?.id}:${l}`); return n && n !== `${r.target?.id}:${l}` ? n : l; };

/** Labour, people, politics, AI and event records (see the note at the end of TEMPLATES). */
const LATER = {
  'wage.rise': ['coin', 'pos', (r, c) => `${who(r, c)} raised its wage to ${amt(r, money)} a week`],
  'wage.fall': ['coin', 'warn', (r, c) => `${who(r, c)} cut its wage to ${amt(r, money)} a week`],
  'wage.floor': ['coin', 'info', (r, c) => `${who(r, c)} pays the floor wage, ${amt(r, money)} a week`],
  'hire.staffed': ['worker', 'pos', (r, c) => `${who(r, c)} filled its ${what(r, c)} posts`],
  'hire.short': ['worker', 'warn', (r, c) => `${who(r, c)} is short of ${what(r, c)} (${kHeads(fac(r, 'openings') ?? 0)} vacancies, ${kHeads(fac(r, 'jobseekers') ?? 0)} looking)`],
  'hire.fail': ['worker', 'warn', (r, c) => `${who(r, c)} could not hire: nobody looking for its ${amt(r, kHeads)} openings`],
  'fire.layoff': ['worker', 'neg', (r, c) => `${who(r, c)} laid off ${amt(r, kHeads)} workers (losing money)`],
  'fire.excess': ['worker', 'neutral', (r, c) => `${who(r, c)} let ${amt(r, kHeads)} surplus workers go`],
  'fire.quit': ['worker', 'neutral', (r, c) => `${amt(r, kHeads)} workers left ${who(r, c)} for better pay`],
  'fire.mothball': ['gear-idle', 'warn', (r, c) => `${who(r, c)} let ${amt(r, kHeads)} workers go as levels shut`],
  'fire.dismiss': ['worker', 'neutral', (r, c) => `Pops in ${who(r, c)} let ${amt(r, kHeads)} ${what(r, c)} go`],
  'poach.poach': ['worker', 'info', (r, c) => `${who(r, c)} drew ${amt(r)} workers with higher pay (${money(fac(r, 'wage') ?? 0)} vs ${money(fac(r, 'from_wage') ?? 0)})`],
  'finance.reserve_full': ['coin', 'pos', (r, c) => `${who(r, c)} has a full cash reserve`],
  'finance.reserve_low': ['coin', 'warn', (r, c) => `${who(r, c)} is running down its cash reserve`],
  'loss.mark': ['warning', 'neg', (r, c) => `${who(r, c)} took a loss on its record (${amt(r)})`],
  'needs.up': ['level', 'pos', (r, c) => `${who(r, c)} can afford more (income ${money(fac(r, 'income') ?? 0)} vs Pop Needs ${money(fac(r, 'basket_cost') ?? 0)})`],
  'needs.down': ['level', 'warn', (r, c) => `${who(r, c)} cut back (income ${money(fac(r, 'income') ?? 0)} vs Pop Needs ${money(fac(r, 'basket_cost') ?? 0)})`],
  'cottagers.tier': ['plot', 'info', (r, c) => `${who(r, c)} moved from tier ${fac(r, 'tier_from') ?? '?'} to ${fac(r, 'tier_to') ?? '?'}`],
  'plots.absorb': ['plot', 'info', (r, c) => `${amt(r)} went back to subsistence farming in ${who(r, c)}`],
  'plots.leave': ['plot', 'info', (r, c) => `${amt(r)} left subsistence farming for wage work in ${who(r, c)}`],
  'profession.promote': ['worker', 'pos', (r, c) => `${amt(r)} ${nm(c, 'profession', fac(r, 'from'))} became ${what(r, c)} in ${who(r, c)}`],
  'profession.demote': ['worker', 'warn', (r, c) => `${amt(r)} ${nm(c, 'profession', fac(r, 'from'))} fell back to ${what(r, c)} in ${who(r, c)}`],
  'migrate.move': ['migration', 'info', (r, c) => `${amt(r)} moved from ${who(r, c)} to ${what(r, c)}`],
  'migrate.emigrate': ['ship', 'warn', (r, c) => `${amt(r)} left ${who(r, c)} for ${what(r, c)} overseas`],
  'migrate.cap': ['migration', 'info', (r, c) => `${who(r, c)} can take no more settlers this month`],
  'pop.famine': ['grain', 'neg', (r, c) => `Famine in ${who(r, c)}: ${pct(fac(r, 'starving') ?? 0)} of people starving, ${pct(fac(r, 'severe') ?? 0)} severely`],
  'pop.fed': ['grain', 'pos', (r, c) => `The famine in ${who(r, c)} is over`],
  'disease.cholera': ['warning', 'neg', (r, c) => `Cholera breaks out in ${who(r, c)}`],
  'disease.cholera_end': ['check', 'pos', (r, c) => `Cholera has passed in ${who(r, c)}`],
  'unrest.rise': ['warning', 'neg', (r, c) => `Turmoil rises in ${who(r, c)} (${amt(r)})`],
  'unrest.fall': ['check', 'pos', (r, c) => `Turmoil eases in ${who(r, c)} (${amt(r)})`],
  'harvest.outlook': ['grain', 'info', (r, c) => `Harvest outlook in ${who(r, c)}: ${what(r, c)}`],
  'harvest.quality': ['grain', 'info', (r, c) => `Harvest in ${who(r, c)}: ${amt(r, (v) => `${num(v, 2)}×`)} normal`],
  'harvest.flood': ['warning', 'neg', (r, c) => `Floods cut the harvest in ${who(r, c)} to ${amt(r, (v) => `${num(v, 2)}×`)}`],
  'harvest.frost': ['warning', 'neg', (r, c) => `Frost cut the harvest in ${who(r, c)} to ${amt(r, (v) => `${num(v, 2)}×`)}`],
  'harvest.drought': ['warning', 'neg', (r, c) => `Drought cut the harvest in ${who(r, c)} to ${amt(r, (v) => `${num(v, 2)}×`)}`],
  'harvest.regime': ['grain', 'warn', (r) => ({ wet: 'The weather turns: a run of wet summers begins', dry: 'The weather turns: dry years begin', normal: 'The weather settles: ordinary seasons return' })[r.target?.id] ?? 'The weather turns'],
  'harvest.blight': ['warning', 'neg', (r, c) => `Blight strikes the fields${r.target?.id ? ` (${what(r, c)})` : ''}`],
  'bond.default_spell': ['warning', 'neg', (r, c) => `${who(r, c)} cannot borrow: ${amt(r, money)} short of its bills`],
  'budget.revenue_cap': ['coin', 'neg', (r, c) => `${who(r, c)} could only pay what its revenue covered`],
  'budget.spell_over_revenue': ['coin', 'warn', (r, c) => `${who(r, c)} spent ${amt(r, money)} more than its revenue`],
  'default.takeover': ['broken-bank', 'neg', (r, c) => `${who(r, c)} lost ${what(r, c)} to its creditors`],
  'research.pick': ['book', 'info', (r, c) => `${who(r, c)} began researching ${what(r, c)}`],
  'politics.pleased': ['people', 'pos', (r, c) => `${who(r, c)} are loyal`],
  'politics.content': ['people', 'neutral', (r, c) => `${who(r, c)} are happy`],
  'politics.angry': ['people', 'neg', (r, c) => `${who(r, c)} are unhappy`],
  'politics.defiant': ['people', 'neg', (r, c) => `${who(r, c)} defy the government`],
  'politics.lead': ['people', 'info', (r, c) => `${what(r, c)} lead in ${who(r, c)} (clout ${amt(r, pct)})`],
  'politics.want': ['laws', 'info', (r, c) => `${who(r, c)} want a change to ${what(r, c)}`],
  'law.campaign': ['laws', 'info', (r, c) => `${who(r, c)} enacts ${what(r, c)}`],
  'law.enact': ['laws', 'pos', (r, c) => `${who(r, c)} enacted ${what(r, c)}`],
  // night 3: a campaign that the treasury cannot pay stalls (core/politics/campaigns.js), and resumes when it can
  'law.stall': ['laws', 'warn', (r, c) => `${who(r, c)}: the law enactment stalled, unpaid${typeof r.amount === 'number' && r.amount > 0 ? ` (${money(r.amount)} a week due)` : ''}`],
  'law.resume': ['laws', 'info', (r, c) => `${who(r, c)}: the law enactment resumed`],
  'diplo.war_start': ['warning', 'neg', (r, c) => `${who(r, c)} started a trade war with ${what(r, c)}`],
  'diplo.war_round': ['warning', 'neg', (r, c) => `${who(r, c)} hit ${what(r, c)} in the trade war (${nm(c, 'good', fac(r, 'good'))})`],
  'verdict.year': ['gauge', 'info', (r, c) => `${who(r, c)}: the year's verdict ${amt(r, (v) => num(v, 0))}`],
  'event.choose': ['scroll', 'info', (r, c) => `${who(r, c)} chose ${chose(r, c)} in "${what(r, c)}"`],
  'event.auto': ['scroll', 'info', (r, c) => `"${what(r, c)}" resolved itself for ${who(r, c)}`],
  // night 3: a card left to its due week (core/events/cards.js act 'default') read as an event called "default"
  'event.default': ['scroll', 'warn', (r, c) => `${who(r, c)} made no choice in "${what(r, c)}"${chose(r, c) ? `: ${chose(r, c)} was taken` : ''}`],
  'event.fire': ['scroll', 'info', (r, c) => `Event "${what(r, c)}" for ${who(r, c)}`],
  'event.defiant': ['people', 'neg', (r, c) => `${who(r, c)}: ${nm(c, 'group', fac(r, 'group'))} defy the government`],
  'trade.top_up': ['coin', 'info', (r, c) => `${who(r, c)} traders were topped up by ${amt(r, money)}`],
  // night 3: "treasury is in its over band" (core/ai/score.js BAND_IDS) said in words
  'ai.band': ['bank', 'info', (r, c) => `${who(r, c)}'s treasury is ${({ short: 'below its cash band (short)', in: 'within its cash band', over: 'above its cash band', surplus: 'well above its cash band (surplus)', freeze: 'short and frozen' })[r.target?.id] ?? `in its ${what(r, c)} band`}`],
  'ai.freeze': ['bank', 'warn', (r, c) => `${who(r, c)} froze new spending`],
  'ai.repay': ['bank', 'pos', (r, c) => `${who(r, c)} repaid ${amt(r, money)} of debt`],
  'ai.repay_pace': ['bank', 'info', (r, c) => `${who(r, c)} set its repay pace to ${amt(r, pct)}`],
  'ai.rate_target': ['bank', 'info', (r, c) => `${who(r, c)} aims for a bank rate of ${amt(r, pct)}`],
  // night 3: say the new rate (Recent moves read "changed its head tax" with no number); head tax is £ a head a year
  'ai.tax': ['coin', 'info', (r, c) => `${who(r, c)} changed its ${what(r, c)} tax${typeof r.amount === 'number' && Number.isFinite(r.amount) ? ` to ${r.target?.id === 'land' ? `${money(r.amount)} per worker a year` : r.target?.id === 'head' ? `${money(r.amount)} a head a year` : pct(r.amount)}` : ''}`],
  'ai.subsidise': ['coin', 'info', (r, c) => `${who(r, c)} subsidises ${what(r, c)}`],
  'ai.protect': ['shield', 'info', (r, c) => `${who(r, c)} protects ${what(r, c)} with a tariff`],
  // night 3: say which support was dropped (the Gazette read "dropped its support for Cloth (because: kind protect)")
  'ai.drop': ['cross', 'neutral', (r, c) => { const k = fac(r, 'kind'); return k === 'protect' ? `${who(r, c)} dropped its tariff on ${what(r, c)}` : k === 'subsidise' ? `${who(r, c)} stopped subsidising ${what(r, c)}` : `${who(r, c)} dropped its support for ${what(r, c)}`; }],
  // night 3: AI acts that had no template and printed raw ("ai truce", "ai card (because: cost fail …)")
  'ai.card': ['scroll', 'info', (r, c) => `${who(r, c)} chose "${what(r, c)}" in a crisis${typeof r.amount === 'number' && r.amount > 0 ? ` (cost ${money(r.amount)})` : ''}`],
  'ai.concede': ['laws', 'info', (r, c) => `${who(r, c)} gave way to ${what(r, c)}`],
  'ai.pact': ['diplomacy', 'pos', (r, c) => `${who(r, c)} sought a Trade Agreement with ${what(r, c)}`],
  'ai.embassy': ['diplomacy', 'pos', (r, c) => `${who(r, c)} opened an embassy to improve relations with ${what(r, c)}`],
  'ai.bloc_form': ['crown', 'pos', (r, c) => `${who(r, c)} formed a Trade League`],
  'ai.bloc_invite': ['crown', 'pos', (r, c) => `${who(r, c)} invited ${what(r, c)} into its Trade League`],
  'ai.bloc_ask': ['crown', 'pos', (r, c) => `${who(r, c)} asked to join the Trade League of ${what(r, c)}`],
  'ai.bloc_impose_law': ['crown', 'warn', (r, c) => `${who(r, c)} demanded that ${what(r, c)} adopt its Education System law`],
  'diplo.impose_demand': ['crown', 'warn', (r, c) => `${who(r, c)} was told by ${what(r, c)} to adopt its Education System law`],
  'diplo.impose_enact': ['crown', 'info', (r, c) => `${who(r, c)} began enacting the Education System law ${what(r, c)} demanded`],
  'diplo.impose_defer': ['crown', 'warn', (r, c) => `${who(r, c)} put off the demand of ${what(r, c)}: no other law can start meanwhile`],
  'diplo.impose_refused': ['crown', 'neg', (r, c) => `${who(r, c)} refused the law ${what(r, c)} demanded (relations ${fac(r, 'relations')}, cohesion ${fac(r, 'cohesion')})`],
  'diplo.impose_done': ['crown', 'pos', (r, c) => `${who(r, c)} adopted the Education System law ${what(r, c)} demanded (relations +${fac(r, 'relations')})`],
  'diplo.impose_ended': ['crown', 'info', (r, c) => `The demand of ${what(r, c)} on ${who(r, c)} lapsed`],
  'ai.bloc_principle': ['crown', 'pos', (r, c) => `${who(r, c)} bought a Trade League principle`],
  'diplo.bloc_principle_added': ['crown', 'pos', (r, c) => `${who(r, c)} adopted a Trade League principle`],
  'diplo.bloc_principle_upgraded': ['crown', 'pos', (r, c) => `${who(r, c)} upgraded a Trade League principle`],
  'diplo.bloc_principle_removed': ['crown', 'warn', (r, c) => `${who(r, c)} removed a Trade League principle`],
  'diplo.bloc_principle_swapped': ['crown', 'info', (r, c) => `${who(r, c)} swapped a Trade League principle`],
  'ai.bloc_principle_swap': ['crown', 'info', (r, c) => `${who(r, c)} swapped a Trade League principle`],
  'ai.bloc_leave': ['crown', 'neutral', (r, c) => `${who(r, c)} left the Trade League of ${what(r, c)}`],
  'diplo.bloc_form': ['crown', 'pos', (r, c) => `${who(r, c)} formed a Trade League`],
  'diplo.bloc_joined': ['crown', 'pos', (r, c) => `${who(r, c)} joined the Trade League of ${what(r, c)}`],
  'diplo.bloc_joined_invited': ['crown', 'pos', (r, c) => `${who(r, c)} accepted the invitation to the Trade League of ${what(r, c)}`],
  'diplo.bloc_leave': ['crown', 'neutral', (r, c) => `${who(r, c)} left the Trade League${r.target ? ` of ${what(r, c)}` : ' it led, which is disbanded'}`],
  'diplo.bloc_invite_declined': ['crown', 'neg', (r, c) => `${who(r, c)} declined the Trade League invitation of ${what(r, c)}`],
  'diplo.bloc_ask_declined': ['crown', 'neg', (r, c) => `${who(r, c)} declined the request of ${what(r, c)} to join its Trade League`],
  'ai.embassy_recall': ['diplomacy', 'neutral', (r, c) => `${who(r, c)} recalled its embassy from ${what(r, c)}: the treasury could not carry it`],
  'diplo.embassy': ['diplomacy', 'pos', (r, c) => `${who(r, c)} opened an embassy to improve relations with ${what(r, c)}`],
  'diplo.embassy_end': ['diplomacy', 'neutral', (r, c) => `${who(r, c)}'s embassy to ${what(r, c)} ended`],
  'diplo.embassy_stall': ['warning', 'neg', (r, c) => `${who(r, c)} could not pay its embassy to ${what(r, c)} this week`],
  'ai.limit': ['bank', 'info', (r, c) => `${who(r, c)} set its central bank's lending limit to ${amt(r, (v) => `${num(v, 2)}×`)}`],
  'ai.rate_stuck': ['bank', 'warn', (r, c) => `${who(r, c)}: the bank rate is stuck at ${amt(r, pct)}`],
  'ai.embargo': ['crossed-export', 'neg', (r, c) => `${who(r, c)} put an embargo on ${what(r, c)}`],
  'ai.bolster': ['people', 'info', (r, c) => `${who(r, c)} bolstered the ${what(r, c).replace(/_/g, ' ')} movement (Authority)`],
  'ai.suppress': ['lock', 'info', (r, c) => `${who(r, c)} suppressed the ${what(r, c).replace(/_/g, ' ')} movement (Authority)`],
  'ai.cancel_suppress': ['lock', 'neutral', (r, c) => `${who(r, c)} lifted its suppression of the ${what(r, c).replace(/_/g, ' ')} movement`],
  'ai.truce': ['diplomacy', 'pos', (r, c) => `${who(r, c)} offered ${what(r, c)} a truce in the trade war`],
  'ai.adopt_tax': ['coin', 'info', (r, c) => `${who(r, c)} brought in a ${what(r, c)} tax`],
  'ai.drop_tax': ['coin', 'info', (r, c) => `${who(r, c)} dropped its ${what(r, c)} tax`],
  'ai.duty': ['shield', 'info', (r, c) => `${who(r, c)} set a duty of ${amt(r, pct)} on ${what(r, c)}`],
  'ai.lend_abroad': ['bank', 'info', (r, c) => `${who(r, c)} lent ${amt(r, money)} to ${what(r, c)}`],
  'ai.licence_off': ['cross', 'neutral', (r, c) => `${who(r, c)} ended its ${what(r, c)} licence to save money`],
  'ai.guarantee_cost': ['grain', 'warn', (r, c) => `${who(r, c)}: food guarantees cost ${amt(r, pct)} of revenue`],
  'ai.drop_subsidy': ['cross', 'neutral', (r, c) => `${who(r, c)} stopped subsidising ${what(r, c)} exports to cut the budget`],
  'ai.spend': ['coin', 'info', (r, c) => `${who(r, c)} raised ${what(r, c)} spending to ${amt(r, pct)}`],
  ...Object.fromEntries(Object.entries({ police:'Police', home_affairs:'Home Affairs', health:'Health System', social_security:'Social Security' }).flatMap(([id,name]) => [
    ['ai.'+id, ['book','pos',(r,c) => `${who(r,c)} raised ${name} investment to level ${amt(r,v=>num(v,0))}`]],
    ['ai.'+id+'_cut', ['book','neg',(r,c) => `${who(r,c)} cut ${name} investment to level ${amt(r,v=>num(v,0))} to free Bureaucracy`]],
  ])),
  'ai.schools': ['book', 'pos', (r, c) => `${who(r, c)} raised its investment in the Schools institution to level ${amt(r, (v) => num(v, 0))}`],
  'ai.schools_cut': ['book', 'neg', (r, c) => `${who(r, c)} cut its investment in the Schools institution to level ${amt(r, (v) => num(v, 0))}, to free Bureaucracy`],
  'ai.workplace': ['hard-hat', 'pos', (r, c) => `${who(r, c)} raised its investment in the Workplace Safety institution to level ${amt(r, (v) => num(v, 0))}`],
  'ai.workplace_cut': ['hard-hat', 'neg', (r, c) => `${who(r, c)} cut its investment in the Workplace Safety institution to level ${amt(r, (v) => num(v, 0))}, to free Bureaucracy`],
  'ai.tariff': ['shield', 'info', (r, c) => `${who(r, c)} moved its tariff law to ${what(r, c)}`],
  'ai.tariff_campaign': ['laws', 'info', (r, c) => `${who(r, c)} enacts ${what(r, c)}`],
  'ai.build': ['crane', 'info', (r, c) => `${who(r, c)} builds ${nm(c, 'building', r.target?.id)}${r.target?.state ? ` in ${nm(c, 'state', r.target.state)}` : ''}`],
  'diplo.truce': ['diplomacy', 'pos', (r, c) => `${who(r, c)} and ${what(r, c)} made a truce`],
  'politics.temperament': ['people', 'info', (r, c) => `${who(r, c)}: ${what(r, c)} change their leader`],
  'ai.export_ban': ['crossed-export', 'warn', (r, c) => `${who(r, c)} banned exports of ${what(r, c)}`],
  'ai.lift_ban': ['check', 'neutral', (r, c) => `${who(r, c)} lifted its ban on ${what(r, c)} exports`],
  'ai.guarantee': ['padlocked-crate', 'info', (r, c) => `${who(r, c)} guaranteed food to ${what(r, c)}`],
  'ai.works_on': ['crane', 'info', (r, c) => `${who(r, c)} started public works against unemployment`],
  'ai.works_off': ['crane', 'neutral', (r, c) => `${who(r, c)} ended its public works`],
  'ai.nudge': ['coin', 'info', (r, c) => `${who(r, c)} nudged investment into ${what(r, c)}`],
  'ai.campaign': ['laws', 'info', (r, c) => `${who(r, c)} enacts ${what(r, c)}`],
  'ai.event': ['scroll', 'info', (r, c) => `${who(r, c)} chose ${chose(r, c)} in "${what(r, c)}"`],
};

/** [icon, tone, text(rec, ctx)] per 'kind.act'. */
export const TEMPLATES = {
  // C1 (markets, production)
  'produce.cut': ['gear-short', 'warn', (r, c) => `${who(r, c)} cut its run to ${amt(r, pct)}`],
  'produce.raise': ['gear-run', 'pos', (r, c) => `${who(r, c)} raised its run to ${amt(r, pct)}`],
  'produce.short': ['gear-short', 'warn', (r, c) => `${who(r, c)} is short of ${what(r, c)} (inputs ${amt(r, pct)})`],
  'produce.supplied': ['check', 'pos', (r, c) => `${who(r, c)} has its inputs again`],
  'finance.cover': ['coin', 'warn', (r, c) => `Owners covered a loss of ${amt(r, money)} at ${what(r, c)}`],
  'finance.guarantee': ['shield', 'info', (r, c) => `${who(r, c)} paid ${amt(r, money)} to guarantee ${what(r, c)}`],
  'price.ceiling': ['lid', 'neg', (r, c) => `${what(r, c)} hit the price ceiling in ${who(r, c)}`],
  'price.floor': ['pallet', 'info', (r, c) => `${what(r, c)} fell to the price floor in ${who(r, c)}`],
  'price.normal': ['check', 'neutral', (r, c) => `${what(r, c)} is back in the normal band in ${who(r, c)}`],
  'ration.ration': ['warning', 'warn', (r, c) => `${what(r, c)} rationed in ${who(r, c)} (${amt(r)} short)`],
  // C2 (trade)
  'trade.route': ['trade', 'info', (r, c) => { const w = what(r, c); return `Traders opened ${/^[aeiou]/i.test(w) ? "an" : "a"} ${w} route ${where(r, c)}`; }],
  'trade.drop': ['cross', 'neutral', (r, c) => `Traders dropped the ${what(r, c)} route ${where(r, c)}`],
  'trade.start': ['trade', 'pos', (r, c) => `${what(r, c)} starts to flow ${where(r, c)}`],
  'trade.stop': ['cross', 'warn', (r, c) => `${what(r, c)} stops flowing ${where(r, c)}`],
  'trade.raise': ['up-arrow', 'neutral', (r, c) => `More ${what(r, c)} shipped ${where(r, c)} (${amt(r)})`],
  'trade.cut': ['down-arrow', 'neutral', (r, c) => `Less ${what(r, c)} shipped ${where(r, c)} (${amt(r)})`],
  'trade.blocked': ['barred-gate', 'neg', (r, c) => `The ${what(r, c)} route ${where(r, c)} is blocked`],
  'trade.no_cash': ['coin', 'warn', (r, c) => `${who(r, c)} merchants are short of cash: the owners' cash is spent`],
  'trade.cash_ok': ['coin', 'pos', (r, c) => `${who(r, c)} merchants can pay again from the owners' cash`],
  'trade.sell_overseas': ['ship', 'info', (r, c) => `First ${what(r, c)} sold overseas ${where(r, c)}`],
  'trade.buy_overseas': ['ship', 'info', (r, c) => `First ${what(r, c)} bought overseas ${where(r, c)}`],
  'trade.unship': ['ship', 'warn', (r, c) => `${what(r, c)} could not ship ${where(r, c)}`],
  'overseas.glut': ['pallet', 'warn', (r, c) => `${who(r, c)} is glutted with ${what(r, c)}`],
  'overseas.normal': ['check', 'neutral', (r, c) => `${who(r, c)} buys ${what(r, c)} normally again`],
  'overseas.thin_purse': ['coin', 'warn', (r, c) => `${who(r, c)} is short of money for ${what(r, c)}`],
  'overseas.barter': ['trade', 'info', (r, c) => `${who(r, c)} pays for ${what(r, c)} in goods`],
  'freight.full': ['warning', 'warn', (r, c) => `${what(r, c)} on ${who(r, c)} is full (${amt(r)} sent by road)`],
  'freight.free': ['check', 'pos', (r, c) => `${what(r, c)} on ${who(r, c)} has room again`],
  // C3 (money, credit, building)
  'lend.loan': ['bank', 'info', (r, c) => {   // a site loan opens at 0 and is drawn as the work goes on (core/finance/banks.js)
    const on = r.target?.type === 'site' ? 'a building site' : what(r, c), bank = r.actor ? `Banks in ${who(r, c)}` : 'Banks';
    return r.amount > 0 ? `${bank} lent ${amt(r, money)} for ${on}` : `${bank} opened a credit line for ${on} at ${pct(fac(r, 'rate') ?? 0)}`;
  }],
  'lend.call': ['bank', 'neg', (r, c) => `Banks in ${who(r, c)} are calling in loans`],
  'lend.resume': ['bank', 'pos', (r, c) => `Banks in ${who(r, c)} lend again`],
  'bank.phase': ['gauge', 'info', (r, c) => `Credit in ${who(r, c)} enters a new phase`],
  'bank.panic': ['broken-bank', 'neg', (r, c) => `Panic in ${who(r, c)}: losses ${amt(r, money)} in a year`],
  'bank.calm': ['check', 'pos', (r, c) => `The panic in ${who(r, c)} is over`],
  'bank.contagion': ['broken-bank', 'neg', (r, c) => `${who(r, c)} lost ${amt(r)} confidence points from ${what(r, c)}`],
  'bank.fail': ['broken-bank', 'neg', (r, c) => `Banks in ${who(r, c)} failed: deposits cut ${amt(r, money)}`],
  'bank.recap': ['coin', 'info', (r, c) => `Owners put ${amt(r, money)} back into the banks of ${who(r, c)}`],
  'bank.run': ['warning', 'neg', (r, c) => `A run on the banks of ${who(r, c)}: ${amt(r, money)} withdrawn`],
  'bank.return': ['check', 'pos', (r, c) => `Coin returns to the banks of ${who(r, c)}`],
  'bank.crisis': ['broken-bank', 'neg', () => 'A continent-wide banking crisis'],
  'invest.build': ['crane', 'pos', (r, c) => { const w = what(r, c), s = r.where?.state; return `Investors start ${/s$/.test(w) ? '' : /^[aeiou]/i.test(w) ? 'an ' : 'a '}${w}${s != null ? ` in ${nm(c, 'state', s)}` : ''}`; }],
  'invest.shrink': ['crane', 'warn', (r, c) => `Investors build a smaller ${what(r, c)} (size ${amt(r)})`],
  'invest.hold': ['hard-hat', 'warn', (r, c) => `Investors hold back from ${what(r, c)}`],
  'invest.finish': ['check', 'pos', (r, c) => `Site ${what(r, c)} finished`],
  'invest.stall': ['timer', 'warn', (r, c) => `Site ${what(r, c)} stalled`],
  'invest.resume': ['crane', 'pos', (r, c) => `Site ${what(r, c)} resumes`],
  'invest.abandon': ['cross', 'neg', (r, c) => `Site ${what(r, c)} abandoned`],
  'invest.privatized': ['coin', 'warn', (r, c) => `Laissez-faire: private owners bought the state's ${what(r, c)}${r.where?.state != null ? ` in ${nm(c, 'state', r.where.state)}` : ''} for ${amt(r, money)}`],
  'default.missed': ['warning', 'warn', (r, c) => `${what(r, c)} missed a loan payment`],
  'default.bankrupt': ['broken-bank', 'neg', (r, c) => `${what(r, c)}: its owners went bankrupt (${amt(r, money)} owed). The bank holds it, keeps it running and puts its profit to the loan; nothing is written off until it is sold`],
  'default.foreclose': ['broken-bank', 'neg', (r, c) => (fac(r, 'method_switch') ? `The bank took the cash of this method switch (${what(r, c)}): it was stuck for ${fac(r, 'no_cash') ?? fac(r, 'no_progress') ?? 52} weeks. The building stays with its owners and the switch keeps waiting.` : `The bank took over this site (${what(r, c)}): it was stuck for ${fac(r, 'no_cash') ?? fac(r, 'no_progress') ?? 52} weeks. The bank will finish it and sell the building.`)],
  'default.sold': ['coin', 'info', (r, c) => `${what(r, c)} sold by the bank for ${amt(r, money)}${fac(r, 'written_off') > 0 ? `; the ${amt({ amount: fac(r, 'written_off') }, money)} left unpaid is written off now` : ''}`],
  'default.mothball': ['gear-idle', 'warn', (r, c) => (fac(r, 'player_order') ? `A level of ${what(r, c)} idled on your decision` : `A level of ${what(r, c)} mothballed`)],
  'default.reopen': ['gear-run', 'pos', (r, c) => (fac(r, 'player_order') ? `An idle level of ${what(r, c)} reopens on your decision` : `A mothballed level of ${what(r, c)} reopens`)],
  'default.scrap': ['cross', 'neg', (r, c) => `${what(r, c)} closed`],
  'default.downsize': ['cross', 'warn', (r, c) => `${what(r, c)} lost a level it did not use`],
  'central.rate': ['bank', 'info', (r, c) => `${who(r, c)} set the bank rate to ${amt(r, pct)}`],
  'central.limit': ['bank', 'info', (r, c) => `${who(r, c)} set the lending limit to ${amt(r)}×`],
  'central.lolr': ['life-ring', 'info', (r, c) => `${who(r, c)} lent ${amt(r, money)} as lender of last resort`],
  'central.lolr_repaid': ['check', 'pos', (r, c) => `${who(r, c)}: last-resort loans repaid`],
  'bond.issue': ['scroll', 'info', (r, c) => {
    const unsold = r.because?.find?.((b) => b.factor === 'unsold')?.value;
    return r.amount > 0 ? `${who(r, c)} issued bonds: ${amt(r, money)}${unsold > 0 ? ` (${money(unsold)} unsold)` : ''}`
      : `${who(r, c)} offered bonds but none sold${unsold > 0 ? ` (${money(unsold)} unsold)` : ''}`;
  }],
  'bond.reschedule': ['scroll', 'warn', (r, c) => `${who(r, c)} rescheduled its debt`],
  'bond.partial_default': ['warning', 'neg', (r, c) => `${who(r, c)} paid only part of its debt`],
  'bond.default': ['cross', 'neg', (r, c) => `${who(r, c)} defaulted on its bonds`],
  'fx.era': ['gold', 'info', () => 'A new era for gold and silver'],
  'fx.float': ['coin', 'info', (r, c) => `${who(r, c)}'s paper money moved to ${amt(r)}`],
  // Wording for the kinds the C1-C3 contracts do not list (labour, people, politics, AI, events): before these the log,
  // gazette and Why? pages showed them as raw "<kind> <act>". Not in CONTRACT_ACTS' original list; T-K3 still passes.
  ...LATER,
};

/** Every kind.act the contracts list (T-K3 checks each has a template). */
export const CONTRACT_ACTS = Object.freeze(Object.keys(TEMPLATES).filter((k) => k !== 'trade.unship' && !(k in LATER)));

export function reasonText(rec, ctx = null) {
  const key = `${rec?.kind}.${rec?.act}`;
  const t = TEMPLATES[key];
  if (!t) {   // event.<id> records (the event fired) and anything new
    // night 3: name the event from events.json ("Event L01 for …" read as a raw id in the Gazette)
    if (rec?.kind === 'event') return { icon: 'scroll', text: `Event "${ctx?.name?.('event', rec.act) ?? rec.act}" for ${who(rec, ctx)}`, tone: 'info' };
    return { icon: 'info', text: `${rec?.kind ?? '?'} ${rec?.act ?? '?'}`, tone: 'info' };
  }
  return { icon: t[0], tone: t[1], text: t[2](rec, ctx) };
}
