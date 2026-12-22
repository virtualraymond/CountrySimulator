#!/usr/bin/env node
// Generator of data/tables/methods.json and data/tables/methodsteps.json (Raymond, 18 Dec 2026: every building takes Victoria 3's own
// production-method groups, options, recipes, staff and tech gates; design/production-methods-tech.md, buildings-construction.md).
//
//   node tools/methods-gen.js            write both tables
//   node tools/methods-gen.js --check    build in memory, print each building's options, recipes, staff and automation break-evens, write nothing; exit 1 when a table differs from the build
//
// Reads Victoria 3 through tools/v3-pms.mjs (the Steam folder, read-only) and the spec of tools/methods-spec.js (which V3 building each of
// ours is, our techs for V3's, the laws we have). Per building:
//   technique   V3's first group (its base group): one row per option, full recipe and full staff
//   steps       every other V3 group: a methodsteps row per option, `group` = the group's key (pmg_ id without pmg_ and the _building_ suffix),
//               `delta` = the option's own in / out / staff (signed: automation options carry their negative laborers)
//   skipped     options that need a good we lack, slavery, a law or political effect we lack, a V3 tech with no tech of ours, a V3 principle;
//               a group left with only its none option is dropped. Every skip is listed in the report.
// Units: quantity per level a MONTH = V3 per week x 52/12 (scaleV3); staff = V3 employment / 1000 (a staff unit is 1,000 workers). Service
// outputs (railway freight, port shipping) keep the per-building scale of before (service k). Our row ids stay where the V3 option is the same
// (matched by recipe, name or place; tools/methods-prev.json is the frozen table of before the rewrite); an id that vanishes becomes an `alias`
// row (nearest technique plus steps), a step id a `retired` row. Buildings V3 lacks (spec OWN) keep their rows of before.
//
// Units as buildings.md: quantities per level per MONTH. Weekly = monthly x 12 / 52.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadV3, recipeText } from './v3-pms.mjs';
import { PRINCIPLES } from '../core/politics/consts.js';
import { BUILDING_MAP, OWN, EXTRA_TECHNIQUES, FUEL_ROWS, SERVICE_BASE, TECH_MAP, PM_TECH, LAW_MAP, LAW_GROUPS, PM_ORDER, SKIP_PM, PROF, PROF_ORDER, KEEP_ID, ALIAS } from './methods-spec.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

export const W0 = 0.55;                         // hands' wage, 1836, per week (a staff unit's weekly wage = W0 x the profession's wageMultiplier)
// Raymond, 17 Dec 2026: raw producers made 50% more per level. Not applied now: every raw building takes V3 quantities as they are (kept for tools that cite it).
export const RAW_OUTPUT = 1.5;
export const RAW_BUILDINGS = Object.freeze(['coalmine', 'ironmine', 'coppermine', 'sulfurpit', 'timbercamp', 'farm', 'potfarm', 'fishery', 'stock']);
export { BUILDING_MAP, OWN, TECH_MAP, PROF };

const M2W = 12 / 52, W2M = 52 / 12;
// Victoria 3 recipes (Raymond, 18 Dec 2026: one Victoria 3 scale). A spec recipe V('tools5,coal10>iron40') is in V3 goods and
// quantities (common/production_methods). It becomes ours at one scale: quantity per level a week = V3 quantity x V3_QTY (the table
// stores it per month), and every good with a V3 counterpart has basePrice = V3 cost (goods/00_goods.txt) x V3_PRICE, so a V3 chain
// balances here as in V3. Stand-ins for V3 goods we lack (V3G: dye, lead, hardwood) convert at equal V3 value. Buildings that make a
// service (railway: freight units) keep the per-building scale of before (fromV3Service).
// Our goods are Victoria 3's since 18 Dec 2026 (design/goods-needs.md): legacy rows (tools/methods-legacy.json, frozen) that name a
// retired good take its Victoria 3 successor at equal base value (RETIRED_TO); rows of building types no longer in buildings.json drop.
export const V3_QTY = 1;                         // our quantity per level a week = V3 quantity x V3_QTY (V3's own)
export const V3_PRICE = 0.035;                  // our basePrice = V3 cost x V3_PRICE (0.35 x 0.1: a level's money value is what it was at 0.35 quantities)
export const V3P = { fruit: 30, opium: 50, radios: 80, luxury_clothes: 60, small_arms: 60, aeroplanes: 80, fine_art: 200, grain: 20, fish: 20, wood: 20, fabric: 20, coal: 30, groceries: 30, clothes: 30, furniture: 30, paper: 30, meat: 30, liquor: 30,
  sugar: 30, fertilizer: 30, iron: 40, copper: 40, lead: 40, sulfur: 50, hardwood: 40, rubber: 40, oil: 40, glass: 40, tools: 40, tobacco: 40, dye: 40,
  silk: 40, steel: 50, explosives: 50, wine: 50, tea: 50, coffee: 50, engines: 60, porcelain: 70, gold: 100, clippers: 60, steamers: 70,
  transportation: 30, merchant_marine: 50, electricity: 30, automobiles: 100, telephones: 70, luxury_furniture: 60 };
export const V3G = { small_arms: 'arms', wood: 'timber', hardwood: 'timber',
  sulfur: 'sulphur', transportation: 'railfreight', merchant_marine: 'shipping', automobiles: 'autos', dye: 'sulphur', lead: 'copper' };
/** our good id -> V3 good id, where they differ (services included: they keep their own prices) */
export const OURS_V3 = { arms: 'small_arms', timber: 'wood', sulphur: 'sulfur', autos: 'automobiles', railfreight: 'transportation', shipping: 'merchant_marine' };
export const v3Of = (g) => OURS_V3[g] ?? g;
/** goods.json basePrice before this rule (commit 0ae8e34): legacy rows and build bills convert from it at equal value */
export const LEGACY_PRICE = {"grain":2,"potatoes":1.4,"fish":2.2,"meat":3,"canned":6.5,"timber":1.8,"cotton":2.4,"wool":2.2,"iron":3,"copper":4,"sulphur":3.5,"rubber":4,"gold":10,"silver":6,"coal":2.5,"oil":3,"lampoil":8,"electricity":5,"towngas":4,"steel":10,"tools":8,"machinery":15,"fertilizer":5,"explosives":9,"bricks":1.5,"cement":3,"glass":6,"paper":5,"ships":75,"cloth":5.5,"clothes":9.5,"furniture":6,"sugar":3,"tea":6,"coffee":5,"tobacco":3.5,"liquor":4.2,"wine":4,"silk":9,"spices":10,"porcelain":10,"finefurniture":14,"bicycles":18,"appliances":24,"autos":45,"engines":15,"luxury_furniture":14,"groceries":6.5,"telephones":24,"fabric":5.5,"clippers":64,"steamers":75};
/** the price our goods.json carries for a good that has a V3 counterpart (null: none; the price stays) */
export const v3Price = (g) => (v3Of(g) in V3P && !(g in V3G) && !SERVICE_GOODS.has(g) ? Math.round(V3P[v3Of(g)] * V3_PRICE * 1000) / 1000 : null);
const SERVICE_GOODS = new Set(['railfreight', 'shipping', 'haulage', 'lodging', 'service', 'construction']);
/** retired good -> [successor, per legacy row id where it differs]; quantities convert at equal base value */
export const RETIRED_TO = { machinery: 'engines', finefurniture: 'luxury_furniture', canned: 'groceries', appliances: 'telephones', cloth: 'fabric',
  cotton: 'fabric', wool: 'fabric', potatoes: 'grain', lampoil: 'oil', cement: 'steel', ships: 'steamers' };
const RETIRED_BY_ROW = { 'shipyard.wooden_sail': { ships: 'clippers' } };
function toV3Goods(list, rowId, price) {
  const out = [];
  for (const x of list ?? []) {
    const to = RETIRED_BY_ROW[rowId]?.[x.good] ?? RETIRED_TO[x.good];
    const tg = to ?? x.good, lp = LEGACY_PRICE[x.good] ?? price[x.good], np = price[tg];
    const y = lp > 0 && np > 0 && lp !== np ? { ...x, good: tg, qty: r3(x.qty * lp / np) } : (to ? { ...x, good: to } : x);   // equal value at legacy prices
    const hit = out.find((z) => z.good === y.good);
    if (hit) hit.qty = r3(hit.qty + y.qty); else out.push({ ...y });
  }
  return out;
}
const val3 = (m) => Object.entries(m).reduce((a, [g, q]) => a + q * V3P[g], 0);
const byOurs = (m) => { const r = {}; for (const [g, q] of Object.entries(m)) { const o = V3G[g] ?? g; r[o] = (r[o] ?? 0) + q * V3P[g]; } return r; };
/** V3 quantities (a side of a recipe, negatives allowed) -> ours, per month: x V3_QTY x 52/12; a stand-in converts at equal V3 value */
function scaleV3(side) {
  const r = {};
  for (const [g, q] of Object.entries(side)) {
    const o = V3G[g] ?? g;
    r[o] = (r[o] ?? 0) + q * V3P[g] / V3P[v3Of(o)] * V3_QTY * W2M;
  }
  return r;
}

const r3 = (x) => Math.round(x * 1000) / 1000;
const r1 = (x) => Math.round(x * 10) / 10;
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const sentence = (s) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

// ------------------------------------------------------------------ Victoria 3 names, groups, matching
const V3_LOC = 'C:/Program Files (x86)/Steam/steamapps/common/Victoria 3/game/localization/english';
let LOC = null;
function locName(key, fallback) {
  if (!LOC) {
    LOC = {};
    if (fs.existsSync(V3_LOC)) for (const f of fs.readdirSync(V3_LOC).filter((x) => x.endsWith('.yml'))) {
      for (const l of fs.readFileSync(path.join(V3_LOC, f), 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([\w.-]+):\d*\s+"(.*?)"\s*(?:#.*)?$/); if (m) LOC[m[1]] = m[2]; }
    }
  }
  let v = LOC[key];
  for (let i = 0; i < 4 && v && /\$([\w.-]+)\$/.test(v); i++) v = v.replace(/\$([\w.-]+)\$/g, (_, k) => LOC[k] ?? '?');
  if (!v || /[?$[\]]/.test(v)) return fallback;
  return v.replace(/§.|\\n/g, '').trim();
}
/** 'pm_atmospheric_engine_pump_building_coal_mine' -> 'atmospheric_engine_pump' */
const pmSlug = (id) => id.replace(/^pm_/, '').replace(/_building_[a-z_]+$/, '').replace(/_(?:cotton|sugar|tobacco|tea|coffee|rubber|silk)$/, '');
const pmTitle = (id) => sentence(locName(id, pmSlug(id).replace(/_/g, ' ')));
const CROP = '(?:cotton|sugar|tobacco|tea|coffee|rubber|silk)';
/** 'pmg_steam_automation_building_coal_mine' -> 'steam_automation'; 'pmg_exploitation_sugar', 'pmg_cotton_exploitation' -> 'exploitation' */
export const groupKey = (gid) => gid.replace(/^pmg_/, '').replace(/_building_[a-z_]+$/, '').replace(new RegExp(`_${CROP}_plantation$`), '')
  .replace(new RegExp(`_${CROP}$`), '').replace(new RegExp(`^${CROP}_`), '');
const parseText = (t) => { const side = (s) => Object.fromEntries([...(s ?? '').matchAll(/([a-z_]+)(-?[\d.]+)/g)].map((m) => [m[1], +m[2]])); const [i, o] = t.split('>'); return { in: side(i), out: side(o) }; };
const canon = (rec) => JSON.stringify([Object.entries(rec.in).sort(), Object.entries(rec.out).sort()]);
const PRIN = /_principle_/;
/** principleOf(list) -> { group, level } of V3 unlocking_principles (any one of them: the lowest level of a group we have), or null.
 *  'principle_transport_3' -> { group: 'transport', level: 3 } (consts.js PRINCIPLES; design/unrest-diplomacy.md Power Blocs). */
export function principleOf(list) {
  let best = null;
  for (const x of list ?? []) {
    const m = /^principle_(\w+)_(\d)$/.exec(x);
    if (m && PRINCIPLES.GROUPS[m[1]] && (!best || +m[2] < best.level)) best = { group: m[1], level: +m[2] };
  }
  return best;
}
const prinName = (pr) => `${PRINCIPLES.GROUPS[pr.group].name} ${pr.level}`;


/** replacements(rows, v3): a principle row that a V3 option names in replacement_if_valid takes that option's row as `replaces` (it runs in its place while
 *  the principle is held, and gives way when it is not: core/research/principlemethods.js) and that row's tech gate (V3 lists the same technology). */
function replacements(rows, v3) {
  for (const r of rows) {
    if (!r.principle) continue;
    const base = rows.find((x) => x !== r && v3.pms[x.v3pm]?.replacement === r.v3pm);
    if (base) { r.replaces = base.id; r.needs = [...base.needs]; r.needsText = base.needsText; if (base.start) r.start = true; }
  }
}

/** forbiddenBy of a V3 option (our law ids): its disallowing_laws, and for unlocking_laws every other step of their law group (LAW_MAP) */
function lawsForbidding(p) {
  const out = [];
  for (const l of p.notLaws) for (const id of LAW_MAP[l] ?? []) if (!out.includes(id)) out.push(id);
  const open = new Set(p.laws.flatMap((l) => LAW_MAP[l] ?? []));
  for (const g of new Set([...open].map((id) => id.split('.')[0]))) {
    for (const s of LAW_GROUPS[g] ?? []) { const id = `${g}.${s}`; if (!open.has(id) && !out.includes(id)) out.push(id); }
  }
  return out;
}
function emptyRec(p) { return !Object.keys(p.in).length && !Object.keys(p.out).length && !Object.keys(p.emp).length; }
const ourGood = (g) => V3G[g] ?? g;
const sumGood = (side) => { const r = {}; for (const [g, q] of Object.entries(side)) { const o = ourGood(g); r[o] = (r[o] ?? 0) + q; } return r; };

const INFRA = { 'port.sailing_quays': 3, 'port.industrial_port': 4, 'port.modern_port': 5,
  'railway.iron_rails': 20, 'railway.steel_rails': 25, 'railway.steam_trains_principle_transport_3': 30,
  'railway.electric_trains': 30, 'railway.electric_trains_principle_transport_3': 40,
  'railway.diesel_trains': 40, 'railway.diesel_trains_principle_transport_3': 55 };
export function build({ legacy = read('tools/methods-legacy.json'), goods = read('data/tables/goods.json'), services = read('data/tables/services.json'),
  profs = read('data/tables/professions.json'), techs = read('data/tables/techs.json'), buildings = read('data/tables/buildings.json'),
  prev = read('tools/methods-prev.json'), v3 = loadV3() } = {}) {
  if (!v3) throw new Error('Victoria 3 files not found (tools/v3-pms.mjs V3_DIR): the generator reads them');
  const types = new Set(buildings.rows.map((r) => r.id));
  const typeOrder = buildings.rows.map((r) => r.id);
  const goodIds = new Set([...goods.rows, ...services.rows].map((g) => g.id));
  const price = Object.fromEntries([...goods.rows, ...services.rows].map((g) => [g.id, g.basePrice ?? 0]));
  const mult = Object.fromEntries(profs.rows.map((p) => [p.id, p.wageMultiplier ?? 0]));
  const techName = Object.fromEntries(techs.rows.map((t) => [t.id, t.name]));
  const wage = (p) => W0 * (mult[p] ?? 1);                                 // per week
  const needsOf = (l) => (l.length ? { needs: l, needsText: l.map((x) => `${x} ${techName[x] ?? ''}`.trim()).join(' + '), start: false } : { needs: [], needsText: 'start', start: true });
  const profit = (r) => {
    let v = 0;
    for (const o of r.outputs) v += o.qty * price[o.good];
    for (const i of r.inputs) v -= i.qty * price[i.good];
    for (const s of r.staff) v -= s.qty * wage(s.profession) * W2M;
    return v;
  };
  const out = { methods: [], steps: [], report: [], skipped: [] };
  const mapped = new Set(Object.keys(BUILDING_MAP)), own = new Set(OWN);
  const prevM = (b) => prev.methods.filter((r) => r.building === b).sort((x, y) => x.order - y.order);
  const prevS = (b) => prev.steps.filter((r) => r.building === b);
  const skip = (b, id, why) => { out.skipped.push({ building: b, pm: id, why }); };

  // ---- rows of buildings neither mapped nor ours (none today): the frozen legacy rows, converted to our goods
  const legacyOnly = legacy.rows.filter((r) => types.has(r.building) && !mapped.has(r.building) && !own.has(r.building)).map((r) => ({ ...r, inputs: toV3Goods(r.inputs, r.id, price), outputs: toV3Goods(r.outputs, r.id, price) }));
  const legacyCap = {};
  for (const r of legacyOnly) legacyCap[r.building] ??= r.return ? r.profit / r.return : 0;

  // ---- service scale: our money per V3 money, from the base option's V3 output value and the output of the row of before
  const val3 = (m) => Object.entries(m).reduce((a, [g, q]) => a + q * V3P[g], 0);
  const svcK = {};
  for (const [b, S] of Object.entries(SERVICE_BASE)) {
    const row = prev.methods.find((r) => r.id === S.row), base = v3.pms[S.pm];
    svcK[b] = row.outputs.reduce((a, o) => a + o.qty * price[o.good], 0) / val3(base.out);
  }
  /** { inputs, outputs } of a V3 recipe at our units; a service building's goods at the one money rate svcK */
  function convert(b, p, signed) {
    const k = svcK[b];
    const side = (m, out) => {
      const r = {};
      for (const [g, q] of Object.entries(m)) {
        // Railways sell the good transportation at Victoria 3's own quantities (Raymond, 22 Dec 2026).
        const rail = out && b === 'railway' && g === 'transportation';
        const o = rail ? g : ourGood(g);
        r[o] = (r[o] ?? 0) + (rail ? q * V3_QTY * W2M : k != null ? k * q * V3P[g] / price[o] : q * V3P[g] / V3P[v3Of(o)] * V3_QTY * W2M);
      }
      return Object.entries(r).map(([good, v]) => ({ good, qty: r3(v) })).filter((x) => (signed ? x.qty !== 0 : x.qty > 0));
    };
    return { inputs: side(p.in), outputs: side(p.out, true) };
  }
  const staffOf = (emp) => {
    const r = {};
    for (const [p, q] of Object.entries(emp)) r[PROF[p]] = (r[PROF[p]] ?? 0) + q / 1000;
    return PROF_ORDER.filter((p) => r[p]).map((p) => ({ profession: p, qty: r3(r[p]) }));
  };

  for (const b of typeOrder) {
    if (own.has(b)) {                                              // Victoria 3 lacks it: today's rows, kept
      for (const r of prevM(b)) out.methods.push({ ...r, group: 'technique' });
      out.steps.push(...prev.steps.filter((r) => r.building === b && (r.group === 'alias' || r.group === 'retired')));
      for (const r of prevS(b)) if (r.group !== 'alias' && r.group !== 'retired') out.steps.push({ id: r.id, building: b, group: 'retired', note: 'migration: the labour, power and secondary steps of buildings Victoria 3 lacks were removed 18 Dec 2026' });
      continue;
    }
    if (b === 'arts_academy' || b === 'urban_centre') {
      const art = b === 'arts_academy';
      const amounts = m => Object.entries(m).map(([good,q]) => ({good, qty:r3(q * W2M)}));
      const r = {id:b+'.basic', name:art ? 'Traditional art' : 'Market stalls and passenger transport',
        building:b, group:'technique', order:1, source:'tools/methods-gen.js', ...needsOf([]),
        inputs:amounts(art ? {paper:10} : {}), outputs:amounts(art ? {fine_art:5} : {consumer_services:15,transportation:2}),
        staff:staffOf(art ? {laborers:500,clerks:500} : v3.pms.pm_market_stalls.emp)};
      r.profit = r1(profit(r));
      out.methods.push(r);
      continue;
    }
    if (!mapped.has(b)) {
      const lr = legacyOnly.filter((r) => r.building === b);
      for (const r of lr) {
        const n = { ...r, group: 'technique' };
        if (legacyCap[b]) { n.profit = r1(profit(n)); n.return = Math.round(n.profit / legacyCap[b] * 100) / 100; }
        out.methods.push(n);
      }
      continue;
    }
    const v3b = BUILDING_MAP[b], gids = v3.buildings[v3b];
    if (!gids) throw new Error(`${b}: ${v3b} is not a V3 building`);
    const cap = prev.capRatio[b] ?? 0;                              // a building with no rows of before (public: no output) has no profit scale
    const oldT = prevM(b), oldS = prevS(b).filter((r) => r.group !== 'alias' && r.group !== 'retired');
    const liveS = oldS.filter((r) => !/\.(labour|power)\./.test(r.id));        // labour and power steps are gone (retired below)

    // ---- match today's rows to V3 options: recipe, then name, then the id the spec names, then the first of the ladder
    const kindOf = (gid) => (gid === gids[0] ? 'tech' : 'step');
    const opts = gids.flatMap((gid) => (v3.groups[gid] ?? []).map((id) => ({ id, gid, kind: kindOf(gid), p: v3.pms[id] })));
    const rows = [...oldT.map((r) => ({ ...r, kind: 'tech' })), ...liveS.map((r) => ({ ...r, kind: 'step' }))];
    const hit = new Map(), used = new Set();
    const take = (o, r) => { if (!hit.has(o.id) && !used.has(r.id) && o.kind === r.kind) { hit.set(o.id, r); used.add(r.id); } };
    const rec = (o) => (!emptyRec(o.p) && !PRIN.test(o.id) ? canon(o.p) : null), nameIs = (r, o) => slug(r.name) === pmSlug(o.id) || slug(r.name) === slug(pmTitle(o.id));
    const alike = (o, r) => r.v3 && rec(o) && canon(parseText(r.v3)) === rec(o);
    for (const o of opts) for (const r of rows) if (alike(o, r) && nameIs(r, o)) { take(o, r); if (hit.has(o.id)) break; }
    for (const o of opts) if (!hit.has(o.id) && opts.filter((x) => rec(x) === rec(o)).length === 1) for (const r of rows) if (alike(o, r)) { take(o, r); if (hit.has(o.id)) break; }
    for (const o of opts) if (!hit.has(o.id) && !PRIN.test(o.id) && !emptyRec(o.p)) for (const r of rows) if (nameIs(r, o)) { take(o, r); if (hit.has(o.id)) break; }
    for (const [rid, pid] of Object.entries(KEEP_ID)) { const r = rows.find((x) => x.id === rid), o = opts.find((x) => x.id === pid); if (r && o ) take(o, r); }
    const first = rows.find((r) => r.kind === 'tech' && !used.has(r.id)), firstOpt = opts.find((o) => o.kind === 'tech' && !hit.has(o.id) && !PRIN.test(o.id) && !emptyRec(o.p));
    if (first && firstOpt && first === rows.filter((r) => r.kind === 'tech')[0]) take(firstOpt, first);

    // ---- which options we take
    const info = new Map();
    for (const o of opts) {
      const p = o.p, why = [];
      if (!p) { info.set(o.id, { skip: 'not in the V3 files' }); continue; }
      const today = hit.get(o.id);
      if (/^slave_exploitation/.test(o.id)) why.push('slavery');
      const prin = principleOf(p.principles);   // a Trade League principle option: open while the nation's bloc holds the group at that level
      if (p.principles?.length && !prin) why.push(`needs a V3 principle we lack: ${p.principles.join(',')}`);
      if (SKIP_PM[o.id]) why.push(SKIP_PM[o.id]);
      if (p.laws.length && !p.laws.some((l) => LAW_MAP[l])) why.push(`needs law ${p.laws.join(',')}`);
      const lack = [...new Set([...Object.keys(p.in), ...Object.keys(p.out)].filter((g) => !(g in V3P) || !goodIds.has(ourGood(g))))];
      if (lack.length) why.push(`good we lack: ${lack.join(',')}`);
      let needs = [];
      const own = PM_TECH[`${b}:${o.id}`] ?? PM_TECH[o.id];
      if (own) needs = own;   // spec PM_TECH: our strand tech for it, before today's gate and the tech table
      else if (today?.v3 && today.needs?.length && !p.techs.length) { needs = today.needs; out.report.push(`GATE ${b} ${o.id}: V3 has no tech for it, today's table gates it by ${needs.join('+')}; today's kept`); }
      else if (today?.v3 && today.needs?.length) {
        needs = today.needs;
        const tab = p.techs.every((x) => TECH_MAP[x]) ? [...new Set(p.techs.flatMap((x) => TECH_MAP[x]))] : null;
        if (!tab || tab.join() !== needs.join()) out.report.push(`GATE ${b} ${o.id}: today's table gates it by ${needs.join('+')}, the tech table says ${tab ? tab.join('+') : 'nothing for ' + p.techs.join(',')}; today's kept`);
      }   // a row of today's table that gives a V3 recipe keeps its gate
      else if (p.techs.length) {
        const miss = p.techs.filter((t) => !TECH_MAP[t]);
        if (miss.length) why.push(`V3 tech with no tech of ours: ${miss.join(',')}`); else needs = [...new Set(p.techs.flatMap((t) => TECH_MAP[t]))];
      }
      info.set(o.id, { skip: why.join('; ') || null, needs, today, prin });
    }

    // ---- technique group: V3's first group
    const tg = gids[0];
    const techRows = [];
    const taken = new Set();
    const uid = (base, set) => { let id = base, n = 2; while (set.has(id)) id = `${base}_${n++}`; set.add(id); return id; };
    const ids = new Set();
    for (const id of v3.groups[tg]) {
      const p = v3.pms[id], inf = info.get(id);
      if (!p) continue;
      if (emptyRec(p)) continue;
      if (inf.skip) { skip(b, id, inf.skip); continue; }
      if (SERVICE_BASE[b] && !svcK[b]) continue;
      const name = inf.prin ? `${pmTitle(id)} (${prinName(inf.prin)})` : pmTitle(id);
      const rid = inf.today?.id ?? uid(inf.prin ? `${b}.${pmSlug(id)}` : `${b}.${slug(name)}`, taken);
      ids.add(rid);
      const c = convert(b, p, false);
      let outputs = c.outputs;
      if (b === 'construction') {
        // 13_construction.txt country_construction_add is weekly, our flow tables are monthly.
        const points = { pm_wooden_buildings: 2, pm_iron_frame_buildings: 5, pm_steel_frame_buildings: 10, pm_arc_welded_buildings: 15 }[id];
        if (!points) throw new Error('Missing construction output for ' + id);
        outputs = [{ good: 'construction', qty: points * 52 / 12 }];
      }
      const r = { id: rid, name, building: b, group: 'technique', order: techRows.length + 1, source: 'tools/methods-gen.js', ...needsOf(inf.needs), openTech: false,
        inputs: c.inputs, outputs, staff: staffOf(p.emp), v3: recipeText(p), v3pm: id, ...(FUEL_ROWS.includes(rid) ? { fuel: true } : {}), ...(inf.prin ? { principle: inf.prin } : {}), ...(p.bureaucracy ? { bureaucracy: p.bureaucracy } : {}), ...(p.innovation ? { innovation: p.innovation } : {}), profit: 0, return: 0 };
      if (b !== 'construction' && cap) { r.profit = r1(profit(r)); r.return = r1(r.profit / cap * 100) / 100; }
      techRows.push(r);
    }
    for (const xid of EXTRA_TECHNIQUES[b] ?? []) { const r = prev.methods.find((x) => x.id === xid); techRows.push({ ...r, group: 'technique', order: techRows.length + 1 }); ids.add(xid); }
    if (!techRows.length) throw new Error(`${b}: no technique left`);
    replacements(techRows, v3);
    // Victoria 3's state infrastructure per level (11_private_infrastructure.txt).
    for (const r of techRows) if (INFRA[r.id]) r.infra = INFRA[r.id];
    out.methods.push(...techRows);

    // ---- step groups
    const stepRows = [];
    let gOrder = 0;
    for (const gid of gids.slice(1)) {
      const key = groupKey(gid), all = PM_ORDER[gid] ? [...PM_ORDER[gid], ...(v3.groups[gid] ?? []).filter((x) => !PM_ORDER[gid].includes(x))] : (v3.groups[gid] ?? []);
      const okIds = all.filter((id) => v3.pms[id] && !info.get(id).skip);
      for (const id of all) if (info.get(id)?.skip) skip(b, id, info.get(id).skip);
      const real = okIds.filter((id) => !emptyRec(v3.pms[id]));
      const v3g = new Set(all.flatMap((id) => (v3.pms[id] ? [...Object.keys(v3.pms[id].in), ...Object.keys(v3.pms[id].out)] : []))), goodsOf = new Set([...v3g].map(ourGood));
      if (!real.length) { skip(b, gid, 'group left with only its none option'); continue; }
      if (v3g.size > 1 && goodsOf.size === 1) { skip(b, gid, `group only converts a good into its own stand-in (${[...goodsOf][0]})`); continue; }
      const noneId = all.find((id) => v3.pms[id] && emptyRec(v3.pms[id]) && !info.get(id).skip);
      const synthetic = !noneId, dflt = all[0];
      if (synthetic && real.length < 2 && real[0] === dflt) { skip(b, gid, 'group left with only its default option (no choice)'); continue; }
      gOrder += 1;
      const gname = sentence(locName(gid, key.replace(/_/g, ' ')));
      const ginfo = { group: key, groupName: gname, groupOrder: gOrder };
      const tk = new Set();
      // a group whose V3 default is an effect option (no empty option in V3): that default is step 0 itself, so no option V3 lacks
      // is offered and a plain technique id runs it (tobacco hand-rolling, sheep ranching, patio drying)
      const dfltIs0 = synthetic && real[0] === dflt;
      if (!dfltIs0) stepRows.push({ id: `${b}.${key}.none`, name: 'None', building: b, ...ginfo, step: 0, order: 0, source: 'tools/methods-gen.js', needs: [], needsText: 'start', start: true, openTech: false,
        delta: { inputs: [], outputs: [], staff: [] }, equipment: [], ...(noneId ? { v3pm: noneId } : {}) });
      if (!dfltIs0) tk.add(`${b}.${key}.none`);
      let n = dfltIs0 ? -1 : 0;
      for (const id of real) {
        const p = v3.pms[id], inf = info.get(id);
        const name = pmTitle(id);
        const rid = inf.today?.id ?? uid(`${b}.${key}.${slug(name)}`, tk);
        const c = convert(b, p, true);
        const row = { id: rid, name, building: b, ...ginfo, step: ++n, order: n, source: 'tools/methods-gen.js', ...needsOf(inf.needs), openTech: false,
          delta: { inputs: c.inputs, outputs: c.outputs, staff: staffOf(p.emp) }, equipment: [], v3: recipeText(p), v3pm: id, ...(inf.prin ? { principle: inf.prin } : {}) };
        if (inf.prin) row.name = `${name} (${prinName(inf.prin)})`;
        // staff of a step is signed: the V3 employment of the option itself (automation options carry negative laborers)
        const fb = lawsForbidding(p);
        if (fb.length) row.forbiddenBy = fb;
        if (p.mortality) row.mortality = p.mortality;
        if (inf.today?.on) row.on = true;
        const hl = row.delta.staff.find((s) => s.profession === 'hands');
        if (hl && hl.qty < 0) {
          const bill = row.delta.inputs.reduce((a, x) => a + x.qty * price[x.good] * M2W, 0) + row.delta.staff.filter((s) => s.profession !== 'hands').reduce((a, s) => a + s.qty * wage(s.profession), 0);
          row.dL = -hl.qty; row.wStar = r3(bill / -hl.qty);
        }
        stepRows.push(row);
        tk.add(rid);
      }
    }
    replacements(stepRows, v3);
    out.steps.push(...stepRows);

    // ---- ids of before that are no row now: aliases (a technique plus steps) and retired steps
    const newT = techRows.map((r) => r.id), newIds = new Set([...newT, ...stepRows.map((r) => r.id)]);
    const tech = {};                                               // old technique id -> new technique id
    oldT.forEach((r, i) => {
      if (newIds.has(r.id)) return;
      const ok = newT.filter((id, j) => j <= Math.min(i, newT.length - 1) && techRows[j].needs.every((t) => (r.needs ?? []).includes(t)));
      tech[r.id] = ok.length ? ok[ok.length - 1] : newT[0];
    });
    const known = (id) => (newIds.has(id) ? id : tech[id]);
    const aliases = new Map();
    for (const r of prev.steps.filter((x) => x.building === b && x.group === 'alias')) {
      const parts = r.parts.map((id, i) => (i === 0 ? known(id) ?? (tech[id]) : newIds.has(id) ? id : null)).filter(Boolean);
      if (!newIds.has(r.id) && parts.length) aliases.set(r.id, { id: r.id, name: r.name, building: b, group: 'alias', parts: [...new Set(parts)], note: 'migration: a method id of before the rework' });
    }
    for (const [id, to] of Object.entries(tech)) {
      if (aliases.has(id)) continue;
      const parts = ALIAS[id] ?? [to];
      aliases.set(id, { id, name: oldT.find((r) => r.id === id)?.name ?? id, building: b, group: 'alias', parts, note: 'migration: a method id of before the Victoria 3 rewrite (18 Dec 2026)' });
    }
    for (const a of aliases.values()) out.steps.push(a);
    const done = new Set([...newIds, ...aliases.keys()]);
    for (const r of prev.steps.filter((x) => x.building === b && x.group === 'retired')) if (!done.has(r.id)) { out.steps.push(r); done.add(r.id); }
    for (const r of oldS) if (!done.has(r.id)) { out.steps.push({ id: r.id, building: b, group: 'retired', note: 'migration: not a Victoria 3 option of this building, removed 18 Dec 2026' }); done.add(r.id); }

    // ---- report
    for (const r of techRows) out.report.push(`${b} technique ${r.name} [${r.needs.join('+') || 'start'}] ${r.v3 ?? ''}: staff ${r3(r.staff.reduce((a, s) => a + s.qty, 0))}, profit ${r.profit ?? '-'}`);
    for (const r of stepRows.filter((x) => x.step > 0)) {
      out.report.push(`${b} ${r.group} ${r.name} [${r.needs.join('+') || 'start'}] ${r.v3}${r.wStar != null ? `: break-even wage ${r.wStar} vs hands' ${r3(wage('hands'))} (${(r.wStar / wage('hands')).toFixed(2)} x)` : ''}`);
    }
  }
  return out;
}


const fmt = (rows) => rows.map((r) => `    ${JSON.stringify(r)}`).join(',\n');
/** a legacy-priced quantity list (the construction power steps' per-output fuel) at equal value in today's prices */
const atEqualValue = (list, price) => (list ?? []).map((x) => ({ ...x, qty: r3(x.qty * (LEGACY_PRICE[x.good] ?? price[x.good]) / price[x.good]) }));
export function write(out, dry = false) {
  const price = Object.fromEntries(read('data/tables/goods.json').rows.map((g) => [g.id, g.basePrice ?? 0]));
  const construction = CONSTRUCTION_STEPS.map((r) => (r.delta.perOutput ? { ...r, delta: { ...r.delta, perOutput: atEqualValue(r.delta.perOutput, price) } } : r));
  const mt = `{\n  "table": "methods",\n  "schemaVersion": 1,\n  "generatedFrom": "tools/methods-gen.js (Victoria 3 production methods via tools/v3-pms.mjs; buildings V3 lacks: tools/methods-prev.json)",\n  "rows": [\n${fmt(out.methods)}\n  ]\n}\n`;
  const st = `{\n  "table": "methodsteps",\n  "schemaVersion": 1,\n  "generatedFrom": "tools/methods-gen.js",\n  "rows": [\n${fmt([...out.steps, ...COTTAGE, ...construction])}\n  ]\n}\n`;
  const files = [['data/tables/methods.json', mt.replace(/\n/g, '\r\n')], ['data/tables/methodsteps.json', st.replace(/\n/g, '\r\n')]];
  if (!dry) for (const [f, text] of files) fs.writeFileSync(path.join(ROOT, f), text);
  return files;
}

// Subsistence farming (peasant plots; no building row; core/labour/plots.js cottageOf reads this row): the cottage-industry secondary
// method. Fabric with no inputs, as Victoria 3's subsistence farms (common/production_methods/12_subsistence.txt goods_output_fabric_add),
// per 100 Cottagers a month, at the one Victoria 3 scale (COTTAGE_FABRIC below; core/labour/plots.js cottageRate makes this a fixed
// amount per peasant worker). It pays while fabric is dear and peasant time is cheap. No rule ends it. (Wool spinning retired 18 Dec 2026.)
// V3 default_building_subsistence_farm: goods_output_fabric_add = 0.5 per level of 5,000 peasants a week (the "# 10" beside it is
// its value at cost 20, not a quantity); a staff unit is 1,000 workers, so x V3_QTY x 100 x 1,000 / 5,000 per 100 Cottagers, a month
export const COTTAGE_FABRIC = r3(0.5 * V3_QTY * 100 * 1000 / 5000 * W2M);
// The plot's own grain, the same row's goods_output_grain_add = 1.0 (design/economy-arc.md: the plot makes V3's subsistence grain, not
// a surplus; core/labour/plots.js plotGrainRate reads it), at the same scale.
export const PLOT_GRAIN = r3(1.0 * V3_QTY * 100 * 1000 / 5000 * W2M);
export const COTTAGE = [
  { id: 'plots.base.subsistence_farming', name: 'Subsistence farming', building: 'plots', group: 'base', step: 1, order: 1, source: 'tools/methods-gen.js', needs: [], needsText: 'start', start: true, openTech: false, engine: 'plots', delta: { inputs: [], outputs: [{ good: 'grain', qty: PLOT_GRAIN }], staff: [{ profession: 'cottagers', qty: 100 }] }, equipment: [] },
  { id: 'plots.secondary.none', name: 'None', building: 'plots', group: 'secondary', step: 0, order: 0, source: 'tools/methods-gen.js', needs: [], needsText: 'start', start: true, openTech: false, delta: { inputs: [], outputs: [], staff: [] }, equipment: [] },
  { id: 'plots.secondary.cottage_spinning', name: 'Cottage industry', building: 'plots', group: 'secondary', step: 1, order: 1, source: 'tools/methods-gen.js', needs: [], needsText: 'start', start: true, openTech: false, engine: 'plots', delta: { inputs: [], outputs: [{ good: 'fabric', qty: COTTAGE_FABRIC }], staff: [{ profession: 'cottagers', qty: 100 }] }, equipment: [] },
];

// Construction sector (specs/CONSTRUCTION-SECTOR.md s.3): the site-power group. outMult multiplies the level's output (and the
// technique's materials with it: they are per point made); delta.perOutput is the input per point made; staff is added per level.
const power = (id, name, n, needs, needsText, outMult, perOutput, mech) => ({
  id: `construction.power.${id}`, name, building: 'construction', group: 'power', step: n, order: n, source: 'specs/CONSTRUCTION-SECTOR.md',
  needs, needsText, start: needs.length === 0, openTech: false, ...(outMult !== 1 ? { outMult } : {}),
  delta: { inputs: [], outputs: [], ...(perOutput ? { perOutput } : {}), staff: mech ? [{ profession: 'mechanics', qty: mech }] : [] }, equipment: [],
});
export const CONSTRUCTION_STEPS = [
  power('hand', 'Hand and horse', 0, [], 'start', 1, null, 0),
  power('steam', 'Steam cranes', 1, ['T-12'], 'T-12 Steam cranes and elevators', 1.3, [{ good: 'coal', qty: 0.4 }], 0.26),
  power('electric', 'Electric cranes', 2, ['P-04'], 'P-04 Dynamo', 1.6, [{ good: 'electricity', qty: 0.3 }], 0.39),
];

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = build();
  for (const l of out.report) console.log(l);
  for (const s of out.skipped) console.log(`SKIP ${s.building} ${s.pm}: ${s.why}`);
  if (process.argv.includes('--check')) {
    // a table that differs from what the generator builds was edited by hand: fail (tests/generated-tables.test.js)
    const stale = write(out, true).filter(([f, text]) => fs.readFileSync(path.join(ROOT, f), 'utf8') !== text).map(([f]) => f);
    if (stale.length) { console.error(`STALE ${stale.join(' ')}: differs from the generator; change tools/methods-gen.js and rerun it`); process.exitCode = 1; }
  } else { write(out); console.log(`wrote ${out.methods.length} methods and ${out.steps.length + COTTAGE.length} steps`); }
}
