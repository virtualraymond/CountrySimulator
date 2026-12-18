// Static research data derived once per `tables` (P6-research s.1). WeakMap cache keyed on the tables object; never
// saved, never changed after it is built. Rows without a known tier (the scenario tool's gate-only techs rows, P3
// test fixtures) get baseCost 0 and are never researchable (`real[t] = 0`).
//
//   tree = {
//     nT, real U8 nT, baseCost F64 nT, needs [Int16Array], decadeYear I32 nT,
//     expTypes [Int16Array of building indices], expFlags U8 nT (FLAG_STEAM | FLAG_BANK),
//     techsByType [Int16Array per building type], neighbour U8 nN x nN, methodNeeds [Int16Array per method],
//     uniType, labType (building indices or -1), steamMethod U8 per method, warnings [string]
//   }

export const TIER = Object.freeze({ I: 400, II: 900, III: 1800, IV: 3000, V: 5000, VI: 7000 });
/** Raymond 17 Dec 2026: research about 3 years a tech, not every few months. Every tier's cost x15 (start rate ~35 RP a
 * week: an era-I tech ~2-3.5 years). Raymond 17 Dec, later: 3x slower again, x45 (era-I tech ~6-10 years). Licence
 * prices follow the cost (licences.js). Raymond 18 Dec: 5x slower again, x225 (era-I tech ~30-50 years at the start rate). */
export const COST_SCALE = 225;
export const FLAG_STEAM = 1;   // "any building on a steam method"
export const FLAG_BANK = 2;    // "bank loans"

const CACHE = new WeakMap();

/** expToken(tables, token) -> { type: building index } | { flag } | null (unknown token: none). */
function expToken(tables, token) {
  const B = tables.buildings;
  const tok = token.trim();
  if (!tok || tok === 'null' || tok === '—' || tok === '-') return null;
  if (tok === 'any building on a steam method') return { flag: FLAG_STEAM };
  if (tok === 'bank loans') return { flag: FLAG_BANK };
  if (!B) return null;
  const direct = B.index?.get(tok) ?? B.index?.get(tok.replace(/\s+/g, '_'));
  if (direct !== undefined) return { type: direct };
  const byName = B.rows.findIndex((r) => typeof r.name === 'string' && r.name.toLowerCase() === tok.toLowerCase());
  return byName >= 0 ? { type: byName } : null;
}

/** treeOf(tables) -> the static research data (cached per tables object). */
export function treeOf(tables) {
  let tr = CACHE.get(tables);
  if (tr) return tr;
  const T = tables.techs?.rows ?? [];
  const nT = T.length;
  const B = tables.buildings?.rows ?? [];
  const M = tables.methods?.rows ?? [];
  const warnings = [];
  const real = new Uint8Array(nT), baseCost = new Float64Array(nT), decadeYear = new Int32Array(nT);
  const expFlags = new Uint8Array(nT);
  const needs = [], expTypes = [];
  const byType = B.map(() => []);
  T.forEach((r, t) => {
    const tier = TIER[r.tier];
    if (tier !== undefined) {
      real[t] = 1;
      baseCost[t] = tier * COST_SCALE;          // the era's cost x COST_SCALE; no cost modifiers (TECH-REWORK s.4)
    }
    decadeYear[t] = Number.isInteger(r.decade) ? r.decade : 0;
    const nd = [];
    for (const id of r.needs ?? []) {
      const i = tables.techs.index.get(id);
      if (i === undefined) warnings.push(`${r.id}: unknown need "${id}"`); else nd.push(i);
    }
    needs.push(Int16Array.from(nd));
    const types = [];
    const raw = r.expFrom == null ? [] : Array.isArray(r.expFrom) ? r.expFrom : String(r.expFrom).split(',');
    for (const tok of raw) {
      const x = expToken(tables, String(tok));
      if (!x) { if (String(tok).trim() && String(tok).trim() !== 'null') warnings.push(`${r.id}: experience source "${String(tok).trim()}" is not a building`); continue; }
      if (x.flag) expFlags[t] |= x.flag;
      else if (!types.includes(x.type)) { types.push(x.type); byType[x.type].push(t); }
    }
    expTypes.push(Int16Array.from(types));
  });

  // neighbour[n x nN + m]: some leg (any mode) joins a state of n and a state of m (legs table, static)
  const nN = tables.nations?.rows.length ?? 0;
  const neighbour = new Uint8Array(nN * nN);
  const S = tables.states;
  const hasMap = !!(S && tables.nations);
  const nationOfState = (id) => {
    const s = S.index.get(id);
    return s === undefined ? -1 : tables.nations.index.get(S.rows[s].nation) ?? -1;
  };
  for (const leg of hasMap ? tables.legs?.rows ?? [] : []) {
    const a = nationOfState(leg.from), b = nationOfState(leg.to);
    if (a >= 0 && b >= 0 && a !== b) { neighbour[a * nN + b] = 1; neighbour[b * nN + a] = 1; }
  }

  const methodNeeds = M.map((m) => Int16Array.from((m.needs ?? []).map((id) => tables.techs?.index.get(id)).filter((i) => i !== undefined)));
  const steamMethod = Uint8Array.from(M, (m) => (/steam/.test(m.id) ? 1 : 0));
  const typeIdx = (id) => tables.buildings?.index?.get(id) ?? -1;

  tr = Object.freeze({
    nT, real, baseCost, needs, decadeYear, expTypes, expFlags,
    techsByType: byType.map((a) => Int16Array.from(a)), neighbour, methodNeeds, steamMethod,
    uniType: typeIdx('university'), labType: typeIdx('research_laboratory'),
    warnings: Object.freeze(warnings),
  });
  CACHE.set(tables, tr);
  return tr;
}

/** treeTotals(tables) -> { total, byDecade: { year: sum } } of base costs (tech_tree s.7.1 check). */
export function treeTotals(tables) {
  const tr = treeOf(tables);
  const byDecade = {};
  let total = 0;
  for (let t = 0; t < tr.nT; t++) {
    total += tr.baseCost[t];
    byDecade[tr.decadeYear[t]] = (byDecade[tr.decadeYear[t]] ?? 0) + tr.baseCost[t];
  }
  return { total, byDecade };
}
