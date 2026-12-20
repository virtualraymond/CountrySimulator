import { buildSnapshot } from '../worker/snapshot.js';
import { solOf } from '../core/people.js';
import { answerDetail } from '../worker/detail.js';
import { depeasant } from '../worker/depeasant.js';

// Use the same land-share reader as the browser.
export function workforce(sim, n, hhBuy) {
  const { world: w, tables: t } = sim, H = w.households, L = w.labour;
  const professions = t.professions?.rows ?? [], nP = professions.length;
  const stateNation = w.states.nation, names = t.states.rows.map(r => r.name ?? r.id);
  const own = Array.from(stateNation.keys()).filter(s => stateNation[s] === n);
  const states = own.map(s => ({ s, id: t.states.rows[s].id, name: names[s] }));
  const capital = t.states.index.get(t.nations.rows[n].capital);
  const initial = Math.max(0, own.indexOf(capital));
  if (!H || !L || !nP || !states.length) return { states, initial, rows: [] };
  const open = L.openProd && Float64Array.from(L.openProd, (v, i) =>
    L.vacant ? L.vacant[i] : v * (1 - (L.fillProd?.[i] ?? 1)));
  const jobless = L.supply && H.employed && Float64Array.from(L.supply, (v, i) =>
    Math.max(0, v - H.employed[i] - (H.onPlot?.[i] ?? 0)));
  // The employer reader also works before the first purchases. Mark that history unavailable.
  const env = { sim, me: n, hhBuy: hhBuy ?? { nP, nG: 0, week: null } };
  let wages = 0, earners = 0, hireable = 0;
  const rows = professions.map(({ id, name, education }, p) => {
    const owner = /^by ownership/.test(education ?? '');
    const byState = own.map(s => {
      const i = s * nP + p, heads = H.heads[i], wage = L.wage?.[i];
      if (!owner && heads > 0 && wage > 0) { wages += heads * wage; earners += heads; }
      return { s, heads, open: open?.[i], jobless: jobless?.[i], onPlot: H.onPlot?.[i], wage,
        real: H.cpi?.[s] > 0 ? wage / H.cpi[s] : 0, living: H.wl ? solOf(w, i) : H.level?.[i],
        fed: H.foodFill?.[i], literacy: w.pop?.lit?.[i] };
    });
    const sum = key => byState[0][key] == null ? null : byState.reduce((a, x) => a + x[key], 0);
    hireable += sum('onPlot') ?? 0;
    const detail = answerDetail(env, { what: 'hhbuy', args: { prof: id } });
    return { id, p, name: name ?? id, education, qualification: qualificationNote[id], owner, byState,
      heads: sum('heads'), jobless: sum('jobless'), onPlot: sum('onPlot'), open: sum('open'), detail };
  });
  const legs = (t.legs?.rows ?? []).map(r => ({ from: t.states.index.get(r.from), to: t.states.index.get(r.to) }));
  const farmShare = buildSnapshot(sim, { me: n, compactRoutes: true }).arrays.farmShare?.[n];
  return { states, initial, rows, farmShare, wage: earners ? wages / earners : null, pool: depeasant(env),
    ...shortages(rows, open, jobless, { stateNation, legs }, own, names, nP, hireable) };
}

// Browser shortage ranking and qualification copy from ui/screens/workforce.js.
function shortages(rows, open, jobless, statik, own, names, nP, hireable = 0) {
  if (!open || !jobless || !own.length) return { short: [], covered: [] };
  const nS = statik?.stateNation?.length ?? 0, adj = Array.from({ length: nS }, () => []);
  for (const l of statik?.legs ?? []) if (l.from >= 0 && l.to >= 0 && l.from < nS && l.to < nS) { adj[l.from].push(l.to); adj[l.to].push(l.from); }
  const out = [];
  for (const r of rows) {
    const p = r.p, gap = (r.open ?? 0) - (r.jobless ?? 0);
    if (!(gap >= 1) || r.id === 'gentry' || r.id === 'proprietors') continue;
    let at = own[0];
    for (const s of own) if (open[s * nP + p] > open[at * nP + p]) at = s;
    let near = null;
    const seen = new Uint8Array(nS), q = [[at, 0]]; seen[at] = 1;
    while (q.length) {
      const [s, h] = q.shift();
      if (s !== at && jobless[s * nP + p] >= 1) { near = { s, name: names[s] ?? String(s), hops: h, jobless: jobless[s * nP + p] }; break; }
      for (const t of adj[s]) if (!seen[t]) { seen[t] = 1; q.push([t, h + 1]); }
    }
    out.push({ p, id: r.id, name: r.name, education: r.education ?? '', open: r.open, jobless: r.jobless, gap, at, atName: names[at] ?? String(at), near });
  }
  out.sort((a, b) => b.gap - a.gap);
  // peasants in subsistence farming can take jobs that need no schooling; one pool, the largest gap first
  let pool = Math.max(0, hireable || 0);
  const short = [], covered = [];
  for (const x of out) {
    if (x.id === 'hands' && pool > 0) {
      const take = Math.min(pool, x.gap); pool -= take;
      if (x.gap - take < 1) { covered.push(x); continue; }
      x.jobless = (x.jobless ?? 0) + take; x.gap -= take; x.peasants = take;
    }
    short.push(x);
  }
  return { short: short.slice(0, 3), covered };
}

const qualificationNote = {
  hands: 'No qualification required.',
  farmers: 'Wealth up to 30 counts. Peasants and Laborers qualify 2× faster.',
  operatives: 'Literacy above 10%. Laborers qualify 2× faster.',
  bookkeepers: 'Literacy increases qualifications. Laborers qualify 2× faster.',
  mechanics: 'Literacy above 20%. Wealth helps. Machinists qualify 5× faster and Clerks 4×.',
  professionals: 'Literacy above 20%. Wealth helps. Clerks and Aristocrats qualify 5× faster.',
  bureaucrats: 'Literacy above 20%. Clerks and Clergymen qualify 5× faster.',
  clergymen: 'Literacy above 20%. Academics and Aristocrats qualify 5× faster. Total Separation halves growth.',
  officers: 'Literacy above 20%. Aristocrats qualify 5× faster.',
  merchants: 'Wealth above 5. Clerks qualify 5× faster and Farmers 4×.',
  proprietors: 'Wealth above 10 and a Financial District vacancy. Literacy helps. Shopkeepers and Engineers qualify 5× faster.',
  gentry: 'Wealth of at least 15 and a Manor House vacancy. Farmers and Clergymen qualify 5× faster, Officers 3× and Bureaucrats 2×.',
};
