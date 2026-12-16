// P4-labour constants and the per-profession table (specs/P4-labour.md s.1, Reconcile R1, R2; INDEX Q1).
// Units: heads in thousands (R1); staff, openings and workers in staff units (su); money per su per week.
// Test model = tables without a `methods` table (maps/testmodel): PART 1, wages from the states row wageWeek, RU_GOOD 1,
// no lodging, no shop trade, CREW 1.

export const WF = 12 / 52;                  // month -> week
export const KEEP = 0.35;                   // production staff kept when run < 0.35 (labour s.4)
export const RISE = 0.25;                   // share of the gap to target closed per week (up)
export const STICKY = 0.99;                 // wage >= STICKY x wage at month start
// Q1 (decided 16 Dec 2026, PROVISIONAL): the wage-share target starts at 0.75 (the test model's value) and the
// half-rate down-drift patch (0.0015, only when L > D) is dropped: down-drift at the full 0.003 a month.
export const SHARE = 0.75;
export const DRIFT_UP = 0.003;
export const DRIFT_UP_SLACK = 0.0015;
export const DRIFT_DOWN = 0.003;
export const GUARD = 0.9;                   // no market raise when the state's share12 >= GUARD (s.12 issue 3)
export const MIX_STEP = 0.10;               // within-need shares move 10% to target a month
export const OWNERS_SPEND_WEEK = 0.06 * WF; // owners' draw (Phase 1 rate, kept)
export const PLOT_SHARE = 0.8;              // plot output value per Cottager worker / Farmhand start wage
export const SPEND_REF_WEEKS = 13;          // spendRef EMA
export const AVAIL_WEEKS = 4;               // a good stays "available" 4 weeks after the last week it was offered
export const FEAR = 1.5;                    // saving multiplier in Panic / Depression
export const ABOVE_TOP_SPEND = 0.5;         // share of income above Prosperous spent (others save the rest); P/G 1
// Servants' outside option (PROVISIONAL, REVIEW-W1 "servant wage runs away"): servant demand above Prosperous is
// price-blind (DS at lambda 4 is fixed), so a short servant market raised the wage without end. The servant going
// wage is capped at SERVANT_CAP_MULT x the state's Hands wage (labour.md s.8: servants leave service "only when
// factory pay beats board"; the 1.5 margin is board's value plus slack, so the cap is a runaway stop, not a level).
export const SERVANT_CAP_PROF = 'hands';
export const SERVANT_CAP_MULT = 1.5;
export const HIRE_NOTE = 0.95;              // staffFill crossing this -> 'hire' reason
export const WAGE_NOTE = 0.05;              // |w / noted - 1| >= 0.05 -> 'wage' reason
export const DISMISS_NOTE = 0.10;           // servants hired fall >= 10% of last month's in a month -> 'fire' reason
export const DISMISS_ALERT = 0.25;          //   >= 25% -> alert servants-dismissed
export const UNEMP_ALERT = 0.10;            // P (not in the spec's numbers): month-end alert when a nation crosses 10% jobless
/** Plot dues by land tenure law step (nations.landTenure: 0 bonded, 1 estates, 2 common land, 3 settlers' grants). */
export const DUES = Object.freeze([0.40, 0.25, 0, 0]);
/** Wage-share target step by Combination law (nations.combination: 0 banned, 1 tolerated, 2 recognised). */
export const COMBINATION_SHARE = Object.freeze([-0.05, 0, 0.05]);
export const WAGE_BOARDS_STEP = 3;          // nations.hours step "Wage boards": SHARE + 0.03 (R8)
export const WAGE_BOARDS_SHARE = 0.03;
/** Law mirror defaults (R8): created by initPeople if P5-politics has not. */
export const LAW_DEFAULTS = Object.freeze({ landTenure: 2, combination: 0, hours: 0 });

// Board per hired servant (goods.md: £0.68 a month): staple 1.1 rations, lodging 0.5 places, per su per month.
export const BOARD_STAPLE = 1.1;
export const BOARD_LODGING = 0.5;

/**
 * Per profession (s.1): PART workers per head, wage x anchor at start (null: plot / draw), save rate (Cottagers by
 * tier), saved from income above ('C0' | 'C1' | 'zero' | 'none'), seeks wage work, town (pays Lodging).
 * PW = PART / start work share (R2) for the population variant of the worker count.
 */
const PROF_ROWS = {
  cottagers:     { part: 0.45, ladder: null, rate: 0,    bline: 'C1',   seeks: false, town: false, pw: 0.45 / 0.56 },
  farmhands:     { part: 0.45, ladder: 1.0,  rate: 0.01, bline: 'C0',   seeks: true,  town: false, pw: 0.45 / 0.56 },
  servants:      { part: 0.70, ladder: 0.9,  rate: 0.03, bline: 'zero', seeks: true,  town: false, pw: 0.70 / 0.93 },
  hands:         { part: 0.45, ladder: 1.15, rate: 0.02, bline: 'C0',   seeks: true,  town: true,  pw: 0.45 / 0.56 },
  operatives:    { part: 0.45, ladder: 1.3,  rate: 0.04, bline: 'C0',   seeks: true,  town: true,  pw: 0.45 / 0.56 },
  mechanics:     { part: 0.45, ladder: 2.2,  rate: 0.08, bline: 'C0',   seeks: true,  town: true,  pw: 0.45 / 0.56 },
  bookkeepers:   { part: 0.45, ladder: 1.8,  rate: 0.08, bline: 'C0',   seeks: true,  town: true,  pw: 0.45 / 0.56 },
  merchants:     { part: 0.45, ladder: 2.0,  rate: 0.15, bline: 'zero', seeks: true,  town: true,  pw: 0.45 / 0.56 },
  professionals: { part: 0.45, ladder: 3.0,  rate: 0.10, bline: 'zero', seeks: true,  town: true,  pw: 0.45 / 0.56 },
  proprietors:   { part: 0,    ladder: null, rate: 0,    bline: 'none', seeks: false, town: true,  pw: 0 },
  gentry:        { part: 0,    ladder: null, rate: 0,    bline: 'none', seeks: false, town: false, pw: 0 },
};
/** Cottager save rate by tier (0 plot-bound, 1 smallholders, 2 yeomen) and the tier bounds on r (s.6.1). */
export const CO_RATE = Object.freeze([0, 0.03, 0.08]);
export const CO_TIER_AT = Object.freeze([0.9, 1.3]);

/** Substitute donors per opening profession, in order (s.4.2 step 2). */
const DONORS = {
  farmhands: ['hands', 'operatives', 'mechanics'],
  hands: ['operatives', 'mechanics'],
  operatives: ['hands', 'farmhands', 'servants', 'mechanics'],
  bookkeepers: ['merchants', 'professionals'],
  merchants: ['professionals'],
};

/** Need multipliers M[p][need] (professions s.4); servants' staple / lodging / heat x (1 - e_sv) are applied at run time. */
const NEED_MULT = {
  cottagers: { lodging: 0, heat_and_light: 0.5 },
  farmhands: { lodging: 0 },
  servants: { clothing: 0.5 },
  professionals: { services: 1.5 },
  proprietors: { modern_goods: 2 },
  gentry: { lodging: 0, fine_goods: 1.5, heat_and_light: 1.5, household_goods: 1.5 },
};
/** Domestic service per head at Comfortable / Prosperous (k = 2, 3; k <= 1: 0). Cottagers: yeomen only. */
const DS_ROWS = {
  mechanics: [0, 0.04], bookkeepers: [0.04, 0.08], merchants: [0.08, 0.15], professionals: [0.1, 0.2],
  proprietors: [0.3, 0.6], gentry: [0.5, 1.0],
};
export const DS_YEOMEN = Object.freeze([0.05, 0.05]);

export const LEVEL_KEYS = Object.freeze(['subsistence', 'basic', 'comfortable', 'prosperous']);
/** Need ids whose goods carry shop trade (s.5.2): staple 0.05; made consumer goods 0.2; heat, lodging, services 0. */
const SHOP_MADE_NEEDS = new Set(['clothing', 'household_goods', 'small_comforts', 'fine_goods', 'modern_goods']);

const cache = new WeakMap();

/**
 * labourParams(tables) -> LP (cached per tables object): model constants and per-profession arrays.
 * Without a professions table: one generic wage profession (index 0) so the household arrays (nProf = 1) still work.
 */
export function labourParams(tables) {
  let LP = cache.get(tables);
  if (LP) return LP;
  const test = !tables.methods;
  const rows = tables.professions?.rows ?? [];
  const nP = Math.max(1, rows.length);
  const ids = rows.length ? rows.map((r) => r.id) : ['workers'];
  const idx = (id) => { const i = ids.indexOf(id); return i; };
  const f64 = () => new Float64Array(nP);
  const PART = f64(), PW = f64(), LADDER = f64(), RATE = f64();
  const BLINE = new Int8Array(nP);           // 0 none, 1 C0, 2 C1, 3 zero
  const WP = new Uint8Array(nP), TOWN = new Uint8Array(nP), OWNER = new Uint8Array(nP);
  const BL = { none: 0, C0: 1, C1: 2, zero: 3 };
  ids.forEach((id, p) => {
    const r = PROF_ROWS[id] ?? (rows.length ? { part: 0.45, ladder: null, rate: 0, bline: 'C0', seeks: false, town: false, pw: 0.45 / 0.56 }
      : { part: 1, ladder: 1, rate: 0, bline: 'C0', seeks: true, town: false, pw: 1 });
    PART[p] = test ? 1 : r.part;
    PW[p] = test ? 1 : r.pw;
    LADDER[p] = r.ladder === null ? 0 : test ? (id === 'servants' ? 0.9 : 1) : r.ladder;
    RATE[p] = r.rate;
    BLINE[p] = BL[r.bline];
    WP[p] = r.seeks ? 1 : 0;
    TOWN[p] = r.town ? 1 : 0;
    OWNER[p] = id === 'proprietors' || id === 'gentry' ? 1 : 0;
  });
  const co = idx('cottagers'), fa = idx('farmhands'), sv = idx('servants'), ha = idx('hands');
  const op = idx('operatives'), pr = idx('proprietors'), ge = idx('gentry');
  const donors = ids.map((id) => (DONORS[id] ?? []).map(idx).filter((q) => q >= 0));
  const svcIds = (tables.services?.rows ?? []).map((r) => r.id);
  LP = {
    test, nP, ids, PART, PW, LADDER, RATE, BLINE, WP, TOWN, OWNER, donors,
    co, fa, sv, ha, op, pr, ge,
    svCap: idx(SERVANT_CAP_PROF),                    // servants' wage cap profession (PROVISIONAL)
    generic: fa >= 0 ? fa : 0,                       // staff prof -1 (test model generic worker): Farmhands
    HPS: 1,
    RU_GOOD: test ? 1 : 0.24,
    RU_LODGING: 1,
    CREW: test ? 1 : 20,
    SHOP_MADE: test || !svcIds.includes('shoptrade') ? 0 : 0.2,
    SHOP_STAPLE: test || !svcIds.includes('shoptrade') ? 0 : 0.05,
    ANCHOR_WEEK: 2.4 * WF,
  };
  LP.needs = compileNeeds(tables, LP);
  cache.set(tables, LP);
  return LP;
}

/**
 * compileNeeds(tables, LP) -> { list, nSlots, staple, lodging, fine, Bq, mult, gate, DS }:
 * list[n] = { id, items: [{ kind: 'good'|'service', idx, weight, slot, shop }], first slot } in table order (the
 * Services need is skipped in part A, s.12 issue 8); Bq[n*4+k] basket per head per month (null = 0); mult / gate per
 * profession x need (Gt at k <= 1, Cottagers' household gate by tier is applied at run time); DS[p*4+k].
 */
function compileNeeds(tables, LP) {
  const rows = tables.needs?.rows ?? [];
  const svc = tables.services?.rows ?? (tables.goods.rows.filter((r) => r.kind === 'freight' || r.kind === 'service'));
  const svcIdx = new Map(svc.map((r, k) => [r.id, k]));
  const list = [];
  let slot = 0;
  for (const r of rows) {
    if (r.id === 'services') continue;                 // s.12 issue 8: no priced good in part A
    const items = [];
    for (const it of r.goods ?? []) {
      const isSvc = tables.services ? svcIdx.has(it.good) : false;
      const g = isSvc ? svcIdx.get(it.good) : tables.goods.index.get(it.good);
      if (g === undefined) continue;
      if (isSvc && it.good === 'service') continue;    // Domestic service: hired directly (s.8)
      const shop = r.id === 'staple_food' ? LP.SHOP_STAPLE : SHOP_MADE_NEEDS.has(r.id) ? LP.SHOP_MADE : 0;
      items.push({ kind: isSvc ? 'service' : 'good', idx: g, weight: typeof it.weight === 'number' ? it.weight : 1, slot: slot++, shop, id: it.good });
    }
    if (!items.length) continue;
    list.push({ id: r.id, items, lodging: r.id === 'lodging' });
  }
  const nN = list.length, nP = LP.nP;
  const Bq = new Float64Array(nN * 4);
  list.forEach((n, i) => {
    const row = rows.find((r) => r.id === n.id);
    LEVEL_KEYS.forEach((k, j) => { const v = row.basket?.[k]; Bq[i * 4 + j] = typeof v === 'number' ? v : 0; });
  });
  const mult = new Float64Array(nP * nN).fill(1), gate = new Float64Array(nP * nN).fill(1);
  const DS = new Float64Array(nP * 4);
  const ord = (id) => LP.ids.indexOf(id);
  LP.ids.forEach((pid, p) => {
    list.forEach((n, i) => {
      const m = NEED_MULT[pid]?.[n.id];
      if (m !== undefined) mult[p * nN + i] = m;
      if (n.lodging && !LP.TOWN[p] && pid !== 'servants') mult[p * nN + i] = 0;   // town = no: no Lodging
      if (n.id === 'household_goods') {
        gate[p * nN + i] = p >= ord('operatives') && ord('operatives') >= 0 ? 1
          : ['farmhands', 'servants', 'hands'].includes(pid) ? 0.5 : pid === 'cottagers' ? 0 : 1;
      } else if (n.id === 'small_comforts') {
        gate[p * nN + i] = p >= ord('hands') && ord('hands') >= 0 ? 1
          : ['cottagers', 'farmhands', 'servants'].includes(pid) ? 0.5 : 1;
      }
    });
    const ds = DS_ROWS[pid];
    if (ds) { DS[p * 4 + 2] = ds[0]; DS[p * 4 + 3] = ds[1]; }
  });
  const find = (id) => list.findIndex((n) => n.id === id);
  return {
    list, nN, nSlots: slot, Bq, mult, gate, DS,
    staple: find('staple_food'), lodging: find('lodging'), fine: find('fine_goods'),
    household: find('household_goods'),
  };
}

/** startWage(tables, LP, s, p) -> w0 before floors: test model states wageWeek x ladder; full ANCHOR_WEEK x ladder. */
export function startWage(tables, LP, s, p) {
  if (!(LP.LADDER[p] > 0)) return 0;
  const ww = tables.states.rows[s].wageWeek;
  if (LP.test && typeof ww === 'number') return ww * LP.LADDER[p];
  // P8-start s.8.4: the wage anchor in the state's own currency (÷ par0 of its nation; 1 without the column)
  return LP.ANCHOR_WEEK * LP.LADDER[p] / par0OfState(tables, s);
}

/** par0OfState(tables, s) -> nations row par0 of state s's nation (P8-map s.4.1), 1 when absent. */
function par0OfState(tables, s) {
  const n = tables.nations.index.get(tables.states.rows[s].nation);
  const v = n === undefined ? undefined : tables.nations.rows[n].par0;
  return typeof v === 'number' && v > 0 ? v : 1;
}

/** stapleGood(tables, LP) -> goods index of the staple (first good of staple_food), else grain, else -1. */
export function stapleGood(tables, LP) {
  const n = LP.needs.staple;
  if (n >= 0) { const it = LP.needs.list[n].items[0]; if (it.kind === 'good') return it.idx; }
  return tables.goods.index.get('grain') ?? -1;
}

/** plotYieldOf(tables, LP, s) -> plot output per Cottager su per week at fertility 1 (s.6.1; start w0, base price). */
export function plotYieldOf(tables, LP, s) {
  const g = stapleGood(tables, LP);
  if (g < 0 || LP.fa < 0) return 0;
  const base = (tables.goods.rows[g].basePrice ?? 1) / par0OfState(tables, s); // local base (P8 s.8.4)
  return PLOT_SHARE * startWage(tables, LP, s, LP.fa) / base;
}
