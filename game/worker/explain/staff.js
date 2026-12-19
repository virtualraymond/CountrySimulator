// Explain entries: building staff and pay, family plots, type returns (P10 s.5-8, owner rules 1-2; specs/P10-employment.md
// s.12.5 "building wage / reserve / staff lines shown"). Read-only: every number is a world field or the output of an
// exported core helper (labour/market.js signals / floorOf / linesOf / workers / joblessOf, labour/plots.js landOf,
// finance/investment.js candidates / privateQuote).
//
// Ids (a building by its id or dense index; a state or nation by id or index):
//   bstaff:<b>    what the building does next with its staff (hire, cut, lay off, ride out ...) and why
//   bwage:<b>     its wage (money per Laborer-equivalent staff unit a week) and the pay of each staff line
//   bmargin:<b>   its margin = (revenue EMA − cost EMA) ÷ revenue EMA and the bands that act on it
//   breserve:<b>  its reserve = cash ÷ (RES_WEEKS × cost EMA)
//   plots:<s|n>   workers on family plots (at work, not jobless: owner Q1), by profession or by state
//   typeret:<n>:<type>[:<state>]   the type's expected return against the investors' hurdle (owner rule 1)
//
// staffOutlook(world, tables, b) mirrors the decision table of labour/market.js decide (s.5.3 with owner Q3) and the
// glut lay-off of separate (s.5.5) on this week's signals: it says what the building will do next week. It decides
// nothing (the game's own decide runs in the labour stage).

import { info, line, ledger, buildingIdx, idx } from './lines.js';
import { labourParams, P10, KEEP, DEP, HIRE_NOTE } from '../../core/labour/params.js';
import { linesOf, signals, floorOf, workers, decisionMargin, expectedWeek, staffTarget, staffStep, STAFF, pinOf } from '../../core/labour/market.js';
import { landOf } from '../../core/labour/plots.js';
import { hasArable, arableUsed } from '../../core/map/land.js';
import { candidates, privateQuote } from '../../core/finance/investment.js';
import { HOLDER } from '../../core/money.js';
import { openCap } from '../../core/state.js';
import { salesShare } from '../../core/production.js';

/** Staff outlook ids, words, tones and icons (the building screen shows the word as a chip). `short` is the word the
 *  building page adds to its "short of staff" badge. */
export const STAFF_OUTLOOK = Object.freeze({
  idle: { word: 'idle: no staff', tone: 'neutral', icon: 'gear-idle', short: 'idle' },
  plot: { word: 'subsistence farming', tone: 'neutral', icon: 'plot', short: '' },
  public: { word: "public: pays the state's going wage, hires to need", tone: 'info', icon: 'treasury', short: 'hiring' },
  unpaid: { word: 'laying off: its owners could not pay last week', tone: 'neg', icon: 'layoff', short: 'laying off' },
  layoff: { word: 'laying off: the expected margin keeps fewer staff', tone: 'neg', icon: 'layoff', short: 'laying off' },
  raise: { word: 'hiring, and raising wages to fill its vacancies', tone: 'pos', icon: 'hire', short: 'hiring' },
  hiring: { word: 'hiring', tone: 'pos', icon: 'hire', short: 'hiring' },
  paused: { word: 'hiring paused', tone: 'warn', icon: 'timer', short: 'hiring paused' },
  staffed: { word: 'fully staffed', tone: 'pos', icon: 'check', short: '' },
  holding: { word: 'holding: the expected margin keeps no more staff', tone: 'neutral', icon: 'gauge', short: 'not hiring' },
});
/** Words added to the outlook when decide changes the wage next week (the staff move and the wage step are separate). */
const WAGE_WORD = { fall: 'cutting wages', rise: '' };

const isActive = (bd) => !bd.plot && !bd.mothballed && !bd.closed && bd.capacity > 0;
const isPublic = (bd, tables) => {
  if (bd.ownerType === HOLDER.TREASURY) return true;
  const i = tables.buildings?.index?.get(bd.type);
  return i !== undefined && tables.buildings.rows[i].public === true;
};

/**
 * staffNumbers(world, tables, bd) -> { E, need, full, per }: Σ employed, Σ need (s.5.1 at the planned run), Σ full staff (su),
 * and per line { E, full, need } as labour needs() / decide() see them: full staff on the open levels (mothballed levels have
 * none), and no staff on a line list that no longer matches the method (ensureStaff resets it).
 */
export function staffNumbers(world, tables, bd) {
  if (bd.plot) return { E: 0, need: 0, full: 0, per: [] };
  const LP = labourParams(tables), lines = linesOf(tables, LP, bd), on = isActive(bd);
  let cap = Math.max(0, bd.capacity), ru = bd.run ?? 0;
  if (bd.moth > 0 && on) { const K = cap; cap = openCap(bd); ru = cap > 0 ? Math.min(1, ru * K / cap) : 0; }
  const same = Array.isArray(bd.emp) && bd.emp.length === lines.length;
  let E = 0, need = 0, full = 0;
  const per = [];
  for (let l = 0; l < lines.length; l++) {
    const f = lines[l].perCap * cap, e = same ? bd.emp[l] ?? 0 : 0;
    const nl = !on ? 0 : f * Math.max(ru, KEEP);
    full += f; E += e; need += nl; per.push({ E: e, full: f, need: nl });
  }
  return { E, need, full, per };
}

/**
 * staffOutlook(world, tables, b) -> { id, wage, wait, sig, E, need, full, target, floor, age }: what labour/market.js decide
 * does next week on this week's signals (cool and hireWait counted down one week first, as decide does). id is the staff move:
 * the target set by the expected margin of a full week (staffTarget), at most the staff that makes what sells (sold), a quarter of the gap a week (staffStep); wage is the wage
 * step ('fall', 'rise' or null), decided apart from the staff move. Mirrors decide line by line; tests/staff-outlook.test.js
 * checks the two agree.
 */
export function staffOutlook(world, tables, b) {
  const bd = world.buildings[b];
  const n = staffNumbers(world, tables, bd);
  if (bd.plot) return { id: 'plot', wage: null, wait: 0, ...n };
  if (!isActive(bd)) return { id: 'idle', wage: null, wait: 0, ...n };
  if (isPublic(bd, tables)) {   // pays the going wage; decide hires each line to its own need (run is total staff ÷ full staff,
    // so the totals can match while one line is short and another over)
    const req = n.per.reduce((a, x) => a + Math.max(0, Math.min(x.need - x.E, P10.HIRE_MAX * x.full)), 0);
    return { id: req > 1e-9 ? 'public' : 'staffed', wage: null, wait: 0, pub: true, ...n };
  }
  const LP = labourParams(tables), lines = linesOf(tables, LP, bd);
  const sig = signals(world, tables, b), age = world.week - (bd.opened ?? -52);
  const floor = floorOf(world, LP, bd, lines);
  const bw = bd.wage < floor - 1e-12 ? { ...bd, wage: floor } : bd;   // decide lifts the wage to the floor first
  const Ed = n.per.reduce((a, x) => a + x.E, 0);   // staff as decide sees it
  const dm = decisionMargin(world, tables, bw, lines, sig, Ed, n.need);
  sig.m = dm.m;
  if (bd.subsidised) sig.m = Math.max(sig.m, P10.M_HIRE);
  const cool = Math.max(0, (bd.cool ?? 0) - 1), wait = Math.max(0, (bd.hireWait ?? 0) - 1);
  const pin = pinOf(world, bd), tauPin = typeof pin?.tau === 'number' ? pin.tau : null;
  const xw = expectedWeek(world, tables, bw, lines, bw.wage);
  const mT = sig.pm ? sig.m : bd.subsidised ? 1 : xw.rev > 0 ? (xw.rev - xw.cost) / xw.rev : -1;
  const unpaid = bd.coverShortWk === world.week - 1 && !bd.subsidised;
  const sold = dm.under || sig.pm ? 1 : salesShare(world, tables, bd);   // staff only to make what sells (decide)
  // levels that joined the building in the last NEW_AGE weeks hire whatever the margin and are exempt from cuts (decide)
  const grew = bd.grewWeek != null && world.week - bd.grewWeek < P10.NEW_AGE && bd.grewLv > 0;
  const newShare = grew ? Math.min(1, bd.grewLv / Math.max(bd.capacity, bd.grewLv)) : 0;
  let req = 0, cut = 0, target = 0;
  for (let l = 0; l < lines.length; l++) {
    const { E, full } = n.per[l];
    const T = Math.max(pin?.tau === 'hold' ? E : tauPin !== null ? tauPin * full : Math.min(staffTarget(mT, full), sold * full), newShare * full);
    target += T;
    const d = unpaid ? -STAFF.FIRE_CAP * E : staffStep(E, T, full);
    if (d < 0) cut += -d;
    else if (wait === 0) req += Math.max(0, Math.min(d, full - E));
  }
  const out = (id, wage = null, w = 0) => ({ id, wage, wait: w, sig, floor, age, target, mT, sold, ...n });
  if (unpaid) return out('unpaid', null, P10.NO_HIRE);
  // the wage step (decide, after the staff move)
  const fill = n.need > 0 ? Ed / n.need : 1;
  let wage = null;
  if (age < P10.NEW_FREEZE) wage = null;
  else if (sig.m <= P10.M_CUT && sig.res < P10.RES_RIDE && age >= P10.NEW_AGE && cool === 0) {
    if (sig.rho >= P10.RHO_CUT && bw.wage * (1 - P10.WAGE_STEP) >= floor - 1e-12 && (LP.test || fill >= HIRE_NOTE)) wage = 'fall';
  } else if (!(sig.m <= P10.M_CUT)) {
    const empShare = n.full > 0 ? Ed / n.full : 1, after = sig.m - P10.WAGE_STEP * dm.wageShare;
    const vacancy = LP.test ? (sig.rho <= P10.RHO_RAISE || (bd.hireFail === 1 && empShare < P10.RAISE_EMP)) : (bd.vacWk ?? 0) >= DEP.VAC_WEEKS && empShare < P10.RAISE_EMP;
    if (sig.m >= P10.M_RAISE && after >= P10.M_HIRE && cool === 0 && vacancy) wage = 'rise';
  }
  // a building whose lines move both ways (one hires, another lays off) is said by its net move
  if (cut > 1e-9 && cut >= req) return out('layoff', wage);
  if (req > 1e-9) return out(wage === 'rise' ? 'raise' : 'hiring', wage);
  if (wait > 0 && target > Ed + 1e-9) return out('paused', wage, wait);
  return out(Ed < n.need - 1e-9 ? 'holding' : 'staffed', wage);
}

/** outlookWord(o) -> the outlook's words, with the wage step when it is not already in them. */
export function outlookWord(o) {
  const d = STAFF_OUTLOOK[o.id], w = o.wage ? WAGE_WORD[o.wage] : '';
  return w ? `${d.word}; ${w}` : d.word;
}

const bName = (bd, t = null) => (t ? `${t.buildings?.rows?.[t.buildings.index.get(bd.type)]?.name ?? bd.type} in ${t.states.rows[bd.state]?.name ?? bd.state}` : bd.id);   // titles: names
const pname = (t, p) => t.professions?.rows?.[p]?.name ?? String(p);
const plotNote = (bd) => (bd.plot ? 'Subsistence farming has no wage, margin or reserve: families eat what they grow.' : null);

// ---------------------------------------------------------------- buildings

function bstaff(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, b = buildingIdx(w, args), bd = w.buildings[b];
  const o = staffOutlook(w, t, b), d = STAFF_OUTLOOK[o.id], word = outlookWord(o);
  const lines = [info('employed', 'Employed (thousands of workers)', 'worker', o.E, { unit: 'qty' }),
    info('need', 'Needed at the planned run', 'hard-hat', o.need, { unit: 'qty' }),
    info('full', 'Full staff at capacity', 'gear-run', o.full, { unit: 'qty' })];
  if (o.sig) {
    lines.push(info('target', 'Staff target: none at an expected margin of 0% or less, full staff from 25% (a full week at expected prices and this wage)', 'hard-hat', o.target, { unit: 'qty' }),
      info('expected', 'Expected margin of a full week', 'margin', o.mT, { unit: 'pct' }),
      info('margin', 'Margin of its sales (wages cut at 10% or less once 95% staffed; raised at 20% if 15% is left after it, for vacancies open 4 weeks while under half staffed)', 'margin', o.sig.m, { unit: 'pct', link: `bmargin:${bd.id}` }),
      info('reserve', 'Reserve (rides out a loss above 50%)', 'reserve', o.sig.res, { unit: 'pct', link: `breserve:${bd.id}` }),
      info('rho', "Wealth a worker family affords on this pay ÷ target (cut wages at 1.2 or more, lay off at 0.66 or less, raise at 0.9 or less)", 'basket', o.sig.rho, { unit: 'ratio' }),
      info('hire_rate', 'Hiring rate a week (share of full staff)', 'hire', bd.hireRate ?? null, { unit: 'pct' }),
      info('cool', 'Weeks before the next wage change or lay-off', 'timer', Math.max(0, (bd.cool ?? 0) - 1), { unit: 'weeks' }),
      info('wait', 'Weeks before hiring may resume', 'timer', Math.max(0, (bd.hireWait ?? 0) - 1), { unit: 'weeks' }),
      info('failed', bd.hireFail === 1 ? 'Last hiring request filled under half' : 'Last hiring request filled', bd.hireFail === 1 ? 'warning' : 'check', null, { word: true }));
  }
  const hint = plotNote(bd) ?? (o.wait > 0 ? `${word}; next step in ${o.wait} week${o.wait === 1 ? '' : 's'}.` : `${word[0].toUpperCase()}${word.slice(1)}.`);
  return { id, title: `Staff: ${bName(bd, t)}`, icon: d.icon, unit: 'word', value: word, outlook: o.id, short: d.short, wait: o.wait, sum: false, lines,
    hint, links: bd.plot ? [] : [`bwage:${bd.id}`, `bmargin:${bd.id}`, `breserve:${bd.id}`] };
}

function bwage(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, b = buildingIdx(w, args), bd = w.buildings[b];
  const LP = labourParams(t), lines = [];
  if (!bd.plot) {
    const ls = linesOf(t, LP, bd);
    const seen = new Set();
    for (const x of ls) {
      if (seen.has(x.p) || !(x.lad > 0)) continue;
      seen.add(x.p);
      lines.push(info(`p_${x.p}`, `${pname(t, x.p)}: wage × pay ladder ${x.lad}`, 'worker', (bd.wage ?? 0) * x.lad, { unit: 'money' }));
    }
    lines.push(info('floor', 'Floor (half the start Laborer wage, welfare, wage laws)', 'lock', floorOf(w, LP, bd, ls), { unit: 'money' }));
    if (bd.wageWk != null) lines.push(info('changed', 'Last changed in week', 'calendar', bd.wageWk, { unit: 'qty' }));
  }
  return { id, title: `Wage: ${bName(bd, t)}`, icon: 'coin', unit: 'money', value: bd.plot ? null : bd.wage ?? null, sum: false, lines,
    hint: plotNote(bd) ?? `One wage per building, per Laborer-equivalent staff unit a week; it moves at most ${Math.round(P10.WAGE_STEP * 100)}% at a time, then waits ${P10.COOL} weeks.`,
    links: bd.plot ? [] : [`bstaff:${bd.id}`, `bmargin:${bd.id}`] };
}

function bmargin(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, b = buildingIdx(w, args), bd = w.buildings[b];
  const sig = bd.plot ? null : signals(w, t, b), a = bd.acct ?? {};
  const lines = bd.plot ? [] : [info('rev', 'Sales, smoothed (about 4 weeks)', 'coin', bd.revE ?? 0, { unit: 'money' }),
    info('cost', 'Costs, smoothed: wages and inputs', 'wrench', bd.costE ?? 0, { unit: 'money' }),
    info('rev_week', 'Sales this week', 'coin', a.revenue ?? 0, { unit: 'money' }),
    info('cost_week', 'Costs this week', 'wrench', (a.wages ?? 0) + (a.inputs ?? 0), { unit: 'money' }),
    info('bands', `Bands: losing at ${Math.round(P10.M_CUT * 100)}% or less, hires at ${Math.round(P10.M_HIRE * 100)}%, raises wages at ${Math.round(P10.M_RAISE * 100)}%`, 'scales', null, { word: true })];
  return { id, title: `Margin: ${bName(bd, t)}`, icon: 'margin', unit: 'pct', value: sig ? sig.m : null, sum: false, lines,
    hint: plotNote(bd) ?? 'Before loan service and taxes.', links: bd.plot ? [] : [`bprofit:${bd.id}`, `bstaff:${bd.id}`] };
}

function breserve(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, b = buildingIdx(w, args), bd = w.buildings[b];
  const sig = bd.plot ? null : signals(w, t, b), a = bd.acct ?? {};
  const lines = bd.plot ? [] : [info('cash', 'Cash held (the reserve)', 'coin', bd.cash ?? 0, { unit: 'money' }),
    info('full', `Full reserve: ${P10.RES_WEEKS} weeks of costs`, 'reserve', sig.Rs, { unit: 'money' }),
    info('dividend', 'Paid to its owners this week (negative: they paid in)', 'ig', a.dividend ?? 0, { unit: 'money' }),
    info('retained', 'Kept from profit this week (negative: drawn)', 'reserve', a.retained ?? 0, { unit: 'money' }),
    info('rules', `Above ${Math.round(P10.RES_RIDE * 100)}% a losing building rides out; above ${Math.round(P10.RES_HIRE * 100)}% it hires while under half staffed`, 'info', null, { word: true })];
  return { id, title: `Reserve: ${bName(bd, t)}`, icon: 'reserve', unit: 'pct', value: sig ? sig.res : null, sum: false, lines,
    hint: plotNote(bd) ?? 'With no reserve left, its owners cover the loss.', links: bd.plot ? [] : [`bmargin:${bd.id}`, `bstaff:${bd.id}`] };
}

// ---------------------------------------------------------------- family plots

/** where(t, x) -> { s } or { n } (plots take both). */
function where(t, x) {
  if (t.states.index.has(x)) return { s: t.states.index.get(x) };
  if (t.nations.index.has(x)) return { n: t.nations.index.get(x) };
  return { s: idx(t, 'states', x) };
}

function plots(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, H = w.households, L = w.labour, at = where(t, args[0]);
  const sid = (s) => t.states.rows[s].id;
  if (!H?.onPlot) {
    return { id, title: 'In Subsistence Farming', icon: 'plot', unit: 'qty', value: 0, sum: false, lines: [],
      hint: 'Subsistence farming for unemployed workers is not in this game.', links: [] };
  }
  const LP = labourParams(t);
  if (at.s != null) {
    const s = at.s, parts = [];
    for (let p = 0; p < LP.nP; p++) { const x = H.onPlot[s * LP.nP + p]; if (x > 0) parts.push(line(`p_${LP.ids?.[p] ?? p}`, pname(t, p), 'worker', x)); }
    const v = H.onPlotS?.[s] ?? parts.reduce((a, x) => a + x.value, 0);
    const lines = ledger(v, parts, { key: 'other', label: 'Other', icon: 'info' });
    const rural = !!H.rural?.[s], P0 = rural ? landOf(w, t, s) : 0;
    const extra = [info('rural', rural ? 'Rural state: the unemployed may take up subsistence farming' : 'Not rural: no subsistence farming for the unemployed', 'state', null, { word: true }),
      ...(hasArable(t, s) ? [info('arable', 'Arable land (levels)', 'plot', t.states.rows[s].slots.arable, { unit: 'qty' }),
        info('farmed', 'Held by farms, plantations and livestock, sites included (levels)', 'lock', arableUsed(w, s), { unit: 'qty' })] : []),
      info('land', 'Plot jobs: free arable land × half a farm level\'s staff', 'plot', P0, { unit: 'qty' }),
      info('income', 'Food a plot worker eats a week (valued at the staple price)', 'grain', L.plotWage?.[s] ?? null, { unit: 'money' }),
      info('rule', `They take a wage job paying ${Math.round((P10.JOB_SWITCH - 1) * 100)}% more than the plot`, 'hire', null, { word: true })];
    return { id, title: `In Subsistence Farming in ${t.states.rows[s].name ?? sid(s)}`, icon: 'plot', unit: 'qty', value: v, sum: true, lines: [...lines, ...extra],
      extraInfo: extra.length, hint: 'At work on the family land, not counted as unemployed. They eat what they grow; nothing is sold.',
      links: [`jobless:${sid(s)}`] };
  }
  const n = at.n, parts = [];
  for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === n && (H.onPlotS?.[s] ?? 0) > 0) parts.push(line(`s_${sid(s)}`, t.states.rows[s].name ?? sid(s), 'state', H.onPlotS[s], { link: `plots:${sid(s)}` }));
  let tot = 0; for (const x of parts) tot += x.value;
  let lab = 0; for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === n) lab += H.labour[s];
  const lines = ledger(tot, parts, { key: 'other', label: 'Other', icon: 'info' });
  const extra = [info('share', 'Share of workers', 'worker', lab > 0 ? tot / lab : 0, { unit: 'pct' })];
  return { id, title: `In Subsistence Farming in ${t.nations.rows[n].name ?? t.nations.rows[n].id}`, icon: 'plot', unit: 'qty', value: tot, sum: true, lines: [...lines, ...extra],
    extraInfo: extra.length, hint: 'At work on the family land, not counted as unemployed.', links: [`jobless:${t.nations.rows[n].id}`] };
}

// ---------------------------------------------------------------- type returns (owner rule 1)

export const HOLD_WORDS = Object.freeze({
  owners_cash: 'insufficient pool cash and bank credit', minimum_size: 'below the minimum project size',
  below_hurdle: 'return not above the hurdle', no_imports: 'new line: buyers here order no more than the state already makes',
  state_return: 'it does not pay in this state', mothballed: 'idle levels reopen first',
  limit: 'no room left (land, deposits or harbour)', no_staff: 'too few local workers for a new level',
  low_employment: 'its levels here are under 80% employed and stopped hiring',
});

/**
 * typeReturns(world, tables, n) -> [{ type, state, ret, hurdle, gap, hold, has, places, exp, cost, raw, signal, coming }]
 * one row per building type n may build: the best (state) candidate by return − hurdle (investment.candidates, owner
 * rule 1: the type's return across the nation once it has open levels of it). hold = placeHold of that candidate, or
 * 'no_staff' when local recruits cannot staff the minimum project size; null = investors would build. places = candidates of
 * the type that pass. [] when investment is off.
 */
export function typeReturns(world, tables, n) {
  if (!world.invest?.profitRing || !(n >= 0)) return [];
  const all = candidates({ world, tables }, n), by = new Map();
  const capNT = new Map();
  for (const bd of world.buildings) {
    if (bd.closed || world.states.nation[bd.state] !== n) continue;
    capNT.set(bd.type, (capNT.get(bd.type) ?? 0) + openCap(bd));   // the nation's return reads its open levels (audit B1, B5)
  }
  for (const c of all) {
    const hold = privateQuote({ world, tables }, n, c).why;
    const u = c.perUnit, gap = u.ret - u.hurdle;
    const r = by.get(c.type);
    if (!r || gap > r.gap) {
      by.set(c.type, { type: c.type, state: c.state, ret: u.ret, hurdle: u.hurdle, gap, hold, has: (capNT.get(c.type) ?? 0) > 0,
        places: (r?.places ?? 0) + (hold ? 0 : 1), exp: u.exp, cost: u.cost, raw: u.raw, signal: u.signal, coming: u.coming });
    } else if (!hold) r.places += 1;
  }
  return [...by.values()];
}

function typeret(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables;
  const n = idx(t, 'nations', args[0]), type = args[1];
  if (!t.buildings?.index?.has(type)) throw new Error(`explain: unknown building type "${type}"`);
  const name = t.buildings.rows[t.buildings.index.get(type)].name ?? type;
  let c = null;
  if (w.invest?.profitRing) {
    const all = candidates({ world: w, tables: t }, n).filter((x) => x.type === type);
    const s = args[2] != null && args[2] !== '' ? idx(t, 'states', args[2]) : null;
    for (const x of all) privateQuote({ world: w, tables: t }, n, x);
    const gap = x => x.perUnit.ret - x.perUnit.hurdle;
    c = s == null ? all.sort((a, b) => gap(b) - gap(a))[0] ?? null : all.find((x) => x.state === s) ?? null;
  }
  if (!c) {
    return { id, title: `Return: ${name}`, icon: 'trend', unit: 'pct', value: null, sum: false, lines: [],
      hint: w.invest?.profitRing ? 'Investors of this nation cannot build this type now (law, technology or resource).' : 'Investment is not in this game.', links: [] };
  }
  const u = c.perUnit, sid = t.states.rows[c.state].id;
  const hold = privateQuote({ world: w, tables: t }, n, c).why;
  const lines = [
    info('exp', 'Expected annual profit per unit', 'coin', u.exp, { unit: 'money' }),
    info('cost', 'Cost to build a unit (construction and materials, + 10%)', 'crane', u.cost, { unit: 'money' }),
    info('raw', 'Return = profit ÷ cost', 'trend', u.raw, { unit: 'pct' }),
    info('short', 'Construction time adjustment', 'warning', u.ret - u.raw, { unit: 'pct' }),
    info('ret', 'Return', 'trend', u.ret, { unit: 'pct' }),
    info('hurdle', 'Required return from borrowing share × loan rate', 'hurdle', u.hurdle, { unit: 'pct' }),
    info('coming', 'Share of supply already being built (taken off the profit)', 'crane', u.coming, { unit: 'pct' }),
    info('place', `Best place: ${sid}${c.place?.newLine ? ' (a new line there)' : ''}`, 'state', null, { word: true }),
    info('verdict', hold ? `Held: ${HOLD_WORDS[hold] ?? hold}` : 'Investors would build it', hold ? 'warning' : 'check', null, { word: true }),
  ];
  return { id, title: `Return: ${name}`, icon: 'trend', unit: 'pct', value: u.ret, sum: false, lines,
    hint: 'A type is judged by its return across the nation; it grows only where it pays in the state itself and workers are free.',
    links: [] };
}

export const EXPLAIN = { bstaff, bwage, bmargin, breserve, plots, typeret };
