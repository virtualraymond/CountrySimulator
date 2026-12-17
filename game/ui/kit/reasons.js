// Reason records -> words and icons (P9 s.6 reasons.js; ARCHITECTURE s.6). Every kind/act of C1 s.6, C2 s.6 and
// C3 s.8 has a template (test T-K3); anything else -> info icon + "<kind> <act>" (never blank). Pure.
//
//   reasonText(rec, ctx?) -> { icon, text, tone }      ctx.name(type, id) may turn ids into names

import { money, num, pct } from './fmt.js';

const who = (rec, ctx) => (rec.actor ? (ctx?.name?.(rec.actor.type, rec.actor.id) ?? String(rec.actor.id ?? '')) : '');
const what = (rec, ctx) => (rec.target ? (ctx?.name?.(rec.target.type, rec.target.id) ?? String(rec.target.id ?? '')) : '');
const amt = (rec, f = num) => (rec.amount == null ? '' : f(rec.amount));
const where = (rec) => (rec.where ? `${rec.where.from ?? rec.where.state ?? ''}${rec.where.to ? ` → ${rec.where.to}` : ''}` : '');

/** [icon, tone, text(rec, ctx)] per 'kind.act'. */
export const TEMPLATES = {
  // C1 (markets, production)
  'produce.cut': ['gear-short', 'warn', (r, c) => `${who(r, c)} cut its run to ${amt(r, pct)}`],
  'produce.raise': ['gear-run', 'pos', (r, c) => `${who(r, c)} raised its run to ${amt(r, pct)}`],
  'produce.short': ['gear-short', 'warn', (r, c) => `${who(r, c)} is short of ${what(r, c)} (inputs ${amt(r, pct)})`],
  'produce.supplied': ['check', 'pos', (r, c) => `${who(r, c)} has its inputs again`],
  'decay.decay': ['wrench', 'warn', (r, c) => `${who(r, c)} lost ${amt(r)} capacity while idle`],
  'finance.cover': ['coin', 'warn', (r, c) => `Owners covered a loss of ${amt(r, money)} at ${what(r, c)}`],
  'finance.guarantee': ['shield', 'info', (r, c) => `${who(r, c)} paid ${amt(r, money)} to guarantee ${what(r, c)}`],
  'price.ceiling': ['lid', 'neg', (r, c) => `${what(r, c)} hit the price ceiling in ${who(r, c)}`],
  'price.floor': ['pallet', 'info', (r, c) => `${what(r, c)} fell to the price floor in ${who(r, c)}`],
  'price.normal': ['check', 'neutral', (r, c) => `${what(r, c)} is back in the normal band in ${who(r, c)}`],
  'ration.ration': ['warning', 'warn', (r, c) => `${what(r, c)} rationed in ${who(r, c)} (${amt(r)} short)`],
  // C2 (trade)
  'trade.route': ['trade', 'info', (r, c) => { const w = what(r, c); return `Traders opened ${/^[aeiou]/i.test(w) ? "an" : "a"} ${w} route ${where(r)}`; }],
  'trade.drop': ['cross', 'neutral', (r, c) => `Traders dropped the ${what(r, c)} route ${where(r)}`],
  'trade.start': ['trade', 'pos', (r, c) => `${what(r, c)} starts to flow ${where(r)}`],
  'trade.stop': ['cross', 'warn', (r, c) => `${what(r, c)} stops flowing ${where(r)}`],
  'trade.raise': ['up-arrow', 'neutral', (r, c) => `More ${what(r, c)} shipped ${where(r)} (${amt(r)})`],
  'trade.cut': ['trend', 'neutral', (r, c) => `Less ${what(r, c)} shipped ${where(r)} (${amt(r)})`],
  'trade.blocked': ['barred-gate', 'neg', (r, c) => `The ${what(r, c)} route ${where(r)} is blocked`],
  'trade.no_cash': ['coin', 'warn', (r, c) => `${who(r, c)} traders are short of cash`],
  'trade.cash_ok': ['coin', 'pos', (r, c) => `${who(r, c)} traders have cash again`],
  'trade.sell_overseas': ['ship', 'info', (r, c) => `First ${what(r, c)} sold overseas ${where(r)}`],
  'trade.buy_overseas': ['ship', 'info', (r, c) => `First ${what(r, c)} bought overseas ${where(r)}`],
  'trade.unship': ['ship', 'warn', (r, c) => `${what(r, c)} could not ship ${where(r)}`],
  'overseas.glut': ['pallet', 'warn', (r, c) => `${who(r, c)} is glutted with ${what(r, c)}`],
  'overseas.normal': ['check', 'neutral', (r, c) => `${who(r, c)} buys ${what(r, c)} normally again`],
  'overseas.thin_purse': ['coin', 'warn', (r, c) => `${who(r, c)} is short of money for ${what(r, c)}`],
  'overseas.barter': ['trade', 'info', (r, c) => `${who(r, c)} pays for ${what(r, c)} in goods`],
  'freight.full': ['warning', 'warn', (r, c) => `${what(r, c)} on ${who(r, c)} is full (${amt(r)} sent by road)`],
  'freight.free': ['check', 'pos', (r, c) => `${what(r, c)} on ${who(r, c)} has room again`],
  // C3 (money, credit, building)
  'lend.loan': ['bank', 'info', (r, c) => `Banks lent ${amt(r, money)} for ${what(r, c)}`],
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
  'invest.build': ['crane', 'pos', (r, c) => `Investors start a ${what(r, c)} in ${r.where?.state ?? ''}`],
  'invest.shrink': ['crane', 'warn', (r, c) => `Investors build a smaller ${what(r, c)} (size ${amt(r)})`],
  'invest.hold': ['hard-hat', 'warn', (r, c) => `Investors hold back from ${what(r, c)}`],
  'invest.finish': ['check', 'pos', (r, c) => `Site ${what(r, c)} finished`],
  'invest.stall': ['timer', 'warn', (r, c) => `Site ${what(r, c)} stalled`],
  'invest.resume': ['crane', 'pos', (r, c) => `Site ${what(r, c)} resumes`],
  'invest.abandon': ['cross', 'neg', (r, c) => `Site ${what(r, c)} abandoned`],
  'default.missed': ['warning', 'warn', (r, c) => `${what(r, c)} missed a loan payment`],
  'default.bankrupt': ['broken-bank', 'neg', (r, c) => `${what(r, c)} went bankrupt (${amt(r, money)} written off)`],
  'default.sold': ['coin', 'info', (r, c) => `${what(r, c)} sold for ${amt(r, money)}`],
  'default.mothball': ['gear-idle', 'warn', (r, c) => `A level of ${what(r, c)} mothballed`],
  'default.reopen': ['gear-run', 'pos', (r, c) => `A mothballed level of ${what(r, c)} reopens`],
  'default.scrap': ['cross', 'neg', (r, c) => `${what(r, c)} scrapped`],
  'central.rate': ['bank', 'info', (r, c) => `${who(r, c)} set the bank rate to ${amt(r, pct)}`],
  'central.limit': ['bank', 'info', (r, c) => `${who(r, c)} set the lending limit to ${amt(r)}×`],
  'central.owners_share': ['bank', 'info', (r, c) => `${who(r, c)} set the owners' share to ${amt(r, pct)}`],
  'central.lolr': ['life-ring', 'info', (r, c) => `${who(r, c)} lent ${amt(r, money)} as lender of last resort`],
  'central.lolr_repaid': ['check', 'pos', (r, c) => `${who(r, c)}: last-resort loans repaid`],
  'bond.issue': ['scroll', 'info', (r, c) => `${who(r, c)} issued bonds: ${amt(r, money)}`],
  'bond.reschedule': ['scroll', 'warn', (r, c) => `${who(r, c)} rescheduled its debt`],
  'bond.partial_default': ['warning', 'neg', (r, c) => `${who(r, c)} paid only part of its debt`],
  'bond.default': ['cross', 'neg', (r, c) => `${who(r, c)} defaulted on its bonds`],
  'fx.era': ['gold', 'info', () => 'A new era for gold and silver'],
  'fx.float': ['coin', 'info', (r, c) => `${who(r, c)}'s paper money moved to ${amt(r)}`],
};

/** Every kind.act the contracts list (T-K3 checks each has a template). */
export const CONTRACT_ACTS = Object.freeze(Object.keys(TEMPLATES).filter((k) => k !== 'trade.unship'));

export function reasonText(rec, ctx = null) {
  const key = `${rec?.kind}.${rec?.act}`;
  const t = TEMPLATES[key];
  if (!t) return { icon: 'info', text: `${rec?.kind ?? '?'} ${rec?.act ?? '?'}`, tone: 'info' };
  return { icon: t[0], tone: t[1], text: t[2](rec, ctx) };
}
