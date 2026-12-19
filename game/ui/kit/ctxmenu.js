// Right-click menus on everything the player can open (design/ai-and-ui.md). One page-wide handler reads what sits under the
// pointer: the nearest link ([data-open] + [data-args]) names a good, state, building, building type, nation, technology,
// law group, profession or screen; the nearest [data-explain] names a number. The menu offers the next steps a player takes
// from that thing (open it, see it on the map, trade orders, build more, pin it to the Outliner, explain it, Why?), plus
// Back and Close inside a side panel. The map's own state menu, alerts and toasts keep their own right-click (they handle
// it first and call preventDefault).
//
//   menuFor(hit, env) -> { title, icon, items: [{ label, icon, act, off? }] }   pure, tested (tests/ui-ctxmenu.test.js)
//   act: { open: [screen, args] } | { pin: explainId } | { why: ref } | { watch: w } | { back: true } | { close: true }
//   installCtxMenu(ctx)                                                         browser only; returns uninstall()
import { esc } from './html.js';
import { icon } from './icons.js';

const nameIn = (tables, table, id) => tables?.[table]?.rows?.find((r) => r.id === id)?.name ?? null;
const words = (id) => String(id ?? '').replace(/[_.-]+/g, ' ').replace(/^./, (c) => c.toUpperCase());
const SCREEN_NAMES = {
  map: 'Map', state: 'State', building: 'Buildings', registry: 'Building Registry', planner: 'Construction', works: 'Construction queue',
  good: 'Good', market: 'Market', trade: 'Trade', freight: 'Freight', overseas: 'Overseas', money: 'Money', workforce: 'Workforce',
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

function goodItems(good, state, env) {
  const F = facts(env), T = env.tables, gName = nameIn(T, 'goods', good) ?? words(good);
  const at = state ?? F.capital(), atName = at ? (nameIn(T, 'states', at) ?? at) : null;
  return { title: gName, icon: `g-${good}`, items: [
    it(`Open ${gName}${state ? ` in ${atName}` : ''}`, 'market', { open: ['good', state ? { good, state } : { good }] }),
    it('Prices on the map', 'map', { open: ['map', { overlay: 'prices', good }] }),
    it('Routes carrying it', 'wagon', { open: ['trade', { tab: 'routes', good }] }),
    it('Guarantee supply or ban exports', 'shield', { open: ['trade', { tab: 'overrides', good }] }),
    at ? it(`Watch its price in ${atName}`, 'pin', { watch: { kind: 'price', good, state: at } }) : null,
  ].filter(Boolean) };
}

function stateItems(state, env) {
  const F = facts(env), name = nameIn(env.tables, 'states', state) ?? state, mine = F.mine(state);
  return { title: name, icon: 'state', items: [
    it('Open the state', 'state', { open: ['state', { state }] }),
    it('Its markets', 'market', { open: ['state', { state, tab: 'markets' }] }),
    it('Its workforce', 'worker', { open: ['state', { state, tab: 'workforce' }] }),
    it('Its buildings', 'building', { open: ['state', { state, tab: 'buildings' }] }),
    it('Its people and city', 'people', { open: ['state', { state, tab: 'people' }] }),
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
    return { title: n, icon: 'diplomacy', items: [it(`Open ${n} in Diplomacy`, 'diplomacy', { open: ['diplomacy', { nation: a.nation }] })] };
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
    const fresh = s.items.filter((x) => { const key = stable(x.act ?? x.label); if (seen.has(key)) return false; seen.add(key); return true; });
    if (!fresh.length) return;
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
.cm hr { border: none; border-top: 1px solid var(--line); margin: 3px 2px; }
.cm .cm-h { font-size: 11.5px; color: var(--dim); padding: 1px 8px; }`;

/** installCtxMenu(ctx): ctx = app ctx plus back() / close() / canBack(). Returns uninstall(). Browser only. */
export function installCtxMenu(ctx) {
  if (typeof document === 'undefined') return () => {};
  if (!document.getElementById('cm-css')) { const s = document.createElement('style'); s.id = 'cm-css'; s.textContent = CSS; document.head.append(s); }
  let box = null, acts = [];
  const close = () => { box?.remove(); box = null; acts = []; };
  const run = (act) => {
    if (act.open) ctx.open(act.open[0], act.open[1] ?? {});
    else if (act.pin) ctx.pin(act.pin);
    else if (act.why) ctx.why(act.why);
    else if (act.back) ctx.back?.();
    else if (act.close) ctx.close?.();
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
    const o = t.closest?.('[data-open]'), x = t.closest?.('[data-explain]'), w = t.closest?.('[data-why]');
    let args = {};
    try { args = o?.dataset.args ? JSON.parse(o.dataset.args) : {}; } catch { args = {}; }
    const hit = {
      open: o?.dataset.open ?? null, args,
      explain: x?.dataset.explain ?? null, why: w?.dataset.why ?? null, inPanel: !!t.closest?.('#panel'), canBack: !!ctx.canBack?.(),
    };
    const m = menuFor(hit, { tables: ctx.tables, store: ctx.store, me: ctx.me });
    if (!m.items.length) return;
    box = document.createElement('div');
    box.className = 'cm'; box.setAttribute('role', 'menu');
    box.innerHTML = (m.title ? `<b>${m.icon ? icon(m.icon, { size: 16 }) : ''}${esc(m.title)}</b>` : '')
      + m.items.map((x, i) => {
        if (x.sep) return `<hr>${x.title ? `<span class="cm-h">${esc(x.title)}</span>` : ''}`;
        acts[i] = x.act;
        return `<button type="button" role="menuitem" data-cm="${i}"${x.off ? ` disabled title="${esc(x.off)}"` : ''}>${icon(x.icon, { size: 15 })}${esc(x.label)}${x.off ? `<small>${esc(x.off)}</small>` : ''}</button>`;
      }).join('');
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
    const b = e.target.closest?.('[data-cm]');
    if (!b || b.disabled) return;
    const act = acts[Number(b.dataset.cm)];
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
