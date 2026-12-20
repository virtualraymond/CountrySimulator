// Explain entries: people (P4; specs/P9-screens.md s.5.2 last row: wage, realwage, jobless, moves, needs, literacy,
// deaths, fed, disease, rent, migration). Read-only: every number is a world field or the output of an exported core
// helper (labour/market.js targetWage / shareTarget / plotFloor / workers, households.js statePrices / groupQ / costs,
// people.js façade, pop columns). Formulas: specs/P4-labour.md s.4.4, s.5; specs/P4-population.md s.5-8.
//
// Ids: a state may be given as an id or dense index; `jobless` also takes a nation (topbar: the nation's sum).
//   wage:<s>:<p>   realwage:<s>:<p>   needs:<s>:<p>   jobless:<s|n>   literacy:<s>[:<p>]   fed:<s>   disease:<s>
//   rent:<s>   deaths:<s>   migration:<s>   moves:<s>

import { line, info, ledger, idx } from './lines.js';
import { blocInfo } from './blocfx.js';
import { HOOKS } from '../../core/hooks.js';
import { taxExpectation, pressure } from '../../core/politics/loyalty.js';
import { labourParams, stapleGood, STICKY, RISE, GUARD, WAGE_NOTE, P10, expectedWl, lamOfWl } from '../../core/labour/params.js';
import { targetWage, shareTarget, plotFloor, workers, linesOf } from '../../core/labour/market.js';
import { statePrices, groupQ, costs, nProfOf } from '../../core/households.js';
import * as people from '../../core/people.js';
import { moveLimit } from '../../core/pop/migration.js';
import { COL, NCOL_MONTH, POP } from '../../core/pop/params.js';
import { stateStarvation } from '../../core/pop/starve.js';
import { stateN } from '../../core/pop/state.js';
import { listServices } from '../../core/state.js';
import { HOLDER } from '../../core/money.js';

const HOLDER_TREASURY = HOLDER.TREASURY;

const LEVEL_WORDS = ['Subsistence', 'Basic', 'Comfortable', 'Prosperous'];

/** where(t, x) -> { s } for a state id / index, { n } for a nation id (jobless takes both). */
function where(t, x) {
  if (t.states.index.has(x)) return { s: t.states.index.get(x) };
  if (t.nations.index.has(x)) return { n: t.nations.index.get(x) };
  return { s: idx(t, 'states', x) };
}
const stateOf = (t, x) => idx(t, 'states', x);
const profOf = (t, x) => (t.professions?.rows?.length ? idx(t, 'professions', x) : Number(x) || 0);
const sid = (t, s) => t.states.rows[s].id;
const sname = (t, s) => t.states.rows[s].name ?? t.states.rows[s].id;   // titles: the state's name (ids stay in links)
const pid = (t, p) => t.professions?.rows?.[p]?.id ?? String(p);
const pname = (t, p) => t.professions?.rows?.[p]?.name ?? pid(t, p);
const needPop = (w) => { if (!w.pop?.on) throw new Error('explain: population (P4) is off in this game'); };

// ---------------------------------------------------------------- wages

/**
 * wageP10(w, t, LP, s, p, id) -> P10 s.5.9: the going wage of a wage profession is the employment-weighted mean of the
 * pay of its private building lines in the state: Σ E x bw x LADDER ÷ Σ E. Ledger by building type (each type's share
 * of the mean); residual 'since' = what changed after the labour stage (closures, mothballs) or no one employed.
 */
function wageP10(w, t, LP, s, p, id) {
  const L = w.labour, v = L.wage[s * LP.nP + p];
  const num = new Map();
  let den = 0;
  for (const bd of w.buildings) {
    if (bd.state !== s || bd.plot || bd.mothballed || bd.closed || !(bd.capacity > 0) || !Array.isArray(bd.emp)) continue;
    const row = t.buildings?.rows?.[t.buildings.index.get(bd.type)];
    if (bd.ownerType === HOLDER_TREASURY || row?.public === true) continue;
    const lines = linesOf(t, LP, bd);
    for (let l = 0; l < lines.length; l++) {
      const E = bd.emp[l];
      if (!(E > 0) || lines[l].p !== p) continue;
      num.set(bd.type, (num.get(bd.type) ?? 0) + E * bd.wage * lines[l].lad); den += E;
    }
  }
  const parts = den > 0 ? [...num.entries()].sort((a, b) => b[1] - a[1]).map(([ty, x]) => line(`t_${ty}`, `${t.buildings.rows[t.buildings.index.get(ty)]?.name ?? ty} (share of the mean)`, 'building', x / den)) : [];
  const top = parts.slice(0, 8);
  if (parts.length > 8) top.push(line('t_rest', 'Other building types', 'building', parts.slice(8).reduce((a, x) => a + x.value, 0)));
  const lines = ledger(v, top, { key: 'since', label: den > 0 ? 'Changed since the labour stage (closures, mothballs)' : 'Unchanged: no one of this profession employed', icon: 'info' });
  const pf = plotFloor(w, t, s);
  const extra = [info('employed', 'Employed in private buildings (thousands of workers)', 'worker', den, { unit: 'qty' }),
    info('plot', 'Subsistence farming yields a worker (the outside option)', 'plot', L.plotWage?.[s] ?? pf, { unit: 'money' }),
    info('relief', 'Welfare tops income up to (not a wage floor)', 'life-ring', HOOKS.reliefPerWorker(w, s, p), { unit: 'money' }),
    info('law_floor', 'Floor: minimum wage or union rate (laws)', 'scales', HOOKS.lawWageFloor(w, s, p), { unit: 'money' })];
  return { id, title: `Going wage: ${pname(t, p)} in ${sname(t, s)}`, icon: 'coin', unit: 'money', value: v, sum: true,
    lines: [...lines, ...extra], extraInfo: extra.length,
    hint: 'Each building sets its own wage from its margin, its reserve and its workers\' wealth; this is their mean, weighted by staff.',
    links: [`jobless:${sid(t, s)}`, `plots:${sid(t, s)}`, `needs:${sid(t, s)}:${pid(t, p)}`] };
}

/** wage:s:p -> the going wage (s.4.4): month-start wage + this month's moves (residual); why it moves (target, floors). */
function wage(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, s = stateOf(t, args[0]), p = profOf(t, args[1]);
  const LP = labourParams(t), L = w.labour, H = w.households, g = s * LP.nP + p, n = w.states.nation[s];
  if (L.p10 && LP.WP[p] && p !== LP.sv && p !== LP.co) return wageP10(w, t, LP, s, p, id);   // P10: one wage per building
  const v = L.wage[g];
  const lines = ledger(v, [line('month_start', 'Wage at the start of the month', 'calendar', L.wageMonth[g])],
    { key: 'this_month', label: 'Moved this month (vacancies vs job seekers, drift, floors)', icon: 'trend' });
  const D = L.openProd[g], Lw = LP.WP[p] ? workers(w, LP, s, p) : 0;
  const has12 = L.months >= 1 && L.va12[s] > 0, share12 = has12 ? L.wb12[s] / L.va12[s] : null;
  const pf = LP.co >= 0 && p !== LP.sv && H.heads[s * LP.nP + LP.co] > 0 ? plotFloor(w, t, s) : 0;
  const extra = [
    info('openings', 'Vacancies this week (thousands of workers)', 'hard-hat', D),
    info('seekers', 'Workers of this profession (thousands of workers)', 'worker', Lw),
    info('target', 'Where the market pulls it (target wage)', 'trend', LP.WP[p] ? targetWage(v, D, Lw) : null, { unit: 'money' }),
    info('rise', `Rises close ${Math.round(RISE * 100)}% of the gap a week; falls at once`, 'info', null, { word: true }),
    info('share12', `Wages ÷ value added, 12 months (no raise at ${Math.round(GUARD * 100)}% or more)`, 'coin', share12, { unit: 'pct' }),
    info('share_target', 'Share the month-end drift steers to (laws)', 'scales', shareTarget(w, n), { unit: 'pct' }),
    info('sticky', `Sticky floor: ${Math.round(STICKY * 100)}% of the month-start wage`, 'lock', STICKY * L.wageMonth[g], { unit: 'money' }),
    info('plot_floor', 'Floor: what a Peasant plot yields', 'grain', pf, { unit: 'money' }),
    info('relief', 'Welfare tops income up to (not a wage floor)', 'life-ring', HOOKS.reliefPerWorker(w, s, p), { unit: 'money' }),
    info('law_floor', 'Floor: minimum wage or union rate (laws)', 'scales', p === LP.sv ? 0 : HOOKS.lawWageFloor(w, s, p), { unit: 'money' }),
  ];
  return { id, title: `Going wage: ${pname(t, p)} in ${sname(t, s)}`, icon: 'coin', unit: 'money', value: v, sum: true,
    lines: [...lines, ...extra], extraInfo: extra.length,
    hint: LP.WP[p] ? `A wage reason is recorded on a ${Math.round(WAGE_NOTE * 100)}% move.` : 'Not a wage profession: income comes from subsistence farming or ownership.',
    links: [`realwage:${sid(t, s)}:${pid(t, p)}`, `jobless:${sid(t, s)}`, `needs:${sid(t, s)}:${pid(t, p)}`] };
}

/** realwage:s:p -> wage ÷ cpi (R5: the Basic basket at this week's prices ÷ at base prices). */
function realwage(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, s = stateOf(t, args[0]), p = profOf(t, args[1]);
  const LP = labourParams(t), g = s * LP.nP + p, wg = w.labour.wage[g], cpi = w.households.cpi[s];
  return { id, title: `Real wage: ${pname(t, p)} in ${sname(t, s)}`, icon: 'coin', unit: 'money', value: cpi > 0 ? wg / cpi : 0, sum: false,
    lines: [info('wage', 'Going wage a week', 'coin', wg, { unit: 'money', link: `wage:${sid(t, s)}:${pid(t, p)}` }),
      info('cpi', '÷ cost of living (Basic Pop Needs now ÷ at base prices)', 'basket', cpi, { unit: 'ratio' })],
    hint: 'In base-price money: what the wage buys.', links: [`wage:${sid(t, s)}:${pid(t, p)}`, `needs:${sid(t, s)}:${pid(t, p)}`] };
}

// ---------------------------------------------------------------- jobs

/**
 * jobless[s] by profession: Σ_p∈WP max(0, workers − employed − on a family plot) (hire, s.4.2; P10 owner Q1: plot
 * workers are at work; servants let go for want of cash lower employed and are counted in their row). Residual:
 * anything else (0 when the stages agree).
 */
function joblessState(w, t, s) {
  const LP = labourParams(t), L = w.labour, H = w.households, parts = [];
  for (let p = 0; p < LP.nP; p++) {
    if (!LP.WP[p]) continue;
    const g = s * LP.nP + p, j = Math.max(0, L.supply[g] - H.employed[g] - (H.onPlot ? H.onPlot[g] : 0));
    if (j > 0) parts.push(line(`p_${pid(t, p)}`, pname(t, p), 'worker', j));
  }
  return ledger(H.jobless[s], parts, { key: 'other', label: 'Other', icon: 'info' });
}

function jobless(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, H = w.households, at = where(t, args[0]);
  if (at.s != null) {
    const s = at.s, lines = joblessState(w, t, s), lab = H.labour[s];
    const extra = [info('labour', 'Workers (thousands of workers)', 'people', lab, { unit: 'qty' }),
      info('rate', 'Unemployed share', 'worker', lab > 0 ? H.jobless[s] / lab : 0, { unit: 'pct' })];
    if (H.onPlotS) extra.push(info('plots', 'In Subsistence Farming (at work, not counted)', 'plot', H.onPlotS[s], { unit: 'qty', link: `plots:${sid(t, s)}` }));
    if (w.fiscal?.jobs) extra.push(info('works', 'Works programme construction workers wanted here', 'shovel-rail', w.fiscal.jobs[s], { unit: 'qty' }));
    return { id, title: `Unemployed in ${sname(t, s)}`, icon: 'worker', unit: 'qty', value: H.jobless[s], sum: true, lines: [...lines, ...extra],
      extraInfo: extra.length, spark: { field: 'jobless', axis: 'S', index: s }, hint: 'Workers of a wage profession with no job and no place in subsistence farming this week.',
      links: [`wage:${sid(t, s)}:${pid(t, labourParams(t).generic)}`, H.onPlotS ? `plots:${sid(t, s)}` : null, `unrest:${sid(t, s)}`] };
  }
  // night 3 (bible s.2 top bar Unemployment: "Explain: jobless by profession"; the state lines read raw ids): the
  // nation's jobless split by profession over its states (each state's own split, joblessState), states as named links
  const n = at.n, LP = labourParams(t), L = w.labour, byP = new Float64Array(LP.nP), states = [];
  let lab = 0, tot = 0;
  for (let s = 0; s < w.dims.nStates; s++) {
    if (w.states.nation[s] !== n) continue;
    lab += H.labour[s]; tot += H.jobless[s]; states.push(s);
    for (let p = 0; p < LP.nP; p++) {
      if (!LP.WP[p]) continue;
      const g = s * LP.nP + p;
      byP[p] += Math.max(0, L.supply[g] - H.employed[g] - (H.onPlot ? H.onPlot[g] : 0));
    }
  }
  const parts = [];
  for (let p = 0; p < LP.nP; p++) if (byP[p] >= 0.005) parts.push(line(`p_${pid(t, p)}`, pname(t, p), 'worker', byP[p]));   // under 5 people: in Other
  parts.sort((a, b) => b.value - a.value);
  const lines = ledger(tot, parts, { key: 'other', label: 'Other', icon: 'info' });
  states.sort((a, b) => H.jobless[b] - H.jobless[a]);
  const extra = [info('labour', 'Workers (thousands of workers)', 'people', lab, { unit: 'qty' }), info('rate', 'Unemployed share', 'worker', lab > 0 ? tot / lab : 0, { unit: 'pct' })];
  if (H.onPlotS) {
    let op = 0; for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === n) op += H.onPlotS[s];
    extra.push(info('plots', 'In Subsistence Farming (at work, not counted)', 'plot', op, { unit: 'qty', link: `plots:${t.nations.rows[n].id}` }));
  }
  if (w.fiscal?.works) extra.push(info('works', `Works programme: ${w.fiscal.works[n] ? 'running' : 'off'}`, 'shovel-rail', null, { word: true }));
  for (const s of states.slice(0, 5)) extra.push(info(`s_${sid(t, s)}`, `In ${sname(t, s)}`, 'state', H.jobless[s], { unit: 'qty', link: `jobless:${sid(t, s)}` }));
  return { id, title: `Unemployed in ${t.nations.rows[n].name ?? t.nations.rows[n].id}`, icon: 'worker', unit: 'qty', value: tot, sum: true, lines: [...lines, ...extra],
    extraInfo: extra.length, hint: 'Thousands of workers of a wage profession with no job and no place in subsistence farming this week, by profession; each state below opens its own.',
    links: [w.fiscal ? `works:${t.nations.rows[n].id}` : null, H.onPlotS ? `plots:${t.nations.rows[n].id}` : null] };
}

/** moves:s -> profession moves of the last 13 weeks (P4-pop 'profession' records; monthly rule, no ledger). */
function moves(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, s = stateOf(t, args[0]);
  const recs = env.hist?.reasons({ kinds: ['profession'], actor: { id: sid(t, s) }, from: w.week - 13, limit: 20 }) ?? [];
  const lines = recs.slice(0, 8).map((r, i) => info(`r${i}`, `wk ${r.week}: ${r.act} to ${r.target?.id ?? '?'}`, r.act === 'promote' ? 'up' : 'down', r.amount ?? null, { unit: 'qty' }));
  return { id, title: `Job moves in ${sname(t, s)}`, icon: 'worker', unit: 'qty', value: recs.length, sum: false, lines,
    hint: recs.length ? 'People change profession at month ends when wages or openings differ.' : 'No profession moves recorded in the last 13 weeks.',
    links: [`jobless:${sid(t, s)}`] };
}

// ---------------------------------------------------------------- needs and living level

/**
 * needs:s:p -> living-standard level 1..99 in V3 points (P10 s.7; λ = lamOfWl(level): baskets at wealth 5 / 10 / 15 / 25) with the basket costs
 * at this week's prices (statePrices / groupQ / costs), the expected level of the profession (owner Q6) and the ratio
 * buildings steer wages by. Old worlds without levels: λ 0..4 (P4 s.5.3).
 */
/**
 * needs:<s> (no profession), night 3, bible s.4 Overview "Explain: living standard": the state's people-weighted level
 * (the Overview and the Living standards lens number), one line per profession living there, largest first, each
 * opening its own needs:<s>:<p> entry.
 */
function needsState(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, s = stateOf(t, args[0]);
  const H = w.households, L = H?.wl ?? H?.level;
  if (!L || !H.heads) throw new Error('explain needs: standard of living is not tracked in this game');
  const nP = H.heads.length / w.dims.nStates, sid = t.states.rows[s].id, rows = [];
  let a = 0, h = 0;
  for (let p = 0; p < nP; p++) {
    const hd = H.heads[s * nP + p] || 0;
    if (!(hd > 0.0005)) continue;
    const v = H.wl ? people.solOf(w, s * nP + p) : L[s * nP + p];
    a += v * hd; h += hd;
    const pr = t.professions?.rows?.[p];
    rows.push({ hd, l: info(`p:${pr?.id ?? p}`, `${pr?.name ?? `profession ${p}`}: ${Math.round(hd * 1000).toLocaleString('en-GB')} people`, 'level', v,
      { unit: 'qty', link: `needs:${sid}:${pr?.id ?? p}` }) });
  }
  rows.sort((x, y) => y.hd - x.hd);
  return { id, title: `Standard of Living: ${t.states.rows[s].name ?? sid}`, icon: 'level', unit: 'qty', value: h > 0 ? a / h : null, sum: false,
    lines: rows.slice(0, 11).map((r) => r.l), links: [`mix:${sid}`],
    hint: 'Weighted by people. 25 = Subsistence, 50 = Basic, 74 = Comfortable, 99 = Prosperous. Open a profession for its Pop Needs and wage.' };
}

function needs(env, args, id) {
  if (args.length < 2 || args[1] === '') return needsState(env, args, id);
  const { sim } = env, w = sim.world, t = sim.tables, s = stateOf(t, args[0]), p = profOf(t, args[1]);
  const LP = labourParams(t), H = w.households, g = s * LP.nP + p, heads = H.heads[g];
  const lam = H.level[g], hasWl = !!H.wl;
  const lines = [];
  if (hasWl) {
    const Wg = workers(w, LP, s, p);
    const plots = p === LP.co ? Wg - (w.labour.coOwnS?.[s] ?? 0) : H.onPlot?.[g] ?? 0;
    const tax = taxExpectation(pressure(w, w.states.nation[s]), LP.strata[p]);
    const wlE = expectedWl(LP, p, people.literacy(w, s, p), Wg > 0 ? plots / Wg : 0) + tax;
    lines.push(info('basket', 'Wealth level used for purchases', 'basket', H.wl[g], { unit: 'qty' }),
      info('expected', 'Expected level from class, literacy, subsistence work and taxes', 'level', wlE, { unit: 'qty' }),
      info('rho', "Level ÷ employers' target (2/3 of expected): raise at 0.9 or less, cut at 1.2 or more", 'scales', H.rho?.[g] ?? null, { unit: 'ratio' }));
  }
  lines.push(info('income', 'Income a head this week', 'coin', heads > 0 ? H.incomeLast[g] / heads : 0, { unit: 'money' }),
    info('spend', 'Planned spending a head this week', 'basket', heads > 0 ? H.spendPlan[g] / heads : 0, { unit: 'money' }));
  if (heads > 0) {
    const Wsv = LP.sv >= 0 ? workers(w, LP, s, LP.sv) : 0;
    const eSv = Wsv > 0 ? Math.min(1, H.employed[s * LP.nP + LP.sv] / Wsv) : 0;
    const pr = statePrices(w, t, LP, s), C = costs(LP, groupQ(w, LP, s, p, eSv), pr.Pn, pr.Psv, heads);
    if (C.curve && H.wl) {
      const wl = H.wl[g], market = groupQ(w,LP,s,p,eSv).market;
      lines.push(info('package', 'Full weekly needs per person at expected prices', 'basket', C.curve[wl]/heads, {unit:'money'}),
        info('marketShare','Share bought on the market','basket',market,{unit:'pct'}));
      if (wl < 99) lines.push(info('next', 'Weekly cost per person at wealth '+(wl+1),'basket',C.curve[wl+1]/heads,{unit:'money'}));
    } else for (let k = 0; k < 4; k++) lines.push(info(`c${k}`, `${LEVEL_WORDS[k]} Pop Needs a head (this week's prices)`, 'basket', C[k] / heads, { unit: 'money' }));
  }
  lines.push(info('food', 'Food fulfilled at home and through purchases', 'grain', H.foodFill[g], { unit: 'pct' }));
  const word = lam >= 4 ? 'Prosperous and above' : lam >= 1 ? `${LEVEL_WORDS[Math.min(3, Math.floor(lam))]} reached` : 'Below Subsistence';
  if (hasWl) {
    const wl = H.wl[g], sol = people.solOf(w, g), b = Math.floor(lamOfWl(wl));
    if (sol !== wl) lines.push(info('health', 'Health System effect on living standard', 'level', sol - wl, { unit: 'qty' }));
    const at = LP.needs.packages ? 'weekly needs follow the wealth level' : b >= 4 ? 'Prosperous' : b >= 1 ? `${LEVEL_WORDS[b - 1]} Pop Needs reached` : 'below the Subsistence Pop Needs';
    return { id, title: `Standard of Living: ${pname(t, p)} in ${sname(t, s)}`, icon: 'level', unit: 'qty', value: sol, sum: false, lines,
      hint: `Level ${Math.round(sol)} of 99 (spending level ${wl}): ${at}. It climbs or falls a few levels a week as income covers the next level of Pop Needs or not.`,
      links: [`wage:${sid(t, s)}:${pid(t, p)}`, `realwage:${sid(t, s)}:${pid(t, p)}`, `fed:${sid(t, s)}`, `mix:${sid(t, s)}`] };
  }
  return { id, title: `Living level: ${pname(t, p)} in ${sname(t, s)}`, icon: 'basket', unit: 'ratio', value: lam, sum: false, lines,
    hint: `${word}. Level k + share of the way to the next level of Pop Needs (0 = nothing, 1 Subsistence, 2 Basic, 3 Comfortable, 4 Prosperous).`,
    links: [`wage:${sid(t, s)}:${pid(t, p)}`, `realwage:${sid(t, s)}:${pid(t, p)}`, `fed:${sid(t, s)}`, `mix:${sid(t, s)}`] };
}

// ---------------------------------------------------------------- population

/** literacy:s -> heads-weighted mean over professions (exact ledger by profession); literacy:s:p -> one group. */
function literacy(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables;
  const n = t.states.index?.get(args[0]) == null ? t.nations.index?.get(args[0]) : undefined;
  if (n != null) return literacyNation(env, n, id);
  const s = stateOf(t, args[0]), nP = nProfOf(w), H = w.households;
  const sr = w.progress?.svc?.schoolRate?.[s];
  const school = [info('school', 'Schools institution: law rate × institution size (literacy moves toward it)', 'book', sr ?? null, { unit: 'pct' }),
    info('step', `Each year-end literacy closes ${Math.round(POP.LIT_STEP * 100)}% of the gap to the school rate`, 'calendar', null, { word: true })];
  if (args[1] != null && args[1] !== '') {
    const p = profOf(t, args[1]);
    return { id, title: `Literacy: ${pname(t, p)} in ${sname(t, s)}`, icon: 'book', unit: 'pct', value: people.literacy(w, s, p), sum: false,
      lines: school, links: [`literacy:${sid(t, s)}`] };
  }
  let h = 0; for (let p = 0; p < nP; p++) h += H.heads[s * nP + p];
  const parts = [];
  let v = 0;
  for (let p = 0; p < nP; p++) {
    const x = H.heads[s * nP + p];
    if (!(x > 0) || !(h > 0)) continue;
    const c = x * people.literacy(w, s, p) / h;
    v += c;
    parts.push(line(`p_${pid(t, p)}`, `${pname(t, p)} (${Math.round(100 * x / h)}% of people)`, 'book', c, { link: `literacy:${sid(t, s)}:${pid(t, p)}` }));
  }
  const lines = ledger(v, parts, { key: 'other', label: 'Other', icon: 'info' });
  return { id, title: `Literacy in ${sname(t, s)}`, icon: 'book', unit: 'pct', value: v, sum: true, lines: [...lines, ...school], extraInfo: school.length,
    hint: 'Share of people who read: each profession weighted by its people.', links: [] };
}

/** fed:s -> heads-weighted fed share of the state's groups (households.foodFill: own plot + bought ÷ needed), each profession's own share and the starvation shares; markets.hhFill when nobody lives there. */
function fed(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, s = stateOf(t, args[0]), LP = labourParams(t), H = w.households;
  const g = stapleGood(t, LP), nG = w.dims.nGoods;
  const v = people.fedState(w, s, g >= 0 ? w.markets.hhFill[s * nG + g] : 1);
  const lines = [];
  for (let p = 0; p < LP.nP; p++) {
    const k = s * LP.nP + p;
    if (H.heads[k] > 0) lines.push(info(`p_${pid(t, p)}`, `${pname(t, p)}: staple (own plot + bought) ÷ needed`, 'grain', H.foodFill[k], { unit: 'pct' }));
  }
  if (w.pop?.on) {
    const st = stateStarvation(w, s);   // Victoria 3 food security: starving under 40% fed, severe under 20%; famine at 35% and 15% of the people
    if (st.heads > 0) {
      lines.push(info('starving', `People starving (food security under ${Math.round(POP.STARVE * 100)}%; famine at ${Math.round(POP.FAM_SHARE * 100)}%)`, 'warning', st.starving / st.heads, { unit: 'pct' }));
      lines.push(info('severe', `People severely starving (under ${Math.round(POP.SEVERE * 100)}%; famine at ${Math.round(POP.FAM_SEVERE * 100)}%)`, 'warning', st.severe / st.heads, { unit: 'pct' }));
    }
    lines.push(info('famine', 'State in famine', 'warning', w.pop.famState?.[s] ? 1 : 0, { unit: 'qty' }));
  }
  const gid = g >= 0 ? t.goods.rows[g].id : null;
  return { id, title: `Fed in ${sname(t, s)}`, icon: 'grain', unit: 'pct', value: v, sum: false, lines: lines.slice(0, 12),
    spark: { field: 'fed', axis: 'S', index: s }, hint: gid ? `Pops' ${gid}: share of their staple they ate this week, from their own plots or bought.` : undefined,
    links: gid ? [`price:${sid(t, s)}:${gid}`, `ration:${sid(t, s)}:${gid}`] : [] };
}

/** disease:s -> cholera weeks left, disease pressure, the last outbreak record. */
function disease(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, s = stateOf(t, args[0]);
  needPop(w);
  const P = w.pop, rec = env.hist?.reasons({ kinds: ['disease'], actor: { id: sid(t, s) }, limit: 1 })?.[0] ?? null;
  const lines = [info('weeks', 'Cholera: weeks left of the outbreak', 'warning', P.cholera[s], { unit: 'weeks' }),
    info('pressure', 'Disease pressure (0-100)', 'gauge', P.pressure[s], { unit: 'qty' }),
    info('slum', 'Share of city people in slums (last month)', 'state', P.month[s * NCOL_MONTH + COL.SLUM], { unit: 'pct' }),
    info('epi', 'Died of epidemics last month', 'cross', P.month[s * NCOL_MONTH + COL.EPI], { unit: 'qty' })];
  for (const b of rec?.because ?? []) lines.push(info(`b_${b.factor}`, `Last outbreak (wk ${rec.week}): ${b.factor.replace(/_/g, ' ')}`, 'info', b.value, { unit: 'qty' }));
  return { id, title: `Disease in ${sname(t, s)}`, icon: 'warning', unit: 'weeks', value: P.cholera[s], sum: false, lines: lines.slice(0, 12),
    hint: P.cholera[s] > 0 ? 'Cholera is running here.' : 'No outbreak now.', links: [`deaths:${sid(t, s)}`, `rent:${sid(t, s)}`] };
}

/** rent:s -> the Lodging service price (its own ledger: sprice) with places, rent memory and the Housing law cap. */
function rent(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, s = stateOf(t, args[0]);
  const svc = listServices(t), k = svc.findIndex((r) => r.id === 'lodging');
  if (k < 0) return { id, title: `Rent in ${sname(t, s)}`, icon: 'coin', unit: 'money', value: null, sum: false, lines: [],
    hint: 'This map has no Lodging service: no rent is paid.', links: [] };
  const v = w.services.price[s * svc.length + k], P = w.pop?.on ? w.pop : null;
  const lines = [info('price', 'Lodging price (a place a month)', 'coin', v, { unit: 'money', link: `sprice:${sid(t, s)}:lodging` })];
  if (P) {
    const nP = nProfOf(w);
    let city = 0; for (let p = 0; p < nP; p++) city += P.city[s * nP + p];
    lines.push(info('places', 'Places in lodging houses', 'state', P.places[s], { unit: 'qty' }),
      info('city', 'City people (thousands)', 'people', city, { unit: 'qty' }),
      info('avg', 'Rent remembered (slow average)', 'timer', P.rentAvg[s], { unit: 'money' }),
      info('cap', 'Rent cap (Housing law: rent control)', 'lock', P.rentCap[s] > 0 ? P.rentCap[s] : null, { unit: 'money' }));
  }
  return { id, title: `Rent in ${sname(t, s)}`, icon: 'coin', unit: 'money', value: v, sum: false, lines,
    links: [`sprice:${sid(t, s)}:lodging`, `disease:${sid(t, s)}`],
    hint: 'More lodging places (build Tenements here) lower it; more city people raise it. Rent control in the Housing law caps it.' };
}

/** deaths:s -> last month: normal deaths + epidemic deaths (pop.month columns), with the death rate. */
function deaths(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, s = stateOf(t, args[0]);
  needPop(w);
  const P = w.pop, o = s * NCOL_MONTH, nP = nProfOf(w);
  const died = P.month[o + COL.DIED], epi = P.month[o + COL.EPI];
  const lines = ledger(died + epi, [line('normal', 'Deaths (age, food, city life)', 'cross', died)],
    { key: 'epidemic', label: 'Died of epidemics', icon: 'warning' });
  let r = 0, N = 0;
  for (let p = 0; p < nP; p++) { const g = s * nP + p, x = P.n[g * 3] + P.n[g * 3 + 1] + P.n[g * 3 + 2]; r += P.dRate[g] * x; N += x; }
  const extra = [info('rate', 'Death rate a year per 1,000 (people-weighted)', 'cross', N > 0 ? r / N : null, { unit: 'qty' }),
    info('births', 'Born last month', 'people', P.month[o + COL.BORN], { unit: 'qty' }), ...blocInfo(w, w.states.nation[s], ['mortality'])];
  return { id, title: `Deaths in ${sname(t, s)} last month`, icon: 'cross', unit: 'qty', value: died + epi, sum: true, lines: [...lines, ...extra],
    extraInfo: extra.length, hint: 'Hunger raises deaths up to 4 times; city slums add more; the Health System lowers them.',
    links: [`fed:${sid(t, s)}`, `disease:${sid(t, s)}`] };
}

/** migration:s -> net people in last month: + in − out − emigrated + immigrated + returned (pop.month columns). */
function migration(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, s = stateOf(t, args[0]);
  needPop(w);
  const M = w.pop.month, o = s * NCOL_MONTH;
  const parts = [line('in', 'Moved in from other states', 'migration', M[o + COL.IN]), line('out', 'Moved out to other states', 'migration', -M[o + COL.OUT]),
    line('emig', 'Emigrated overseas', 'ship', -M[o + COL.EMIG]), line('immig', 'Immigrants from overseas', 'ship', M[o + COL.IMMIG])];
  const net = M[o + COL.IN] - M[o + COL.OUT] - M[o + COL.EMIG] + M[o + COL.IMMIG] + M[o + COL.RET];
  const lines = ledger(net, parts, { key: 'returned', label: 'Returned from overseas', icon: 'ship' });
  // night 3 (bible s.13 "migration ledger: in and out by state … and reason"): where they went in the last month (the
  // move records, summed by destination), then the last move's reasons in words ("p home 2.42; p dest 5.15" was jargon)
  const since = w.week - 5, me = sid(t, s);
  // history queries return at most 200 records: filter by actor / target and week in the query itself
  const recs = env.hist?.reasons({ kinds: ['migrate'], actor: { id: me }, from: since, limit: 200 }) ?? [];
  const inRecs = env.hist?.reasons({ kinds: ['migrate'], acts: ['move'], target: { type: 'state', id: me }, from: since, limit: 200 }) ?? [];
  const stName = (x) => t.states.rows.find((r) => r.id === x)?.name ?? x;
  const sumBy = (list, key) => { const m = new Map(); for (const r of list) if (r.amount > 0) { const k = key(r); if (k) m.set(k, (m.get(k) ?? 0) + r.amount); } return [...m.entries()].sort((a, b) => b[1] - a[1]); };
  // the four largest, then the rest in one line, so From (and To) add up to the moved-in (moved-out) line
  const topRest = (list, pre, word) => {
    const top = list.slice(0, 4).filter(([, q]) => q >= 0.005), rest = list.slice(top.length), q = rest.reduce((a, [, v]) => a + v, 0);
    return [...top.map(([x, v]) => info(`${pre}_${x}`, `${word} ${stName(x)}`, 'migration', v, { unit: 'heads', link: `migration:${x}` })),
      ...(q >= 0.005 ? [info(`${pre}_rest`, `${word} ${rest.length} other state${rest.length === 1 ? '' : 's'}`, 'migration', q, { unit: 'heads' })] : [])];
  };
  const extra = [
    ...topRest(sumBy(inRecs, (r) => r.actor?.id), 'from', 'From'),
    ...topRest(sumBy(recs.filter((r) => r.act === 'move' && r.target?.type === 'state'), (r) => r.target.id), 'to', 'To'),
    ...blocInfo(w, w.states.nation[s], ['quota', 'attract', 'wide']),   // Freedom of movement: who may leave a month, the pull of members' states
  ];
  const N = stateN(w, s);
  if (N > 0) {
    const mo = w.pop.month, o = s * NCOL_MONTH;
    const out = mo && mo.length === w.dims.nStates * NCOL_MONTH ? (mo[o + COL.OUT] + mo[o + COL.EMIG]) : 0;
    const lim = moveLimit(w, s, N);
    const full = w.pop.outNoted?.[s] < 1;
    extra.push(info('cap_limit', `Moved out this month: ${Math.round(out * 10) / 10} of a limit of ${Math.round(lim * 10) / 10}${full ? ' (limit reached)' : ''}`,
      full ? 'warning' : 'timer', lim > 0 ? out / lim : 0, { unit: 'pct' }));
  }
  const rec = recs[0] ?? null;
  const WORDS = { gap: 'how much better the move looked', p_home: 'prospects at home', p_dest: 'prospects there', cost_weeks: 'cost of the move (weeks of pay)' };
  if (rec) {
    const to = rec.target?.type === 'region' ? (t.overseas_regions?.rows?.find((r) => r.id === rec.target.id)?.name ?? rec.target.id) : rec.target?.type === 'state' ? (t.states.rows.find((r) => r.id === rec.target.id)?.name ?? rec.target.id) : null;
    (rec.because ?? []).filter((x) => WORDS[x.factor]).slice(0, 4).forEach((b, k) => {
      extra.push(info(`b_${b.factor}`, k === 0 ? `Last move (wk ${rec.week}${to ? `, to ${to}` : ''}): ${WORDS[b.factor]}` : `… ${WORDS[b.factor]}`, 'info', b.value, { unit: 'qty' }));
    });
  }
  return { id, title: `Migration in ${sname(t, s)} last month`, icon: 'migration', unit: 'heads', value: net, sum: true, lines: [...lines, ...extra],
    extraInfo: extra.length, hint: 'People move where prospects (wages and jobs, less the cost of the move) are better.',
    links: [`jobless:${sid(t, s)}`, `rent:${sid(t, s)}`] };
}

/**
 * mix:<s>  night 3, bible s.12 "Needs panel: each need group's fill, which goods filled it, and switches with reason
 * ('Grain at 1.7× normal: 30% switched to potatoes')": per need with more than one good, each good's share of what
 * households here buy for it (world.households.mix; it moves weekly toward weight ÷ price², core/households.js
 * mixStep) with its price against the local normal. A good not on sale here has share 0. Shares of a need sum to 1.
 */
function mix(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, s = stateOf(t, args[0]), H = w.households;
  const N = labourParams(t).needs, nG = w.dims.nGoods;
  if (!H?.mix || !N?.list) throw new Error('explain mix: pop spending mixes are not tracked in this game');
  const needName = (nid) => t.needs?.rows?.find((r) => r.id === nid)?.name ?? nid.replace(/_/g, ' ');
  const lines = [], moved = [];
  for (const n of N.list) {
    if (n.items.length < 2) continue;
    const sh = n.items.map((it) => H.mix[s * N.nSlots + it.slot] || 0);
    const tot = sh.reduce((a, b) => a + b, 0) || 1;
    n.items.forEach((it, j) => {
      const share = sh[j] / tot;
      if (!(share >= 0.005)) return;
      let rel = null, name = it.id;
      if (it.kind === 'good') {
        const i = s * nG + it.idx, base = w.markets.base?.[i] ?? t.goods.rows[it.idx].basePrice ?? 0;
        rel = base > 0 ? w.markets.price[i] / base : null;
        name = t.goods.rows[it.idx].name ?? it.id;
      } else name = t.services?.rows?.[it.idx]?.name ?? it.id;
      lines.push(info(`${n.id}:${it.id}`, `${needName(n.id)}: ${name}${rel != null ? ` at ${rel.toFixed(2)}× normal` : ''}`, it.kind === 'good' ? `g-${it.id}` : 'coin', share,
        { unit: 'pct', link: it.kind === 'good' ? `price:${t.states.rows[s].id}:${it.id}` : undefined }));
      if (j === 0 && rel != null && rel > 1.3 && share < 0.7) moved.push(`${name} at ${rel.toFixed(1)}× normal: ${Math.round((1 - share) * 100)}% of ${needName(n.id).toLowerCase()} bought as other goods`);
    });
  }
  return { id, title: `What people buy: ${t.states.rows[s].name ?? t.states.rows[s].id}`, icon: 'basket', unit: 'pct', value: null, sum: false, lines, links: [],
    hint: (moved.length ? `${moved.join('. ')}. ` : '') + 'Each week households adjust spending shares toward weighted sell orders. Minimum shares can create demand for goods in short supply.' };
}

/**
 * egap:<nation>:<profession> -> the Verdict's expectation gap (bible s.19.1; detail.losses gap): the heads-weighted living
 * level of the profession across the nation's states less the level an employed worker of it expects (households wlE). Sums.
 * Per-state info lines (largest groups first) link to that state's living standard.
 */
function egap(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = idx(t, 'nations', args[0]), p = profOf(t, args[1]);
  const H = w.households, nP = labourParams(t).nP, nS = w.dims.nStates;
  if (!H?.wl || !H?.wlE) throw new Error('explain: living levels (P10) are off in this game');
  let h = 0, a = 0, e = 0;
  const rows = [];
  for (let s = 0; s < nS; s++) {
    if (w.states.nation[s] !== n) continue;
    const g = s * nP + p, x = H.heads[g] || 0;
    if (!(x > 0)) continue;
    const sl = people.solOf(w, g);
    h += x; a += x * sl; e += x * (H.wlE[g] || 0);
    rows.push({ s, x, gap: sl - (H.wlE[g] || 0) });
  }
  const wl = h > 0 ? a / h : 0, ex = h > 0 ? e / h : 0;
  rows.sort((u, v) => v.x - u.x);
  const top = rows.filter((r) => r.x >= 0.05).slice(0, 8), kp = (x) => (x < 10 ? x.toFixed(1) : String(Math.round(x)));
  const lines = [...ledger(wl - ex, [line('wl', 'Living level (people-weighted)', 'basket', wl), line('expect', 'What an employed worker expects', 'worker', -ex)], { key: 'rounding', label: 'Rounding', icon: 'info' }),
    ...top.map((r) => info(`s_${sid(t, r.s)}`, `${sname(t, r.s)}: gap (${kp(r.x)}k people)`, 'state', r.gap, { unit: 'qty', link: `needs:${sid(t, r.s)}:${pid(t, p)}` }))];
  return { id, title: `Gap to Expected Standard of Living: ${pname(t, p)}, ${t.nations.rows[n]?.name ?? args[0]}`, icon: 'worker', unit: 'qty', value: wl - ex, sum: true, lines, extraInfo: top.length,
    hint: wl - ex < 0 ? 'Below zero: they live worse than their memory of work says they should.' : 'At or above what they expect.' };
}

/**
 * vital:<nation>:<births|deaths|natural|net> -> the Population screen's national rates (bible s.13): last month's count
 * over the nation's states, per 1,000 people a year (x 12 / people x 1000), people = household heads. A ledger: each state
 * adds its own month x 12 / national people x 1000, so the lines sum to the rate. Same columns as the snapshot's births,
 * deaths (age, food and epidemics), migIn (in + immigrants + returns) and migOut (out + emigrants).
 */
const VITAL = {
  births: ['Births', 'people', (M, o) => M[o + COL.BORN], () => null],
  deaths: ['Deaths', 'cross', (M, o) => M[o + COL.DIED] + M[o + COL.EPI], (s) => `deaths:${s}`],
  natural: ['Natural growth', 'people', (M, o) => M[o + COL.BORN] - M[o + COL.DIED] - M[o + COL.EPI], (s) => `deaths:${s}`],
  net: ['Net movement', 'migration', (M, o) => M[o + COL.IN] + M[o + COL.IMMIG] + M[o + COL.RET] - M[o + COL.OUT] - M[o + COL.EMIG], (s) => `migration:${s}`],
};
function vital(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = idx(t, 'nations', args[0]), m = String(args[1] ?? 'births'), V = VITAL[m];
  if (!V) throw new Error(`explain: vital measure "${m}" (births, deaths, natural, net)`);
  needPop(w);
  const H = w.households, nP = nProfOf(w), nS = w.dims.nStates, M = w.pop.month;
  let P = 0;
  const own = [];
  for (let s = 0; s < nS; s++) {
    if (w.states.nation[s] !== n) continue;
    let h = 0; for (let p = 0; p < nP; p++) h += H.heads[s * nP + p] || 0;
    P += h; own.push(s);
  }
  if (!(P > 0)) return { id, title: `${V[0]}: ${t.nations.rows[n]?.name ?? args[0]}`, icon: V[1], unit: 'permille', value: null, sum: false, lines: [], hint: 'No people counted yet.' };
  const per = (x) => x * 12 / P * 1000;
  const parts = own.map((s) => ({ s, v: per(V[2](M, s * NCOL_MONTH)) })).sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
  const value = parts.reduce((a, x) => a + x.v, 0);
  const top = parts.slice(0, 8), rest = parts.slice(8).reduce((a, x) => a + x.v, 0);
  const lines = ledger(value, [...top.map((x) => line(`s_${sid(t, x.s)}`, sname(t, x.s), 'state', x.v, V[3](sid(t, x.s)) ? { link: V[3](sid(t, x.s)) } : {})),
    ...(parts.length > 8 ? [line('rest', `${parts.length - 8} more states`, 'state', rest)] : [])], { key: 'rounding', label: 'Rounding', icon: 'info' });
  return { id, title: `${V[0]}: ${t.nations.rows[n]?.name ?? args[0]}`, icon: V[1], unit: 'permille', value, sum: true, lines,
    hint: 'Last month, per 1,000 people a year: each state adds its own month against the whole nation\'s people.' };
}

/** literacy:<nation> -> the top bar's literacy: each state's literacy weighted by its people (night 3, bible s.2). */
function literacyNation(env, n, id) {
  const { sim } = env, w = sim.world, t = sim.tables, nP = nProfOf(w), H = w.households, rows = [];
  let pop = 0;
  for (let s = 0; s < w.dims.nStates; s++) {
    if (w.states.nation[s] !== n) continue;
    let h = 0, r = 0;
    for (let p = 0; p < nP; p++) { const x = H.heads[s * nP + p] || 0; h += x; r += x * people.literacy(w, s, p); }
    if (h > 0) { rows.push([s, h, r / h]); pop += h; }
  }
  rows.sort((a, b) => b[1] - a[1]);
  const parts = rows.map(([s, h, l]) => line(`s_${sid(t, s)}`, `${sname(t, s)}: ${(100 * l).toFixed(l < 0.1 ? 1 : 0)}% read (${Math.round(100 * h / pop)}% of people)`, 'book', h * l / pop, { link: `literacy:${sid(t, s)}` }));
  const v = parts.reduce((a, l) => a + l.sign * l.value, 0);
  return { id, title: `Literacy in ${t.nations.rows[n].name ?? t.nations.rows[n].id}`, icon: 'book', unit: 'pct', value: v, sum: true, lines: parts,
    hint: 'Share of your people who read: each state weighted by its people. Schools and universities raise it at each year end.', links: [] };
}

/** pop:<state> -> the state's people (thousands) by profession: the State screen's "people" figure (bible s.0.4, night 3). */
function pop(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, H = w.households;
  if (!H?.heads) throw new Error('explain pop: people are not tracked in this game');
  const nP = H.heads.length / w.dims.nStates, rows = [];
  const n = t.states.index?.get(args[0]) == null ? t.nations.index?.get(args[0]) : undefined;
  if (n != null) {   // pop:<nation> -> the top bar's "people in your states", state by state
    for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === n) { let h = 0; for (let p = 0; p < nP; p++) h += H.heads[s * nP + p] || 0; if (h > 0) rows.push([s, h]); }
    rows.sort((a, b) => b[1] - a[1]);
    const tot = rows.reduce((a, [, h]) => a + h, 0);
    return { id, title: `People of ${t.nations.rows[n].name ?? t.nations.rows[n].id}`, icon: 'people', unit: 'heads', value: tot, sum: true,
      lines: rows.map(([s, h]) => line(`s_${sid(t, s)}`, sname(t, s), 'state', h, { link: `pop:${sid(t, s)}` })), links: [`vital:${t.nations.rows[n].id}:net`],
      hint: 'Everyone living in your states (thousands). Each state opens its people by profession.' };
  }
  const s = stateOf(t, args[0]);
  for (let p = 0; p < nP; p++) { const h = H.heads[s * nP + p] || 0; if (h > 0) rows.push([p, h]); }
  rows.sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((a, [, h]) => a + h, 0);
  const lines = rows.map(([p, h]) => line(`p_${pid(t, p)}`, pname(t, p), 'people', h, { link: `needs:${sid(t, s)}:${pid(t, p)}` }));
  return { id, title: `People of ${sname(t, s)}`, icon: 'people', unit: 'heads', value: total, sum: true, lines,
    links: [`migration:${sid(t, s)}`, `jobless:${sid(t, s)}`], hint: 'Everyone living here, by profession (thousands). Each opens that profession\'s standard of living.' };
}

export const EXPLAIN = { pop, wage, realwage, jobless, moves, needs, literacy, fed, disease, rent, deaths, migration, mix, egap, vital };
