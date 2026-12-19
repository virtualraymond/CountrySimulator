// Victoria 3 production methods, read from the game's own files (read-only, never edited): common/buildings,
// common/production_method_groups, common/production_methods. Used by tools/methods-gen.js (every building takes V3's groups,
// options, recipes and staff; design/production-methods-tech.md) and by tests/methods-v3.test.js (the tables match V3).
//
//   node tools/v3-pms.mjs building_coal_mine ...   print each building's groups and options
//
// loadV3(dir?) -> { dir, buildings: { id: [groupId] }, groups: { id: [pmId] }, pms: { id: { in, out, emp, techs, laws, notLaws } } }
//   in / out  goods per level a week (goods_input_/goods_output_<good>_add; negative allowed)
//   emp       employment per level (building_employment_<pop>_add; negative on automation options)
//   techs     unlocking_technologies; laws / notLaws: unlocking_laws / disallowing_laws; principles: unlocking_principles (Power Bloc, any one of them);
//             replacement: replacement_if_valid (the option that takes this one's place while it is valid)
// null when the Victoria 3 folder is missing (another machine): callers skip.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const V3_DIR = 'C:/Program Files (x86)/Steam/steamapps/common/Victoria 3/game/common';

/** top-level `name = { ... }` blocks of every .txt file of a folder: { name: body } (comments stripped) */
function blocks(dir) {
  const o = {};
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.txt')).sort()) {
    const t = fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\uFEFF/, '').replace(/#.*$/gm, '');
    const re = /^\s*([\w-]+)\s*=\s*\{/gm;
    let m;
    while ((m = re.exec(t))) {
      let d = 0, j = m.index + m[0].length - 1;
      for (; j < t.length; j++) { if (t[j] === '{') d++; else if (t[j] === '}') { d--; if (!d) break; } }
      o[m[1]] = t.slice(m.index + m[0].length, j);
      re.lastIndex = j + 1;
    }
  }
  return o;
}
const list = (body, key) => { const m = body.match(new RegExp(`\\b${key}\\s*=\\s*\\{([^}]*)\\}`)); return m ? m[1].trim().split(/\s+/).filter(Boolean) : []; };

export function loadV3(dir = V3_DIR) {
  if (!fs.existsSync(path.join(dir, 'production_methods'))) return null;
  const B = blocks(path.join(dir, 'buildings')), G = blocks(path.join(dir, 'production_method_groups')), P = blocks(path.join(dir, 'production_methods'));
  const buildings = {}, groups = {}, pms = {};
  for (const [id, body] of Object.entries(B)) { const g = list(body, 'production_method_groups'); if (g.length) buildings[id] = g; }
  for (const [id, body] of Object.entries(G)) groups[id] = list(body, 'production_methods');
  for (const [id, body] of Object.entries(P)) {
    const p = { in: {}, out: {}, emp: {}, techs: list(body, 'unlocking_technologies'), laws: list(body, 'unlocking_laws'), notLaws: list(body, 'disallowing_laws'),
      principles: list(body, 'unlocking_principles'), replacement: body.match(/\breplacement_if_valid\s*=\s*(\w+)/)?.[1] ?? null };
    for (const x of body.matchAll(/goods_input_(\w+?)_add\s*=\s*(-?[\d.]+)/g)) p.in[x[1]] = +x[2];
    for (const x of body.matchAll(/goods_output_(\w+?)_add\s*=\s*(-?[\d.]+)/g)) p.out[x[1]] = +x[2];
    for (const x of body.matchAll(/building_employment_(\w+?)_add\s*=\s*(-?[\d.]+)/g)) p.emp[x[1]] = +x[2];
    const mort = body.match(/building_(\w+?)_mortality_mult\s*=\s*(-?[\d.]+)/);
    if (mort) p.mortality = +mort[2];
    // country modifiers our model reads per method: Bureaucracy (government offices) and Innovation (universities), per staffed level
    const bur = body.match(/country_bureaucracy_add\s*=\s*(-?[\d.]+)/), inn = body.match(/country_weekly_innovation_add\s*=\s*(-?[\d.]+)/);
    if (bur) p.bureaucracy = +bur[1];
    if (inn) p.innovation = +inn[1];
    pms[id] = p;
  }
  return { dir, buildings, groups, pms };
}

const side = (o) => Object.entries(o).map(([k, v]) => `${k}${v}`).join(',');
/** 'tools5>coal25' of a V3 production method */
export const recipeText = (p) => `${side(p.in)}>${side(p.out)}`;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const V = loadV3();
  if (!V) { console.log('Victoria 3 files not found at', V3_DIR); process.exit(1); }
  for (const b of process.argv.slice(2)) {
    if (!V.buildings[b]) { console.log('?', b); continue; }
    console.log(`## ${b}`);
    for (const g of V.buildings[b]) {
      console.log(`  ${g}`);
      for (const id of V.groups[g] ?? []) { const p = V.pms[id] ?? {}; console.log(`    ${id} [${(p.techs ?? []).join(',')}${p.notLaws?.length ? ' !' + p.notLaws.join(',') : ''}${p.laws?.length ? ' law:' + p.laws.join(',') : ''}] ${recipeText(p)} | ${side(p.emp ?? {})}`); }
    }
  }
}
