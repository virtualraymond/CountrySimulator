// Read saved scores only. Asking for a panel must never close a year or score a campaign.
import { dateOf } from '../core/state.js';
import { archetypeId, GOALS, FORK_FROM, FORK_TO, goalPoints } from '../core/progress/paths.js';
import { WEIGHTS, EARLY_CAP } from '../core/progress/verdict.js';
import { answerDetail } from '../worker/detail.js';

export function verdict(sim, n) {
  const { world: w, tables } = sim;
  const p = w.progress, v = w.verdict;
  const year = dateOf(w.week, w.startYear).year;
  const scored = !!v?.weight && (w.week >= 52 || !!p?.over);
  const arch = p ? archetypeId(w, tables, n) : null;
  const fork = p?.fork?.[n] ?? -1;
  const pending = (sim.inbox ?? []).find(c => c.kind === 'choose_path' && c.nation === tables.nations.rows[n].id);
  const open = !!GOALS[arch] && fork < 0 && !pending && !p?.over && year >= FORK_FROM && year <= FORK_TO;
  const active = fork === 1 ? 1 : 0;
  // A new B choice is not reflected in the previous December's goal array.
  const goalsCurrent = scored && w.week >= 52 &&
    (active === 0 || p.forkWeek[n] < w.week - w.week % 52 || !!p.over);
  const paths = (GOALS[arch] ?? []).map((set, j) => set.map((g, i) => {
    const progress = j === active && goalsCurrent ? v.goal[n * 3 + i] : null;
    return { ...g, progress, points: progress == null ? null : goalPoints(progress) };
  }));
  const rows = [];
  if (scored) tables.nations.rows.forEach((nation, i) => {
    // The v1 save uses Int8Array. Recover Earth ranks 128–130 without changing the save.
    const rank = v.rank[i] < 0 && v.rank instanceof Int8Array ? v.rank[i] + 256 : v.rank[i];
    if (rank > 0 || i === n) rows.push({ id: nation.id, rank, grade: v.grade[i], total: v.total[i],
      standing: v.standing[i], scores: Object.keys(WEIGHTS).map(k => v[k][i]) });
  });
  rows.sort((a,b) => a.rank - b.rank);
  const mine = rows.find(row => row.id === tables.nations.rows[n].id);
  const ranked = rows.filter(row => row.rank > 0);
  const measures = Object.entries(WEIGHTS).map(([key, weight], j) => {
    if (!mine) return {key, weight};
    const score = mine.scores[j];
    const list = ranked.map(row => row.scores[j]).sort((a,b) => a-b);
    return {key, weight, score, median:list[Math.floor(list.length/2)] ?? null,
      rank: mine.rank ? 1 + list.filter(x => Math.round(x) > Math.round(score)).length : null,
      tied: mine.rank ? list.filter(x => Math.round(x) === Math.round(score)).length - 1 : 0 };
  });
  return { year, scored, arch, fork, active, open, pending: pending?.args?.set ?? null,
    from: FORK_FROM, to: FORK_TO, paths, rows, measures, ranked: ranked.length,
    over: p?.over?.kind ?? null, earlyCap: EARLY_CAP, endLine: v?.endLine ?? '',
    marks: p?.marks?.[n] ?? 0, goalPts: scored ? v.goalPts[n] : null,
    workPts: scored ? v.workPts[n] : null, risk: answerDetail({sim,me:n}, {what:'losses'}) };
}
