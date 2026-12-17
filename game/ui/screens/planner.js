// Construction: pick a building on the left, see what it is and where it pays, build in the best state, watch the works queue.
//   left   building picker (icon tiles by group, site count badge, locked ones greyed)
//   top    the chosen building: cost, what it makes, methods, one investor chip
//   middle one row per state, best first: room, free workers, expected balance a week per level (V3's Balance), investors' view, one Build button.
//          The government may always build where there is room: investors' figures inform, they never block
//   bottom the works queue: under-way projects, then waiting state projects with move up / down and cancel (state_build_move,
//          state_build_cancel; a waiting project has been paid nothing, so cancelling it costs nothing)
import { esc } from '../kit/html.js';
import { sortRows, nextSort, sortAttrs, sortMark, SORT_CSS } from '../kit/sort.js';
import { money, num, pct, kHeads } from '../kit/fmt.js';
import { icon } from '../kit/icons.js';
import { goodName, stateName } from '../kit/pricetip.js';
import { buildingIcon } from './goodcard.js';
import { openDialog } from '../kit/dialog.js';
import { knownFn } from './building.js';
import { siteModel } from './bmodel.js';

export const id = 'planner';
const reasons = {
  law: 'Your Economic System law does not let the state build this.',
  law_share: 'Private construction first: while private projects wait, your Economic System guarantees the state only its share (Traditionalism 75%, Laissez-faire 25%, Interventionism 50%, Command Economy 90%).',
  locked: 'Research the technology that unlocks this building first.',
  full: 'The construction queue is full. Wait for a project to start, or cancel one.',
  not_own: 'This state is not yours.',
  no_leg: 'No rail connection here can take another level.',
  bad_leg: 'This rail connection cannot be built. Try another state.',
  unknown_type: 'The government cannot build this building.',
  unknown_state: 'This state is no longer available.',
  range: 'The number of levels is out of range.',
  duplicate: 'This building type is already subsidised.',
  limit: 'You already subsidise as many building types as allowed.',
  no_fiscal: 'This scenario has no treasury.',
};
const reason = code => reasons[code] ?? ('Not possible: ' + code);
const link = (name, screen, args = {}) =>
  `<button type="button" class="lnk" data-open="${screen}" data-args="${esc(JSON.stringify(args))}">${esc(name)}</button>`;
const action = (name, cmd) => `<button type="button" class="bp-action" data-plan-action="${cmd}">${esc(name)}</button>`;

/** compareStates(ctx, quote) -> one row per state with the player's sites of this type (kept for other screens). */
export function compareStates(ctx, quote) {
  const { store, tables, args } = ctx;
  const ids = store.static.ids, a = store.snap.arrays;
  const goods = ids.goods, g = goods.indexOf(args.good);
  const rows = new Map(quote.states.map(q => {
    const s = ids.states.indexOf(q.state);
    return [s, { ...q, name: stateName(tables, q.state), sites: [], levels: 0, profit: 0,
      price: g < 0 ? null : a.price?.[s * goods.length + g] }];
  }));
  (store.lists.buildings ?? []).forEach((b, i) => {
    const row = rows.get(b.state);
    if (!row || b.type !== args.type) return;
    const lvN = a.bLevels?.[i] ?? a.bBuilt?.[i];   // V3WAY s.5: whole levels built
    row.sites.push({ id: b.id, levels: lvN, profit: a.bProfit?.[i] });
    row.levels += lvN ?? 0;
    row.profit += a.bProfit?.[i] ?? 0;
  });
  return [...rows.values()];
}

// ---- investors' view: where the opportunity is, why investors act or wait, what you can do
const HOLD = {
  below_hurdle: ['Balance too low', 'Investors expect too small a weekly balance for what a level costs, so they will not build it themselves. The government can still build it.'],
  limit: ['No room', 'Every level this state has room for is already built.'],
  no_imports: ['Not needed', 'The state already makes all it buys of this good, so a new level would have no buyers.'],
  state_return: ['Better elsewhere', 'Investors would rather build it in other states. The government can still build it here.'],
  mothballed: ['Idle levels first', 'Idle levels here reopen before anything new is built.'],
  no_staff: ['Too few workers', 'Too few local recruits to staff one level.'],
};

/** mainGood(tables, type) -> the first output good of the type's methods (what it makes). */
function mainGood(tables, type) {
  for (const m of tables?.methods?.rows ?? []) if (m.building === type) { const o = (m.outputs ?? []).find((x) => x.qty > 0); if (o) return o.good; }
  return null;
}

/** fixHtml(ctx, inv, r, others) -> what the player can do about this state's verdict (small buttons; shown unfolded only). */
function fixHtml(ctx, inv, r, others) {
  const t = ctx.args.type, out = [];
  const better = others.filter((x) => x.state !== r.state && x.candidate && !x.hold);
  const roomy = others.filter((x) => x.state !== r.state && (x.room == null || x.room >= inv.minSize));
  switch (r.hold) {
    case 'below_hurdle':
      out.push(link('Lower the bank rate', 'money', { tab: 'central' }));
      break;
    case 'limit':
      if (roomy.length) out.push(...roomy.slice(0, 3).map((x) => link(`See ${stateName(ctx.tables, x.state)} (has room)`, 'state', { state: x.state, tab: 'buildings' })));
      out.push(link('Show deposits on the map', 'map', { overlay: 'resources' }));
      if (inv.limitOf) out.push(link(`Import ${goodName(ctx.tables, inv.limitOf)} instead`, 'trade', { tab: 'routes', good: inv.limitOf }));
      break;
    case 'no_imports': out.push(link('See exports of this good', 'trade', { tab: 'goods', good: mainGood(ctx.tables, t) })); break;
    case 'state_return': if (better.length) out.push(...better.slice(0, 2).map((x) => link(`See ${stateName(ctx.tables, x.state)} (investors build there)`, 'state', { state: x.state, tab: 'buildings' }))); break;
    case 'mothballed': out.push(link('See the idle buildings', 'state', { state: r.state, tab: 'buildings' })); break;
    case 'no_staff': out.push(link('See workers here', 'workforce', { state: r.state }), link('Open Population', 'population', {})); break;
    default: break;
  }
  return out.join(' ');
}

const typeName = (ctx, type) => ctx.tables?.buildings?.rows?.find(b => b.id === type)?.name ?? type;
const subsidyRate = 0.05, subsidyWeeks = 260;

/** lockNote(tables, type) -> "Needs Water-frame spinning (P-27) first: …" when its first method waits on a tech, else null. Pure. */
export function lockNote(tables, type) {
  const b = tables?.buildings?.rows?.find((x) => x.id === type);
  const ms = (tables?.methods?.rows ?? []).filter((m) => m.building === type);
  const free = !ms.length || ms.some((m) => !m.needs?.length);   // a method with no tech: only the building's own unlock gates it
  const t = b?.unlockTechs?.[0] ?? (free ? null : ms.map((m) => m.needs?.[0]).find(Boolean));
  if (!t) return null;
  const nm = tables.techs?.rows?.find((x) => x.id === t)?.name ?? t;
  return b?.unlockTechs?.length ? `Needs ${nm} (${t}) first. Check the Technology.`
    : `Every way of running it needs a tech: research ${nm} (${t}) to open its first production method.`;
}

// ---- the pieces of the screen (pure HTML strings)

/** chipHtml(kind, text, iconId, title) -> one toned chip; the icon is its second signal (colour never alone). */
const chipHtml = (kind, text, iconId, title = '') =>
  `<span class="pn-chip pn-${kind}"${title ? ` title="${esc(title)}"` : ''}>${icon(iconId, { size: 14 })}<span>${esc(text)}</span></span>`;

/** isLocked(ctx, type) -> true when the type itself, or every way of running it, waits on a tech the player lacks. */
export function isLocked(ctx, type) {
  const known = knownFn(ctx.store, ctx.me);
  if (!known) return false;
  const row = ctx.tables?.buildings?.rows?.find(b => b.id === type);
  if ((row?.unlockTechs ?? []).some(x => !known(x))) return true;
  const ms = (ctx.tables?.methods?.rows ?? []).filter(m => m.building === type);
  return ms.length > 0 && ms.every(m => (m.needs ?? []).some(x => !known(x)));
}

/** siteCounts(ctx) -> Map(type -> the player's buildings of that type). */
function siteCounts(ctx) {
  const out = new Map(), sn = ctx.store?.static?.stateNation;
  for (const b of ctx.store?.lists?.buildings ?? []) if (!sn || sn[b.state] === ctx.me) out.set(b.type, (out.get(b.type) ?? 0) + 1);
  return out;
}

/** pickerHtml(ctx) -> the left column: icon tiles by group; the chosen type highlighted; locked ones greyed. */
export function pickerHtml(ctx) {
  const rows = ctx.tables?.buildings?.rows ?? [], counts = siteCounts(ctx), sel = ctx.args?.type, sid = ctx.args?.state;
  const groups = new Map();
  for (const r of rows) {
    const [head, ...rest] = String(r.group ?? 'Other').split(':');
    if (!groups.has(head)) groups.set(head, { note: rest.join(':').trim(), list: [] });
    groups.get(head).list.push(r);
  }
  return `<nav class="pn-picker" aria-label="Buildings">${[...groups].map(([head, g]) =>
    `<h3 title="${esc(g.note)}">${esc(head)}</h3><div class="pn-tiles">${g.list.map(r => {
      const locked = isLocked(ctx, r.id), n = counts.get(r.id) ?? 0;
      const tip = locked ? (lockNote(ctx.tables, r.id) ?? 'Locked: check the Technology.') : `${r.name ?? r.id}${n ? ` · you have ${n}` : ''}`;
      return `<button type="button" class="pn-tile${r.id === sel ? ' on' : ''}${locked ? ' locked' : ''}" data-open="planner" data-args="${esc(JSON.stringify(sid ? { type: r.id, state: sid } : { type: r.id }))}" title="${esc(tip)}" aria-pressed="${r.id === sel}">`
        + `${icon(buildingIcon(r.id), { size: 40 })}<span class="pn-tn">${esc(r.name ?? r.id)}</span>`
        + (locked ? `<span class="pn-badge lk">${icon('lock', { size: 11 })}</span>` : n ? `<span class="pn-badge" title="${n} built">${num(n)}</span>` : '') + '</button>';
    }).join('')}</div>`).join('')}</nav>`;
}

/** investorChip(ctx, q) -> ONE chip for the investors' verdict; the long explanation is its tooltip. */
export function investorChip(ctx, q) {
  const inv = q?.investors;
  if (!inv) return '';
  const { tables, store, me } = ctx, known = knownFn(store, me);
  const techName = (x) => tables.techs?.rows?.find((r) => r.id === x)?.name ?? x;
  if (inv.public) return chipHtml('info', 'Only the government builds this', 'treasury', 'Private investors never build this type. Pick a state below and press Build.');
  const missing = (inv.unlockTechs ?? []).filter((x) => known && !known(x));
  if (missing.length) return chipHtml('neg', `Locked: research ${missing.map(techName).join(', ')}`, 'lock', 'Nobody can build it until you research ' + missing.map(techName).join(', ') + '.');
  const go = inv.states.filter((r) => r.candidate && !r.hold);
  const lc = (st) => { const x = q.states?.find((y) => y.state === st); return x?.cost != null && q.size > 0 ? x.cost / q.size : null; };
  const best = inv.states.map((r) => ({ r, ...balOf(r, lc(r.state)) })).filter((x) => x.bal != null).sort((a, b) => b.bal - a.bal)[0];
  const bestWhy = best ? ` Best expected balance ${money(best.bal)} a week per level, in ${stateName(tables, best.r.state)}${best.need != null ? `; investors want at least ${money(best.need)}` : ''}.` : '';
  if (go.length) {
    const where = go.length === 1 ? stateName(tables, go[0].state) : `${go.length} states`;
    return chipHtml('pos', `Investors will build in ${where}`, 'crane', `Private investors find it worth building in ${go.length} of your ${inv.states.length} states.${bestWhy}`);
  }
  const tally = new Map();
  for (const r of inv.states) if (r.candidate && r.hold) tally.set(r.hold, (tally.get(r.hold) ?? 0) + 1);
  const top = [...tally].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!top) return chipHtml('neutral', 'No investor figures yet', 'info', 'Investors have no figures for this type yet.');
  return chipHtml('warn', `Investors won't build: ${HOLD[top]?.[0].toLowerCase() ?? top}`, 'timer', `${HOLD[top]?.[1] ?? top} Investors are not building in any of your ${inv.states.length} states.${bestWhy}`);
}

/** subsidyHtml(ctx, q, view) -> the national subsidy for this building type: a separate policy, not a way to build.
 *  Shows "Subsidised" with Stop, or a Subsidise button, or why it cannot be subsidised. Nothing for government-only types. */
export function subsidyHtml(ctx, q, view = {}) {
  const sb = q?.subsidy, type = ctx.args?.type;
  if (!sb || q?.investors?.public || !type) return '';
  const name = typeName(ctx, type);
  const on = (sb.active ?? []).find((x) => x.type === type && x.kind === 'subsidy');
  const what = `The treasury pays every privately owned ${name} in your nation ${pct(sb.rate ?? subsidyRate)} of its sales each week, so investors earn more and build sooner. It does not build anything itself.`;
  const head = `<span class="pn-sbh">${icon('coin', { size: 16 })}Subsidy</span>`;
  if (on) return `<div class="pn-sub on" title="${esc(what)}">${head}${chipHtml('pos', `Subsidised: ${pct(on.rate ?? sb.rate)} of sales`, 'check')}<button type="button" class="pn-subbtn stop" data-sub-stop="${esc(String(on.id))}"${view.order ? ' disabled' : ''}>${icon('cross', { size: 14 })}Stop subsidy</button></div>`;
  const why = sb.reason ? reason(sb.reason) : !sb.eligible ? `You have no privately owned ${name} yet; a subsidy would pay nobody until investors build one.` : '';
  const btn = `<button type="button" class="pn-subbtn" data-plan-action="nudge"${why || view.order ? ` disabled` : ''} title="${esc(why || what)}">${icon('coin', { size: 15 })}Subsidise ${esc(name)}</button>`;
  const cost = sb.eligible && sb.weekly >= 0.5 ? `<span class="pn-dim">about ${esc(money(sb.weekly ?? 0))} a week for ${num(sb.eligible)} building${sb.eligible === 1 ? '' : 's'} now</span>` : '';
  return `<div class="pn-sub" title="${esc(what)}">${head}${btn}${cost}</div>`;
}

/** Mean of the numbers that are finite (null when none). */
const avgOf = (xs) => { const v = xs.filter((x) => Number.isFinite(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const medianOf = (xs) => { const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b); return v.length ? v[v.length >> 1] : null; };

/** PRESETS: the quantity buttons (Max builds up to the room a state has left). */
export const PRESETS = [1, 5, 10, 'max'];

/** balOf(inv) -> { bal, need }: a new level's expected Balance a week (V3: revenue − inputs − wages) = yearly return x cost per level / 52,
 *  and the Balance a week private investors want before they build (their hurdle x cost / 52). null where unknown. */
export function balOf(r, levelCost = null) {
  const ret = r?.ret ?? r?.ownRet ?? null, cost = r?.cost ?? levelCost;
  const ok = (x) => x != null && Number.isFinite(x);
  return { bal: ok(ret) && ok(cost) ? ret * cost / 52 : null, need: ok(r?.hurdle) && ok(cost) ? r.hurdle * cost / 52 : null };
}

/** typeFigures(ctx, q) -> the figures on the stat tiles: best expected balance a week per level, V3 productivity of what stands (£ per worker a year), build time, cost per level. */
export function typeFigures(ctx, q, rows = stateRows(ctx, q)) {
  const rets = rows.map((r) => r.ret).filter((x) => Number.isFinite(x)), pws = rows.map((r) => r.pw).filter((x) => Number.isFinite(x));
  const sites = siteModel(ctx.store, ctx.tables, ctx.me).filter((s) => s.type === q.type);
  const prods = sites.map((s) => s.productivity).filter((x) => Number.isFinite(x));
  const bals = rows.map((r) => r.bal).filter((x) => Number.isFinite(x));
  return { ret: rets.length ? Math.max(...rets) : null, pw: pws.length ? Math.max(...pws) : null, bal: bals.length ? Math.max(...bals) : null,
    productivity: prods.length ? avgOf(prods) : null,   // V3 Productivity (siteModel), £ a year per 1,000 workers (the wage unit) weeks: medianOf((q.states ?? []).map((s) => s.weeks)),
    perLevel: medianOf((q.states ?? []).map((s) => (s.cost != null && q.size > 0 ? s.cost / q.size : null))) };
}

/** heroHtml(ctx, q, view) -> the chosen building: tile, name with "change", cost line, stat tiles, quantity presets, investors' chip, subsidy. */
function heroHtml(ctx, q, view) {
  const { args, tables } = ctx, type = args.type, b = tables.buildings?.rows?.find(r => r.id === type);
  const known = knownFn(ctx.store, ctx.me), good = args.good && goodName(tables, args.good);
  const ms = (tables.methods?.rows ?? []).filter(m => m.building === type);
  const techName = (x) => tables.techs?.rows?.find((r) => r.id === x)?.name ?? x;
  const later = known ? ms.filter(m => (m.needs ?? []).length && !m.needs.every(x => known(x))) : [];
  const laterTechs = [...new Set(later.flatMap(m => m.needs.filter(x => !known(x))))];
  const note = laterTechs.length ? `<p class="pn-dim">${icon('rp', { size: 14 })}Better production methods to come: ${laterTechs.slice(0, 3).map(x => link(techName(x), 'techtree', { tech: x })).join(' ')}${laterTechs.length > 3 ? ` +${laterTechs.length - 3}` : ''}</p>` : '';
  const f = typeFigures(ctx, q), n = view.max ? null : view.size;
  const costLine = f.perLevel != null ? `${money(f.perLevel)} per level${n ? ` · ${num(n)} level${n === 1 ? '' : 's'} = ${money(f.perLevel * n)}` : ''}${f.weeks ? ` · ${num(f.weeks)} weeks` : ''}` : (b?.build?.cost != null ? `${money(b.build.cost)} per level (design cost)` : '');
  const tile = (cls, big, small, tip) => `<div class="st ${cls}" title="${esc(tip)}"><b>${big}</b><span>${small}</span></div>`;
  const tiles = `<div class="bl-tiles pn-tiles">`
    + tile(f.bal > 0 ? 'pos' : f.bal < 0 ? 'neg' : '', f.bal != null ? esc(money(f.bal)) : '—', 'balance/wk per level', 'Balance = revenue − inputs − wages, a week. Expected for one new level, best state shown.')
    + tile('', f.productivity != null ? esc(money(f.productivity)) : '—', 'productivity/yr per 1k workers', 'Productivity (as in Victoria 3) = (revenue − inputs) ÷ workers × 52: the value 1,000 workers add in a year. Average of the ones you already have.')
    + tile('gold', f.weeks != null ? `${num(f.weeks)} wks` : '—', 'build time', 'Weeks to build a level')
    + `</div>`;
  const presets = `<div class="pn-presets" role="group" aria-label="levels per order"><span>Levels</span>${PRESETS.map((p) => `<button type="button" data-size="${p}" class="${(p === 'max' ? view.max : !view.max && view.size === p) ? 'on' : ''}" aria-pressed="${p === 'max' ? !!view.max : !view.max && view.size === p}"${p === 'max' ? ' title="Build as many levels as each state has room for"' : ''}>${p === 'max' ? 'Max' : p}</button>`).join('')}`
    + `<button type="button" class="pn-all" data-build-all title="Queue government construction in every state that has room, up to the queue limit">${icon('crane', { size: 14 })}Build in every state with room</button></div>`;
  return `<header class="pn-hero">${icon(buildingIcon(type), { size: 48 })}<div class="pn-hd"><h2>${esc(typeName(ctx, type))} <button type="button" class="pn-change" data-pick="1" aria-expanded="${!!view.pick}">change ▾</button></h2>`
    + `<div class="pn-dim">${esc(costLine)}${good ? ` · ${args.role === 'input' ? 'uses' : 'for'} ${esc(good)}` : ''}</div></div>${good ? `<div class="pn-side"><button type="button" class="lnk" data-return-good>Back to ${esc(good)}</button></div>` : ''}</header>`
    + tiles + presets + `<div class="pn-line">${investorChip(ctx, q)}</div>${subsidyHtml(ctx, q, view)}${note}`;
}

function staffingText(r) {
  if (!(r.staffPerUnit > 0) || r.staffFree == null) return '';
  const pool = r.staffPool > 0 ? ` Includes ${kHeads(r.staffPool)} peasants who can switch jobs. Wages and land laws affect how quickly they join.` : '';
  return `One level needs ${kHeads(r.staffPerUnit)} ${r.staffProf ?? 'workers'}. Up to ${kHeads(r.staffFree)} local workers can fill those jobs.${pool}`;
}

/** blockOf(q, r) -> why this state cannot be built in { key, icon, label, why }, or null when it can. */
function blockOf(s, r, roomLv, cap) {
  const hold = r?.hold;
  // under a law that reserves the industry for investors, the useful reason is the investors' own one (no room, no workers…)
  const priv = s.reason === 'law';
  if (s.reason && !priv) {
    const m = { locked: ['lock', 'Locked'], not_own: ['state', 'Not yours'], law: ['lock', 'Reserved'], law_share: ['lock', 'State share full'], full: ['timer', 'Queue full'] }[s.reason] ?? ['cross', 'Unavailable'];
    return { key: s.reason, icon: m[0], label: m[1], why: reason(s.reason) };
  }
  if (hold === 'limit' || cap === 0 || (cap != null && roomLv != null && roomLv < 1)) return { key: 'room', icon: 'barred-gate', label: 'No room', why: HOLD.limit[1] };
  if (hold === 'no_staff') return { key: 'staff', icon: 'worker', label: r.staffFree > 0 ? 'Too few workers' : 'No workers', why: staffingText(r) || HOLD.no_staff[1] };
  if (hold === 'below_hurdle' || hold === 'state_return' || (hold == null && r?.ret != null && r?.hurdle != null && r.ret < r.hurdle))
    return { key: 'pay', icon: 'cracked-coin', label: (HOLD[hold] ?? HOLD.below_hurdle)[0], why: (HOLD[hold] ?? HOLD.below_hurdle)[1], info: true };   // investors' view only: never blocks the government
  if (hold === 'no_imports') return { key: 'need', icon: 'info', label: 'Not needed', why: HOLD.no_imports[1] };
  if (hold === 'mothballed') return { key: 'idle', icon: 'gear-idle', label: 'Idle levels first', why: HOLD.mothballed[1] };
  if (priv) return { key: 'private', icon: 'crane', label: 'Investors will build', why: 'Private investors find it worth building here.', good: true };
  return null;
}

/** BUILD_OFF: why the government's Build button is greyed, by order refusal code (short label for the tooltip head). */
const BUILD_OFF = { law: 'Infrastructure only', law_share: 'Private construction first', locked: 'Locked', not_own: 'Not your state', full: 'Queue full' };

/** stateRows(ctx, q) -> one model per state, best first: buildable ones by return, then the rest by return. */
export function stateRows(ctx, q) {
  const invBy = new Map((q?.investors?.states ?? []).map(r => [r.state, r]));
  const A = ctx.store?.snap?.arrays ?? {}, ids = ctx.store?.static?.ids?.states ?? [], list = ctx.store?.lists?.buildings ?? [];
  const built = new Map();   // state id -> levels of this type built
  list.forEach((bd, i) => { if (bd.type === q?.type) { const id = ids[bd.state]; built.set(id, (built.get(id) ?? 0) + (A.bLevels?.[i] || A.bBuilt?.[i] || 0)); } });
  const rows = (q?.states ?? []).map(s => {
    const r = invBy.get(s.state) ?? null;
    const ret = r?.ret ?? r?.ownRet ?? null, hurdle = r?.hurdle ?? null;
    const cap = r?.cap ?? null, roomLv = r?.room == null ? null : Math.floor(r.room + 1e-9);
    const block = blockOf(s, r, roomLv, cap), open = block?.key !== 'room';   // only a full state stops the government; the rest is the investors' view
    const { bal, need } = balOf(r, s.cost != null && q.size > 0 ? s.cost / q.size : null);
    const pw = r?.exp > 0 && r?.staffPerUnit > 0 ? r.exp / r.staffPerUnit : null;   // balance a year per 1,000 workers (the wage unit): expected yearly profit of a level / its staff in thousands
    return { state: s.state, name: stateName(ctx.tables, s.state), q: s, inv: r, ret, hurdle, cap, room: roomLv, limitKind: q?.investors?.limitKind ?? null, built: built.get(s.state) ?? 0, pw, bal, need,
      staffPool: r?.staffPool, staffPerUnit: r?.staffPerUnit, staffFree: r?.staffFree ?? null, staffProf: r?.staffProf ?? null, cost: s.cost, block, buildable: open && !s.reason, canBuild: !s.reason && block?.key !== 'room' };
  });
  const key = r => r.bal ?? -Infinity;
  return rows.sort((a, b) => (b.buildable - a.buildable) || (key(b) - key(a)) || a.name.localeCompare(b.name));
}

/** balanceCell(row) -> a new level's expected Balance a week with its arrow: ▲ above zero, ▼ below (colour never alone).
 *  The tooltip says what private investors want before they build it themselves. */
function balanceCell(r) {
  if (r.bal == null) return '<span class="pn-dim">—</span>';
  const up = r.bal >= 0, inv = r.need == null ? '' : ` Private investors build it themselves only above ${money(r.need)} a week (${r.bal >= r.need ? 'met' : 'not met'}).`;
  const tip = `Expected Balance of one new level: ${money(r.bal)} a week (revenue − inputs − wages).${inv}`;
  return `<span class="pn-ret ${up ? 'ok' : 'bad'}" title="${esc(tip)}"><b>${up ? '▲' : '▼'} ${esc(money(r.bal))}</b></span>`;
}

/** roomCell(row) -> levels in use / whole levels the state has room for ("6/24"), the same figures as the No room check:
 *  the limit is shared by every building on that land or deposit (farms and potato farms share arable land) and
 *  counts levels under construction; only whole free levels can be built. The tooltip splits what uses the room. */
function roomCell(r) {
  if (r.cap == null) return `<span class="pn-room" title="${num(r.built, 0)} built; no level limit"><b>${num(r.built, 0)}</b></span>`;
  const cap = Math.floor(r.cap + 1e-9), left = Math.max(0, Math.min(cap, r.room ?? 0)), used = cap - left;
  const what = { land: 'land', deposit: 'deposit', harbour: 'harbour' }[r.limitKind] ?? null;
  const other = Math.max(0, Math.round(used - r.built));
  const tip = `Room for ${num(cap, 0)} level${cap === 1 ? '' : 's'}${what ? ` (${what})` : ''} in this state: ${num(r.built, 0)} used by this type`
    + (other > 0 ? `, ${num(other, 0)} by other buildings${what ? ` on the same ${what}` : ''} or building sites` : '')
    + `; ${num(left, 0)} free.`;
  return `<span class="pn-room" title="${esc(tip)}"><b>${num(used, 0)}</b>/${num(cap, 0)}</span>`;
}

const ECON_NAME = ['Traditionalism', 'Laissez-faire', 'Interventionism', 'Command Economy'];

/** buildFace(ctx, q, r, view) -> { label, icon, why, off } the Build button's face: the order, or the reason it is greyed. */
export function buildFace(ctx, q, r, view) {
  const size = orderSize(r, view);
  if (r.canBuild) return { label: `Build ×${num(size)}`, icon: 'crane', off: false, size, why: `The government builds ${num(size)} new level${size === 1 ? '' : 's'} here, paid from the budget${r.cost != null ? `: about ${money(perLevel(r, q) * size)}` : ''}.` };
  const code = r.q.reason, offWhy = code ? reason(code) : (r.block?.why ?? '');
  const techName = (x) => ctx.tables?.techs?.rows?.find((t) => t.id === x)?.name ?? x;
  const known = knownFn(ctx.store, ctx.me), missing = (q.investors?.unlockTechs ?? []).filter((x) => known && !known(x));
  const label = code === 'law' ? `Law: ${ECON_NAME[ctx.store?.snap?.arrays?.econ?.[ctx.me]] ?? 'reserved'}` : code === 'law_share' ? 'State share full'
    : code === 'locked' ? (missing.length ? `Needs ${techName(missing[0])}` : 'Locked') : code === 'full' ? 'Queue full' : code === 'not_own' ? 'Not yours' : code ? 'Unavailable' : (r.block?.label ?? 'Unavailable');
  return { label, icon: 'lock', off: true, size, why: `${BUILD_OFF[code] ?? r.block?.label ?? 'Cannot build'}: ${offWhy}` };
}

/** orderSize(row, view) -> the levels a Build order adds in this state: the preset, or (Max) all the room, never more than the room. */
export const orderSize = (r, view) => {
  const want = view.max ? Math.max(1, r.room ?? 1) : view.size;
  return r.room != null && r.room >= 1 ? Math.min(want, r.room) : want;
};
const perLevel = (r, q) => (r.cost != null && q.size > 0 ? r.cost / q.size : null);

/** unfoldHtml(ctx, q, r, view) -> what a clicked row shows: the fixes, materials, funding, subsidy, projects under way. */
function unfoldHtml(ctx, q, r, view) {
  const { tables } = ctx, s = r.q, inv = q.investors;
  const fixes = inv && r.inv && !inv.public && r.inv.candidate ? fixHtml(ctx, inv, r.inv, inv.states) : '';
  const alt = s.reason === 'locked' ? link('Open Technology', 'techtree', {}) : (s.reason === 'law' || s.reason === 'law_share') ? link('Open Laws (Economic System)', 'laws', { tab: 'laws' }) : '';
  const mats = (s.materials ?? []).length ? `<div class="pn-line"><span class="pn-dim">Materials for ${num(q.size)} level${q.size === 1 ? '' : 's'}</span> ${s.materials.map(m => link(goodName(tables, m.good) + ' × ' + num(m.qty), 'market', { good: m.good })).join(' ')}</div>` : '';
  const short = (s.materials ?? []).filter(m => m.shortage).map(m => goodName(tables, m.good));
  const fund = s.reason ? '' : `<div class="pn-line pn-facts"><span>${icon('coin', { size: 14 })}First month <b>${esc(money(s.need))}</b></span><span>${icon('treasury', { size: 14 })}Treasury can spend <b>${esc(money(q.room))}</b></span><span>${icon('crane', { size: 14 })}Construction budget <b>${esc(pct(q.allocation))}</b></span>${s.weeks ? `<span>${icon('timer', { size: 14 })}Takes <b>${num(s.weeks)} weeks</b></span>` : ''}${s.end ? `<span>${icon('rail', { size: 14 })}Rail to ${esc(stateName(tables, s.end))}</span>` : ''}</div>
    ${!q.allocation ? `<div class="pn-line pn-warn">${icon('warning', { size: 14 })}Government construction has no budget: a project would wait in the queue. ${link('Open Budget', 'money', { tab: 'budget' })}</div>` : ''}`;
  const shortage = short.length ? `<div class="pn-line pn-warn">${icon('warning', { size: 14 })}${esc(short.join(', '))} in short supply (price +75%): building runs at half speed.</div>` : '';
  const projects = (s.projects ?? []).map(p => `<div class="pn-line">${icon('crane', { size: 14 })}${p.public ? 'Government' : 'Private'} project ${p.stalled ? 'stalled, short of money' : 'under construction'}${p.work == null ? '' : ': ' + pct(p.work) + ' done'}</div>`).join('');
  const out = s.outcome ? `<div class="pn-line pn-dim">Last government project here (week ${s.outcome.week}): ${s.outcome.abandoned ? 'abandoned after ' + s.outcome.stuck + ' weeks without progress' : 'completed'}</div>` : '';
  const why = s.reason ? reason(s.reason) : r.block?.why ?? '';
  const staffing = staffingText(r);
  return `<div class="pn-open"><div class="pn-line"><b>${esc(r.name)}</b>${why ? `<span class="pn-dim">${esc(why)}</span>` : ''}</div>
    ${staffing && why !== staffing ? `<div class="pn-line pn-dim">${esc(staffing)}</div>` : ''}
    ${fixes || alt ? `<div class="pn-line pn-fixes">${fixes} ${alt}</div>` : ''}${mats}${fund}${shortage}${projects}${out}</div>`;
}

/** statesHtml(ctx, q, view) -> the table: one row per state, best first; every column sorts. */
function statesHtml(ctx, q, view) {
  const rows = sortRows(stateRows(ctx, q), pnSort, { name: r => r.name, room: r => (r.cap == null ? r.built : r.room ?? 0), staff: r => r.staffFree, ret: r => r.bal, pw: r => r.pw, inv: r => (r.inv?.candidate && !r.block ? 2 : r.inv?.candidate ? 1 : 0) });
  const sh = (k, label) => sortAttrs('planner', k, pnSort, label);
  const body = rows.map(r => {
    const open = view.state === r.state && !view.order;
    const face = buildFace(ctx, q, r, view), sel = open && !face.off;
    const act = `<button type="button" class="pn-build${sel ? ' sel' : ''}" data-build="${esc(r.state)}" title="${esc(face.why)}"${face.off || view.order ? ' disabled' : ''}>${icon(face.icon, { size: 13 })}${esc(sel && r.cost != null ? `Build ${num(face.size)} · ${money(perLevel(r, q) * face.size)}` : face.label)}</button>`;
    const inv = r.block && r.block.key !== r.q.reason && !r.block.good ? chipHtml(r.block.key === 'room' ? 'warn' : 'neutral', r.block.label, r.block.icon, r.block.why)
      : r.inv?.candidate && !r.block ? `<span class="pn-yes" title="Private investors find it worth building here">${icon('check', { size: 14, label: 'investors will build' })}</span>` : r.inv?.candidate ? `<span class="pn-dim" title="${esc(r.block?.why ?? '')}">◐</span>` : '<span class="pn-dim">—</span>';
    const free = r.staffFree != null ? `<span title="${esc(staffingText(r))}"><b>${esc(kHeads(r.staffFree))}</b></span>` : '<span class="pn-dim">—</span>';
    return `<tr class="pn-row${open ? ' open' : ''}${face.off ? ' blocked' : ''}" data-row="${esc(r.state)}" aria-expanded="${open}">
      <td class="l"><button type="button" class="pn-sl" data-open="state" data-args="${esc(JSON.stringify({ state: r.state, tab: 'buildings' }))}">${esc(r.name)}</button></td>
      <td>${roomCell(r)}</td><td>${free}</td><td>${balanceCell(r)}</td><td>${r.pw != null ? esc(money(r.pw)) : '<span class="pn-dim">—</span>'}</td><td>${inv}</td><td class="act">${act}</td></tr>`
      + (open ? `<tr class="pn-more"><td colspan="7">${unfoldHtml(ctx, q, r, view)}</td></tr>` : '');
  }).join('');
  return `<div class="pn-table"><table><thead><tr><th class="l" ${sh('name', 'State')}>State${sortMark(pnSort, 'name')}</th><th ${sh('room', 'levels in use (this and other buildings sharing the land or deposit, and building sites) / whole levels the state has room for')}>Room${sortMark(pnSort, 'room')}</th><th ${sh('staff', 'Local workers who could fill new jobs')}>${icon('worker', { size: 13, label: 'free workers' })}Free${sortMark(pnSort, 'staff')}</th>
    <th ${sh('ret', 'Expected Balance of one new level a week: revenue − inputs − wages')}>Balance/wk${sortMark(pnSort, 'ret')}</th><th ${sh('pw', 'Expected balance a year per 1,000 workers of a new level')}>£/1k wkr${sortMark(pnSort, 'pw')}</th><th ${sh('inv', 'what private investors make of this state')}>Inv.${sortMark(pnSort, 'inv')}</th><th>Build</th></tr></thead><tbody>${body}</tbody></table></div>
    <p class="pn-dim">Best states first. <b>Build</b> has the government build it, paid from the budget; you can always build where there is room. Private investors build on their own when the balance is high enough for the cost. Click a row for materials, funding and fixes.</p>`;
}

/** queueHtml(ctx, q, view) -> the works queue: projects under way in your states, then state projects waiting for money. */
export function queueHtml(ctx, q, view) {
  const { tables } = ctx, all = !!view.queueAll;
  const under = (q.states ?? []).flatMap(s => (s.projects ?? []).map(p => ({ type: q.type, state: s.state, weeks: s.weeks, p })));
  const items = under.map(x => {
    const left = x.p.work == null || !x.weeks ? null : Math.max(1, Math.ceil(x.weeks * (1 - x.p.work)));
    return `<li class="pn-q">${icon(buildingIcon(x.type), { size: 24 })}<span class="pn-qs">${esc(stateName(tables, x.state))}</span>
      <span class="pn-prog" title="${x.p.work == null ? '' : pct(x.p.work) + ' built'}"><i style="width:${((x.p.work ?? 0) * 100).toFixed(0)}%"></i></span>
      <span class="pn-qw">${x.p.stalled ? `${icon('warning', { size: 13 })}stalled` : left != null ? `${icon('timer', { size: 13 })}${num(left)} wk left` : '—'}</span></li>`;
  });
  const waiting = q.queue ?? [], busy = !!view.queueBusy, off = (no) => (busy || no ? ' disabled' : '');
  waiting.forEach((x, k) => {
    if (!all && x.type !== q.type) return;
    const name = `${typeName(ctx, x.type)} in ${stateName(tables, x.state)}`;
    const tools = `<span class="pn-qact">
      <button type="button" data-qmove="${k}" data-dir="up" title="${esc(busy ? 'Order sent: advance one week' : 'Start sooner: move ' + name + ' up one place')}"${off(k === 0)}>${icon('up-arrow', { size: 13 })}</button>
      <button type="button" data-qmove="${k}" data-dir="down" title="${esc(busy ? 'Order sent: advance one week' : 'Start later: move ' + name + ' down one place')}"${off(k === waiting.length - 1)}>${icon('down-arrow', { size: 13 })}</button>
      <button type="button" data-qcancel="${k}" title="${esc(busy ? 'Order sent: advance one week' : 'Cancel ' + name + ': nothing has been paid on it yet')}"${off(false)}>${icon('cross', { size: 13 })}</button></span>`;
    items.push(`<li class="pn-q">${icon(buildingIcon(x.type), { size: 24 })}<span class="pn-qs">${esc(stateName(tables, x.state))}${all ? ` · ${esc(typeName(ctx, x.type))}` : ''} × ${num(x.size)}</span>
      <span class="pn-prog wait"><i style="width:0"></i></span><span class="pn-qw">${icon('timer', { size: 13 })}place ${num(k + 1)} of ${num(q.maxQueue)}</span>${tools}</li>`);
  });
  return `<section class="pn-queue"><h3>${icon('crane', { size: 18 })}Construction queue
    <span class="pn-seg"><button type="button" data-queue-scope="one" class="${all ? '' : 'on'}">This building</button><button type="button" data-queue-scope="all" class="${all ? 'on' : ''}">All</button></span>
    ${link('Open full queue', 'works')} ${link('Open construction budget', 'money', { tab: 'budget' })}</h3>
    ${items.length ? `<ul>${items.join('')}</ul>` : '<p class="pn-dim">Nothing is being built or waiting.</p>'}
    <p class="pn-dim">${busy ? `${icon('timer', { size: 12 })}Queue order sent: it takes effect when the next week runs. ` : ''}Waiting projects start in order as the construction budget pays for them. Cancelling a waiting project costs nothing. Projects of other buildings show under All.</p></section>`;
}

/** plannerHtml(ctx, q, view) -> the whole screen. q is null until the first quote (or without a type): picker and a prompt. */
export function plannerHtml(ctx, q, view) {
  const picker = (view.pick || !ctx.args?.type) ? pickerHtml(ctx) : '';
  if (!ctx.args?.type || !q) {
    return `<div class="pn-wrap"><section class="pn">${picker}<div class="pn-main"><h2>${icon('crane', { size: 24 })}Construction${ctx.args?.state ? ` in ${esc(stateName(ctx.tables, ctx.args.state))}` : ''}</h2>
      <p class="pn-prompt">${ctx.args?.type ? 'Checking costs and investors…' : 'Pick a building'}</p></div></section></div>`;
  }
  const order = view.order, result = q.receipt;
  const status = order && (result ? (result.accepted ?
    (order.kind === 'state_build' ? 'Added to the construction queue' : order.stop ? 'Subsidy stopped' : 'Subsidy started') + ' · Week ' + result.week
    : 'Refused: ' + reason(result.reason)) : 'Order sent: it takes effect when the next week runs');
  const receipt = !order ? '' : `<article class="pn-receipt" role="status"><strong>${icon(result?.accepted ? 'check' : 'timer', { size: 16 })}${esc(status)}</strong>
    <span class="pn-dim">${esc(order.label)}</span>${result ? action('OK', 'reset') : ''}</article>`;
  return `<div class="pn-wrap"><section class="pn"><div class="pn-main">${heroHtml(ctx, q, view)}${picker}${receipt}${statesHtml(ctx, q, view)}${queueHtml(ctx, q, view)}</div></section></div>`;
}

// ---- styles, injected once (the market screen's way)
const CSS = `
.pn-wrap { container-type: inline-size }
.pn { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; align-items: start; font-variant-numeric: tabular-nums; min-width: 0 }
.pn h2, .pn h3, .pn p { margin: 0 } .pn h3 { font-size: 13px }
.pn-dim { color: var(--dim); font-size: 12px }
.pn-warn { color: var(--warn); font-size: 12px }
.pn-main { display: grid; gap: 12px; min-width: 0 }
.pn-picker { max-height: 300px; overflow-y: auto; display: grid; gap: 4px; padding: 8px; background: #00000030; border: 1px solid var(--line); border-radius: 5px }
.pn-picker h3 { color: var(--gold); margin-top: 6px; text-transform: uppercase; letter-spacing: .06em; font-size: 12px }
.pn-tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px }
.pn-tile { position: relative; display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 5px 2px 4px; min-height: 76px; line-height: 1.1; font-size: 11px; text-align: center }
.pn-tile.on { border-color: var(--gold-hi); background: linear-gradient(180deg, #6a5524, #4a3a18 60%, #3a2d12); color: var(--gold-hi) }
.pn-tile.locked { opacity: .55 } .pn-tile.locked .ic { filter: grayscale(1) }
.pn-tn { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word }
.pn-badge { position: absolute; top: 2px; right: 2px; min-width: 16px; padding: 0 4px; border-radius: 8px; background: var(--gold-dk); color: var(--gold-hi); border: 1px solid var(--gold-lo); font-size: 10px; font-weight: 700; line-height: 14px }
.pn-hero { display: flex; gap: 14px; align-items: flex-start; padding: 10px 14px; background: linear-gradient(110deg, #324350, #202722); border-bottom: 1px solid var(--gold) }
.pn-hd { flex: 1; display: grid; gap: 6px; min-width: 0 } .pn-hd h2 { font-size: 22px; color: var(--gold-hi) }
.pn-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap }
.pn-fact { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; background: #00000038; border-radius: 4px; font-size: 14px }
.pn-methods { display: inline-flex; gap: 3px; margin-left: 6px } .pn-meth { display: inline-flex; align-items: flex-end } .pn-meth.locked .ic:first-child { opacity: .45 }
.pn-chip { display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 12px; font-size: 12px; font-weight: 600; border: 1px solid currentColor; white-space: nowrap }
.pn-pos { color: var(--pos); background: var(--pos-bg) } .pn-neg { color: var(--neg); background: var(--neg-bg) } .pn-warn.pn-chip, .pn-chip.pn-warn { color: var(--warn); background: var(--warn-bg) }
.pn-chip.pn-good { color: var(--pos); background: var(--pos-bg) }
.pn-info { color: var(--info); background: var(--info-bg) } .pn-neutral { color: var(--neutral); background: #ffffff10 }
.pn-size { font-size: 12px; color: var(--dim) } .pn-size select { margin-left: 4px }
.pn-receipt { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 8px 12px; background: #35434b; border: 1px solid var(--gold-lo); border-radius: 5px }
.pn-table { overflow-x: auto }
.pn table { width: 100%; border-collapse: collapse; white-space: nowrap }
.pn th { color: var(--gold-hi); font-size: 12px; text-align: right; padding: 4px 8px; border-bottom: 1px solid var(--gold-lo) }
.pn th .ic { margin-right: 4px; vertical-align: -3px }
.pn td { text-align: right; padding: 0 5px; height: 42px; border-bottom: 1px solid #ffffff1c; font-size: 14px }
.pn th.l, .pn td.l { text-align: left }
.pn-row { cursor: pointer } .pn-row:hover { background: #ffffff10 } .pn-row.open { background: #775d3240 }
.pn-row.blocked td:not(.act) { opacity: .92 }
.pn-fold { display: inline-block; width: 14px; color: var(--dim) }
.pn td button.pn-sl { background: none; border: none; box-shadow: none; padding: 2px 4px; color: #ffe6aa; font-size: 14px; min-height: 0; text-decoration: none }
.pn td button.pn-sl:hover { text-decoration: underline }
.pn-room { display: inline-flex; align-items: center; gap: 6px } .pn-room b { color: var(--ink) }
.pn-rbar { position: relative; display: inline-block; width: 34px; height: 8px; background: #00000055; border-radius: 4px; overflow: hidden; vertical-align: middle }
.pn-rbar i { position: absolute; left: 0; top: 0; bottom: 0; background: var(--info) }
.pn-rbar s { position: absolute; top: -2px; bottom: -2px; width: 2px; background: var(--ink); text-decoration: none }
.pn-ret { display: inline-flex; align-items: center; gap: 7px } .pn-ret b { min-width: 48px; text-align: right; font-size: 15px }
.pn-ret.ok b { color: var(--pos) } .pn-ret.ok .pn-rbar i { background: var(--pos) }
.pn-ret.bad b { color: var(--neg) } .pn-ret.bad .pn-rbar i { background: var(--neg) }
.pn-rbar { overflow: visible } .pn-ret .pn-rbar { width: 40px }
.pn-staff { display: inline-flex; align-items: center; gap: 4px } .pn-staff small { color: var(--dim); display: block; font-size: 11px; line-height: 1.1; max-width: 90px }
.pn td.act { width: 96px; white-space: nowrap } .pn-cost { display: block; font-size: 11px; color: var(--dim); text-align: center; margin-top: 1px }
.pn td.act .pn-build { padding: 3px 14px }
.pn button.pn-build { display: inline-flex; align-items: center; gap: 6px; min-height: 30px; padding: 4px 18px; font-weight: 700; color: #2a2008; border: 1px solid var(--gold-hi); background: linear-gradient(180deg, var(--gold-hi), var(--gold) 45%, var(--gold-lo)) }
.pn button.pn-build:hover { filter: brightness(1.1) } .pn button.pn-build:disabled { opacity: .5; filter: grayscale(.6) }
.pn button.pn-build.alt { padding: 3px 10px; font-weight: 600 }
.pn-more td { text-align: left; background: #00000030; padding: 8px 14px 10px 30px; height: auto; white-space: normal }
.pn-open { display: grid; gap: 6px } .pn-fixes button, .pn-open .pn-line button { min-height: 26px; padding: 2px 9px; font-size: 12px }
.pn-queue { display: grid; gap: 6px; padding: 10px 12px; background: #00000028; border: 1px solid var(--line); border-radius: 5px }
.pn-queue h3 { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; color: var(--gold-hi); font-size: 15px }
.pn-queue ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px }
.pn-q { display: grid; grid-template-columns: 24px minmax(120px, 220px) minmax(100px, 1fr) 130px 96px; gap: 10px; align-items: center; min-height: 30px }
.pn-prog { height: 10px; background: #00000066; border-radius: 5px; overflow: hidden } .pn-prog i { display: block; height: 100%; background: var(--pos) } .pn-prog.wait { background: repeating-linear-gradient(45deg, #ffffff14 0 6px, #00000055 6px 12px) }
.pn-qact { display: inline-flex; gap: 3px; justify-content: flex-end }
.pn-qact button { display: inline-flex; align-items: center; justify-content: center; width: 28px; min-height: 26px; padding: 0 }
.pn-qact button[data-qcancel]:not(:disabled):hover { color: var(--bad, #e07a6a); border-color: currentColor }
.pn-qact button:disabled { opacity: .35 }
.pn-qw { font-size: 12px; color: var(--dim); display: inline-flex; align-items: center; gap: 4px }
.pn-seg { display: inline-flex; gap: 0 } .pn-seg button { min-height: 24px; padding: 1px 10px; font-size: 12px; border-radius: 0 }
.pn-prompt { font-size: 18px; color: var(--dim); padding: 24px 4px }
.pn button:focus-visible, .pn-row:focus-visible { outline: 2px solid var(--gold-hi) }
.pn-side { display: grid; gap: 8px; justify-items: end }
.pn-mlab { margin-left: 10px }
.pn-sub { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 2px; padding: 6px 10px; border-left: 3px solid var(--gold); background: linear-gradient(90deg, #4a3a1855, #00000000) }
.pn-sub.on { border-left-color: var(--pos) }
.pn-sbh { display: inline-flex; align-items: center; gap: 5px; font: 600 13px var(--title); font-variant: small-caps; letter-spacing: .05em; color: var(--gold-hi) }
.pn button.pn-subbtn { display: inline-flex; align-items: center; gap: 6px; min-height: 28px; padding: 3px 14px; font-weight: 600 }
.pn button.pn-subbtn:disabled { opacity: .5 }
.pn button.pn-subbtn.stop:hover { color: var(--neg); border-color: currentColor }
.pn button.lnk { background: none; border: none; box-shadow: none; min-height: 0; padding: 2px 4px; color: #9fd0ff; font-size: 12.5px; text-decoration: underline dotted; text-underline-offset: 3px }
.pn button.lnk:hover { color: #d4ecff; text-decoration-style: solid }
.pn-facts { gap: 6px 14px } .pn-facts span { display: inline-flex; align-items: center; gap: 4px; font-size: 12.5px; color: var(--dim) } .pn-facts b { color: var(--ink) }
.pn table { border-collapse: separate; border-spacing: 0 4px }
.pn tbody tr.pn-row td { background: linear-gradient(180deg, #2f3b44, #26313a); border-bottom: none; border-top: 1px solid #ffffff12 }
.pn tbody tr.pn-row td:first-child { border-left: 3px solid var(--pos); border-radius: 4px 0 0 4px }
.pn tbody tr.pn-row.blocked td:first-child { border-left-color: var(--line) }
.pn tbody tr.pn-row td:last-child { border-radius: 0 4px 4px 0 }
.pn tbody tr.pn-row:hover td { background: linear-gradient(180deg, #3a4954, #2e3b45) }
.pn tbody tr.pn-row.open td { background: linear-gradient(180deg, #4a3f28, #382f1d) }
.pn button.pn-build:disabled { opacity: .45; filter: grayscale(1); cursor: not-allowed }
.pn-hero { padding: 6px 8px } .pn-hd h2 { font-size: 18px } .pn-change { min-height: 0; padding: 0 6px; font-size: 11px; vertical-align: middle }
.pn-tiles { grid-template-columns: repeat(4, 1fr) !important } .pn-presets { display: flex; gap: 4px; align-items: center; flex-wrap: wrap } .pn-presets > span { color: var(--dim); font-size: 12px }
.pn-presets button { min-height: 24px; padding: 0 10px } .pn-presets button.on { border-color: var(--gold-hi); background: linear-gradient(180deg, #6a5524, #4a3a18); color: var(--gold-hi) } .pn-all { margin-left: auto }
.pn td { height: 30px; font-size: 13px } .pn th { font-size: 11.5px; padding: 3px 4px } .pn td.act { width: 120px }
.pn button.pn-build { padding: 2px 8px; min-height: 24px; font-size: 12px; white-space: nowrap } .pn button.pn-build.sel { outline: 1px solid var(--gold-hi) } .pn-yes { color: var(--pos) }
.pn-q { grid-template-columns: 24px minmax(80px, 1fr) minmax(60px, 90px) auto auto !important }
/* Construction needs a wider side panel than the 440px default so the state table's Build column fits */
#panel[data-kind="side"]:has(.pn) { width: 600px }
#app:has(#panel[data-kind="side"]:not([hidden]) .pn) #world .mp-bar, #app:has(#panel[data-kind="side"]:not([hidden]) .pn) #world .mp-sub { left: calc(var(--nav-w) + 600px + 12px); max-width: calc(var(--uiw) - var(--nav-w) - 600px - 500px) }
#app:has(#panel[data-kind="side"]:not([hidden]) .pn) #outliner { max-width: calc(var(--uiw) - var(--nav-w) - 600px - 40px) }
/* narrow panel (large interface size): picker on top, capped and scrollable; details get the full width */
@container (max-width: 860px) {
  .pn { grid-template-columns: minmax(0, 1fr) }
  .pn-picker { position: static; max-height: 260px }
  .pn-tiles { grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)) }
  .pn-hero { flex-wrap: wrap } .pn-hd { flex-basis: 220px } .pn-side { justify-items: start }
  .pn-q { grid-template-columns: 24px minmax(80px, 1fr) minmax(60px, 1fr) auto auto }
  .pn-more .pn-open { position: sticky; left: 0; max-width: calc(100cqw - 48px) }
}
`;
function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-planner')) return;
  const st = document.createElement('style'); st.id = 'css-planner'; st.textContent = CSS + SORT_CSS; document.head.append(st);
}

// ---- the screen: quote, paint, orders
let root, ctx, view, quote, request = 0;
let pnSort = { key: null, dir: -1 };   // the states table sort, kept for the session
let receiptNumber = 0, snapWeek = null;
function paint() {
  const scroll = root.scrollTop;
  root.innerHTML = plannerHtml(ctx, quote, view);
  root.scrollTop = scroll;
}

async function refresh() {
  if (!ctx.args?.type) { root.innerHTML = plannerHtml(ctx, null, view); return; }   // no type: the picker and a prompt
  const token = ++request;
  try {
    const next = await ctx.detail('buildPlan', ctx.args.type, {
      size: view.size, rate: subsidyRate, weeks: subsidyWeeks, receiptId: view.order?.receiptId
    });
    if (token !== request) return;
    quote = next;
    if (!view.state && ctx.args.plan) view.state = quote.states.find(r => !r.reason)?.state ?? quote.states[0]?.state;
    paint();
    if (view.scroll != null) { root.scrollTop = view.scroll; delete view.scroll; }
  } catch (err) {
    if (token === request) root.innerHTML = `<p>Could not load this plan. ${esc(err.message)}</p>${action('Retry', 'retry')}`;
  }
}

function review(kind) {
  const row = quote.states.find(r => r.state === view.state);
  const build = kind === 'state_build';
  const rr = build && row ? stateRows(ctx, quote).find(x => x.state === row.state) : null, size = rr ? orderSize(rr, view) : view.size;
  if (view.order || quote.size !== (view.max ? 1 : view.size) || (build ? !row || row.reason : quote.subsidy.reason)) return;
  const type = ctx.args.type, name = typeName(ctx, type);
  const where = build ? stateName(ctx.tables, row.state) : '';
  const label = build ? `${name} in ${where}: ${size} level${size === 1 ? '' : 's'}, about ${money((row.cost ?? 0) / quote.size * size)}`
    : `Subsidy: ${pct(subsidyRate)} of sales to every privately owned ${name}`;
  const args = build ? { type, state: row.state, size, ...(row.leg != null ? { leg: row.leg } : {}) }
    : { type, kind: 'subsidy', rate: subsidyRate };
  const origin = view;
  openDialog({ title: build ? `Build ${name} in ${where}?` : `Subsidise ${name}?`, icon: build ? 'crane' : 'coin',
    body: `<p>${esc(label)}</p><p>${build ? `The government builds it, paid from the construction budget. The cost can change before work starts.${quote.allocation === 0 ? ' The construction budget is empty now: the project waits in the queue until you fund it.' : ''}` : `Each week the treasury pays every privately owned ${esc(name)} ${pct(subsidyRate)} of its sales (the Subsidies budget line), until you stop it. Owners earn more, so investors build sooner. It does not build anything itself.`}</p>`,
    actions: [{ label: 'Cancel', icon: 'cross' }, { label: build ? 'Build' : 'Start subsidy', icon: 'check', onClick() {
      if (!root || view !== origin || view.order) return;
      const receiptId = 'plan-' + (++receiptNumber);
      view.order = { kind, label, receiptId };
      quote = { ...quote, receipt: null };
      ctx.send({ kind, args: { ...args, receiptId } });
      paint();
    } }] });
}
/** buildAll(): one confirm, then a Build order in every state that can take one, up to the free places in the queue. */
function buildAll() {
  const type = ctx.args.type, name = typeName(ctx, type), free = Math.max(0, (quote.maxQueue ?? 8) - (quote.queue?.length ?? 0));
  const rows = stateRows(ctx, quote).filter(r => r.canBuild && (r.room == null || r.room >= 1)).slice(0, free);
  if (!rows.length) { openDialog({ title: 'Nowhere to build', icon: 'crane', body: `<p>${free ? 'No state has room and may build it now.' : 'The construction queue is full.'}</p>`, actions: [{ label: 'OK', icon: 'check' }] }); return; }
  const lines = rows.map(r => ({ r, size: orderSize(r, view) })), total = lines.reduce((a, x) => a + (perLevel(x.r, quote) ?? 0) * x.size, 0);
  const origin = view;
  openDialog({ title: `Build ${name} in ${rows.length} state${rows.length === 1 ? '' : 's'}?`, icon: 'crane',
    body: `<p>${lines.map(x => `${esc(x.r.name)} ×${num(x.size)}`).join(', ')}</p><p>About ${esc(money(total))} in all, paid from the construction budget as it allows. Projects wait in the queue (${num(free)} free places).</p>`,
    actions: [{ label: 'Cancel', icon: 'cross' }, { label: 'Build', icon: 'check', onClick() {
      if (!root || view !== origin) return;
      for (const x of lines) ctx.send({ kind: 'state_build', args: { type, state: x.r.state, size: x.size, ...(x.r.q.leg != null ? { leg: x.r.q.leg } : {}) } });
      view.queueBusy = true; paint();
    } }] });
}
/** stopSubsidy(id): ask, then cancel the national subsidy on this building type (the same order the building page sends). */
function stopSubsidy(id) {
  const name = typeName(ctx, ctx.args.type), origin = view;
  openDialog({ title: `Stop the ${name} subsidy?`, icon: 'coin',
    body: `<p>The treasury stops paying ${esc(name)} owners from the next week. Buildings already built stay.</p>`,
    actions: [{ label: 'Keep it', icon: 'back' }, { label: 'Stop subsidy', icon: 'cross', onClick() {
      if (!root || view !== origin || view.order) return;
      const receiptId = 'plan-' + (++receiptNumber);
      view.order = { kind: 'nudge', stop: true, label: `${name} subsidy`, receiptId };
      quote = { ...quote, receipt: null };
      ctx.send({ kind: 'nudge', args: { cancel: id, buildingName: name, receiptId } });
      paint();
    } }] });
}
/** queueOrder(kind, k, dir?): move or cancel the k-th waiting state project (cancel asks first). Buttons wait for the next week. */
function queueOrder(kind, k, dir) {
  const x = quote?.queue?.[k];
  if (!x || view.queueBusy) return;
  const args = { index: k, state: x.state, type: x.type, ...(dir ? { dir } : {}) };
  const origin = view;
  const send = () => {
    if (!root || view !== origin || view.queueBusy) return;
    view.queueBusy = true;
    ctx.send({ kind, args });
    paint();
  };
  if (kind !== 'state_build_cancel') return send();
  openDialog({ title: 'Cancel this state project?', icon: 'crane',
    body: `<p>${esc(typeName(ctx, x.type))} · ${esc(stateName(ctx.tables, x.state))} × ${esc(num(x.size))}</p><p>It leaves the works queue. Nothing has been paid on it yet, so nothing is lost; queue it again later from its state row.</p>`,
    actions: [{ label: 'Keep it', icon: 'back' }, { label: 'Cancel project', icon: 'cross', onClick: send }] });
}
function click(e) {
  const so = e.target.closest('[data-sort-scope="planner"]');
  if (so) { pnSort = nextSort(pnSort, so.dataset.sort, so.dataset.sort !== 'name'); paint(); return; }
  if (e.target.closest('[data-return-good]')) return ctx.returnToGood(ctx.args.good);
  const pz = e.target.closest('.pn-presets [data-size]');
  if (pz) { const v = pz.dataset.size; view.max = v === 'max'; view.size = v === 'max' ? 1 : Number(v); root.querySelectorAll('[data-build]').forEach(b => { b.disabled = true; }); refresh(); return; }
  if (e.target.closest('[data-pick]')) { view.pick = !view.pick; paint(); return; }
  if (e.target.closest('[data-build-all]')) { if (!view.order && quote) buildAll(); return; }
  const scope = e.target.closest('[data-queue-scope]');
  if (scope) { view.queueAll = scope.dataset.queueScope === 'all'; paint(); return; }
  const mv = e.target.closest('[data-qmove]');
  if (mv) { if (!mv.disabled) queueOrder('state_build_move', Number(mv.dataset.qmove), mv.dataset.dir); return; }
  const cx = e.target.closest('[data-qcancel]');
  if (cx) { if (!cx.disabled) queueOrder('state_build_cancel', Number(cx.dataset.qcancel)); return; }
  const stop = e.target.closest('[data-sub-stop]');
  if (stop) { if (!stop.disabled && !view.order) stopSubsidy(Number(stop.dataset.subStop)); return; }
  const build = e.target.closest('[data-build]');
  if (build) { if (!view.order && quote) { view.state = build.dataset.build; review('state_build'); } return; }
  const site = e.target.closest('[data-site]');
  if (site && !view.order) { view.state = site.dataset.site; paint(); return; }
  const cmd = e.target.closest('[data-plan-action]')?.dataset.planAction;
  if (cmd) { if (cmd === 'reset') { view.order = null; paint(); } else if (cmd === 'retry') refresh(); else review(cmd); return; }
  // a click on the row itself (not on a link or button inside it) folds or unfolds it
  const row = e.target.closest('tr.pn-row');
  if (row && !e.target.closest('button, a, select, input, [data-open]') && !view.order) {
    view.state = view.state === row.dataset.row ? null : row.dataset.row;
    paint();
  }
}
function resizeOrder() {}
export function captureVisit() { return { ...view, scroll: root.scrollTop }; }
export function restoreVisit(data) { view = { ...data }; }
export function mount(target, context) {
  root = target; ctx = context; quote = null;
  view = { size: 1, state: ctx.args?.plan ? ctx.args.state : null, queueAll: true };
  injectCss();
  root.innerHTML = ctx.args?.type ? '<p>Checking costs and investors…</p>' : plannerHtml(ctx, null, view);
  root.addEventListener('click', click);
  root.addEventListener('change', resizeOrder);
}
export function update(snap, context) {
  ctx = context;
  if (snap?.week != null && snap.week !== snapWeek) { snapWeek = snap.week; if (view) view.queueBusy = false; }   // a week ran: queue orders are settled
  refresh();
}
export function unmount() {
  request++;
  root.removeEventListener('click', click);
  root.removeEventListener('change', resizeOrder);
  root = null;
}
