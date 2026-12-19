// Money tab 2: Debt (P9 s.8 T9; M1 debt gauge, M2 debt service share). Bonds from the month block (own nation's
// and those held by own banks), the rate of a new bond (`bond:n`), bond issue / early repayment (P5 commands
// `issue_bond { face, kind }`, `repay_now { amount }`, R26). Printing money is owed: locked (R4).

import { icon } from '../../kit/icons.js';
import { esc } from '../../kit/html.js';
import { value, notYet, lockChip, chip, delta } from '../../kit/chips.js';
import { table } from '../../kit/table.js';
import { ratioGauge } from '../../kit/gauge.js';
import { v3Money, kvHtml, cardHtml, actButton, pvSlot, numInput, selectInput, noteHtml, adviceHtml, tabBtn, jumpBtn, openBtn } from './index.js';
import { money as fmtMoney, pct as fmtPct } from '../../kit/fmt.js';
import { TAX_SLOTS, LINES, cashBand, factorOf, spanText, treasuryRows } from './budget.js';

export const id = 'debt';
export const name = 'Assets';   // Victoria 3's Budget tab: reserves, the investment pool, loans; then our bonds
const ICON = 'scroll';
export { ICON as icon };

/** M1 marks and words; M2 thresholds (BOND.DEFAULT_SERVICE = 40%). */
export const DEBT_MARKS = Object.freeze([0.5, 0.8]);
export const SERVICE = Object.freeze({ WARN: 0.25, NEG: 0.40 });
export const BOND_KINDS = Object.freeze([['10y', '10 years'], ['20y', '20 years'], ['perpetual', 'Perpetual']]);

const ok = (v) => typeof v === 'number' && Number.isFinite(v);

/** debtRatio(debt, outputYear) -> x, or null when output is 0 / absent (M1: shows —). */
export function debtRatio(d, out) { return ok(d) && ok(out) && out > 0 ? d / out : null; }

/** debtTone(x) -> 'neutral' | 'warn' | 'neg' (M1: < 0.5, 0.5 <= x < 0.8, >= 0.8). */
export function debtTone(x) { return !ok(x) ? null : x >= DEBT_MARKS[1] ? 'neg' : x >= DEBT_MARKS[0] ? 'warn' : 'neutral'; }

/** gaugeHtml(x, x0, fromWeek, week) -> M1 gauge with its explain id and ▲/▼ against 52 weeks ago (or the oldest held). */
export function gaugeHtml(m, x, x0, held) {
  if (!ok(x)) return `${notYet('no yearly output yet')}`;
  const arrow = ok(x0) ? `${delta(x, x0, { upIsGood: false })} <small>${held >= 52 ? 'vs 52 weeks ago' : `since ${held} weeks ago`}</small>` : '';
  return `<span data-explain="debt:${esc(m.meId)}" tabindex="0">${ratioGauge({ x, marks: DEBT_MARKS, max: 1.2 })}</span> ${arrow}`;
}

/** serviceShare(serviceYear, revenueYear) -> { s, k } (M2: > 25% warn, > 40% neg). */
export function serviceShare(svc, rev) {
  if (!ok(svc) || !ok(rev) || rev <= 0) return { s: null, k: null };
  const s = svc / rev;
  return { s, k: s > SERVICE.NEG ? 'neg' : s > SERVICE.WARN ? 'warn' : 'neutral' };
}

export function serviceHtml(sv) {
  if (sv.s == null) return notYet('no revenue yet');
  const pctTxt = value(sv.s, 'pct', { icon: null });
  if (sv.k === 'neg') return `${pctTxt} ${chip('neg', 'default risk (over 40%)', { icon: 'warning' })}`;
  if (sv.k === 'warn') return `${pctTxt} ${chip('warn', 'heavy (over 25%)', { icon: 'warning' })}`;
  return `${pctTxt} ${chip('neutral', 'manageable')}`;
}

export function wants(m) {
  return [{ key: `series:treasury:${m.me}`, what: 'series', args: { field: 'treasury', axis: 'N', index: m.me, weeks: 52 }, every: 1 },   // the Reserves change and the cash chart
    { key: `series:ownersCash:${m.me}`, what: 'series', args: { field: 'ownersCash', axis: 'N', index: m.me, weeks: 2 }, every: 1 },   // the Investment Pool change
    { key: `series:spendWeek:${m.me}`, what: 'series', args: { field: 'spendWeek', indices: LINES.map((_, k) => m.me * LINES.length + k), weeks: 9 }, every: 1 },   // the cash band's 4-week spending
    { key: `series:debtRatio:${m.me}`, what: 'series', args: { field: 'debtRatio', axis: 'N', index: m.me, weeks: 52 }, every: 4 },
    { key: `explain:bond:${m.meId}`, what: 'explain', id: `bond:${m.meId}`, every: 4 },
    // bible s.9.2 "interest turns --neg with ▲ only when it grows faster than tax": a year of taxes and of the interest line
    { key: `series:taxWeek:y:${m.me}`, what: 'series', args: { field: 'taxWeek', indices: TAX_SLOTS.map((_, k) => m.me * TAX_SLOTS.length + k), weeks: 52 }, every: 4 },
    { key: `series:interest:y:${m.me}`, what: 'series', args: { field: 'spendWeek', indices: [m.me * LINES.length + LINES.findIndex((l) => l[0] === 'interest')], weeks: 52 }, every: 4 }];
}

/**
 * growthOf(rows) -> change of the summed series: mean of its last 13 weeks against its first 13 (null under 26 weeks held
 * or from nothing). rows = series values (one array per index, oldest first).
 */
export function growthOf(rows) {
  const n = Math.min(...(rows ?? []).map((r) => r?.length ?? 0));
  if (!(n >= 26)) return null;
  const sum = (j) => rows.reduce((a, r) => a + (Number.isFinite(r[j]) ? r[j] : 0), 0);
  let a = 0, b = 0;
  for (let j = 0; j < 13; j++) { a += sum(j); b += sum(n - 13 + j); }
  return a > 0 ? b / a - 1 : null;
}

/** interestRace(intRows, taxRows) -> { faster, gi, gt }: faster when interest grew and grew more than tax (night 3). */
export function interestRace(intRows, taxRows) {
  const gi = growthOf(intRows), gt = growthOf(taxRows);
  return { gi, gt, faster: gi != null && gt != null && gi > 0.005 && gi > gt + 0.005 };
}

const PREM_WORDS = { debt_level: 'Debt is high against revenue', past_default: 'Past defaults are remembered', low_conf: 'Credit confidence is low',
  standard: 'Our monetary standard', politics: 'The exchange is unhappy (politics)', debt_step: 'Debt is above the credit limit (half of output plus building reserves)' };

const raceOf = (m) => {
  const i = m.get(`series:interest:y:${m.me}`)?.values, t = m.get(`series:taxWeek:y:${m.me}`)?.values;
  return i && t && growthOf(i) != null && growthOf(t) != null ? interestRace(i, t) : null;
};
const pctTxt = (g) => `${g >= 0 ? '+' : '−'}${Math.abs(Math.round(g * 100))}%`;
const raceNote = (r) => (!r ? '' : r.faster
  ? `<p class="tn tn-neg">${icon('warning', { size: 13 })}<b>▲</b> Interest grows faster than tax: ${esc(pctTxt(r.gi))} against ${esc(pctTxt(r.gt))} over the last half-year or so.</p>`
  : `<p class="db-ok"><small>${icon('check', { size: 12 })}Tax keeps pace with interest (${esc(pctTxt(r.gt))} against ${esc(pctTxt(r.gi))}).</small></p>`);

/** debtAdvice(m, x, sv, newRate) -> meaning of the debt level, what makes a new bond dear, and the levers. */
export function debtAdvice(m, x, sv, newRate) {
  if (!ok(x) && sv.s == null) return '';
  const entry = m.get(`explain:bond:${m.meId}`);
  const why = [];
  for (const l of entry?.lines ?? []) {
    if (!PREM_WORDS[l.key] || !ok(l.value) || l.value <= 0.0005) continue;
    why.push(`<span class="chg-dn">+${(l.value * 100).toFixed(1)} points</span> on a new bond: ${esc(PREM_WORDS[l.key])}.`);
  }
  if (sv.s != null) why.push(`Interest takes ${Math.round(sv.s * 100)}% of revenue${sv.k === 'neg' ? ' (over 40%: lenders fear a default)' : sv.k === 'warn' ? ' (over 25%)' : ''}.`);
  const tone = (ok(x) && x >= 0.8) || sv.k === 'neg' ? 'neg' : (ok(x) && x >= 0.5) || sv.k === 'warn' ? 'warn' : 'pos';
  let title, meaning, todo;
  if (tone === 'pos') {
    title = `Debt is light${ok(x) ? ` (${x.toFixed(2)} × yearly output)` : ''}`;
    meaning = `You can borrow${ok(newRate) ? ` at about ${(newRate * 100).toFixed(1)}% a year` : ''}. Borrowing pays when the money builds something that earns more than that.`;
    todo = [jumpBtn('borrow', 'Issue bonds', 'scroll'), tabBtn('invest', 'Open Investment: government construction', 'building'), openBtn('planner', { type: 'railway', plan: true }, 'Build a railway', 'rail')];
  } else {
    title = tone === 'neg' ? 'Debt is dangerous' : 'Debt is getting heavy';
    // night 3: say what set the tone: the debt level, or the interest's share of revenue (debt 0.26 x output read "dangerous")
    const bySvc = !(ok(x) && x >= (tone === 'neg' ? 0.8 : 0.5)) && sv.s != null;
    meaning = bySvc
      ? `Interest takes ${Math.round(sv.s * 100)}% of revenue${ok(x) ? `, though debt is only ${x.toFixed(2)} × yearly output` : ''}. Over 40% lenders fear a default. Raise revenue or cut the debt the interest is paid on.`
      : `${ok(x) ? `Debt is ${x.toFixed(2)} × yearly output. ` : ''}Above 0.5 every new bond costs more; at 0.8 a tax crisis can come. Pay down debt, or grow output faster than the debt.`;
    todo = [tabBtn('budget', 'Open Budget to close the gap', 'treasury'), jumpBtn('borrow', 'Repay a bond early', 'coin'), tabBtn('central', 'Open credit tools', 'gauge'), tabBtn('invest', 'Open Investment to grow output', 'building')];
  }
  if (!entry) why.push(`${icon('timer', { size: 13 })}Working out the bond rate…`);
  return adviceHtml({ tone, title, meaning: esc(meaning), why, todo });
}

/**
 * interestBarsHtml(interest, revenue, sv) -> bible s.9.2 "Interest against tax": two bars on one scale (night 3).
 * Interest is --neg over 40% of revenue, --warn over 25%.
 */
export function interestBarsHtml(interest, revenue, sv = {}, race = null) {
  if (!ok(interest) || !ok(revenue) || !(Math.max(interest, revenue) > 0)) return '';
  const top = Math.max(interest, revenue), w = (v) => Math.max(1, Math.round(100 * v / top));
  // bible s.9.2: the interest bar is --neg with ▲ only when interest grows faster than tax (race known); before a
  // half-year is held, the share of revenue (sv) colours it as before
  const k = race ? (race.faster ? 'neg' : 'info') : sv.k === 'neg' ? 'neg' : sv.k === 'warn' ? 'warn' : 'info';
  const bar = (label, ic, v, cls) => `<div class="db-bar"><span class="db-bl">${icon(ic, { size: 13 })}${esc(label)}</span><span class="db-bt"><span class="db-bf ${cls}" style="width:${w(v)}%"></span></span><b>${esc(fmtMoney(v))}</b></div>`;
  return `<div class="db-bars" role="img" aria-label="interest ${esc(fmtMoney(interest))} a year against revenue ${esc(fmtMoney(revenue))}">${bar('Interest', 'coin', interest, k)}${bar('Tax revenue', 'tax', revenue, 'pos')}</div>`;
}

function holderText(m, b) {
  if (b.holderType === 'bank') return b.holder === m.me ? `${icon('bank')}our banks` : `${icon('bank')}banks of ${esc(m.nName(b.holder))}`;
  if (b.holderType === 'foreign') return `${icon('flag')}foreign holders`;
  if (b.holderType === 'owners') return `${icon('coin')}owners`;
  return `${icon('info')}${esc(b.holderType ?? '?')}`;
}

function bondRows(m, list) {
  return list.map((b) => ({ key: String(b.id), cells: {
    kind: `${icon('scroll')}${esc(BOND_KINDS.find(([k]) => k === b.kind)?.[1] ?? b.kind)}${b.issuer !== m.me ? ` <small>${esc(m.nName(b.issuer))}</small>` : ''}`,
    face: value(b.face, 'money'),
    rate: value(b.rate, 'pct', { icon: 'coin' }),
    start: `<span class="count">${icon('calendar')}week ${esc(b.start)}</span>`,
    term: b.kind === 'perpetual' || !ok(b.term) ? `<span class="count">${icon('timer')}no end</span>` : value(b.term / 52, 'qty', { icon: 'timer', word: 'years' }),
    holder: holderText(m, b) } }));
}

/**
 * crowding(bonds, week) -> { owners, total, byHolder } over our bonds issued in the last 52 weeks and still out (bible
 * s.9.2 explain "bond buyers pulled £120k out of building this year": the owners' pool pays for those bonds out of the
 * cash it would build with, core/finance/bonds.js step 2).
 */
export function crowding(bonds, week) {
  const byHolder = { bank: 0, owners: 0, foreign: 0, other: 0 };
  // night 3: the start-of-game bonds (purpose 'start', createWorld) were not bought this year: not crowding out
  for (const b of bonds) if (week - b.start < 52 && b.face > 0 && b.purpose !== 'start') byHolder[b.holderType in byHolder ? b.holderType : 'other'] += b.face;
  const total = byHolder.bank + byHolder.owners + byHolder.foreign + byHolder.other;
  return { owners: byHolder.owners, total, byHolder };
}

function crowdHtml(m, own) {
  if (!Number.isFinite(m.week)) return '';
  const c = crowding(own, m.week);
  if (!(c.total > 0)) return noteHtml('crane', 'No new bonds in the last year: nothing pulled out of building.');
  const parts = [['bank', 'our banks'], ['owners', "investment pool"], ['foreign', 'abroad']].filter(([k]) => c.byHolder[k] > 0)
    .map(([k, w]) => `${w} ${fmtMoney(c.byHolder[k])}`).join(' · ');
  return noteHtml('crane', `New bonds this year ${fmtMoney(c.total)} (${parts}). `
    + (c.owners > 0 ? `Bond buyers pulled ${fmtMoney(c.owners)} out of building this year: the investment pool paid it from the cash it builds with.` : 'None came from the investment pool, so building was not crowded out.'));
}

/**
 * spellHtml(m) -> the default-spell banner (night 3: the spell was shown nowhere, so an issue read "Accepted" and sold
 * nothing): in a spell no bond sells and spending is capped at revenue; it ends at a month end once debt is at most 0.9 x
 * the credit limit and the treasury is not overdrawn. Out of a spell: the room left under the credit limit.
 */
export function spellHtml(m) {
  const sp = m.v('spell'), lim = m.v('creditLimit'), d = m.v('debt'), t = m.v('treasury');
  if (!ok(sp)) return '';
  if (sp === 1) {
    const since = m.v('spellWeek'), wk = ok(since) && since >= 0 && Number.isFinite(m.week) ? m.week - since : null;
    const need = [ok(lim) && ok(d) && d > 0.9 * lim ? `debt down to ${fmtMoney(0.9 * lim)} (now ${fmtMoney(d)})` : null, ok(t) && t < 0 ? `the treasury out of overdraft (now ${fmtMoney(t)})` : null].filter(Boolean);
    return `<div class="db-spell">${icon('cracked-coin')}<b>In a default spell${wk != null ? ` for ${wk} week${wk === 1 ? '' : 's'}` : ''}.</b> No bond sells and spending is held to revenue. It ends at a month end with ${need.length ? need.join(' and ') : 'the next month end'}.</div>`;
  }
  if (ok(lim) && Number.isFinite(lim) && ok(d)) return noteHtml('scroll', `Credit limit ${fmtMoney(lim)}: room for ${fmtMoney(Math.max(0, lim - d))} more of bonds. Unsold at the limit opens a default spell.`);
  return '';
}

/** barHtml(frac, tone, text, title) -> V3's long gauge: a gold label plate, a fill and the figure on the right. */
export function barHtml(label, frac, text, { tone = 'gold', title = '' } = {}) {
  const f = ok(frac) ? Math.max(0, Math.min(1, frac)) : 0;
  return `<div class="as-bar" title="${esc(title)}"><span class="as-bl">${esc(label)}</span><span class="as-bt"><i class="as-bf as-${esc(tone)}" style="width:${(f * 100).toFixed(1)}%"></i></span><span class="as-bv">${text}</span></div>`;
}

/**
 * assetsHtml(m) -> the top of the tab as Victoria 3's Assets: Treasury (the reserves bar, then our cash band and outlook),
 * Investment Pool (owners' cash that builds private sites, with its change), Loans (a default plate while in one, the rate
 * of a new bond and the credit limit, the principal, the credit left).
 */
export function assetsHtml(m) {
  const T = m.v('treasury'), ser = m.get(`series:treasury:${m.me}`)?.values?.[0];
  const before = ser && ser.length >= 2 ? ser[ser.length - 2] : null;
  const spend = m.row('spendWeek', m.me, LINES.length), tSpend = spend ? spend.reduce((s, x) => s + x, 0) : null;
  const cb = cashBand(T, tSpend, factorOf(m).f), hi = ok(tSpend) && tSpend > 0 ? cb.hi * tSpend : null;
  const chg = (a, b) => (ok(a) && ok(b) ? ` (${v3Money(a - b, 1)})` : '');
  const tTone = !ok(T) ? 'gold' : T < 0 ? 'neg' : cb.k === 'low' ? 'warn' : 'gold';
  const treas = ok(T) ? barHtml('Reserves:', hi ? T / hi : (T > 0 ? 1 : 0), `${v3Money(T)}${chg(T, before)}`, { tone: tTone,
    title: `Cash in the treasury. The bar is full at the top of the cash band (${Math.round(cb.hi)} weeks of spending)${ok(cb.weeks) ? `; now ${spanText(cb.weeks)}` : ''}.` }) : notYet();
  const pool = m.v('ownersCash'), pser = m.get(`series:ownersCash:${m.me}`)?.values?.[0];
  const pBefore = pser && pser.length >= 2 ? pser[pser.length - 2] : null;
  const poolHtml = `<div class="as-row" title="Owners' cash waiting to be invested: it pays for the private building sites."><span class="as-k">Investment Pool:</span><span class="as-v">${ok(pool) ? `${v3Money(pool)}${chg(pool, pBefore)}` : notYet()}</span></div>`;
  const d = m.v('debt'), lim = m.v('creditLimit'), br = m.v('bankRate'), prem = m.v('premium');
  const rate = ok(br) && ok(prem) ? br + prem : null, left = ok(lim) && ok(d) ? lim - d : null;
  const kv = (k, v, t = '') => `<span class="as-kv" title="${esc(t)}"><span class="as-k">${esc(k)}</span> <b>${v}</b></span>`;
  const spell = m.v('spell') === 1 ? `<div class="as-plate neg" title="No bond sells and spending is capped at revenue until the debt is back under the credit limit.">In default</div>` : '';
  const loans = spell + `<div class="as-loan">${kv('Interest Rate:', ok(rate) ? esc(fmtPct(rate, 1)) : '—', 'Rate a new bond would pay: the bank rate plus the risk premium')}${kv('Credit:', ok(lim) ? esc(fmtMoney(lim).replace(/^£/, '')) : '—', 'Credit limit: no bond sells above it')}</div>`
    + `<div class="as-row dark"><span class="as-k">Principal:</span><span class="as-v">${ok(d) ? v3Money(d) : notYet()}</span></div>`
    + `<div class="as-row" title="Credit limit less the bonds outstanding: what you can still borrow"><span class="as-k">Remaining Credit:</span><span class="as-v">${ok(left) ? `${v3Money(Math.max(0, left))} / ${esc(fmtMoney(lim).replace(/^£/, ''))}` : notYet()}</span></div>`;
  return cardHtml('Treasury', 'treasury', treas + treasuryRows(m), 'v3b as', { key: 'AsTreasury' })
    + cardHtml('Investment Pool', 'coin', poolHtml, 'v3b as', { key: 'AsPool' })
    + cardHtml('Loans', 'scroll', loans + `<div class="as-do">${jumpBtn('borrow', 'Issue or repay bonds', 'scroll')}</div>`, 'v3b as', { key: 'AsLoans' });
}

export function html(m) {
  const nid = m.meId;
  const d = m.v('debt'), out = m.v('outputYear');
  const x = debtRatio(d, out);
  const ser0 = m.get(`series:debtRatio:${m.me}`), all = ser0?.values?.[0] ?? null;
  // V3WAY-17DEC s.3: yearly output is 52 x a 13-week average from the first week (no ramp), so the first weeks need no skip.
  const ser = all ?? null;
  const held = ser && ser.length >= 4 ? ser.length : 0;
  const x0 = held ? ser.find((v) => ok(v)) ?? null : null;
  const sv = serviceShare(m.v('serviceYear'), m.v('revenueYear'));
  const br = m.v('bankRate'), prem = m.v('premium');
  const newRate = ok(br) && ok(prem) ? br + prem : undefined;

  const gauge = cardHtml('Debt against yearly output', 'treasury', kvHtml([
    ['treasury', 'Debt ÷ yearly output', gaugeHtml(m, x, x0, held)],
    ['scroll', 'Bonds outstanding', value(d, 'money', { explain: `debt:${nid}` })],
    ['gdp', 'Yearly output', value(out, 'money')],
  ]) + noteHtml('info', 'Above 0.5 new bonds get dearer (1 point per 0.1); at 0.8 a tax crisis can come.'));

  const service = cardHtml('Paying for the debt', 'coin', kvHtml([
    ['coin', 'Interest a year', value(m.v('serviceYear'), 'money')],
    ['tax', 'Revenue a year', value(m.v('revenueYear'), 'money')],
    ['warning', 'Share of revenue', serviceHtml(sv)],
    ['scroll', 'Rate of a new bond', value(newRate, 'pct', { icon: 'coin', explain: `bond:${nid}` })],
  ]) + interestBarsHtml(m.v('serviceYear'), m.v('revenueYear'), sv, raceOf(m)) + raceNote(raceOf(m)));

  const bonds = m.month?.bonds;
  const cols = [{ key: 'kind', sort: true, label: 'Bond' }, { key: 'face', sort: true, label: 'Face', num: true, icon: 'coin' }, { key: 'rate', sort: true, label: 'Rate', num: true },
    { key: 'start', sort: true, label: 'Issued', num: true }, { key: 'term', sort: true, label: 'Term', num: true }, { key: 'holder', sort: true, label: 'Held by' }];
  let bondsHtml;
  if (!Array.isArray(bonds)) bondsHtml = notYet();
  else {
    const own = bonds.filter((b) => b.issuer === m.me).sort((a, b) => b.face - a.face || a.id - b.id);
    const theirs = bonds.filter((b) => b.issuer !== m.me).sort((a, b) => b.face - a.face || a.id - b.id);
    bondsHtml = `<div class="tblwrap">${table({ sortId: 'bonds-own', cols, rows: bondRows(m, own.slice(0, 40)), empty: 'No bonds out', caption: own.length > 40 ? `40 largest of ${own.length}` : null })}</div>`
      + (theirs.length ? `<h3 style="margin-top:12px">${icon('bank')}Other nations' bonds held by our banks</h3><div class="tblwrap">${table({ sortId: 'bonds-their', cols, rows: bondRows(m, theirs.slice(0, 20)), empty: 'None' })}</div>` : '')
      + crowdHtml(m, own)
      + noteHtml('timer', 'Bond list as of the last month end.');
  }

  const fiscalOn = m.has('taxWeek');
  const issue = `<div class="tool first"><div class="nm">${icon('scroll')}Issue bonds</div><div class="ctl">`
    + `${numInput(m, 'bondFace', 1000, { min: 1, step: 100, label: 'face value' })} ${selectInput(m, 'bondKind', BOND_KINDS, '20y', 'bond kind')}`
    + `${actButton({ preview: 'bondIssue', input: 'bondFace', arg: 'amount', slot: 'bond', label: 'Show effect' })}`
    + `${actButton({ cmd: 'issue_bond', input: 'bondFace', arg: 'face', input2: 'bondKind', arg2: 'kind', slot: 'bond', label: 'Issue bonds', icon: 'scroll', disabled: !fiscalOn })}`
    + `${fiscalOn ? '' : lockChip('not yet: budget')}</div>${pvSlot('bond')}</div>`;
  const repay = `<div class="tool"><div class="nm">${icon('coin')}Repay early</div><div class="ctl">`
    + `${numInput(m, 'repayAmt', 1000, { min: 1, step: 100, label: 'amount' })}`
    + `${actButton({ cmd: 'repay_now', input: 'repayAmt', arg: 'amount', slot: 'repay', label: 'Repay at the month end', icon: 'coin', disabled: !fiscalOn })}`
    + `${fiscalOn ? '' : lockChip('not yet: budget')}</div>${pvSlot('repay')}</div>`;
  // bible s.9.2 repayment pace: 0-3% of the debt a month in good years (set_repay { pace }); preview = the year the
  // debt would be cleared at that pace with no new borrowing (a month's repayment = pace x what is left)
  const pace = m.v('repayPace');
  const clearYear = (p) => {
    if (!(ok(d) && d > 0)) return null;
    if (!(p > 0)) return 'never (no repayment)';
    const months = Math.log(0.01) / Math.log(1 - p);   // down to 1% of today's debt
    return `about ${Math.round((m.date?.year ?? 1836) + (m.date?.month ?? 0) / 12 + months / 12)} (99% repaid, with no new bonds)`;
  };
  const paceTool = `<div class="tool"><div class="nm">${icon('timer')}Repayment pace</div><div class="ctl">`
    + `${numInput(m, 'repayPace', ok(pace) ? Math.round(pace * 1000) / 10 : 1.5, { min: 0, max: 3, step: 0.1, label: '% of the debt a month' })}%`
    + `${actButton({ cmd: 'set_repay', input: 'repayPace', arg: 'pace', scale: 0.01, slot: 'pace', label: 'Set pace', icon: 'timer', disabled: !fiscalOn || !ok(pace) })}`
    + `${fiscalOn && ok(pace) ? '' : lockChip('not yet: budget')}</div>`
    + `<span class="note">Now ${ok(pace) ? `${esc(String(Math.round(pace * 1000) / 10))}% a month` : 'n/a'}: debt cleared ${esc(clearYear(pace) ?? 'n/a')}. Paid only in good years, after keeping 13 weeks of spending.</span>${pvSlot('pace')}</div>`;
  const print = `<div class="tool"><div class="nm">${icon('coin')}Print money</div><div class="ctl">${lockChip('not yet')}<span class="note">Not available yet.</span></div></div>`;

  return `<p class="lede">${icon('info')}Government bonds: how much is owed, what it costs, and what a new loan would cost.</p>${spellHtml(m)}`
    + assetsHtml(m)
    + debtAdvice(m, x, sv, newRate)
    + `<div class="grid">${gauge}${service}</div>`
    + `<div data-anchor="borrow"></div>` + cardHtml('Borrow and repay', 'scroll', issue + repay + paceTool + print)
    + cardHtml('Bonds', 'scroll', bondsHtml);
}
