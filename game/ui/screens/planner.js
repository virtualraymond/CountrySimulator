// Construction, laid out like Victoria 3's Construction Interaction:
//   top    "Select in which State to build X", cost per level, Levels 1 / 5 / 10 / Max, the (Build All) bar
//   middle one row per state, best first: levels / room, free workers (✓ enough), expected balance a week per level (V3's Balance),
//          investors' view, a square + that queues government construction at once.
//          The government may always build where there is room: investors' figures inform, they never block
//   below  investors' verdict, subsidy, the queue in one line (the Construction queue panel moves and cancels)
//   bottom the construction bar, pinned: one tab per building group, cards with count, icon, name and cost
import { openBuildingAt } from '../kit/buildlink.js';
import { esc } from '../kit/html.js';
import { sortRows, nextSort, sortAttrs, sortMark, SORT_CSS } from '../kit/sort.js';
import { money, num, pct, kHeads } from '../kit/fmt.js';
import { icon } from '../kit/icons.js';
import { registerTip } from '../kit/tooltip.js';
import { goodName, stateName, nationName, typeName } from '../kit/pricetip.js';
import { buildingIcon } from './goodcard.js';
import { siteCancelButton, cancelSite } from '../kit/sitecancel.js';
import { siteModel } from './bmodel.js';
import { morph } from './morph.js';
import { gdpYear, popOf } from './smodel.js';
import { isInfra } from '../../core/fiscal/statebuild.js';
import { LIMIT } from '../../core/map/land.js';
import { levelsAt } from '../kit/levels.js';
import { knownOf } from '../kit/known.js';

export const id = 'planner';
const reasons = {
  law: 'Your Economic System law does not let the state build this.',
  law_share: 'Private construction first: while private projects wait, your Economic System guarantees the state only its share (Traditionalism 75%, Laissez-faire 25%, Interventionism 50%, Command Economy 90%).',
  locked: 'Research the technology that unlocks this building first.',
  full: 'The construction queue is full. Wait for a project to start, or cancel one.',
  no_room: 'No room left in this state: built levels, building sites and the projects waiting in the queue already fill it.',
  not_own: 'This state is not yours.',
  no_leg: 'No rail connection here can take another level.',
  bad_leg: 'This rail connection cannot be built. Try another state.',
  unknown_type: 'The government cannot build this building.',
  fixed: 'A trade centre is never built or demolished: every state has one, sized each month to the goods its routes carry in and out. The owners pay its staff and paper from the cash their traders spend.',
  unknown_state: 'This state is no longer available.',
  range: 'The number of levels is out of range.',
  duplicate: 'This building type is already subsidised.',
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
    if (!row || b.type !== args.type || b.into != null) return;   // an absorbed record is no site
    const lvN = levelsAt(a, b, i);   // V3WAY s.5: whole levels built
    row.sites.push({ id: b.id, levels: lvN, profit: a.bProfit?.[i] });
    row.levels += lvN ?? 0;
    row.profit += a.bProfit?.[i] ?? 0;
  });
  return [...rows.values()];
}

// ---- investors' view: where the opportunity is, why investors act or wait, what you can do
const HOLD = {
  owners_cash: ['Insufficient financing', 'The investment pool cannot cover the level and no bank can lend the difference.'],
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
      if (r.hurdle > 0) out.push(link('Review bank rate', 'money', { tab: 'central' }));
      else out.push(link('View market', 'market', { good: mainGood(ctx.tables, t) }));
      break;
    case 'owners_cash':
      out.push(link('Review credit', 'money', { tab: 'central' }));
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
  const known = knownOf(ctx.store, ctx.me);
  if (!known) return false;
  const row = ctx.tables?.buildings?.rows?.find(b => b.id === type);
  if ((row?.unlockTechs ?? []).some(x => !known(x))) return true;
  const ms = (ctx.tables?.methods?.rows ?? []).filter(m => m.building === type);
  return ms.length > 0 && ms.every(m => (m.needs ?? []).some(x => !known(x)));
}

/** siteCounts(ctx) -> Map(type -> levels of that type built in the player's states; one a building without level figures). */
function siteCounts(ctx) {
  const out = new Map(), sn = ctx.store?.static?.stateNation, A = ctx.store?.snap?.arrays ?? {};
  (ctx.store?.lists?.buildings ?? []).forEach((b, i) => {
    if (sn && sn[b.state] !== ctx.me) return;
    const lv = A.bLevels || A.bBuilt ? levelsAt(A, b, i) : 1;   // no level figures: one level
    out.set(b.type, (out.get(b.type) ?? 0) + lv);
  });
  return out;
}
/** busyLevels(wq, type, sent) -> Map(type -> levels waiting in the construction queue or under construction), from the
 *  worksQueue detail, plus this week's orders of the open type (view.sent: they are not in the queue until the week runs). */
export function busyLevels(wq, type = null, sent = null) {
  const out = new Map(), add = (k, n) => { if (k && n > 0) out.set(k, (out.get(k) ?? 0) + n); };
  for (const x of wq?.queue ?? []) add(x.type, x.size ?? 1);
  for (const s of wq?.sites ?? []) add(s.type, s.size ?? 1);
  add(type, Object.values(sent ?? {}).reduce((a, n) => a + n, 0));
  return out;
}

/** pickerHtml(ctx, view) -> Victoria 3's construction bar: one tab per building group, then that group's cards
 *  (levels built in your states top left, levels queued or under construction top right, icon, name, cost per level at the
 *  foot); the chosen type highlighted; locked ones greyed. It is drawn in its own strip along the foot of the screen
 *  (#pn-bar, below the map), as in Victoria 3, not inside the panel.
 *  The open tab is view.ptab, else the chosen building's group, else the first. */
export function pickerHtml(ctx, view = {}, busy = new Map()) {
  const rows = ctx.tables?.buildings?.rows ?? [], counts = siteCounts(ctx), sel = ctx.args?.type, sid = ctx.args?.state;
  const groups = new Map(), headOf = (r) => String(r.group ?? 'Other').split(':')[0];
  for (const r of rows) {
    const [head, ...rest] = String(r.group ?? 'Other').split(':');
    if (!groups.has(head)) groups.set(head, { note: rest.join(':').trim(), list: [] });
    groups.get(head).list.push(r);
  }
  const selRow = rows.find((r) => r.id === sel);
  const tab = groups.has(view.ptab) ? view.ptab : selRow ? headOf(selRow) : [...groups.keys()][0];
  const tabs = [...groups].map(([head, g]) => `<button type="button" role="tab" class="pn-ptab${head === tab ? ' on' : ''}" data-ptab="${esc(head)}" aria-selected="${head === tab}" title="${esc(head + (g.note ? ': ' + g.note : ''))}">${icon(buildingIcon(g.list[0]?.id), { size: 16 })}<span>${esc(head.split(/,| and |\(/)[0].trim())}</span></button>`).join('');
  const cards = (groups.get(tab)?.list ?? []).map(r => {
    const locked = isLocked(ctx, r.id), n = counts.get(r.id) ?? 0, b = busy.get(r.id) ?? 0, absent = locked ? null : absentNote(ctx, r.id);
    const lv = (x) => `${num(x)} level${x === 1 ? '' : 's'}`;
    const tip = locked ? (lockNote(ctx.tables, r.id) ?? 'Locked: check the Technology.') : absent ? `${r.name ?? r.id}: ${absent}` : `${r.name ?? r.id}${n ? ` · ${lv(n)} built` : ''}${b ? ` · ${lv(b)} queued or under construction` : ''}`;
    return `<button type="button" class="pn-tile${r.id === sel ? ' on' : ''}${locked ? ' locked' : absent ? ' absent' : ''}" data-open="planner" data-args="${esc(JSON.stringify(sid ? { type: r.id, state: sid } : { type: r.id }))}" title="${esc(tip)}" aria-pressed="${r.id === sel}">`
      + (n ? `<span class="pn-badge" title="${lv(n)} built">${num(n)}</span>` : '')
      + (locked ? `<span class="pn-badge lk">${icon('lock', { size: 11 })}</span>` : b ? `<span class="pn-badge bz" title="${lv(b)} queued or under construction">${num(b)}</span>` : '')
      + `<span class="pn-ti">${icon(buildingIcon(r.id), { size: 44 })}</span><span class="pn-tn">${esc(r.name ?? r.id)}</span>`
      + (r.build?.cost != null ? `<span class="pn-tc" title="Construction cost of one level at standard prices">${icon('crane', { size: 13 })}${esc(money(r.build.cost))}</span>` : '') + '</button>';
  }).join('');
  return `<nav class="pn-picker" aria-label="Buildings"><div class="pn-ptabs" role="tablist">${tabs}</div><div class="pn-tiles">${cards}</div>`
    + `<button type="button" class="pn-barx" data-bar-close title="Close construction" aria-label="Close construction">${icon('cross', { size: 16 })}</button></nav>`;
}

/** investorChip(ctx, q) -> ONE chip for the investors' verdict; the long explanation is its tooltip. */
export function investorChip(ctx, q) {
  const inv = q?.investors;
  if (!inv) return '';
  const { tables, store, me } = ctx, known = knownOf(store, me);
  const techName = (x) => tables.techs?.rows?.find((r) => r.id === x)?.name ?? x;
  if (inv.fixed) return chipHtml('info', 'Every state has one', 'trade', reasons.fixed);
  if (inv.public) return chipHtml('info', 'Only the government builds this', 'treasury', 'Private investors never build this type. Pick a state below and press Build.');
  const missing = (inv.unlockTechs ?? []).filter((x) => known && !known(x));
  if (missing.length) return chipHtml('neg', `Locked: research ${missing.map(techName).join(', ')}`, 'lock', 'Nobody can build it until you research ' + missing.map(techName).join(', ') + '.');
  const go = inv.states.filter((r) => r.candidate && !r.hold);
  const lc = (st) => { const x = q.states?.find((y) => y.state === st); return x?.cost != null && q.size > 0 ? x.cost / q.size : null; };
  const best = inv.states.map((r) => ({ r, ...balOf(r, lc(r.state)) })).filter((x) => x.bal != null).sort((a, b) => b.bal - a.bal)[0];
  const bestWhy = best ? ` Best balance ${money(best.bal)} a week per level, in ${stateName(tables, best.r.state)}${best.adj != null && best.need != null ? `; investors count it as ${money(best.adj)} and want at least ${money(best.need)}` : ''}.` : '';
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
  const name = typeName(ctx.tables, type);
  const on = (sb.active ?? []).find((x) => x.type === type && x.kind === 'subsidy');
  const what = `The treasury covers this building type's losses each week, so it keeps its staff and wages. Booked on the Subsidies spending line. It does not build anything itself.`;
  const head = `<span class="pn-sbh">${icon('coin', { size: 16 })}Subsidy</span>`;
  if (on) return `<div class="pn-sub on" title="${esc(what)}">${head}${chipHtml('pos', 'Subsidised: losses covered', 'check')}<button type="button" class="pn-subbtn stop" data-sub-stop="1"${view.order ? ' disabled' : ''}>${icon('cross', { size: 14 })}Stop subsidy</button></div>`;
  const why = sb.reason ? reason(sb.reason) : '';
  const btn = `<button type="button" class="pn-subbtn" data-plan-action="nudge"${why || view.order ? ` disabled` : ''} title="${esc(why || what)}">${icon('coin', { size: 15 })}Subsidise ${esc(name)}</button>`;
  const cost = sb.eligible && sb.weekly >= 0.5 ? `<span class="pn-dim">would cover about ${esc(money(sb.weekly ?? 0))} of losses a week for ${num(sb.eligible)} building${sb.eligible === 1 ? '' : 's'} now</span>` : '';
  return `<div class="pn-sub" title="${esc(what)}">${head}${btn}${cost}</div>`;
}

/** Mean of the numbers that are finite (null when none). */
const avgOf = (xs) => { const v = xs.filter((x) => Number.isFinite(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const medianOf = (xs) => { const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b); return v.length ? v[v.length >> 1] : null; };

/** PRESETS: the quantity buttons (Max builds up to the room a state has left). */
export const PRESETS = [1, 5, 10, 'max'];

/** balOf(inv) -> { bal, adj, need }: a new level's Balance a week as in Victoria 3 (revenue − wages − inputs, at today's prices);
 *  the investors' view of it a week (their return x cost / 52: scaled by business confidence, cut for the money tied up while it is
 *  built); and what they want before they build (their hurdle x cost / 52). null where unknown. */
export function balOf(r, levelCost = null) {
  const ret = r?.ret ?? r?.ownRet ?? null, cost = r?.cost ?? levelCost;
  const ok = (x) => x != null && Number.isFinite(x);
  return { bal: ok(r?.bal) ? r.bal : null, adj: ok(ret) && ok(cost) ? ret * cost / 52 : null, need: ok(r?.hurdle) && ok(cost) ? r.hurdle * cost / 52 : null };
}

/** typeFigures(ctx, q) -> the figures on the stat tiles: best expected balance a week per level, V3 productivity of what stands (£ per worker a year), build time, cost per level. */
export function typeFigures(ctx, q, rows = stateRows(ctx, q)) {
  const rets = rows.map((r) => r.ret).filter((x) => Number.isFinite(x)), pws = rows.map((r) => r.pw).filter((x) => Number.isFinite(x));
  const sites = siteModel(ctx.store, ctx.tables, ctx.me).filter((s) => s.type === q.type);
  const prods = sites.map((s) => s.productivity).filter((x) => Number.isFinite(x));
  const bals = rows.map((r) => r.bal).filter((x) => Number.isFinite(x));
  return { ret: rets.length ? Math.max(...rets) : null, pw: pws.length ? Math.max(...pws) : null, bal: bals.length ? Math.max(...bals) : null,
    productivity: prods.length ? avgOf(prods) : null,   // V3 Productivity (siteModel), £ a year per 1,000 workers (the wage unit)
    weeks: medianOf((q.states ?? []).map((s) => s.weeks)),
    perLevel:medianOf((q.states ?? []).map((s) => (s.cost != null && q.size > 0 ? s.cost / q.size : null))) };
}

/** blocTip(q) -> " Trade League principle: Construction -25%. …" (the quote's principle lines on its cost and time; empty without a bloc). */
const blocTip = (q) => ((q?.principles ?? []).length ? ` ${q.principles.join('. ')}.` : '');

/** costHtml(ctx, q, b, per, weeks) -> Victoria 3's "⚒ 200 Construction" line under the prompt: the cost of ONE level, large and gold,
 *  then "per level · N weeks to build". The tooltip says what the money buys and how it differs by state. */
export function costHtml(ctx, q, b, per, weeks) {
  const lvl = (q?.states ?? []).map((s) => (s.cost != null && q.size > 0 ? s.cost / q.size : null)).filter((x) => Number.isFinite(x));
  const lo = lvl.length ? Math.min(...lvl) : null, hi = lvl.length ? Math.max(...lvl) : null;
  const m = (q?.states ?? []).find((s) => s.materials?.length)?.materials ?? [];
  const mats = m.length ? ` the materials (${m.map((x) => `${goodName(ctx.tables, x.good)} ${num(x.qty / Math.max(1, q.size))}`).join(', ')}) at local prices and` : '';
  const spread = lo != null && hi - lo >= 1 ? ` It differs by state with local prices: ${money(lo)} to ${money(hi)}.` : '';
  const tip = `Construction cost of one level: about ${money(per)}, paid from the construction budget while it is built. It buys${mats} pays the construction workers.${spread}${weeks ? ` One level takes ${num(weeks)} weeks.` : ''}${b?.build?.cost != null ? ` At standard prices it costs ${money(b.build.cost)} (the figure on the building card).` : ''}${blocTip(q)}`;
  return `<div class="pn-cost" title="${esc(tip)}">${icon('crane', { size: 20 })}<b>${esc(money(per))}</b><span>Construction</span></div>`
    + `<div class="pn-costsub">per level${weeks ? ` · ${num(weeks)} weeks to build` : ''}</div>`;
}

/** heroHtml(ctx, q, view) -> Victoria 3's head: "Select in which State to build X", cost per level, the Levels buttons, the Build All bar. */
function heroHtml(ctx, q, view, none = false) {
  const { args, tables } = ctx, type = args.type, b = tables.buildings?.rows?.find(r => r.id === type);
  const good = args.good && goodName(tables, args.good);
  const f =typeFigures(ctx, q), n = view.max ? null : view.size;
  const per = f.perLevel ?? b?.build?.cost ?? null;
  const cost = per != null ? costHtml(ctx, q, b, per, f.weeks) : '';
  const presets = `<div class="pn-presets" role="group" aria-label="levels per order"><span>Levels:</span>${PRESETS.map((p) => `<button type="button" data-size="${p}" class="${(p === 'max' ? view.max : !view.max && view.size === p) ? 'on' : ''}" aria-pressed="${p === 'max' ? !!view.max : !view.max && view.size === p}"${p === 'max' ? ' title="Build as many levels as each state has room for"' : ''}>${p === 'max' ? 'Max' : p}</button>`).join('')}</div>`;
  const allWhat = view.max ? 'every level of room' : `${num(n)} level${n === 1 ? '' : 's'}`;
  const all = `<button type="button" class="pn-all" data-build-all title="Queue in every state with room. ${shortcuts}">(Build All) Queue ${allWhat} in every state with room</button>`;
  return `<header class="pn-top"><div class="pn-ask">Select in which <b>State</b> to build <span class="pn-what">${esc(typeName(ctx.tables, type))}</span></div>${cost}`
    + (good ? `<div class="pn-dim">${args.role === 'input' ? 'Uses' : 'Makes'} ${esc(good)} · <button type="button" class="lnk" data-return-good>Back to ${esc(good)}</button></div>` : '') + `</header>`
    + (none ? '' : presets + all);
}

/** needOf(tables, type) -> what the building needs from the land, from core/map/land.js LIMIT: { what, good, has(row) } where
 *  has tells whether a states row holds it at all; null for a building with no land limit. Geography, as in Victoria 3
 *  (state_regions capped_resources: a mine only where the state lists the deposit). */
export function needOf(tables, type) {
  const l = LIMIT[type];
  if (!l) return null;
  if (l[0] === 'dep') return { what: `a ${goodName(tables, l[1])} deposit`, good: l[1], has: (row) => (row?.deposits ?? []).some((d) => d.good === l[1] && (d.known ?? 0) > 0) };
  const [, key, crop] = l, land = { arable: 'arable land', forest: 'forest', fish: 'fishing waters' }[key] ?? key;
  const what = crop ? (crop === 'pasture' ? 'pasture' : `land and climate for ${crop}`) : land;
  return { what, good: mainGood(tables, type), has: (row) => (row?.slots?.[key] ?? 0) > 0 && (!crop || (row?.crops ?? []).includes(crop)) };
}

/** absentNote(ctx, type) -> the tooltip when none of the player's states holds the deposit, land or climate the building needs
 *  (from the states table, so it is known before any quote); null when one does or the building has no land limit. */
export function absentNote(ctx, type) {
  const need = needOf(ctx.tables, type), sn = ctx.store?.static?.stateNation, rows = ctx.tables?.states?.rows ?? [];
  if (!need || !sn) return null;
  const own = rows.filter((_, s) => sn[s] === ctx.me);
  if (!own.length || own.some((row) => need.has(row))) return null;
  return `None of your states has ${need.what}: nothing to build. Click to see where it is found and import it.`;
}

/** missingHtml(ctx, q, rows) -> when none of the player's states can ever hold this building (no deposit, land or climate, not
 *  just full): says so, lists the states that have it with their owners, and offers importing the good. '' otherwise. */
export function missingHtml(ctx, q, rows = stateRows(ctx, q)) {
  const { tables } = ctx, type = ctx.args.type, need = needOf(tables, type);
  if (!need || !rows.length || !rows.every((r) => r.cap === 0)) return '';
  const sn = ctx.store?.static?.stateNation ?? [], nids = ctx.store?.static?.ids?.nations ?? [], names = ctx.store?.static?.nationNames ?? [];
  const where = (tables.states?.rows ?? []).map((row, s) => ({ row, s })).filter(({ row }) => need.has(row));
  const list = where.slice(0, 12).map(({ row, s }) => {
    const n = sn[s], owner = n == null ? '' : n === ctx.me ? 'yours' : nids[n] != null ? nationName(tables, nids[n]) : (names[n] ?? '');
    return `<li>${link(stateName(tables, row.id ?? s), 'state', { state: row.id ?? s })}${owner ? ` <span class="pn-dim">${esc(owner)}</span>` : ''}</li>`;
  }).join('');
  const more = where.length > 12 ? `<li class="pn-dim">+${where.length - 12} more</li>` : '';
  const acts = [need.good ? link(`Import ${goodName(tables, need.good)}`, 'trade', { tab: 'routes', good: need.good }) : '',
    link('Show resources on the map', 'map', { overlay: 'resources' })].filter(Boolean).join(' ');
  return `<section class="pn-none" role="status"><h3>${icon('barred-gate', { size: 16 })}None of your states has ${esc(need.what)}</h3>`
    + `<p>A ${esc(typeName(ctx.tables, type))} can only be built where there is ${esc(need.what)}. ${where.length ? `${num(where.length)} state${where.length === 1 ? ' has' : 's have'} it:` : 'No state in the world has it.'}</p>`
    + (where.length ? `<ul class="pn-where">${list}${more}</ul>` : '') + `<div class="pn-line">${acts}</div></section>`;
}

/** notesHtml(ctx, q, view) -> under the table: the investors' verdict, the subsidy, better methods to come. */
function notesHtml(ctx, q, view) {
  const { tables } = ctx, type = ctx.args.type, known = knownOf(ctx.store, ctx.me);
  const ms = (tables.methods?.rows ?? []).filter(m => m.building === type);
  const techName = (x) => tables.techs?.rows?.find((r) => r.id === x)?.name ?? x;
  const later = known ? ms.filter(m => (m.needs ?? []).length && !m.needs.every(x => known(x))) : [];
  const laterTechs = [...new Set(later.flatMap(m => m.needs.filter(x => !known(x))))];
  const note = laterTechs.length ? `<p class="pn-dim">${icon('rp', { size: 14 })}Better production methods to come: ${laterTechs.slice(0, 3).map(x => link(techName(x), 'techtree', { tech: x })).join(' ')}${laterTechs.length > 3 ? ` +${laterTechs.length - 3}` : ''}</p>` : '';
  // Laissez-faire forces privatisation (core/fiscal/statebuild.js privatize): a state building other than infrastructure is sold to private owners
  const sold = ctx.store?.snap?.arrays?.econ?.[ctx.me] === 1 && !isInfra(tables, type)
    ? `<p class="pn-warn">${icon('warning', { size: 14 })}Laissez-faire: private owners buy one state-owned building a month at its build cost, most profitable first. What the state builds here will turn private. Change the Economic System law to keep it.</p>` : '';
  return `<section class="pn-notes"><div class="pn-line">${investorChip(ctx, q)}</div>${subsidyHtml(ctx, q, view)}${sold}${note}</section>`;
}

/** queueLine(q) -> one line: how much is under way and waiting, with a link to the Construction queue panel. */
function queueLine(q) {
  const under = (q.states ?? []).reduce((a, s) => a + (s.projects?.length ?? 0), 0), wait = q.queue?.length ?? 0;
  return `<p class="pn-qline">${icon('crane', { size: 16 })}Construction queue: <b>${num(under)}</b> under way · <b>${num(wait)}</b> waiting ${link('Open queue', 'works')} ${link('Construction budget', 'money', { tab: 'budget' })}</p>`;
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

/** sentTip(sent, queued, under): what the row's +N adds up: levels under construction, waiting in the queue, and ordered since the last week ran. */
function sentTip(sent, queued, under) {
  const lv = (n) => `${num(n)} level${n === 1 ? '' : 's'}`;
  return [under ? `${lv(under)} under construction` : '', queued ? `${lv(queued)} waiting in the construction queue` : '',
    sent ? `${lv(sent)} just ordered: ${sent === 1 ? 'it joins' : 'they join'} the queue when the next week runs` : ''].filter(Boolean).join('; ') + '.';
}
/** stateRows(ctx, q) -> one model per state, best first: buildable ones by return, then the rest by return. */
export function stateRows(ctx, q) {
  const invBy = new Map((q?.investors?.states ?? []).map(r => [r.state, r]));
  const A = ctx.store?.snap?.arrays ?? {}, ids = ctx.store?.static?.ids?.states ?? [], list = ctx.store?.lists?.buildings ?? [];
  const built = new Map(), bidOf = new Map();   // state id -> levels of this type built; state id -> that building's list index (its page)
  list.forEach((bd, i) => { if (bd.type === q?.type) { const id = ids[bd.state]; built.set(id, (built.get(id) ?? 0) + (levelsAt(A, bd, i))); if (!bidOf.has(id)) bidOf.set(id, i); } });
  const rows = (q?.states ?? []).map(s => {
    const r = invBy.get(s.state) ?? null;
    const ret = r?.ret ?? r?.ownRet ?? null, hurdle = r?.hurdle ?? null;
    const cap = r?.cap ?? null, roomLv = r?.room == null ? null : Math.floor(r.room + 1e-9);
    const block = blockOf(s, r, roomLv, cap), open = block?.key !== 'room';   // only a full state stops the government; the rest is the investors' view
    const { bal, adj, need } = balOf(r, s.cost != null && q.size > 0 ? s.cost / q.size : null);
    const pw = bal != null && r?.staffPerUnit > 0 ? 52 * bal / r.staffPerUnit : null;   // Balance a year per 1,000 workers (the wage unit): a level's weekly Balance x 52 / its staff in thousands
    return { state: s.state, name: stateName(ctx.tables, s.state), q: s, inv: r, ret, rev: r?.rev ?? null, hurdle, cap, room: roomLv, limitKind: q?.investors?.limitKind ?? null, built: built.get(s.state) ?? 0, bid: bidOf.get(s.state) ?? null, pw, bal, adj, need, queued: (q?.investors?.queued ?? []).map(x => ({ levels: x.levels, type: typeName(ctx.tables, x.type) })),
      staffPool: r?.staffPool, staffPerUnit: r?.staffPerUnit, staffFree: r?.staffFree ?? null, staffProf: r?.staffProf ?? null, cost: s.cost, block, buildable: open && !s.reason, canBuild: !s.reason && block?.key !== 'room' };
  });
  const key = r => expandNow(r)?.earn ?? r.bal ?? -Infinity;
  return rows.sort((a, b) => (b.buildable - a.buildable) || (key(b) - key(a)) || a.name.localeCompare(b.name));
}

/** roomCell(row) -> levels in use / whole levels the state has room for ("6/24"), the same figures as the No room check:
 *  the limit is shared by every building on that land or deposit (farms and potato farms share arable land) and
 *  counts levels under construction; only whole free levels can be built. The tooltip splits what uses the room. */
function roomCell(r) {
  if (r.cap == null) return `<span class="pn-room" title="${num(r.built, 0)} built; no level limit"><b>${num(r.built, 0)}</b></span>`;
  if (r.cap === 0 && r.built === 0) return `<span class="pn-room pn-dim" title="This state has none of the land or deposit this building needs">none</span>`;
  const cap = Math.floor(r.cap + 1e-9), left = Math.max(0, Math.min(cap, r.room ?? 0)), used = cap - left;
  const what = { land: 'land', deposit: 'deposit', harbour: 'harbour' }[r.limitKind] ?? null;
  const other = Math.max(0, Math.round(used - r.built));
  const tip = `Room for ${num(cap, 0)} level${cap === 1 ? '' : 's'}${what ? ` (${what})` : ''} in this state: ${num(r.built, 0)} used by this type`
    + (other > 0 ? `, ${num(other, 0)} by other buildings${what ? ` on the same ${what}` : ''}, building sites or projects waiting in the construction queue` : '')
    + `; ${num(left, 0)} free.`;
  return `<span class="pn-room" title="${esc(tip)}"><b>${num(r.built, 0)}</b></span>`;
}

const ECON_NAME = ['Traditionalism', 'Laissez-faire', 'Interventionism', 'Command Economy'];

/** buildFace(ctx, q, r, view) -> { label, icon, why, off } the Build button's face: the order, or the reason it is greyed. */
export function buildFace(ctx, q, r, view) {
  const size = orderSize(r, view);
  if (r.canBuild && freeRoom(r, view) != null && freeRoom(r, view) < 1)
    return { label: 'No room', icon: 'barred-gate', off: true, size, why: reason('no_room') + ' Levels ordered this week count too.' };
  if (r.canBuild) return { label: `Build ×${num(size)}`, icon: 'crane', off: false, size, why: `The government builds ${num(size)} new level${size === 1 ? '' : 's'} here, paid from the budget${r.cost != null ? `: about ${money(perLevel(r, q) * size)}` : ''}.` };
  const code = r.q.reason, offWhy = code ? reason(code) : (r.block?.why ?? '');
  const techName = (x) => ctx.tables?.techs?.rows?.find((t) => t.id === x)?.name ?? x;
  const known = knownOf(ctx.store, ctx.me), missing = (q.investors?.unlockTechs ?? []).filter((x) => known && !known(x));
  const label = code === 'law' ? `Law: ${ECON_NAME[ctx.store?.snap?.arrays?.econ?.[ctx.me]] ?? 'reserved'}` : code === 'law_share' ? 'State share full'
    : code === 'locked' ? (missing.length ? `Needs ${techName(missing[0])}` : 'Locked') : code === 'not_own' ? 'Not yours' : code ? 'Unavailable' : (r.block?.label ?? 'Unavailable');
  return { label, icon: 'lock', off: true, size, why: `${BUILD_OFF[code] ?? r.block?.label ?? 'Cannot build'}: ${offWhy}` };
}

/** freeRoom(row, view) -> whole levels of room left once this week's orders are in (null: no limit). The quote's room already
 *  leaves out the projects waiting in the queue; view.sent holds the orders the next week has not taken yet. */
export const freeRoom = (r, view) => r.room == null ? null : Math.max(0, r.room - (view?.sent?.[r.state] ?? 0));
// Explicit shortcuts override both the planner preset and buttons with a built-in priority.
export function buildClick(e, defaults) {
  if (e.ctrlKey || e.altKey) return { size: e.ctrlKey ? 10 : 1, ...(e.altKey ? { front: true } : {}) };
  return defaults;
}
export const shortcuts = 'Ctrl+click queues 10 at the end. Alt+click puts 1 first. Ctrl+Alt+click puts 10 first.';

/** orderSize(row, view) -> the levels a Build order adds in this state: the preset, or (Max) all the room, never more than the room. */
export const orderSize = (r, view) => {
  const room = freeRoom(r, view);
  const want = view.max ? Math.max(1, room ?? 1) : view.size;
  return room != null && room >= 1 ? Math.min(want, room) : want;
};
const perLevel = (r, q) => (r.cost != null && q.size > 0 ? r.cost / q.size : null);

/** unfoldHtml(ctx, q, r, view) -> what a clicked row shows: the fixes, materials, funding, subsidy, projects under way. */
function unfoldHtml(ctx, q, r, view) {
  const { tables } = ctx, s = r.q, inv = q.investors;
  const fixes = inv && r.inv && !inv.public && r.inv.candidate ? fixHtml(ctx, inv, r.inv, inv.states) : '';
  const alt = s.reason === 'locked' ? link('Open Technology', 'techtree', {}) : (s.reason === 'law' || s.reason === 'law_share') ? link('Open Laws (Economic System)', 'laws', { tab: 'laws' }) : '';
  const mats = (s.materials ?? []).length ? `<div class="pn-line"><span class="pn-dim">Materials for ${num(q.size)} level${q.size === 1 ? '' : 's'}</span> ${s.materials.map(m => link(goodName(tables, m.good) + ' × ' + num(m.qty), 'market', { good: m.good })).join(' ')}</div>` : '';
  const short = (s.materials ?? []).filter(m => m.shortage).map(m => goodName(tables, m.good));
  const fund = s.reason ? '' : `<div class="pn-line pn-facts"><span title="${esc(`Paid week by week from the treasury, at that week's prices.${blocTip(q)}`)}">${icon('coin', { size: 14 })}Cost today <b>${esc(money(s.cost))}</b>, paid week by week from the treasury</span>${s.weeks ? `<span>${icon('timer', { size: 14 })}Takes <b>${num(s.weeks)} weeks</b></span>` : ''}${s.end ? `<span>${icon('rail', { size: 14 })}Rail to ${esc(stateName(tables, s.end))}</span>` : ''}</div>`;
  const shortage = short.length ? `<div class="pn-line pn-warn">${icon('warning', { size: 14 })}${esc(short.join(', '))} rationed (every stock in the state is empty): building runs at half speed.</div>` : '';
  const projects = (s.projects ?? []).map(p => `<div class="pn-line">${icon('crane', { size: 14 })}${p.public ? 'Government' : 'Private'} project${p.levels > 1 ? ` × ${num(p.levels)} levels, the next` : ''} ${p.stalled ? 'stalled, short of money' : 'under construction'}${p.work == null ? '' : ': ' + pct(p.work) + ' done'}${p.cp && (p.cp.bought > 0 || p.cp.own > 0) ? `<span class="pn-dim" title="Construction points this week: bought from construction sectors in the state, and done by the project's own crews (dearer)"> · this week ${num(p.cp.bought, 1)} points from the sector, ${num(p.cp.own, 1)} by own crews</span>` : ''}${siteCancelButton(p, view.queueBusy)}</div>`).join('');
  const out = s.outcome ? `<div class="pn-line pn-dim">Last government project here (week ${s.outcome.week}): ${s.outcome.cancelled ? 'cancelled' : s.outcome.abandoned ? 'abandoned after ' + s.outcome.stuck + ' weeks without progress' : 'completed'}</div>` : '';
  const why = s.reason ? reason(s.reason) : r.block ? `${r.block.label}: ${r.block.why}` : '';   // the investors' verdict (V3 has no column for it)
  const staffing = staffingText(r);
  return `<div class="pn-open"><div class="pn-line"><b>${esc(r.name)}</b>${why ? `<span class="pn-dim">${esc(why)}</span>` : ''}</div>
    ${staffing && why !== staffing ? `<div class="pn-line pn-dim">${esc(staffing)}</div>` : ''}
    ${fixes || alt ? `<div class="pn-line pn-fixes">${fixes} ${alt}</div>` : ''}${mats}${fund}${shortage}${projects}${out}</div>`;
}

/** expandNow(r, view) -> Victoria 3's expansion impact (map_list_panel.gui GetExpansionRevenueImpact, "Predicted Earnings / week"):
 *  what one more level adds to the earnings of this state's building, at forecast prices: the new level's own Balance, less
 *  the effect on existing and queued levels. Before live settlement, estimate it from the change in unit balance. It turns
 *  red once the next level costs the others more than it earns, which tells how many levels to build. */
export function expandNow(r, view) {
  const x = r.inv?.expand;
  if (!x) return null;
  const n = (r.built ?? 0) + (r.q?.queued ?? 0) + (r.q?.building ?? 0) + (view?.sent?.[r.state] ?? 0);
  const drop = x.impact == null ? Math.max(0, x.balNo - x.bal) * n : -x.impact;
  return { ...x, n, drop, earn: x.bal - drop };
}
const signed = (v) => `${v >= 0 ? '+' : '−'}${money(Math.abs(v))}`;
/** earnCell / prodCell: V3's Earnings and Productivity columns, arrow and colour together. */
function earnCell(e) {
  if (!e) return '<span class="pn-dim">—</span>';
  const up = e.earn >= 0;
  return `<span class="pn-ret ${up ? 'ok' : 'bad'}"><b>${up ? '▲' : '▼'} ${esc(signed(e.earn))}</b></span>`;
}
const prodCell = (e) => (e?.prod == null ? '<span class="pn-dim">—</span>' : `<span class="pn-prod">${esc(money(e.prod))}</span>`);
/** resCell(ctx, id) -> the state's known deposits as icons (V3 shows the state's resources beside its name). */
function resCell(ctx, id) {
  const st = ctx.tables.states.rows.find((x) => x.id === id), dep = (Array.isArray(st?.deposits) ? st.deposits : []).filter((d) => d && d.known > 0);
  return dep.slice(0, 4).map((d) => `<span title="${esc(`${goodName(ctx.tables, d.good)}: ${num(d.known, 0)} level${d.known === 1 ? '' : 's'} known`)}">${icon(`g-${d.good}`, { size: 18, label: goodName(ctx.tables, d.good) })}</span>`).join('');
}
/** expandTip(c, q, v, state, hint?) -> the hover of a + (Construction rows and the building page's level control; hint replaces the click line) (Victoria 3 CAN_EXPAND_BUILDING_TOOLTIP, localization/english line 6311): earnings
 *  and productivity predicted, construction, goods produced and consumed per level, jobs, labour, investors, how to click. */
export function expandTip(c, q, v, state, hint = null) {
  const r = stateRows(c, q).find((x) => x.state === state);
  if (!r) return null;
  const e = expandNow(r, v), face = buildFace(c, q, r, v), type = typeName(c.tables, q.type);
  const more = (r.q?.queued ?? 0) + (r.q?.building ?? 0) + (v?.sent?.[r.state] ?? 0);
  const row = (ic, html, cls = '') => `<div class="tip-r${cls}">${ic ? icon(ic, { size: 15 }) : ''}<span>${html}</span></div>`;
  const val = (x) => `<b class="${x >= 0 ? 'pos' : 'neg'}">${esc(signed(x))}</b>`;
  const head = `<div class="tip-h">${icon(buildingIcon(q.type), { size: 18 })}${esc(`${r.built > 0 || more > 0 ? 'Expand' : 'Build'} ${type} in ${r.name}`)}<b>Size ${num(r.built, 0)}${more ? `+${num(more, 0)}` : ''}</b></div>`;
  const out = [head];
  if (e) {
    out.push(row('coin', `${val(e.earn)} Predicted Earnings / week`));
    if (e.run === 0) out.push(row('', 'No additional sales forecast after existing and queued production.', ' info'));
    else if (e.n > 0 && Math.abs(e.drop) >= 0.005) out.push(row('',
      `New level ${esc(signed(e.bal))} per week. Price changes on ${num(e.n, 0)} existing or queued level${e.n === 1 ? '' : 's'} change earnings by ${esc(signed(-e.drop))}.`, ' info'));
    if (e.prod != null) out.push(row('coin', `<b>${esc(money(e.prod))}</b> Predicted Productivity${r.built > 0 && e.prodNow != null ? ` (${val(e.prod - e.prodNow)} from current)` : ''} <small>a year per 1,000 workers</small>`));
  }
  const per = perLevel(r, q);
  if (per != null) out.push(row('crane', `<b>${esc(money(per))}</b> Construction per level${r.q?.weeks ? `, ${num(r.q.weeks)} weeks` : ''}`));
  const goods = (list, sign) => list.map((g) => row(g.kind === 'good' ? `g-${g.id}` : 'coin', `${esc(g.name)}: <b class="${sign > 0 ? 'pos' : 'neg'}">${sign > 0 ? '+' : '+'}${esc(num(g.qty, 2))}</b> per level (${esc(money(g.value))})`)).join('');
  if (e?.out?.length) out.push(`<div class="tip-s">Goods Production:</div>${goods(e.out, 1)}`);
  if (e?.in?.length) out.push(`<div class="tip-s">Goods Consumption:</div>${goods(e.in, -1)}`);
  if (e?.jobs?.length) out.push(`<div class="tip-s">Increased Employment:</div>` + e.jobs.map((j) => row('worker', `${esc(j.prof)}: <b class="pos">+${esc(kHeads(j.n))}</b> per level (wages ${esc(money(j.wage))} a week)`)).join(''));
  const labour = staffingText(r);
  if (labour) out.push(`<div class="tip-s">Available Labor:</div>${row('worker', esc(labour))}`);
  const iv = r.block && !r.block.good ? `${r.block.label}: ${r.block.why}` : r.inv?.candidate && !r.block && e?.run !== 0 ? 'Private investors will build here on their own.' : '';
  if (iv) out.push(row('crane', esc(iv), ' info'));
  out.push(`<div class="tip-hint">${icon('info')}${esc(face.off ? face.why : hint ?? `Click to queue ${num(face.size)} level${face.size === 1 ? '' : 's'} (Levels above sets how many).`)}</div>`);
  if (!face.off) out.push(`<div class="tip-hint">${shortcuts}</div>`);
  return `<div class="tip pn-tip">${out.join('')}</div>`;
}
registerTip('pnx', (state) => (quote && ctx ? expandTip(ctx, quote, view, state) : null));

/** statesHtml(ctx, q, view) -> the table: one row per state, best first; every column sorts. */
function statesHtml(ctx, q, view) {
  const rows = sortRows(stateRows(ctx, q), pnSort, { name: r => r.name, room: r => r.built + (r.q?.queued ?? 0) + (r.q?.building ?? 0), staff: r => r.staffFree, pw: r => expandNow(r, view)?.prod ?? -Infinity, ret: r => expandNow(r, view)?.earn ?? -Infinity });
  const sh = (k, label) => sortAttrs('planner', k, pnSort, label);
  const body = rows.map(r => {
    const open = view.state === r.state;
    const e = expandNow(r, view), face = buildFace(ctx, q, r, view), sent = view.sent?.[r.state] ?? 0, queued = r.q?.queued ?? 0, under = r.q?.building ?? 0, more = sent + queued + under;
    const tip = face.off ? face.why : `${face.why} Click to queue it now.`;
    const act = `<button type="button" class="pn-build${face.off ? ' off' : ''}" data-build="${esc(r.state)}" ${face.off ? `title="${esc(tip)}"` : `data-explain="pnx:${esc(r.state)}"`} aria-label="${esc(face.off ? face.label : `Queue ${face.size} level${face.size === 1 ? '' : 's'} in ${r.name}`)}"${face.off ? ' disabled' : ''}>${face.off ? icon('lock', { size: 13 }) : '+'}</button>`;
    const enough = r.staffFree != null && r.staffPerUnit > 0 ? r.staffFree >= r.staffPerUnit : null;
    const free = r.staffFree != null ? `<span class="pn-free" title="${esc(staffingText(r))}"><b>${esc(kHeads(r.staffFree))}</b>${enough == null ? '' : enough ? '<i class="ok">✓</i>' : '<i class="bad">✗</i>'}</span>` : '<span class="pn-dim">—</span>';
    return `<tr class="pn-row${open ? ' open' : ''}${face.off ? ' blocked' : ''}" data-row="${esc(r.state)}"${r.bid != null ? ` data-bid="${esc(r.bid)}" title="Open this building in ${esc(r.name)}"` : (r.q?.building > 0 || r.q?.queued > 0) ? ` data-new="1" title="Open this building in ${esc(r.name)} (being built)"` : ''} aria-expanded="${open}">
      <td class="l"><button type="button" class="pn-sl" data-open="state" data-args="${esc(JSON.stringify({ state: r.state, tab: 'buildings' }))}">${esc(r.name)}</button></td>
      <td class="pn-res">${resCell(ctx, r.state)}</td><td>${roomCell(r)}${more ? `<span class="pn-sent" title="${esc(sentTip(sent, queued, under))}">+${num(more)}</span>` : ''}</td><td>${free}</td><td>${prodCell(e)}</td><td>${earnCell(e)}</td><td class="act">${act}</td></tr>`
      + (open ? `<tr class="pn-more"><td colspan="7">${unfoldHtml(ctx, q, r, view)}</td></tr>` : '');
  }).join('');
  const th = (k, label, tip, ic) => `<th ${sh(k, tip)}${k === 'name' ? ' class="l"' : ''}>${ic ? icon(ic, { size: 14, label }) : ''}<span>${label}</span>${sortMark(pnSort, k)}</th>`;
  return `<div class="pn-table"><table><thead><tr>${th('name', 'State', 'State', '')}<th title="Known deposits of the state">${icon('g-raw', { size: 14, label: 'Resources' })}</th>${th('room', 'Levels', 'Levels built + queued or under construction (hover for the room left)', 'barred-gate')}${th('staff', 'Labor', 'Available labor: local workers who could fill new jobs (✓ enough for one level)', 'worker')}`
    + `${th('pw', 'Productivity', 'Predicted Productivity of the building once expanded, as in Victoria 3: (revenue − input costs) × 52 ÷ workforce, here per 1,000 workers a year', 'gear-run')}${th('ret', 'Earnings', 'Predicted Earnings / week, as in Victoria 3: what one more level adds to this building\'s earnings, at forecast prices counting the queued levels and your orders. Red: the next level costs the levels already there more than it earns', 'coin')}<th class="act"></th></tr></thead><tbody>${body}</tbody></table></div>
    <p class="pn-dim">Best states first. <b>+</b> queues government construction there at once, paid from the construction budget; the government may build wherever there is room. Private investors build on their own when the balance pays for the cost. Click a row for materials, funding and fixes.</p>`;
}

/** queueHtml(ctx, q, view) -> the works queue: projects under way in your states, then state projects waiting for money. */
export function queueHtml(ctx, q, view) {
  const { tables } = ctx, all = !!view.queueAll;
  const under = (q.states ?? []).flatMap(s => (s.projects ?? []).map(p => ({ type: q.type, state: s.state, weeks: s.weeks, p })));
  const items = under.map(x => {
    const left = x.p.work == null || !x.weeks ? null : Math.max(1, Math.ceil(x.weeks * (1 - x.p.work)));
    return `<li class="pn-q">${icon(buildingIcon(x.type), { size: 24 })}<span class="pn-qs">${esc(stateName(tables, x.state))}${x.p.levels > 1 ? ` × ${num(x.p.levels)}` : ''}</span>
      <span class="pn-prog" title="${x.p.work == null ? '' : pct(x.p.work) + ' built'}"><i style="width:${((x.p.work ?? 0) * 100).toFixed(0)}%"></i></span>
      <span class="pn-qw">${x.p.stalled ? `${icon('warning', { size: 13 })}stalled` : left != null ? `${icon('timer', { size: 13 })}${num(left)} wk left` : '—'}</span>${siteCancelButton(x.p, view.queueBusy)}</li>`;
  });
  const waiting = q.queue ?? [], busy = !!view.queueBusy, off = (no) => (busy || no ? ' disabled' : '');
  waiting.forEach((x, k) => {
    if (!all && x.type !== q.type) return;
    const name = `${typeName(ctx.tables, x.type)} in ${stateName(tables, x.state)}`;
    const tools = `<span class="pn-qact">
      <button type="button" data-qmove="${k}" data-dir="up" title="${esc(busy ? 'Order sent: advance one week' : 'Start sooner: move ' + name + ' up one place')}"${off(k === 0)}>${icon('up-arrow', { size: 13 })}</button>
      <button type="button" data-qmove="${k}" data-dir="down" title="${esc(busy ? 'Order sent: advance one week' : 'Start later: move ' + name + ' down one place')}"${off(k === waiting.length - 1)}>${icon('down-arrow', { size: 13 })}</button>
      <button type="button" data-qcancel="${k}" title="${esc(busy ? 'Order sent: advance one week' : 'Cancel ' + name + ': nothing has been paid on it yet')}"${off(false)}>${icon('cross', { size: 13 })}</button></span>`;
    items.push(`<li class="pn-q">${icon(buildingIcon(x.type), { size: 24 })}<span class="pn-qs">${esc(stateName(tables, x.state))}${all ? ` · ${esc(typeName(ctx.tables, x.type))}` : ''} × ${num(x.size)}</span>
      <span class="pn-prog wait"><i style="width:0"></i></span><span class="pn-qw">${icon('timer', { size: 13 })}place ${num(k + 1)}</span>${tools}</li>`);
  });
  return `<section class="pn-queue"><h3>${icon('crane', { size: 18 })}Construction queue
    <span class="pn-seg"><button type="button" data-queue-scope="one" class="${all ? '' : 'on'}">This building</button><button type="button" data-queue-scope="all" class="${all ? 'on' : ''}">All</button></span>
    ${link('Open full queue', 'works')} ${link('Open construction budget', 'money', { tab: 'budget' })}</h3>
    ${items.length ? `<ul>${items.join('')}</ul>` : '<p class="pn-dim">Nothing is being built or waiting.</p>'}
    <p class="pn-dim">${busy ? `${icon('timer', { size: 12 })}Queue order sent: it takes effect when the next week runs. ` : ''}Waiting projects start in order as the construction budget pays for them. Cancelling a waiting project costs nothing. Projects of other buildings show under All.</p></section>`;
}

/** plannerHtml(ctx, q, view) -> the whole screen. q is null until the first quote (or without a type): picker and a prompt. */
/** ledgerHtml(ctx, sort) -> Victoria 3's "Production in States Ledger": the left panel while the construction bar is open and no
 *  building is chosen. One row per own state: name (opens the State), population and GDP contribution a year; sortable. */
export function ledgerHtml(ctx, sort = { key: 'gdp', dir: -1 }, ptab = null, busy = new Map()) {
  const sn = ctx.store?.static?.stateNation ?? [], A = ctx.store?.snap?.arrays ?? {}, nP = ctx.store?.static?.ids?.professions?.length ?? 0;
  const rows = [];
  sn.forEach((n, s) => { if (n === ctx.me) { const sid = ctx.tables?.states?.rows?.[s]?.id ?? s; rows.push({ s, sid, name: stateName(ctx.tables, sid), pop: popOf(A, s, nP), gdp: gdpYear(A, s) }); } });
  const list = sortRows(rows, sort, { name: r => r.name, pop: r => r.pop ?? -1, gdp: r => r.gdp ?? -1 });
  const total = rows.reduce((a, r) => a + (r.gdp ?? 0), 0);
  const th = (k, label, tip, cls = '') => `<th ${sortAttrs('ledger', k, sort, tip)}${cls ? ` class="${cls}"` : ''}><span>${label}</span>${sortMark(sort, k)}</th>`;
  const body = list.map(r => `<tr class="lg-row"><td class="l"><button type="button" class="lg-sl" data-open="state" data-args="${esc(JSON.stringify({ state: r.sid }))}" title="Open ${esc(r.name)}">${icon('flag', { size: 13 })}${esc(r.name)}</button></td>`
    + `<td>${r.pop == null ? '–' : esc(kHeads(r.pop))}</td><td class="g">${r.gdp == null ? '–' : esc(money(r.gdp))}</td>`
    + `<td class="sh" title="share of the nation's GDP"><i style="width:${total > 0 && r.gdp ? Math.round(r.gdp / total * 100) : 0}%"></i></td></tr>`).join('');
  // fill the area under the table: the buildings of the group open in the bar, with what is built and what is queued
  const brs = ctx.tables?.buildings?.rows ?? [], headOf = (r) => String(r.group ?? 'Other').split(':')[0];
  const heads = [...new Set(brs.map(headOf))], head = heads.includes(ptab) ? ptab : heads[0], counts = siteCounts(ctx);
  const cat = brs.filter((r) => headOf(r) === head && r.id !== 'plots').map((r) => {
    const n = counts.get(r.id) ?? 0, b = busy.get(r.id) ?? 0, locked = isLocked(ctx, r.id), absent = locked ? null : absentNote(ctx, r.id);
    return `<button type="button" class="lg-b${locked ? ' locked' : absent ? ' absent' : ''}" data-open="planner" data-args="${esc(JSON.stringify({ type: r.id }))}" title="${esc(locked ? (lockNote(ctx.tables, r.id) ?? 'Locked: check the Technology.') : absent ? `${r.name ?? r.id}: ${absent}` : `${r.name ?? r.id}: open it to see the best state`)}">${icon(buildingIcon(r.id), { size: 22, label: r.name ?? r.id })}<span>${esc(r.name ?? r.id)}</span><small>${n ? `${num(n)} built` : ''}${b ? `${n ? ' · ' : ''}${num(b)} queued` : ''}</small></button>`;
  }).join('');
  const queued = [...busy.values()].reduce((a, n) => a + n, 0);
  const catHtml = cat ? `<section class="lg-cat"><h3>${esc(head ?? '')}</h3><div class="lg-bs">${cat}</div><p class="pn-dim">${queued ? `${num(queued)} level${queued === 1 ? '' : 's'} queued or under construction. ` : ''}Pick a building to see where it pays best.</p></section>` : '';
  return `<div class="pn-wrap"><section class="pn lg"><header class="lg-h">${icon('building', { size: 16 })}<span>Production in States</span></header>`
    + `<table class="lg-t"><thead><tr>${th('name', 'State', 'Sort by name', 'l')}${th('pop', 'Population', 'Sort by population')}${th('gdp', 'GDP Contribution', 'GDP a year: what every building in the state sold less the goods it used up, this week × 52')}<th class="sh"></th></tr></thead><tbody>${body}</tbody></table>${catHtml}</section></div>`;
}

export function plannerHtml(ctx, q, view) {
  if (!ctx.args?.type || !q) {
    if (!ctx.args?.type && ctx.store) return ledgerHtml(ctx, view?.lgSort, barView.ptab, busyLevels(wq));
    return `<div class="pn-wrap"><section class="pn"><div class="pn-main"><header class="pn-top"><div class="pn-ask">${ctx.args?.type ? 'Checking costs and investors…' : `Pick a building to construct${ctx.args?.state ? ` in <b>${esc(stateName(ctx.tables, ctx.args.state))}</b>` : ''}`}</div></header>
      <p class="pn-prompt">${ctx.args?.type ? '' : 'Pick a building from the bar along the bottom of the screen.'}</p></div></section></div>`;
  }
  // the last order: builds go out at once (no dialog); this line says what was sent and, once the week runs, whether it was taken
  const order = view.order ?? view.last, result = q.receipt;
  const status = order && (order.kind === 'note' ? 'Nothing queued' : result ? (result.accepted ?
    (order.kind === 'state_build' ? 'Added to the construction queue' : order.stop ? 'Subsidy stopped' : 'Subsidy started') + ' · Week ' + result.week
    : 'Refused: ' + reason(result.reason)) : order.kind === 'state_build' ? 'Ordered: joins the construction queue when the week runs' : 'Order sent: it takes effect when the next week runs');
  const none = missingHtml(ctx, q);
  const receipt = !order ? '' : `<article class="pn-receipt${result && !result.accepted ? ' bad' : ''}" role="status">${icon(result?.accepted ? 'check' : result ? 'warning' : 'timer', { size: 15 })}<strong>${esc(status)}</strong>
    <span class="pn-dim">${esc(order.label)}</span><button type="button" class="pn-x" data-plan-action="reset" title="Hide" aria-label="Hide">${icon('cross', { size: 12 })}</button></article>`;
  return `<div class="pn-wrap"><section class="pn"><div class="pn-main">${none ? heroHtml(ctx, q, view, true) + none : heroHtml(ctx, q, view) + statesHtml(ctx, q, view) + notesHtml(ctx, q, view)}${queueLine(q)}${receipt}</div></section></div>`;
}

// ---- styles, injected once (the market screen's way)
const CSS = `
.pn-wrap { container-type: inline-size }
.pn { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; align-items: start; font-variant-numeric: tabular-nums; min-width: 0 }
.pn h2, .pn h3, .pn p { margin: 0 } .pn h3 { font-size: 13px }
.pn-dim { color: var(--dim); font-size: 12px }
.pn-warn { color: var(--warn); font-size: 12px }
.pn-main { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; min-width: 0 }
.pn-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap }
/* head: Victoria 3's centred prompt, cost, Levels buttons and the (Build All) bar */
.pn-top { display: grid; justify-items: center; gap: 3px; padding: 4px 8px 2px; text-align: center }
.pn-ask { font: 16px var(--title); color: var(--ink) } .pn-ask b { color: #fff; font-weight: 700 }
.pn-what { color: var(--gold-hi); font-weight: 700 }
.pn-cost { display: inline-flex; align-items: center; gap: 6px; font: 17px var(--title); color: var(--gold-hi); cursor: help } .pn-cost b { font-size: 19px; font-weight: 700; color: #ffd98a }
.pn-costsub { margin-top: -3px; font-size: 12px; color: var(--ink-dim, #a9b4bb) }
.pn-presets { display: flex; gap: 6px; align-items: center; justify-content: center } .pn-presets > span { color: var(--ink); font-size: 13px; margin-right: 2px }
.pn .pn-presets button { min-height: 22px; min-width: 46px; padding: 0 10px; font-size: 13px; background: linear-gradient(180deg, #34404c, #232c35); border: 1px solid #6d7d8c; border-radius: 3px; box-shadow: none; color: var(--ink) }
.pn .pn-presets button.on { border-color: #e9d9a8; background: linear-gradient(180deg, #4b5b6b, #33404c); color: #fff; box-shadow: inset 0 0 0 1px #e9d9a855 }
.pn button.pn-all { width: 100%; min-height: 26px; padding: 2px 10px; font-size: 13px; color: #e6ecf2; border: 1px solid #8193a6; border-radius: 4px; background: linear-gradient(180deg, #4c5f77, #36475c 55%, #2c3b4e); box-shadow: inset 0 1px 0 #ffffff22 }
.pn button.pn-all:hover { filter: brightness(1.15) }
/* the state table */
.pn-table { overflow-x: auto }
.pn table { width: 100%; border-collapse: separate; border-spacing: 0 3px; white-space: nowrap }
.pn th { font-size: 11.5px; font-weight: 600; color: #cfd6dd; text-align: center; padding: 3px 4px; background: linear-gradient(180deg, #2b343e, #1c232b); border: 1px solid #4d5b69; border-left: none }
.pn th:first-child { border-left: 1px solid #4d5b69 }
.pn th .ic { margin-right: 3px; vertical-align: -3px } .pn th > span { vertical-align: middle }
.pn th.act { width: 34px; background: none; border: none }
.pn td { text-align: center; padding: 0 6px; height: 28px; font-size: 13px; color: #f1f4ee }
.pn th.l, .pn td.l { text-align: left }
.pn tbody tr.pn-row td { background: linear-gradient(180deg, #3f6e36, #2e5628); border-top: 1px solid #6a9a5a55; border-bottom: 1px solid #0006 }
.pn tbody tr.pn-row td.l { padding: 0; background: linear-gradient(180deg, #33465a, #233243); border: 1px solid #5d7389; border-radius: 3px 0 0 3px }
.pn tbody tr.pn-row td.act { background: none; border: none; padding: 0 0 0 4px; width: 30px }
.pn tbody tr.pn-row.blocked td:not(.l):not(.act) { background: linear-gradient(180deg, #4a3f3a, #362d29); color: #c9bfb6 }
.pn tbody tr.pn-row:hover td:not(.act) { filter: brightness(1.15) }
.pn tbody tr.pn-row.open td:not(.act) { filter: brightness(1.22) }
.pn-row { cursor: pointer }
.pn td button.pn-sl { display: block; width: 100%; min-width: 110px; text-align: left; background: none; border: none; box-shadow: none; padding: 4px 8px; color: #f3ead2; font-size: 13px; min-height: 0; text-decoration: none }
.pn td button.pn-sl:hover { color: #fff; text-decoration: underline }
.pn-room b { color: #fff; font-weight: 600 }
.pn-sent { margin-left: 5px; padding: 0 4px; border-radius: 3px; background: #e9d9a8; color: #2a2008; font-size: 11px; font-weight: 700 }
.pn-free b { font-weight: 600 } .pn-free i { font-style: normal; margin-left: 3px; font-weight: 700 } .pn-free i.ok { color: #9ff08a } .pn-free i.bad { color: #ff8a7a }
.pn-ret b { font-size: 13px } .pn-ret.ok b { color: #a9f59a } .pn-ret.bad b { color: #ff9a8a }
.pn-res { white-space: nowrap } .pn-res span { display: inline-flex; vertical-align: middle; margin-right: 2px }
.pn-iv { display: inline-flex; vertical-align: middle } .pn-iv.yes { color: #a9f59a } .pn-iv.warn { color: var(--warn) } .pn-iv.hold { color: #d8cfc4 }
.pn button.pn-build { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 26px; min-height: 0; padding: 0; font: 700 20px/1 var(--body, sans-serif); color: #fff; border: 1px solid #9fb6d0; border-radius: 3px; background: linear-gradient(180deg, #4d73a5, #2f5080 55%, #24406a); box-shadow: inset 0 1px 0 #ffffff33, 0 1px 2px #0008 }
.pn button.pn-build:hover { filter: brightness(1.2) } .pn button.pn-build:active { transform: translateY(1px) }
.pn button.pn-build:disabled { background: linear-gradient(180deg, #3b4148, #2a2f35); border-color: #59616a; color: #9aa3ab; cursor: not-allowed }
.pn-more td { text-align: left; background: #00000038; padding: 8px 14px 10px 14px; height: auto; white-space: normal }
.pn-open { display: grid; gap: 6px } .pn-fixes button, .pn-open .pn-line button { min-height: 26px; padding: 2px 9px; font-size: 12px }
.pn-facts { gap: 6px 14px } .pn-facts span { display: inline-flex; align-items: center; gap: 4px; font-size: 12.5px; color: var(--dim) } .pn-facts b { color: var(--ink) }
/* the last order, one quiet line */
/* last in the panel and sticky at its bottom edge: it floats in view without pushing the state table down */
.pn-receipt { position: sticky; bottom: 6px; z-index: 2; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 4px 8px; background: #2c3a2a; border: 1px solid #5d8a4f; border-radius: 4px; font-size: 12.5px; box-shadow: 0 2px 10px #000a }
.pn-receipt.bad { background: #3a2a28; border-color: var(--neg) } .pn-receipt strong { font-weight: 600 }
.pn button.pn-x { margin-left: auto; min-height: 0; width: 22px; height: 20px; padding: 0; display: inline-flex; align-items: center; justify-content: center }
/* under the table: investors, subsidy, queue line */
.pn-none { display: grid; gap: 8px; padding: 10px 12px; background: #00000026; border: 1px solid var(--line); border-radius: 4px }
.pn-none h3 { margin: 0; display: flex; gap: 6px; align-items: center }
.pn-where { margin: 0; padding: 0; list-style: none; display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 4px 12px }
.pn-notes { display: grid; gap: 6px; padding: 6px 8px; background: #00000026; border: 1px solid var(--line); border-radius: 4px }
.pn-chip { display: inline-flex; align-items: center; gap: 5px; padding: 2px 9px; border-radius: 12px; font-size: 12px; font-weight: 600; border: 1px solid currentColor; white-space: nowrap }
.pn-pos { color: var(--pos); background: var(--pos-bg) } .pn-neg { color: var(--neg); background: var(--neg-bg) } .pn-warn.pn-chip, .pn-chip.pn-warn { color: var(--warn); background: var(--warn-bg) }
.pn-chip.pn-good { color: var(--pos); background: var(--pos-bg) }
.pn-info { color: var(--info); background: var(--info-bg) } .pn-neutral { color: var(--neutral); background: #ffffff10 }
.pn-sub { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 2px 0 }
.pn-sbh { display: inline-flex; align-items: center; gap: 5px; font: 600 13px var(--title); font-variant: small-caps; letter-spacing: .05em; color: var(--gold-hi) }
.pn button.pn-subbtn { display: inline-flex; align-items: center; gap: 6px; min-height: 24px; padding: 2px 12px; font-weight: 600; font-size: 12px }
.pn button.pn-subbtn:disabled { opacity: .5 }
.pn button.pn-subbtn.stop:hover { color: var(--neg); border-color: currentColor }
.pn-qline { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 12.5px; color: var(--dim) } .pn-qline b { color: var(--ink) }
.pn button.lnk { background: none; border: none; box-shadow: none; min-height: 0; padding: 2px 4px; color: #9fd0ff; font-size: 12.5px; text-decoration: underline dotted; text-underline-offset: 3px }
.pn button.lnk:hover { color: #d4ecff; text-decoration-style: solid }
.pn-prompt { font-size: 14px; color: var(--dim); padding: 12px 4px; text-align: center }
.pn button:focus-visible, .pn-row:focus-visible { outline: 2px solid var(--gold-hi) }
/* Production in States Ledger (no building chosen): V3's dark blue rows, name plate left, figure right */
.lg-h { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 4px 8px; background: linear-gradient(180deg, #2b343e, #1c232b); border: 1px solid #4d5b69; font: 600 14px var(--title); color: var(--ink) }
.lg-h small { flex-basis: 100%; font: 12px var(--body, sans-serif); color: var(--dim) }
.lg-cat h3 { margin: 8px 0 4px; font: 600 14px var(--title); color: var(--gold-hi) } .lg-bs { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 4px }
.lg-b { display: grid; grid-template-columns: 24px minmax(0, 1fr); align-items: center; column-gap: 6px; padding: 4px 6px; text-align: left; font-size: 12.5px; border: 1px solid #4b5864; border-radius: 3px; background: linear-gradient(180deg, #2a333c, #1b2128) } .lg-b span { white-space: normal; overflow-wrap: anywhere; } .lg-b small { grid-column: 2; color: var(--dim); font-size: 11px; min-height: 13px } .lg-b.locked { opacity: .55 } .lg-b.absent { opacity: .45; filter: grayscale(1) }
.lg-t { width: 100%; border-collapse: separate; border-spacing: 0 2px }
.pn .lg-t th { text-align: right } .pn .lg-t th.l { text-align: left } .pn .lg-t th.sh { width: 60px; background: none; border: none }
.pn .lg-t td { height: 26px; padding: 0 8px; text-align: right; background: linear-gradient(180deg, #2c3f55, #22324a); border-top: 1px solid #4a637d66; border-bottom: 1px solid #0007; font-size: 13px }
.pn .lg-t td.l { padding: 0; text-align: left } .pn .lg-t td.g { color: #ffd98a; font-weight: 600 }
.pn .lg-t td.sh { padding: 0 6px 0 0; background: none; border: none } .lg-t td.sh i { display: block; height: 6px; background: var(--gold); border-radius: 2px; min-width: 1px }
.lg-t tr.lg-row:hover td:not(.sh) { filter: brightness(1.2) }
.pn .lg-t button.lg-sl { display: flex; align-items: center; gap: 6px; width: 100%; background: none; border: none; box-shadow: none; padding: 3px 8px; min-height: 0; color: #f3ead2; font-size: 13px; text-align: left }
.pn .lg-t button.lg-sl:hover { color: #fff; text-decoration: underline }
/* the construction bar, pinned to the foot of the panel: group tabs over a row of cards (Victoria 3) */
/* the construction bar: Victoria 3's strip along the foot of the screen (below the map), group tabs on top, cards below */
#pn-bar { position: absolute; z-index: 18; left: var(--nav-w); right: 0; bottom: 0; display: flex; justify-content: center; pointer-events: none }
#pn-bar .pn-picker { pointer-events: auto; zoom: var(--ui, 1); position: relative; width: 100%; padding: 0 44px 6px; box-sizing: border-box;
  background: linear-gradient(180deg, #20272e 0, #14191e 30px, #0f1317); border-top: 1px solid #00000080; box-shadow: 0 -4px 14px #000a }
#pn-bar .pn-ptabs { display: flex; justify-content: center; gap: 3px; margin-top: -1px }
#pn-bar .pn-ptab { flex: 0 1 150px; display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-width: 0; min-height: 25px; padding: 0 10px;
  font: 600 12px var(--title); letter-spacing: .02em; color: #8f99a2; background: linear-gradient(180deg, #252d35, #1a2027); border: 1px solid #3c4650; border-top: none;
  border-radius: 0 0 6px 6px; box-shadow: none; cursor: pointer; white-space: nowrap }
#pn-bar .pn-ptab span { white-space: normal; overflow-wrap: anywhere; }
#pn-bar .pn-ptab .ic { opacity: .6 }
#pn-bar .pn-ptab:hover { color: #d9dfe4 }
#pn-bar .pn-ptab.on { color: var(--gold-hi); background: linear-gradient(180deg, #3a4651, #28313a); border-color: var(--gold-lo); box-shadow: inset 0 -2px 0 var(--gold) }
#pn-bar .pn-ptab.on .ic { opacity: 1 }
#pn-bar .pn-tiles { display: flex; justify-content: safe center; gap: 4px; overflow-x: auto; padding: 7px 2px 2px; scrollbar-width: thin }
#pn-bar .pn-tile { position: relative; flex: 0 0 66px; display: flex; flex-direction: column; align-items: center; gap: 0; padding: 0; min-height: 84px; overflow: hidden;
  line-height: 1.05; font-size: 10.5px; text-align: center; color: #e8ecef; cursor: pointer;
  background: linear-gradient(180deg, #4b6672, #2b3d46 55%, #1e2a31); border: 1px solid #6b8591; border-radius: 3px; box-shadow: inset 0 1px 0 #ffffff26, 0 2px 4px #0008 }
#pn-bar .pn-tile:hover { filter: brightness(1.18) }
#pn-bar .pn-tile.on { border-color: var(--gold-hi); box-shadow: 0 0 0 1px var(--gold-hi), 0 0 10px #f2d27a66, inset 0 1px 0 #ffffff26 }
#pn-bar .pn-tile.locked { opacity: .5 } #pn-bar .pn-tile.locked .ic { filter: grayscale(1) } #pn-bar .pn-tile.absent { opacity: .45 } #pn-bar .pn-tile.absent .ic { filter: grayscale(1) }
#pn-bar .pn-ti { display: flex; align-items: center; justify-content: center; height: 40px; margin-top: 4px }
#pn-bar .pn-tn { white-space: normal; overflow-wrap: anywhere; min-height: 22px; padding: 0 2px; text-shadow: 0 1px 1px #000 }
#pn-bar .pn-tc { margin-top: auto; align-self: stretch; display: flex; align-items: center; justify-content: center; gap: 2px; height: 16px; font-size: 11px; font-weight: 700; color: #ffd98a; background: #0000006b }
#pn-bar .pn-badge { position: absolute; top: 2px; left: 3px; font: 700 13px var(--serif); color: #b6e39a; line-height: 14px; text-shadow: 0 1px 2px #000 }
#pn-bar .pn-badge.bz { left: auto; right: 3px; color: #8fd0ff }
#pn-bar .pn-badge.lk { left: auto; right: 2px }
#pn-bar .pn-barx { position: absolute; right: 8px; top: 34px; width: 28px; height: 28px; padding: 0; display: flex; align-items: center; justify-content: center;
  border-radius: 50%; border: 1px solid var(--gold-lo); background: linear-gradient(180deg, #3b4652, #232b33); color: #e4ddc8; cursor: pointer }
#pn-bar .pn-barx:hover { filter: brightness(1.25) }
/* while the bar is up, the panel, the dock and the map mode bar sit above it */
#app:has(#pn-bar) #panel[data-kind="side"] { bottom: calc(var(--pn-bar-h, 0px) / var(--ui, 1)) }
#app:has(#pn-bar) #dock { bottom: calc(var(--pn-bar-h, 0px) / var(--ui, 1) + 8px) }          /* the panel, dock and map mode bar are zoomed: undo it */
#app:has(#pn-bar) #world .mp-bar { bottom: calc(var(--pn-bar-h, 0px) / var(--ui, 1) + 10px) }
/* Construction needs a wider side panel than the 440px default so the state table fits */
#panel[data-kind="side"]:has(.pn) { width: 600px }
#app:has(#panel[data-kind="side"]:not([hidden]) .pn) #world .mp-bar, #app:has(#panel[data-kind="side"]:not([hidden]) .pn) #world .mp-sub { left: calc(var(--nav-w) + 600px + 12px); max-width: calc(var(--uiw) - var(--nav-w) - 600px - 500px) }
#app:has(#panel[data-kind="side"]:not([hidden]) .pn) #outliner { max-width: calc(var(--uiw) - var(--nav-w) - 600px - 40px) }
@container (max-width: 560px) {
  .pn td { padding: 0 3px } .pn th { font-size: 11px } .pn th > span { display: none }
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
let receiptNumber = 0, snapWeek = null, fetchedKey = null;
// patched in place, not rebuilt: rebuilding every icon and card each tick made the panel flash (morph.js)
function paint() {
  const scroll = root.scrollTop;
  morph(root, plannerHtml(ctx, quote, view));
  root.scrollTop = scroll;
  paintBar();
}
// ---- the construction bar (Victoria 3): opened only by the dock's Construction button (app.js), not by this panel.
// It stays open while the panel shows the chosen building; picking a card opens this panel with that type.
let bar = null, wq = null, barCtx = null, barWeek = null;
const barView = { ptab: null, state: null };
function paintBar() {
  if (!bar || !barCtx) return;
  const type = root ? ctx?.args?.type : null, state = barView.state ?? (root ? ctx?.args?.state : null);
  morph(bar, pickerHtml({ ...barCtx, args: { type, state } }, barView, busyLevels(wq, type, root ? view?.sent : null)));
  bar.parentElement?.style.setProperty('--pn-bar-h', bar.offsetHeight + 'px');   // the panel, dock and map mode bar sit above it
}
function barClick(e) {
  const pt = e.target.closest('[data-ptab]');
  if (pt) { barView.ptab = pt.dataset.ptab; paintBar(); if (root && !ctx?.args?.type) morph(root, plannerHtml(ctx, null, view)); return; }
  if (e.target.closest('[data-bar-close]')) { closeBar(); if (root) document.querySelector('#panel [data-close]')?.click(); }
  // a card carries data-open: the app's own click handler on #app opens it
}
function fetchQueue() {
  const c = barCtx ?? ctx;
  c?.detail('worksQueue', null, {}).then(next => { if (!bar) return; wq = next; paintBar(); }, () => {});
}
const dockOn = (on) => { if (typeof document !== 'undefined') document.querySelector('#dock [data-bar]')?.classList.toggle('on', on); };
export const barIsOpen = () => !!bar;
/** openBar(context, args): show the construction bar; args.state (a state's Build button) builds in that state. */
export function openBar(context, args = {}) {
  barCtx = context; barView.state = args.state ?? null;
  injectCss();
  const app = document.getElementById('app');
  if (!app) return;
  if (!bar) { bar = document.createElement('div'); bar.id = 'pn-bar'; app.append(bar); bar.addEventListener('click', barClick); }
  dockOn(true); paintBar(); fetchQueue();
}
export function closeBar() {
  bar?.parentElement?.style.removeProperty('--pn-bar-h'); bar?.remove(); bar = null; wq = null; barView.state = null; dockOn(false);
}
/** barUpdate(snap, context): the counts change once a week. */
export function barUpdate(snap, context) {
  if (!bar) return;
  barCtx = context;
  if (snap?.week != null && snap.week !== barWeek) { barWeek = snap.week; fetchQueue(); }
}

async function refresh() {
  fetchQueue();
  if (!ctx.args?.type) { morph(root, plannerHtml(ctx, null, view)); paintBar(); return; }   // app.js sends a typeless open to the bar; kept for safety   // no type: the bar and a prompt
  const token = ++request;
  try {
    const next = await ctx.detail('buildPlan', ctx.args.type, {
      size: view.size, receiptId: view.order?.receiptId ?? view.last?.receiptId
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
  const type = ctx.args.type, name = typeName(ctx.tables, type);
  const where = build ? stateName(ctx.tables, row.state) : '';
  const label = build ? `${name} in ${where}: ${size} level${size === 1 ? '' : 's'}, about ${money((row.cost ?? 0) / quote.size * size)}`
    : `Subsidy: the treasury covers the losses of every privately owned ${name}`;
  const args = build ? { type, state: row.state, size, ...(row.leg != null ? { leg: row.leg } : {}) }
    : { type, kind: 'subsidy', on: true };
  if (!root || view.order) return;
  const receiptId = 'plan-' + (++receiptNumber);
  view.order = { kind, label, receiptId };
  quote = { ...quote, receipt: null };
  ctx.send({ kind, args: { ...args, receiptId } });
  paint();
}
/** buildNow(state): as in Victoria 3, the + button queues government construction at once (no dialog). Several clicks send several orders;
 *  the row counts what was ordered this week and the receipt line follows the last one. */
function buildNow(state, e) {
  const rr = stateRows(ctx, quote).find(x => x.state === state);
  if (!rr || !rr.canBuild || buildFace(ctx, quote, rr, view).off || quote.size !== (view.max ? 1 : view.size)) return;   // presets changed and the quote is not back yet
  const type = ctx.args.type, order = buildClick(e, { size: orderSize(rr, view) });
  const size = orderSize(rr, { ...order, sent: view.sent });
  const receiptId = 'plan-' + (++receiptNumber);
  view.state = null;
  view.last = { kind: 'state_build', label: `${typeName(ctx.tables, type)} in ${rr.name}: ${size} level${size === 1 ? '' : 's'}, about ${money((perLevel(rr, quote) ?? 0) * size)}`, receiptId };
  view.sent = { ...(view.sent ?? {}), [state]: (view.sent?.[state] ?? 0) + size };
  quote = { ...quote, receipt: null };
  ctx.send({ kind: 'state_build', args: { type, state, ...order, size, ...(rr.q.leg != null ? { leg: rr.q.leg } : {}), receiptId } });
  paint();
  refresh();   // as in Victoria 3 the balance counts the level at once: the worker's forecast reads the order from its inbox
}
/** buildAll(): at once, a Build order in every state that can take one (the queue has no cap, as in Victoria 3). */
function buildAll(e) {
  const type = ctx.args.type, name = typeName(ctx.tables, type);
  const rows = stateRows(ctx, quote).filter(r => r.canBuild && !buildFace(ctx, quote, r, view).off);
  if (!rows.length) { view.last = { kind: 'note', label: 'No state has room and may build it now.' }; paint(); return; }
  const preset = buildClick(e, view);
  const lines = rows.map(r => ({ r, size: orderSize(r, { ...preset, sent: view.sent }) })), total = lines.reduce((a, x) => a + (perLevel(x.r, quote) ?? 0) * x.size, 0);
  view.sent = { ...(view.sent ?? {}) };
  // Each front insertion goes above the last. Keep the displayed state ranking.
  for (const x of preset.front ? lines.reverse() : lines) {
    ctx.send({ kind: 'state_build', args: { type, state: x.r.state, size: x.size, ...(preset.front ? { front: true } : {}), ...(x.r.q.leg != null ? { leg: x.r.q.leg } : {}) } });
    view.sent[x.r.state] = (view.sent[x.r.state] ?? 0) + x.size;
  }
  view.last = { kind: 'state_build', label: `${name} in ${rows.length} state${rows.length === 1 ? '' : 's'}, about ${money(total)}` };
  view.queueBusy = true; paint(); refresh();
}
/** stopSubsidy(): switch the national subsidy on this building type off (the same order the building page sends). */
function stopSubsidy() {
  const name = typeName(ctx.tables, ctx.args.type);
  if (!root || view.order) return;
  const receiptId = 'plan-' + (++receiptNumber);
  view.order = { kind: 'nudge', stop: true, label: `${name} subsidy`, receiptId };
  quote = { ...quote, receipt: null };
  ctx.send({ kind: 'nudge', args: { kind: 'subsidy', type: ctx.args.type, on: false, buildingName: name, receiptId } });
  paint();
}
/** queueOrder(kind, k, dir?): move or cancel the k-th waiting state project (cancel acts at once). Buttons wait for the next week. */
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
  send();
}
function click(e) {
  const lg = e.target.closest('[data-sort-scope="ledger"]');
  if (lg) { view.lgSort = nextSort(view.lgSort ?? { key: 'gdp', dir: -1 }, lg.dataset.sort, lg.dataset.sort !== 'name'); morph(root, plannerHtml(ctx, null, view)); return; }
  const so = e.target.closest('[data-sort-scope="planner"]');
  if (so) { pnSort = nextSort(pnSort, so.dataset.sort, so.dataset.sort !== 'name'); paint(); return; }
  if (e.target.closest('[data-return-good]')) return ctx.returnToGood(ctx.args.good);
  const pz = e.target.closest('.pn-presets [data-size]');
  if (pz) { const v = pz.dataset.size; view.max = v === 'max'; view.size = v === 'max' ? 1 : Number(v); root.querySelectorAll('[data-build]').forEach(b => { b.disabled = true; }); refresh(); return; }
  if (e.target.closest('[data-build-all]')) { if (!view.order && quote) buildAll(e); return; }
  const scope = e.target.closest('[data-queue-scope]');
  if (scope) { view.queueAll = scope.dataset.queueScope === 'all'; paint(); return; }
  const mv = e.target.closest('[data-qmove]');
  if (mv) { if (!mv.disabled) queueOrder('state_build_move', Number(mv.dataset.qmove), mv.dataset.dir); return; }
  const cancel = e.target.closest('[data-site-cancel]');
  if (cancel && !cancel.disabled) {
    const origin = view;
    cancelSite(cancel, ctx.tables, order => {
      if (!root || view !== origin || view.queueBusy) return;
      view.queueBusy = true;
      ctx.send(order);
      paint();
    });
    return;
  }
  const cx = e.target.closest('[data-qcancel]');
  if (cx) { if (!cx.disabled) queueOrder('state_build_cancel', Number(cx.dataset.qcancel)); return; }
  const stop = e.target.closest('[data-sub-stop]');
  if (stop) { if (!stop.disabled && !view.order) stopSubsidy(); return; }
  const build = e.target.closest('[data-build]');
  if (build) { if (!build.disabled && quote) buildNow(build.dataset.build, e); return; }
  const site = e.target.closest('[data-site]');
  if (site && !view.order) { view.state = site.dataset.site; paint(); return; }
  const cmd = e.target.closest('[data-plan-action]')?.dataset.planAction;
  if (cmd) { if (cmd === 'reset') { view.order = null; view.last = null; paint(); } else if (cmd === 'retry') refresh(); else review(cmd); return; }
  // a click on the row itself (not on a link or button inside it) opens this type's building in that state (its page, or its "being built" card
  // on the state's Buildings tab); with none there and none being built, it folds or unfolds the row
  const row = e.target.closest('tr.pn-row');
  if (row && !e.target.closest('button, a, select, input, [data-open]')) {
    if (row.dataset.bid != null || row.dataset.new != null) { openBuildingAt(ctx, ctx.args.type, row.dataset.row); return; }   // its page, or the state's "being built" card
    view.state = view.state === row.dataset.row ? null : row.dataset.row;
    paint();
  }
}
function resizeOrder() {}
export function captureVisit() { return { ...view, scroll: root.scrollTop }; }
export function restoreVisit(data) { view = { ...data }; }
export function mount(target, context) {
  root = target; ctx = context; quote = null; fetchedKey = null;
  view = { size: 1, state: ctx.args?.plan ? ctx.args.state : null, queueAll: true };
  injectCss();
  root.innerHTML = ctx.args?.type ? '<p>Checking costs and investors…</p>' : plannerHtml(ctx, null, view);
  root.addEventListener('click', click);
  root.addEventListener('change', resizeOrder);
  paintBar();   // the bar (if open) highlights the chosen card
}
export function update(snap, context) {
  ctx = context;
  if (snap?.week != null && snap.week !== snapWeek) { snapWeek = snap.week; if (view) { view.queueBusy = false; view.sent = {}; } }   // a week ran: queue orders are settled
  // the quote changes once a week: fetch then (or when the building or state changes), not on every snapshot
  const key = `${snap?.week}|${ctx.args?.type ?? ''}|${ctx.args?.state ?? ''}`;
  if (key !== fetchedKey) { fetchedKey = key; refresh(); }
}
export function unmount() {
  request++;
  root.removeEventListener('click', click);
  root.removeEventListener('change', resizeOrder);
  root = null;
  paintBar();   // the bar stays open; nothing chosen
}
