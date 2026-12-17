// Data patch for the construction sector (specs/CONSTRUCTION-SECTOR.md): adds the service, the building and its technique
// rows (to tools/methods-legacy.json, which methods-gen.js emits), and trims every building's bill to its fittings. Idempotent. Keeps each file's row-per-line format.
// Usage: node tools/construction-data.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const T = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/tables');
const CP_WEEK = 1.6;                        // CP per level per week at the base methods (specs s.3; calibrated, see report)
const MONTH = 12 / 52;
const BASE_CREW = 14.68;                  // money per crew-week at base wages, as build.cost was priced
const BILL = { timber: 1.4, bricks: 3.6, tools: 0.4 };   // 'Timber and brick' per CP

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

// ---- service
edit('services', (lines) => putRows(lines, [{
  id: 'construction', name: 'Construction points', source: 'goods.md:183', basePrice: null,
  priceNote: 'A crew-week of Hands plus the timber-and-brick bill (priced from wages)',
  madeBy: 'construction sectors (Ha, Me, Bk; frame and site-power methods)',
  boughtBy: 'building sites in the state (a site buys its week\'s points; what it cannot buy its own crews do); 1 point = 1 crew-week',
  era: '1836', eraTechs: [], substitutes: 'the site\'s own crews (dearer: the fallback)', icon: 'crane', colour: 'brick red',
}]));

// ---- building: trim every bill to its fittings, add the sector
const HEAD = new Map(JSON.parse(execSync('git show HEAD:game/data/tables/buildings.json', { cwd: path.join(T, '../../..'), maxBuffer: 1 << 26 }).toString()).rows.map((r) => [r.id, r]));   // the original bills
edit('buildings', (lines) => {
  const clamped = [];
  const price = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(T, 'goods.json'), 'utf8')).rows.map((g) => [g.id, g.basePrice ?? 1]));
  const fb = Object.entries(BILL).reduce((a, [g, q]) => a + q * price[g], 0);
  const out = lines.map((l) => {
    if (!rowLine(l)) return l;
    const r = parse(l);
    const o = HEAD.get(r.id);
    if (!r.build || !o?.build) return l;
    r.build = { ...r.build, materials: o.build.materials, cost: o.build.cost };   // always re-trim from the original bill
    const cp = r.build.crewWeeks ?? 0;
    let removed = 0;
    const mats = [];
    for (const m of r.build.materials ?? []) {
      const per = BILL[m.good] ? BILL[m.good] * cp : 0;
      const cut = Math.min(m.qty, per);
      if (per > m.qty) clamped.push(`${r.id}:${m.good}`);
      removed += cut * price[m.good];
      const q = Math.round((m.qty - cut) * 1000) / 1000;
      if (q > 0) mats.push({ good: m.good, qty: q });
    }
    // build.cost (money at standard prices) = CP x (crew-week + the bill's cost) + fittings: unchanged unless a bill was short
    r.build = { ...r.build, materials: mats, cost: Math.round(r.build.cost - removed + cp * fb), fittings: true, fullBill: r.build.materials };   // fullBill: the bill before the split (a method switch's equipment is half of it)
    return '    ' + JSON.stringify(r) + (/,\s*$/.test(l) ? ',' : '');
  });
  if (clamped.length) console.log('bills shorter than the CP bill (fittings 0):', clamped.join(' '));
  const cost = Math.round(20 * (BASE_CREW + fb) + 10 * price.tools);
  return putRows(out, [{
    id: 'construction', name: 'Construction sector', group: 'Works (factories)', public: false, source: 'specs/CONSTRUCTION-SECTOR.md',
    unlock: 'start', unlockTechs: [], start: true, limit: 'any state',
    build: { crewWeeks: 20, materials: [{ good: 'tools', qty: 10 }], cost, months: 13, fittings: true },
    upkeep: { staff: [], materials: [], cost: 0 },
  }]);
});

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
  tech('timber_and_brick', 'Timber and brick', 1, [], 'start', 1.0, { timber: 1.4, bricks: 3.6, tools: 0.4 }),
  tech('iron_framing', 'Iron framing', 2, ['P-08'], 'P-08 Coke smelting and puddling', 1.25, { timber: 0.7, bricks: 1.8, tools: 0.4, iron: 0.6 }),
  tech('steel_frame', 'Steel frame', 3, ['P-13'], 'P-13 Air-blown converter', 1.5, { timber: 0.35, bricks: 1.2, tools: 0.4, steel: 0.6 }),
  tech('reinforced_concrete', 'Reinforced concrete', 4, ['P-21'], 'P-21 Hydraulic cement', 1.75, { timber: 0.2, tools: 0.3, steel: 0.6, cement: 1.5 }),
]));
// the site-power steps are CONSTRUCTION_STEPS in tools/methods-gen.js; then run: node tools/methods-gen.js
console.log('construction data written');
