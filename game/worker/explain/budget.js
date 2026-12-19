// Explain entries: the budget (P5-budget; specs/P9-screens.md s.5.2 last row: balance, cashband, taxrate, spend, works)
// with the treasury desk's cash band (P7 s.4.1). Read-only: numbers from world.flows.taxWeek / spendWeek, world.fiscal
// and exported helpers (fiscal effNation / capOf / avgU / liveCrews, ai spendS / dialsOf / cashBand / bandState).
//
//   balance:<n>            taxes, stamp duties and licence fees, and minting in − spending out this week (exact ledger by tax slot, levy, minting and budget line)
//   revenue:<n>            the Budget's National Revenue total: the same income lines of this week
//   outgo:<n>              the Budget's National Expenses total: the same spending lines of this week
//   mint:<n>               this week's minting: the larger of V3's 500 a state and output a year ÷ 1,000 (V3 rule, V3 money scaled to ours)
//   cashband:<n>           the treasury against the cash band 13-26 weeks of spending × the archetype factor
//   taxrate:<n>:<tax>      tax paid this week (head, land, duty, profit, income) with its rate and collection
//   spend:<n>:<line>       spending on one budget line this week with its slider level and need
//   works:<n>              the works programme: spent this week, crews wanted and running

import { line, info, ledger, idx } from './lines.js';
import { TAX, TAX_IDS, N_TAX, N_TAX_SLOTS, LINE, LINE_IDS, N_LINE, FISCAL } from '../../core/fiscal/consts.js';
import { effNation } from '../../core/fiscal/taxes.js';
import { capOf, avgU } from '../../core/fiscal/budget.js';
import { liveCrews } from '../../core/fiscal/works.js';
import { spendS } from '../../core/ai/treasury.js';
import { dialsOf } from '../../core/ai/personality.js';
import { cashBand, bandState, BAND_IDS } from '../../core/ai/score.js';
import { MINT } from '../../core/fiscal/index.js';

const TAX_LABEL = { head: 'Head tax', land: 'Land tax', duty: 'Duties', profit: 'Profit tax', income: 'Income tax', tariffs: 'Tariffs' };
export const LINE_LABEL = { admin: 'Administration', education: 'Universities and trade schools', health: 'Health', police: 'Police', subsidies: 'Subsidies',
  infra: 'Infrastructure', state_works: 'Government Construction', relief: 'Relief payments', works: 'Works programme', interest: 'Interest on bonds',
  repay: 'Debt repayment', food_guarantee: 'Food guarantees', export_subsidy: 'Subventions',
  politics: 'Politics: campaigns, patronage, press, settlements', buyout: 'Nationalisation: compensation to private owners',
  bank_rescue: 'Bank rescues', licences: 'Patent licences', embassies: 'Embassies' };
const LINE_ICON = { admin: 'scroll', education: 'book', health: 'bandage', police: 'shield', subsidies: 'coin', infra: 'rail',
  state_works: 'building', relief: 'life-ring', works: 'shovel-rail', interest: 'scroll', repay: 'scroll', food_guarantee: 'grain', export_subsidy: 'push-arrow',
  politics: 'scroll', buyout: 'building', bank_rescue: 'broken-bank', licences: 'book', embassies: 'diplomacy' };
const SLOT_IDS = [...TAX_IDS, 'tariffs'];

const needFiscal = (w) => { if (!w.fiscal || !w.flows.taxWeek) throw new Error('explain: the budget (P5) is off in this game'); };
const nationOf = (t, x) => idx(t, 'nations', x);
const nid = (t, n) => t.nations.rows[n].id;

function slotOf(list, x, what) {
  const i = /^\d+$/.test(String(x)) ? Number(x) : list.indexOf(x);
  if (!(i >= 0 && i < list.length)) throw new Error(`explain: unknown ${what} "${x}" (${list.join(', ')})`);
  return i;
}

/** balance:n -> Σ taxWeek + mintWeek − Σ spendWeek this week (the Budget screen's "taxes in − spending out"). */
function balance(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  needFiscal(w);
  const tw = w.flows.taxWeek, sw = w.flows.spendWeek, parts = [];
  let v = 0;
  for (let k = 0; k < N_TAX_SLOTS; k++) {
    const x = tw[n * N_TAX_SLOTS + k]; v += x;
    if (x !== 0) parts.push(line(`tax_${SLOT_IDS[k]}`, TAX_LABEL[SLOT_IDS[k]], k === N_TAX ? 'trade' : 'tax', x,
      k < N_TAX ? { link: `taxrate:${nid(t, n)}:${SLOT_IDS[k]}` } : {}));
  }
  const levy = w.flows.levyWeek?.[n] ?? 0;
  if (levy !== 0) { v += levy; parts.push(line('levies', 'Stamp duties and licence fees', 'scroll', levy)); }
  const mint = w.flows.mintWeek?.[n] ?? 0;
  if (mint !== 0) { v += mint; parts.push(line('mint', 'Minting', 'coin', mint, { link: `mint:${nid(t, n)}` })); }
  for (let l = 0; l < N_LINE; l++) {
    const x = sw[n * N_LINE + l]; v -= x;
    if (x !== 0) parts.push(line(`spend_${LINE_IDS[l]}`, LINE_LABEL[LINE_IDS[l]], LINE_ICON[LINE_IDS[l]], -x, { link: `spend:${nid(t, n)}:${LINE_IDS[l]}` }));
  }
  const lines = ledger(v, parts, { key: 'other', label: 'Other', icon: 'info' });
  const extra = [info('treasury', 'Cash in the treasury now', 'treasury', w.nations.treasury[n], { unit: 'money' })];
  const loss = w.flows.treasuryDepositLoss?.[n] ?? 0;
  if (loss > 0) extra.push(info('deposit_loss', 'Bank deposit loss outside spending', 'broken-bank', -loss, { unit: 'money' }));
  // A check: food guarantees and export subsidies are budget lines now (V3WAY-17DEC s.1), so flows.treasuryOut (every
  // treasury payment) should equal the booked lines. Anything left over is shown, and only when it is over 0.5% of the booked spend.
  let booked = 0;
  for (let l = 0; l < N_LINE; l++) booked += sw[n * N_LINE + l];
  const off = (w.flows.treasuryOut?.[n] ?? 0) - booked;
  if (off > 0.005 && off > 0.005 * booked) {
    extra.push(info('off_lines', 'Also paid this week, not on a budget line', 'warning', -off, { unit: 'money' }));
  }
  return { id, title: `This week's budget: ${t.nations.rows[n]?.name ?? nid(t, n)}`, icon: 'treasury', unit: 'money', value: v, sum: true,
    lines: [...lines, ...extra], extraInfo: extra.length, spark: { field: 'treasury', axis: 'N', index: n },
    hint: v < 0 ? 'Deficit: bonds are sold to cover a treasury that runs short.' : v > 0 ? 'Surplus: the treasury grows.' : undefined,
    links: [`cashband:${nid(t, n)}`, `debt:${nid(t, n)}`] };
}

/** cashband:n -> treasury vs the band lo = 13 S B, hi = 26 S B (P7 s.4.1), S = spending a week, B = archetype x temperament. */
function cashband(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  needFiscal(w);
  const cash = w.nations.treasury[n];
  let S, B, src;
  if (w.ai) { S = spendS(w, n); B = dialsOf(w, t, n).B; src = 'mean of the last 13 weeks (at least half of revenue)'; }
  else { S = 0; for (let l = 0; l < N_LINE; l++) S += w.flows.spendWeek[n * N_LINE + l]; B = 1; src = 'this week'; }
  const { lo, hi } = cashBand({ S, B });
  const st = BAND_IDS[bandState({ cash, lo, hi, S })];
  const lines = [info('weeks', 'Weeks of spending in hand', 'timer', S > 0 ? cash / S : null, { unit: 'weeks' }),
    info('spend', `Spending a week (${src})`, 'coin', S, { unit: 'money' }),
    info('factor', 'Band factor (archetype × the ruling group)', 'scales', B, { unit: 'ratio' }),
    info('lo', 'Band low: 13 weeks × factor', 'treasury', lo, { unit: 'money' }),
    info('hi', 'Band high: 26 weeks × factor', 'treasury', hi, { unit: 'money' })];
  const rec = env.hist?.reasons({ kinds: ['ai'], actor: { id: nid(t, n) }, acts: ['band', 'freeze'], limit: 1 })?.[0];
  if (rec) lines.push(info('last', `Treasury desk, wk ${rec.week}: band ${rec.target?.id ?? '?'}`, 'scroll', rec.amount ?? null, { unit: 'money' }));
  return { id, title: `Treasury: ${t.nations.rows[n]?.name ?? nid(t, n)}`, icon: 'treasury', unit: 'money', value: cash, sum: false, lines,
    bandBar: { lo, hi, at: cash }, spark: { field: 'treasury', axis: 'N', index: n },
    hint: st === 'short' || st === 'freeze' ? 'Below the band: spending is held back and bonds are sold.' : st === 'over' || st === 'surplus' ? 'Above the band: room to repay debt or cut taxes.' : 'Inside the band.',
    links: [`balance:${nid(t, n)}`, `debt:${nid(t, n)}`] };
}

/** taxrate:n:tax -> tax paid this week (flows.taxWeek) with rate, collection and the year-to-date collected share. */
function taxrate(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]), k = slotOf(TAX_IDS, args[1], 'tax');
  needFiscal(w);
  const F = w.fiscal, nG = w.dims.nGoods, v = w.flows.taxWeek[n * N_TAX_SLOTS + k], tid = TAX_IDS[k];
  const lines = [info('on', 'Switched on', 'check', F.on[n * N_TAX + k] ? 'yes' : 'no', { word: true })];
  if (k === TAX.DUTY) {
    let sum = 0, c = 0; for (let g = 0; g < nG; g++) { const d = F.duty[n * nG + g]; if (d > 0) { sum += d; c++; } }
    lines.push(info('rate', `Duty, mean over ${c} goods`, 'tax', c ? sum / c : 0, { unit: 'pct' }));
  } else if (k === TAX.INCOME) {
    ['lower', 'middle', 'upper'].forEach((b, j) => lines.push(info(`band_${b}`, `Income band ${b}`, 'tax', F.band[n * 3 + j], { unit: 'pct' })));
  } else if (k === TAX.LAND) {
    lines.push(info('rate', 'Per Peasant or Farmer worker per year', 'tax', F.rate[n * N_TAX + k], { unit: 'money' }));
  } else if (k === TAX.HEAD) {
    lines.push(info('rate', `A head a year (against a ${FISCAL.HEAD_FARMHAND_YEAR} Laborer year)`, 'tax', F.rate[n * N_TAX + k], { unit: 'money' }));
  } else {
    lines.push(info('rate', 'Rate on month profit', 'tax', F.rate[n * N_TAX + k], { unit: 'pct' }));
  }
  lines.push(info('eff', 'Collected share of what is due (offices, ramp)', 'gauge', effNation(w, n, k), { unit: 'pct' }));
  const paid = F.revTotal[n * N_TAX_SLOTS + k], due = F.baseTotal[n * N_TAX_SLOTS + k];
  lines.push(info('paid', 'Paid since the start', 'coin', paid, { unit: 'money' }), info('due', 'Due since the start', 'scroll', due, { unit: 'money' }));
  return { id, title: `${TAX_LABEL[tid]}: ${t.nations.rows[n]?.name ?? nid(t, n)}`, icon: 'tax', unit: 'money', value: v, sum: false, lines,
    hint: k === TAX.LAND ? 'Collected weekly from Peasants and Farmers. They are exempt from head tax.' : k === TAX.HEAD ? 'Peasants and Farmers are exempt.' : k === TAX.PROFIT ? 'Paid at month ends on the month\'s profit.' : 'Uncollected tax stays with the taxpayer.',
    links: [`balance:${nid(t, n)}`] };
}

/** spend:n:line -> spending this week on one line, its slider level, the law's cap and the week's need. */
function spend(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]), l = slotOf(LINE_IDS, args[1], 'budget line');
  needFiscal(w);
  const F = w.fiscal, v = w.flows.spendWeek[n * N_LINE + l], lid = LINE_IDS[l];
  const lines = [];
  if (l <= LINE.WORKS) lines.push(info('level', 'Slider level (share of need)', 'scales', F.level[n * N_LINE + l], { unit: 'pct' }),
    info('cap', 'Most the Public spending law allows', 'lock', capOf(w, n), { unit: 'pct' }));
  lines.push(info('need', 'Need this week', 'scroll', F.need[n * N_LINE + l], { unit: 'money' }),
    info('total', 'Spent on it since the start', 'coin', F.spendTotal[n * N_LINE + l], { unit: 'money' }));
  if (l === LINE.REPAY) lines.push(info('pace', 'Repayment pace (share of debt a month)', 'timer', F.pace[n], { unit: 'pct' }));
  const hint = l === LINE.RELIEF ? 'Relief = level × need; need = the law\'s share of a Laborer wage × the unemployed.'
    : l === LINE.INTEREST ? 'Coupons due on bonds: fixed (skipping them is default).'
      : l === LINE.BANK_RESCUE ? 'Cash put into a failing bank when you choose the bailout: paid at once, ahead of the sliders.'
      : l === LINE.EMBASSIES ? 'The weekly upkeep of every embassy you keep (Improve relations, Diplomacy): paid as it comes, ahead of the sliders.'
      : l === LINE.LICENCES ? 'Patent licences bought from another nation (the seller books it as income): paid at once, ahead of the sliders.'
      : l === LINE.POLITICS ? 'Law campaigns (a weekly cost while one runs), patronage, the press bureau\'s upkeep, lockout mediation and garrisons: paid as they come, ahead of the sliders.'
        : l === LINE.BUYOUT ? 'Compensation paid to private owners for nationalised building levels (Victoria 3 price by law): paid when you nationalise, ahead of the sliders.'
          : l <= LINE.HEALTH ? 'Covers the running deficit of public buildings; a level above 1 pays their staff a bonus.' : undefined;
  return { id, title: `${LINE_LABEL[lid]}: ${t.nations.rows[n]?.name ?? nid(t, n)}`, icon: LINE_ICON[lid], unit: 'money', value: v, sum: false, lines, hint,
    links: [`balance:${nid(t, n)}`, ...(l === LINE.WORKS ? [`works:${nid(t, n)}`] : []), ...(l >= LINE.INTEREST ? [`debt:${nid(t, n)}`] : [])] };
}

/** works:n -> works spending this week (spendWeek[WORKS]); crews wanted (fiscal.jobs) vs running (liveCrews); the switch rule. */
function works(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  needFiscal(w);
  const F = w.fiscal, v = w.flows.spendWeek[n * N_LINE + LINE.WORKS];
  let want = 0, live = 0, sites = 0;
  for (let s = 0; s < w.dims.nStates; s++) {
    if (w.states.nation[s] !== n) continue;
    want += F.jobs[s];
    const c = liveCrews(w, s); live += c.crews; sites += c.count;
  }
  const lines = [info('on', 'Programme on', 'shovel-rail', F.works[n] ? 'yes' : 'no', { word: true }),
    info('avg3', 'Unemployed, mean of the last 3 months', 'worker', avgU(w, n, 3), { unit: 'pct' }),
    info('rule', `Advised on above ${Math.round(FISCAL.WORKS_ON * 100)}%, off below ${(FISCAL.WORKS_OFF * 100).toFixed(1)}%`, 'info', null, { word: true }),
    info('want', 'Construction workers wanted (ramped 25% a month)', 'hard-hat', want, { unit: 'qty' }),
    info('live', `Construction workers at work on ${sites} sites`, 'crane', live, { unit: 'qty' }),
    info('issued', 'Works bonds sold since the start', 'scroll', F.worksIssued[n], { unit: 'money' }),
    info('paid', 'Paid to works sites since the start', 'coin', F.worksPaid[n], { unit: 'money' })];
  return { id, title: `Works programme: ${t.nations.rows[n]?.name ?? nid(t, n)}`, icon: 'shovel-rail', unit: 'money', value: v, sum: false, lines,
    hint: 'Paid at month ends from 20-year bonds; construction workers are hired from the unemployed.', links: [`jobless:${nid(t, n)}`, `balance:${nid(t, n)}`] };
}

/** mint:n -> this week's minting (flows.mintWeek): the larger of MINT.PER_STATE a state and output a year ÷ MINT.GDP_DIVISOR
 *  (at most MINT.GDP_CAP), new money without metal into the treasury (core/fiscal/index.js mintWeekly). */
function mint(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  needFiscal(w);
  let states = 0;
  for (let s = 0; s < w.states.nation.length; s++) if (w.states.nation[s] === n) states++;
  const floor = states * MINT.PER_STATE, out = Math.max(0, w.nations.outputYear?.[n] ?? 0);
  const share = Math.min(MINT.GDP_CAP, out / MINT.GDP_DIVISOR), v = w.flows.mintWeek?.[n] ?? 0;
  const useShare = share > floor;
  const lines = [line(useShare ? 'share' : 'floor', useShare ? 'Output a year ÷ 1,000 (larger than the floor)' : `${states} states × £${MINT.PER_STATE}`, useShare ? 'gdp' : 'state', v)];
  const extra = [
    info('floor', `Floor: ${states} states × £${MINT.PER_STATE} a week`, 'state', floor, { unit: 'money' }),
    info('share', `Output share: £${Math.round(out).toLocaleString('en-GB')} a year ÷ ${MINT.GDP_DIVISOR.toLocaleString('en-GB')}${share >= MINT.GDP_CAP ? ' (capped)' : ''}`, 'gdp', share, { unit: 'money', link: `gdp:${nid(t, n)}` }),
  ];
  return { id, title: `Minting this week: ${t.nations.rows[n]?.name ?? nid(t, n)}`, icon: 'coin', unit: 'money', value: v, sum: true,
    lines: [...lines, ...extra], extraInfo: extra.length,
    hint: 'New money the treasury issues each week (no gold behind it): whichever is larger, the floor per state or the output share. It grows with the economy.',
    links: [`balance:${nid(t, n)}`] };
}

/** revenue:n -> the Budget's National Revenue total: taxes by slot, stamp duties and licence fees, minting (this week). */
function revenue(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  needFiscal(w);
  const tw = w.flows.taxWeek, parts = [];
  let v = 0;
  for (let k = 0; k < N_TAX_SLOTS; k++) {
    const x = tw[n * N_TAX_SLOTS + k]; v += x;
    if (x !== 0) parts.push(line(`tax_${SLOT_IDS[k]}`, TAX_LABEL[SLOT_IDS[k]], k === N_TAX ? 'trade' : 'tax', x, k < N_TAX ? { link: `taxrate:${nid(t, n)}:${SLOT_IDS[k]}` } : {}));
  }
  const levy = w.flows.levyWeek?.[n] ?? 0, mint = w.flows.mintWeek?.[n] ?? 0;
  if (levy !== 0) { v += levy; parts.push(line('levies', 'Stamp duties and licence fees', 'scroll', levy)); }
  if (mint !== 0) { v += mint; parts.push(line('mint', 'Minting', 'coin', mint, { link: `mint:${nid(t, n)}` })); }
  return { id, title: `Revenue this week: ${t.nations.rows[n]?.name ?? nid(t, n)}`, icon: 'tax', unit: 'money', value: v, sum: true,
    lines: ledger(v, parts, { key: 'other', label: 'Other', icon: 'info' }), links: [`balance:${nid(t, n)}`] };
}

/** outgo:n -> the Budget's National Expenses total: every budget line this week. */
function outgo(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  needFiscal(w);
  const sw = w.flows.spendWeek, parts = [];
  let v = 0;
  for (let l = 0; l < N_LINE; l++) {
    const x = sw[n * N_LINE + l]; v += x;
    if (x !== 0) parts.push(line(`spend_${LINE_IDS[l]}`, LINE_LABEL[LINE_IDS[l]], LINE_ICON[LINE_IDS[l]], x, { link: `spend:${nid(t, n)}:${LINE_IDS[l]}` }));
  }
  return { id, title: `Spending this week: ${t.nations.rows[n]?.name ?? nid(t, n)}`, icon: 'coin', unit: 'money', value: v, sum: true,
    lines: ledger(v, parts, { key: 'other', label: 'Other', icon: 'info' }), links: [`balance:${nid(t, n)}`] };
}

export const EXPLAIN = { balance, cashband, taxrate, spend, works, mint, revenue, outgo };
