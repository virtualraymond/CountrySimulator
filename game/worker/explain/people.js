// Explain entries: people (P4; specs/P9-screens.md s.5.2 last row: wage, realwage, jobless, moves, needs, literacy,
// deaths, fed, disease, rent, migration). Read-only: every number is a world field or the output of an exported core
// helper (labour/market.js targetWage / shareTarget / plotFloor / workers, households.js statePrices / groupQ / costs,
// people.js façade, pop columns). Formulas: specs/P4-labour.md s.4.4, s.5; specs/P4-population.md s.5-8.
//
// Ids: a state may be given as an id or dense index; `jobless` also takes a nation (topbar: the nation's sum).
//   wage:<s>:<p>   realwage:<s>:<p>   needs:<s>:<p>   jobless:<s|n>   literacy:<s>[:<p>]   fed:<s>   disease:<s>
//   rent:<s>   deaths:<s>   migration:<s>   moves:<s>

import { line, info, ledger, idx } from './lines.js';
import { HOOKS } from '../../core/hooks.js';
import { labourParams, stapleGood, STICKY, RISE, GUARD, WAGE_NOTE, P10, expectedWl } from '../../core/labour/params.js';
import { targetWage, shareTarget, plotFloor, workers, linesOf } from '../../core/labour/market.js';
import { statePrices, groupQ, costs, nProfOf } from '../../core/households.js';
import * as people from '../../core/people.js';
import { COL, NCOL_MONTH, POP } from '../../core/pop/params.js';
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
  const extra = [info('employed', 'Employed in private buildings (staff units)', 'worker', den, { unit: 'qty' }),
    info('plot', 'A family plot yields a worker (the outside option)', 'plot', L.plotWage?.[s] ?? pf, { unit: 'money' }),
    info('relief', 'Floor: poor relief per worker', 'life-ring', HOOKS.reliefPerWorker(w, s), { unit: 'money' }),
    info('law_floor', 'Floor: minimum wage or union rate (laws)', 'scales', HOOKS.lawWageFloor(w, s, p), { unit: 'money' })];
  return { id, title: `Going wage: ${pname(t, p)} in ${sid(t, s)}`, icon: 'coin', unit: 'money', value: v, sum: true,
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
    { key: 'this_month', label: 'Moved this month (openings vs job seekers, drift, floors)', icon: 'trend' });
  const D = L.openUp[g] + L.openProd[g], Lw = LP.WP[p] ? workers(w, LP, s, p) : 0;
  const has12 = L.months >= 1 && L.va12[s] > 0, share12 = has12 ? L.wb12[s] / L.va12[s] : null;
  const pf = LP.co >= 0 && p !== LP.sv && H.heads[s * LP.nP + LP.co] > 0 ? plotFloor(w, t, s) : 0;
  const extra = [
    info('openings', 'Openings this week (staff units)', 'hard-hat', D),
    info('seekers', 'Workers of this profession (staff units)', 'worker', Lw),
    info('target', 'Where the market pulls it (target wage)', 'trend', LP.WP[p] ? targetWage(v, D, Lw) : null, { unit: 'money' }),
    info('rise', `Rises close ${Math.round(RISE * 100)}% of the gap a week; falls at once`, 'info', null, { word: true }),
    info('share12', `Wages ÷ value added, 12 months (no raise at ${Math.round(GUARD * 100)}% or more)`, 'coin', share12, { unit: 'pct' }),
    info('share_target', 'Share the month-end drift steers to (laws)', 'scales', shareTarget(w, n), { unit: 'pct' }),
    info('sticky', `Sticky floor: ${Math.round(STICKY * 100)}% of the month-start wage`, 'lock', STICKY * L.wageMonth[g], { unit: 'money' }),
    info('plot_floor', 'Floor: what a Cottager plot yields', 'grain', pf, { unit: 'money' }),
    info('relief', 'Floor: poor relief per worker', 'life-ring', HOOKS.reliefPerWorker(w, s), { unit: 'money' }),
    info('law_floor', 'Floor: minimum wage or union rate (laws)', 'scales', p === LP.sv ? 0 : HOOKS.lawWageFloor(w, s, p), { unit: 'money' }),
  ];
  return { id, title: `Going wage: ${pname(t, p)} in ${sid(t, s)}`, icon: 'coin', unit: 'money', value: v, sum: true,
    lines: [...lines, ...extra], extraInfo: extra.length,
    hint: LP.WP[p] ? `A wage reason is recorded on a ${Math.round(WAGE_NOTE * 100)}% move.` : 'Not a wage profession: income comes from plots or ownership.',
    links: [`realwage:${sid(t, s)}:${pid(t, p)}`, `jobless:${sid(t, s)}`, `needs:${sid(t, s)}:${pid(t, p)}`] };
}

/** realwage:s:p -> wage ÷ cpi (R5: the Basic basket at this week's prices ÷ at base prices). */
function realwage(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, s = stateOf(t, args[0]), p = profOf(t, args[1]);
  const LP = labourParams(t), g = s * LP.nP + p, wg = w.labour.wage[g], cpi = w.households.cpi[s];
  return { id, title: `Real wage: ${pname(t, p)} in ${sid(t, s)}`, icon: 'coin', unit: 'money', value: cpi > 0 ? wg / cpi : 0, sum: false,
    lines: [info('wage', 'Going wage a week', 'coin', wg, { unit: 'money', link: `wage:${sid(t, s)}:${pid(t, p)}` }),
      info('cpi', '÷ cost of living (Basic basket now ÷ at base prices)', 'basket', cpi, { unit: 'ratio' })],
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
    const extra = [info('labour', 'Workers (staff units)', 'people', lab, { unit: 'qty' }),
      info('rate', 'Jobless share', 'worker', lab > 0 ? H.jobless[s] / lab : 0, { unit: 'pct' })];
    if (H.onPlotS) extra.push(info('plots', 'On family plots (at work, not counted)', 'plot', H.onPlotS[s], { unit: 'qty', link: `plots:${sid(t, s)}` }));
    if (w.fiscal?.jobs) extra.push(info('works', 'Works programme crews wanted here', 'shovel-rail', w.fiscal.jobs[s], { unit: 'qty' }));
    return { id, title: `Jobless in ${sid(t, s)}`, icon: 'worker', unit: 'qty', value: H.jobless[s], sum: true, lines: [...lines, ...extra],
      extraInfo: extra.length, spark: { field: 'jobless', axis: 'S', index: s }, hint: 'Workers of a wage profession with no job and no family plot this week.',
      links: [`wage:${sid(t, s)}:${pid(t, labourParams(t).generic)}`, H.onPlotS ? `plots:${sid(t, s)}` : null, `unrest:${sid(t, s)}`] };
  }
  const n = at.n, parts = [];
  let lab = 0;
  for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === n) { parts.push(line(`s_${sid(t, s)}`, sid(t, s), 'state', H.jobless[s], { link: `jobless:${sid(t, s)}` })); lab += H.labour[s]; }
  let tot = 0; for (const x of parts) tot += x.value;
  const lines = ledger(tot, parts, { key: 'other', label: 'Other', icon: 'info' });
  const extra = [info('labour', 'Workers (staff units)', 'people', lab, { unit: 'qty' }), info('rate', 'Jobless share', 'worker', lab > 0 ? tot / lab : 0, { unit: 'pct' })];
  if (H.onPlotS) {
    let op = 0; for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === n) op += H.onPlotS[s];
    extra.push(info('plots', 'On family plots (at work, not counted)', 'plot', op, { unit: 'qty', link: `plots:${t.nations.rows[n].id}` }));
  }
  if (w.fiscal?.works) extra.push(info('works', 'Works programme', 'shovel-rail', w.fiscal.works[n] ? 'on' : 'off', { word: true }));
  return { id, title: `Jobless in ${t.nations.rows[n].id}`, icon: 'worker', unit: 'qty', value: tot, sum: true, lines: [...lines, ...extra],
    extraInfo: extra.length, links: [w.fiscal ? `works:${t.nations.rows[n].id}` : null, H.onPlotS ? `plots:${t.nations.rows[n].id}` : null] };
}

/** moves:s -> profession moves of the last 13 weeks (P4-pop 'profession' records; monthly rule, no ledger). */
function moves(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, s = stateOf(t, args[0]);
  const recs = env.hist?.reasons({ kinds: ['profession'], actor: { id: sid(t, s) }, from: w.week - 13, limit: 20 }) ?? [];
  const lines = recs.slice(0, 8).map((r, i) => info(`r${i}`, `wk ${r.week}: ${r.act} to ${r.target?.id ?? '?'}`, r.act === 'promote' ? 'up' : 'down', r.amount ?? null, { unit: 'qty' }));
  return { id, title: `Job moves in ${sid(t, s)}`, icon: 'worker', unit: 'qty', value: recs.length, sum: false, lines,
    hint: recs.length ? 'People change profession at month ends when wages or openings differ.' : 'No profession moves recorded in the last 13 weeks.',
    links: [`jobless:${sid(t, s)}`] };
}

// ---------------------------------------------------------------- needs and living level

/**
 * needs:s:p -> living-standard level 0..99 (P10 s.7, owner decision: 99 levels; λ = level ÷ 24.75) with the basket costs
 * at this week's prices (statePrices / groupQ / costs), the expected level of the profession (owner Q6) and the ratio
 * buildings steer wages by. Old worlds without levels: λ 0..4 (P4 s.5.3).
 */
function needs(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, s = stateOf(t, args[0]), p = profOf(t, args[1]);
  const LP = labourParams(t), H = w.households, g = s * LP.nP + p, heads = H.heads[g];
  const lam = H.level[g], hasWl = !!H.wl;
  const lines = [];
  if (hasWl) {
    const Wg = LP.WP[p] ? workers(w, LP, s, p) : 0;
    const sub = p === LP.co ? 1 : LP.WP[p] && Wg > 0 && H.onPlot ? Math.min(1, H.onPlot[g] / Wg) : 0;
    const wlE = expectedWl(LP, p, people.literacy(w, s, p), sub);
    lines.push(info('basket', 'Basket position (level ÷ 24.75: 1 Subsistence, 2 Basic, 3 Comfortable, 4 Prosperous)', 'basket', H.wl[g] / P10.WL_PER, { unit: 'ratio' }),
      info('expected', 'Expected level for this profession (strata and literacy)', 'level', wlE, { unit: 'qty' }),
      info('rho', "Level ÷ employers' target (2/3 of expected): raise at 0.9 or less, cut at 1.2 or more", 'scales', H.rho?.[g] ?? null, { unit: 'ratio' }));
  }
  lines.push(info('income', 'Income a head this week', 'coin', heads > 0 ? H.incomeLast[g] / heads : 0, { unit: 'money' }),
    info('spend', 'Planned spending a head this week', 'basket', heads > 0 ? H.spendPlan[g] / heads : 0, { unit: 'money' }));
  if (heads > 0) {
    const Wsv = LP.sv >= 0 ? workers(w, LP, s, LP.sv) : 0;
    const eSv = Wsv > 0 ? Math.min(1, H.employed[s * LP.nP + LP.sv] / Wsv) : 0;
    const pr = statePrices(w, t, LP, s), C = costs(LP, groupQ(w, LP, s, p, eSv), pr.Pn, pr.Psv, heads);
    for (let k = 0; k < 4; k++) lines.push(info(`c${k}`, `${LEVEL_WORDS[k]} basket a head (this week's prices)`, 'basket', C[k] / heads, { unit: 'money' }));
  }
  lines.push(info('food', 'Staple food (own plot + bought) ÷ needed', 'grain', H.foodFill[g], { unit: 'pct' }));
  const word = lam >= 4 ? 'Prosperous and above' : lam >= 1 ? `${LEVEL_WORDS[Math.min(3, Math.floor(lam))]} reached` : 'Below Subsistence';
  if (hasWl) {
    const wl = H.wl[g], b = Math.floor(wl / P10.WL_PER);
    const at = b >= 4 ? 'Prosperous' : b >= 1 ? `${LEVEL_WORDS[b - 1]} basket reached` : 'below the Subsistence basket';
    return { id, title: `Living standard: ${pname(t, p)} in ${sid(t, s)}`, icon: 'level', unit: 'qty', value: wl, sum: false, lines,
      hint: `Level ${wl} of 99: ${at}. It climbs or falls a few levels a week as income covers the next basket or not.`,
      links: [`wage:${sid(t, s)}:${pid(t, p)}`, `realwage:${sid(t, s)}:${pid(t, p)}`, `fed:${sid(t, s)}`] };
  }
  return { id, title: `Living level: ${pname(t, p)} in ${sid(t, s)}`, icon: 'basket', unit: 'ratio', value: lam, sum: false, lines,
    hint: `${word}. Level k + share of the way to the next basket (0 = nothing, 1 Subsistence, 2 Basic, 3 Comfortable, 4 Prosperous).`,
    links: [`wage:${sid(t, s)}:${pid(t, p)}`, `realwage:${sid(t, s)}:${pid(t, p)}`, `fed:${sid(t, s)}`] };
}

// ---------------------------------------------------------------- population

/** literacy:s -> heads-weighted mean over professions (exact ledger by profession); literacy:s:p -> one group. */
function literacy(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, s = stateOf(t, args[0]), nP = nProfOf(w), H = w.households;
  const sr = w.progress?.svc?.schoolRate?.[s];
  const school = [info('school', 'School places ÷ children (literacy moves toward it)', 'book', sr ?? null, { unit: 'pct' }),
    info('step', `Each year-end literacy closes ${Math.round(POP.LIT_STEP * 100)}% of the gap to the school rate`, 'calendar', null, { word: true })];
  if (args[1] != null && args[1] !== '') {
    const p = profOf(t, args[1]);
    return { id, title: `Literacy: ${pname(t, p)} in ${sid(t, s)}`, icon: 'book', unit: 'pct', value: people.literacy(w, s, p), sum: false,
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
  return { id, title: `Literacy in ${sid(t, s)}`, icon: 'book', unit: 'pct', value: v, sum: true, lines: [...lines, ...school], extraInfo: school.length,
    hint: 'Share of people who read: each profession weighted by its people.', links: [] };
}

/** fed:s -> heads-weighted fed share of the state's groups (households.foodFill: own plot + bought ÷ needed; the famine
 *  counters read it), each profession's own share and the famine counters; markets.hhFill when nobody lives there. */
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
    let fam = 0; for (let p = 0; p < LP.nP; p++) fam += w.pop.famine[s * LP.nP + p] ? 1 : 0;
    lines.push(info('famine', `Professions in famine (fed < ${Math.round(POP.FAM_IN * 100)}% for ${POP.FAM_WEEKS} weeks)`, 'warning', fam, { unit: 'qty' }));
  }
  const gid = g >= 0 ? t.goods.rows[g].id : null;
  return { id, title: `Fed in ${sid(t, s)}`, icon: 'grain', unit: 'pct', value: v, sum: false, lines: lines.slice(0, 12),
    spark: { field: 'fed', axis: 'S', index: s }, hint: gid ? `Households' ${gid}: share of their staple they ate this week, from their own plots or bought.` : undefined,
    links: gid ? [`price:${sid(t, s)}:${gid}`, `ration:${sid(t, s)}:${gid}`] : [] };
}

/** disease:s -> cholera weeks left, sanitation pressure and cover, the last outbreak record. */
function disease(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, s = stateOf(t, args[0]);
  needPop(w);
  const P = w.pop, rec = env.hist?.reasons({ kinds: ['disease'], actor: { id: sid(t, s) }, limit: 1 })?.[0] ?? null;
  const lines = [info('weeks', 'Cholera: weeks left of the outbreak', 'warning', P.cholera[s], { unit: 'weeks' }),
    info('pressure', 'Sanitation pressure (0-100)', 'gauge', P.pressure[s], { unit: 'qty' }),
    info('cover', 'Sanitation cover of city people', 'bandage', P.cov[s], { unit: 'pct' }),
    info('slum', 'Share of city people in slums (last month)', 'state', P.month[s * NCOL_MONTH + COL.SLUM], { unit: 'pct' }),
    info('epi', 'Died of epidemics last month', 'cross', P.month[s * NCOL_MONTH + COL.EPI], { unit: 'qty' })];
  for (const b of rec?.because ?? []) lines.push(info(`b_${b.factor}`, `Last outbreak (wk ${rec.week}): ${b.factor.replace(/_/g, ' ')}`, 'info', b.value, { unit: 'qty' }));
  return { id, title: `Disease in ${sid(t, s)}`, icon: 'warning', unit: 'weeks', value: P.cholera[s], sum: false, lines: lines.slice(0, 12),
    hint: P.cholera[s] > 0 ? 'Cholera is running here.' : 'No outbreak now.', links: [`deaths:${sid(t, s)}`, `rent:${sid(t, s)}`] };
}

/** rent:s -> the Lodging service price (its own ledger: sprice) with places, rent memory and the Housing law cap. */
function rent(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, s = stateOf(t, args[0]);
  const svc = listServices(t), k = svc.findIndex((r) => r.id === 'lodging');
  if (k < 0) return { id, title: `Rent in ${sid(t, s)}`, icon: 'coin', unit: 'money', value: null, sum: false, lines: [],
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
  return { id, title: `Rent in ${sid(t, s)}`, icon: 'coin', unit: 'money', value: v, sum: false, lines,
    links: [`sprice:${sid(t, s)}:lodging`, `disease:${sid(t, s)}`] };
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
    info('births', 'Born last month', 'people', P.month[o + COL.BORN], { unit: 'qty' })];
  return { id, title: `Deaths in ${sid(t, s)} last month`, icon: 'cross', unit: 'qty', value: died + epi, sum: true, lines: [...lines, ...extra],
    extraInfo: extra.length, hint: 'Hunger raises deaths up to 4 times; city slums and poor sanitation add more.',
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
  const rec = env.hist?.reasons({ kinds: ['migrate'], actor: { id: sid(t, s) }, limit: 1 })?.[0] ?? null;
  const extra = (rec?.because ?? []).slice(0, 4).map((b) => info(`b_${b.factor}`, `Last move (wk ${rec.week}): ${b.factor.replace(/_/g, ' ')}`, 'info', b.value, { unit: 'qty' }));
  return { id, title: `Migration in ${sid(t, s)} last month`, icon: 'migration', unit: 'qty', value: net, sum: true, lines: [...lines, ...extra],
    extraInfo: extra.length, hint: 'People move where prospects (wages and jobs, less the cost of the move) are better.',
    links: [`jobless:${sid(t, s)}`, `rent:${sid(t, s)}`] };
}

export const EXPLAIN = { wage, realwage, jobless, moves, needs, literacy, fed, disease, rent, deaths, migration };
