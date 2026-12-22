// Interest-group law stances from Victoria 3's ideologies (design/laws-interest-groups.md: "Stances come from Victoria 3's
// ideologies"). A group's stance on a law step = the sum, over its base ideologies (common/interest_groups/00_*.txt
// `ideologies = { }`), of that step's approval in common/ideologies/*.txt (strongly_approve +2, approve +1, neutral 0,
// disapprove -1, strongly_disapprove -2), clamped to -2..+2. The Exchange takes the Industrialists'. Law steps with no
// Victoria 3 law (STEP below) keep their stances; the three V3-only groups take 0 there.
//
//   node tools/v3-ig-stances.mjs            print the stances that would change
//   node tools/v3-ig-stances.mjs --write    write data/tables/laws.json and the test model's copy (maps/testmodel)
//   --v3 <game dir>                         Victoria 3's game folder (default: the Steam install; read only)

import fs from 'node:fs';
import { currentLaws } from './md2json.js';
import path from 'node:path';

// Append only. Old saves index law rows by position.
const securityLaws = [
  ['no_police', 'No Police', 'No Police institution. Turmoil penalties apply in full.'],
  ['local_police', 'Local Police', 'Each level reduces turmoil penalties by 15% and raises Landowner strength by 5%.', 'S-SEC1'],
  ['dedicated_police', 'Dedicated Police Force', 'Two extra levels available. Each level reduces turmoil penalties by 10% and radicals from movements by 5%.', 'S-SEC2'],
  ['militarized_police', 'Militarized Police Force', 'Dedicated policing plus 10% Armed Forces strength and higher mortality in turmoil per level.', 'S-SEC4'],
  ['no_home_affairs', 'No Home Affairs', 'No Home Affairs institution. Revolutions organize at full speed.'],
  ['national_guard', 'National Guard', 'Officers lose 25% strength. Each level cuts revolution progress by 10%, lowers activism by 3 points and raises Petty Bourgeoisie strength by 5%.', 'S-SEC2'],
  ['secret_police', 'Secret Police', 'Officers gain 25% strength. Each level cuts revolution progress by 10% and lowers activism by 5 points.', 'S-AD8'],
  ['guaranteed_liberties', 'Guaranteed Liberties', 'Each level cuts revolution progress by 10% and movement radicals by 5%, and adds 5% movement loyalists.'],
].map(([id,name,effects,tech], i) => {
  const group = i < 4 ? 'policing' : 'internal_security';
  return { id: group + '.' + id, name, group, groupName: i < 4 ? 'Policing' : 'Internal Security',
    groupOrder: i < 4 ? 20 : 21, order: i % 4 + 1, source: 'laws-interest-groups.md', effects,
    stances: {}, calculated: [], needs: tech ? [tech] : [], needsText: tech ?? (i === 7 ? 'Right of Assembly or Protected Speech' : 'none') };
});

const argv = process.argv.slice(2);
const WRITE = argv.includes('--write');
const V3 = argv.includes('--v3') ? argv[argv.indexOf('--v3') + 1]
  : 'C:/Program Files (x86)/Steam/steamapps/common/Victoria 3/game';
const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

/** Our interest group -> its Victoria 3 interest group file id. */
export const IG_V3 = Object.freeze({ millmasters: 'industrialists', squires: 'landowners', exchange: 'industrialists',
  leagues: 'trade_unions', grange: 'rural_folk', reform_clubs: 'intelligentsia', petty_bourgeoisie: 'petty_bourgeoisie',
  armed_forces: 'armed_forces', devout: 'devout' });
/** Groups whose stances come only from Victoria 3 (no own stance to keep on a step V3 does not have). */
const V3_ONLY = new Set(['petty_bourgeoisie', 'armed_forces', 'devout']);

/** Our law step -> Victoria 3 law. Homesteading is V3's law_peasant_proprietorship (interest_groups/00_petty_bourgeoisie.txt
 *  calls it "HOMESTEADING_LAW"); our Public Schools is law_public_schools; Compulsory Primary School has no V3 law. */
export const STEP = Object.freeze({
  'economic_system.traditional_order': 'law_traditionalism', 'economic_system.market_economy': 'law_laissez_faire',
  'economic_system.mixed_economy': 'law_interventionism', 'economic_system.planned_economy': 'law_command_economy',
  'tariff.free_trade_0': 'law_free_trade', 'tariff.moderate_10': 'law_mercantilism', 'tariff.protectionist_25': 'law_protectionism',
  'working_hours.long_hours': 'law_no_workers_rights', 'working_hours.factory_acts': 'law_regulatory_bodies',
  'working_hours.wage_boards': 'law_worker_protections',
  'poor_relief.none': 'law_no_social_security', 'poor_relief.parish_relief': 'law_poor_laws',
  'poor_relief.wage_subsidies': 'law_wage_subsidies', 'poor_relief.old_age_pension': 'law_old_age_pension',
  'land_reform.serfdom': 'law_serfdom', 'land_reform.tenant_farmers': 'law_tenant_farmers',
  'land_reform.commercialized_agriculture': 'law_commercialized_agriculture', 'land_reform.homesteading': 'law_peasant_proprietorship',
  'immigration.closed': 'law_closed_borders', 'immigration.passports_and_quotas': 'law_migration_controls',
  'immigration.open_door': 'law_no_migration_controls',
  'education.no_public_schools': 'law_no_schools', 'education.parish_schools': 'law_religious_schools',
  'education.private_schools': 'law_private_schools', 'education.board_schools': 'law_public_schools',
  'press.outlawed_dissent': 'law_outlawed_dissent', 'press.press_bureau': 'law_censorship',
  'press.right_of_assembly': 'law_right_of_assembly', 'press.free_press': 'law_protected_speech',
  'franchise.crown_council': 'law_autocracy', 'franchise.property_franchise': 'law_wealth_voting',
  'franchise.broad_franchise': 'law_universal_suffrage',
  'health_system.none': 'law_no_health_system', 'health_system.charitable': 'law_charitable_health_system',
  'health_system.private_insurance': 'law_private_health_insurance', 'health_system.public_insurance': 'law_public_health_insurance',
  'bureaucracy.hereditary_bureaucrats': 'law_hereditary_bureaucrats', 'bureaucracy.military_bureaucrats': 'law_military_bureaucrats',
  'bureaucracy.appointed_bureaucrats': 'law_appointed_bureaucrats', 'bureaucracy.elected_bureaucrats': 'law_elected_bureaucrats',
  ...Object.fromEntries(securityLaws.map(r => [r.id, 'law_' + r.id.split('.')[1]])),
  'church_and_state.state_religion': 'law_state_religion', 'church_and_state.freedom_of_conscience': 'law_freedom_of_conscience',
  'church_and_state.total_separation': 'law_total_separation', 'church_and_state.state_atheism': 'law_state_atheism',
});
const APPROVE = { strongly_approve: 2, approve: 1, neutral: 0, disapprove: -1, strongly_disapprove: -2 };

/** blocks(text) -> top-level `name = { body }` pairs (comments dropped). */
function blocks(text) {
  const t = text.replace(/^\uFEFF/, '').replace(/#[^\n]*/g, ''), out = [];
  const re = /([A-Za-z0-9_]+)\s*=\s*\{/g;
  let m, i = 0;
  while ((re.lastIndex = i, m = re.exec(t))) {
    let d = 1, j = re.lastIndex;
    for (; j < t.length && d > 0; j++) d += t[j] === '{' ? 1 : t[j] === '}' ? -1 : 0;
    out.push([m[1], t.slice(re.lastIndex, j - 1)]);
    i = j;
  }
  return out;
}

/** ideologies -> Map(ideology -> Map(law -> approval)). */
function readIdeologies() {
  const dir = path.join(V3, 'common/ideologies'), out = new Map();
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.txt'))) {
    for (const [name, body] of blocks(fs.readFileSync(path.join(dir, f), 'utf8'))) {
      const laws = new Map();
      for (const [lg, lb] of blocks(body)) if (lg.startsWith('lawgroup_'))
        for (const m of lb.matchAll(/(law_[a-z_]+)\s*=\s*([a-z_]+)/g)) if (m[2] in APPROVE) laws.set(m[1], APPROVE[m[2]]);
      if (!out.has(name)) out.set(name, laws);
    }
  }
  return out;
}

/** base ideologies of each V3 interest group (the `ideologies = { }` of its file). */
function readGroups() {
  const dir = path.join(V3, 'common/interest_groups'), out = new Map();
  for (const f of fs.readdirSync(dir).filter((x) => /^00_.*\.txt$/.test(x))) {
    for (const [name, body] of blocks(fs.readFileSync(path.join(dir, f), 'utf8'))) {
      const ib = blocks(body).find(([k]) => k === 'ideologies');
      if (ib) out.set(name.replace(/^ig_/, ''), ib[1].trim().split(/\s+/));
    }
  }
  return out;
}

/** v3Stances() -> Map(our law step -> { group: stance }) for every step in STEP. */
export function v3Stances() {
  const ideo = readIdeologies(), igs = readGroups(), out = new Map();
  for (const [row, law] of Object.entries(STEP)) {
    const st = {};
    for (const [g, v3] of Object.entries(IG_V3)) {
      const list = igs.get(v3);
      if (!list) throw new Error(`no base ideologies for ig_${v3}`);
      let s = 0;
      for (const i of list) { if (!ideo.has(i)) throw new Error(`ideology ${i} not found`); s += ideo.get(i).get(law) ?? 0; }
      st[g] = Math.max(-2, Math.min(2, s));
    }
    out.set(row, st);
  }
  return out;
}

/** apply(rows, igIds) -> changes [row, group, old, new]; rows get every group's stance in igIds order. */
function apply(rows, igIds, v3) {
  const changes = [];
  for (const r of rows) {
    const want = v3.get(r.id), old = r.stances ?? {}, next = {};
    for (const g of igIds) {
      const v = want ? want[g] : V3_ONLY.has(g) ? 0 : old[g];
      if (v === undefined) throw new Error(`${r.id}: no stance for ${g}`);
      next[g] = v;
      if (old[g] !== v) changes.push([r.id, g, old[g], v]);
    }
    r.stances = next;
    if (want && Array.isArray(r.calculated)) r.calculated = r.calculated.filter((g) => igIds.includes(g));
  }
  return changes;
}

/** rewrite(file, rows): keep the file's header and layout (one row per line), replace the rows. */
export function rewrite(file, rows) {
  rows = currentLaws(rows);
  const text = fs.readFileSync(file, 'utf8'), eol = text.includes('\r\n') ? '\r\n' : '\n';
  const at = text.indexOf('"rows"'), open = text.indexOf('[', at);
  const head = text.slice(0, open + 1), indent = text.slice(open + 1).match(/^\s*?(\r?\n)?([ \t]*)\{/)?.[2] ?? '  ';
  const body = rows.map((r) => indent + JSON.stringify(r)).join(',' + eol);
  const close = text.lastIndexOf(']'), lineStart = text.lastIndexOf('\n', close) + 1;
  const own = /^[ \t]*$/.test(text.slice(lineStart, close));   // the closing bracket on its own line
  fs.writeFileSync(file, head + eol + body + (own ? eol + text.slice(lineStart) : text.slice(close)));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const v3 = v3Stances();
  const igIds = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/tables/interest_groups.json'), 'utf8')).rows.map((r) => r.id);
  for (const file of ['data/tables/laws.json', 'maps/testmodel/laws.json']) {
    const full = path.join(ROOT, file), rows = JSON.parse(fs.readFileSync(full, 'utf8')).rows;
    for (const row of securityLaws) {
      const i = rows.findIndex(r => r.id === row.id);
      rows[i < 0 ? rows.length : i] = { ...row };
    }
    const changes = apply(rows, igIds, v3);
    console.log(`${file}: ${changes.length} stances change`);
    if (file.startsWith('data')) for (const [r, g, a, b] of changes) if (a !== undefined) console.log(`  ${r} ${g}: ${a} -> ${b}`);
    if (WRITE) rewrite(full, rows);
  }
}
