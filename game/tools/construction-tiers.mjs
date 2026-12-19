// Victoria 3 common/script_values/building_values.txt and common/buildings required_construction.
// Run node tools/construction-tiers.mjs [--dry]. Keep fittings per level independent of point units.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const F = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/tables/buildings.json');
const TIER = { very_low: 100, low: 200, medium: 400, high: 600, very_high: 800, construction_sector: 25 };
// our building -> [V3 building, tier]
const MAP = {
  farm: ['wheat_farm', 'low'], stock: ['livestock_ranch', 'low'],
  cottonp: ['cotton_plantation', 'low'], sugarp: ['sugar_plantation', 'low'], tobaccop: ['tobacco_plantation', 'low'],
  teap: ['tea_plantation', 'low'], coffeep: ['coffee_plantation', 'low'], silkp: ['silk_plantation', 'low'],
  vineyard: ['vineyard', 'low'], rubberp: ['rubber_plantation', 'low'],
  timbercamp: ['logging_camp', 'low'], fishery: ['fishing_wharf', 'low'],
  coalmine: ['coal_mine', 'medium'], ironmine: ['iron_mine', 'medium'], goldmine: ['gold_mine', 'medium'],
  sulfurpit: ['sulfur_mine', 'medium'], coppermine: ['copper_mine', 'medium'], derrick: ['oil_rig', 'medium'],
  garment: ['textile_mill', 'high'], furniture: ['furniture_manufactory', 'high'], glasshouse: ['glassworks', 'high'],
  pottery: ['glassworks', 'high'], brewery: ['food_industry', 'high'], cannery: ['food_industry', 'high'],
  steelworks: ['steel_mill', 'very_high'], toolworks: ['tooling_workshop', 'high'], machineworks: ['motor_industry', 'very_high'],
  chemworks: ['chemical_plant', 'very_high'], explosives: ['explosives_factory', 'very_high'], papermill: ['paper_mill', 'high'],
  powerstation: ['power_plant', 'medium'], electrical: ['electrics_industry', 'very_high'], motorworks: ['automotive_industry', 'very_high'],
  shipyard: ['shipyard', 'high'], railway: ['railway', 'very_high'], port: ['port', 'medium'],
  university: ['university', 'medium'], government_offices: ['government_administration', 'very_low'],
  trade_centre: ['trade_center', 'very_low'], construction: ['construction_sector', 'construction_sector'],
};
// Local types without a direct counterpart use the nearest mine, infrastructure or civic building tier.
const LOCAL = {
  silvermine: 'medium', wagonyard: 'low', tenements: 'low', school: 'very_low', trade_school: 'low',
  hospital: 'medium', sanitation_works: 'high', tax_offices: 'very_low', telegraph_office: 'very_low',
  stock_exchange: 'medium', grain_elevator: 'low', cable_station: 'medium', telephone_exchange: 'very_low',
  tramway: 'medium', research_laboratory: 'medium',
};
const months = (cw) => Math.round(Math.ceil(cw / 20) * 12 / 52 * 10) / 10;

const raw = fs.readFileSync(F, 'utf8');
const t = JSON.parse(raw);
const out = [];
for (const row of t.rows) {
  const m = MAP[row.id];
  if (!row.build) continue;
  const tier = m?.[1] ?? LOCAL[row.id];
  const old = row.build.crewWeeks, cw = TIER[tier];
  if (!cw) throw new Error('No construction tier for ' + row.id);
  row.build.crewWeeks = cw;
  if (row.build.months != null) row.build.months = months(cw);
  if (m) row.build.v3 = m.join(' ');
  out.push([row.id, old, cw]);
}
// Victoria 3 buildings cost required_construction only (common/buildings/*.txt): the goods are the construction sector's,
// bought with every point (Raymond, 19 Dec 2026: V3's construction goods). Wood and tools are those goods, so a level's own
// bill drops timber and tools, which it paid twice and whose shortage slowed its site; goods that belong to the building
// (rails, engines, glass, copper...) stay. The card's cost at standard prices loses their value. Idempotent.
const POINT_GOODS = new Set(['timber', 'tools']);
const basePrice = new Map(JSON.parse(fs.readFileSync(path.join(path.dirname(F), 'goods.json'), 'utf8')).rows.map((g) => [g.id, g.basePrice]));
for (const row of t.rows) {
  if (!row.build?.materials?.some((x) => POINT_GOODS.has(x.good))) continue;
  const gone = row.build.materials.filter((x) => POINT_GOODS.has(x.good)).reduce((a, x) => a + x.qty * (basePrice.get(x.good) ?? 0), 0);
  row.build.materials = row.build.materials.filter((x) => !POINT_GOODS.has(x.good));
  if (row.build.cost != null) row.build.cost = Math.max(0, Math.round(row.build.cost - gone));
}
console.table(out.map(([id, o, n]) => ({ id, old: o, new: n })));
// the file's own layout: one row a line
if (!process.argv.includes('--dry')) {
  const byId = new Map(t.rows.map((x) => [x.id, x]));
  const lines = raw.split(/(\r?\n)/);
  for (let i = 0; i < lines.length; i++) {
    const mm = /^(\s{4})(\{.*\})(,?)\s*$/.exec(lines[i]);
    if (!mm) continue;
    const id = JSON.parse(mm[2]).id;
    if (byId.get(id)?.build) lines[i] = mm[1] + JSON.stringify(byId.get(id)) + mm[3];
  }
  fs.writeFileSync(F, lines.join(''));
}
