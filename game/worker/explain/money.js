// Explain entries: money, banks, bonds, building pipeline (P9 s.5.2 rows bond, debt, conf, phase, health, crisis,
// gold, coming, project) and the money previews (s.5.3). Read-only: every number from world fields or an exported
// core helper (riskPremium / premiumOf, loanRate, lendingRoom, failureCut, lolrNeed, bondRate).

import { line, info, ledger, idx } from './lines.js';
import { premiumOf, riskPremium, defaults30, bondRate, BOND, reservesMean, creditLimit } from '../../core/finance/bonds.js';
import { PHASE_IDS, BANK, RATIOS, loanRate, lendingRoom, failureCut, bankRateOf, reservesValue, lendBook } from '../../core/finance/banks.js';
import { lendGrowth, lolrNeed, capitalRatio, CB } from '../../core/finance/centralbank.js';
import { INVEST } from '../../core/finance/investment.js';
import { healthOf } from '../snapshot.js';

const PART_LABEL = { base: 'Base', debt_level: 'Debt level (against revenue)', past_default: 'Past defaults',
  low_conf: 'Low confidence', standard: 'Monetary standard', politics: 'Politics (exchange mood)',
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
  // residual: the stored premium is refreshed at month ends; between refreshes it differs from today's parts (0 at a month end)
  const lines = ledger(bondRate(rate, prem), parts, { key: 'since_refresh', label: 'Change since the month-end refresh', icon: 'timer' });
  return { id, title: `Rate of a new bond: ${t.nations.rows[n].id}`, icon: 'scroll', unit: 'pct', value: bondRate(rate, prem), sum: true,
    lines, links: [`debt:${t.nations.rows[n].id}`] };
}

function debt(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  const N = w.nations, d = N.debt?.[n] ?? 0, out = N.outputYear?.[n] ?? 0;
  const x = out > 0 ? d / out : null;
  // P10 owner Q4: bonds get dearer above the credit limit = 0.5 x output + the nation's building reserves (their
  // 52-week mean, owner answer M6 of 16 Dec 2026); since answer K (a) no bond sells past it
  const R = reservesMean(w, n), lo = out > 0 ? creditLimit(out, R) / out : BOND.CEILING;
  return { id, title: `Debt against output: ${t.nations.rows[n].id}`, icon: 'treasury', unit: 'ratio', value: x, sum: false,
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
  for (const b of rec?.because ?? []) lines.push(info(b.factor, b.factor.replace(/_/g, ' '), 'info', b.value));
  lines.push(info('bank_rate', 'Bank rate', 'bank', bankRateOf(w, n), { unit: 'pct' }));
  if (w.central?.rateRule) lines.push(info('rule', 'Rule of thumb', 'bank', w.central.rateRule[n], { unit: 'pct' }));
  if (!B.panic[n]) lines.push(info('floor', 'Floor outside a Panic', 'gauge', BANK.CONF_FLOOR));
  return { id, title: `Credit confidence: ${t.nations.rows[n].id}`, icon: 'gauge', unit: 'qty', value: B.conf[n], sum: false, lines,
    spark: { field: 'conf', axis: 'N', index: n }, links: [`phase:${t.nations.rows[n].id}`], fromRecord: rec ? rec.week : null };
}

function phase(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  needFin(w);
  const B = w.banks, ph = PHASE_IDS[B.phase[n]] ?? '?', g = w.central ? lendGrowth(w, n) : null;
  return { id, title: `Credit phase: ${t.nations.rows[n].id}`, icon: `ph-${ph}`, unit: 'word', value: ph, sum: false,
    lines: [info('rule', 'Panic while losses are high; Depression while confidence < 40 and not rising; Overheating when lending grows > 15% a year; Recovery after a Depression while growth < 5%; Expansion 5–15%', 'info', null, { word: true }),
      info('conf', 'Confidence', 'gauge', B.conf[n]), info('growth', 'Lending growth over 12 months', 'trend', g, { unit: 'pct' })],
    links: [`conf:${t.nations.rows[n].id}`] };
}

function health(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  needFin(w);
  const h = healthOf(w, n), B = w.banks;
  return { id, title: `Banks of ${t.nations.rows[n].id}`, icon: 'bank', unit: 'word', value: h.health, sum: false,
    lines: [info('capital', 'Capital', 'bank', B.capital[n], { unit: 'money' }), info('ratio', '÷ loans (yardstick 8%)', 'bank', h.capitalRatio, { unit: 'pct' }),
      info('min', 'Minimum: 1.6% of deposits', 'bank', h.minCapital, { unit: 'money' }), info('bad', 'Bad loans, 12 months', 'broken-bank', h.badLoans12, { unit: 'money' })],
    cracks: h.cracks, links: [`conf:${t.nations.rows[n].id}`] };
}

function crisis(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]), card = args[1];
  needFin(w);
  const B = w.banks;
  if (card === 'fail') {
    const c = failureCut(B.capital[n], B.deposits[n]);
    return { id, title: 'Let the banks fail', icon: 'broken-bank', unit: 'pct', value: c.share, sum: false,
      lines: [info('cut', 'Deposits cut', 'coin', c.cut, { unit: 'money' }), info('share', 'Share of deposits (cap 30%)', 'coin', c.share, { unit: 'pct' }),
        info('recap', "Owners' recapitalisation to 1.6%", 'coin', c.recap, { unit: 'money' })], links: [`health:${t.nations.rows[n].id}`] };
  }
  if (card === 'bailout') {
    return { id, title: 'Bail the banks out', icon: 'treasury', unit: 'money', value: Math.max(0, -B.capital[n]), sum: false,
      lines: [info('cost', 'Paid by the treasury (the missing capital)', 'treasury', Math.max(0, -B.capital[n]), { unit: 'money' })], links: [] };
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
  return { id, title: `Gold: ${t.nations.rows[n].id}`, icon: 'gold', unit: 'money', value: w.nations.goldNet?.[n] ?? null, sum: false,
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
    title = `Being built: ${t.goods.rows[g].id} in ${args[0]}`;
  } else {
    const s = idx(t, 'states', args[0]);
    pipe = w.invest.pipeline[s * nG + g]; made = w.flows.made[s * nG + g];
    title = `Being built: ${t.goods.rows[g].id} in ${args[0]}`;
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
  const rec = env.hist?.reasons({ kinds: ['invest'], acts: ['build'], limit: 200 })
    ?.find((r) => r.where?.state === sid && r.target?.id === site.type) ?? null;
  const lines = (rec?.because ?? []).map((b) => info(b.factor, b.factor.replace(/_/g, ' '), 'info', b.value));
  const ret = rec?.because?.find((b) => b.factor === 'expected_return')?.value ?? null;
  return { id, title: `Project: ${site.type} in ${sid}`, icon: 'crane', unit: 'pct', value: ret, sum: false, lines,
    hint: rec ? `From the investors' decision in week ${rec.week}.` : 'The decision record is older than this session (history is not saved).', links: [] };
}

// ---------------------------------------------------------------- previews (s.5.3: first-order exact lines)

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
  ownersShare(env, { nation, share }) {
    nb(env, nation);
    return { title: "Owners' share", icon: 'bank', lines: [info('borrowed', 'Share of a new building borrowed', 'coin', 1 - share, { unit: 'pct' }),
      info('note', 'Fewer bank failures when the boom ends', 'info', null, { word: true })] };
  },
  bondIssue(env, { nation, amount }) {
    const w = env.sim.world, n = nb(env, nation), N = w.nations;
    const p = riskPremium({ debt: N.debt[n] + amount, revenue: N.revenueYear[n], output: N.outputYear[n],
      defaults30: defaults30(w, n), conf: w.banks.conf[n], standard: N.standard?.[n] ?? 2, reserves: reservesMean(w, n) });
    const x = N.outputYear[n] > 0 ? (N.debt[n] + amount) / N.outputYear[n] : null;
    const x0 = N.outputYear[n] > 0 ? N.debt[n] / N.outputYear[n] : null;
    return { title: 'Bond issue', icon: 'scroll', lines: [info('rate', 'Rate of the new bond', 'coin', bondRate(bankRateOf(w, n), p.total), { unit: 'pct' }),
      info('gauge', 'Debt ÷ yearly output after', 'treasury', x, { unit: 'ratio' }),
      info('cross', x0 != null && x != null && ((x0 < BOND.CEILING && x >= BOND.CEILING) || (x0 < BOND.CRISIS && x >= BOND.CRISIS))
        ? (x >= BOND.CRISIS ? 'Crosses 0.8: tax crisis risk' : 'Crosses 0.5: bonds get dearer') : 'Crosses no mark', 'warning', null, { word: true })] };
  },
};

export const EXPLAIN = { bond, debt, conf, phase, health, crisis, gold, coming, project };
export { PREVIEWS };
