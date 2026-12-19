// Explain entries: research and the Verdict (P6; specs/P9-screens.md s.5.2 last row: rp, techcost, verdict, standing).
// Read-only: numbers from world.research / world.verdict / world.progress and exported helpers (research costOf,
// litPctOf; verdict WEIGHTS, EARLY_CAP; paths goalsOf, goalPoints). Formulas: specs/P6-research.md s.3,
// specs/P6-paths-verdict.md s.5-6.
//
//   rp:<n>              Innovation a week (Victoria 3's rule): base + universities + laboratories + Strong patents − above the literacy cap
//   techcost:<n>:<t>    cost now: base + Ahead of Time Penalty by skipped era − Schools cut − experience − spread (+ change since the snapshot)
//   verdict:<n>:<m>     m = total | weight | pros | welfare | knowledge | stability | destiny: exact ledgers of the parts
//   standing:<n>        100 × min(1, √(share of real output ÷ 20%))

import { line, info, ledger, idx } from './lines.js';
import { NSRC, costOf, aheadOf, AHEAD, litPctOf, PAT_STRONG_RP, innovationCap, innovationCapOf, capPrinciple, spreadMult } from '../../core/research/research.js';
import { treeOf } from '../../core/research/tree.js';
import { WEIGHTS, EARLY_CAP, TECHS_DEFAULT } from '../../core/progress/verdict.js';
import { goalsOf, goalPoints } from '../../core/progress/paths.js';
import { dateOf } from '../../core/state.js';
import { blocInfo } from './blocfx.js';

const SRC = [['base', 'Base', 'laurel'], ['uni', 'Universities (1 a staffed level, 1.5 with The research seminar)', 'book'],
  ['lab', 'Laboratories (2 a staffed level)', 'gear-run'], ['patents', `Strong patents (× ${PAT_STRONG_RP})`, 'scroll'],
  ['cap', 'Above the literacy cap (goes to tech spread)', 'lock']];
const nationOf = (t, x) => idx(t, 'nations', x);
const nid = (t, n) => t.nations.rows[n].id;
const needResearch = (w) => { if (!w.research) throw new Error('explain: research (P6) is off in this game (no techs table)'); };
const needVerdict = (w) => { if (!w.verdict || !w.progress) throw new Error('explain: the Verdict (P6) is off in this game'); };

/** rp:n -> research.rate = Σ src (base, universities, laboratories, patents, minus what is above the cap). */
function rp(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  needResearch(w);
  const R = w.research, v = R.rate[n];
  const parts = SRC.map(([k, label, ic], i) => line(k, label, ic, R.src[n * NSRC + i])).filter((p, i) => i < 2 || Math.abs(R.src[n * NSRC + i]) > 1e-9);   // base and universities always
  const lines = ledger(v, parts, { key: 'rounding', label: 'Rounding', icon: 'info' });
  const lit = litPctOf(w, n), over = Math.max(0, -R.src[n * NSRC + 4]);
  const extra = [info('capv', `Cap: 50 + 150 × people who read${capPrinciple(w, n) > 0 ? ' + Trade League principle (below)' : ''}`, 'lock', innovationCapOf(w, n), { unit: 'qty' }),
    ...(capPrinciple(w, n) > 0 ? [info('bloc:innovCap', `Trade League principle: Advanced research +5 a Schools level × ${Math.round(w.schools.size[n] * 100) / 100}`, 'crown', capPrinciple(w, n), { unit: 'qty' })] : []),
    info('lit', 'People who read', 'book', lit / 100, { unit: 'pct' }),
    ...(over > 0 ? [info('spread', 'Tech spread from Innovation above the cap and the Press law', 'diplomacy', spreadMult(w, n, lit) - 1, { unit: 'pct' })] : []),
    info('fund', 'Education funding (budget slider, universities run at half when unfunded)', 'coin', R.fund[n], { unit: 'pct' }), ...blocInfo(w, n, ['spread'])];
  const nT = treeOf(t).nT, head = R.queue[n * (R.queue.length / w.dims.nNations)];
  const links = head >= 0 && head < nT ? [`techcost:${nid(t, n)}:${t.techs.rows[head].id}`] : [];
  return { id, title: `Research: ${t.nations.rows[n]?.name ?? nid(t, n)}`, icon: 'rp', unit: 'qty', value: v, sum: true, lines: [...lines, ...extra], extraInfo: extra.length,
    spark: { field: 'rpWeek', axis: 'N', index: n }, hint: 'Innovation a week, recomputed at month ends. Build universities to raise it; literacy raises the cap.', links };
}

const ERA_YEARS = Object.freeze({ 1: 'before 1836', 2: '1836–61', 3: '1862–86', 4: '1887–1911' });   // V3 eras (tree.js V3_ERA)

/** techcost:n:t -> research.cost (month-end snapshot) = base × (1 + Ahead of Time Penalty) × (1 − min(0.70, experience + spread)). */
function techcost(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  needResearch(w);
  const tt = idx(t, 'techs', args[1]), tr = treeOf(t), nT = tr.nT, R = w.research;
  const v = R.cost[n * nT + tt], base = tr.baseCost[tt];
  const c = costOf(w, t, n, tt, dateOf(w.week, w.startYear).year);
  const a = aheadOf(w, t, n, tt), disc = Math.min(0.70, c.dExp + c.dSpr), cut = base * c.ahead * disc;
  const shareExp = c.dExp + c.dSpr > 0 ? c.dExp / (c.dExp + c.dSpr) : 0;
  const gap = tr.era[tt];
  const ahead = c.cost === 0 && v === 0 ? [] : [...a.skipped.map((k) => line(`ahead:${k.era}`,   // V3 Ahead of Time Penalty, one line per earlier era
      `Ahead of time: ${k.count} unknown ${ERA_YEARS[k.era] ?? `era ${k.era}`} tech${k.count === 1 ? '' : 's'} in this branch × ${Math.round(AHEAD * 100)}%${gap - k.era > 1 ? ` × ${gap - k.era} eras apart` : ''}`,
      'calendar', base * AHEAD * k.count * (gap - k.era))),
    ...(a.mult ? [line('ahead:schools', 'Trade League principle: Advanced research, −5% of the penalty a Schools level', 'book', base * a.raw * a.mult)] : [])];
  const parts = [line('base', 'Base cost (Era)', 'rp', base), ...ahead,
    line('exp', 'Experience: our buildings that use it', 'gear-run', -cut * shareExp), line('spread', 'Spread from nations that know it', 'diplomacy', -cut * (1 - shareExp))];
  const lines = ledger(v, parts, { key: 'snapshot', label: 'Change since the month-end cost snapshot', icon: 'timer' });
  const extra = [info('prog', 'Points already put in', 'rp', R.prog[n * nT + tt], { unit: 'qty' }),
    info('left', 'Points left', 'rp', Math.max(0, v - R.prog[n * nT + tt]), { unit: 'qty' }), ...blocInfo(w, n, ['spread', 'aheadPerSchool'])];   // Advanced research raises the spread discount and cuts the penalty
  return { id, title: `Cost of ${t.techs.rows[tt].name ?? t.techs.rows[tt].id}: ${t.nations.rows[n]?.name ?? nid(t, n)}`, icon: 'rp', unit: 'qty', value: v, sum: true,
    lines: [...lines, ...extra], extraInfo: extra.length, hint: v === 0 ? 'Already known.' : 'Learn the earlier techs of this branch to lower the Ahead of Time Penalty. Discounts together are capped at 70%.', links: [`rp:${nid(t, n)}`] };
}

const MEASURE_KEYS = ['weight', 'pros', 'welfare', 'knowledge', 'stability', 'destiny'];
const MEASURE_LABEL = { weight: 'Weight', pros: 'Prosperity', welfare: 'Welfare', knowledge: 'Knowledge', stability: 'Stability', destiny: 'Destiny' };
const MEASURE_ICON = { weight: 'scales', pros: 'trend', welfare: 'worker', knowledge: 'book', stability: 'flag', destiny: 'paths' };

/** goalLabel(goal) -> words for a path goal (paths.js GOALS). */
/** goalLabel(g, t) -> the goal in words (night 3: was the raw "deposits_share ≥ 0.25", "wage_g ≥ 1.6"). Mirrors
 * goalText in ui/screens/paths.js, which the worker cannot import. */
export function goalLabel(g, t = null) {
  const pc = (x) => `${Math.round(x * 100)}%`, nm = (tb, id) => t?.[tb]?.rows?.find((r) => r.id === id)?.name ?? String(id).replace(/_/g, ' ');
  switch (g.kind) {
    case 'made_share': return `Make ${pc(g.x)} of the continent's ${nm('goods', g.good)}`;
    case 'svc_share': return `Sell ${pc(g.x)} of the continent's ${nm('services', g.service)}`;
    case 'foreign': return `Lend abroad ${pc(g.x)} of a year's output`;
    case 'deposits_share': return `Hold ${pc(g.x)} of the continent's bank deposits`;
    case 'techs': return `Own ${g.x} techs`;
    case 'firsts': return `Be first to ${g.x} techs`;
    case 'literacy': return `Reach ${pc(g.x)} literacy`;
    case 'pop_ratio': return `Grow your people ${g.x} times over`;
    case 'wage_g': return `Raise workers' real income ${g.x} times`;
    case 'works': return `Finish ${g.x} great work${g.x === 1 ? '' : 's'}`;
    case 'law_not': return `End ${nm('laws', g.step)} (${String(g.group).replace(/_/g, ' ')})`;
    default: return `${String(g.kind).replace(/_/g, ' ')} ≥ ${g.x}`;
  }
}

/** verdict:n:m -> one measure (0-100) as its weighted parts, or the total as the six weighted measures. */
function verdict(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]), m = String(args[1] ?? 'total');
  needVerdict(w);
  const V = w.verdict, P = w.progress, at = (k) => V[k][n];
  const base = { id, icon: MEASURE_ICON[m] ?? 'laurel', unit: 'score', sum: true };   // whole points 0-100 (kit 'score')
  const done = (title, value, parts, residual, extra = [], more = {}) => ({ ...base, title: `${title}: ${t.nations.rows[n]?.name ?? nid(t, n)}`, value,
    lines: [...ledger(value, parts, residual), ...extra], extraInfo: extra.length, ...more });
  const none = { key: 'clamp', label: 'Kept within 0-100', icon: 'lock' };
  switch (m) {
    case 'total': {
      const parts = MEASURE_KEYS.map((k) => line(k, `${MEASURE_LABEL[k]} ${Math.round(at(k))} × ${Math.round(WEIGHTS[k] * 100)}%`, MEASURE_ICON[k], WEIGHTS[k] * at(k), { link: `verdict:${nid(t, n)}:${k}` }));
      return done('Verdict', at('total'), parts, { key: 'early', label: `Early end: capped at ${EARLY_CAP}`, icon: 'warning' },
        [info('rank', 'Rank (1 = first)', 'crown', V.rank[n], { unit: 'qty' })],
        { hint: 'Scored at every year end from the last five years; final at the end of 1900.', links: [] });
    }
    case 'weight':
      return done('Weight', at('weight'), [line('standing', 'Prestige: share of the continent\'s real output × 60%', 'laurel', 0.6 * at('standing'), { link: `standing:${nid(t, n)}` }),
        line('rise', 'Rise of that share since the first year × 40%', 'trend', 0.4 * at('wRise'))], none,
      [info('share', 'Share of real output, last 5 years', 'scales', at('share'), { unit: 'pct' })]);
    case 'pros':
      return done('Prosperity', at('pros'), [line('level', 'Income a head against the median nation × 60%', 'coin', 0.6 * at('pLevel')),
        line('rise', 'Rise of that ratio since the first year × 40%', 'trend', 0.4 * at('pRise'))], none,
      [info('r', 'Real income a head ÷ the median nation', 'coin', at('r'), { unit: 'ratio' })]);
    case 'welfare':
      return done('Welfare', at('welfare'), [line('growth', 'Growth of workers\' real income × 60%', 'trend', 0.6 * at('growth')),
        line('level', 'Workers\' real income against the median × 40%', 'worker', 0.4 * at('wLevel'))], none,
      [info('g', 'Workers\' real income now ÷ around 1850', 'trend', at('g'), { unit: 'ratio' }),
        info('wRatio', 'Workers\' real income ÷ the median nation', 'worker', at('wRatio'), { unit: 'ratio' })]);
    case 'knowledge': {
      const T = t.techs?.rows?.length || TECHS_DEFAULT;
      return done('Knowledge', at('knowledge'), [line('tree', `Techs owned (40% → 0, 90% → 100 of ${T}) × 70%`, 'rp', 0.7 * at('tree')),
        line('lit', 'Literacy (15% → 0, 90% → 100) × 30%', 'book', 0.3 * at('lit'))], none,
      [info('literacy', 'Literacy now', 'book', P.feed?.literacy?.[n] ?? null, { unit: 'pct' })]);
    }
    case 'stability':
      return done('Stability', at('stability'), [line('base', 'Start', 'flag', 100), line('marks', 'Marks: defaults, famines, turbulent years, falls', 'warning', -P.marks[n])],
        { key: 'clamp', label: 'Kept within 0-100; an early end scores 0', icon: 'lock' });
    case 'destiny': {
      const goals = goalsOf(w, t, n), parts = [];
      goals.forEach((g, i) => { const p = V.goal[n * 3 + i]; parts.push(line(`goal${i}`, `Goal: ${goalLabel(g, t)} (${Math.round(100 * p)}% done)`, 'paths', goalPoints(p))); });
      parts.push(line('works', 'Great works (12.5 each, at most 2)', 'laurel', at('workPts')));
      return done('Destiny', at('destiny'), parts, { key: 'cap', label: 'Capped at 100', icon: 'lock' }, [],
        { hint: 'Each goal: 25 points when met, else 15 × the share done.', links: [] });
    }
    default: throw new Error(`explain verdict: unknown measure "${m}" (total, ${MEASURE_KEYS.join(', ')})`);
  }
}

/** standing:n -> verdict.standing = 100 × min(1, √(s ÷ 0.20)), s = share of the continent's real output (last 5 years). */
function standing(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  needVerdict(w);
  const V = w.verdict;
  return { id, title: `Prestige: ${t.nations.rows[n]?.name ?? nid(t, n)}`, icon: 'laurel', unit: 'qty', value: V.standing[n], sum: false,
    lines: [info('share', 'Share of the continent\'s real output, last 5 years', 'scales', V.share[n], { unit: 'pct' }),
      info('full', 'Full Prestige (100) at a 20% share', 'laurel', null, { word: true })],
    spark: { field: 'standing', axis: 'N', index: n }, hint: V.standing[n] > 0 ? 'Updated at year ends.' : 'The first score comes at the end of the first year.',
    links: [`verdict:${nid(t, n)}:weight`, `verdict:${nid(t, n)}:total`] };   // night 3: bible s.2 wants the six measures one click away
}

export const EXPLAIN = { rp, techcost, verdict, standing };
