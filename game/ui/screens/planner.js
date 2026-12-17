// One type comparison and order review, shared by the market, catalogue and individual sites.
import { esc } from '../kit/html.js';
import { money, num, pct, kHeads } from '../kit/fmt.js';
import { icon } from '../kit/icons.js';
import { goodName, stateName } from '../kit/pricetip.js';
import { buildingIcon } from './goodcard.js';
import { lawModel } from './laws.js';
import { openDialog } from '../kit/dialog.js';
import { knownFn } from './building.js';

export const id = 'planner';
const reasons = {
  law: 'The economic system reserves this industry for private investment.',
  locked: 'This building needs an unlock. Check the Technology.',
  full: 'The state works queue is full. Wait for a project to start.',
  not_own: 'This state is outside your jurisdiction.',
  no_leg: 'No rail connection here can take another level.',
  bad_leg: 'This connection is unavailable. Compare other states.',
  unknown_type: 'This type has no construction order.',
  unknown_state: 'This location is no longer available.',
  range: 'The requested size or rate is out of range.',
  duplicate: 'An incentive already covers this industry.',
  limit: 'The limit on subsidised industries has been reached.',
  no_fiscal: 'This scenario does not support treasury orders.',
};
const reason = code => reasons[code] ?? ('Order unavailable · ' + code);
const link = (name, screen, args = {}) =>
  `<button type="button" data-open="${screen}" data-args="${esc(JSON.stringify(args))}">${esc(name)}</button>`;
const action = (name, cmd) => `<button type="button" class="bp-action" data-plan-action="${cmd}">${esc(name)}</button>`;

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

// ---- investors' view (P2 of the 17 Dec review): where the opportunity is, why investors act or wait, what you can do
const HOLD = {
  below_hurdle: ['Does not pay enough', 'The return is not above the hurdle investors need.'],
  limit: ['No room left', 'The level limit here is used up.'],
  no_imports: ['Not needed here', 'A new line needs the state to buy more than it makes.'],
  state_return: ['Does not pay here', 'It pays nationally, but not in this state.'],
  mothballed: ['Idle levels first', 'Mothballed levels here reopen before anything new is built.'],
  no_staff: ['No free workers', 'Not enough free workers of the right kind to staff a new level.'],
};
const pts = (v) => (Number.isFinite(v) ? `${v >= 0 ? '+' : '−'}${pct(Math.abs(v))}` : '—');
const LIMIT_WORDS = { deposit: 'deposit', land: 'land', harbour: 'harbour', none: 'not allowed' };

/** mainGood(tables, type) -> the first output good of the type's methods (what it makes). */
function mainGood(tables, type) {
  for (const m of tables?.methods?.rows ?? []) if (m.building === type) { const o = (m.outputs ?? []).find((x) => x.qty > 0); if (o) return o.good; }
  return null;
}

/** fixHtml(ctx, inv, r) -> what the player can do about this state's verdict (links). */
function fixHtml(ctx, inv, r, others) {
  const t = ctx.args.type, out = [];
  const better = others.filter((x) => x.state !== r.state && x.candidate && !x.hold);
  const roomy = others.filter((x) => x.state !== r.state && (x.room == null || x.room >= inv.minSize));
  switch (r.hold) {
    case 'below_hurdle':
      out.push(`<button type="button" data-site="${esc(r.state)}" title="a subsidy raises the return; a state project builds it anyway">Subsidy or state project</button>`, link('Cheaper credit', 'money', { tab: 'central' }));
      break;
    case 'limit':
      if (roomy.length) out.push(...roomy.slice(0, 3).map((x) => link(`Room in ${stateName(ctx.tables, x.state)}`, 'state', { state: x.state, tab: 'buildings' })));
      out.push(link('Deposits on the map', 'map', { overlay: 'resources' }));
      if (inv.limitOf) out.push(link(`Import ${goodName(ctx.tables, inv.limitOf)} instead`, 'trade', { tab: 'routes', good: inv.limitOf }));
      break;
    case 'no_imports': out.push(link('Exports of this good', 'trade', { tab: 'goods', good: mainGood(ctx.tables, t) })); break;
    case 'state_return': if (better.length) out.push(...better.slice(0, 2).map((x) => link(`Pays in ${stateName(ctx.tables, x.state)}`, 'state', { state: x.state, tab: 'buildings' }))); break;
    case 'mothballed': out.push(link('The idle buildings', 'state', { state: r.state, tab: 'buildings' })); break;
    case 'no_staff': out.push(link('Workers here', 'workforce', { state: r.state }), link('Migration and housing', 'population', {})); break;
    default: break;
  }
  return out.join(' ');
}

export function investorsHtml(ctx, q) {
  const inv = q?.investors;
  if (!inv) return '';
  const { tables, store, me } = ctx;
  const known = knownFn(store, me);
  const t = ctx.args.type, gid = ctx.args.good ?? mainGood(tables, t);
  // technology: unlock of the type itself, and the methods of this type a missing tech would open
  const missing = (inv.unlockTechs ?? []).filter((x) => known && !known(x));
  const locked = (tables.methods?.rows ?? []).filter((m) => m.building === t && (m.needs ?? []).length && known && !m.needs.every((x) => known(x)));
  const techName = (x) => tables.techs?.rows?.find((r) => r.id === x)?.name ?? x;
  const techLinks = (list) => [...new Set(list)].map((x) => link(techName(x), 'techtree', { tech: x })).join(' ');
  const tech = missing.length ? `<p class="bp-warn">${icon('lock', { size: 14 })}Investors cannot build it until you know ${techLinks(missing)}.</p>`
    : locked.length ? `<p>${icon('rp', { size: 14 })}Better production methods to come: ${locked.slice(0, 4).map((m) => `${esc(m.name ?? m.id)} (${techLinks(m.needs.filter((x) => !known(x)))})`).join(' · ')}</p>` : '';
  // import instead? the good's price at the capital against its base, and how much comes in
  let imp = '';
  if (gid) {
    const ids = store.static.ids, nG = ids.goods.length, g = ids.goods.indexOf(gid), A = store.snap?.arrays ?? {};
    const cap = store.static.capital?.[me] ?? 0;
    const price = A.price?.[cap * nG + g], base = A.goodsLocalBase?.[cap * nG + g] ?? store.static.goodsBase?.[g];
    let inW = 0; for (let s = 0; s < (store.static.stateNation ?? []).length; s++) if (store.static.stateNation[s] === me) inW += A.shippedIn?.[s * nG + g] ?? 0;
    if (g >= 0) imp = `<p>${icon(`g-${gid}`, { size: 18 })}${link(goodName(tables, gid), 'market', { good: gid })} costs ${money(price)} at your capital (${Number.isFinite(price / base) ? pct(price / base) : '—'} of base); ${num(inW)} a week imported.
      ${link('Routes carrying it', 'trade', { tab: 'routes', good: gid })}</p>`;
  }
  if (inv.public) return `<article class="bp-inv"><h3>${icon('treasury', { size: 18 })}Investors · public works only</h3><p>Private investors never build this type; only the state does. Pick a state below to plan one.</p>${tech}${imp}</article>`;
  const rows = inv.states.map((r) => {
    const verdict = !r.candidate ? `<span class="bp-held">${icon('lock', { size: 13 })}Not open to investors here</span>`
      : r.hold === 'limit' && r.cap === 0 ? `<span class="bp-held" title="this state has none of what the type needs">${icon('hard-hat', { size: 13 })}${esc(inv.limitKind === 'deposit' ? `No ${goodName(tables, inv.limitOf)} deposit here` : inv.limitKind === 'harbour' ? 'No harbour here' : `No ${inv.limitOf ?? ''} land here`)}</span>`
      : r.hold ? `<span class="bp-held" title="${esc(HOLD[r.hold]?.[1] ?? r.hold)}">${icon('hard-hat', { size: 13 })}${esc(HOLD[r.hold]?.[0] ?? r.hold)}${r.hold === 'state_return' && r.ownRet != null ? ` <small>(${esc(pct(r.ownRet))} here)</small>` : ''}</span>`
      : `<span class="bp-go">${icon('crane', { size: 13 })}Investors would build</span>`;
    const gap = r.ret != null && r.hurdle != null ? r.ret - r.hurdle : null;
    const room = r.cap == null ? '<span title="no level limit">no limit</span>' : r.cap === 0 ? `<span class="neg">${inv.limitKind === 'deposit' ? 'no deposit' : 'none here'}</span>`
      : `<span title="levels left / limit${inv.limitKind ? ' (' + LIMIT_WORDS[inv.limitKind] + ')' : ''}">${num(r.room ?? 0, 1)} / ${num(r.cap, 1)}</span>`
        + (r.deposit ? `<small> · deposit ${num(r.deposit.known, 1)}${r.deposit.potential != null ? ` of ${num(r.deposit.potential, 1)} possible` : ''}</small>` : '');
    const need = r.buys != null ? `<span title="bought / made here last month">${num(r.buys)} / ${num(r.makes)}</span>` : '—';
    // night 3: staff units (1 su = 1,000 workers) as heads; "0" in Elelard beside its 84k jobless (Servants): it counts the
    // building's main profession only, so it names it
    const staff = r.staffFree != null ? `<span title="unemployed ${esc(r.staffProf ?? 'workers of the profession it mainly hires')} here who could staff it">${kHeads(r.staffFree)}${r.staffProf ? ` <small>${esc(r.staffProf)}</small>` : ''}</span>` : '—';
    return `<tr class="${r.hold || !r.candidate ? 'held' : 'go'}"><td>${link(stateName(tables, r.state), 'state', { state: r.state, tab: 'buildings' })}</td>
      <td title="investors' expected return a year: profit ÷ cost${r.ownRet != null ? `; at today's full-run margin in this state: ${pct(r.ownRet)} (where to build is judged on this)` : ''}">${r.ret != null ? pct(r.ret) : '—'}${r.ownRet != null && r.ret != null && Math.abs(r.ownRet - r.ret) >= 0.02 ? `<small class="bp-own ${r.ownRet >= (r.hurdle ?? 0) ? 'pos' : 'neg'}" title="this state's own return: today's full-run margin here"> · ${pct(r.ownRet)} here</small>` : ''}</td><td>${r.hurdle != null ? pct(r.hurdle) : '—'}</td>
      <td class="${gap > 0 ? 'pos' : gap != null ? 'neg' : ''}">${pts(gap)}</td><td>${room}</td><td>${need}</td><td>${staff}</td>
      <td>${verdict}</td><td class="bp-fix">${r.candidate ? fixHtml(ctx, inv, r, inv.states) : missing.length ? techLinks(missing) : ''} <button type="button" data-site="${esc(r.state)}">Plan here</button></td></tr>`;
  }).join('');
  const go = inv.states.filter((r) => r.candidate && !r.hold).length;
  const best = inv.states.filter((r) => r.ret != null).sort((a, b) => b.ret - a.ret)[0];
  const head = go ? `Investors would build in ${go} of your ${inv.states.length} states.`
    : best ? `Investors are not building: best return ${pct(best.ret)} in ${esc(stateName(tables, best.state))} against a ${pct(best.hurdle)} hurdle${best.hold ? ` (${esc(HOLD[best.hold]?.[0].toLowerCase() ?? best.hold)})` : ''}.`
    : 'Investors have no figures for this type yet.';
  return `<article class="bp-inv"><h3>${icon('ig', { size: 18 })}Investors · ${esc(head)}</h3>${tech}${imp}
    <div class="bp-table"><table><thead><tr><th>State</th><th>Return</th><th>Hurdle</th><th>Gap</th><th>Room</th><th>Bought / made</th><th title="unemployed people of the profession this type mainly hires, in that state">Free workers</th><th>Investors</th><th>What you can do</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="bp-dim">As investors see it now: the same numbers as their monthly plan. Room is levels left under the limit; a new line also needs the state to buy more than it makes.</p></article>`;
}

const typeName = (ctx, type) => ctx.tables.buildings.rows.find(b => b.id === type)?.name ?? type;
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

function orderPanel(ctx, q, row, view) {
  const { args, tables, store } = ctx;
  const law = lawModel(tables, store.snap, ctx.me).groups;
  const lg = law.findIndex(x => x.id === 'economic_system');
  const group = law[lg], system = group?.steps[group.cur]?.name;
  const note = row.reason === 'locked' && lockNote(ctx.tables, args.type) ? lockNote(ctx.tables, args.type) : row.reason ? reason(row.reason) : !q.allocation
    ? 'State works is unfunded. The project will wait in the queue.'
    : q.room < row.need ? 'Cash after the reserve is too low to start this project.'
    : 'Starts are considered at month end, in queue order. Funding is checked again then.';
  const building = tables.buildings.rows.find(b => b.id === args.type);
  // night 3: a 'start' building whose every method needs a tech (Cotton mill: Water-frame spinning P-27) linked a button
  // reading "start"; name the tech the building or its first method waits for
  const bms = (tables.methods?.rows ?? []).filter(m => m.building === args.type);
  const firstMethodTech = !bms.length || bms.some(m => !m.needs?.length) ? null : bms.map(m => m.needs?.[0]).find(Boolean);
  const unlock = building?.unlockTechs?.[0] ?? firstMethodTech;
  const techName = unlock ? (tables.techs?.rows?.find(t => t.id === unlock)?.name ?? unlock) : null;
  const alternative = row.reason === 'law' ? link(system ?? 'Economic system', 'laws', { tab:'laws', ...(lg >= 0 ? { lg } : {}) })
    : row.reason === 'locked' ? link(techName ? `Research ${techName}` : 'Technology', 'techtree', unlock ? {tech:unlock} : {}) : link('Budget', 'money', {tab:'budget'});
  const queue = q.queue.map(x => `<li>${esc(typeName(ctx,x.type))} · ${esc(stateName(tables,x.state))} × ${num(x.size)}</li>`).join('');
  const active = q.subsidy.active.filter(x => x.type === args.type);
  const incentive = active.map(x => `${esc(x.kind)} · ${pct(x.rate)}`).join(' · ');
  return `<div class="bp-cards">
    <article><h3>State project · ${esc(row.name)}</h3>
    ${row.reason ? '' : `<div class="bp-line"><label for="bp-size">New levels</label>
      <select id="bp-size">${[1,2,3,4,5].map(n => `<option ${view.size===n?'selected':''}>${n}</option>`).join('')}</select>
      <b>${money(row.cost)} estimated · ${num(row.weeks)} weeks</b></div>
      ${row.end ? `Rail connection to ${esc(stateName(tables,row.end))}` : ''}
      <div class="bp-line">Materials ${row.materials.map(m => link(goodName(tables,m.good)+' × '+num(m.qty),'market',{good:m.good})).join('')}</div>
      ${row.materials.some(m => m.shortage) ? `<p>At +75% · ${row.materials.filter(m => m.shortage).map(m => esc(goodName(tables,m.good))).join(', ')}. At current prices work proceeds at half speed.</p>` : ''}
      <p>First month ${money(row.need)} · Available after reserve ${money(q.room)} · State works ${pct(q.allocation)}</p>`}
    <p>${esc(note)}</p>
    <div class="bp-line">${!row.reason ? action('Review state order','state_build') : ''}${alternative}</div>
    <details data-visit-key="queue" ${view.queueOpen || row.reason==='full'?'open':''}><summary>State works queue · ${q.queue.length} / ${q.maxQueue}</summary>
    ${queue ? `<ol>${queue}</ol>` : 'No projects waiting.'}</details></article>
    ${q?.investors?.public ? '' : `<article><h3>Private investment · nationwide</h3>
    <p>${esc(typeName(ctx,args.type))} · all private operations of this type</p>
    <p>${q.subsidy.eligible} eligible operations · ${q.week ? money(q.subsidy.weekly)+' at this week’s revenue' : 'Awaiting first revenue figures'}</p>
    <p>A subsidy pays ${pct(subsidyRate)} of weekly revenue for ${subsidyWeeks} weeks from the treasury. Investors choose whether and where to build.</p>
    ${q.subsidy.reason ? `<p>${esc(reason(q.subsidy.reason))} ${incentive}</p>` : ''}
    <div class="bp-line">${!q.subsidy.reason && row.reason !== 'locked' && q.subsidy.eligible ? action('Review subsidy','nudge') : ''}${link('Investor returns','money',{tab:'invest'})}</div></article>`}
    </div>`;
}

export function plannerHtml(ctx, q, view) {
  const { args, tables } = ctx;
  const rows = compareStates(ctx,q);
  const selected = rows.find(r => r.state === view.state);
  const good = args.good && goodName(tables,args.good);
  const order = view.order, result = q.receipt;
  const status = order && (result ? (result.accepted ?
    (order.kind === 'state_build' ? 'State order accepted' : 'Subsidy approved') + ' · Week ' + result.week
    : 'Declined · ' + reason(result.reason)) : 'Sent · advance one week for the decision');
  const heading = `<header>${icon(buildingIcon(args.type),{size:48})}<div><h2>${esc(typeName(ctx,args.type))}</h2>
    ${good ? (args.role==='input'?'Uses ':'Produces ')+esc(good) : 'Domestic operations'} · ${rows.length} states</div>
    ${good ? `<button type="button" data-return-good>Return to ${esc(good)}</button>` : ''}</header>`;
  const receipt = !order ? '' : `<article class="bp-receipt" role="status"><strong>${esc(status)}</strong>
    <p>${esc(order.label)}</p>${result ? action('New plan','reset') : ''} ${order.kind==='state_build' ? link('State works funding','money',{tab:'budget'}) : ''}</article>`;
  const last = selected?.outcome;
  const outcome = last ? `<p>Last state project in ${esc(selected.name)} · Week ${last.week} · ${last.abandoned ?
    'Abandoned after '+last.stuck+' weeks without progress' : 'Completed'}</p>` : '';
  const progress = selected?.projects.map(site =>
    `<article><h3>${site.public ? 'State' : 'Private'} project · ${esc(selected.name)} · ${site.stalled ? 'Stalled' : 'Under construction'}</h3>
      ${site.stuck ? `<p>No progress for ${site.stuck} of ${site.limit} weeks before abandonment. ${site.stalled ? 'Construction is short of funds.' : 'Check deliveries below.'}</p>` : ''}
      ${site.shortages.length ? `<p>Half speed · ${site.shortages.map(g => esc(goodName(tables,g))).join(', ')} at +75%. The penalty applies once.</p>` : ''}
      <p>Construction completed · ${pct(site.work)}. Materials delivered / planned</p>
      <div class="bp-line">${site.materials.map(m => link(goodName(tables,m.good)+' · '+num(m.got)+' / '+num(m.total),'market',{good:m.good})).join('')}</div></article>`).join('') ?? '';
  const sites = rows.map(r => {
    const controls = r.sites.map((b,i) => link(r.sites.length===1?'Inspect':'Site '+(i+1),'building',{building:b.id, good:args.good,role:args.role})).join(' ');
    return `<tr class="${r===selected?'bp-on':''}"><td>${link(r.name,'state',{state:r.state,tab:'buildings'})}</td>
      <td>${num(r.levels)}</td><td>${num(r.queued)} / ${num(r.building)}</td>
      <td>${r.sites.length && ctx.store.week > 0 ? money(r.profit) : '—'}</td>
      ${good ? `<td>${money(r.price)}</td>` : ''}
      <td>${controls}</td><td>${order ? '' : `<button type="button" data-site="${esc(r.state)}" aria-pressed="${selected===r}">Plan here</button>`}</td></tr>`;
  }).join('');
  return `<section class="bp">${heading}${receipt}${progress}${outcome}
    ${args.role==='input' && good ? `<p>More capacity here can increase demand for ${esc(good)}.</p>` : ''}
    ${!order && selected ? orderPanel(ctx,q,selected,view) : ''}
    ${investorsHtml(ctx, q)}
    ${!selected && !order ? '<p>Choose a state to review public and private options.</p>' : ''}
    <div class="bp-table"><table><thead><tr><th>State</th><th>Levels</th><th>Queued / building</th>
      <th>Profit / wk</th>${good ? `<th>${esc(good)} price</th>` : ''}<th>Operations</th><th>Project</th></tr></thead>
      <tbody>${sites}</tbody></table></div>
    <p>Profit covers existing operations. Queued levels are separate from work already underway.</p>
    ${good ? link('Trade · '+good,'trade',{good:args.good}) : ''}</section>`;
}

let root, ctx, view, quote, request = 0;
let receiptNumber = 0;
function paint() {
  const scroll = root.scrollTop;
  root.innerHTML = plannerHtml(ctx,quote,view);
  root.scrollTop = scroll;
}
/** pickerHtml(ctx) -> opened with no building type (e.g. from a menu): every building type by group, each opening its
 *  plan; types still behind a tech show a lock with the tech's name. */
function pickerHtml(c) {
  const rows = c.tables?.buildings?.rows ?? [], known = knownFn(c.store, c.me);
  const techName = (x) => c.tables?.techs?.rows?.find((r) => r.id === x)?.name ?? x;
  const goodName = (x) => c.tables?.goods?.rows?.find((r) => r.id === x)?.name ?? x;
  const firstMethod = new Map();
  for (const m of (c.tables?.methods?.rows ?? []).slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0))) if (!firstMethod.has(m.building)) firstMethod.set(m.building, m);
  const groups = new Map();
  for (const r of rows) { const g = String(r.group ?? 'Other').split(':')[0]; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(r); }
  const sid = c.args?.state, sName = sid ? (c.tables?.states?.rows?.find((r) => r.id === sid)?.name ?? sid) : null;
  return `<h2>${icon('crane', { size: 20 })}Plan a building${sName ? ` in ${esc(sName)}` : ''}</h2><p>Pick a building type to ${sName ? 'see its cost and return here' : 'compare states, costs and who would build it'}.</p>`
    + [...groups].map(([g, list]) => `<h3>${esc(g)}</h3><div class="pl-pick">${list.map((r) => {
      const need = (r.unlockTechs ?? []).filter((x) => known && !known(x));
      // night 3 (UI): cards with the building's art, what its first method makes and its cost, so the list reads at a glance
      const m = firstMethod.get(r.id), outs = (m?.outputs ?? []).slice(0, 3);
      const makes = outs.length ? outs.map((o) => icon(`g-${o.good}`, { size: 14, label: goodName(o.good) })).join('') : '';
      return `<button type="button" class="pl-card${need.length ? ' pl-locked' : ''}" data-open="planner" data-args='${esc(JSON.stringify(sid ? { type: r.id, state: sid, plan: true } : { type: r.id }))}'${need.length ? ` title="needs ${esc(need.map(techName).join(', '))}"` : ` title="${esc(outs.length ? `makes ${outs.map((o) => goodName(o.good)).join(', ')}` : r.name ?? r.id)}"`}>`
        + `<span class="pl-art">${icon(buildingIcon(r.id), { size: 40 })}</span><span class="pl-t"><b>${esc(r.name ?? r.id)}</b>`
        + `<small>${need.length ? `${icon('lock', { size: 11 })}${esc(need.map(techName).join(', '))}` : `${makes}${r.build?.cost ? ` <span class="pl-c">${esc(money(r.build.cost))}</span>` : ''}`}</small></span></button>`;
    }).join('')}</div>`).join('')
    + '<style>.pl-pick{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:6px;margin:4px 0 12px}'
    + '.pl-pick .pl-card{display:flex;gap:8px;align-items:center;text-align:left;padding:5px 8px 5px 5px;min-height:52px}'
    + '.pl-card .pl-art{flex:0 0 40px;display:flex}.pl-card .pl-t{display:flex;flex-direction:column;gap:2px;min-width:0}'
    + '.pl-card .pl-t small{display:flex;align-items:center;gap:3px;opacity:.85;flex-wrap:wrap}.pl-card .pl-c{margin-left:4px;opacity:.8}'
    + '.pl-card.pl-locked{opacity:.62}.pl-card.pl-locked .pl-art{filter:grayscale(.8)}</style>';
}

async function refresh() {
  if (!ctx.args?.type) { root.innerHTML = pickerHtml(ctx); return; }   // no type: the picker, not a failed plan
  const token = ++request;
  try {
    const next = await ctx.detail('buildPlan', ctx.args.type, {
      size:view.size, rate:subsidyRate, weeks:subsidyWeeks, receiptId:view.order?.receiptId
    });
    if (token !== request) return;
    quote = next;
    if (!view.state && ctx.args.plan) view.state = quote.states.find(r => !r.reason)?.state ?? quote.states[0]?.state;
    paint();
    if (view.scroll != null) { root.scrollTop = view.scroll; delete view.scroll; }
  } catch (err) {
    if (token === request) root.innerHTML = `<p>Could not load this plan. ${esc(err.message)}</p>${action('Retry','retry')}`;
  }
}

function review(kind) {
  const row = quote.states.find(r => r.state === view.state);
  const build = kind === 'state_build';
  if (!row || view.order || quote.size !== view.size || (build ? row.reason : quote.subsidy.reason)) return;
  const type = ctx.args.type, name = typeName(ctx,type);
  const label = build ? `${name} · ${stateName(ctx.tables,row.state)} × ${view.size} · ${money(row.cost)} estimated`
    : `${name} · ${pct(subsidyRate)} of private revenue nationwide for ${subsidyWeeks} weeks`;
  const args = build ? { type, state: row.state, size:view.size, ...(row.leg != null ? {leg:row.leg} : {}) }
    : { type, kind:'subsidy', rate:subsidyRate, weeks:subsidyWeeks };
  const origin = view;
  openDialog({title:build?'Queue a state project?':'Approve a national subsidy?',icon:'building',
    body:`<p>${esc(label)}</p><p>${build?`The treasury funds a new public project. Costs can change before work starts.${quote.allocation === 0 ? ' State works is unfunded now: it waits in the queue until you fund that budget line.' : ''}`:'The treasury pays every eligible private operation. New construction is up to investors.'}</p>`,
    actions:[{label:'Cancel',icon:'cross'},{label:build?'Queue project':'Approve subsidy',icon:'check',onClick(){
      if (!root || view !== origin || view.order) return;
      const receiptId = 'plan-' + (++receiptNumber);
      view.order = {kind, label, receiptId};
      quote = {...quote, receipt:null};
      ctx.send({kind,args:{...args,receiptId}});
      paint();
    }}]});
}
function click(e) {
  if (e.target.closest('[data-return-good]')) return ctx.returnToGood(ctx.args.good);
  const site = e.target.closest('[data-site]');
  if (site && !view.order) {
    view.state = site.dataset.site;
    paint(); root.scrollTop = 0;
    return;
  }
  const cmd = e.target.closest('[data-plan-action]')?.dataset.planAction;
  if (cmd === 'reset') { view.order = null; paint(); }
  else if (cmd === 'retry') refresh();
  else if (cmd) review(cmd);
}
function resizeOrder(e) {
  if (e.target.id !== 'bp-size') return;
  view.size = Number(e.target.value);
  root.querySelector('[data-plan-action="state_build"]').disabled = true;
  refresh();
}
function toggle(e) {
  if (e.target.dataset.visitKey === 'queue') view.queueOpen = e.target.open;
}
export function captureVisit() { return {...view,scroll:root.scrollTop}; }
export function restoreVisit(data) { view = {...data}; }
export function mount(target, context) {
  root = target; ctx = context; quote = null;
  view = {size:1,state:ctx.args?.plan ? ctx.args.state : null};
  root.innerHTML = '<p>Checking state works and private investment…</p>';
  root.addEventListener('click',click);
  root.addEventListener('change',resizeOrder);
  root.addEventListener('toggle',toggle,true);
}
export function update(snap, context) { ctx = context; refresh(); }
export function unmount() {
  request++;
  root.removeEventListener('click',click);
  root.removeEventListener('change',resizeOrder);
  root.removeEventListener('toggle',toggle,true);
  root = null;
}
