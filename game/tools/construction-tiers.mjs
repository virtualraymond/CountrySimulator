// Construction points per level at Victoria 3's cost tiers (Raymond, 18 Dec 2026; docs/ledger/design/buildings-construction.md).
// V3 common/script_values/building_values.txt: construction_cost very_low 100, low 200, medium 400, high 600, very_high 800,
// construction sector 25; each building in common/buildings/*.txt names its tier in required_construction. A level's points
// (build.crewWeeks) = its V3 building's tier x K; K is chosen once so the mean over the start buildings' levels is unchanged
// (the old points and the start levels are frozen below). Buildings V3 lacks keep their points. Materials, fullBill and cost
// follow the points (same bill per point); months follow investment.buildWeeks. Idempotent: the bill is scaled by new / current points.
// A level's own bill keeps no construction goods (timber, tools: below).
//   node tools/construction-tiers.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const F = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/tables/buildings.json');
const TIER = { very_low: 100, low: 200, medium: 400, high: 600, very_high: 800, construction_sector: 25 };
// our building -> [V3 building, tier, old points per level, start levels (data/aurelith/startBuildings.json before this rule)]
const MAP = {
  farm: ['wheat_farm', 'low', 25, 348.664619], stock: ['livestock_ranch', 'low', 20, 0],
  cottonp: ['cotton_plantation', 'low', 30, 5], sugarp: ['sugar_plantation', 'low', 30, 2], tobaccop: ['tobacco_plantation', 'low', 25, 0],
  teap: ['tea_plantation', 'low', 25, 0], coffeep: ['coffee_plantation', 'low', 25, 0], silkp: ['silk_plantation', 'low', 25, 0],
  vineyard: ['vineyard', 'low', 25, 0], rubberp: ['rubber_plantation', 'low', 30, 0],
  timbercamp: ['logging_camp', 'low', 18, 570], fishery: ['fishing_wharf', 'low', 20, 33.166175],
  coalmine: ['coal_mine', 'medium', 30, 135.333305], ironmine: ['iron_mine', 'medium', 30, 77.33331], goldmine: ['gold_mine', 'medium', 25, 1.99858],
  sulfurpit: ['sulfur_mine', 'medium', 30, 0.660998], coppermine: ['copper_mine', 'medium', 30, 0], derrick: ['oil_rig', 'medium', 45, 0],
  garment: ['textile_mill', 'high', 20, 0], furniture: ['furniture_manufactory', 'high', 25, 8.99685], glasshouse: ['glassworks', 'high', 30, 8.962058],
  pottery: ['glassworks', 'high', 30, 0], brewery: ['food_industry', 'high', 25, 0], cannery: ['food_industry', 'high', 30, 0],
  steelworks: ['steel_mill', 'very_high', 55, 120], toolworks: ['tooling_workshop', 'high', 35, 240], machineworks: ['motor_industry', 'very_high', 50, 0],
  chemworks: ['chemical_plant', 'very_high', 45, 0], explosives: ['explosives_factory', 'very_high', 45, 0], papermill: ['paper_mill', 'high', 35, 0.99103],
  powerstation: ['power_plant', 'medium', 60, 0], electrical: ['electrics_industry', 'very_high', 50, 0], motorworks: ['automotive_industry', 'very_high', 65, 0],
  shipyard: ['shipyard', 'high', 55, 0], railway: ['railway', 'very_high', 70, 0.334628], port: ['port', 'medium', 25, 7.96151],
  university: ['university', 'medium', 60, 0], government_offices: ['government_administration', 'very_low', 15, 5.451653],
  trade_centre: ['trade_center', 'very_low', 15, 6.225424], construction: ['construction_sector', 'construction_sector', 20, 240],
};
// K = sum(levels x old points) / sum(levels x tier) over the mapped buildings: the mean over all start levels is then unchanged.
let num = 0, den = 0;
for (const [, [, tier, old, lv]] of Object.entries(MAP)) { num += lv * old; den += lv * TIER[tier]; }
const K = num / den;
const months = (cw) => Math.round(Math.max(1, Math.ceil(Math.round(cw / K) / 20)) * 12 / 52 * 10) / 10;   // investment.buildWeeks (V3 construction / 20 a week, rounded up), in months
const r1 = (x) => Math.round(x * 10) / 10, r2 = (x) => Math.round(x * 100) / 100;

const raw = fs.readFileSync(F, 'utf8');
const t = JSON.parse(raw);
const out = [];
for (const row of t.rows) {
  const m = MAP[row.id];
  if (!row.build) continue;
  if (!m) { if (row.build.months != null) row.build.months = months(row.build.crewWeeks); continue; }   // V3 lacks it: points kept, months follow the pace
  const [v3, tier, old0] = m, old = row.build.crewWeeks, cw = r1(TIER[tier] * K), r = cw / old;   // the bill follows from the points the row has now
  row.build.crewWeeks = cw;
  row.build.materials = row.build.materials.map((x) => ({ ...x, qty: r2(x.qty * r) }));
  if (row.build.fullBill) row.build.fullBill = row.build.fullBill.map((x) => ({ ...x, qty: r2(x.qty * r) }));
  if (row.build.cost != null) row.build.cost = Math.round(row.build.cost * r);
  if (row.build.months != null) row.build.months = months(cw);
  row.build.v3 = `${v3} ${tier}`;
  out.push([row.id, old0, cw]);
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
console.log(`K = ${K.toFixed(5)} (points = tier x K)`);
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
