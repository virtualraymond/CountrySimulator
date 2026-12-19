// State panel model (UI rework step 9 and 10; docs/ledger/UI-REWORK.md s.9, s.10). Pure facts the State overview draws; no sim maths.
//
//   gdpYear(A, s)                     GDP a year of a state: GDP a week (building sales less inputs, snapshot sOutput) x 52, or null
//   popOf(A, s, nP)                   people of a state (thousands), or undefined
//   professionItems(A, s, profs, names)  treemap items (heads by profession, biggest first), each linking to the Workforce screen
//   infraUse(store, tables, s)        { used 0..1, levels, n } of the state's transport works (levels-weighted run), or null
//   taxWeekOf(A, n)                   a nation's tax take a week (all slots of taxWeek), or null
//   poolLeft(row)                     peasants over plot places for one state row of the 'depeasant' detail, or null
//   yearDelta(values)                 newest / oldest finite value - 1 over a 52-week series, or null
//   eatFromPlots(A, s)                share of the people who eat from their own plot, or null

import { ok } from '../kit/fmt.js';
import { levelsAt } from '../kit/levels.js';

export const gdpYear = (A, s) => (ok(A?.sOutput?.[s]) ? A.sOutput[s] * 52 : null);

export function popOf(A, s, nP) {
  if (!A?.pHead || !(nP > 0) || A.pHead.length < (s + 1) * nP) return undefined;
  let t = 0;
  for (let p = 0; p < nP; p++) t += A.pHead[s * nP + p] || 0;
  return t;
}

export function professionItems(A, s, profs, names = {}) {
  const nP = profs?.length ?? 0, out = [];
  if (!A?.pHead || !nP) return out;
  for (let p = 0; p < nP; p++) {
    const h = A.pHead[s * nP + p];
    if (ok(h) && h > 0) out.push({ label: names[profs[p]] ?? profs[p], value: h, icon: 'worker', color: `var(--pf-${p})`, href: { open: 'workforce', args: { prof: profs[p] } } });
  }
  return out.sort((a, b) => b.value - a.value);
}

export function infraUse(store, tables, s) {
  const A = store?.snap?.arrays ?? {}, list = store?.lists?.buildings ?? [], rows = tables?.buildings?.rows ?? [];
  if (!A.bBuilt) return null;
  let lv = 0, used = 0, n = 0;
  list.forEach((b, i) => {
    if (b.state !== s) return;
    const r = rows.find((x) => x.id === b.type);
    if (r?.group !== 'Transport') return;
    const l = levelsAt(A, b, i);
    if (!(l > 0)) return;
    const run = ok(A.bRun?.[i]) ? Math.max(0, Math.min(1, A.bRun[i])) : 1;
    lv += l; used += l * run; n++;
  });
  return n > 0 && lv > 0 ? { used: used / lv, levels: lv, n } : null;
}

export function taxWeekOf(A, n) {
  const tw = A?.taxWeek, nN = A?.treasury?.length ?? 0;
  if (!tw || !(nN > 0) || !(n >= 0)) return null;
  const w = Math.floor(tw.length / nN);
  if (!(w > 0)) return null;
  let t = 0;
  for (let k = 0; k < w; k++) t += tw[n * w + k] || 0;
  return Number.isFinite(t) ? t : null;
}

export const poolLeft = (row) => (row && row.P0 > 0 && ok(row.peasants) ? row.peasants / row.P0 : null);

export function yearDelta(values) {
  const v = (values ?? []).filter((x) => Number.isFinite(x) && x > 0);
  return v.length >= 2 ? v[v.length - 1] / v[0] - 1 : null;
}

export function eatFromPlots(A, s, nP) {
  const pop = popOf(A, s, nP);
  return ok(A?.onPlot?.[s]) && pop > 0 ? Math.min(1, A.onPlot[s] / pop) : null;
}
