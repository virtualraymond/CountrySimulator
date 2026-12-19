// Explain entries 'answer' (P5) and 'gap' (P6): the two ids reserved in s.5.2 (specs/P9-screens.md) without data until
// Phase 10 (REVIEW-W2 item 8). Read-only: numbers from world.diplo / world.politics / world.verdict and exported helpers
// (diplomacy.aiAccepts, groups.stance, laws.lawInfo / lawRow, verdict.WEIGHTS).
//
//   answer:<a>:<b>:<kind>  how nation b answers a's proposal of `kind` (treaty, pact, guarantee, alliance):
//                          the rule of design/unrest-diplomacy.md (aiAccepts): relations of b toward a at least the kind's bar,
//                          and for a trade agreement V3's privilege score (answerScore) at least 0. Value: the word yes / no. Information lines (sum: false).
//   gap:<n>                Verdict gap: n's total minus its rival's (the leader; for the leader, the runner-up), as the
//                          six weighted measure differences (Σ weight_k x (n_k - rival_k)) + the early-end cap residual.

import { line, info, ledger, idx } from './lines.js';
import { G, NG, DIPLO, ANSWER } from '../../core/politics/consts.js';
import { lawInfo } from '../../core/politics/laws.js';
import { aiAccepts, answerScore, KINDS } from '../../core/politics/diplomacy.js';
import { WEIGHTS } from '../../core/progress/verdict.js';

const nid = (t, n) => t.nations.rows[n].id;
const GROUP_LABEL = { millmasters: 'Industrialists', squires: 'Landowners', exchange: 'Exchange', leagues: 'Trade Unions', grange: 'Rural Folk', reform_clubs: 'Intelligentsia',
  petty_bourgeoisie: 'Petite Bourgeoisie', armed_forces: 'Armed Forces', devout: 'Devout' };
const MEASURES = ['weight', 'pros', 'welfare', 'knowledge', 'stability', 'destiny'];
const MEASURE_LABEL = { weight: 'Weight', pros: 'Prosperity', welfare: 'Welfare', knowledge: 'Knowledge', stability: 'Stability', destiny: 'Destiny' };
const MEASURE_ICON = { weight: 'scales', pros: 'trend', welfare: 'worker', knowledge: 'book', stability: 'flag', destiny: 'paths' };

/** answer:a:b:kind -> b's answer to a's proposal (aiAccepts), with its two tests. */
function answer(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables;
  if (!w.diplo || !w.politics) throw new Error('explain: diplomacy (P5) is off in this game');
  const a = idx(t, 'nations', args[0]), b = idx(t, 'nations', args[1]), kind = String(args[2] ?? 'treaty');
  if (!KINDS.includes(kind)) throw new Error(`explain answer: unknown agreement "${kind}" (${KINDS.join(', ')})`);
  const nN = w.dims.nNations, rel = w.diplo.rel[b * nN + a], bar = DIPLO.THRESH[kind];
  const lines = [info('rel', `Relations of ${t.nations.rows[b]?.name ?? nid(t, b)} toward ${t.nations.rows[a]?.name ?? nid(t, a)} (needs ${bar} or more)`, 'diplomacy', rel, { unit: 'qty', link: `relations:${nid(t, b)}:${nid(t, a)}` })];
  const trade = kind === 'treaty' || kind === 'pact';
  if (trade && lawInfo(t)) {
    const s = answerScore(w, t, b, a), f = (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 10) / 10}`;
    const p = (k, name, side) => [info(`${k}_base`, `${name}: V3's starting score`, 'scales', side.base, { unit: 'qty' }),
      info(`${k}_gdp`, `${name}: the bigger economy of the two (asker's against theirs)`, 'trend', side.gdp, { unit: 'qty' }),
      info(`${k}_trade`, `${name}: the trade between you, against the smaller economy`, 'trade', side.trade, { unit: 'qty' })];
    lines.push(...p('give', 'Giving the cut', s.give), ...p('receive', 'Receiving the cut', s.receive));
    lines.push(info('econ', 'Exactly one side has a Planned economy (-50)', 'scales', s.econ, { unit: 'qty' }));
    for (let g = 0; g < NG; g++) {
      const c = w.politics.clout[b * NG + g];
      lines.push(info(`g_${G[g]}`, `${GROUP_LABEL[G[g]] ?? G[g]}: Clout ${Math.round(100 * c)}% x stance on freer trade, x ${ANSWER.GROUPS}`, 'people', s.groupParts[g], { unit: 'qty' }));
    }
    lines.push(info('score', `Total (needs 0 or more; groups ${f(s.groups)})`, 'scales', s.score, { unit: 'qty' }));
  }
  const yes = aiAccepts({ world: w, tables: t }, b, a, kind);
  const human = w.setup?.player === b;
  return { id, title: `Answer of ${t.nations.rows[b]?.name ?? nid(t, b)} to a ${kind} from ${t.nations.rows[a]?.name ?? nid(t, a)}`, icon: 'scroll', unit: 'word', value: yes ? 'yes' : 'no', sum: false, lines,
    hint: human ? 'You answer this on a card; the lines show what an AI government in your place would weigh.' : 'An AI government answers at once by these two tests.',
    links: [`relations:${nid(t, b)}:${nid(t, a)}`] };
}

/** rivalOf(V, n) -> the nation with the highest Verdict total other than n (ties: lower index); -1 alone. */
function rivalOf(V, n, nN) {
  let r = -1;
  for (let m = 0; m < nN; m++) if (m !== n && (r < 0 || V.total[m] > V.total[r])) r = m;
  return r;
}

/** gap:n -> total(n) - total(rival) = Σ weight x (measure difference) + cap residual. */
function gap(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = idx(t, 'nations', args[0]);
  if (!w.verdict || !w.progress) throw new Error('explain: the Verdict (P6) is off in this game');
  const V = w.verdict, nN = w.dims.nNations, r = rivalOf(V, n, nN);
  if (r < 0) return { id, title: `Gap: ${t.nations.rows[n]?.name ?? nid(t, n)}`, icon: 'laurel', unit: 'qty', value: 0, sum: false, lines: [], hint: 'No other nation to compare.' };
  const value = V.total[n] - V.total[r];
  const parts = MEASURES.map((k) => line(k, `${MEASURE_LABEL[k]}: ${Math.round(V[k][n])} against ${Math.round(V[k][r])} x ${Math.round(WEIGHTS[k] * 100)}%`,
    MEASURE_ICON[k], WEIGHTS[k] * (V[k][n] - V[k][r]), { link: `verdict:${nid(t, n)}:${k}` }));
  const lines = ledger(value, parts, { key: 'cap', label: 'Early-end cap on either total', icon: 'lock' });
  const lead = V.total[n] >= V.total[r];
  return { id, title: `${lead ? 'Lead over' : 'Gap to'} ${t.nations.rows[r]?.name ?? nid(t, r)}: ${t.nations.rows[n]?.name ?? nid(t, n)}`, icon: 'laurel', unit: 'qty', value, sum: true, lines,
    hint: V.rec?.some?.((x) => x) ? 'Verdict points; scored at year ends.' : 'The first score comes at the end of the first year.',
    links: [`verdict:${nid(t, n)}:total`, `verdict:${nid(t, r)}:total`] };
}

export const EXPLAIN = { answer, gap };
