#!/usr/bin/env node
// Re-runnable converter: design Markdown tables -> JSON data tables.
//
//   node tools/md2json.js [--design <dir>] [--out <dir>] [--map-out <dir>] [--quiet] [--force | --check]
//
// A content table whose JSON on disk differs from what this converter would generate was edited by hand (the JSON is then
// the source of truth): it is skipped with a message, never overwritten, unless --force. --check lists the tables that
// differ and writes nothing.
//
// Reads  lon/design/tables/*.md (never writes there).
// Writes game/data/tables/<name>.json + manifest.json   (content tables)
//        game/data/aurelith/<name>.json + manifest.json  (the full map: nations, states, legs, sea_zones, sea_legs, rivers,
//        seedBuildings, seedMoney; specs/P8-map-start.md s.4). map.md is read here (convertMap) and finished by
//        tools/map-convert.js with map_edits.md (the only hand edits) and data/aurelith/geometry.json (tools/map-export.js).
// Best effort: each table's main grid is read; every row it cannot read is listed with file:line and the reason.
// The same input always gives byte-identical output. Exit code 0 even with skipped rows (they are reported).

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { CONTENT_TABLES, MAP_TABLES } from '../tables/schemas/index.js';
import { finishMap } from './map-convert.js';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULTS = {
  design: path.resolve(GAME, '../../design/tables'),
  out: path.join(GAME, 'data/tables'),
  mapOut: path.join(GAME, 'data/aurelith'),
};
const SCHEMA_VERSION = 1;
// Hand-authored content tables: listed in the manifest, never written here (enact_events: core/politics/enactevents.js; movements: core/politics/movements.js).
const HAND_TABLES = ['enact_events', 'movements'];

// ---------------------------------------------------------------- Markdown reading

/** Split a Markdown file into tables (with their heading path) and text paragraphs. */
export function parseMarkdown(text, file) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const headings = [];
  const blocks = [];
  let table = null;
  let para = null;
  const flushPara = () => { if (para) { blocks.push(para); para = null; } };
  lines.forEach((raw, i) => {
    const line = raw.trimEnd();
    const n = i + 1;
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      table = null; flushPara();
      const level = h[1].length;
      while (headings.length && headings[headings.length - 1].level >= level) headings.pop();
      headings.push({ level, text: h[2].trim(), line: n });
      blocks.push({ type: 'heading', level, text: h[2].trim(), line: n, file });
      return;
    }
    if (/^\s*\|/.test(line)) {
      flushPara();
      const cells = splitRow(line);
      if (!table) {
        table = { type: 'table', file, line: n, headings: headings.map((x) => x.text), header: cells, rows: [] };
        blocks.push(table);
      } else if (cells.every((c) => /^:?-{2,}:?$/.test(c) || c === '')) {
        // separator row
      } else {
        table.rows.push({ cells, line: n });
      }
      return;
    }
    table = null;
    if (!line.trim()) { flushPara(); return; }
    if (!para) para = { type: 'para', file, line: n, headings: headings.map((x) => x.text), text: line.trim() };
    else para.text += ' ' + line.trim();
  });
  flushPara();
  return blocks;
}

export function splitRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

// ---------------------------------------------------------------- small parsers

export const clean = (s) => String(s ?? '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
const plain = (s) => clean(s).replace(/`/g, '');
const isEmpty = (s) => { const c = clean(s); return !c || /^[—–-]+$/.test(c); };
const textOrNull = (s) => (isEmpty(s) ? null : clean(s));
export const slug = (s) => plain(s).toLowerCase().replace(/['’]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

/** First number in a cell: handles £, %, thousands commas and the Unicode minus. */
export function num(s) {
  const m = /-?\d+(?:\.\d+)?/.exec(String(s ?? '').replace(/[−–]/g, '-').replace(/(\d),(?=\d{3}\b)/g, '$1'));
  return m ? Number(m[0]) : null;
}

export const TECH_RE = /\b[PTS]-(?:[A-Z]{2})?\d+\b/g;
export const techIds = (s) => [...new Set(String(s ?? '').match(TECH_RE) || [])];

/** Split on commas that are not inside brackets. */
function splitTop(s, sep = ',') {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of String(s)) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    if (ch === sep && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

/**
 * "fertilizer 2, machinery 0.6" or "60 timber, 12 tools" -> [{good, qty}]. `bad` collects parts it cannot read.
 * Names stay as written (lower case, spaces -> _), so an unknown good reaches the checker as a dangling id.
 */
export function qtyList(s, bad) {
  if (isEmpty(s)) return [];
  const out = [];
  for (let part of splitTop(plain(s))) {
    part = part.split(';')[0].replace(/\([^)]*\)/g, '').replace(/^and\s+/, '').trim();
    if (!part) continue;
    let m = /^([a-z][a-z _-]*?)\s+(\d+(?:\.\d+)?)$/i.exec(part);
    if (m) { out.push({ good: slug(m[1]), qty: Number(m[2]) }); continue; }
    m = /^(\d+(?:\.\d+)?)\s+([a-z][a-z _-]*)$/i.exec(part);
    if (m) { out.push({ good: slug(m[2]), qty: Number(m[1]) }); continue; }
    bad.push(`cannot read "${part}" as a good and an amount`);
  }
  return out;
}

const PROF_CODES = { Co: 'cottagers', Fa: 'hands', Sv: 'servants', Ha: 'hands', Fm: 'farmers', Op: 'operatives', Me: 'mechanics',
  Bk: 'bookkeepers', Bu: 'bureaucrats', Mr: 'merchants', Pf: 'professionals', Pr: 'proprietors', Ge: 'gentry', Cl: 'clergymen', Of: 'officers' };

/** "9 Fa, 0.5 Bk" -> [{profession, qty}]. Unknown codes are kept as written (the checker flags them). */
export function staffList(s, bad) {
  if (isEmpty(s)) return [];
  const out = [];
  for (let part of splitTop(plain(s))) {
    part = part.replace(/\([^)]*\)/g, '').trim();
    const m = /^(\d+(?:\.\d+)?)\s+([A-Za-z]{2})$/.exec(part);
    if (!m) { bad.push(`cannot read staff "${part}"`); continue; }
    out.push({ profession: PROF_CODES[m[2]] || m[2], qty: Number(m[1]) });
  }
  return out;
}

// ---------------------------------------------------------------- helpers per table

class Sink {
  constructor() { this.problems = []; }
  skip(block, row, reason) {
    this.problems.push({ where: `${block.file}:${row ? row.line : block.line}`, reason, text: row ? row.cells.join(' | ').slice(0, 140) : '' });
  }
  note(where, reason) { this.problems.push({ where, reason, text: '' }); }
}

const col = (header, ...names) => {
  const h = header.map((x) => plain(x).toLowerCase());
  for (const n of names) { const i = h.indexOf(n.toLowerCase()); if (i >= 0) return i; }
  for (const n of names) { const i = h.findIndex((x) => x.startsWith(n.toLowerCase())); if (i >= 0) return i; }
  return -1;
};
const tablesIn = (blocks, pred) => blocks.filter((b) => b.type === 'table' && pred(b));
const headIs = (b, first) => plain(b.header[0]).toLowerCase() === first.toLowerCase();
const src = (block, row) => `${block.file}:${row ? row.line : block.line}`;
const sectionTitle = (b) => (b.headings[b.headings.length - 1] || '').replace(/^\d+(\.\d+)*\.?\s*/, '');

// ---------------------------------------------------------------- goods.md: goods, services, needs

const GOOD_CATEGORY = { 'staple': 'staple', 'raw': 'raw', 'energy': 'energy', 'industrial': 'industrial', 'consumer': 'consumer', 'luxury': 'luxury' };

function convertGoods(doc, sink) {
  const goods = [];
  for (const b of tablesIn(doc, (b) => headIs(b, '#') || headIs(b, 'id'))) {
    const sec = sectionTitle(b).toLowerCase();
    const cat = Object.keys(GOOD_CATEGORY).find((k) => sec.startsWith(k));
    const military = sec.startsWith('military');
    if (!cat && !military) continue;
    const H = b.header;
    const c = { id: col(H, 'id'), name: col(H, 'name'), base: col(H, 'base'), need: col(H, 'need'), era: col(H, 'era'),
      subs: col(H, 'substitutes'), bulk: col(H, 'bulk'), icon: col(H, 'icon'), colour: col(H, 'own colour'), buyers: col(H, 'main buyers', 'also bought', 'main buildings') };
    for (const r of b.rows) {
      const x = r.cells;
      const id = plain(x[c.id]);
      if (!/^[a-z][a-z0-9_]*$/.test(id)) { sink.skip(b, r, `goods: no valid id in "${x[c.id]}"`); continue; }
      const bulkCell = plain(x[c.bulk]);
      const [bulkPart, spoilPart] = bulkCell.split('·').map((t) => t.trim());
      const local = /^local/i.test(bulkPart);
      const row = {
        id, name: plain(x[c.name]), category: military ? 'military' : GOOD_CATEGORY[cat], source: src(b, r),
        basePrice: military ? null : num(x[c.base]),
        bulk: local || /sails itself/i.test(bulkPart) ? null : num(bulkPart),
        local, spoil: spoilPart || null,
      };
      if (c.need >= 0) row.need = textOrNull(x[c.need]);
      if (c.buyers >= 0) row.buyers = textOrNull(x[c.buyers]);
      if (c.era >= 0) { row.era = textOrNull(x[c.era]); row.eraTechs = techIds(x[c.era]); }
      if (c.subs >= 0) row.substitutes = textOrNull(x[c.subs]);
      row.icon = plain(x[c.icon]);
      if (c.colour >= 0) row.colour = textOrNull(x[c.colour]);
      if (military) { row.counted = false; row.inputs = textOrNull(x[col(H, 'likely inputs')]); }
      if (row.basePrice === null && !military) sink.skip(b, r, `goods ${id}: base price "${x[c.base]}" is not a number (kept, checker will flag)`);
      goods.push(row);
    }
  }
  return goods;
}

function convertServices(doc, sink) {
  const out = [];
  for (const b of tablesIn(doc, (b) => headIs(b, '#') && sectionTitle(b).toLowerCase().startsWith('services'))) {
    const H = b.header;
    const c = { id: col(H, 'id'), name: col(H, 'name'), base: col(H, 'base'), made: col(H, 'made by'), bought: col(H, 'bought by'),
      era: col(H, 'era'), subs: col(H, 'substitutes'), icon: col(H, 'icon'), colour: col(H, 'own colour') };
    for (const r of b.rows) {
      const x = r.cells;
      const id = plain(x[c.id]);
      if (!/^[a-z][a-z0-9_]*$/.test(id)) { sink.skip(b, r, `services: no valid id in "${x[c.id]}"`); continue; }
      const price = num(x[c.base]);
      out.push({
        id, name: plain(x[c.name]), source: src(b, r), basePrice: price,
        priceNote: price === null ? plain(x[c.base]) : undefined,
        madeBy: textOrNull(x[c.made]), boughtBy: textOrNull(x[c.bought]),
        era: textOrNull(x[c.era]), eraTechs: techIds(x[c.era]), substitutes: textOrNull(x[c.subs]),
        icon: plain(x[c.icon]), colour: textOrNull(x[c.colour]),
      });
    }
  }
  return out;
}

/** Build a name -> id resolver over goods and services (ids, names, a few plain variants). */
function goodResolver(goods, services) {
  const map = new Map();
  const add = (k, id) => { const s = slug(k); if (s && !map.has(s)) map.set(s, id); };
  for (const g of [...goods, ...services]) {
    add(g.id, g.id); add(g.name, g.id);
    if (g.name.endsWith('s')) add(g.name.slice(0, -1), g.id); else add(g.name + 's', g.id);
  }
  // Spellings used in the design prose.
  for (const [k, v] of [['fertiliser', 'fertilizer'], ['iron ore', 'iron'], ['lamp oil', 'lampoil'], ['town gas', 'towngas'], ['canned food', 'canned'],
    ['fine furniture', 'finefurniture'], ['beer and spirits', 'liquor'], ['motorcars', 'autos'], ['electric appliances', 'appliances'],
    ['ready-made clothes', 'clothes'], ['rail freight', 'railfreight'], ['domestic service', 'service'], ['crude oil', 'oil']]) add(k, v);
  // "Iron ore (iron)": try the whole name, then the bracketed id, then the name without brackets.
  return (name) => {
    const inner = /\(([^)]*)\)/.exec(name);
    const bare = String(name).replace(/\([^)]*\)/g, '').trim();
    return map.get(slug(name)) ?? (inner && map.get(slug(inner[1].replace(/^as\s+/, '')))) ?? map.get(slug(bare)) ?? slug(bare);
  };
}

/** Need-group entries that name several goods in one phrase (goods.md s.3). */
const NEED_ALIASES = Object.freeze({ gold_and_silver_plate: ['gold', 'silver'] });

function convertNeeds(goodsDoc, profDoc, resolve, sink, known = new Set()) {
  const out = [];
  const t = tablesIn(goodsDoc, (b) => headIs(b, 'need group (level)'))[0];
  if (!t) { sink.note('goods.md', 'needs: table "Need group (level)" not found'); return out; }
  for (const r of t.rows) {
    const [groupCell, goodsCell, whoCell] = r.cells;
    const m = /^(.*?)\s*\(N(\d)\)$/.exec(plain(groupCell));
    if (!m) { sink.skip(t, r, `needs: cannot read group and level from "${groupCell}"`); continue; }
    const goods = [], stateProvided = [];
    for (let part of plain(goodsCell).split('·').map((p) => p.trim()).filter(Boolean)) {
      // "[min–max]": the good's min and max supply share (Victoria 3 pop_needs min/max_supply_share); absent = 0–1.
      const band = /\[\s*(\d+(?:\.\d+)?)\s*[–-]\s*(\d+(?:\.\d+)?)\s*\]/.exec(part);
      const shares = { max: band ? Number(band[2]) : 1, min: band ? Number(band[1]) : 0 };
      part = part.replace(/\[[^\]]*\]/g, '').trim();
      const inner = /\(([^)]*)\)/.exec(part)?.[1] ?? '';
      part = part.replace(/\([^)]*\)/g, '').trim();
      const w = /^(.*?)\s+(\d+(?:\.\d+)?)$/.exec(part);
      const name = w ? w[1] : part, weight = w ? Number(w[2]) : null;
      const id = resolve(name);
      if (known.has(id)) { goods.push({ good: id, weight, ...shares }); continue; }
      // "gold and silver plate": goods.md s.1 files luxury plate under the gold and silver goods (rows 13-14).
      const alias = NEED_ALIASES[slug(name)];
      if (alias) { for (const g of alias) goods.push({ good: g, weight, ...shares }); continue; }
      // "travel fares (haulage, rail freight, shipping)": the bracket lists the goods or services that fill it.
      const list = inner.split(',').map((x) => resolve(x.trim())).filter(Boolean);
      if (list.length > 1 && list.every((x) => known.has(x))) { for (const g of list) goods.push({ good: g, weight, ...shares }); continue; }
      // "schooling and medicine (state-provided for now)": not goods (goods.md s.2 note); kept as a label only.
      if (/state[- ]provided/i.test(inner)) { stateProvided.push(name); continue; }
      goods.push({ good: id, weight, ...shares }); // unknown: the checker reports it as a dangling id
    }
    const row = { id: slug(m[1]), name: m[1], level: Number(m[2]), source: src(t, r), goods, who: textOrNull(whoCell) };
    if (stateProvided.length) row.stateProvided = stateProvided;
    out.push(row);
  }
  // Basket quantities by level from professions.md s.3.
  const basket = tablesIn(profDoc, (b) => headIs(b, 'need group') && col(b.header, 'subsistence') >= 0)[0];
  if (!basket) { sink.note('professions.md', 'needs: basket table (Subsistence / Basic / Comfortable / Prosperous) not found'); return out; }
  const H = basket.header;
  const levels = ['subsistence', 'basic', 'comfortable', 'prosperous'].map((k) => [k, col(H, k)]);
  for (const r of basket.rows) {
    const name = plain(r.cells[0]).replace(/\(.*\)/, '').trim();
    if (/^cost at/i.test(name)) continue; // summary rows under the basket grid
    // "Domestic service: by profession (s.4)": quantities live per profession, not in this grid.
    if (levels.every(([, i]) => isEmpty(r.cells[i]) || /by profession/i.test(plain(r.cells[i])))) continue;
    const need = out.find((n) => slug(n.name) === slug(name) || slug(name).startsWith(n.id));
    if (!need) { sink.skip(basket, r, `needs basket: no need group in goods.md s.3 matches "${name}"`); continue; }
    need.basket = Object.fromEntries(levels.map(([k, i]) => [k, num(r.cells[i])]));
  }
  return out;
}

// ---------------------------------------------------------------- buildings.md: buildings, methods

function convertBuildings(doc, sink) {
  const buildings = [];
  const methods = [];
  let group = null;
  let current = null;
  for (let i = 0; i < doc.length; i++) {
    const b = doc[i];
    if (b.type === 'heading' && b.level === 3) { group = b.text.replace(/^\d+\.\s*/, ''); current = null; continue; }
    if (b.type === 'heading' && b.level === 4) {
      const m = /^(.*?)\s*\(`([a-z0-9_]+)`[^)]*\)\s*$/.exec(b.text);
      if (!m) { current = null; sink.note(`${b.file}:${b.line}`, `buildings: heading "${b.text}" has no (\`id\`)`); continue; }
      current = { id: m[2], name: m[1].trim(), group, public: false, source: `${b.file}:${b.line}` };
      buildings.push(current);
      continue;
    }
    if (b.type === 'para' && current && /^Unlock:/.test(b.text)) {
      parseBuildingLine(current, b, sink);
      continue;
    }
    if (b.type === 'table' && headIs(b, 'method') && current) {
      const H = b.header;
      const c = { name: col(H, 'method'), needs: col(H, 'needs'), inp: col(H, 'inputs'), out: col(H, 'outputs'), staff: col(H, 'staff'), profit: col(H, 'profit') };
      b.rows.forEach((r, k) => {
        const x = r.cells;
        const bad = [];
        const needsText = plain(x[c.needs]);
        const name = plain(x[c.name]);
        const profitCell = plain(x[c.profit]);
        const ret = /\((-?[\d.]+)%\)/.exec(profitCell.replace(/[−–]/g, '-'));
        const m = {
          id: `${current.id}.${slug(name)}`, name, building: current.id, order: k + 1, source: src(b, r),
          needs: techIds(needsText.split(';')[0]), needsText,
          start: /^start\b/i.test(needsText), openTech: /^open:/i.test(needsText),
          inputs: qtyList(x[c.inp], bad), outputs: qtyList(x[c.out], bad), staff: staffList(x[c.staff], bad),
          profit: num(profitCell.replace(/\(.*\)/, '')), return: ret ? Number(ret[1]) / 100 : null,
        };
        for (const p of bad) sink.skip(b, r, `methods ${m.id}: ${p}`);
        methods.push(m);
      });
      current = null; // one method table per building
      continue;
    }
    if (b.type === 'table' && headIs(b, 'building')) convertPublicBuildings(b, buildings, sink);
  }
  return { buildings, methods };
}

function parseBuildingLine(bld, para, sink) {
  const t = plain(para.text);
  const where = `${para.file}:${para.line}`;
  const part = (label, next) => {
    const re = new RegExp(`${label}:\\s*(.*?)\\.\\s*(?:${next.join('|')}):`);
    const m = re.exec(t);
    return m ? m[1].trim() : null;
  };
  const unlock = part('Unlock', ['Limit']);
  const limit = part('Limit', ['Build']);
  bld.unlock = unlock;
  bld.unlockTechs = techIds(unlock);
  bld.start = /^start\b/i.test(unlock || '');
  bld.limit = limit;
  const bm = /Build:\s*(\d+(?:\.\d+)?)\s*crew-weeks\s*\+\s*(.*?)\s*\(about £([\d,.]+);\s*(\d+)\s*months\)/.exec(t);
  if (bm) {
    const bad = [];
    bld.build = { crewWeeks: Number(bm[1]), materials: qtyList(bm[2], bad), cost: num(bm[3]), months: Number(bm[4]) };
    for (const p of bad) sink.note(where, `buildings ${bld.id} build bill: ${p}`);
  } else sink.note(where, `buildings ${bld.id}: cannot read the "Build:" part`);
}

function convertPublicBuildings(b, buildings, sink) {
  const H = b.header;
  const c = { name: col(H, 'building'), unlock: col(H, 'unlock'), staff: col(H, 'staff'), mat: col(H, 'materials'), build: col(H, 'build'), does: col(H, 'what one level'), max: col(H, 'max') };
  for (const r of b.rows) {
    const x = r.cells;
    const bad = [];
    const name = plain(x[c.name]).replace(/\s*\(new\)$/i, '');
    const unlock = plain(x[c.unlock]);
    const buildCell = plain(x[c.build]);
    const bm = /^(\d+(?:\.\d+)?)\s*(?:cw|crew-weeks)\s*\+\s*(.*?)\s*\(about £([\d,.]+)\)/.exec(buildCell);
    const row = {
      id: slug(name), name, group: 'Public and state buildings', public: true, source: src(b, r),
      unlock, unlockTechs: techIds(unlock), start: /^start\b/i.test(unlock),
      staff: staffList(x[c.staff], bad), materials: qtyList(x[c.mat], bad),
      build: bm ? { crewWeeks: Number(bm[1]), materials: qtyList(bm[2], bad), cost: num(bm[3]) } : undefined,
      effect: textOrNull(x[c.does]), max: textOrNull(x[c.max]),
    };
    if (!bm) bad.push(`cannot read build bill "${buildCell}"`);
    for (const p of bad) sink.skip(b, r, `buildings ${row.id}: ${p}`);
    buildings.push(row);
  }
}

// ---------------------------------------------------------------- professions.md

function convertProfessions(doc, sink) {
  const t = tablesIn(doc, (b) => headIs(b, '#') && col(b.header, 'profession') >= 0)[0];
  if (!t) { sink.note('professions.md', 'professions: main table not found'); return []; }
  const H = t.header;
  const c = { n: 0, name: col(H, 'profession'), who: col(H, 'who they are'), edu: col(H, 'education'), wage: col(H, 'wage'), lit: col(H, 'starting literacy'), share: col(H, 'typical') };
  const codeOf = Object.fromEntries(Object.entries(PROF_CODES).map(([k, v]) => [v, k]));
  const out = [];
  for (const r of t.rows) {
    const x = r.cells;
    const name = plain(x[c.name]).replace(/\s*\(.*\)$/, '');
    const id = slug(name);
    if (!codeOf[id]) { sink.skip(t, r, `professions: "${name}" has no known two-letter code`); }
    const wageCell = plain(x[c.wage]);
    const owner = /^no wage/i.test(wageCell);
    const share = num(x[c.share]);
    out.push({
      id, name, code: codeOf[id] || null, order: num(x[c.n]), source: src(t, r),
      who: textOrNull(x[c.who]), education: textOrNull(x[c.edu]),
      wageMultiplier: owner ? null : num(wageCell), wageNote: /^[\d.]+$/.test(wageCell) ? undefined : wageCell,
      literacy: textOrNull(x[c.lit]), share1836: share === null ? null : share / 100, owner,
    });
  }
  return out;
}

// ---------------------------------------------------------------- tech_tree.md

function convertTechs(doc, sink) {
  const out = [];
  for (const b of tablesIn(doc, (b) => headIs(b, 'id') && col(b.header, 'decade') >= 0 && col(b.header, 'unlocks') >= 0)) {
    const H = b.header;
    const c = { id: col(H, 'id'), name: col(H, 'name'), dec: col(H, 'decade'), tier: col(H, 'tier'), needs: col(H, 'needs'), unl: col(H, 'unlocks'), exp: col(H, 'exp. from'), anchor: col(H, 'anchor') };
    let strand = sectionTitle(b);
    for (const r of b.rows) {
      const x = r.cells;
      const idCell = plain(x[c.id]);
      if (x.slice(1).every(isEmpty)) { strand = idCell; continue; } // strand separator row (S- table)
      const m = /^([PTS])-((?:[A-Z]{2})?\d+)\s*(★)?$/.exec(idCell);
      if (!m) { sink.skip(b, r, `techs: cannot read id "${idCell}"`); continue; }
      const tierCell = plain(x[c.tier]).split(/\s+/);
      const unlocks = clean(x[c.unl]);
      out.push({
        id: `${m[1]}-${m[2]}`, name: plain(x[c.name]), branch: m[1], strand, source: src(b, r),
        decade: num(x[c.dec]), tier: tierCell[0],
        startPool: !!m[3], needs: techIds(x[c.needs]),
        unlocks: unlocks.replace(/`/g, ''), unlockIds: [...new Set([...unlocks.matchAll(/`([a-z0-9_]+)`/g)].map((k) => k[1]))],
        expFrom: textOrNull(x[c.exp]), anchor: textOrNull(x[c.anchor]),
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------- interest_groups.md and laws.md

const IG_COLUMNS = [ // laws.md short label, interest_groups.md name
  ['Mill', 'Millmasters'], ['Sq', 'The Squires'], ['Ex', 'The Exchange'], ['Lg', 'The Leagues'], ['Gr', 'The Grange'], ['Ref', 'Reform Clubs']];
const igId = (name) => slug(name.replace(/^The\s+/i, ''));

function convertInterestGroups(doc, professions, sink) {
  const t = tablesIn(doc, (b) => headIs(b, 'group') && col(b.header, 'icon') >= 0)[0];
  if (!t) { sink.note('interest_groups.md', 'interest_groups: s.1 table not found'); return []; }
  const H = t.header;
  const c = { name: 0, icon: col(H, 'icon'), colour: col(H, 'colour'), story: col(H, 'core story'), backers: col(H, 'backed') };
  const out = [];
  for (const r of t.rows) {
    const x = r.cells;
    const name = plain(x[c.name]);
    const colourCell = clean(x[c.colour]);
    const token = /`(--[a-z0-9-]+)`/.exec(colourCell);
    const hex = /#[0-9a-f]{6}/i.exec(colourCell);
    const short = (IG_COLUMNS.find(([, n]) => igId(n) === igId(name)) || [])[0];
    if (!short) sink.skip(t, r, `interest_groups: "${name}" is not one of the six laws.md columns`);
    out.push({ id: igId(name), name, short: short || null, source: src(t, r), icon: plain(x[c.icon]),
      colourToken: token ? token[1] : null, colour: hex ? hex[0].toLowerCase() : null, story: textOrNull(x[c.story]), backers: textOrNull(x[c.backers]), leanings: {} });
  }
  // s.2 leaning table: profession rows, group columns.
  const lean = tablesIn(doc, (b) => headIs(b, 'profession') && col(b.header, 'millmasters') >= 0)[0];
  if (lean) {
    const profIds = new Set(professions.map((p) => p.id));
    for (const r of lean.rows) {
      const pid = slug(plain(r.cells[0]).replace(/\(.*\)/, ''));
      if (!profIds.has(pid)) { sink.skip(lean, r, `interest_groups leanings: "${r.cells[0]}" is not a profession`); continue; }
      for (const g of out) {
        const i = col(lean.header, g.name.replace(/^The\s+/i, ''));
        if (i < 0) continue;
        const cell = plain(r.cells[i]);
        const v = num(cell);
        g.leanings[pid] = /^[–—-]$/.test(cell) ? 0 : v; // "by assets" -> null (set by holdings)
      }
    }
  } else sink.note('interest_groups.md', 'interest_groups: s.2 leaning table not found');
  return out;
}

// Keep the legacy design tables usable without restoring retired effects.
export function currentLaws(rows) {
  return rows.map(row => row.id === 'factory_smoke.unchecked'
    ? { ...row, effects: row.effects.replace(/(?:standard of living|living standard) and disease pressure/, 'standard of living') }
    : row);
}

function convertLaws(doc, sink) {
  const out = [];
  let groupOrder = 0;
  for (const b of tablesIn(doc, (b) => headIs(b, 'step') && col(b.header, 'effects') >= 0)) {
    const heading = b.headings[b.headings.length - 1] || '';
    const gm = /^(\d+)\.\s*(.*?)(?:\s*\(.*\))?$/.exec(heading);
    if (!gm) { sink.note(`${b.file}:${b.line}`, `laws: heading "${heading}" is not "<n>. <group>"`); continue; }
    groupOrder++;
    const groupName = gm[2].trim();
    const group = slug(groupName);
    const H = b.header;
    const effects = col(H, 'effects');
    const needs = col(H, 'needs');
    const igCols = IG_COLUMNS.map(([short, name]) => [igId(name), col(H, short)]);
    b.rows.forEach((r, k) => {
      const x = r.cells;
      const stepName = (/\*\*(.*?)\*\*/.exec(x[0]) || [null, x[0]])[1].trim();
      const stances = {};
      const calculated = [];
      let bad = false;
      for (const [ig, i] of igCols) {
        const cell = plain(x[i]).replace(/[−–]/g, '-');
        const v = num(cell);
        if (i < 0 || v === null) { sink.skip(b, r, `laws ${group}: no stance for ${ig} in "${x[i]}"`); bad = true; continue; }
        stances[ig] = v;
        if (cell.includes('*')) calculated.push(ig);
      }
      const needsText = plain(x[needs]);
      out.push({
        id: `${group}.${slug(stepName)}`, name: plain(stepName), group, groupName, groupOrder, order: k + 1, source: src(b, r),
        effects: clean(x[effects]), stances, calculated, needs: techIds(needsText), needsText,
      });
      void bad;
    });
  }
  return currentLaws(out);
}

// ---------------------------------------------------------------- map.md: nations, states, legs

function convertMap(doc, archetypes, sink) {
  const nT = tablesIn(doc, (b) => headIs(b, 'id') && col(b.header, 'archetype') >= 0)[0];
  const sT = tablesIn(doc, (b) => headIs(b, 'id') && col(b.header, 'terrain') >= 0 && col(b.header, 'climate') >= 0)[0];
  const lT = tablesIn(doc, (b) => headIs(b, 'from') && col(b.header, 'leg terrain') >= 0)[0];
  const nations = [];
  const states = [];
  const legs = [];
  const archByName = new Map(archetypes.map((a) => [slug(a.name), a.id]));
  const shortName = (full) => plain(full).replace(/^.*\bof\s+/, '');

  if (sT) {
    const H = sT.header;
    const c = { id: 0, name: col(H, 'state'), nation: col(H, 'nation'), kind: col(H, 'kind'), pop: col(H, 'pop'), terr: col(H, 'terrain'), clim: col(H, 'climate'),
      fert: col(H, 'fertility'), coast: col(H, 'coast'), river: col(H, 'river'), risks: col(H, 'risks'), dep: col(H, 'deposits') };
    for (const r of sT.rows) {
      const x = r.cells;
      const nameCell = plain(x[c.name]);
      const terr = /^(.*?)\s*\(([\d.]+)\s*\/\s*([\d.]+)\)/.exec(plain(x[c.terr]));
      const coast = plain(x[c.coast]);
      const coastParts = isEmpty(coast) ? [] : coast.split(',').map((s) => s.trim());
      const river = plain(x[c.river]);
      const rv = /^(.*?)\s*\((yes|no)\)$/.exec(river);
      const risks = plain(x[c.risks]).split('/').map(Number);
      const bad = [];
      const deposits = [];
      for (const d of splitTop(plain(x[c.dep]))) {
        const m = /^([a-z]+)\s+(\d+)\/(\d+)$/.exec(d);
        if (m) deposits.push({ good: m[1], known: Number(m[2]), total: Number(m[3]) }); else bad.push(`cannot read deposit "${d}"`);
      }
      if (!terr) bad.push(`cannot read terrain "${x[c.terr]}"`);
      const nationCell = plain(x[c.nation]);
      const row = {
        id: slug(nameCell.replace('★', '')), num: num(x[c.id]), name: nameCell.replace('★', '').trim(), source: src(sT, r),
        nation: /unclaimed/i.test(nationCell) ? null : slug(nationCell), capital: nameCell.includes('★'), kind: plain(x[c.kind]),
        pop: num(x[c.pop]), terrain: terr ? terr[1] : '', roadFactor: terr ? Number(terr[2]) : null, railFactor: terr ? Number(terr[3]) : null,
        climate: plain(x[c.clim]), fertility: num(x[c.fert]),
        coast: coastParts[0] || null, harbour: num(coastParts.find((p) => /^H\d$/.test(p))) ?? 0, seaZone: coastParts[2] || null,
        river: rv ? rv[1] : null, navigable: rv ? rv[2] === 'yes' : false,
        risks: risks.length === 3 && risks.every(Number.isFinite) ? { flood: risks[0], drought: risks[1], frost: risks[2] } : undefined,
        deposits,
      };
      if (!row.risks) bad.push(`cannot read risks "${x[c.risks]}"`);
      for (const p of bad) sink.skip(sT, r, `states ${row.id}: ${p}`);
      states.push(row);
    }
  } else sink.note('map.md', 'states: s.7 table not found');

  const stateByNum = new Map(states.map((s) => [s.num, s.id]));
  const stateByName = new Map(states.map((s) => [slug(s.name), s.id]));

  if (nT) {
    const H = nT.header;
    const c = { id: 0, name: col(H, 'nation'), arch: col(H, 'archetype'), cap: col(H, 'capital'), st: col(H, 'states'), pop: col(H, 'people'), lit: col(H, 'literacy'),
      cur: col(H, 'currency'), rate: col(H, 'starting rate'), mon: col(H, 'monetary'), tre: col(H, 'starting treasury') };
    for (const r of nT.rows) {
      const x = r.cells;
      const full = plain(x[c.name]);
      const archName = plain(x[c.arch]);
      nations.push({
        id: slug(shortName(full)), num: num(x[c.id]), name: full, source: src(nT, r),
        archetype: archByName.get(slug(archName)) ?? slug(archName),
        capital: stateByName.get(slug(x[c.cap])) ?? slug(x[c.cap]),
        stateCount: num(x[c.st]), pop: num(x[c.pop]), literacy: num(x[c.lit]) / 100, currency: textOrNull(x[c.cur]),
        rate: num(x[c.rate]), monetaryStandard: textOrNull(x[c.mon]), treasury: num(x[c.tre]),
      });
    }
  } else sink.note('map.md', 'nations: s.3 table not found');

  if (lT) {
    const H = lT.header;
    const c = { from: col(H, 'from'), to: col(H, 'to'), terr: col(H, 'leg terrain'), pass: col(H, 'pass'), river: col(H, 'river') };
    for (const r of lT.rows) {
      const x = r.cells;
      const end = (cell) => { const m = /^(\d+)\s+(.*)$/.exec(plain(cell)); return m ? (stateByNum.get(Number(m[1])) ?? `state_${m[1]}`) : null; };
      const from = end(x[c.from]);
      const to = end(x[c.to]);
      if (!from || !to) { sink.skip(lT, r, `legs: cannot read "<number> <name>" in From/To`); continue; }
      const terr = /^(.*?)\s*\(([\d.]+)\s*\/\s*([\d.]+)\)/.exec(plain(x[c.terr]));
      if (!terr) sink.skip(lT, r, `legs ${from}-${to}: cannot read terrain "${x[c.terr]}" (kept with no terrain)`);
      legs.push({
        id: `${from}-${to}`, from, to, source: src(lT, r),
        terrain: terr ? terr[1] : (isEmpty(x[c.terr]) ? '' : plain(x[c.terr])), roadFactor: terr ? Number(terr[2]) : null, railFactor: terr ? Number(terr[3]) : null,
        pass: /^yes/i.test(plain(x[c.pass])), river: textOrNull(x[c.river]),
      });
    }
  } else sink.note('map.md', 'legs: s.11 table not found');
  return { nations, states, legs };
}

// ---------------------------------------------------------------- overseas.md

function convertOverseas(doc, resolve, sink) {
  const t = tablesIn(doc, (b) => isEmpty(b.header[0]) && b.header.length >= 5)[0];
  if (!t) { sink.note('overseas.md', 'overseas_regions: s.1 table not found'); return []; }
  const regions = t.header.slice(1).map((h) => {
    const name = plain(h);
    return { id: slug(name.replace(/^The\s+/i, '')), name, source: src(t, null), sailWeeks: {}, trade: [] };
  });
  const FIELD = { 'icon': 'icon', 'what it is': 'about', 'sells to aurelith': 'sells', 'buys from aurelith': 'buys', 'purse metal': 'purseMetal',
    'sends people': 'sendsPeople', 'takes people': 'takesPeople', 'its own crises': 'crises' };
  for (const r of t.rows) {
    const label = plain(r.cells[0]).toLowerCase();
    const key = Object.keys(FIELD).find((k) => label.startsWith(k));
    if (!key) { sink.skip(t, r, `overseas_regions: unknown row "${r.cells[0]}"`); continue; }
    regions.forEach((g, i) => { g[FIELD[key]] = textOrNull(r.cells[i + 1]); });
  }
  // s.2 sail weeks: sea zone rows, region columns (Jade Coast has a before / after canal pair).
  const legsT = tablesIn(doc, (b) => headIs(b, 'from sea zone'))[0];
  if (legsT) {
    for (const r of legsT.rows) {
      const zone = slug(plain(r.cells[0]).replace(/\s*\([^)]*\)\s*$/, '')); // sea_zones id (P8-map s.8.2): 'Sunset Sea (W)' -> sunset_sea
      legsT.header.slice(1).forEach((h, i) => {
        const hn = plain(h);
        const g = regions.find((x) => slug(hn).startsWith(x.id) || slug(hn).startsWith(slug(x.name)));
        if (!g) return;
        const key = /after canal/i.test(hn) ? `${zone}_after_canal` : zone;
        g.sailWeeks[key] = num(r.cells[i + 1]);
      });
    }
  } else sink.note('overseas.md', 'overseas_regions: s.2 sail-week table not found');
  // s.3 per-region trade lists.
  for (const b of tablesIn(doc, (b) => headIs(b, 'good') && col(b.header, 'buys or sells') >= 0)) {
    const title = sectionTitle(b);
    const g = regions.find((x) => slug(title).includes(x.id));
    if (!g) { sink.note(`${b.file}:${b.line}`, `overseas_regions: trade table under "${title}" matches no region`); continue; }
    const H = b.header;
    const c = { good: 0, side: col(H, 'buys or sells'), price: col(H, '1836 ref'), vol: col(H, 'normal volume'), trend: col(H, '1836 →') };
    for (const r of b.rows) {
      const x = r.cells;
      const side = plain(x[c.side]).toLowerCase();
      const sideWord = side.split(/\s/)[0];
      if (sideWord !== 'buys' && sideWord !== 'sells') { sink.skip(b, r, `overseas_regions ${g.id}: "Buys or sells" is "${x[c.side]}"`); continue; }
      // One row may name several goods ("Grain, fish"): one trade line each, same terms.
      for (const name of splitTop(plain(x[c.good]))) {
        g.trade.push({ good: resolve(name), side: sideWord, sideNote: side === sideWord ? undefined : side, refPrice: num(x[c.price]), volume: textOrNull(x[c.vol]), trend: textOrNull(x[c.trend]) });
      }
    }
  }
  return regions;
}

// ---------------------------------------------------------------- events.md

export function currentEvents(rows) {
  return rows.filter(row => !['D01', 'D02', 'D03', 'D05'].includes(row.id)).map(row => {
    if (row.id === 'D04') return { ...row, category: 'Cities', choices: row.choices.replace('; disease pressure up', '') };
    if (row.id === 'D06') return { ...row, category: 'Cities', choices: row.choices.replace('consumption deaths up, ', '') };
    if (row.id === 'G02') return { ...row, choices: row.choices.replace(', disease pressure +20', '') };
    return row;
  });
}

function convertEvents(doc, sink) {
  const out = [];
  for (const b of tablesIn(doc, (b) => headIs(b, 'id') && col(b.header, 'trigger') >= 0)) {
    const category = sectionTitle(b).replace(/\s*\(.*\)$/, '');
    const H = b.header;
    const c = { id: 0, name: col(H, 'name'), trig: col(H, 'trigger'), ch: col(H, 'choices'), tg: col(H, 'targets') };
    for (const r of b.rows) {
      const x = r.cells;
      const id = plain(x[c.id]);
      const nm = /^(.*?)\s*\((event|situation)\)\s*(\(P\))?\s*$/i.exec(plain(x[c.name]));
      if (!/^[A-Z]+\d+$/.test(id) || !nm) { sink.skip(b, r, `events: cannot read id "${id}" or "Name (kind)" in "${x[c.name]}"`); continue; }
      out.push({
        id, name: nm[1].trim(), kind: nm[2].toLowerCase(), provisional: !!nm[3] || /\(P\)/.test(x[c.name]), category, source: src(b, r),
        trigger: clean(x[c.trig]), choices: clean(x[c.ch]), targets: plain(x[c.tg]).split(/[,\s]+/).filter(Boolean),
      });
    }
  }
  return currentEvents(out);
}

// ---------------------------------------------------------------- ai_personalities.md: archetypes, difficulty

function convertArchetypes(doc, sink) {
  const t = tablesIn(doc, (b) => headIs(b, 'archetype') && col(b.header, 'horizon') >= 0)[0];
  if (!t) { sink.note('ai_personalities.md', 'archetypes: s.2.1 table not found'); return []; }
  const H = t.header;
  const c = { name: 0, hor: col(H, 'horizon'), cash: col(H, 'cash band'), debt: col(H, 'debt ceiling'), rate: col(H, 'rate stance'), trade: col(H, 'trade stance'),
    crisis: col(H, 'crisis default'), law: col(H, 'law lean'), pact: col(H, 'pact appetite'), nudge: col(H, 'favourite nudge'), slump: col(H, 'slump response'), cb: col(H, 'central bank') };
  return t.rows.map((r) => {
    const x = r.cells;
    const rate = plain(x[c.rate]);
    return {
      id: slug(x[c.name]), name: plain(x[c.name]), source: src(t, r),
      horizonYears: num(x[c.hor]), horizon: plain(x[c.hor]), cashBand: num(x[c.cash]), debtCeiling: num(x[c.debt]) / 100,
      rateStance: rate.replace(/\s*\(.*\)/, ''), rateShift: num(rate) ?? 0,
      tradeStance: textOrNull(x[c.trade]), crisisDefault: textOrNull(x[c.crisis]), lawLean: textOrNull(x[c.law]), pactAppetite: textOrNull(x[c.pact]),
      favouriteNudge: textOrNull(x[c.nudge]), slumpResponse: plain(x[c.slump]), centralBankStance: plain(x[c.cb]),
    };
  });
}

function convertDifficulty(doc, sink) {
  const t = tablesIn(doc, (b) => headIs(b, 'dial') && col(b.header, 'standard') >= 0)[0];
  if (!t) { sink.note('ai_personalities.md', 'difficulty: s.4 table not found'); return []; }
  const levels = t.header.slice(1).map((h, i) => {
    const name = plain(h);
    return { id: slug(name.replace(/\s*\(.*\)/, '')), name, order: i + 1, source: src(t, null), dials: {} };
  });
  for (const r of t.rows) {
    const dial = slug(plain(r.cells[0]).replace(/\s*\(.*\)/, ''));
    if (!dial) { sink.skip(t, r, 'difficulty: empty dial name'); continue; }
    levels.forEach((l, i) => { l.dials[dial] = plain(r.cells[i + 1]); });
  }
  return levels;
}

// ---------------------------------------------------------------- driver

async function readDoc(dir, file) {
  const text = await readFile(path.join(dir, file), 'utf8');
  return parseMarkdown(text, file);
}

// Compile numeric consumption rules from a local installation. No game at runtime.
export async function packageTables(tables, root = process.env.V3_COMMON ?? 'C:/Program Files (x86)/Steam/steamapps/common/Victoria 3/game/common') {
  const source = async file => (await readFile(path.join(root, file), 'utf8')).replace(/#.*$/gm, '');
  const packages = await source('buy_packages/00_buy_packages.txt');
  const needs = await source('pop_needs/00_pop_needs.txt');
  const prices = await source('goods/00_goods.txt');
  const goods = new Map(tables.goods.map(x => [x.id, x]));
  const aliases = { wood: 'timber', automobiles: 'autos', small_arms: 'arms', services: 'consumer_services' };
  const ids = { basic_food: 'staple_food', heating: 'heat_and_light', household_items: 'household_goods',
    simple_clothing: 'clothing', luxury_items: 'fine_goods', services: 'consumer_services' };
  const title = key => key[0].toUpperCase() + key.slice(1).replaceAll('_', ' ');
  const levels = new Map();
  for (const [,l,body] of packages.matchAll(/wealth_(\d+)\s*=\s*\{[^{}]*goods\s*=\s*\{([^}]*)/g)) {
    const amounts = new Map();
    for (const [,key,v] of body.matchAll(/popneed_(\w+)\s*=\s*(\d+)/g)) {
      if (amounts.has(key)) throw Error('Duplicate need '+key);
      amounts.set(key, Number(v));
    }
    if (levels.has(+l)) throw Error('Duplicate wealth '+l);
    levels.set(+l, amounts);
  }
  if (levels.size !== 99) throw Error('Expected 99 wealth levels');
  const rows = [];
  for (const block of needs.split(/(?=^popneed_)/gm)) {
    const key = block.match(/^popneed_(\w+)/)?.[1];
    if (!key) continue;
    const def = block.match(/default\s*=\s*(\w+)/)[1];
    const items = Array.from(block.matchAll(/entry\s*=\s*\{([^}]*)\}/g), ([,body]) => {
      const good = body.match(/goods\s*=\s*(\w+)/)[1], id = aliases[good] ?? good;
      const num = (k,d) => Number(body.match(new RegExp('\\b'+k+'\\s*=\\s*([\\d.]+)'))?.[1] ?? d);
      const cost = Number(prices.match(new RegExp('^'+good+'\\s*=\\s*\\{[^}]*?\\bcost\\s*=\\s*(\\d+)', 'm'))?.[1]);
      if (!cost) throw Error('Missing price '+good);
      const local = ['services','transportation'].includes(good);
      const row = goods.get(id) ?? { id, name: title(good), category: local ? 'consumer' : 'luxury',
        source: 'tools/md2json.js', bulk: local ? null : 0.15, local, spoil: 'None', icon: id, colour: 'gold' };
      if (!goods.has(id)) { tables.goods.push(row); goods.set(id,row); }
      row.basePrice = +(cost * 0.035).toFixed(4);
      if (id === 'arms') row.counted = true;
      return { good: id, weight: num('weight',1), min: num('min_supply_share',0), max: num('max_supply_share',1) };
    });
    const d = aliases[def] ?? def;
    if (!items.some(x => x.good === d)) throw Error('Missing default '+key);
    items.sort((a,b) => Number(b.good === d) - Number(a.good === d));
    const values = Array.from({length:99}, (_,i) => levels.get(i+1).get(key) ?? 0);
    const first = values.findIndex(x=>x>0)+1;
    rows.push({ id: ids[key] ?? key, name: title(key), source: 'tools/md2json.js', key,
      level: first <= 5 ? 1 : first <= 10 ? 2 : first <= 15 ? 3 : 4, goods: items, values });
  }
  if (rows.length !== 15 || [...levels.values()].some(m => [...m.keys()].some(k=>!rows.some(n=>n.key===k)))) throw Error('Unknown package layout');
  rows.sort((a,b) => Number(b.id==='staple_food')-Number(a.id==='staple_food'));
  tables.needs = rows;
  for (const g of goods.values()) {
    const uses = rows.filter(n => n.goods.some(x => x.good === g.id));
    if (uses.length) g.need = uses.map(n => n.name).join(', ');
    else if (g.need) g.need = null;
  }
  for (const [id,name,model] of [['opiump','Opium plantation','tobaccop'],['armory','Arms industry','toolworks'],
    ['arts_academy','Arts academy','papermill'],['urban_centre','Urban centre','papermill'],['orchard','Fruit plantation','sugarp']]) {
    if (tables.buildings.some(x=>x.id===id)) continue;
    const base = tables.buildings.find(x=>x.id===model);
    tables.buildings.push({id,name,group:base.group,public:false,source:'tools/md2json.js',unlock:'start',
      unlockTechs:[],start:true,limit:base.limit,build:structuredClone(base.build)});
  }
}

/** Convert every table. Returns { tables: {name: rows}, problems }. Pure apart from reading the design folder. */
export async function convertAll(designDir = DEFAULTS.design, { geometryFile = path.join(DEFAULTS.mapOut, 'geometry.json') } = {}) {
  const sink = new Sink();
  const docs = {};
  for (const f of ['goods', 'buildings', 'professions', 'tech_tree', 'laws', 'interest_groups', 'map', 'overseas', 'events', 'ai_personalities']) {
    docs[f] = await readDoc(designDir, `${f}.md`);
  }
  const editsDoc = await readDoc(designDir, 'map_edits.md').catch(() => null);
  const geometry = await readFile(geometryFile, 'utf8').then(JSON.parse).catch(() => null);
  const goods = convertGoods(docs.goods, sink);
  const services = convertServices(docs.goods, sink);
  const resolve = goodResolver(goods, services);
  const { buildings, methods } = convertBuildings(docs.buildings, sink);
  const professions = convertProfessions(docs.professions, sink);
  const archetypes = convertArchetypes(docs.ai_personalities, sink);
  const tables = {
    goods, services, buildings, methods, professions,
    needs: convertNeeds(docs.goods, docs.professions, resolve, sink, new Set([...goods, ...services].map((g) => g.id))),
    techs: convertTechs(docs.tech_tree, sink),
    laws: convertLaws(docs.laws, sink),
    interest_groups: convertInterestGroups(docs.interest_groups, professions, sink),
    overseas_regions: convertOverseas(docs.overseas, resolve, sink),
    events: convertEvents(docs.events, sink),
    archetypes,
    difficulty: convertDifficulty(docs.ai_personalities, sink),
  };
  const { mapEdits, ...map } = finishMap(convertMap(docs.map, archetypes, sink), {
    doc: docs.map, editsDoc, geometry, laws: tables.laws, professions, buildings, methods, sink,
  });
  await packageTables(tables);
  Object.assign(tables, map);
  for (const [name, rows] of Object.entries(tables)) if (!rows.length) sink.note(name, 'no rows converted');
  return { tables, problems: sink.problems, mapEdits };
}

/** Stable JSON: one row per line, keys in the order written, undefined fields dropped. */
export function tableJson(name, rows, sourceFile) {
  const body = rows.map((r) => '    ' + JSON.stringify(r)).join(',\n');
  return `{\n  "table": ${JSON.stringify(name)},\n  "schemaVersion": ${SCHEMA_VERSION},\n  "generatedFrom": ${JSON.stringify(sourceFile)},\n  "rows": [\n${body}\n  ]\n}\n`;
}

const SOURCE_FILE = { goods: 'goods.md', services: 'goods.md', needs: 'goods.md + professions.md', buildings: 'buildings.md', methods: 'buildings.md',
  professions: 'professions.md', techs: 'tech_tree.md', laws: 'laws.md', interest_groups: 'interest_groups.md', overseas_regions: 'overseas.md',
  events: 'events.md', archetypes: 'ai_personalities.md', difficulty: 'ai_personalities.md', nations: 'map.md', states: 'map.md', legs: 'map.md',
  sea_zones: 'map.md', sea_legs: 'map.md', rivers: 'map.md + map_edits.md', seedBuildings: 'map.md', seedMoney: 'map.md' };

/** handEdited(onDisk, generated) -> the JSON on disk exists and differs from what the converter generates (line endings ignored). Pure. */
export function handEdited(onDisk, generated) {
  if (onDisk == null) return false;
  return onDisk.replace(/\r\n/g, '\n') !== generated.replace(/\r\n/g, '\n');
}

const readIfThere = (file) => readFile(file, 'utf8').catch(() => null);

/** diffTables(tables, outDir, names) -> the names whose JSON on disk exists and differs from the generated one. Writes nothing. */
export async function diffTables(tables, outDir, names) {
  const out = [];
  for (const n of names) {
    if (handEdited(await readIfThere(path.join(outDir, `${n}.json`)), tableJson(n, tables[n], `lon/design/tables/${SOURCE_FILE[n]}`))) out.push(n);
  }
  return out;
}

/**
 * writeTables(tables, outDir, names, { guard, force }) -> the names skipped. With guard (the content tables), a table whose
 * JSON on disk was edited by hand (differs from the generated one) is not written unless force; the manifest is always written.
 */
export async function writeTables(tables, outDir, names, { guard = false, force = false, hand = [] } = {}) {
  await mkdir(outDir, { recursive: true });
  const skipped = [];
  for (const n of names) {
    const file = path.join(outDir, `${n}.json`), text = tableJson(n, tables[n], `lon/design/tables/${SOURCE_FILE[n]}`);
    if (guard && !force && handEdited(await readIfThere(file), text)) {
      skipped.push(n);
      console.log(`skipped ${n}: data/tables/${n}.json was edited by hand (use --force to overwrite)`);
      continue;
    }
    await writeFile(file, text);
  }
  await writeFile(path.join(outDir, 'manifest.json'), JSON.stringify({ schemaVersion: SCHEMA_VERSION, generatedBy: 'tools/md2json.js', tables: [...names, ...hand] }, null, 2) + '\n');
  return skipped;
}

async function main(argv) {
  const opt = { ...DEFAULTS, quiet: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--design') opt.design = path.resolve(argv[++i]);
    else if (argv[i] === '--out') opt.out = path.resolve(argv[++i]);
    else if (argv[i] === '--map-out') opt.mapOut = path.resolve(argv[++i]);
    else if (argv[i] === '--quiet') opt.quiet = true;
    else if (argv[i] === '--force') opt.force = true;
    else if (argv[i] === '--check') opt.check = true;
    else { console.error(`md2json: unknown option ${argv[i]}`); process.exit(2); }
  }
  const { tables, problems } = await convertAll(opt.design);
  if (opt.check) {
    const d = await diffTables(tables, opt.out, CONTENT_TABLES);
    console.log(d.length ? `md2json --check: differ from the generated form: ${d.join(', ')}` : 'md2json --check: every content table equals its generated form');
    return;
  }
  const skipped = await writeTables(tables, opt.out, CONTENT_TABLES, { guard: true, force: opt.force, hand: HAND_TABLES });
  await writeTables(tables, opt.mapOut, MAP_TABLES);
  console.log(`md2json: wrote ${CONTENT_TABLES.length - skipped.length} tables (${skipped.length} skipped) to ${path.relative(GAME, opt.out)} and ${MAP_TABLES.length} to ${path.relative(GAME, opt.mapOut)}`);
  console.log('rows: ' + [...CONTENT_TABLES, ...MAP_TABLES].map((n) => `${n} ${tables[n].length}`).join(', '));
  console.log(`rows or parts not read: ${problems.length}`);
  if (!opt.quiet) for (const p of problems) console.log(`  ${p.where}  ${p.reason}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main(process.argv.slice(2)).catch((e) => { console.error(e.stack || e.message); process.exit(1); });
}
