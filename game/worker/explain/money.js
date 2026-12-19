// Explain entries: money, banks, bonds, building pipeline (P9 s.5.2 rows bond, debt, conf, phase, health, crisis,
// gold, coming, project) and the money previews (s.5.3). Read-only: every number from world fields or an exported
// core helper (riskPremium / premiumOf, loanRate, lendingRoom, failureQuote, lolrNeed, bondRate).

import { line, info, ledger, idx } from './lines.js';
import { premiumOf, riskPremium, defaults30, bondRate, loanRateMult, BOND, reservesMean, creditLimit, limitOf, inSpell } from '../../core/finance/bonds.js';
import { PHASE_IDS, BANK, RATIOS, loanRate, lendingRoom, failureQuote, bankRateOf, reservesValue, lendBook, profitSurprise, normalCapital } from '../../core/finance/banks.js';
import { HOOKS } from '../../core/hooks.js';
import { priceLevel, gdpGrowth } from '../../core/stats/gdp.js';
import { lendGrowth, lolrNeed, capitalRatio, CB } from '../../core/finance/centralbank.js';
import { INVEST } from '../../core/finance/investment.js';
import { healthOf } from '../snapshot.js';

const PART_LABEL = { base: 'Base', debt_level: 'Debt level (against revenue)', past_default: 'Past defaults',
  low_conf: 'Low confidence', standard: 'Monetary standard', politics: 'Politics (exchange approval)',
  debt_step: 'Debt step (1 point per 0.1 × output above the credit limit: 0.5 × output + building reserves)' };
const PART_ICON = { base: 'coin', debt_level: 'treasury', past_default: 'broken-bank', low_conf: 'gauge', standard: 'gold', politics: 'ig', debt_step: 'warning' };

const needFin = (w) => { if (!w.fin || !w.banks) throw new Error('explain: finance is off in this game'); };
const nationOf = (t, x) => idx(t, 'nations', x);

function bond(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  needFin(w);
  const rate = bankRateOf(w, n), prem = w.nations.premium[n];
  const p = premiumOf(w, n);
  const parts = [line('bank_rate', w.central?.on?.[n] ? 'Bank rate' : 'Continent rate', 'bank', rate, { link: `conf:${t.nations.rows[n].id}` })];
  for (const k of Object.keys(p.parts)) parts.push(line(k, PART_LABEL[k] ?? k, PART_ICON[k] ?? 'coin', p.parts[k]));
  const mult = loanRateMult(w, n);
  if (mult !== 1) parts.push(line('law', `Economic System law: loan interest ${mult < 1 ? '−' : '+'}${Math.round(Math.abs(1 - mult) * 100)}%`, 'scroll', (rate + prem) * (mult - 1)));
  // residual: the stored premium is refreshed at month ends; between refreshes it differs from today's parts (0 at a month end)
  const lines = ledger(bondRate(rate, prem, mult), parts, { key: 'since_refresh', label: 'Change since the month-end refresh', icon: 'timer' });
  return { id, title: `Rate of a new bond: ${t.nations.rows[n].name ?? t.nations.rows[n].id}`, icon: 'scroll', unit: 'pct', value: bondRate(rate, prem, mult), sum: true,
    lines, links: [`debt:${t.nations.rows[n].id}`] };
}

function debt(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  const N = w.nations, d = N.debt?.[n] ?? 0, out = N.outputYear?.[n] ?? 0;
  const x = out > 0 ? d / out : null;
  // P10 owner Q4: bonds get dearer above the credit limit = 0.5 x output + the nation's building reserves (their
  // 52-week mean, owner answer M6 of 16 Dec 2026); since answer K (a) no bond sells past it
  const R = reservesMean(w, n), lo = out > 0 ? creditLimit(out, R) / out : BOND.CEILING;
  return { id, title: `Debt against output: ${t.nations.rows[n].name ?? t.nations.rows[n].id}`, icon: 'treasury', unit: 'ratio', value: x, sum: false,
    lines: [info('debt', 'Debt (bonds outstanding)', 'scroll', d, { unit: 'money' }), info('output', '÷ yearly output', 'gdp', out, { unit: 'money' }),
      info('reserves', 'Building reserves, mean of a year (raise the credit limit)', 'coin', R, { unit: 'money' })],
    bandBar: { lo, hi: Math.max(lo, BOND.CRISIS), at: x }, spark: { field: 'debtRatio', axis: 'N', index: n },
    hint: x == null ? 'No output recorded yet.' : x >= BOND.CRISIS ? 'Tax crisis risk.' : x >= lo ? 'Bonds get dearer.' : undefined,
    links: [`bond:${t.nations.rows[n].id}`] };
}

/** latestBank(env, n) -> newest 'bank' phase/panic record for nation n from the reason ring (or null). */
function latestBank(env, n) {
  return env.hist?.reasons({ kinds: ['bank'], acts: ['phase', 'panic', 'calm'], actor: { id: n }, limit: 1 })?.[0] ?? null;
}

function conf(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  needFin(w);
  const B = w.banks, rec = latestBank(env, n);
  const lines = [info('conf', 'Confidence', 'gauge', B.conf[n]), info('target', 'Where it is heading (target)', 'gauge', B.confTarget[n])];
  // the parts of the target (core confidenceTarget, before the 0-100 clamp): start, bank profits against the
  // 3-year trend, bad loans of 12 months against normal capital, politics (moods, unrest)
  try {
    const sur = profitSurprise(B.profitRing.subarray(n * 36, n * 36 + 36));
    const nc = normalCapital(B.capital[n], lendBook(B, n));
    const pol = HOOKS.confAdd(w, n) || 0;
    lines.push(info('part_start', 'Target: starting level', 'gauge', BANK.CONF_START));
    lines.push(info('part_profit', 'Target: bank profits against their trend', 'coin', 100 * sur));
    lines.push(info('part_loss', 'Target: bad loans of the last 12 months', 'broken-bank', -BANK.LOSS_WEIGHT * (B.loss12[n] ?? 0) / Math.max(nc, 1)));
    lines.push(info('part_politics', 'Target: politics (approvals, turmoil)', 'ig', pol));
  } catch { /* finance tables of an older save: the parts are left out */ }
  for (const b of rec?.because ?? []) lines.push(info(b.factor, b.factor.replace(/_/g, ' '), 'info', b.value));
  lines.push(info('bank_rate', 'Bank rate', 'bank', bankRateOf(w, n), { unit: 'pct' }));
  if (w.central?.rateRule) lines.push(info('rule', 'Rule of thumb', 'bank', w.central.rateRule[n], { unit: 'pct' }));
  if (!B.panic[n]) lines.push(info('floor', 'Floor outside a Panic', 'gauge', BANK.CONF_FLOOR));
  // night 3 (bible s.2 credit gauge: "time since last panic"): the continent crisis record's panic week for this nation
  { const pw = w.continent?.crisis?.panicWeek?.[n];
    lines.push(Number.isFinite(pw) && pw >= 0 && pw <= w.week ? info('since_panic', 'Weeks since its last Panic', 'timer', w.week - pw, { unit: 'weeks' })
      : info('since_panic', 'No Panic since the game began', 'timer', null, { word: true })); }
  return { id, title: `Credit confidence: ${t.nations.rows[n].name ?? t.nations.rows[n].id}`, icon: 'gauge', unit: 'qty', value: B.conf[n], sum: false, lines,
    spark: { field: 'conf', axis: 'N', index: n }, links: [`phase:${t.nations.rows[n].id}`], fromRecord: rec ? rec.week : null,
    hint: 'It moves toward the target each week. Bank profits above their trend raise the target; bad loans, unhappy groups and turmoil lower it. Below 40 and not rising means Depression.' };
}

function phase(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  needFin(w);
  const B = w.banks, ph = PHASE_IDS[B.phase[n]] ?? '?', g = w.central ? lendGrowth(w, n) : null;
  return { id, title: `Credit phase: ${t.nations.rows[n].name ?? t.nations.rows[n].id}`, icon: `ph-${ph}`, unit: 'word', value: ph, sum: false,
    lines: [info('rule', 'Panic while losses are high; Depression while confidence < 40 and not rising; Overheating when lending grows > 15% a year; Recovery after a Depression while growth < 5%; Expansion 5–15%', 'info', null, { word: true }),
      info('conf', 'Confidence', 'gauge', B.conf[n]), info('growth', 'Lending growth over 12 months', 'trend', g, { unit: 'pct' })],
    links: [`conf:${t.nations.rows[n].id}`],
    hint: ph === 'overheating' ? 'Ends when lending grows less than 15% a year.' : ph === 'depression' ? 'Ends when confidence is back above 40 or rising.' : ph === 'panic' ? 'Lasts while bad loans stay high against normal capital.' : 'Lending growth above 15% a year turns it to Overheating; confidence below 40 and falling turns it to Depression.' };
}

function health(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  needFin(w);
  const h = healthOf(w, n), B = w.banks;
  return { id, title: `Banks of ${t.nations.rows[n].name ?? t.nations.rows[n].id}`, icon: 'bank', unit: 'word', value: h.health, sum: false,
    lines: [info('capital', 'Capital', 'bank', B.capital[n], { unit: 'money' }), info('ratio', '÷ loans (yardstick 8%)', 'bank', h.capitalRatio, { unit: 'pct' }),
      info('min', 'Minimum: 1.6% of deposits', 'bank', h.minCapital, { unit: 'money' }), info('bad', 'Bad loans, 12 months', 'broken-bank', h.badLoans12, { unit: 'money' })],
    cracks: h.cracks, links: [`conf:${t.nations.rows[n].id}`] };
}

function crisis(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]), card = args[1];
  needFin(w);
  const B = w.banks;
  if (card === 'fail' || card === 'bailout') {
    const rescue = card === 'bailout', q = failureQuote(w, n, rescue);
    const lines = [
      info('recap', 'Private owners pay', 'coin', q.recap, { unit: 'money' }),
      info('rescue', 'Treasury bailout', 'treasury', q.rescued, { unit: 'money' }),
      info('loss', 'Treasury deposits lost', 'broken-bank', q.treasuryLoss, { unit: 'money' }),
      info('cut', 'All deposit losses', 'coin', q.cut, { unit: 'money' }),
      info('share', 'Share lost per holder', 'coin', q.share, { unit: 'pct' }),
    ];
    if (w.week < B.noFailUntil?.[n]) lines.push(info('protected', 'Weeks until another failure is possible', 'timer', B.noFailUntil[n] - w.week, { unit: 'qty' }));
    if (q.shortfall > 0) lines.push(info('gap', 'Capital still needed', 'warning', q.shortfall, { unit: 'money' }));
    return { id, title: rescue ? 'Bail the banks out' : 'Let the banks fail', icon: rescue ? 'treasury' : 'broken-bank',
      unit: 'money', value: q.rescued + q.treasuryLoss, sum: false, lines };
  }
  if (card === 'lend') {
    const law = w.nations.banking[n], r = RATIOS[law];
    const need = lolrNeed({ reserves: reservesValue(w, n), deposits: B.deposits[n], reserveRatio: r?.reserve, capital: B.capital[n] });
    return { id, title: 'Lend as last resort', icon: 'life-ring', unit: 'money', value: need, sum: false,
      lines: [info('need', `Reserves to ${CB.LOLR_COVER} × the requirement`, 'life-ring', need, { unit: 'money' }),
        info('held', 'Central bank gold', 'gold', w.central?.gold?.[n] ?? 0, { unit: 'money' })], links: [] };
  }
  if (card === 'suspend_gold') {
    return { id, title: 'Suspend gold payments', icon: 'gold', unit: 'money', value: reservesValue(w, n), sum: false,
      lines: [info('kept', 'Vault metal kept', 'gold', reservesValue(w, n), { unit: 'money' })], links: [] };
  }
  throw new Error(`explain crisis: unknown card "${card}" (fail, bailout, lend, suspend_gold)`);
}

function gold(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  return { id, title: `Gold: ${t.nations.rows[n].name ?? t.nations.rows[n].id}`, icon: 'gold', unit: 'money', value: w.nations.goldNet?.[n] ?? null, sum: false,
    lines: [info('net', 'Gold in from trade this week', 'gold', w.nations.goldNet?.[n] ?? null, { unit: 'money' })],
    pendingParts: true, hint: 'The 13-week metal ledger (mined, LOLR) needs a metal history: owed.', links: [] };
}

function coming(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, nG = w.dims.nGoods, g = idx(t, 'goods', args[1]);
  if (!w.invest?.pipeline) throw new Error('explain coming: finance is off in this game');
  let pipe = 0, made = 0, title;
  if (t.nations.index.has(args[0])) {
    const n = t.nations.index.get(args[0]);
    for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === n) { pipe += w.invest.pipeline[s * nG + g]; made += w.flows.made[s * nG + g]; }
    title = `Being built: ${t.goods.rows[g].name ?? t.goods.rows[g].id} in ${t.nations.rows[n].name ?? args[0]}`;
  } else {
    const s = idx(t, 'states', args[0]);
    pipe = w.invest.pipeline[s * nG + g]; made = w.flows.made[s * nG + g];
    title = `Being built: ${t.goods.rows[g].name ?? t.goods.rows[g].id} in ${t.states.rows[s]?.name ?? args[0]}`;
  }
  const v = made > 0 ? pipe / made : pipe > 0 ? -1 : 0;
  return { id, title, icon: 'crane', unit: 'pct', value: v, sum: false,
    lines: [info('pipeline', 'Output a week being built', 'crane', pipe), info('made', '÷ output a week now', `g-${t.goods.rows[g].id}`, made),
      info('mark', 'Demand growth expected over a build', 'trend', INVEST.DEMAND_GROWTH, { unit: 'pct' })],
    hint: v === -1 ? 'A new good here: none made yet.' : v > INVEST.DEMAND_GROWTH ? 'More is coming than demand is expected to grow.' : undefined, links: [] };
}

function project(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, k = Number(args[0]);
  const site = w.sites?.find((x) => x.id === k) ?? w.sites?.[k];
  if (!site) throw new Error(`explain project: unknown site ${args[0]}`);
  const sid = t.states.rows[site.state]?.id;
  // night 3: narrowed by type (queries return at most 200 records; an older site's decision fell off an unfiltered list)
  const rec = env.hist?.reasons({ kinds: ['invest'], acts: ['build'], target: { id: site.type }, limit: 200 })
    ?.find((r) => r.where?.state === sid && r.target?.id === site.type) ?? null;
  const lines = (rec?.because ?? []).map((b) => info(b.factor, b.factor.replace(/_/g, ' '), 'info', b.value));
  const ret = rec?.because?.find((b) => b.factor === 'expected_return')?.value ?? null;
  return { id, title: `Project: ${t.buildings?.rows?.[t.buildings.index.get(site.type)]?.name ?? site.type} in ${t.states.rows[site.state]?.name ?? sid}`, icon: 'crane', unit: 'pct', value: ret, sum: false, lines,
    // night 3: a state works site has no investors' decision; it read "older than this session" in week 26 of a new game
    hint: rec ? `From the investors' decision in week ${rec.week}.` : site.purpose === 'state' ? 'Government Construction. The treasury pays for this project as work proceeds.'
      : 'The decision record is older than this session (history is not saved).', links: [] };
}

// ---------------------------------------------------------------- previews (s.5.3: first-order exact lines)

// night 3: bible s.9.6 "investor pool size by owner group": the owners' pool (one per nation) and what it may commit
function pool(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  const cash = w.nations.ownersCash[n], pos = Math.max(0, cash);
  const mult = HOOKS.investMult(w, n);
  return { id, title: `Investment Pool: ${t.nations.rows[n].name ?? t.nations.rows[n].id}`, icon: 'money', unit: 'money', value: cash, sum: false,
    lines: [info('cash', 'Cash the owners hold', 'money', cash, { unit: 'money' }),
      info('build', mult < 1 ? `New buildings: up to ${Math.round(mult * 100)}% of it, best return first` : 'New buildings: all of it, best return first', 'crane', Math.min(1, mult) * pos, { unit: 'money' }),
      info('bonds', 'State bonds: up to 15% of it a month', 'scroll', 0.15 * pos, { unit: 'money' }),
      info('reinvest', 'Dividends reinvested last week', 'coin', w.flows.divPool?.[n] ?? 0, { unit: 'money' }),
      info('paid', "Dividends paid to the owners' households last week", 'people', w.flows.divHH?.[n] ?? 0, { unit: 'money' }),
      // their merchants trade from this pot (markets-trade.md): last week's trade lines
      info('trade_in', 'Trade: sales of landed goods last week', 'ship', w.trade?.weekIn?.[n] ?? 0, { unit: 'money' }),
      info('trade_out', 'Trade: goods, freight and duties paid last week', 'ship', w.trade?.weekOut?.[n] ?? 0, { unit: 'money' })],
    links: [],
    hint: "The reinvested share of dividends and trade sales fill it; buildings, losing buildings' cover, bonds, its income tax and trade purchases draw it down. The rest of the dividends is the owners' own income." };
}

function nb(env, nation) { const n = nationOf(env.sim.tables, nation); needFin(env.sim.world); return n; }

const PREVIEWS = {
  bankRate(env, { nation, rate }) {
    const w = env.sim.world, n = nb(env, nation), now = bankRateOf(w, n), conf = w.banks.conf[n];
    const steps = Math.ceil(Math.abs(rate - now) / CB.RATE_STEP - 1e-9);
    return { title: 'Bank rate', icon: 'bank', lines: [
      info('loan_now', 'New loan rate now', 'coin', loanRate(now, conf), { unit: 'pct' }),
      info('loan_then', 'New loan rate at the new bank rate', 'coin', loanRate(rate, conf), { unit: 'pct', dir: Math.sign(rate - now) }),
      info('weeks', 'Weeks to get there (0.5 point every 4 weeks)', 'timer', steps * CB.RATE_EVERY),
      info('note', 'Steers prices and the currency; little effect on how deep a slump goes', 'info', null, { word: true }),
      info('jobs', 'Jobs: ≈ no clear change', 'worker', null, { word: true })] };
  },
  lendingLimit(env, { nation, factor }) {
    const w = env.sim.world, t = env.sim.tables, n = nb(env, nation), B = w.banks, law = w.nations.banking[n], r = RATIOS[law];
    const base = { reserves: reservesValue(w, n), deposits: B.deposits[n], capital: B.capital[n], loans: lendBook(B, n), reserveRatio: r?.reserve, conf: B.conf[n] };
    const now = lendingRoom({ ...base, capitalRatio: capitalRatio(w, t, n) });
    const then = lendingRoom({ ...base, capitalRatio: (r?.capital ?? 0.08) * factor });
    return { title: 'Lending limit', icon: 'bank', lines: [info('room_now', 'Lending room now', 'coin', now, { unit: 'money' }),
      info('room_then', 'Lending room at the new limit', 'coin', then, { unit: 'money', dir: Math.sign(then - now) }),
      info('note', 'Fewer bank failures when the boom ends', 'info', null, { word: true })] };
  },
  bondIssue(env, { nation, amount }) {
    const w = env.sim.world, n = nb(env, nation), N = w.nations;
    // night 3: the same premium as the issue (premiumOf: no debt-to-revenue term with the budget on, plus the politics add);
    // it used riskPremium with revenue, so Yorsevholm's preview read 123% while its bonds sold at 6-9%
    const p = premiumOf(w, n, amount);
    // what would sell: none in a default spell, at most the credit limit less debt (bonds.issue, owner answer K (a))
    const lim = limitOf(w, n), spell = inSpell(w, n), room = spell ? 0 : Math.max(0, lim - N.debt[n]);
    const sells = Math.min(amount, room);
    const x = N.outputYear[n] > 0 ? (N.debt[n] + amount) / N.outputYear[n] : null;
    const x0 = N.outputYear[n] > 0 ? N.debt[n] / N.outputYear[n] : null;
    return { title: 'Bond issue', icon: 'scroll', hint: spell ? 'In a default spell: no bond sells until it ends.' : sells < amount ? `Over the credit limit: only ${Math.round(100 * sells / amount)}% of it can sell.` : undefined,
      lines: [info('rate', 'Rate of the new bond', 'coin', bondRate(bankRateOf(w, n), p.total, loanRateMult(w, n)), { unit: 'pct' }),
      info('sells', 'Can sell (credit limit less debt; buyers permitting)', 'coin', sells, { unit: 'money' }),
      info('gauge', 'Debt ÷ yearly output after', 'treasury', x, { unit: 'ratio' }),
      info('cross', x0 != null && x != null && ((x0 < BOND.CEILING && x >= BOND.CEILING) || (x0 < BOND.CRISIS && x >= BOND.CRISIS))
        ? (x >= BOND.CRISIS ? 'Crosses 0.8: tax crisis risk' : 'Crosses 0.5: bonds get dearer') : 'Crosses no mark', 'warning', null, { word: true })] };
  },
};

/** gdp:<nation> -> the top bar's output a year: 52 x the 13-week average of the week's value added (building sales less
 *  inputs; bonds.recordWeek, V3WAY-17DEC s.3); this week's value added by state as info (night 3, bible s.2). */
function gdp(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]), N = w.nations;
  const avg = N.outAvg?.[n] ?? 0, v = N.outputYear?.[n] ?? 0;
  const parts = [line('avg', 'Value added a week, averaged over 13 weeks', 'gdp', avg), line('scale', 'Times 52 weeks', 'calendar', v - avg)];
  const lines = ledger(v, parts, { key: 'rounding', label: 'rounding', icon: 'info' });
  const by = new Map();
  for (const b of w.buildings) if (w.states.nation[b.state] === n && b.acct) by.set(b.state, (by.get(b.state) ?? 0) + (b.acct.revenue - b.acct.inputs));
  const rows = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const g = gdpGrowth(w, n, priceLevel(w, t, n));
  const grow = !g ? [info('growth', 'Growth a year: shows once a quarter has passed', 'trend', NaN)] : [
    info('real', `Growth a year, prices taken out (over ${g.weeks} weeks)`, 'trend', g.real ?? NaN, { unit: 'pct' }),
    info('nominal', 'Growth a year, in money', 'money', g.nominal, { unit: 'pct' }),
    info('prices', 'Prices over the same span, a year', 'market', g.prices ?? NaN, { unit: 'pct' })];
  const extra = [...grow, ...rows.map(([s, x]) => info(`s_${t.states.rows[s].id}`, `This week in ${t.states.rows[s].name ?? t.states.rows[s].id}`, 'state', x, { unit: 'money', link: `output:${t.states.rows[s].id}` }))];
  return { id, title: `Output a year: ${t.nations.rows[n].name ?? t.nations.rows[n].id}`, icon: 'gdp', unit: 'money', value: v, sum: true,
    lines: [...lines, ...extra], extraInfo: extra.length, links: [`debt:${t.nations.rows[n].id}`], spark: { field: 'outputYear', axis: 'N', index: n },
    hint: 'Value added: what buildings sold less the goods they used up. subsistence farming and pops\' own work are not in it.' };
}

export const EXPLAIN = { gdp, bond, debt, conf, phase, health, crisis, gold, coming, project, pool };
export { PREVIEWS };
