// New game (P9 U13, s.8 T25). Map, nation, difficulty (Gentle · Standard · Hard · Sealed ledger) and seed; Start
// re-initialises the worker (`init`, ui/session.js) and sends P6-paths `progress_setup { difficulty, player }` before
// week 0 runs (R26: world.setup). Labels come from the tables (nations, archetypes, difficulty dials: static).

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { chip, lockChip } from '../kit/chips.js';
import { MAPS, runningMap, sourcesOf, restart } from '../session.js';
import { FORK_NAMES, startHtml } from './paths.js';
import { money, num, kHeads } from '../kit/fmt.js';

export const id = 'setup';

/** Difficulty choices (P6 progress_setup ids; R9: Ironman is the "Sealed ledger"). `table`: difficulty.json row. */
export const DIFFS = Object.freeze([
  { id: 'gentle', name: 'Gentle', table: 'gentle', icon: 'check', about: 'A default or a fall never ends the game; rivals plan less far ahead.' },
  { id: 'standard', name: 'Standard', table: 'standard', icon: 'scales', about: 'Receivership or Collapse ends the game early.' },
  { id: 'hard', name: 'Hard', table: 'hard', icon: 'warning', about: 'Rivals see further and react faster.' },
  { id: 'sealed', name: 'Sealed ledger', table: 'hard', icon: 'lock', about: 'Hard, with one rolling save: no loading an older save.' },
]);

/** setupCommand(difficulty, nationId) -> the progress_setup command (pure; tests). */
export const setupCommand = (difficulty, nationId) =>
  ({ kind: 'progress_setup', nation: nationId, args: { difficulty, player: nationId } });

/** archetypeCard(tables, nationId) -> bible s.20 archetype card for the picked nation (pure): archetype, the two
 *  mid-game forks (1851-1865), and its 1836 start: treasury, debt, states (startNations / states tables). */
export function archetypeCard(tables, nid) {
  const r = tables?.nations?.rows?.find((x) => x.id === nid);
  if (!r) return '';
  const a = tables?.archetypes?.rows?.find((x) => x.id === r.archetype);
  const st = tables?.startNations?.rows?.find((x) => x.id === nid);
  const n = tables?.nations?.rows?.indexOf(r) ?? -1;
  const states = (tables?.states?.rows ?? []).filter((s) => s.nation === nid || s.owner === nid || s.nation === n).length;
  const forks = FORK_NAMES[r.archetype];
  const tr = st?.treasury ?? r.treasury, debt = st?.debt;
  return `<div class="su-arch"><h3>${icon('flag')}${esc(r.name ?? nid)}${a ? ` <small>· ${esc(a.name)}</small>` : ''}</h3>`
    + (forks ? `<p>${icon('paths')}Mid-game paths (choose once, 1851–1865): <b>${esc(forks[0])}</b> or <b>${esc(forks[1])}</b></p>` : '')
    + `<p>${icon('coin')}Starts with ${typeof tr === 'number' ? `<b>${esc(money(tr))}</b> in the treasury` : 'no treasury figure'}${typeof debt === 'number' && debt > 1 ? `, <span class="tn tn-warn">${esc(money(debt))} of debt</span>` : ', no debt'}${states ? ` · ${num(states, 0)} states` : ''}</p>`
    + (tables.states?.rows?.[0]?.rings ? industryCard(tables, nid) : startHtml(r.archetype)) + (a?.lawLean ? `<p><small>${icon('laws')}Leans to: ${esc(a.lawLean)}</small></p>` : '') + '</div>';
}

function industryCard(tables, nation) {
  const levels = new Map();
  for (const b of tables.startBuildings.rows) {
    if (tables.states.rows[tables.states.index.get(b.state)].nation !== nation) continue;
    levels.set(b.type, (levels.get(b.type) ?? 0) + b.levels);
  }
  const top = [...levels].sort((a, b) => b[1] - a[1]).slice(0, 6);
  return `<p>Largest industries · ${top.map(([type, count]) =>
    esc(tables.buildings.rows[tables.buildings.index.get(type)]?.name ?? type) + ' × ' + count).join(' · ')}</p>`;
}

/** playable(rows) -> nation rows a player can take (not the unclaimed territory). */
export const playable = (rows = []) => rows.filter((r) => r.id !== 'unclaimed' && r.playable !== false);

let el = null, ctxRef = null;
const form = { map: null, nation: null, difficulty: 'standard', seed: '1' };
let mapTables = null;   // tables of the chosen map when it is not the running one

async function tablesFor(map) {
  if (map === runningMap()) return ctxRef?.tables;
  if (mapTables?.map === map) return mapTables.tables;
  const { loadTables } = await import('../../data/load.js');
  const { tables } = await loadTables(sourcesOf(map).map((s) => new URL(s)));
  mapTables = { map, tables };
  return tables;
}

async function draw() {
  if (!el) return;
  const selected = form.map;
  const tables = await tablesFor(selected).catch(() => null);
  if (selected !== form.map) return;
  if (!el) return;
  const rows = playable(tables?.nations?.rows ?? []);
  if (!rows.some((r) => r.id === form.nation)) form.nation = rows[0]?.id ?? null;
  const large = rows.length > 20;
  const chosen = rows.find((r) => r.id === form.nation);
  const arch = (r) => tables?.archetypes?.rows?.find((a) => a.id === r.archetype)?.name ?? null;
  const dials = (d) => {
    const row = tables?.difficulty?.rows?.find((x) => x.id === d.table) ?? ctxRef?.tables?.difficulty?.rows?.find((x) => x.id === d.table);
    if (!row?.dials) return '';
    return `<small>${esc(Object.entries(row.dials).slice(0, 3).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`).join(' · '))}</small>`;
  };
  el.querySelector('.su-body').innerHTML = `
    <fieldset><legend>${icon('map')}Map</legend>${MAPS.map((m) => `<label><input type="radio" name="su-map" value="${esc(m.id)}"${m.id === form.map ? ' checked' : ''}> ${icon('map')}${esc(m.id === 'earth' ? 'Real Earth (legacy · 216 states)' : m.name)}</label>`).join('<br>')}</fieldset>
    <fieldset><legend>${icon('flag')}Nation</legend>${large ? `
      <label>Play as <select name="su-nation" style="max-width:100%;color:inherit;background:#17232d">
        ${rows.map((r) => `<option value="${esc(r.id)}"${chosen === r ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}
      </select></label>
      <p>${num(rows.length)} playable nations · ${esc(arch(chosen) ?? '')} · ${kHeads(chosen.pop)} people · ${Math.round(chosen.literacy*100)}% literacy</p>
      ${selected.startsWith('earth') ? '<small>1836 historical scenario with approximate borders, regional groupings and estimated starting industries and laws.</small>' : ''}` : rows.length ? rows.map((r) => `<label><input type="radio" name="su-nation" value="${esc(r.id)}"${r.id === form.nation ? ' checked' : ''}> ${icon('flag')}<b>${esc(r.name ?? r.id)}</b>${arch(r) ? ` <small>${icon('paths')}${esc(arch(r))}</small>` : ''}</label>`).join('<br>') : lockChip('no nations on this map')}</fieldset>
    ${archetypeCard(tables, form.nation)}
    ${selected === 'earth1836' ? `<fieldset><legend>Trade</legend><label><input type="checkbox" name="su-network"${form.network ? ' checked' : ''}> Living trade network (experimental)</label><small>Merchants pass on nearby offers and share freight orders. Some suppliers may be missed, so local shortages can last longer.</small></fieldset>` : ''}
    <fieldset><legend>${icon('setup')}Difficulty</legend>${DIFFS.map((d) => `<label><input type="radio" name="su-diff" value="${d.id}"${d.id === form.difficulty ? ' checked' : ''}> ${icon(d.icon)}<b>${esc(d.name)}</b> <small>${esc(d.about)}</small> ${dials(d)}</label>`).join('<br>')}</fieldset>
    <fieldset><legend>${icon('calendar')}Seed</legend><label>${icon('info')}Same seed, same world: <input type="text" name="su-seed" value="${esc(form.seed)}" size="10" maxlength="20"></label></fieldset>
    <p><button type="button" data-su="start"${form.nation ? '' : ' disabled'}>${icon('play')}Start in 1836</button> <span class="su-msg"></span></p>`;
}

function onChange(e) {
  const t = e.target;
  if (t.name === 'su-map') { form.map = t.value;
    el.querySelector('[data-su="start"]').disabled = true;
    draw(); }
  else if (t.name === 'su-nation') { form.nation = t.value; draw(); }
  else if (t.name === 'su-network') form.network = t.checked;
  else if (t.name === 'su-diff') form.difficulty = t.value;
  else if (t.name === 'su-seed') form.seed = t.value.replace(/[^\w-]/g, '') || '1';
}

async function onClick(e) {
  const b = e.target.closest('[data-su="start"]');
  if (!b || !ctxRef) return;
  const msg = el.querySelector('.su-msg');
  b.disabled = true;
  msg.innerHTML = chip('info', 'Starting…', { icon: 'timer' });
  const ctx = ctxRef;
  try {
    await restart({ seed: form.seed, nation: form.nation, map: form.map, network: form.map === 'earth1836' && !!form.network });
    ctx.send(setupCommand(form.difficulty, form.nation));
    await ctx.open('map', {});
  } catch (err) {
    if (msg.isConnected) msg.innerHTML = chip('neg', `Could not start: ${err.message}`, { icon: 'warning' });
    b.disabled = false;
  }
}

export function mount(target, ctx) {
  el = target; ctxRef = ctx;
  form.map = form.map ?? runningMap();
  form.nation = form.nation ?? ctx.store?.id('nations', ctx.me) ?? null;
  el.innerHTML = `<section class="screen setup" data-screen="setup"><h2>${icon('setup', { size: 20 })}New game</h2><div class="su-body"></div></section>`;
  el.addEventListener('change', onChange);
  el.addEventListener('input', onChange);
  el.addEventListener('click', onClick);
  draw();
}

export function update(snap, ctx) { ctxRef = ctx; }

export function unmount() {
  if (el) { el.removeEventListener('change', onChange); el.removeEventListener('input', onChange); el.removeEventListener('click', onClick); el.innerHTML = ''; }
  el = null; ctxRef = null;
}
