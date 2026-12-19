// Data patch for the construction sector (specs/CONSTRUCTION-SECTOR.md): its technique
// rows (to tools/methods-legacy.json, which methods-gen.js emits). Idempotent. Keeps the file's row-per-line format.
// Usage: node tools/construction-data.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const T = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/tables');
const CP_WEEK = 1.6;                        // CP per level per week at the base methods (specs s.3; calibrated, see report)
const MONTH = 12 / 52;

function edit(name, fn) {
  const f = name === 'legacy' ? path.join(T, '../../tools/methods-legacy.json') : path.join(T, `${name}.json`);
  const raw = fs.readFileSync(f, 'utf8');
  const crlf = raw.includes('\r\n');
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const out = fn(lines);
  fs.writeFileSync(f, out.join('\n').replace(/\n/g, crlf ? '\r\n' : '\n'));
}
const rowLine = (l) => /^\s{4}\{/.test(l);
const parse = (l) => JSON.parse(l.replace(/,\s*$/, ''));
/** appendRows(lines, rows): add rows (objects) after the last row line, fixing commas. Rows already present (by id) are replaced in place. */
function putRows(lines, rows) {
  const ids = new Map();
  lines.forEach((l, i) => { if (rowLine(l)) ids.set(parse(l).id, i); });
  const fresh = [];
  for (const r of rows) {
    const s = '    ' + JSON.stringify(r);
    if (ids.has(r.id)) { const i = ids.get(r.id); lines[i] = s + (/,\s*$/.test(lines[i]) ? ',' : ''); } else fresh.push(s);
  }
  if (fresh.length) {
    let last = -1; lines.forEach((l, i) => { if (rowLine(l)) last = i; });
    lines[last] = lines[last].replace(/,?\s*$/, ',');
    lines.splice(last + 1, 0, ...fresh.map((s, i) => s + (i < fresh.length - 1 ? ',' : '')));
  }
  return lines;
}

// The service row and the split of every building's bill into fittings were one-time edits (git history, Dec 2026); this
// script now writes only the technique rows below.

// ---- methods (technique group) and steps (site power group)
const perMonth = (cp) => Math.round(cp / MONTH * 1e6) / 1e6;
const tech = (id, name, order, needs, needsText, mult, per, extra = {}) => {
  const cp = CP_WEEK * mult;
  return {
    id: `construction.${id}`, name, building: 'construction', order, source: 'specs/CONSTRUCTION-SECTOR.md', needs, needsText, start: needs.length === 0, openTech: false,
    inputs: Object.entries(per).map(([good, q]) => ({ good, qty: perMonth(cp * q) })),
    outputs: [{ good: 'construction', qty: perMonth(cp) }],
    staff: [{ profession: 'hands', qty: 20 }, { profession: 'mechanics', qty: 0.4 }, { profession: 'bookkeepers', qty: 0.2 }],
    profit: 0, return: 0, group: 'technique', ...extra,
  };
};
edit('legacy', (lines) => putRows(lines, [
  // Victoria 3 common/production_methods/13_construction.txt, exactly: CP per level 2 : 5 : 10 : 15 and each method's input
  // value per CP in V3 base prices (1000 : 720 : 540 : 527), split by V3's value shares (wood = timber, fabric = cloth).
  // Anchor: wooden buildings keep the calibrated CP_WEEK and 11.12 a point. Gates are our techs mapped to V3's
  // (urban_planning = S-AD3, steel_frame_buildings = S-AD8, arc_welding = none: P-06 + P-57). Reinforced concrete is not
  // in V3: the row stays so saves load, gated on the retired P-35 so no one can pick it. Ids kept (18 Dec 2026).
  tech('timber_and_brick', 'Wooden buildings', 1, [], 'start', 1.0, { timber: 4.6333, cloth: 0.5055 }),
  tech('iron_framing', 'Iron-frame buildings', 2, ['S-AD3'], 'S-AD3 Building codes', 2.5, { timber: 0.98844, cloth: 0.16175, iron: 1.48267, tools: 0.1112 }),
  tech('steel_frame', 'Steel-frame buildings', 3, ['S-AD8'], 'S-AD8 Town planning', 5, { steel: 0.278, glass: 0.29653, explosives: 0.061778, tools: 0.1112 }),
  tech('reinforced_concrete', 'Reinforced concrete (retired)', 5, ['P-35'], 'retired: not in Victoria 3', 1.75, { timber: 0.2, tools: 0.3, steel: 0.6, cement: 1.5 }),
  tech('arc_welded', 'Arc-welded buildings', 4, ['P-06', 'P-57'], 'P-06 Central power stations, P-57 Compressed-air drills', 7.5, { steel: 0.185333, glass: 0.197689, explosives: 0.08237, tools: 0.129733, electricity: 0.17792, copper: 0.037067 }),
]));
// the site-power steps are CONSTRUCTION_STEPS in tools/methods-gen.js; then run: node tools/methods-gen.js
console.log('construction data written');
