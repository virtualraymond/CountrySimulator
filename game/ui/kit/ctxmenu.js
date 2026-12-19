// Right-click menus on everything the player can open (design/ai-and-ui.md). One page-wide handler reads what sits under the
// pointer: the nearest link ([data-open] + [data-args]), or a row that stands for a good ([data-good]: a goods table row), names a good, state, building, building type, nation, technology,
// law group, profession or screen; the nearest [data-explain] names a number. The menu offers the next steps a player takes
// from that thing (open it, see it on the map, trade orders, build more, pin it to the Outliner, explain it, Why?), plus
// Back and Close inside a side panel. The map's own state menu, alerts and toasts keep their own right-click (they handle
// it first and call preventDefault).
//
//   menuFor(hit, env) -> { title, icon, items: [{ label, icon, act, off? }] }   pure, tested (tests/ui-ctxmenu.test.js)
//   act: { open: [screen, args] } | { pin: explainId } | { why: ref } | { watch: w } | { back: true } | { close: true }
//   a good's menu follows Victoria 3's goods menu: actions, then its Tariffs (an import and an export strip, { tariff: dir, good }),
//   then Produced in / Consumed in: "Expand <type>" opens Construction on that type, where the player picks the state, and
//   its count (your levels + levels coming) opens them. Pin / Unpin follows the Outliner;
//   Add / Remove Consumption Tax sets the good's consumption duty (set_duty, dutiable goods only).
//   env.watched(w) -> bool (optional) says whether a watch is in the Outliner now.
//   installCtxMenu(ctx)                                                         browser only; returns uninstall()
import { esc } from './html.js';
import { icon } from './icons.js';
import { usesRows } from '../screens/gmodel.js';
import { siteModel } from '../screens/bmodel.js';
import { tariffModel, levelControlHtml, LEVEL_STEPS } from '../screens/trade.js';
import { isWatched, unwatch } from '../screens/watch.js';
import { DUTY_GOODS, RATE, TAX } from '../../core/fiscal/consts.js';
import { countryItems } from '../screens/country.js';

const nameIn = (tables, table, id) => tables?.[table]?.rows?.find((r) => r.id === id)?.name ?? null;
const words = (id) => String(id ?? '').replace(/[_.-]+/g, ' ').replace(/^./, (c) => c.toUpperCase());
const SCREEN_NAMES = {
  map: 'Map', state: 'State', building: 'Buildings', registry: 'Building Registry', planner: 'Construction', works: 'Construction queue',
  good: 'Good', market: 'Market', trade: 'Trade', freight: 'Freight', overseas: 'Overseas', money: 'Budget', workforce: 'Workforce',
  population: 'Population', laws: 'Politics', interests: 'Politics', diplomacy: 'Diplomacy', techtree: 'Technology', verdict: 'Verdict',
  paths: 'National paths', why: 'Why?', log: 'Ledger log', gazette: 'The Gazette', saves: 'Saves', setup: 'New game',
};

const SCREEN_ICONS = {
  map: 'map', state: 'state', building: 'building', registry: 'building', planner: 'crane', works: 'timer', good: 'market', market: 'market',
  trade: 'trade', freight: 'wagon', overseas: 'overseas', money: 'money', workforce: 'worker', population: 'people', laws: 'laws',
  interests: 'interests', diplomacy: 'diplomacy', techtree: 'tech', verdict: 'verdict', paths: 'paths', why: 'why', log: 'log',
  gazette: 'gazette', saves: 'save', setup: 'setup',
};

/** env helpers over the store: state index, owner, capital, building record. */
function facts(env) {
  const st = env.store?.static ?? {}, states = st.ids?.states ?? [], nations = st.ids?.nations ?? [];
  const sIdx = (sid) => states.indexOf(sid);
  const mine = (sid) => { const i = sIdx(sid); return i >= 0 && st.stateNation?.[i] === env.me; };
  const capital = () => { const c = st.capital?.[env.me]; if (c != null && c >= 0) return states[c] ?? null; return states.find((s, i) => st.stateNation?.[i] === env.me) ?? null; };
  const building = (bid) => (env.store?.lists?.buildings ?? []).find((b) => String(b.id) === String(bid)) ?? null;
  const meNid = nations[env.me] ?? String(env.me);
  return { states, sIdx, mine, capital, building, meNid };
}

/** watchOf(explainId, env) -> the Outliner watch a number's explain id maps to, or null (ui/screens/watch.js KINDS). */
export function watchOf(explainId, env) {
  const p = String(explainId ?? '').split(':'), F = facts(env);
  if (p[0] === 'price' && p.length === 3) return { kind: 'price', state: p[1], good: p[2] };
  if (p[0] === 'bprofit' && p.length === 2) return { kind: 'building', building: /^\d+$/.test(p[1]) ? Number(p[1]) : p[1] };
  if (p[0] === 'balance' && p[1] === F.meNid) return { kind: 'treasury' };
  if (p[0] === 'conf' && p[1] === F.meNid) return { kind: 'conf' };
  return null;
}

const stable = (v) => (v && typeof v === 'object' ? (Array.isArray(v) ? `[${v.map(stable)}]` : `{${Object.keys(v).sort().map((k) => `${k}:${stable(v[k])}`)}}`) : JSON.stringify(v));
const it = (label, ic, act, off = null) => ({ label, icon: ic, act, ...(off ? { off } : {}) });

/** goodTypes(good, env, role) -> [{ type, name, levels, coming, locked }]: the building types whose method or step makes ('output') or uses
 *  ('input') the good, with your levels on such a method and the levels queued or under construction there. Most levels first, locked last. */
export function goodTypes(good, env, role) {
  const { store, tables, me } = env, by = new Map(), via = new Set();
  let rows = [], sites = [];
  try { rows = usesRows(store, tables, me, good); } catch { return []; }   // tables not loaded yet
  for (const r of rows) {
    if (r.role !== role) continue;
    const t = by.get(r.building) ?? { type: r.building, name: r.buildingName, levels: 0, coming: 0, locked: true };
    t.locked = t.locked && r.locked; by.set(r.building, t); via.add(r.method);
  }
  try { sites = siteModel(store, tables, me); } catch { sites = []; }
  for (const s of sites) {   // your buildings on a method (or with a step) that makes / uses it, as usesRows counts them
    const t = by.get(s.type);
    if (t && String(s.methodId ?? '').split('+').some((p) => via.has(p))) { t.levels += s.levels || 0; t.coming += s.queued || 0; }
  }
  const techName = (t) => nameIn(tables, 'techs', t) ?? words(t);
  for (const r of rows) { const t = by.get(r.building); if (r.role === role && t?.locked && !t.needs) t.needs = r.needs.map(techName); }
  return [...by.values()].sort((a, b) => Number(a.locked) - Number(b.locked) || (b.levels + b.coming) - (a.levels + a.coming) || a.name.localeCompare(b.name));
}

// Victoria 3's row: "Expand <type>" (builds one level now) and, on the right, your levels + levels coming, which open them.
const typeRow = (good, role) => (t) => ({ label: `Expand ${t.name}`, icon: 'crane', type: t.type, name: t.name, count: `${t.levels}${t.coming ? `+${t.coming}` : ''}`,
  dim: !t.locked && !t.levels && !t.coming, act: { open: ['planner', { type: t.type, good, role }] },
  countAct: { open: [t.levels + t.coming > 0 ? 'building' : 'planner', { type: t.type }] },
  countTip: t.levels + t.coming > 0 ? `Your ${t.name}: ${t.levels} levels${t.coming ? `, ${t.coming} queued or under construction` : ''}. Open them` : `You have no ${t.name}: open Construction`,
  ...(t.locked ? { off: `needs ${(t.needs ?? []).join(', ') || 'a technology'}` } : {}) });

/** dutyItem(good, gName, env) -> Add / Remove Consumption Tax: the good's consumption duty (core/fiscal set_duty). */
function dutyItem(good, gName, env) {
  const A = env.store?.snap?.arrays ?? {}, ids = env.store?.static?.ids?.goods ?? [], g = ids.indexOf(good), me = env.me ?? 0;
  if (!DUTY_GOODS.includes(good)) {
    return it('Add Consumption Tax', 'tax', null, 'not dutiable');
  }
  const rate = A.dutyRate?.[me * ids.length + g] ?? 0, on = A.taxOn?.[me * 5 + TAX.DUTY] === 1, open = A.taxOpen ? A.taxOpen[me * 5 + TAX.DUTY] === 1 : true;
  if (!open) return it('Add Consumption Tax', 'tax', null, 'locked: needs a technology');
  const pctOf = (r) => `${Math.round(r * 100)}%`;
  if (rate > 0) return { ...it(`Remove Consumption Tax (${pctOf(rate)})`, 'tax', { duty: { good, rate: RATE.DUTY_MIN } }),
    tip: on ? `Ends the ${pctOf(rate)} duty on ${gName} that households pay` : `Consumption duties are switched off in Money → Budget; this clears the ${pctOf(rate)} rate set on ${gName}` };
  return { ...it(`Add Consumption Tax (${pctOf(RATE.DUTY_START)})`, 'tax', { duty: { good, rate: RATE.DUTY_START } }),
    tip: `A ${pctOf(RATE.DUTY_START)} duty on what households spend on ${gName}${on ? '' : '. Consumption duties are switched off: switch them on in Money → Budget for it to be collected'}` };
}

function goodItems(good, state, env) {
  const F = facts(env), T = env.tables, gName = nameIn(T, 'goods', good) ?? words(good);
  const at = state ?? F.capital(), atName = at ? (nameIn(T, 'states', at) ?? at) : null;
  const nat = nameIn(T, 'nations', F.meNid) ?? env.store?.static?.nationNames?.[env.me] ?? null;
  const made = goodTypes(good, env, 'output'), used = goodTypes(good, env, 'input');
  const tariffs = env.store?.lists?.tariffs && (env.store?.static?.ids?.goods ?? []).includes(good) && !(env.store?.static?.ids?.services ?? []).includes(good);
  return { title: nat ? `${gName} in the ${nat} market` : gName, icon: `g-${good}`, items: [
    it(`Information${state ? ` in ${atName}` : ''}`, 'info', { open: ['good', state ? { good, state } : { good }] }),
    at ? (env.watched?.({ kind: 'price', good, state: at })
      ? it('Unpin from Outliner', 'pin', { unwatch: { kind: 'price', good, state: at } })
      : it('Pin to Outliner', 'pin', { watch: { kind: 'price', good, state: at } })) : null,
    dutyItem(good, gName, env),
    it('Prices on the map', 'map', { open: ['map', { overlay: 'prices', good }] }),
    it('Routes carrying it', 'wagon', { open: ['trade', { tab: 'routes', good }] }),
    it('Guarantee supply or ban exports', 'shield', { open: ['trade', { tab: 'overrides', good }] }),
    ...(tariffs ? [{ sep: true, title: 'Tariffs' }, { tariff: 'import', good }, { tariff: 'export', good }] : []),
    ...(made.length ? [{ sep: true, title: 'Produced in' }, ...made.map(typeRow(good, 'output'))] : []),
    ...(used.length ? [{ sep: true, title: 'Consumed in' }, ...used.map(typeRow(good, 'input'))] : []),
  ].filter(Boolean) };
}

function stateItems(state, env) {
  const F = facts(env), name = nameIn(env.tables, 'states', state) ?? state, mine = F.mine(state);
  return { title: name, icon: 'state', items: [
    it('Open the state', 'state', { open: ['state', { state }] }),
    it('Its buildings', 'building', { open: ['state', { state, tab: 'buildings' }] }),
    it('Its population', 'people', { open: ['state', { state, tab: 'population' }] }),
    it('Its local prices', 'market', { open: ['state', { state, tab: 'prices' }] }),
    mine ? it('Build here…', 'crane', { open: ['planner', { state }] }) : it('Build here', 'crane', null, 'your states only'),
  ] };
}

function buildingItems(bid, env) {
  const F = facts(env), b = F.building(bid);
  if (!b) return { title: 'Building', icon: 'building', items: [it('Open the building page', 'building', { open: ['building', { building: bid }] })] };
  const sid = F.states[b.state] ?? null, tName = nameIn(env.tables, 'buildings', b.type) ?? words(b.type);
  const sName = sid ? (nameIn(env.tables, 'states', sid) ?? sid) : '';
  const mine = sid != null && F.mine(sid);
  return { title: `${tName}${sName ? `, ${sName}` : ''}`, icon: 'building', items: [
    it('Open the building page', 'building', { open: ['building', { building: bid }] }),
    sid ? it(`Find it in ${sName}`, 'state', { open: ['state', { state: sid, tab: 'buildings', building: bid }] }) : null,
    mine ? it('Expand it…', 'crane', { open: ['planner', { type: b.type, state: sid, plan: true }] }) : it('Expand it', 'crane', null, 'your buildings only'),
    it('Explain its profit', 'info', { pin: `bprofit:${bid}` }),
    it('Watch its profit', 'pin', { watch: { kind: 'building', building: bid } }),
  ].filter(Boolean) };
}

function typeItems(type, state, env) {
  const tName = nameIn(env.tables, 'buildings', type) ?? words(type), F = facts(env);
  const sName = state ? (nameIn(env.tables, 'states', state) ?? state) : null;
  return { title: tName, icon: 'building', items: [
    state && F.mine(state) ? it(`Build in ${sName}…`, 'crane', { open: ['planner', { type, state, plan: true }] }) : null,
    it('Choose where to build…', 'crane', { open: ['planner', { type }] }),
    it('Room and return on the map', 'map', { open: ['map', { overlay: 'room', type }] }),
    it('Every building in the registry', 'building', { open: ['registry', {}] }),
  ].filter(Boolean) };
}

function profItems(prof, state, env) {
  const pName = nameIn(env.tables, 'professions', prof) ?? words(prof);
  return { title: pName, icon: 'worker', items: [
    it(`Open ${pName} in Workforce`, 'worker', { open: ['workforce', state ? { prof, state } : { prof }] }),
    it('Their wages on the map', 'map', { open: ['map', { overlay: 'wages', prof }] }),
    it('Their jobless on the map', 'map', { open: ['map', { overlay: 'jobless', prof }] }),
  ] };
}

/** subjectOf(open, args, env) -> the menu section for a link, or null. */
function subjectOf(open, a, env) {
  if (!open) return null;
  a = a ?? {};
  if (a.building != null && (open === 'building' || open === 'state')) return buildingItems(a.building, env);
  if (a.good && ['good', 'market', 'trade'].includes(open)) return goodItems(a.good, a.state ?? null, env);
  if (a.type && ['planner', 'building'].includes(open)) return typeItems(a.type, a.state ?? null, env);
  if (open === 'state' && a.state) return stateItems(a.state, env);
  if (open === 'workforce' && a.prof) return profItems(a.prof, a.state ?? null, env);
  if (open === 'map' && a.prof) return profItems(a.prof, null, env);
  if (open === 'diplomacy' && a.nation != null) {
    const n = nameIn(env.tables, 'nations', a.nation) ?? env.store?.static?.nationNames?.[a.nation] ?? words(a.nation);
    // a country: the diplomatic actions open to you now (locked ones stay out; the country panel says why), then its panel
    const acts = a.nation !== env.store?.static?.ids?.nations?.[env.me] ? countryItems(env, a.nation).map((x) => ({ ...x, act: x.act })) : [];
    return { title: n, icon: 'diplomacy', items: [...acts, it(`Open ${n}`, 'diplomacy', { open: ['diplomacy', { nation: a.nation }] })] };
  }
  if (open === 'techtree' && a.tech) {
    const n = nameIn(env.tables, 'techs', a.tech) ?? words(a.tech);
    return { title: n, icon: 'tech', items: [it('Open it in Technology', 'tech', { open: ['techtree', { tech: a.tech }] })] };
  }
  if (open === 'laws' && a.group) {
    const n = env.tables?.laws?.rows?.find((r) => r.group === a.group)?.groupName ?? words(a.group);
    return { title: n, icon: 'laws', items: [it(`Open ${n} in Politics`, 'laws', { open: ['laws', { group: a.group }] })] };
  }
  const s = SCREEN_NAMES[open] ?? words(open), ic = SCREEN_ICONS[open] ?? 'map';
  return { title: s, icon: ic, items: [it(`Open ${s}`, ic, { open: [open, a] })] };
}

/** menuFor(hit, env): hit = { open?, args?, explain?, why?, inPanel?, canBack? }; env = { tables, store, me }. Pure. */
export function menuFor(hit, env) {
  const secs = [];
  const link = subjectOf(hit.open, hit.args, env);
  // a number's explain id can name a thing too (a price names its good, a profit its building) when no link does
  const p = String(hit.explain ?? '').split(':');
  const fromNum = !link && p[0] === 'price' && p.length === 3 ? goodItems(p[2], p[1], env)
    : !link && p[0] === 'bprofit' && p.length === 2 ? buildingItems(/^\d+$/.test(p[1]) ? Number(p[1]) : p[1], env) : null;
  if (link) secs.push(link);
  if (fromNum) secs.push(fromNum);
  if (hit.why) secs.push({ title: null, items: [it('Why? follow the cause', 'why', { why: hit.why })] });
  if (hit.explain) {
    const w = watchOf(hit.explain, env);
    secs.push({ title: null, items: [
      it('Explain this number', 'info', { pin: hit.explain }),
      it('Why? its causes', 'why', { why: `explain:${hit.explain}` }),
      w ? it('Watch it in the Outliner', 'pin', { watch: w }) : null,
    ].filter(Boolean) });
  }
  if (hit.inPanel) secs.push({ title: null, items: [hit.canBack ? it('Back', 'back', { back: true }) : null, it('Close the panel', 'close', { close: true })].filter(Boolean) });
  // one menu: the first section's title heads it; later sections follow a rule; the same act appears once
  const seen = new Set(), items = [];
  secs.forEach((s, k) => {
    const fresh = s.items.filter((x) => { if (x.sep || x.tariff || x.count != null) return true; const key = stable(x.act ?? x.label); if (seen.has(key)) return false; seen.add(key); return true; });
    if (!fresh.some((x) => !x.sep)) return;
    if (k > 0 && items.length) items.push({ sep: true, title: s.title ?? null });
    items.push(...fresh);
  });
  return { title: secs[0]?.title ?? null, icon: secs[0]?.icon ?? null, items };
}

const CSS = `
.cm { position: fixed; z-index: 90; background: var(--pan); border: 1px solid var(--gold); border-radius: 8px; padding: 5px; min-width: 230px; max-width: 340px;
  display: flex; flex-direction: column; gap: 2px; box-shadow: 0 6px 22px #000a; zoom: var(--ui, 1); font-size: 13px; }
.cm > b { display: flex; gap: 6px; align-items: center; padding: 3px 6px 5px; border-bottom: 1px solid var(--line); margin-bottom: 2px; }
.cm button { display: flex; gap: 7px; align-items: center; justify-content: flex-start; text-align: left; font: inherit; color: inherit;
  background: none; border: 1px solid transparent; border-radius: 5px; padding: 4px 8px; cursor: pointer; }
.cm button:hover:not([disabled]), .cm button:focus-visible { background: color-mix(in srgb, var(--gold) 22%, transparent); border-color: var(--gold); outline: none; }
.cm button[disabled] { opacity: .55; cursor: default; }
.cm button small { margin-left: auto; color: var(--dim); }
.cm { max-height: calc(var(--uih) - 12px); overflow-y: auto; } .cm.cm-wide { min-width: 330px; max-width: 400px; }
.cm button.cm-dim { opacity: .6; } .cm button b.cm-n { margin-left: auto; padding-left: 12px; font-weight: 600; text-decoration: underline dotted; }
.cm .cm-h { font-weight: 600; color: var(--gold-hi, var(--gold)); font-size: 12px; padding: 2px 8px 1px; }
.cm .cm-tl { display: flex; gap: 6px; align-items: center; padding: 2px 6px; } .cm .cm-tl > span { width: 58px; color: var(--dim); font-size: 12px; display: flex; gap: 4px; align-items: center; }
.cm .tl-ctl { display: flex; flex-wrap: wrap; gap: 1px; align-items: center; }
.cm .tl-st { padding: 2px 3px; min-width: 24px; height: 24px; display: inline-flex; align-items: center; justify-content: center; gap: 1px; opacity: .55; border: 1px solid var(--line); border-radius: 4px; }
.cm .tl-st i { font-size: 10px; font-style: normal; } .cm .tl-st.on { opacity: 1; border-color: var(--gold-hi, var(--gold)); box-shadow: inset 0 0 0 1px var(--gold); font-weight: 700; }
.cm .tl-st.tn-pos { color: var(--pos); } .cm .tl-st.tn-warn { color: var(--warn, #d9a441); } .cm .tl-st.tn-neg { color: var(--neg); } .cm .tl-st:disabled { opacity: .25; }
.cm .tl-lk, .cm .tl-net { font-size: 11.5px; margin-left: 4px; } .cm .tl-net.tn-pos { color: var(--pos); } .cm .tl-net.tn-neg { color: var(--neg); }
.cm .cm-x { display: flex; align-items: stretch; gap: 2px; } .cm .cm-x > button:first-child { flex: 1; min-width: 0; }
.cm .cm-x > button.cm-n { margin: 0; padding: 4px 8px; font-weight: 600; text-decoration: underline; min-width: 44px; justify-content: flex-end; }
.cm .cm-note { font-size: 11.5px; color: var(--dim); padding: 2px 8px 4px; max-width: 360px; }
.cm hr { border: none; border-top: 1px solid var(--line); margin: 3px 2px; }
.cm .cm-h { font-size: 11.5px; color: var(--dim); padding: 1px 8px; }`;

/** linkOf(el) -> { open, args } of the nearest link, or of a row standing for a good (anywhere on it, not just its name). */
export function linkOf(el) {
  if (!el) return { open: null, args: {} };
  if (!el.dataset.open) return { open: 'good', args: { good: el.dataset.good } };
  let args = {};
  try { args = el.dataset.args ? JSON.parse(el.dataset.args) : {}; } catch { args = {}; }
  if (typeof args !== 'object' || args === null) args = el.dataset.open === 'good' ? { good: String(args) } : {};
  return { open: el.dataset.open, args };
}

/** installCtxMenu(ctx): ctx = app ctx plus back() / close() / canBack(). Returns uninstall(). Browser only. */
export function installCtxMenu(ctx) {
  if (typeof document === 'undefined') return () => {};
  if (!document.getElementById('cm-css')) { const s = document.createElement('style'); s.id = 'cm-css'; s.textContent = CSS; document.head.append(s); }
  let box = null, acts = [], acts2 = [], shown = null, note = '', hit0 = null;
  const close = () => { box?.remove(); box = null; acts = []; acts2 = []; shown = null; note = ''; hit0 = null; };
  let agCache = null, agWeek = -1;   // the agreements reply the nation menus read (fetched on the right-click)
  const envOf = () => ({ tables: ctx.tables, store: ctx.store, me: ctx.me, agreements: agCache, watched: (w) => { try { return isWatched(w); } catch { return false; } } });
  const tariffRow = (x) => {   // one tariff strip of the good: the trade screen's seven-step control (ui/screens/trade.js)
    const m = tariffModel(ctx.store, ctx.tables, ctx.me), row = m?.goods.find((g) => g.gid === x.good);
    if (!row) return '';
    const imp = x.tariff === 'import';
    return `<div class="cm-tl"><span title="${imp ? 'Imports into your market' : 'Exports out of your market'}">${icon(imp ? 'crate' : 'ship', { size: 14 })}${imp ? 'Imports' : 'Exports'}</span>${levelControlHtml(m, row, x.tariff)}</div>`;
  };
  const render = (m) => {
    acts = []; acts2 = [];
    box.className = `cm${m.items.some((x) => x.tariff || x.count != null) ? ' cm-wide' : ''}`;
    box.innerHTML = (m.title ? `<b>${m.icon ? icon(m.icon, { size: 16 }) : ''}${esc(m.title)}</b>` : '')
      + m.items.map((x, i) => {
        if (x.sep) return `<hr>${x.title ? `<span class="cm-h">${esc(x.title)}</span>` : ''}`;
        if (x.tariff) return tariffRow(x);
        acts[i] = x.act;
        if (x.countAct) {   // an Expand row: the action on the left, the count (a link to the levels) on the right
          acts2[i] = x.countAct;
          return `<div class="cm-x"><button type="button" role="menuitem" data-cm="${i}"${x.dim ? ' class="cm-dim"' : ''}${x.off ? ' disabled' : ''} title="${esc(x.off ? `${x.label}: ${x.off}` : `Open Construction on ${x.name}: pick the state to build in`)}">${icon(x.icon, { size: 15 })}${esc(x.label)}${x.off ? `<small>${esc(x.off)}</small>` : ''}</button>`
            + `<button type="button" role="menuitem" class="cm-n" data-cm2="${i}" title="${esc(x.countTip ?? '')}">${esc(x.count)}</button></div>`;
        }
        const tip = x.off ?? x.tip ?? null;
        return `<button type="button" role="menuitem" data-cm="${i}"${x.dim ? ' class="cm-dim"' : ''}${x.off ? ' disabled' : ''}${tip ? ` title="${esc(tip)}"` : ''}>${icon(x.icon, { size: 15 })}${esc(x.label)}`
          + `${x.count != null ? `<b class="cm-n">${esc(x.count)}</b>` : ''}${x.off ? `<small>${esc(x.off)}</small>` : ''}</button>`;
      }).join('') + (note ? `<div class="cm-note" role="status">${esc(note)}</div>` : '');
  };
  const run = (act) => {
    if (act.open) ctx.open(act.open[0], act.open[1] ?? {});
    else if (act.send) ctx.send(act.send);
    else if (act.pin) ctx.pin(act.pin);
    else if (act.why) ctx.why(act.why);
    else if (act.back) ctx.back?.();
    else if (act.close) ctx.close?.();
    else if (act.unwatch) unwatch(act.unwatch);
    else if (act.watch) {   // the Outliner listens for [data-watch] clicks page-wide (ui/screens/watch.js)
      const b = document.createElement('button'); b.hidden = true; b.dataset.watch = JSON.stringify(act.watch);
      document.body.append(b); b.click(); b.remove();
    }
  };
  const onCtx = (e) => {
    if (e.defaultPrevented) return;   // the map, alerts and toasts have their own right-click
    const t = e.target;
    if (t.closest?.('input, textarea, select, [contenteditable="true"]') || String(window.getSelection?.() ?? '')) return;   // copy and paste stay
    e.preventDefault();               // a game: never the browser's Back / Reload menu over the board
    close();
    const x = t.closest?.('[data-explain]'), w = t.closest?.('[data-why]');
    const hit = { ...linkOf(t.closest?.('[data-open], [data-good]')),
      explain: x?.dataset.explain ?? null, why: w?.dataset.why ?? null, inPanel: !!t.closest?.('#panel'), canBack: !!ctx.canBack?.(),
    };
    hit0 = hit;
    const m = menuFor(hit, envOf());
    if (!m.items.length) return;
    if (hit.open === 'diplomacy' && hit.args?.nation != null && agWeek !== (ctx.store?.snap?.week ?? 0) && ctx.detail) {   // actions need the agreements: fetch, then redraw this menu
      const wk = ctx.store?.snap?.week ?? 0;
      ctx.detail('agreements', null, {}).then((g) => { agCache = g; agWeek = wk; if (box && hit0 === hit) { shown = menuFor(hit, envOf()); render(shown); } }).catch(() => {});
    }
    box = document.createElement('div');
    box.setAttribute('role', 'menu');
    shown = m; render(m);
    document.body.append(box);
    const z = parseFloat(getComputedStyle(box).zoom) || 1, r = box.getBoundingClientRect();
    box.style.left = `${Math.max(4, Math.min(window.innerWidth - r.width - 4, e.clientX)) / z}px`;
    box.style.top = `${Math.max(4, Math.min(window.innerHeight - r.height - 4, e.clientY)) / z}px`;
    box.querySelector('button:not([disabled])')?.focus();
  };
  const onDown = (e) => { if (box && !box.contains(e.target)) close(); };   // a press elsewhere closes it (and still does its own thing)
  const onClick = (e) => {   // capture: a click in the menu never reaches the page under it
    if (!box || !box.contains(e.target)) return;
    e.stopPropagation();
    const lv = e.target.closest?.('[data-lvl]');
    if (lv) {   // a tariff step: send it and keep the menu open, so the player sees the order go in
      if (lv.disabled || lv.getAttribute('aria-pressed') === 'true') return;
      const level = Number(lv.dataset.lvl), dir = lv.dataset.dir;
      ctx.send({ kind: 'setTariffLevel', args: { good: lv.dataset.good, dir, level } });
      note = `Submitted: ${dir === 'import' ? 'imports' : 'exports'} to ${LEVEL_STEPS.find((s) => s.level === level)?.name ?? level}. It applies when the next week runs.`;
      render(shown);
      return;
    }
    const c2 = e.target.closest?.('[data-cm2]');
    if (c2) { const act = acts2[Number(c2.dataset.cm2)]; close(); if (act) run(act); return; }
    const b = e.target.closest?.('[data-cm]');
    if (!b || b.disabled) return;
    const act = acts[Number(b.dataset.cm)];
    if (act?.duty || act?.unwatch || act?.watch) {   // Consumption tax and Pin / Unpin: done here, the menu redraws to show the new state
      if (act.duty) { ctx.send({ kind: 'set_duty', args: act.duty }); note = `Submitted: consumption tax ${act.duty.rate > 0 ? `of ${Math.round(act.duty.rate * 100)}%` : 'removed'}. It applies when the next week runs.`; }
      else run(act);
      shown = menuFor(hit0, envOf());
      if (act.duty) shown.items = shown.items.map((x) => (x.act?.duty ? { ...x, off: 'submitted' } : x));
      render(shown);
      return;
    }
    close();
    if (act) run(act);
  };
  const onKey = (e) => {
    if (!box) return;
    if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const bs = [...box.querySelectorAll('button:not([disabled])')], i = bs.indexOf(document.activeElement);
    bs[(i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length]?.focus();
  };
  const onAway = () => close();
  document.addEventListener('contextmenu', onCtx);
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onAway); window.addEventListener('blur', onAway);
  return () => {
    close();
    document.removeEventListener('contextmenu', onCtx); document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true); window.removeEventListener('resize', onAway); window.removeEventListener('blur', onAway);
  };
}
