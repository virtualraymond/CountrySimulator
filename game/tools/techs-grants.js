#!/usr/bin/env node
// Derives what every tech unlocks (TECH-REWORK s.4: "techs unlock, never add %") and writes it into data/tables/techs.json:
//   grants     [{ kind, id, name, building? }]  kind: method (technique or step of a building), building, law, budget (a tax,
//              bank, public-spending or share instrument or a budget line), project (a map project), order, movement (a
//              political movement a society tech lets form: data/tables/movements.json, its `tech` field), effect (a
//              number the tech adds by itself; its name states it)
//   unlocks    the text of the grants (the tech card), unlockIds the building ids they touch (the card's icons)
// Methods, steps, buildings and laws are read from their tables (their `needs` / `unlockTechs`); the rest is in MANUAL below.
//
//   node tools/techs-grants.js            rewrite grants, unlocks and unlockIds in data/tables/techs.json
//   node tools/techs-grants.js --check    print the techs that unlock nothing, write nothing, exit 1 when techs.json differs from the derived one

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const T = (p) => path.join(ROOT, 'data/tables', p);
const read = (p) => JSON.parse(fs.readFileSync(T(p), 'utf8'));

const G = (kind, id, name) => ({ kind, id, name });
/** what no table lists: tax and bank instruments, budget lines, map projects, orders (ids are the design's names). */
export const MANUAL = {
  'T-01': [G('project', 'highway', 'Highway works project')],
  // Victoria 3 paved_roads (Unity/Assets/Simulation/Freight/Infrastructure.cs)
  'T-24': [G('effect', 'motorcar_roads', '+0.25 infrastructure per motorcar households buy')],
  'T-02': [G('project', 'canal', 'Canal project on canal-site legs'), G('project', 'river_dredging', 'River dredging project')],
  'T-06': [G('project', 'rail_rough_legs', 'Rail on rough legs'), G('project', 'gauge_conversion', 'Uniform-gauge conversion')],
  'T-09': [G('project', 'breakwater', 'Breakwater project')],
  'T-14': [G('project', 'ocean_steam', 'Steam lines on ocean legs')],
  'T-15': [G('project', 'feeder_line', 'Feeder line project')],
  'T-16': [G('project', 'mountain_pass', 'Mountain pass project')],
  'T-17': [G('project', 'ship_canal', 'Great ship canal project')],
  'T-27': [G('budget', 'insurance_fund', 'Insurance fund (underwriting houses)')],
  'T-28': [G('budget', 'excise', 'Consumption duties and drawback')],
  'S-AD1': [G('budget', 'head_land_tax', 'Head tax and land tax')],
  'T-29': [G('budget', 'bank_rate', 'Bank rate lever (central bank)')],
  'T-31': [G('budget', 'share_issue', 'Share issues for railways, canals and ports')],
  'T-33': [G('budget', 'share_issue_all', 'Share issues for any large building')],
  'T-34': [G('budget', 'clearing_house', 'Clearing house')],
  'T-36': [G('budget', 'profit_tax', 'Profit tax')],
  'T-37': [G('budget', 'credit_banks', 'Industrial credit banks')],
  'T-32': [G('budget', 'savings_banks', 'Savings and land-credit banks')],
  'T-38': [G('budget', 'last_resort', 'Lender of last resort')],
  'T-39': [G('budget', 'foreign_bonds', 'Foreign government bonds')],
  'T-40': [G('budget', 'commodity_exchange', 'Commodity exchange (buffer stocks)')],
  'T-42': [G('budget', 'income_tax', 'Income tax')],
  'T-43': [G('budget', 'branch_banking', 'Overseas branch banking')],
  'T-44': [G('budget', 'bank_limits', 'Lending limit')],
  'T-45': [G('budget', 'holding_companies', 'Holding companies')],
  'S-HE1': [G('budget', 'vaccination', 'Vaccination budget line')],
  'S-HE9': [G('budget', 'public_health_lab', 'Public health laboratory (budget line)'), G('budget', 'health_system_cap', 'Health System institution: one more investment level')],
  // V3 country_institution_health_system_max_investment_add +1 (core/progress/health.js HEALTH.CAP_TECHS)
  'S-HE2': [G('budget', 'health_system_cap', 'Health System institution: one more investment level')],
  'S-HE4': [G('budget', 'health_system_cap', 'Health System institution: one more investment level')],
  'S-HE6': [G('budget', 'health_system_cap', 'Health System institution: one more investment level')],
  'S-HE8': [G('budget', 'health_system_cap', 'Health System institution: one more investment level')],
  'S-ST1': [G('budget', 'statistics_office', 'Statistics office (budget line)'), G('order', 'census', 'Census order')],
  'S-ST4': [G('budget', 'price_index', 'Cost-of-living index (statistics line)')],
  'S-AD2': [G('budget', 'inspectors', 'Inspectors budget line')],
  'S-AD6': [G('order', 'frontier_passage', 'Pay passage to a frontier state')],
  'S-AD4': [G('order', 'land_grants', 'Land grants in an empty province')],
  'S-ED4': [G('order', 'students_abroad', 'Send students abroad')],
  'S-ED3': [G('budget', 'evening_classes', 'Evening classes budget line')],
  'S-ID6': [G('budget', 'municipal_enterprise', 'Municipal gas, water and tram works')],
  'S-LB1': [G('budget', 'friendly_societies', 'Friendly-society grants')],
  'S-LB4': [G('budget', 'strike_funds', 'Union strike funds'), G('order', 'arbitrate', 'Arbitrate a strike')],
  'S-PR1': [G('budget', 'penny_post', 'Penny post and newspapers')],
};

const asList = (x) => (Array.isArray(x) ? x : []);

/** grantsOf({ techs, methods, methodsteps, buildings, laws, movements }) -> Map tech id -> grants[] (derived first, then MANUAL). */
export function grantsOf({ techs, methods, methodsteps, buildings, laws, movements }) {
  const out = new Map(techs.rows.map((t) => [t.id, []]));
  const add = (id, g) => { const l = out.get(id); if (l) l.push(g); };
  // a retired building cannot be built, so its methods are no reward for research
  const retired = new Set(buildings.rows.filter((b) => b.retired).map((b) => b.id));
  for (const m of methods.rows.filter((x) => !retired.has(x.building))) for (const t of asList(m.needs)) add(t, { kind: 'method', id: m.id, name: m.name, building: m.building, group: 'technique' });
  for (const s of methodsteps.rows) if (s.group !== 'alias') for (const t of asList(s.needs)) add(t, { kind: 'method', id: s.id, name: s.name, building: s.building, group: s.group });
  for (const b of buildings.rows) asList(b.unlockTechs).forEach((t, i) => add(t, { kind: 'building', id: b.id, name: b.name, upgrade: i > 0 || undefined }));
  for (const l of laws.rows) for (const t of asList(l.needs)) add(t, { kind: 'law', id: l.id, name: l.name });
  for (const m of asList(movements?.rows)) if (m.tech) add(m.tech, { kind: 'movement', id: m.id, name: m.name });
  for (const [id,levels] of [['S-SEC1',2],['S-SEC2',1]])
    add(id, G('budget','police_cap','Police investment cap +' + levels));
  for (const id of ['S-AD7','S-AD8','S-SEC3','S-ST6','S-SEC4'])
    add(id,G('budget','home_affairs_cap','Home Affairs investment cap +1'));
  for (const [t, gs] of Object.entries(MANUAL)) for (const g of gs) add(t, { ...g });
  return out;
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** text of a grant list: methods grouped by name ("Pumped workings (coalmine, ironmine)"), then buildings, laws, the rest. */
export function textOf(gs) {
  const parts = [];
  const meth = new Map();
  for (const g of gs.filter((x) => x.kind === 'method')) {
    const k = `${g.group === 'technique' ? '' : `${g.group}: `}${g.name}`;
    if (!meth.has(k)) meth.set(k, []);
    meth.get(k).push(g.building);
  }
  for (const [k, bs] of meth) parts.push(`${k} (${bs.length > 4 ? `${bs.slice(0, 3).join(', ')} and ${bs.length - 3} more` : bs.join(', ')})`);
  for (const g of gs.filter((x) => x.kind === 'building')) parts.push(g.upgrade ? `${g.name}: method upgrade` : `Building: ${g.name}`);
  for (const g of gs.filter((x) => x.kind === 'law')) parts.push(`Law step: ${g.name}`);
  for (const g of gs.filter((x) => x.kind === 'movement')) parts.push(`Movement: ${g.name}`);
  for (const g of gs.filter((x) => ['budget', 'project', 'order'].includes(x.kind))) parts.push(`${cap(g.kind)}: ${g.name}`);
  for (const g of gs.filter((x) => x.kind === 'effect')) parts.push(g.name);
  return parts.join('. ') + (parts.length ? '.' : '');
}

// Society research. Existing equivalents for central archives and planning follow methods-spec.
const security = [
  ['Bureaucracy', 'I', 1836, ['S-AD1'], 'tech_bureaucracy'],
  ['Law Enforcement', 'I', 1836, ['S-SEC1'], 'law_enforcement'],
  ['Identification Documents', 'IV', 1866, ['S-AD8'], 'identification_documents'],
  ['Mass Surveillance', 'VI', 1888, ['S-ST6'], 'mass_surveillance'],
];
export function apply(tables) {
  security.forEach(([name, tier, decade, needs, key], i) => {
    const id = 'S-SEC' + (i+1), rows = tables.techs.rows, at = rows.findIndex(t => t.id === id);
    rows[at < 0 ? rows.length : at] = { id, name, branch: 'S', strand: 'Administration',
      source: 'Victoria 3 society: ' + key, decade, tier, startPool: false, needs, expFrom: 'government offices', anchor: name };
  });
  const gr = grantsOf(tables);
  const missing = [];
  for (const t of tables.techs.rows) {
    const gs = gr.get(t.id) ?? [];
    if (!gs.length) missing.push(t.id);
    t.grants = gs;
    t.unlocks = textOf(gs);
    if (!t.unlocks && t.strand === 'Political thought') {   // a pure prerequisite (Empiricism): the card names the techs it opens
      const opens = tables.techs.rows.filter((x) => (x.needs ?? []).includes(t.id) && x.tier !== 'retired').map((x) => x.name);
      if (opens.length) t.unlocks = `Opens: ${opens.join(', ')}.`;
    }
    t.unlockIds = [...new Set(gs.flatMap((g) => (g.kind === 'method' ? [g.building] : g.kind === 'building' ? [g.id] : [])))].filter((id) => id !== 'plots');
  }
  return missing;
}

const fmt = (rows) => rows.map((r) => `    ${JSON.stringify(r)}`).join(',\n');
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const tables = Object.fromEntries(['techs', 'methods', 'methodsteps', 'buildings', 'laws', 'movements'].map((n) => [n, read(`${n}.json`)]));
  const missing = apply(tables);
  if (missing.length) console.log(`unlock nothing: ${missing.join(' ')}`);
  console.log(`${tables.techs.rows.length} techs`);
  const t = tables.techs;
  const text = `{\n  "table": "techs",\n  "schemaVersion": ${t.schemaVersion},\n  "generatedFrom": ${JSON.stringify(t.generatedFrom)},\n  "rows": [\n${fmt(t.rows)}\n  ]\n}\n`.replace(/\n/g, '\r\n');
  if (process.argv.includes('--check')) {
    // a techs.json that differs from the derived grants was edited by hand: fail (tests/generated-tables.test.js)
    if (fs.readFileSync(T('techs.json'), 'utf8') !== text) { console.error('STALE techs.json: differs from the derived grants; rerun tools/techs-grants.js'); process.exitCode = 1; }
  } else fs.writeFileSync(T('techs.json'), text);
}
