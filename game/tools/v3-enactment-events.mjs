// Extract every event Victoria 3 can fire during a law enactment, from its own game files (read-only):
// the law on_actions (00_code_on_actions.txt: started, checkpoint success / advance / debate / stall, pass, fail, ended)
// and the on_actions they chain to, each event's trigger, options and effects, enactment and other modifiers resolved
// to their values (common/static_modifiers, common/modifiers), English text from localization/english.
//
//   node tools/v3-enactment-events.mjs [out.md] [out.json]
//   defaults: ../../design/tables/v3_enactment_events.md and .json (lon/design/tables)

import fs from 'node:fs';
import path from 'node:path';

const V3 = process.env.V3_GAME ?? 'C:/Program Files (x86)/Steam/steamapps/common/Victoria 3/game';
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const OUT_MD = process.argv[2] ?? path.resolve(here, '../../../design/tables/v3_enactment_events.md');
const OUT_JSON = process.argv[3] ?? OUT_MD.replace(/\.md$/, '.json');
const LAW_ACTIONS = ['on_law_enactment_started', 'on_law_checkpoint_success', 'on_law_checkpoint_advance', 'on_law_checkpoint_debate',
  'on_law_checkpoint_stall', 'on_law_enactment_pass', 'on_law_enactment_fail', 'on_law_enactment_ended'];

// ---------------------------------------------------------------- Paradox script parser
function tokenize(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '#') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (/\s/.test(c) || c === '\uFEFF') { i++; continue; }
    if (c === '{' || c === '}') { out.push(c); i++; continue; }
    if (c === '"') { let j = i + 1; while (j < src.length && src[j] !== '"') j++; out.push(src.slice(i, j + 1)); i = j + 1; continue; }
    const op = src.slice(i).match(/^(\?=|<=|>=|!=|==|=|<|>)/);
    if (op) { out.push({ op: op[1] }); i += op[1].length; continue; }
    let j = i;
    while (j < src.length && !/[\s{}=<>#"!?]/.test(src[j])) j++;
    if (j === i) j = i + 1;
    out.push(src.slice(i, j)); i = j;
  }
  return out;
}
function parse(tokens) {
  let i = 0;
  const block = () => {
    const items = [];
    while (i < tokens.length && tokens[i] !== '}') {
      let t = tokens[i++];
      if (t === '{') { items.push({ k: null, v: block() }); i++; continue; }
      if (typeof t === 'object') continue;
      if (typeof tokens[i] === 'object') {
        const op = tokens[i++].op, v = tokens[i] === '{' ? (i++, block()) : tokens[i++];
        if (Array.isArray(v)) i++;   // the closing brace
        items.push({ k: t, op, v });
      } else items.push({ k: null, v: t });
    }
    return items;
  };
  return block();
}
const parseFile = (f) => parse(tokenize(fs.readFileSync(f, 'utf8')));
const get = (b, k) => b?.find?.((x) => x.k === k)?.v;
const all = (b, k) => (b ?? []).filter((x) => x.k === k).map((x) => x.v);
const unq = (s) => (typeof s === 'string' ? s.replace(/^"|"$/g, '') : s);
function flat(b, depth = 0) {   // compact one-line script
  if (!Array.isArray(b)) return unq(String(b));
  return b.map((x) => (x.k == null ? flat(x.v, depth + 1) : `${x.k} ${x.op} ${Array.isArray(x.v) ? `{ ${flat(x.v, depth + 1)} }` : unq(x.v)}`)).join(' ');
}
const walk = (dir, ext) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name), ext) : d.name.endsWith(ext) ? [path.join(dir, d.name)] : []));

// ---------------------------------------------------------------- localization (english)
const LOC = new Map();
for (const f of walk(path.join(V3, 'localization/english'), '.yml')) {
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s+([\w.\-']+):\d*\s+"(.*)"\s*(#.*)?$/);
    if (m && !LOC.has(m[1])) LOC.set(m[1], m[2]);
  }
}
const clean = (s) => s?.replace(/\[[^\]]*\]/g, '…').replace(/#\w+ ?|#!/g, '').replace(/\$[\w|]+\$/g, (x) => LOC.get(x.slice(1, -1).split('|')[0]) ?? x).replace(/@\w+!/g, '').replace(/\\n/g, ' ').replace(/\s+/g, ' ').trim();
const loc = (k) => (k == null ? null : clean(LOC.get(unq(k)) ?? null));

// ---------------------------------------------------------------- modifiers (static + timed)
const MODS = new Map();
for (const dir of ['common/static_modifiers', 'common/modifiers']) {
  const d = path.join(V3, dir);
  if (!fs.existsSync(d)) continue;
  for (const f of walk(d, '.txt')) for (const x of parseFile(f)) if (x.k && Array.isArray(x.v)) {
    MODS.set(x.k, Object.fromEntries(x.v.filter((y) => y.k && y.k !== 'icon' && !Array.isArray(y.v)).map((y) => [y.k, Number(unq(y.v)) || unq(y.v)])));
  }
}
const modText = (name, mult = 1) => {
  const m = MODS.get(name);
  if (!m) return `${loc(name) ?? name}`;
  const parts = Object.entries(m).map(([k, v]) => `${k} ${typeof v === 'number' ? +(v * mult).toFixed(4) : v}`);
  return `${loc(name) ?? name} [${parts.join(', ')}]`;
};

// ---------------------------------------------------------------- script values (modifier durations: short_modifier_time = 913 days)
const SV = new Map();
for (const f of walk(path.join(V3, 'common/script_values'), '.txt')) for (const x of parseFile(f)) if (x.k && !Array.isArray(x.v) && /^-?[\d.]+$/.test(unq(x.v))) SV.set(x.k, Number(unq(x.v)));
const dur = (v) => { const u = unq(v); return SV.has(u) ? `${SV.get(u)}` : u; };

// ---------------------------------------------------------------- events index
const EVENTS = new Map();
for (const f of walk(path.join(V3, 'events'), '.txt')) {
  for (const x of parseFile(f)) if (x.k && /^[\w]+\.\d+$/.test(x.k) && Array.isArray(x.v)) EVENTS.set(x.k, { id: x.k, file: path.relative(V3, f).replace(/\\/g, '/'), b: x.v });
}

// ---------------------------------------------------------------- on_actions
const OA = new Map();
for (const f of walk(path.join(V3, 'common/on_actions'), '.txt')) for (const x of parseFile(f)) if (x.k && Array.isArray(x.v)) {
  const prev = OA.get(x.k) ?? [];
  OA.set(x.k, [...prev, x.v]);   // the same on_action may be extended in several files
}
function actionEvents(name, seen = new Set()) {
  if (seen.has(name)) return [];
  seen.add(name);
  const out = [];
  for (const b of OA.get(name) ?? []) {
    for (const re of all(b, 'random_events')) for (const y of re) if (y.k && /^\d+$/.test(y.k)) out.push({ id: unq(y.v), weight: Number(y.k), via: name, random: true });
    for (const ev of all(b, 'events')) for (const y of ev) if (y.k == null) out.push({ id: unq(y.v), weight: null, via: name, random: false });
    const fx = flat(get(b, 'effect') ?? []);
    for (const m of fx.matchAll(/trigger_event = \{ id = ([\w.]+)/g)) out.push({ id: m[1], weight: null, via: `${name} (effect)`, random: false });
    for (const oa of all(b, 'on_actions')) for (const y of oa) if (y.k == null) out.push(...actionEvents(unq(y.v), seen));
  }
  return out;
}

// ---------------------------------------------------------------- effect summary
function effects(b, out = []) {
  for (const x of b ?? []) {
    if (!x.k) continue;
    if (x.k === 'add_enactment_modifier') out.push(`enactment: ${modText(unq(get(x.v, 'name')), Number(unq(get(x.v, 'multiplier') ?? 1)))}`);
    else if (x.k === 'add_enactment_phase') out.push(`enactment phase ${unq(x.v)}`);
    else if (x.k === 'add_enactment_setback') out.push(`enactment setback ${unq(x.v)}`);
    else if (x.k === 'add_modifier' && Array.isArray(x.v)) out.push(`modifier: ${modText(unq(get(x.v, 'name')), Number(unq(get(x.v, 'multiplier') ?? 1)))}${get(x.v, 'months') || get(x.v, 'days') || get(x.v, 'years') ? ` for ${dur(get(x.v, 'months') ?? get(x.v, 'days') ?? get(x.v, 'years'))} ${get(x.v, 'months') ? 'months' : get(x.v, 'days') ? 'days' : 'years'}` : ''}`);
    else if (x.k === 'add_radicals' || x.k === 'add_loyalists') out.push(`${x.k} ${flat(x.v)}`);
    else if (/^(ig|ig_type|c|s):/.test(x.k) || /^(every|random|any)_|^(if|else_if|else|scope)/.test(x.k) || x.k.startsWith('scope:')) {
      const inner = effects(Array.isArray(x.v) ? x.v : [], []);
      if (inner.length) out.push(`${x.k.replace(/^ig:ig_/, '')}: ${inner.join('; ')}`);
    } else if (['cancel_enactment', 'change_law', 'activate_law', 'set_variable', 'trigger_event', 'add_journal_entry', 'add_treasury', 'change_relations', 'create_character', 'kill_character', 'add_ideology', 'remove_ideology', 'set_ig_trait', 'add_ig_to_government', 'remove_ig_from_government'].includes(x.k)) {
      out.push(`${x.k} ${Array.isArray(x.v) ? `{ ${flat(x.v).slice(0, 120)} }` : unq(x.v)}`);
    }
  }
  return out;
}
const lawsIn = (b) => [...new Set([...flat(b ?? []).matchAll(/(is_enacting_law|has_law|currently_enacting_law|NOT = \{ has_law) = law_type:(\w+)/g)].map((m) => `${m[1].startsWith('NOT') ? '¬has' : m[1] === 'has_law' ? 'has' : 'enacting'} ${loc(m[2]) ?? m[2]}`))];

// ---------------------------------------------------------------- collect
const rows = [], byEvent = new Map();
for (const a of LAW_ACTIONS) for (const e of actionEvents(a)) {
  const key = e.id;
  if (!byEvent.has(key)) byEvent.set(key, { id: key, when: [] });
  byEvent.get(key).when.push(`${e.via.replace('on_law_', '')}${e.weight != null ? ` ×${e.weight}` : ''}`);
}
for (const [id, r] of byEvent) {
  const ev = EVENTS.get(id);
  if (!ev) { rows.push({ ...r, missing: true }); continue; }
  const b = ev.b, trig = get(b, 'trigger');
  rows.push({ ...r, file: ev.file, title: loc(get(b, 'title')) ?? unq(get(b, 'title')), category: unq(get(b, 'category')) ?? null,
    hidden: unq(get(b, 'hidden')) === 'yes', laws: lawsIn(trig), trigger: flat(trig ?? []).slice(0, 400),
    immediate: effects(get(b, 'immediate')),
    options: all(b, 'option').map((o) => ({ name: loc(get(o, 'name')) ?? unq(get(o, 'name')), effects: effects(o), ai: get(o, 'ai_chance') ? flat(get(o, 'ai_chance')).slice(0, 80) : null })) });
}
const ORDER = ['enactment_started', 'checkpoint_success', 'checkpoint_advance', 'checkpoint_debate', 'checkpoint_stall', 'enactment_pass', 'enactment_fail', 'enactment_ended'];
const rank = (r) => Math.min(...r.when.map((w) => { const i = ORDER.findIndex((o) => w.startsWith(o)); return i < 0 ? 99 : i; }));
rows.sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id, 'en', { numeric: true }));

// ---------------------------------------------------------------- write
fs.writeFileSync(OUT_JSON, JSON.stringify({ source: V3, actions: LAW_ACTIONS, events: rows }, null, 1));
const md = ['# Victoria 3: events during law enactment', '',
  `Extracted by \`lon/v2/game/tools/v3-enactment-events.mjs\` from the game files (\`common/on_actions/00_code_on_actions.txt\`, \`events/\`, \`common/static_modifiers\`, \`localization/english\`). Re-run it after a game patch; do not edit by hand. ${rows.length} events.`, '',
  'When: the on_action that fires it and its weight in that random list (one event is drawn from the events whose trigger holds). Laws: the law conditions in its trigger. Effects: enactment modifiers with their values (`country_law_enactment_success_add` adds to the pass chance, `..._stall_add` / `_stall_mult` to the stall chance, `..._speed_mult` to the checkpoint time).', ''];
let cur = null;
for (const r of rows) {
  const sec = ORDER[rank(r)] ?? 'other';
  if (sec !== cur) { md.push(`## ${sec.replace(/_/g, ' ')}`, ''); cur = sec; }
  if (r.missing) { md.push(`### ${r.id} (not found in events/)`, `- When: ${r.when.join('; ')}`, ''); continue; }
  md.push(`### ${r.id}: ${r.title ?? '(no title)'}${r.hidden ? ' (hidden)' : ''}`, `- When: ${r.when.join('; ')} · \`${r.file}\``);
  if (r.laws.length) md.push(`- Laws: ${r.laws.join('; ')}`);
  md.push(`- Trigger: \`${r.trigger || '—'}\``);
  if (r.immediate.length) md.push(`- Immediate: ${r.immediate.join('; ')}`);
  for (const o of r.options) md.push(`- Option "${o.name}": ${o.effects.length ? o.effects.join('; ') : 'no listed effect'}`);
  md.push('');
}
fs.writeFileSync(OUT_MD, md.join('\n'));
console.log(`${rows.length} events (${rows.filter((r) => r.missing).length} not found) -> ${OUT_MD}`);
