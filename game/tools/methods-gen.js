#!/usr/bin/env node
// Generator of data/tables/methods.json and data/tables/methodsteps.json (TECH-REWORK s.3, s.5).
//
//   node tools/methods-gen.js            write both tables
//   node tools/methods-gen.js --check    build in memory, print the break-even table, write nothing
//
// A short per-building SPEC (tools/methods-spec.js: groups, steps, the input each step adds, the tech) plus the bands of
// TECH-REWORK s.3 give the numbers; balancing changes BANDS, not hundreds of numbers.
//
//   Labour saving: step n removes 20% of the technique-1 unskilled staff (cumulative: 20%, 40%, 60%) and adds ~1 mechanic
//   per 10 removed. Its input bill (tools, engines) is solved so that
//        w* = dC / dL      (dC = inputs + the energy it burns + the mechanics' wages it adds, per week,
//                           dL = unskilled workers removed by that step alone)
//   equals band(n) x w0, w0 = W0 x the unskilled profession's wageMultiplier (W0 = farmhand 0.55 a week). So the step pays
//   only where the unskilled wage is above w*.
//   Energy (POWER below; no Power group, as Victoria 3: a method burns the fuel it needs): a labour step or technique that runs
//   on horses, steam, oil or electricity carries that fuel among its own inputs, a share of the building's unskilled wage bill,
//   so every method that burns fuel shows on its own card what the fuel buys. Water wheels need no fuel. (Raymond, 18 Dec 2026)
//   Technique steps (Victoria 3: a production method raises profit by about 40% at base prices): output x mult per level
//   (1.3..1.8; mines, tools, steel and fertiliser steps the high end); staff total flat; every input the step keeps scales with
//   the output (only the goods in T.raw scale when T.raw is given); the step's newInput is a good it swaps in, or one it
//   already uses (then the solved extra quantity is added to that line: more of it per output, as Bessemer uses more iron or a
//   mine more tools). The quantity is solved so that the profit gain at base prices is TECH_GAIN: a shortage of that input
//   makes the older technique better. Inputs swap or scale, they never pile up (T.drop swaps one good out).
//   Every building of the spec has these groups; the rest of tools/methods-legacy.json (a frozen copy of the table before the
//   rework) is emitted unchanged as technique-only rows. Old method ids that stop being rows get an alias (a technique plus
//   the steps that give today's recipe, or the nearest) so old saves migrate; old power step ids are `retired` rows a mix skips.
//
// Units as buildings.md: quantities per level per MONTH. Weekly = monthly x 12 / 52.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SPEC, V } from './methods-spec.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

export const W0 = 0.55;                         // farmhand unskilled wage, 1836, per week
export const BANDS = Object.freeze([null, { lo: 1.4, hi: 1.8, aim: 1.6 }, { lo: 2.2, hi: 2.8, aim: 2.5 }, { lo: 3.5, hi: 4.5, aim: 4.0 }]);
export const STEP_SHARE = 0.2;                  // of the technique-1 unskilled staff, per labour step
export const MECH_PER_REMOVED = 0.1;            // mechanics added per unskilled worker removed
export const TECH_GAIN = 0.40;                  // profit gain of a technique step at base prices (rule: about 40%, Victoria 3)
// Raymond, 17 Dec 2026: raw producers make 50% more per level; mines lost money once wages rose.
// Every method of these buildings (tiers, techniques, every output good) makes RAW_OUTPUT x its legacy output; inputs, staff, prices unchanged.
export const RAW_OUTPUT = 1.5;
export const RAW_BUILDINGS = Object.freeze(['coalmine', 'ironmine', 'coppermine', 'sulfurpit', 'timbercamp', 'farm', 'potfarm', 'fishery', 'stock']);
// Raymond, 18 Dec 2026: a level hires Victoria 3's 5,000 workers, not 7,700 (1M peasants staffed only ~55 levels). Every method's
// staff is STAFF_PER_LEVEL x its legacy staff (Peasants on plots excepted); output and inputs per level unchanged, so output per
// worker rises by 1 / STAFF_PER_LEVEL. Labour and power step bills are solved from the scaled staff, so their break-even wages hold.
export const STAFF_PER_LEVEL = 0.65;
export const EQUIP_MONTHS = 24;                 // equipment bill of a step = its capital-goods input x 24 months
export { SPEC };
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
export const V3P = { grain: 20, fish: 20, wood: 20, fabric: 20, coal: 30, groceries: 30, clothes: 30, furniture: 30, paper: 30, meat: 30, liquor: 30,
  sugar: 30, fertilizer: 30, iron: 40, copper: 40, lead: 40, sulfur: 50, hardwood: 40, rubber: 40, oil: 40, glass: 40, tools: 40, tobacco: 40, dye: 40,
  silk: 40, steel: 50, explosives: 50, wine: 50, tea: 50, coffee: 50, engines: 60, porcelain: 70, gold: 100, clippers: 60, steamers: 70,
  transportation: 30, merchant_marine: 50, electricity: 30, automobiles: 100, telephones: 70, luxury_furniture: 60 };
export const V3G = { wood: 'timber', hardwood: 'timber',
  sulfur: 'sulphur', transportation: 'railfreight', merchant_marine: 'shipping', automobiles: 'autos', dye: 'sulphur', lead: 'copper' };
/** our good id -> V3 good id, where they differ (services included: they keep their own prices) */
export const OURS_V3 = { timber: 'wood', sulphur: 'sulfur', autos: 'automobiles', railfreight: 'transportation', shipping: 'merchant_marine' };
export const v3Of = (g) => OURS_V3[g] ?? g;
/** goods.json basePrice before this rule (commit 0ae8e34): legacy rows and build bills convert from it at equal value */
export const LEGACY_PRICE = {"grain":2,"potatoes":1.4,"fish":2.2,"meat":3,"canned":6.5,"timber":1.8,"cotton":2.4,"wool":2.2,"iron":3,"copper":4,"sulphur":3.5,"rubber":4,"gold":10,"silver":6,"coal":2.5,"oil":3,"lampoil":8,"electricity":5,"towngas":4,"steel":10,"tools":8,"machinery":15,"fertilizer":5,"explosives":9,"bricks":1.5,"cement":3,"glass":6,"paper":5,"ships":75,"cloth":5.5,"clothes":9.5,"furniture":6,"sugar":3,"tea":6,"coffee":5,"tobacco":3.5,"liquor":4.2,"wine":4,"silk":9,"spices":10,"porcelain":10,"finefurniture":14,"bicycles":18,"appliances":24,"autos":45,"engines":15,"luxury_furniture":14,"groceries":6.5,"telephones":24,"fabric":5.5,"clippers":64,"steamers":75};
/** the price our goods.json carries for a good that has a V3 counterpart (null: none; the price stays) */
export const v3Price = (g) => (v3Of(g) in V3P && !(g in V3G) && !SERVICE_GOODS.has(g) ? Math.round(V3P[v3Of(g)] * V3_PRICE * 1000) / 1000 : null);
const SERVICE_GOODS = new Set(['railfreight', 'shipping', 'haulage', 'shoptrade', 'lodging', 'service', 'construction']);
export { V };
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
let SERVICES = new Set();                        // ids of services.json, set by build()
/** our inputs and outputs of V3 recipe `rec`, given the base row's outputs and the building's base V3 recipe */
function fromV3(rec, base3, baseOuts, price) {
  for (const g of [...Object.keys(rec.in), ...Object.keys(rec.out)]) if (!(g in V3P)) throw new Error(`V3 price missing: ${g}`);
  const o3 = byOurs(rec.out), b3 = byOurs(base3.out);
  if ([...Object.keys(o3), ...baseOuts.map((o) => o.good)].some((g) => SERVICES.has(g))) return fromV3Service(rec, base3, baseOuts, price);
  const outs = scaleV3(rec.out);
  const outputs = [...Object.entries(outs).filter(([, v]) => v > 0).map(([g, v]) => ({ good: g, qty: r3(v) })),
    ...baseOuts.filter((o) => b3[o.good] == null && o3[o.good] == null).map((o) => ({ ...o }))];
  const inputs = Object.entries(scaleV3(rec.in)).map(([g, v]) => ({ good: g, qty: r3(v) }));
  return { inputs, outputs };
}
/** a building whose output is a service: the per-building scale of before (output units are freight units); goods inputs at our prices */
function fromV3Service(rec, base3, baseOuts, price) {
  const o3 = byOurs(rec.out), b3 = byOurs(base3.out);
  // our money per V3 money, from the base row's outputs that V3's base recipe makes; each output of rec at that rate (a good the
  // base did not make, as steamers after clippers, comes in at its value share); outputs outside V3's base recipe stay as they are
  const baseVal = baseOuts.filter((o) => b3[o.good] != null).reduce((a, o) => a + o.qty * price[o.good], 0);
  const per = baseVal / Object.values(b3).reduce((a, v) => a + v, 0);
  const outputs = [...Object.entries(o3).filter(([, v]) => v > 0).map(([g, v]) => ({ good: g, qty: r3(per * v / price[g]) })),
    ...baseOuts.filter((o) => b3[o.good] == null && o3[o.good] == null).map((o) => ({ ...o }))];
  const ourVal = outputs.filter((o) => o3[o.good] != null).reduce((a, o) => a + o.qty * price[o.good], 0);
  const inVal = ourVal * val3(rec.in) / val3(rec.out), tin = val3(rec.in);
  const inputs = Object.entries(byOurs(rec.in)).map(([g, v]) => ({ good: g, qty: r3(inVal * v / tin / price[g]) }));
  return { inputs, outputs };
}

const MUSCLE = { name: 'Muscle', default: true };
/** Energy presets by level (gate / needsPower n = level n); `share` = its weekly fuel cost as a share of the building's unskilled
 *  wage bill. A method of level n burns that fuel and carries that equipment; level 0 and water burn none. */
export const POWER = {
  agri: [MUSCLE,
    { id: 'horse', name: 'Horse teams', tech: null, good: 'grain', share: 0.14, equip: 'tools' },
    { id: 'steam', name: 'Steam engine', tech: 'P-01', good: 'coal', share: 0.14, equip: 'steel' },
    { id: 'oil', name: 'Oil engine', tech: 'P-05', good: 'oil', share: 0.14, equip: 'engines' }],
  works: [MUSCLE,
    { id: 'water', name: 'Water wheel', tech: 'P-27', good: null, qty: 0, equip: 'tools', equipQty: 11.43, river: true },
    { id: 'steam', name: 'Steam engine', tech: 'P-01', good: 'coal', share: 0.33, equip: 'steel' },
    { id: 'electric', name: 'Electric motors', tech: 'P-06', good: 'electricity', share: 0.52, equip: 'engines' }],
  sea: [{ name: 'Sail and oar', default: true },
    { id: 'capstan', name: 'Steam capstan', tech: 'P-01', good: 'coal', share: 0.12, equip: 'steel' },
    { id: 'steam', name: 'Steam engine', tech: 'P-01', good: 'coal', share: 0.33, equip: 'steel' },
    { id: 'oil', name: 'Oil engine', tech: 'P-05', good: 'oil', share: 0.3, equip: 'engines' }],
};
const NONE = { id: 'none', name: 'None', default: true };
/** Labour families (TECH-REWORK s.4: one Works-branch tech per labour step per family): steps, their techs, the power step each needs. */
export const FAM = {
  farm: { power: 'agri', capital: { tools: 0.3, engines: 0.7 }, labour: [NONE,
    { id: '1', name: 'Horse machinery', tech: 'P-37', needsPower: 1, capital: { tools: 1 } }, { id: '2', name: 'Steam threshing', tech: 'P-39', needsPower: 2 }, { id: '3', name: 'Tractors', tech: 'P-42', needsPower: 3 }] },
  plant: { power: 'agri', capital: { tools: 0.3, engines: 0.7 }, labour: [NONE,
    { id: '1', name: 'Tramways and presses', tech: 'P-59', needsPower: 1, capital: { tools: 1 } }, { id: '2', name: 'Steam ploughs and centrifuges', tech: 'P-60', needsPower: 2 }, { id: '3', name: 'Motor cultivation', tech: 'P-61', needsPower: 3 }] },
  mines: { power: 'works', capital: { tools: 0.4, engines: 0.6 }, labour: [NONE,
    { id: '1', name: 'Rock drills and tramways', tech: 'P-56', needsPower: 0 }, { id: '2', name: 'Compressed-air drills', tech: 'P-57', needsPower: 2 }, { id: '3', name: 'Electric haulage and cutters', tech: 'P-58', needsPower: 3 }] },
  textile: { power: 'works', capital: { tools: 0.2, engines: 0.8 }, labour: [NONE,
    { id: '1', name: 'Self-acting mules', tech: 'P-30', needsPower: 0 }, { id: '2', name: 'Automatic looms', tech: 'P-48', needsPower: 2 }, { id: '3', name: 'Continuous-process mills', tech: 'P-49', needsPower: 3 }] },
  metal: { power: 'works', capital: { tools: 0.2, engines: 0.8 }, labour: [NONE,
    { id: '1', name: 'Overhead cranes and tipplers', tech: 'P-50', needsPower: 0 }, { id: '2', name: 'Mechanical handling lines', tech: 'P-51', needsPower: 2 }, { id: '3', name: 'Assembly lines', tech: 'P-52', needsPower: 3 }] },
  food: { power: 'works', capital: { tools: 0.3, engines: 0.7 }, labour: [NONE,
    { id: '1', name: 'Filling and bottling machines', tech: 'P-53', needsPower: 0 }, { id: '2', name: 'Continuous cookers', tech: 'P-54', needsPower: 2 }, { id: '3', name: 'Automatic canning lines', tech: 'P-55', needsPower: 3 }] },
};

// ------------------------------------------------------------------ helpers
const r3 = (x) => Math.round(x * 1000) / 1000;
const r1 = (x) => Math.round(x * 10) / 10;
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
/** staff x STAFF_PER_LEVEL, Peasants (plot work) excepted */
const scaleStaff = (list) => (list ?? []).map((x) => (x.profession === 'cottagers' ? { ...x } : { ...x, qty: r3(x.qty * STAFF_PER_LEVEL) }));
const asList = (t) => (t == null ? [] : Array.isArray(t) ? t : [t]);

export function build({ legacy = read('tools/methods-legacy.json'), goods = read('data/tables/goods.json'), services = read('data/tables/services.json'),
  profs = read('data/tables/professions.json'), techs = read('data/tables/techs.json'), spec = SPEC, buildings = read('data/tables/buildings.json') } = {}) {
  const types = new Set(buildings.rows.map((r) => r.id));
  SERVICES = new Set(services.rows.map((g) => g.id));
  const price = Object.fromEntries([...goods.rows, ...services.rows].map((g) => [g.id, g.basePrice ?? 0]));
  const mult = Object.fromEntries(profs.rows.map((p) => [p.id, p.wageMultiplier ?? 0]));
  const techName = Object.fromEntries(techs.rows.map((t) => [t.id, t.name]));
  const wage = (p) => W0 * (mult[p] ?? 1);                                 // per week
  const needsOf = (t) => {
    const l = asList(t);
    return l.length ? { needs: l, needsText: l.map((x) => `${x} ${techName[x] ?? ''}`.trim()).join(' + '), start: false } : { needs: [], needsText: 'start', start: true };
  };
  /** monthly profit of a methods-shaped row at base prices and w0 wages */
  const profit = (r) => {
    let v = 0;
    for (const o of r.outputs) v += o.qty * price[o.good];
    for (const i of r.inputs) v -= i.qty * price[i.good];
    for (const s of r.staff) v -= s.qty * wage(s.profession) * W2M;
    return v;
  };
  // raw producers: scale the legacy outputs once, here; profit / return of those rows follow (return keeps the capital per level behind the unscaled row)
  const capRatioOf = {};
  for (const b of RAW_BUILDINGS) {
    const lr = legacy.rows.filter((r) => r.building === b);
    const t0 = lr.find((r) => r.id === spec[b]?.keep?.[0]) ?? lr[0];
    if (t0) capRatioOf[b] = t0.profit / t0.return;
  }
  legacy = { ...legacy, rows: legacy.rows.filter((r) => types.has(r.building)).map((r) => ({ ...r, inputs: toV3Goods(r.inputs, r.id, price), outputs: toV3Goods(r.outputs, r.id, price) })) };
  legacy = { ...legacy, rows: legacy.rows.map((r) => {
    const raw = RAW_BUILDINGS.includes(r.building), cap = raw ? capRatioOf[r.building] : r.return ? r.profit / r.return : 0;
    const n = { ...r, staff: scaleStaff(r.staff), outputs: raw ? r.outputs.map((o) => ({ ...o, qty: r3(o.qty * RAW_OUTPUT) })) : r.outputs };
    if (cap) { n.profit = r1(profit(n)); n.return = Math.round(n.profit / cap * 100) / 100; }   // a row with no return (profit 0 placeholder) keeps both
    return n;
  }) };
  const qtyOf = (list, key, id) => list.find((x) => x[key] === id)?.qty ?? 0;
  const out = { methods: [], steps: [], report: [] };
  const done = new Set();

  for (const row of legacy.rows) {
    const S = spec[row.building];
    if (!S) { out.methods.push({ ...row, group: 'technique' }); continue; }
    if (done.has(row.building)) continue;
    done.add(row.building);
    const b = row.building;
    const fam = S.fam ? FAM[S.fam] : null;
    const legacyRows = legacy.rows.filter((r) => r.building === b);
    const t1 = legacyRows.find((r) => r.id === S.keep[0]);          // technique 1: today's default recipe, unchanged
    const capRatio = capRatioOf[b] ?? t1.profit / t1.return;                             // capital per level behind the table's `return`
    let order = 0;
    const tech = [];                                                    // technique rows of this building, in order
    const kept = (k) => {
      const r = { ...legacyRows.find((x) => x.id === k), ...(S.keepAs?.[k] ? { id: S.keepAs[k] } : {}), group: 'technique', ...((S.river ?? []).includes(k) ? { river: true } : {}), ...((S.fuel ?? []).includes(k) ? { fuel: true } : {}) };
      const rec = k === t1.id ? S.v3 : S.v3keep?.[k];                 // Victoria 3 recipe of a kept row: its inputs by value share
      if (rec) { Object.assign(r, fromV3(rec, rec, r.outputs, price)); r.v3 = rec.text; r.source = 'tools/methods-gen.js'; }
      if (S.rename?.[k]) r.name = S.rename[k];
      if (S.needs?.[k]) Object.assign(r, needsOf(S.needs[k]));
      if (rec || S.needs?.[k]) { r.profit = r1(profit(r)); r.return = r1(r.profit / capRatio * 100) / 100; }
      return r;
    };
    tech.push({ ...kept(t1.id), order: ++order });
    // other kept rows (another crop or product) sit below the chain, so the chain's top stays "the best method"
    for (const k of S.keep.slice(1)) tech.push({ ...kept(k), order: ++order });
    const U0 = qtyOf(t1.staff, 'profession', S.unskilled);
    const shiftBy = r3(Math.min(0.5, Math.round(0.06 * U0 * 20) / 20));
    // ---- energy levels (no group of their own): the fuel and equipment a method of level n carries
    const powerSpec = (typeof S.power === 'string' ? POWER[S.power] : S.power) ?? POWER[fam?.power] ?? null;
    const w0u = wage(S.unskilled), B0 = U0 * w0u;                      // weekly unskilled wage bill of a level
    const fuelAt = (n) => {
      const P = powerSpec?.[n];
      if (!P || P.default) return { inputs: [], equipment: [] };
      const qty = P.qty ?? (P.share && P.good ? r3(P.share * B0 / (price[P.good] * M2W)) : 0);
      return { inputs: P.good ? [{ good: P.good, qty }] : [],
        equipment: [{ good: P.equip, qty: r3(P.equipQty ?? (P.good ? qty * price[P.good] * EQUIP_MONTHS / price[P.equip] : 2 / 0.35)) }] };
    };
    const retained = new Set([...tech.map((r) => r.id), ...S.keep]);
    const gated = [];                                                   // [technique spec, id]
    let prev = tech[0];
    for (const T of S.techniques) {
      const id = T.id ?? `${b}.${slug(T.name)}`;
      const outputs = prev.outputs.map((o) => ({ good: o.good, qty: r3(o.qty * T.mult) }));
      const drop = new Set(T.drop ?? []);
      const inputs = prev.inputs.filter((x) => !drop.has(x.good))
        .map((x) => ((T.raw && !T.raw.includes(x.good)) ? { ...x } : { good: x.good, qty: r3(x.qty * T.mult) }));
      let staff = prev.staff.map((x) => ({ ...x }));
      const how = T.staff ?? (fam ? 'shift' : 'same');
      if (how === 'shift') {
        const op = staff.find((s) => s.profession === S.unskilled), me = staff.find((s) => s.profession === 'mechanics');
        op.qty = r3(op.qty - shiftBy);
        if (me) me.qty = r3(me.qty + shiftBy); else staff.splice(1, 0, { profession: 'mechanics', qty: shiftBy });
      } else if (Array.isArray(how)) {
        const op = staff.find((s) => s.profession === S.unskilled), me = staff.find((s) => s.profession === 'mechanics');
        op.qty = r3(op.qty + how[0] * STAFF_PER_LEVEL);
        const mq = r3(how[1] * STAFF_PER_LEVEL);
        if (me) me.qty = r3(me.qty + mq); else staff.splice(1, 0, { profession: 'mechanics', qty: mq });
      }
      // the energy it runs on (T.gate): its fuel joins the inputs unless the technique already burns it (pumps burn coal), and
      // is paid for before the new input is solved, so the technique still gains TECH_GAIN
      for (const x of fuelAt(T.gate ?? 0).inputs) if (x.good !== T.newInput && !inputs.some((y) => y.good === x.good)) inputs.push({ ...x });
      const cand = { outputs, inputs, staff };
      const ni = T.newInput;
      let q = 0;
      if (T.v3) Object.assign(cand, fromV3(T.v3, S.v3, tech[0].outputs, price));   // Victoria 3: its own recipe, no solved input
      else {
        const base = profit(cand), goal = profit(prev) * (1 + TECH_GAIN);
        q = (base - goal) / price[ni];
        if (!(q > 0)) throw new Error(`${id}: no room for ${ni} (profit ${base.toFixed(2)} at output x${T.mult} vs goal ${goal.toFixed(2)}: raise mult)`);
        const have = cand.inputs.find((x) => x.good === ni);
        if (have) have.qty = r3(have.qty + q); else cand.inputs.push({ good: ni, qty: r3(q) });
      }
      const rowT = {
        id, name: T.name, building: b, group: 'technique', order: ++order, source: 'tools/methods-gen.js',
        ...needsOf(T.tech), openTech: false, inputs: cand.inputs, outputs: cand.outputs, staff: cand.staff,
        ...((S.fuel ?? []).includes(id) ? { fuel: true } : {}), ...(T.v3 ? { v3: T.v3.text } : {}), profit: 0, return: 0,
      };
      rowT.profit = r1(profit(rowT)); rowT.return = r1(rowT.profit / capRatio * 100) / 100;
      tech.push(rowT); retained.add(id);
      gated.push([T, id]);
      out.report.push(T.v3 ? `${b} technique ${T.name}: V3 ${T.v3.text}, profit gain ${(((profit(rowT) / profit(prev)) - 1) * 100).toFixed(1)}%` : `${b} technique ${T.name}: output x${T.mult}, new input ${ni} ${r3(q)}, profit gain ${(((profit(rowT) / profit(prev)) - 1) * 100).toFixed(1)}%`);
      prev = rowT;
    }
    for (const r of tech) out.methods.push(r);

    const powerCostWeek = (n) => fuelAt(n).inputs.reduce((a, x) => a + x.qty * price[x.good] * M2W, 0);

    // ---- labour steps
    const labourSpec = S.labour ?? fam?.labour ?? [];
    const capital = S.capital ?? fam?.capital;
    const dL = r3(STEP_SHARE * U0), dMech = dL * MECH_PER_REMOVED, mechWage = wage('mechanics');
    const labourRows = [];
    let prevI = 0, prevP = 0, prevGate = 0;
    labourSpec.forEach((Lb, n) => {
      const id = `${b}.labour.${Lb.default ? 'none' : Lb.id}`;
      const row = {
        id, name: Lb.name, building: b, group: 'labour', step: n, order: n, source: 'tools/methods-gen.js',
        ...(Lb.default ? { needs: [], needsText: 'start', start: true } : needsOf(Lb.tech)), openTech: false,
        delta: { inputs: [], outputs: [], staff: [] }, equipment: [],
      };
      if (!Lb.default) {
        const band = BANDS[n], target = band.aim * w0u * dL;             // dC a week
        const gate = Lb.needsPower ?? 0;
        const dP = powerCostWeek(gate) - prevP;
        const dI = target - dP - dMech * mechWage;                       // this step's own capital-goods bill, a week
        if (!(dI > 0)) throw new Error(`${id}: the power step alone costs more than the band allows`);
        const I = prevI + dI;
        const cap = Lb.capital ?? capital;                                // a step that opens before the machine works names its own (tools only)
        row.delta.inputs = Object.entries(cap).map(([g, share]) => ({ good: g, qty: r3(I * W2M * share / price[g]) }));
        row.delta.staff = [{ profession: S.unskilled, qty: r3(-dL * n) }, { profession: 'mechanics', qty: r3(dMech * n) }];
        row.equipment = Object.entries(cap).map(([g, share]) => ({ good: g, qty: r3(dI * W2M * EQUIP_MONTHS * share / price[g]) }));
        // the energy it runs on: its fuel and engines are this step's own (swapped, not piled, as the step rises)
        const F = fuelAt(gate);
        row.delta.inputs.push(...F.inputs.map((x) => ({ ...x })));
        if (gate > prevGate) row.equipment.push(...F.equipment.map((x) => ({ ...x })));
        prevGate = Math.max(prevGate, gate);
        row.wStar = null; row.dL = dL;
        prevI = I; prevP = powerCostWeek(gate);
      }
      labourRows.push(row);
    });
    // ---- secondary steps (alternatives, each cumulative from none)
    const mainG = t1.outputs[0].good, Q1 = t1.outputs[0].qty, P1 = profit(t1);
    const secRows = [];
    const secSpec = S.secondary ? (S.secondary[0]?.default ? S.secondary : [NONE, ...S.secondary]) : [];
    secSpec.forEach((Sc, n) => {
      const id = `${b}.secondary.${Sc.default ? 'none' : Sc.id}`;
      const row = {
        id, name: Sc.name, building: b, group: 'secondary', step: n, order: n, source: 'tools/methods-gen.js',
        ...(Sc.default ? { needs: [], needsText: 'start', start: true } : needsOf(Sc.tech)), openTech: false,
        delta: { inputs: [], outputs: [], staff: [] }, equipment: [],
        ...(Sc.forbiddenBy ? { forbiddenBy: Sc.forbiddenBy } : {}), ...(Sc.mortality ? { mortality: Sc.mortality } : {}),   // V3 disallowing_laws, building mortality
        ...(Sc.on ? { on: true } : {}),                                                                            // start buildings run it (pm.js defaultsOn)
      };
      if (!Sc.default && Sc.v3 && !SERVICES.has(mainG)) {               // Victoria 3: its own quantities at the one scale (negative: less of a good)
        row.delta.outputs = Object.entries(scaleV3(Sc.v3.out)).map(([g, v]) => ({ good: g, qty: r3(v) })).filter((x) => x.qty !== 0);
        row.delta.inputs = Object.entries(scaleV3(Sc.v3.in)).map(([g, v]) => ({ good: g, qty: r3(v) })).filter((x) => x.qty !== 0);
        // V3 staff of the step as a share of the base PM's: of technique 1's staff here (already at STAFF_PER_LEVEL)
        const staff1 = t1.staff.reduce((a, x) => a + x.qty, 0);
        row.delta.staff = Object.entries(Sc.v3.staff ?? {}).map(([p, share]) => ({ profession: p, qty: r3(share * staff1) }));
        row.v3 = Sc.v3.text;
      } else if (!Sc.default && Sc.v3) {                                // a service building: the delta's own output share and input/output value ratio
        // k = our money per V3 money at technique 1 (its main output against V3's base quantity of it); every output of the
        // delta (another good, or less of the main one: farm potatoes, food-industry canning) and its inputs at that rate
        const k = Q1 * price[mainG] / (Sc.v3.base * V3P[mainG]), spend = k * val3(Sc.v3.in);
        const ins = byOurs(Sc.v3.in), tin = val3(Sc.v3.in);
        row.delta.outputs = Object.entries(byOurs(Sc.v3.out)).map(([g, v]) => ({ good: g, qty: r3(k * v / price[g]) }));
        row.delta.inputs = Object.entries(ins).map(([g, v]) => ({ good: g, qty: r3(spend * v / tin / price[g]) }));
        row.v3 = Sc.v3.text;
      } else if (!Sc.default) {
        const og = Sc.outGood ?? mainG, dq = r3(Sc.outQty ?? Q1 * Sc.outFrac), rev = dq * price[og], spend = rev - Sc.gain * P1;
        if (!(spend > 0)) throw new Error(`${id}: no room for inputs`);
        row.delta.outputs = [{ good: og, qty: dq }];
        row.delta.inputs = Sc.inputs.map((x) => ({ good: x.good, qty: r3(spend * x.share / price[x.good]) }));
      }
      secRows.push(row);
    });
    for (const r of [...labourRows, ...secRows]) out.steps.push(r);
    // old power step ids (saves of before 18 Dec 2026 name them in a mix): retired, a mix skips them
    const powerIds = new Set((powerSpec ?? []).map((P) => `${b}.power.${P.default ? 'muscle' : P.id}`));
    for (const id of powerIds) out.steps.push({ id, building: b, group: 'retired', note: 'migration: the Power group was removed 18 Dec 2026' });
    for (const id of S.retired ?? []) out.steps.push({ id, building: b, group: 'retired', note: 'migration: not a Victoria 3 method, removed 18 Dec 2026' });

    // ---- aliases: every legacy id that is not a row any more names a technique plus the steps its gates need
    const alias = {};
    for (const [k, v] of Object.entries(S.alias ?? {})) alias[k] = v.filter((x) => !powerIds.has(x));
    for (const lr of legacyRows) {
      if (retained.has(lr.id) || alias[lr.id]) continue;
      const hit = gated.find(([T]) => asList(T.legacy).some((l) => `${b}.${l}` === lr.id));
      if (!hit) throw new Error(`${lr.id}: no technique replaces it (name it in the spec's legacy)`);
      const [T, id] = hit;
      alias[lr.id] = [id, ...(T.extra ?? []).filter((x) => !powerIds.has(x))];
    }
    for (const [oldId, parts] of Object.entries(alias)) {
      out.steps.push({ id: oldId, name: legacyRows.find((r) => r.id === oldId)?.name ?? oldId, building: b, group: 'alias', parts, note: 'migration: a method id of before the rework' });
    }
  }
  // wStar of each labour step from the composed recipes (the test's own formula, recorded for the UI and report)
  for (const S of Object.keys(spec)) {
    const labs = out.steps.filter((s) => s.building === S && s.group === 'labour' && s.step > 0);
    const U = spec[S].unskilled;
    let prev = null;
    for (const lb of labs) {
      const cost = (l, p) => {
        let v = 0;
        for (const d of [l, p]) {
          if (!d) continue;
          for (const i of d.delta.inputs) v += i.qty * price[i.good] * M2W;
          for (const s of d.delta.staff) if (s.profession !== U) v += s.qty * wage(s.profession);
        }
        return v;
      };
      const here = cost(lb), before = prev ? cost(prev.l) : 0;
      const dLs = -lb.delta.staff.find((s) => s.profession === U).qty - (prev ? -prev.l.delta.staff.find((s) => s.profession === U).qty : 0);
      lb.wStar = r3((here - before) / dLs);
      out.report.push(`${S} ${lb.name} (labour ${lb.step}): w* = ${lb.wStar} = ${(lb.wStar / wage(U)).toFixed(2)} x w0 (${wage(U).toFixed(3)} a week)`);
      prev = { l: lb };
    }
  }
  return out;
}

const fmt = (rows) => rows.map((r) => `    ${JSON.stringify(r)}`).join(',\n');
/** a legacy-priced quantity list (the construction power steps' per-output fuel) at equal value in today's prices */
const atEqualValue = (list, price) => (list ?? []).map((x) => ({ ...x, qty: r3(x.qty * (LEGACY_PRICE[x.good] ?? price[x.good]) / price[x.good]) }));
export function write(out) {
  const price = Object.fromEntries(read('data/tables/goods.json').rows.map((g) => [g.id, g.basePrice ?? 0]));
  const construction = CONSTRUCTION_STEPS.map((r) => (r.delta.perOutput ? { ...r, delta: { ...r.delta, perOutput: atEqualValue(r.delta.perOutput, price) } } : r));
  const mt = `{\n  "table": "methods",\n  "schemaVersion": 1,\n  "generatedFrom": "tools/methods-gen.js (rows of buildings without a spec: tools/methods-legacy.json)",\n  "rows": [\n${fmt(out.methods)}\n  ]\n}\n`;
  const st = `{\n  "table": "methodsteps",\n  "schemaVersion": 1,\n  "generatedFrom": "tools/methods-gen.js",\n  "rows": [\n${fmt([...out.steps, ...COTTAGE, ...construction])}\n  ]\n}\n`;
  fs.writeFileSync(path.join(ROOT, 'data/tables/methods.json'), mt.replace(/\n/g, '\r\n'));
  fs.writeFileSync(path.join(ROOT, 'data/tables/methodsteps.json'), st.replace(/\n/g, '\r\n'));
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
  delta: { inputs: [], outputs: [], ...(perOutput ? { perOutput } : {}), staff: mech ? [{ profession: 'mechanics', qty: r3(mech * STAFF_PER_LEVEL) }] : [] }, equipment: [],
});
export const CONSTRUCTION_STEPS = [
  power('hand', 'Hand and horse', 0, [], 'start', 1, null, 0),
  power('steam', 'Steam cranes', 1, ['T-12'], 'T-12 Steam cranes and elevators', 1.3, [{ good: 'coal', qty: 0.4 }], 0.4),
  power('electric', 'Electric cranes', 2, ['P-04'], 'P-04 Dynamo', 1.6, [{ good: 'electricity', qty: 0.3 }], 0.6),
];

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = build();
  for (const l of out.report) console.log(l);
  if (!process.argv.includes('--check')) { write(out); console.log(`wrote ${out.methods.length} methods and ${out.steps.length + COTTAGE.length} steps`); }
}
