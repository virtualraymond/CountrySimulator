// Map conversion, second half (specs/P8-map-start.md s.4-5, wave 1): turns the base rows that md2json.convertMap reads
// from map.md into the v2 map tables, applies lon/design/tables/map_edits.md, and adds the new tables.
//
//   finishMap(base, { doc, editsDoc, geometry, laws, professions, buildings, methods, sink })
//     -> { nations, states, legs, sea_zones, sea_legs, rivers, seedBuildings, seedMoney, mapEdits }
//
// base = { nations, states, legs } as convertMap reads them (map.md s.3, s.7, s.11). doc = map.md parsed (s.4 laws,
// s.8 people, s.9 buildings, s.10 rivers). editsDoc = map_edits.md parsed (or null). geometry = data/aurelith/
// geometry.json (tools/map-export.js; or null: lengths 1 and river directions toward the mouth, each noted).
// Pure apart from the sink (converter problems) and the returned mapEdits list (shown in tables/CHECK-REPORT.md).
// Every rule marked PROV in the spec is PROV here too.

import { slug, clean, num, splitRow } from './md2json.js';

void splitRow;
const plain = (s) => clean(s).replace(/`/g, '');
const isEmpty = (s) => { const c = clean(s); return !c || /^[—–-]+$/.test(c); };
const headIs = (b, first) => plain(b.header[0]).toLowerCase().startsWith(first.toLowerCase());
const tablesIn = (blocks, pred) => blocks.filter((b) => b.type === 'table' && pred(b));
const src = (block, row) => `${block.file}:${row ? row.line : block.line}`;

/** Sea zones in ring order (s.4.4); ring index = position. */
export const SEA_ZONES = Object.freeze([
  ['sunset_sea', 'Sunset Sea', 'W'], ['hoarfrost_sound', 'Hoarfrost Sound', 'NW'], ['northern_reach', 'Northern Reach', 'N'],
  ['amber_sea', 'Amber Sea', 'NE'], ['warm_gulf', 'Warm Gulf', 'SE'], ['lantern_straits', 'Lantern Straits', 'S'],
]);
/** sailWeeks between ring positions a and b (s.4.4, issue D5): min(|a - b|, 6 - |a - b|). */
export const ringWeeks = (a, b) => Math.min(Math.abs(a - b), SEA_ZONES.length - Math.abs(a - b));

/** Law step names that do not slug-match their laws id (s.4.1 fixed map). */
const LAW_FIXED = {
  'land_tenure.estates': 'land_tenure.estates_enclosure',
  'tariff.free_trade': 'tariff.free_trade_0', 'tariff.moderate': 'tariff.moderate_10', 'tariff.protectionist': 'tariff.protectionist_25',
};
/** Pass legs (issue D1): road 4.0, no rail until a pass is built. */
export const PASS_ROAD = 4.0;
/** Leg length clamp (issue D8, PROV). */
export const LENGTH_CLAMP = [0.6, 1.6];
/** The two 1836 lines (map.md open point 3(b), issue D11, PROV). */
export const START_RAIL_LEGS = [['elelard', 'halsund'], ['ethay', 'wentaveck']];
/** The isthmus state (s.4.2, PROV). */
export const ISTHMUS = 'arlunova';
/** Canal site rule (s.4.3, PROV): roadFactor <= 1.5 and not needsPass -> cost multiplier = roadFactor. */
export const CANAL_MAX_ROAD = 1.5;
/** River flood month (0-based: 3 = April, PROV). */
export const FLOOD_MONTH = 3;
/** Reserve years at full 1836 levels (s.8.3, PROV). */
export const RESERVE_YEARS = { coal: 150, iron: 120, copper: 120, sulphur: 80, oil: 60, silver: 40, gold_lode: 40, gold_placer: 8 };
/** Mineral goods with a reserve and the building type that digs them. */
export const RESERVE_TYPE = { coal: 'coalmine', iron: 'ironmine', copper: 'coppermine', gold: 'goldmine', silver: 'silvermine', sulphur: 'sulfurpit', oil: 'derrick' };
/** Plot-and-yard goods: their known levels are the state's slots (s.4.2). */
export const SLOT_OF = { grain: 'arable', timber: 'forest', fish: 'fish', cotton: 'cotton', rubber: 'rubber' };
/** Gold is placer when its total is at most this (PROV). */
export const PLACER_MAX_TOTAL = 3;
/** Seed building names (map.md s.9) -> building type (s.4.5). */
export const SEED_TYPE = {
  'grain farm': 'farm', 'timber camp': 'timbercamp', 'fishing harbour': 'fishery', 'coal mine': 'coalmine', 'iron mine': 'ironmine',
  'gold diggings': 'goldmine', 'cotton plantation': 'cottonp', 'rubber grove': 'rubberp', 'cotton mill': 'textile',
  'furniture works': 'furniture', 'iron and steel works': 'steelworks', 'tool works': 'toolworks', 'wagon yard': 'wagonyard',
  'port (sail)': 'port', 'trade centre': 'trade_centre', 'government offices': 'government_offices', 'school': 'school', 'railway': 'railway',
};
export const SEED_METHOD = { port: 'port.sailing_quays' };
/** Railway seed levels (s.4.5): 0 except one level in these states (the two lines of s.4.3). */
export const SEED_RAIL_STATES = ['elelard', 'ethay'];
/** Money seeds (s.4.5, PROV): household cash = HH_MONTHS x W_s, owners = OWNER_MONTHS x sum W_s. */
export const SEED = { HH_MONTHS: 2.5, OWNER_MONTHS: 6, WORK_SHARE: 0.5, WAGE_ANCHOR_MONTH: 2.4 };
/** Silver per unit of gold (overseas.md s.6). */
export const SILVER_RATIO = 15.5;
/** The unclaimed pseudo-nation (issue D2). */
export const UNCLAIMED = 'unclaimed';
/** INDEX Q10 (decided): unclaimed states hold Cottagers and Hands (farm people -> Cottagers, town people -> Hands), plus
 * the few owners of answer W1 (c) below. */
// Start techs by archetype, with Victoria 3's tier semantics (common/scripted_effects/00_starting_inventions.txt;
// design/production-methods-tech.md "Start techs"). Tiers 1-2 run add_era_researched = era_1: every tech of ours whose V3
// counterpart is era 1 (P-08 steelworking, P-27 manufacturies, P-28 cotton_gin, P-29 lathe, T-04 navigation, T-09 drydocks,
// T-26 banking, S-AD1 tech_bureaucracy, S-AD3 urban_planning, S-HE2 medical_degrees, S-ED4 academia) and every 1836 tech
// with no V3 counterpart, plus the later techs the tier lists: tier 1 railways T-05, intensive_agriculture P-33,
// mechanical_tools P-12, atmospheric_engine P-01, screw_frigate T-07, central_banking T-29, corporate_charters T-31;
// tier 2 P-12, P-01, T-31; tiers 1-2 also egalitarianism S-PT4 (era 1 brings empiricism S-PT1, democracy S-PT3, enclosure P-63). Tiers 3-5 know only their listed techs that we have: tier 3 manufacturies, steelworking,
// cotton_gin, tech_bureaucracy, academia, urban_planning, medical_degrees; tier 4 manufacturies, steelworking,
// tech_bureaucracy; tier 5 manufacturies, tech_bureaucracy; enclosure P-63 for tiers 3-5, democracy S-PT3 for tiers 3-4. Each list includes its prerequisites (S-ED1, S-ED2).
const T1 = ['P-01', 'P-08', 'P-12', 'P-18', 'P-19', 'P-27', 'P-28', 'P-29', 'P-33', 'P-63', 'S-AD2', 'S-AD3', 'S-ED1', 'S-ED2', 'S-ED3', 'S-ED4', 'S-HE1', 'S-HE2', 'S-LB1', 'S-PT1', 'S-PT3', 'S-PT4', 'S-ST1', 'T-01', 'T-02', 'T-04', 'T-05', 'T-07', 'T-09', 'T-25', 'T-26', 'T-27', 'T-28', 'T-29', 'T-31', 'T-46'];
const T2 = ['P-01', 'P-08', 'P-12', 'P-18', 'P-19', 'P-27', 'P-28', 'P-29', 'P-63', 'S-AD2', 'S-AD3', 'S-ED1', 'S-ED2', 'S-ED3', 'S-ED4', 'S-HE1', 'S-HE2', 'S-LB1', 'S-PT1', 'S-PT3', 'S-PT4', 'S-ST1', 'T-01', 'T-02', 'T-04', 'T-09', 'T-25', 'T-26', 'T-27', 'T-28', 'T-31', 'T-46'];
const T3 = ['P-08', 'P-27', 'P-28', 'P-63', 'S-AD3', 'S-ED1', 'S-ED2', 'S-ED4', 'S-HE2', 'S-PT3'];
const T4 = ['P-08', 'P-27', 'P-63', 'S-PT3'];
const T5 = ['P-27', 'P-63'];
const START_TECHS = Object.freeze({
  counting_house_republic: T1, lyceum_realm: T1,                                               // tier 1
  forge_kingdom: T2, merchant_admiralty: T2,                                                   // tier 2
  planters_republic: T3, frontier_union: T3,                                                   // tier 3
  bullion_state: T4, granary_crown: T4,                                                        // tier 4
  teeming_empire: T5,                                                                          // tier 5
});
// The old map table supplies currency standards. Political and social laws use the 1836 opening.
export function openingLaws(id, techs) {
  const tenant = ['yorsevholm', 'wensolmark', 'cascoren'].includes(id);
  const protectedTrade = ['ulith', 'tirholm'].includes(id);
  return {
    economic_system: 'economic_system.traditional_order',
    tariff: protectedTrade ? 'tariff.protectionist_25' : 'tariff.moderate_10',
    banking: id === 'rosrosmark' ? 'banking.no_banking' : 'banking.chartered_banks',
    working_hours: 'working_hours.long_hours', combination: 'combination.unions_banned',
    policing: 'policing.no_police', internal_security: 'internal_security.no_home_affairs',
    poor_relief: 'poor_relief.none', health_system: 'health_system.none',
    land_reform: tenant ? 'land_reform.tenant_farmers' : 'land_reform.serfdom',
    immigration: id === 'rosrosmark' ? 'immigration.closed' : 'immigration.passports_and_quotas',
    education: techs.includes('S-ED1') ? 'education.parish_schools' : 'education.no_public_schools',
    press: 'press.press_bureau', franchise: 'franchise.crown_council',
    bureaucracy: 'bureaucracy.appointed_bureaucrats', church_and_state: 'church_and_state.state_religion',
    public_spending: 'public_spending.frugal_treasury', factory_smoke: 'factory_smoke.unchecked',
    patents: 'patents.none', housing: 'housing.no_housing_rules',
  };
}

/** Governance principle (V3 law_monarchy / law_presidential_republic / law_parliamentary_republic), from each nation's
 * style: Free City and Commonwealth parliamentary, Union and Republic presidential, the rest monarchies. */
export const GOVERNANCE = Object.freeze({ yorsevholm: 'parliamentary_republic', wensolmark: 'parliamentary_republic',
  cascoren: 'presidential_republic', joror: 'presidential_republic' });
/** TIER_OF[archetype] -> the V3 start tech tier (1-5) of its start techs above. */
export const TIER_OF = Object.freeze(Object.fromEntries(Object.entries(START_TECHS).map(([k, v]) => [k, [T1, T2, T3, T4, T5].indexOf(v) + 1])));
const FARM_SIDE = new Set(['cottagers', 'farmers', 'gentry']);
/**
 * Owner answer W1 (c) of 16 Dec 2026: the unclaimed lands also get a few owner-class people, so `households.ownersDraw`
 * spends their owners' pool as elsewhere. Sized like a poor nation's share: the rural states of Yorsevholm (the lowest
 * seed wage bill per head, 1.17 a month): Proprietors 1.27%, Gentry 1.33% of the state's people (heads rounded), Gentry
 * taken from the Cottagers (farm side), Proprietors from the Hands (town side); the state's people total is kept.
 */
export const UNCLAIMED_OWNERS = Object.freeze({ proprietors: 0.0127, gentry: 0.0133 });
const OWNER_FROM = Object.freeze({ proprietors: 'hands', gentry: 'cottagers' });

const terrainRank = (row) => (typeof row.roadFactor === 'number' ? row.roadFactor : 1);

function legIndex(legs) {
  const m = new Map();
  legs.forEach((l, i) => { m.set(`${l.from}-${l.to}`, i); m.set(`${l.to}-${l.from}`, i); });
  return m;
}

/** Read map_edits.md into a list of { region, target, field, value (raw text), why, source }. */
export function readEdits(editsDoc, sink) {
  if (!editsDoc) return [];
  const out = [];
  for (const b of tablesIn(editsDoc, (b) => headIs(b, 'target') && b.header.length >= 3)) {
    const region = (b.headings[b.headings.length - 1] || '').trim();
    for (const r of b.rows) {
      const [target, field, value, why] = r.cells.map(plain);
      if (!target || !field) { sink.skip(b, r, 'map_edits: row without target or field'); continue; }
      out.push({ region, target, field, value: value ?? '', why: why ?? '', source: src(b, r) });
    }
  }
  return out;
}

const parseFlag = (v) => (/^yes$/i.test(v) ? true : /^no$/i.test(v) ? false : undefined);
const parseList = (v, sep) => (isEmpty(v) ? [] : v.split(sep).map((x) => slug(x)).filter(Boolean));

/**
 * finishMap(base, ctx): see the file header. Order: nations (laws, money fields, unclaimed row) -> states (nation,
 * zone, people, slots, minerals) -> legs (needsPass, factors, river fields) -> rivers -> map edits (all fields they
 * set are kept) -> derived fields not set by an edit (length, riverDir, canalSite, reserve, irrigation,
 * drainage) -> new tables -> seed tables.
 */
export function finishMap(base, { doc, editsDoc = null, geometry = null, laws = [], professions = [], buildings = [], methods = [], sink }) {
  const lawIds = new Set(laws.map((l) => l.id));
  const lawGroups = [...new Set(laws.map((l) => l.group))];
  const nations = base.nations.map((n) => ({ ...n }));
  const states = base.states.map((s) => ({ ...s, deposits: s.deposits.map((d) => ({ ...d })) }));
  const legs = base.legs.map((l) => ({ ...l }));
  const stateById = new Map(states.map((s) => [s.id, s]));
  const stateByName = new Map(states.map((s) => [slug(s.name), s]));
  const nationById = new Map(nations.map((n) => [n.id, n]));

  // ---- nations: laws (s.4), money fields, unclaimed row (s.4.1)
  const lawT = tablesIn(doc, (b) => headIs(b, 'law group'))[0];
  const lawsOf = new Map(nations.map((n) => [n.id, Object.fromEntries(lawGroups.map((g) => [g, null]))]));
  if (lawT) {
    const cols = lawT.header.slice(1).map((h) => slug(plain(h).replace(/\s*\(.*\)\s*$/, '')));
    for (const c of cols) if (!nationById.has(c)) sink.note(src(lawT, null), `nations: law column "${c}" matches no nation`);
    for (const r of lawT.rows) {
      const group = slug(r.cells[0]);
      if (!lawGroups.includes(group)) { sink.skip(lawT, r, `nations laws: "${r.cells[0]}" is not a law group in laws.md`); continue; }
      cols.forEach((nid, i) => {
        const step = slug(plain(r.cells[i + 1]));
        let id = `${group}.${step}`;
        id = LAW_FIXED[id] ?? id;
        if (!lawIds.has(id)) { sink.skip(lawT, r, `nations ${nid}: law step "${plain(r.cells[i + 1])}" (${id}) is not in laws.md (converter error)`); return; }
        if (lawsOf.has(nid)) lawsOf.get(nid)[group] = id;
      });
    }
  } else sink.note('map.md', 'nations: s.4 law table not found');
  for (const n of nations) {
    n.techs = ['S-AD1', ...(START_TECHS[n.archetype] ?? [])];
    const L = Object.assign(lawsOf.get(n.id), openingLaws(n.id, n.techs));
    const rate = n.rate;
    n.laws = L;
    n.economicSystem = L.economic_system; n.tariff = L.tariff; n.banking = L.banking; n.monetaryStandard = L.monetary_standard;
    n.par0 = rate;
    const std = L.monetary_standard;
    if (std === 'monetary_standard.gold_standard' || std === 'monetary_standard.bimetallic') n.goldPar = rate;
    if (std === 'monetary_standard.silver' || std === 'monetary_standard.bimetallic') n.silverPar = rate * SILVER_RATIO;
    n.treasuryGbp = n.treasury;                       // map.md s.3 £k (kept for the report)
    n.treasury = rate > 0 ? n.treasury / rate : 0;    // own currency (s.4.1)
    n.compactRealm = n.archetype === 'frontier_union';
    n.playable = true;
    n.governance = GOVERNANCE[n.id] ?? 'monarchy';
  }
  const unclaimedStates = states.filter((s) => s.nation === null);
  const uLaws = Object.fromEntries(lawGroups.map((g) => [g, null]));
  uLaws.economic_system = 'economic_system.traditional_order';
  uLaws.monetary_standard = 'monetary_standard.silver';
  uLaws.banking = 'banking.no_banking';
  nations.push({
    id: UNCLAIMED, num: nations.length, name: 'Unorganised territory', source: 'specs/P8-map-start.md s.4.1 (issue D2)',
    archetype: null, capital: null, stateCount: unclaimedStates.length, pop: unclaimedStates.reduce((a, s) => a + s.pop, 0),
    currency: null, rate: 1, monetaryStandard: uLaws.monetary_standard, treasury: 0, laws: uLaws,
    economicSystem: uLaws.economic_system, tariff: null, banking: uLaws.banking, par0: 1, silverPar: SILVER_RATIO,
    treasuryGbp: 0, compactRealm: false, playable: false, techs: ['S-AD1'], governance: 'none',
  });
  for (const s of unclaimedStates) s.nation = UNCLAIMED;

  // ---- states: zone, people (s.8), slots, minerals
  const zoneIds = new Set(SEA_ZONES.map((z) => z[0]));
  for (const s of states) {
    if (s.seaZone) {
      const z = slug(s.seaZone);
      if (!zoneIds.has(z)) sink.note(s.source, `states ${s.id}: sea zone "${s.seaZone}" is not one of the 6 zones`);
      s.seaZone = z;
    }
  }
  const pT = tablesIn(doc, (b) => headIs(b, 'id') && b.header.some((h) => /cottagers/i.test(h)) && b.header.some((h) => /^state$/i.test(plain(h))))[0];
  const profIds = new Set(professions.map((p) => p.id));
  if (pT) {
    const profCols = pT.header.slice(2).map((h) => slug(h));
    for (const p of profCols) if (!profIds.has(p) && p !== 'farmhands') sink.note(src(pT, null), `states people: column "${p}" is not a profession`);
    for (const r of pT.rows) {
      const s = stateByName.get(slug(r.cells[1]));
      if (!s) { sink.skip(pT, r, `states people: "${r.cells[1]}" is not a state`); continue; }
      const people = {};
      profCols.forEach((p, i) => { people[p] = num(r.cells[i + 2]) ?? 0; });
      if ('farmhands' in people) { people.hands = (people.hands ?? 0) + people.farmhands; delete people.farmhands; }   // 18 Dec 2026: Farm Laborers merged into Laborers
      if (s.nation === UNCLAIMED) {                    // INDEX Q10
        let farm = 0, town = 0;
        for (const [p, k] of Object.entries(people)) { if (FARM_SIDE.has(p)) farm += k; else town += k; people[p] = 0; }
        people.cottagers = farm; people.hands = town;
        const tot = farm + town;                       // W1 (c): a few owners, taken from the farm / town side
        for (const [p, sh] of Object.entries(UNCLAIMED_OWNERS)) {
          const k = Math.min(people[OWNER_FROM[p]], Math.round(tot * sh));
          people[p] = k; people[OWNER_FROM[p]] -= k;
        }
      }
      s.people = people;
    }
  } else sink.note('map.md', 'states: s.8 per-state people table not found');
  const startOut = startOutputs(buildings, methods);
  for (const s of states) {
    const all = s.deposits;
    s.slots = Object.fromEntries(Object.values(SLOT_OF).map((k) => [k, 0]));
    for (const d of all) if (SLOT_OF[d.good]) s.slots[SLOT_OF[d.good]] = d.known;
    s.deposits = all.filter((d) => RESERVE_TYPE[d.good]).map((d) => ({ good: d.good, known: d.known, total: d.total }));
    s.isthmus = s.id === ISTHMUS;
  }

  // ---- legs: needsPass, factors, river id + navigable
  for (const l of legs) {
    l.needsPass = l.pass === true;
    if (l.needsPass) { l.roadFactor = PASS_ROAD; l.railFactor = null; }
    const rv = l.river ? /^(.*?)\s*\((not navigable|navigable)\)\s*$/i.exec(l.river) : null;
    if (l.river && !rv) sink.note(l.source, `legs ${l.id}: cannot read river "${l.river}"`);
    l.navigable = rv ? rv[2].toLowerCase() === 'navigable' : false;
    l.river = rv ? slug(rv[1]) : null;
  }
  const legAt = legIndex(legs);

  // ---- rivers (map.md s.10)
  const rivers = [];
  const rT = tablesIn(doc, (b) => headIs(b, 'river system'))[0];
  const stateId = (name) => stateByName.get(slug(name))?.id ?? slug(name);
  if (rT) {
    for (const r of rT.rows) {
      const name = plain(r.cells[0]);
      const path = plain(r.cells[1]);
      const tribText = /\(([^)]*)\)/.exec(path)?.[1] ?? '';
      const main = path.replace(/\([^)]*\)/g, '').split('→').map((x) => stateId(x.trim())).filter(Boolean);
      const trib = /tributar/i.test(tribText)
        ? tribText.replace(/tributar(?:y|ies)\s+from\s+/i, '').split(/,|\band\b/).map((x) => stateId(x.trim())).filter((x) => x && stateById.has(x))
        : [];
      const mouth = stateId(plain(r.cells[3]).split(/[,(]/)[0].trim());
      rivers.push({ id: slug(name), name, source: src(rT, r), states: main, tributaries: trib, mouth, seaZone: null, navigableLegs: [], floodMonth: FLOOD_MONTH });
    }
  } else sink.note('map.md', 'rivers: s.10 table not found');
  const riverById = new Map(rivers.map((r) => [r.id, r]));

  // ---- map edits (s.5)
  const edits = readEdits(editsDoc, sink);
  const applied = [];
  const editedLeg = new Map(), editedState = new Map();
  const mark = (m, id, f) => { if (!m.has(id)) m.set(id, new Set()); m.get(id).add(f); };
  const LEG_FIELDS = new Set(['river', 'navigable', 'riverDir', 'terrain', 'roadFactor', 'railFactor', 'canalSite', 'length']);
  const bad = (e, why) => sink.note(e.source, `map_edits: ${e.target} ${e.field}: ${why}`);
  const numOrNull = (v) => (isEmpty(v) ? null : num(v));
  for (const e of edits) {
    const v = e.value;
    if (/^river:/.test(e.target)) {
      const id = e.target.slice(6);
      let row = riverById.get(id);
      if (!row) {
        row = { id, name: id, source: e.source, states: [], tributaries: [], mouth: null, seaZone: null, navigableLegs: [], floodMonth: FLOOD_MONTH };
        rivers.push(row); riverById.set(id, row);
      }
      if (e.field === 'name') row.name = v;
      else if (e.field === 'states') row.states = v.split('→').map((x) => stateId(x.trim()));
      else if (e.field === 'tributaries') row.tributaries = v.split(',').map((x) => stateId(x.trim())).filter(Boolean);
      else if (e.field === 'mouth') row.mouth = stateId(v);
      else { bad(e, 'not a rivers field'); continue; }
    } else if (legAt.has(e.target)) {
      const l = legs[legAt.get(e.target)];
      if (!LEG_FIELDS.has(e.field)) { bad(e, 'not an editable leg field'); continue; }
      let val;
      if (e.field === 'navigable') val = parseFlag(v);
      else if (e.field === 'river') val = isEmpty(v) ? null : slug(v);
      else if (e.field === 'terrain') val = v;
      else if (e.field === 'riverDir') val = num(v);
      else val = numOrNull(v);
      if (val === undefined || (typeof val === 'number' && !Number.isFinite(val))) { bad(e, `cannot read "${v}"`); continue; }
      l[e.field] = val;
      mark(editedLeg, l.id, e.field);
    } else if (stateById.has(e.target)) {
      const s = stateById.get(e.target);
      const dm = /^deposits\.([a-z]+)\.(total|kind)$/.exec(e.field);
      if (e.field === 'harbour') s.harbour = num(v);
      else if (e.field === 'seaZone') s.seaZone = isEmpty(v) ? null : slug(v);
      else if (e.field === 'isthmus') {
        const f = parseFlag(v);
        if (f === undefined) { bad(e, `cannot read "${v}"`); continue; }
        s.isthmus = f;
      } else if (dm) {
        let d = s.deposits.find((x) => x.good === dm[1]);
        if (!d) { d = { good: dm[1], known: 0, total: 0 }; s.deposits.push(d); }
        if (dm[2] === 'total') d.total = num(v); else d.kind = v;
      } else { bad(e, 'not an editable state field'); continue; }
      mark(editedState, s.id, e.field);
    } else { bad(e, 'target is not a leg, state or river:<id>'); continue; }
    applied.push(e);
  }

  for (const l of legs) if (editedLeg.has(l.id)) l.edited = [...editedLeg.get(l.id)];
  for (const st of states) if (editedState.has(st.id)) st.edited = [...editedState.get(st.id)];

  // ---- derived leg fields (fields set by an edit are kept)
  const geoByNum = new Map((geometry?.states ?? []).map((g) => [g.num, g]));
  const geoOf = (id) => geoByNum.get(stateById.get(id)?.num);
  if (!geometry) sink.note('data/aurelith/geometry.json', 'legs: no geometry (run tools/map-export.js): lengths 1, river directions toward the mouth');
  const dist = legs.map((l) => {
    const a = geoOf(l.from), b = geoOf(l.to);
    return a && b ? Math.hypot(a.seat[0] - b.seat[0], a.seat[1] - b.seat[1]) : null;
  });
  const known = dist.filter((d) => d !== null);
  const meanD = known.length ? known.reduce((x, y) => x + y, 0) / known.length : 0;
  const isEdited = (l, f) => editedLeg.get(l.id)?.has(f) === true;
  const mouthOf = new Map(rivers.map((r) => [r.id, r.mouth]));
  legs.forEach((l, i) => {
    if (!isEdited(l, 'length')) {
      l.length = dist[i] !== null && meanD > 0
        ? Math.round(Math.min(LENGTH_CLAMP[1], Math.max(LENGTH_CLAMP[0], dist[i] / meanD)) * 10) / 10 : 1;
    }
    if (!isEdited(l, 'riverDir')) {
      if (!l.river) l.riverDir = null;
      else {
        const ha = geoOf(l.from)?.h, hb = geoOf(l.to)?.h;
        if (typeof ha === 'number' && typeof hb === 'number' && ha !== hb) l.riverDir = ha > hb ? 1 : -1;
        else l.riverDir = mouthOf.get(l.river) === l.from ? -1 : 1;
      }
    }
    if (!isEdited(l, 'canalSite')) l.canalSite = !l.needsPass && l.roadFactor <= CANAL_MAX_ROAD ? l.roadFactor : null;
    l.railLevels = 0;
  });
  for (const [a, b] of START_RAIL_LEGS) {
    const i = legAt.get(`${a}-${b}`);
    if (i === undefined) sink.note('specs/P8-map-start.md s.4.3', `legs: start railway leg ${a}-${b} is not a leg`);
    else legs[i].railLevels = 1;
  }

  // ---- rivers: zone, navigable legs; check every leg river exists
  for (const r of rivers) {
    r.seaZone = stateById.get(r.mouth)?.seaZone ?? null;
    r.navigableLegs = legs.filter((l) => l.river === r.id && l.navigable).map((l) => l.id);
  }
  for (const l of legs) if (l.river && !riverById.has(l.river)) sink.note(l.source, `legs ${l.id}: river "${l.river}" has no rivers row`);

  // ---- derived state fields: deposit kind and reserve, irrigation, drainage
  for (const s of states) {
    for (const d of s.deposits) {
      if (!d.kind) d.kind = d.good === 'gold' ? (d.total <= PLACER_MAX_TOTAL ? 'placer' : 'lode') : d.good === 'oil' ? 'field' : d.good === 'coal' ? 'seam' : 'lode';
      const yKey = d.good === 'gold' ? `gold_${d.kind}` : d.good;
      const Y = RESERVE_YEARS[yKey];
      const out = startOut.get(RESERVE_TYPE[d.good]);
      if (Y === undefined || out === undefined) { sink.note(s.source, `states ${s.id}: no reserve rule for ${d.good} (${d.kind})`); d.reserve = 0; continue; }
      d.reserve = d.total * out.monthly * 12 * Y;     // s.8.3: total levels x out_g x 52 x Y_g (out_g = monthly x 12/52)
    }
    s.irrigationMax = Math.min(2, s.risks?.drought ?? 0);
    s.drainageMax = /wetland/i.test(s.terrain) ? 2 : (s.risks?.flood ?? 0) >= 2 ? 1 : 0;
  }

  // ---- new tables
  const sea_zones = SEA_ZONES.map(([id, name, compass], ring) => ({ id, name, compass, ring, source: 'specs/P8-map-start.md s.4.4' }));
  const sea_legs = [];
  for (let a = 0; a < SEA_ZONES.length; a++) {
    for (let b = a + 1; b < SEA_ZONES.length; b++) {
      sea_legs.push({ id: `${SEA_ZONES[a][0]}-${SEA_ZONES[b][0]}`, from: SEA_ZONES[a][0], to: SEA_ZONES[b][0], sailWeeks: ringWeeks(a, b), source: 'specs/P8-map-start.md s.4.4 (issue D5)' });
    }
  }
  const seedBuildings = convertSeedBuildings(doc, stateByName, sink);
  const seedMoney = convertSeedMoney(states, nations, professions);
  return { nations, states, legs, sea_zones, sea_legs, rivers, seedBuildings, seedMoney, mapEdits: applied };
}

/** Building type -> { method, monthly, weekly } output of its main good under its start method (else its first). */
function startOutputs(buildings, methods) {
  const out = new Map();
  for (const b of buildings) {
    const ms = methods.filter((m) => m.building === b.id).sort((x, y) => x.order - y.order);
    const m = ms.find((x) => x.start) ?? ms[0];
    const o = m?.outputs?.[0];
    if (o) out.set(b.id, { method: m.id, good: o.good, monthly: o.qty, weekly: o.qty * 12 / 52 });
  }
  return out;
}

/** map.md s.9 -> seedBuildings rows { id, state, type, levels, method?, source } (s.4.5). */
function convertSeedBuildings(doc, stateByName, sink) {
  const t = tablesIn(doc, (b) => headIs(b, 'id') && b.header.some((h) => /starting buildings/i.test(h)))[0];
  if (!t) { sink.note('map.md', 'seedBuildings: s.9 table not found'); return []; }
  const rows = [];
  for (const r of t.rows) {
    const s = stateByName.get(slug(r.cells[1]));
    if (!s) { sink.skip(t, r, `seedBuildings: "${r.cells[1]}" is not a state`); continue; }
    const parts = [];
    let depth = 0, cur = '';
    for (const ch of plain(r.cells[2])) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
    }
    parts.push(cur);
    for (const raw of parts) {
      const p = raw.trim();
      if (!p) continue;
      const m = /^(.*?)\s+(\d+)(?:\s*→\s*(\d+))?(?:\s*\(.*\))?$/.exec(p);
      if (!m) { sink.skip(t, r, `seedBuildings ${s.id}: cannot read "${p}"`); continue; }
      const type = SEED_TYPE[m[1].toLowerCase()];
      if (!type) { sink.skip(t, r, `seedBuildings ${s.id}: no building type for "${m[1]}"`); continue; }
      if (type === 'wagonyard') continue;   // wagon yards are retired (flat-fee freight, 22 Dec)
      let levels = Number(m[3] ?? m[2]);
      if (type === 'railway') levels = SEED_RAIL_STATES.includes(s.id) ? 1 : 0;
      if (!(levels > 0)) continue;
      const row = { id: `${s.id}:${type}`, state: s.id, type, levels, source: src(t, r) };
      if (SEED_METHOD[type]) row.method = SEED_METHOD[type];
      rows.push(row);
    }
  }
  return rows;
}

/**
 * Money seeds (s.4.5, PROV; the warm-up rescales them): W_s = sum_p heads x 0.5 x wageMonth_p / rate (Cottagers at
 * the Farmhand wage, Proprietors and Gentry 0; wageMonth_p = 2.4 x wageMultiplier). Rows: one per state
 * { id: 'state.<id>', state, wageMonth: W_s, hhCash: 2.5 x W_s } and one per nation { id: 'nation.<id>', nation,
 * ownersCash: 6 x sum_s W_s }. Trader cash follows the P2 rule at createWorld (initTrade moves 10% of the owners').
 */
export function convertSeedMoney(states, nations, professions) {
  const mult = new Map(professions.map((p) => [p.id, typeof p.wageMultiplier === 'number' ? p.wageMultiplier : 0]));
  const fa = mult.get('hands') ?? 1;
  const rateOf = new Map(nations.map((n) => [n.id, n.rate > 0 ? n.rate : 1]));
  const W = new Map();
  const rows = [];
  for (const s of states) {
    let w = 0;
    for (const [p, k] of Object.entries(s.people ?? {})) {
      const m = p === 'cottagers' ? fa : (p === 'proprietors' || p === 'gentry') ? 0 : (mult.get(p) ?? 0);
      w += k * SEED.WORK_SHARE * SEED.WAGE_ANCHOR_MONTH * m;
    }
    w /= rateOf.get(s.nation) ?? 1;
    W.set(s.nation, (W.get(s.nation) ?? 0) + w);
    rows.push({ id: `state.${s.id}`, state: s.id, wageMonth: w, hhCash: SEED.HH_MONTHS * w, source: 'specs/P8-map-start.md s.4.5' });
  }
  for (const n of nations) rows.push({ id: `nation.${n.id}`, nation: n.id, ownersCash: SEED.OWNER_MONTHS * (W.get(n.id) ?? 0), source: 'specs/P8-map-start.md s.4.5' });
  return rows;
}
