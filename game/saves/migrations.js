import { allocatePolitics, politicalRank } from '../core/politics/elections.js';
// Save migrations: the chain that carries an old save forward to the current SAVE_VERSION.
//
// PATTERN (build_plan 6.4; kept forever, never edited after a release):
//   1. A change to the shape of the world state (a new field, a renamed field, a new axis) bumps
//      SAVE_VERSION by one here and STATE_SHAPE_VERSION in core/state.js, in the same change.
//   2. Add MIGRATIONS[n] (n = the old version) as a pure function that turns a save-version-n
//      envelope into a save-version-(n+1) envelope:
//          MIGRATIONS[1] = (env, tables) => {
//            const nCells = env.state.dims.nStates * env.state.dims.nGoods;
//            env.state.stocks.reserved = new Float64Array(nCells);   // new field: fill from tables / zero
//            env.state.shapeVersion = 2;
//            return env;
//          };
//      It gets the envelope already decoded (typed arrays are real typed arrays) and the CURRENT tables.
//      Fill new fields from the tables or with neutral values; never read the random streams.
//   3. Add a golden save of the old version to tests/golden/ (Phase 0 has none: version 1 is the first).
//   4. Never delete or rewrite a released migration; fix mistakes with a new one.
//
// The chain is run by migrate() for n = env.saveVersion .. SAVE_VERSION - 1.

import { N_LINE } from '../core/fiscal/consts.js';

export const SAVE_VERSION = 1;

/**
 * restrideLines(world) -> names re-strided. The budget has 18 lines (V3WAY-17DEC s.1 added food guarantees and export
 * subsidies, politics and buy-out, fares, bank rescues, licences and embassies; the fares line went with Assisted passage,
 * 19 Dec 2026). A save made with 11, 13 or 15 lines has every nNations x 11 (13, 15) array short of the stride: each is
 * copied into the new stride, the new lines at 0. A 19-line save drops line 15 (fares). Arrays at the new length are left alone.
 */
export function restrideLines(world) {
  const nN = world.dims?.nNations;
  if (!(nN > 0)) return [];
  const done = [], preEmbassy = !!world.diplo && world.diplo.embassy === undefined;   // an 18-line save made before embassies
  const fix = (obj, key, name) => {
    const a = obj?.[key];
    if (!ArrayBuffer.isView(a) || (a.length === nN * N_LINE && !preEmbassy)) return;
    const old = [11, 13, 15, 19].find((o) => a.length === nN * o) ?? (preEmbassy && a.length === nN * 18 ? 18 : 0);
    if (!old) return;
    const b = new a.constructor(nN * N_LINE);
    // 18 (before embassies) and 19 lines both hold fares at 15: drop it, the lines after move down one
    if (old >= 18) { for (let n = 0; n < nN; n++) for (let l = 0; l < old - 1; l++) b[n * N_LINE + l] = a[n * old + (l < 15 ? l : l + 1)]; }
    else for (let n = 0; n < nN; n++) for (let l = 0; l < old; l++) b[n * N_LINE + l] = a[n * old + l];
    obj[key] = b; done.push(name);
  };
  fix(world.fiscal, 'level', 'fiscal.level'); fix(world.fiscal, 'need', 'fiscal.need'); fix(world.fiscal, 'spendTotal', 'fiscal.spendTotal');
  fix(world.flows, 'spendWeek', 'flows.spendWeek');
  const o = world.fiscal?.obl4;   // obligation ring nN x lines x 4 weeks: drop the fares line (k 5 of 10, or of 9 before embassies)
  const ok = ArrayBuffer.isView(o) ? (o.length === nN * 10 * 4 ? 10 : preEmbassy && o.length === nN * 9 * 4 ? 9 : 0) : 0;
  if (ok) {
    const b = new o.constructor(nN * 9 * 4);
    for (let n = 0; n < nN; n++) for (let k = 0; k < ok - 1; k++) for (let w = 0; w < 4; w++) b[(n * 9 + k) * 4 + w] = o[(n * ok + (k < 5 ? k : k + 1)) * 4 + w];
    world.fiscal.obl4 = b; done.push('fiscal.obl4');
  }
  return done;
}

/**
 * retireUnions(world) -> names changed. A save from before Power Blocs (no diplo.blocs) may hold two-nation customs unions (agreement level 3,
 * diplo.union leaders) and the old sway matrix: every level-3 agreement drops to a trade agreement (level 2), diplo.union is reset to -1 (no blocs
 * exist yet; the month end recomputes it) and sway goes. fillMissing then adds blocs, leverage, blocCooldown and declined. design/unrest-diplomacy.md.
 */
export function retireUnions(world) {
  const D = world.diplo;
  if (!D || D.blocs !== undefined) return [];
  const done = [];
  if (D.agree) { for (let i = 0; i < D.agree.length; i++) if (D.agree[i] === 3) { D.agree[i] = 2; if (!done.includes('diplo.agree')) done.push('diplo.agree'); } }
  if (D.union) { D.union.fill(-1); done.push('diplo.union'); }
  if (D.sway !== undefined) { delete D.sway; done.push('diplo.sway'); }
  return done;
}

/** Law steps before the 19 Dec 2026 rework, by law group: old step -> new step. Welfare: Workhouses -> Poor Laws, Relief
 *  insurance -> Old Age Pension; Migration: Assisted passage -> No Migration Controls; Free Speech: Press bureau, Licensed
 *  press, Free press -> Censorship, Right of Assembly, Protected Speech (Outlawed Dissent is new at 0). */
const LAW_REMAP_19DEC = Object.freeze({ 6: [0, 1, 1, 3], 8: [0, 1, 2, 2], 10: [1, 2, 3] });
const ROWS_19DEC = Object.freeze({ 6: [0, 4], 8: [8, 4], 10: [10, 3] });   // [lg, old step count] -> old law rows

/**
 * remapLaws19Dec(world) -> names remapped. A save with no politics.lawLayout predates the rework, one at layout 2 predates
 * the removal of Public housing (19 Dec 2026, Raymond: it did nothing; its holders go to Rent controls): its law steps
 * (P.law and the nations mirrors), campaign and promise steps and law-row indices (calc, demand, stanceMods) are carried
 * to the new steps; a step that no longer exists goes to its nearest. Run before fillMissing fills lawLayout.
 */
export function remapLaws19Dec(world) {
  const P = world.politics, nN = world.dims?.nNations;
  if (!P || P.lawLayout >= 6 || !(nN > 0) || !P.law) return [];
  if (P.lawLayout === 5) return restrideSecurity(P,nN);
  if (P.lawLayout >= 4) return restrideGovernment(P, nN);
  if (P.lawLayout >= 3) { restrideHealth(P, nN); return restrideGovernment(P, nN); }
  if (P.lawLayout === undefined) remapRows(world, P, nN);
  // layout 2 -> 3: Housing (law group 15) loses Public housing (step 3, law row 55): its holders go to Rent controls
  const NLG15 = 16, h = world.nations?.housing;
  for (let n = 0; n < nN; n++) if (P.law[n * NLG15 + 15] === 3) P.law[n * NLG15 + 15] = 2;
  if (h) for (let n = 0; n < nN; n++) if (h[n] === 3) h[n] = 2;
  for (const c of P.campaign ?? []) if (c && c.lg === 15 && c.target === 3) c.target = 2;
  for (const pr of P.promises ?? []) if (pr.lg === 15 && pr.step === 3) pr.step = 2;
  for (const m of P.stanceMods ?? []) if (m.step === 55) m.step = 54;
  if (P.demand) for (let i = 0; i < P.demand.length; i++) if (P.demand[i] === 55) P.demand[i] = 54;
  if (P.calc && P.calc.length % 56 === 0) {
    const nb = P.calc.length / 56, c = new P.calc.constructor(nb * 55);
    for (let b = 0; b < nb; b++) for (let r = 0; r < 55; r++) c[b * 55 + r] = P.calc[b * 56 + r];
    P.calc = c;
  }
  P.lawLayout = 3;
  restrideHealth(P, nN);
  return restrideGovernment(P, nN);
}

/**
 * restrideHealth(P, nN) -> names remapped. Layout 3 -> 4 (19 Dec 2026, Raymond: Victoria 3's Health System law group): law group
 * 16 health_system is appended, so the per-group arrays (law, since, window) go from 16 to 17 a nation, the new group at step 0
 * (No Health System). Its four law rows are appended to laws.json: padLawRows widens the per-row arrays. The nations.healthSystem
 * mirror is filled by fillMissing.
 */
export function restrideHealth(P, nN) {
  const A = 16, B = 17;
  for (const k of ['law', 'since', 'window']) {
    const a = P[k];
    if (!a || a.length !== nN * A) continue;
    const b = new a.constructor(nN * B);
    for (let n = 0; n < nN; n++) for (let lg = 0; lg < A; lg++) b[n * B + lg] = a[n * A + lg];
    P[k] = b;
  }
  P.lawLayout = 4;
  return ['politics.law'];
}

/**
 * restrideGovernment(P, nN) -> names remapped. Layout 4 -> 5 (19 Dec 2026, Raymond: Victoria 3's Bureaucracy and Church and State law
 * groups): groups 17 bureaucracy and 18 church_and_state are appended, so the per-group arrays (law, since, window) go from 17 to 19
 * a nation. Old nations land on Appointed Bureaucrats (step 2) and Freedom of Conscience (step 1), the start laws (consts.js
 * DEFAULT_STEP), not on step 0. The eight law rows are appended to laws.json (padLawRows); the mirrors come from fillMissing.
 */
export function restrideGovernment(P, nN) {
  const A = 17, B = 19, START = [2, 1];
  for (const k of ['law', 'since', 'window']) {
    const a = P[k];
    if (!a || a.length !== nN * A) continue;
    const b = new a.constructor(nN * B);
    for (let n = 0; n < nN; n++) {
      for (let lg = 0; lg < A; lg++) b[n * B + lg] = a[n * A + lg];
      if (k === 'law') for (let i = 0; i < START.length; i++) b[n * B + A + i] = START[i];
    }
    P[k] = b;
  }
  return restrideSecurity(P,nN);
}

function restrideSecurity(P,nN) {
  for (const key of ['law','since','window']) {
    const a = P[key];
    if (a?.length !== nN*19) continue;
    const b = new a.constructor(nN*21);
    for (let n=0;n<nN;n++) b.set(a.subarray(n*19,n*19+19),n*21);
    P[key] = b;
  }
  P.lawLayout = 6;
  return ['politics.law'];
}

// Six- and nine-group saves. Move Devout into slot 2 and transfer old financial
// interests to Industrialists. Keep the stored national and state totals intact.
export function remapGroups19Dec(world) {
  const P = world.politics, nN = world.dims?.nNations, nS = world.dims?.nStates;
  const OLD = P?.clout?.length / nN, NEW = 8;
  if (![6,9].includes(OLD)) return [];
  const id = g => g === 2 ? 0 : g === 8 ? 2 : g;
  const restride = (a, outer, fill = 0, sum = false) => {
    if (!a?.length || a.length % (outer * OLD)) return a;
    const inner = a.length / (outer * OLD), b = new a.constructor(outer * NEW * inner).fill(fill);
    for (let o=0;o<outer;o++) for (let g=0;g<OLD;g++) for (let j=0;j<inner;j++) {
      const k = (o*NEW+id(g))*inner+j, value = a[(o*OLD+g)*inner+j];
      if (g !== 2) b[k] = value;
      else if (sum) b[k] += value;
    }
    return b;
  };
  const nP = P.lean && P.lean.length % (nN * OLD) === 0 ? P.lean.length / (nN * OLD) : 0;
  for (const [k, fill] of [['clout', 0], ['approval', 0], ['parts', 0], ['mood', 0], ['calc', 127], ['demand', -1],
    ['demandSince', 0], ['leader', 255], ['retire', -1], ['defiantCool', 0]]) P[k] = restride(P[k], nN, fill, k === "clout");
  P.weightS = restride(P.weightS, nS, 0, true);
  if (nP) P.lean = restride(P.lean, nN * nP, 0, true);
  if (P.trig?.L07) P.trig.L07 = restride(P.trig.L07, nN);
  for (const a of [P.lead,P.ruling,world.ai?.lead,world.ai?.leadPrev,world.ai?.override?.lead])
    if (a) for (let n=0;n<a.length;n++) a[n] = id(a[n]);
  for (const list of [P.memory,P.promises,P.orgMult,P.stanceMods])
    for (const item of list ?? []) item.group = id(item.group);
  for (const c of P.campaign ?? []) if (c) for (const key of ['patron','conceded'])
    if (c[key]) c[key] = c[key].map(id);
  if (P.mov) {
    P.mov.ig = [];
    for (const m of P.mov.list ?? []) {
      m.igSupport = restride(m.igSupport,1);
      for (const key of ['supports','influences']) m[key] = [...new Set((m[key] ?? []).map(id))];
    }
  }
  for (const card of world.events?.cards ?? []) {
    if (card.unit?.rebels) card.unit.rebels = [...new Set(card.unit.rebels.map(id))];
    if (card.unit?.roles) for (const key of Object.keys(card.unit.roles)) card.unit.roles[key] = id(card.unit.roles[key]);
  }
  if (P.temper) P.temper.fill(-1);
  allocatePolitics(P,nN);
  for (let n=0;n<nN;n++) {
    if (P.ruling?.[n] >= 0) P.cabinet[n] = 1 << P.ruling[n];
    for (let g=0;g<NEW;g++) P.rank[n*NEW+g] = politicalRank(0,P.clout[n*NEW+g]);
  }
  P.igLayout = 3; P.leanNow = 1;
  return ['politics.groups'];
}

function remapRows(world, P, nN) {
  const NLG = 16, mirror = { 6: 'poorRelief', 8: 'immigration', 10: 'press' };
  const step = (lg, s) => LAW_REMAP_19DEC[lg]?.[s] ?? s;
  for (let n = 0; n < nN; n++) for (const lg of [6, 8, 10]) P.law[n * NLG + lg] = step(lg, P.law[n * NLG + lg]);
  for (const [lg, f] of Object.entries(mirror)) { const a = world.nations?.[f]; if (a) for (let n = 0; n < nN; n++) a[n] = step(+lg, a[n]); }
  for (const c of P.campaign ?? []) if (c && typeof c.lg === 'number') c.target = step(c.lg, c.target);
  for (const pr of P.promises ?? []) if (typeof pr.lg === 'number') pr.step = step(pr.lg, pr.step);
  // law rows: old table 56 rows with Welfare at 21-24, Migration 29-32, Free Speech 37-39; new: Migration 29-31, Free Speech 36-39
  const rowMap = new Int16Array(56);
  for (let r = 0; r < 56; r++) rowMap[r] = r < 21 ? r : r <= 24 ? 21 + step(6, r - 21) : r <= 28 ? r : r <= 32 ? 29 + step(8, r - 29) : r <= 36 ? r - 1 : r <= 39 ? 36 + step(10, r - 37) : r;
  const row = (r) => (r >= 0 && r < 56 ? rowMap[r] : r);
  for (const m of P.stanceMods ?? []) m.step = row(m.step);
  if (P.demand) for (let i = 0; i < P.demand.length; i++) P.demand[i] = row(P.demand[i]);
  if (P.calc && P.calc.length % 56 === 0) {
    const old = P.calc.slice(), nb = P.calc.length / 56;
    P.calc.fill(127);
    for (let b = 0; b < nb; b++) for (let r = 0; r < 56; r++) P.calc[b * 56 + rowMap[r]] = old[b * 56 + r];
  }
}

/**
 * addPrivateSchools(world) -> names changed. A save with no politics.eduLayout predates Private Schools (19 Dec 2026, V3
 * law_private_schools), now Education step 2 (law group 9): Public Schools and Compulsory Primary move from 2, 3 to 3, 4 in
 * P.law, the nations mirror, campaigns and promises. Run before fillMissing fills eduLayout.
 */
export function addPrivateSchools(world) {
  const P = world.politics, nN = world.dims?.nNations;
  if (!P || P.eduLayout !== undefined || !(nN > 0) || !P.law) return [];
  const stride = P.law.length / nN, EDU = 9, up = (s) => (s >= 2 ? s + 1 : s), m = world.nations?.education;
  for (let n = 0; n < nN; n++) P.law[n * stride + EDU] = up(P.law[n * stride + EDU]);
  if (m) for (let n = 0; n < nN; n++) m[n] = up(m[n]);
  for (const c of P.campaign ?? []) if (c && c.lg === EDU) c.target = up(c.target);
  for (const pr of P.promises ?? []) if (pr.lg === EDU) pr.step = up(pr.step);
  P.eduLayout = 1;
  return ['politics.education'];
}

/**
 * padLawRows(world, fresh) -> names widened. Law rows are only ever appended to laws.json, so a save made with fewer rows
 * keeps its row indices: its row-indexed arrays (calc per nation x group, lockUntil per nation) gain the new rows, empty
 * (calc 127 = the table's stance, lock 0). The row count is the fresh game's.
 */
export function padLawRows(world, fresh) {
  const P = world.politics, F = fresh?.politics, nN = world.dims?.nNations;
  if (!P || !F?.lockUntil || !(nN > 0)) return [];
  const nL = F.lockUntil.length / nN, done = [];
  const pad = (key, outer, fill) => {
    const a = P[key];
    if (!ArrayBuffer.isView(a) || !(outer > 0) || a.length % outer) return;
    const old = a.length / outer;
    if (old >= nL) return;
    const b = new a.constructor(outer * nL).fill(fill);
    for (let k = 0; k < outer; k++) for (let r = 0; r < old; r++) b[k * nL + r] = a[k * old + r];
    P[key] = b; done.push(`politics.${key}`);
  };
  pad('calc', F.calc ? F.calc.length / nL : 0, 127); pad('lockUntil', nN, 0);
  return done;
}

/** MIGRATIONS[n]: (envelope at version n, tables) -> envelope at version n + 1. Empty at v2 release. */
export const MIGRATIONS = Object.freeze([]);

export class SaveError extends Error {
  constructor(message, code) { super(message); this.name = 'SaveError'; this.code = code; }
}

/**
 * migrate(env, tables, { migrations, target }) -> { env, notes }
 * env must be decoded. Refuses a save newer than target; refuses a gap in the chain.
 */
export function migrate(env, tables, { migrations = MIGRATIONS, target = SAVE_VERSION } = {}) {
  const notes = [];
  const from = env.saveVersion;
  if (!Number.isInteger(from) || from < 0) throw new SaveError(`save version "${from}" is not valid`, 'bad-version');
  if (from > target) {
    throw new SaveError(`This save was made with a newer version of the game (save version ${from}, this game reads up to ${target}).`, 'too-new');
  }
  let cur = env;
  for (let n = from; n < target; n++) {
    const step = migrations[n];
    if (typeof step !== 'function') throw new SaveError(`no migration from save version ${n} to ${n + 1}`, 'no-migration');
    cur = step(cur, tables);
    if (!cur || typeof cur !== 'object') throw new SaveError(`migration ${n} -> ${n + 1} returned nothing`, 'bad-migration');
    cur.saveVersion = n + 1;
    notes.push({ kind: 'save-migrated', from: n, to: n + 1 });
  }
  return { env: cur, notes };
}

// ---- Sections added after a save was made (REVIEW-W2 item 6).
// The chain above covers shape changes that bump SAVE_VERSION. Between version bumps (all of v2 development so far)
// later phases added world sections and fields without a bump, so an older save lacks them (e.g. states.fertility,
// P8-start s.7) and used to fail the shape check as "damaged". fillMissing fills every section and every field of a
// section that the save does not have with the value a NEW GAME on the same tables (the same map) has, built with the
// save's own seed and start year and the save's createSim options (see newGameFlags). Fields the save has are never
// touched, so a current save loads bit for bit as before. Only one level deep: a field that is itself an object is
// filled whole when missing, never merged (records keyed by id must not gain new-game entries).

// What a save-version-1 world had from the first release (Phase 0 createWorld, commit 72774e2). These were never
// "added later": a save without one of them is damaged, and is refused rather than filled.
export const BASE_SECTIONS = Object.freeze(['shapeVersion', 'startYear', 'week', 'dims', 'continent', 'alerts', 'states',
  'nations', 'markets', 'stocks', 'flows', 'banks', 'firms', 'buildings', 'households']);
export const BASE_FIELDS = Object.freeze(['states.nation', 'nations.treasury', 'markets.price', 'markets.lastPrice',
  'markets.supply', 'markets.demand', 'markets.fill', 'stocks.qty', 'stocks.inTransit', 'flows.made', 'flows.used']);

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v);

/**
 * newGameFlags(world) -> createSim options the save was made with. A section that only exists when an option is on
 * marks it: finance (world.fin), fiscal (world.fiscal, with finance), pop (world.pop.on; no pop section = on). Absent
 * markers mean the option was off, so a switched-off subsystem is never switched on by a load.
 */
export function newGameFlags(world) {
  const finance = !!world.fin;
  return { finance, fiscal: finance && !!world.fiscal, pop: world.pop ? world.pop.on !== 0 : true };
}

/**
 * fillMissing(world, fresh) -> paths filled ('section' or 'section.field'). Mutates world (a decoded copy).
 * fresh: a new game's world on the same tables (same dims). Sections that are not plain objects (lists, numbers) are
 * filled only when missing. A missing BASE_SECTIONS / BASE_FIELDS entry throws SaveError 'damaged' (never filled).
 */
// Technology IDs are append-only. Preserve the nation stride, research and first discoveries.
function widenResearch(world,fresh) {
  const n = world.dims?.nNations, width = fresh.research?.first?.length;
  const old = world.nations?.tech?.length / n;
  if (!(old > 0 && Number.isInteger(old) && old < width)) return;
  function widen(obj,k,rows,fill=0) {
    const a = obj?.[k];
    if (a?.length !== old*rows) return;
    const b = new a.constructor(width*rows).fill(fill);
    for (let i=0;i<rows;i++) b.set(a.subarray(i*old,(i+1)*old),i*width);
    obj[k] = b;
  }
  widen(world.nations,'tech',n);
  for (const k of ['prog','exp','cost','spread']) widen(world.research,k,n);
  for (const k of ['first','firstWeek']) widen(world.research,k,1,-1);
}
export function fillMissing(world, fresh) {
  widenResearch(world,fresh);
  for (const sec of BASE_SECTIONS) if (world[sec] === undefined) throw new SaveError(`This save is damaged: ${sec} is missing.`, 'damaged');
  for (const path of BASE_FIELDS) {
    const [sec, k] = path.split('.');
    if (world[sec]?.[k] === undefined) throw new SaveError(`This save is damaged: ${path} is missing.`, 'damaged');
  }
  const filled = [...retireUnions(world), ...remapLaws19Dec(world), ...addPrivateSchools(world), ...remapGroups19Dec(world), ...padLawRows(world, fresh), ...restrideLines(world).map((x) => `restride:${x}`)];
  for (const [sec, val] of Object.entries(fresh)) {
    if (val === undefined) continue;
    if (!(sec in world) || world[sec] === undefined) { world[sec] = val; filled.push(sec); continue; }
    if (!isPlain(val) || !isPlain(world[sec])) continue;
    for (const [k, v] of Object.entries(val)) {
      if (v === undefined || (k in world[sec] && world[sec][k] !== undefined)) continue;
      world[sec][k] = v;
      filled.push(`${sec}.${k}`);
    }
  }
  return filled;
}
