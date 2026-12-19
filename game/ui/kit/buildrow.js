// Building row and building type row (UI rework s.2, docs/ledger/UI-REWORK.md "Building row" / "Building type row";
// pictures: reference/ui/mockups/buildings-panel.png, building-registry.png). The same rows everywhere a building appears:
// registry, state Buildings tab, construction state rows, good producers and users. Pure HTML strings; styles in theme.css (.br, .tr).
//
//   buildingRow(b, { open }) -> one site:
//     [tile] State · owner bar · Levels 12/40 (+2 building) · method icons · Staff bar (blue) · Cash bar (gold) · Balance £/wk · Productivity
//     b = { id, type, typeName?, stateName, stateId?, owner?: { private, state, foreign } (shares 0..1), levels, cap?, building? (levels being built),
//           methods?: [{ id, name, icon? }], staff? (0..1 filled), cash? (0..1 of the cash it wants to hold), profitWeek (the Balance), revenue? (£/wk, in the Balance tooltip), productivity? (V3: £ a year per 1,000 workers),
//           status?: 'running' | 'short of inputs' | 'short of staff' | 'losing money' | 'mothballed',
//           process?: { inputs: [{ good, name, qty, value }], outputs: [{ good, name, qty, value }], wages? } }  (£ per week)
//   typeRow(t) -> one type with its sites summed:
//     t = { id, name, levels, building?, sites?, methods?: [{ id, name, icon?, count }], prodLo?, prodHi?, profitWeek, ratios?: ratiosOf(...), buildable?: bool }
//     buttons on hover: Build (opens Construction on this type), Show on map, Pin (data-act="show" / "pin": the screen handles these two)
//   processLine(p) -> 'inputs → outputs' in £ (the unfolded part of a row)
//   bindBuildRows(root, open?) -> click a row (not a link or button) to open that building's page (open(id), as in Victoria 3);
//     without open it unfolds or folds the process line instead; returns an unbind function
//   ownerBar(o) / meter(v, kind) -> the small bars

import { esc } from './html.js';
import { icon } from './icons.js';
import { money, pct, num, ok, DASH, ARROW } from './fmt.js';
import { ratioCells, RATIO_COLS, balanceTip } from './ratios.js';

const share = (x) => (ok(x) ? Math.max(0, Math.min(1, x)) : 0);

/** ownerBar({ private, state, foreign }) -> a stacked bar with the words in its tooltip (never colour alone). */
export function ownerBar(o) {
  if (!o) return `<span class="ob na">${DASH}</span>`;
  const p = share(o.private), s = share(o.state), f = share(o.foreign), t = p + s + f || 1;
  const parts = [['priv', p, 'private'], ['state', s, 'state'], ['for', f, 'foreign']].filter(([, v]) => v > 0);
  const words = parts.map(([, v, w]) => `${Math.round(v / t * 100)}% ${w}`).join(' · ');
  return `<span class="ob" role="img" aria-label="${esc(words)}" title="${esc(words)}">${parts.map(([k, v]) => `<i class="ob-${k}" style="width:${(v / t * 100).toFixed(1)}%"></i>`).join('')}</span>`;
}

/** meter(v, kind, label) -> a 0..1 bar with its percentage; kind 'staff' (blue) or 'cash' (gold). */
export function meter(v, kind = 'staff', label = '') {
  if (!ok(v)) return `<span class="mt na">${DASH}</span>`;
  const w = share(v);
  return `<span class="mt mt-${kind}" title="${esc(`${label} ${Math.round(w * 100)}%`.trim())}"><i style="width:${(w * 100).toFixed(1)}%"></i><b>${Math.round(w * 100)}%</b></span>`;
}

const profitCell = (v) => (ok(v)
  ? `<span class="br-n ${v > 0 ? 'rt-up' : v < 0 ? 'rt-down' : 'rt-flat'}"><b class="ar">${v > 0 ? ARROW.up : v < 0 ? ARROW.down : ARROW.flat}</b>${esc(money(v))}</span>`
  : `<span class="br-n">${DASH}</span>`);

const methodIcons = (ms = []) => ms.map((m) => `<span class="br-m" title="${esc(m.name ?? m.id)}${m.count > 1 ? ` × ${m.count}` : ''}">${icon(m.icon ?? `m-${m.id}`, { size: 18, label: m.name ?? m.id })}${m.count > 1 ? `<small>${m.count}</small>` : ''}</span>`).join('');

const levelsText = (b) => `${num(b.levels)}${ok(b.cap) ? `/${num(b.cap)}` : ''}${b.queued > 0 ? ` <small class="br-bld" title="levels under construction">+${num(b.queued)} ${icon('crane', { size: 12, label: 'building' })}</small>` : ''}`;

/** processLine(p) -> 'Cotton 150 £780 + Coal 24 £103 → Cloth 180 £1,764' (£ a week). */
export function processLine(p) {
  if (!p) return '';
  const side = (xs = []) => xs.map((x) => `<span class="pl-i">${x.good ? icon(`g-${x.good}`, { size: 14, label: x.name ?? x.good }) : ''}${esc(x.name ?? x.good ?? '')} ${esc(num(x.qty))} <b>${esc(money(x.value))}</b></span>`).join('<span class="pl-p">+</span>');
  const extra = [ok(p.wages) ? `wages ${money(p.wages)}` : null].filter(Boolean);
  return `<div class="pl">${side(p.inputs) || '<span class="pl-i na">no inputs</span>'}<span class="pl-a" aria-hidden="true">→</span>${side(p.outputs) || '<span class="pl-i na">no output</span>'}${extra.length ? `<span class="pl-x">${esc(extra.join(' · '))}</span>` : ''}</div>`;
}

export function buildingRow(b, { open = false } = {}) {
  const sid = b.stateId ? ` data-state="${esc(b.stateId)}"` : '';
  const status = b.status ? `<span class="br-st" title="${esc(b.status)}">${esc(b.status)}</span>` : '';
  return `<div class="br${open ? ' br-open' : ''}" role="row" tabindex="0" data-bid="${esc(b.id)}"${sid} aria-expanded="${open}">`
    + `<span class="br-tile">${icon(`b-${b.type}`, { size: 32, label: b.typeName ?? b.type })}</span>`
    + `<span class="br-who"><b class="br-st-n">${esc(b.stateName ?? '')}</b>${ownerBar(b.owner)}${status}</span>`
    + `<span class="br-lv" title="levels${ok(b.cap) ? ' / most it may have here (level limit)' : ''}">${levelsText(b)}${b.buildable === false ? '' : `<button type="button" class="rb rb-plus" data-build-direct="${esc(JSON.stringify({ type: b.type, state: b.stateId }))}" title="Build one more level here" aria-label="Build one more level here">+</button>`}</span>`
    + `<span class="br-ms">${methodIcons(b.methods)}</span>`
    + `<span class="br-bar">${meter(b.staff, 'staff', 'staff filled')}</span>`
    + `<span class="br-bar br-cash">${meter(b.cash, 'cash', 'cash held')}</span>`
    + `<span class="br-pf" title="${esc(balanceTip(b.revenue))}">${profitCell(b.profitWeek)}</span>`
    + `<span class="br-pw" title="${esc(RATIO_COLS[2].title)}">${ok(b.productivity) ? esc(money(b.productivity)) : DASH}</span>`
    + `<div class="br-proc">${processLine(b.process)}</div></div>`;
}

/** pmPlate(pm, { size, count }) -> one Victoria 3 production-method plate: the method's icon on a square plate, a count badge
 *  (how many buildings run it), a crossed plate for a group on its "none" step, and a dot when technology has opened a later
 *  option in that group that is not in use (`pm.fresh`; the tooltip names them). */
export function pmPlate(pm, { size = 30, count = true } = {}) {
  const fresh = pm.fresh ?? [];
  const nSw = pm.switching ?? (pm.to ? 1 : 0);
  const tip = `${pm.label ? `${pm.label}: ` : ''}${pm.name}${count && pm.count > 1 ? ` · ${pm.count} buildings` : ''}`
    + (pm.to ? `\nSwitching to ${pm.to.name}${pm.switching > 1 ? ` (${pm.switching} buildings)` : pm.switching == null ? `: ${Math.round((pm.got ?? 0) * 100)}% of the equipment in` : ''}. It keeps this method until all its equipment is delivered.` : '')
    + (fresh.length ? `\nNew from technology: ${fresh.map((f) => f.name).join(', ')}` : '');
  return `<span class="pm${pm.none ? ' pm-none' : ''}${fresh.length ? ' pm-new' : ''}${nSw ? ' pm-sw' : ''}" data-group="${esc(pm.group ?? '')}" title="${esc(tip)}">`
    + icon(pm.icon ?? `m-${pm.id}`, { size, label: pm.name })
    + (count && pm.count > 0 ? `<small>${num(pm.count)}</small>` : '')
    + (nSw ? `<i class="pm-swi" aria-label="switching">${icon('wrench', { size: 11 })}</i>` : '')
    + (fresh.length ? `<i class="pm-dot" aria-label="new method available"></i>` : '') + '</span>';
}

/** pmPlates(pms, opts) -> the plates in group order (falls back to the old one-method list when a row has no pms). */
export const pmPlates = (pms = [], opts) => `<span class="pms">${pms.map((x) => pmPlate(x, opts)).join('')}</span>`;

/** typeRow(t): Victoria 3's Buildings panel row, in its order. A picture card (levels built + being built at its foot); the name
 *  line (a fold arrow: click unfolds its buildings) with the productivity range at the right; then the production methods in use
 *  (one plate per method, a badge with how many buildings run it, a dot when technology opened a new one) and round action
 *  buttons (show on map, subsidise, pin, choose a state to build in and, last, + build a level in the best state). Balance and the ratios are in the
 *  row's tooltip. */
export function typeRow(t) {
  const offers = (t.items ?? []).filter((s) => s.sale);
  const listed = offers.filter((s) => s.sale.on).length;
  const allOn = listed > 0 && listed === offers.length;
  const locked = !offers.some((s) => !s.sale.blocked && !s.sale.forced);
  const forced = locked && allOn;
  const action = locked ? forced ? forcedSaleLabel : 'Command Economy bars private purchases'
    : allOn ? 'Stop privatizing current and future state levels in the shown buildings' : 'Privatize current and future state levels in the shown buildings';
  const range = ok(t.prodLo) && ok(t.prodHi) ? (Math.round(t.prodLo) === Math.round(t.prodHi) ? esc(money(t.prodLo)) : `<span class="tr-lo">${esc(money(t.prodLo))}</span> - <span class="tr-hi">${esc(money(t.prodHi))}</span>`) : DASH;
  const c = t.ratios ?? {};
  const args = (a) => esc(JSON.stringify(a));
  const tip = [`Balance ${ok(t.profitWeek) ? money(t.profitWeek) : DASH} a week (all sites)`, ...RATIO_COLS.map((col) => `${col.label} ${ok(c[col.key]) ? (col.key === 'productivity' ? money(c[col.key]) : pct(c[col.key])) : DASH}`)].join(' · ');
  const pms = t.pms?.length ? pmPlates(t.pms) : `<span class="pms">${methodIcons(t.methods)}</span>`;
  return `<div class="tr tr-v3" role="row" data-type="${esc(t.id)}" title="${esc(tip)}">`
    + `<span class="tr-tile">${icon(`b-${t.id}`, { size: 52, label: t.name })}<b class="tr-lv" title="${esc(`${num(t.levels)} levels built${t.queued > 0 ? ` / ${num(t.queued)} queued or under construction` : ''}`)}">${num(t.levels)}${t.queued > 0 ? `<small>/${num(t.queued)}</small>` : ''}</b></span>`
    + `<span class="tr-name"><span class="tr-chev" aria-hidden="true">›</span><b>${esc(t.name)}</b>${t.group ? `<span class="tr-bg" title="${esc(`${t.group[0].toUpperCase()}${t.group.slice(1)} building group`)}">${icon(`ui-ic-bg-${t.group}`, { size: 14 })}</span>` : ''}</span>`
    + `<span class="tr-figs"><span class="tr-prod tr-f" title="${esc(RATIO_COLS[2].title + ' Lowest to highest across its buildings.')}">${range}</span></span>`
    + pms
    + `<span class="tr-act">`
    + `<button type="button" class="rb" data-act="show" data-type="${esc(t.id)}" title="Show on map" aria-label="Show on map">${icon('map', { size: 15 })}</button>`
    + (!offers.length ? '' : `<button type="button" class="rb${forced ? ' on sale-forced' : ''}${listed ? ' built' : ''}" data-act="privatize" data-type="${esc(t.id)}" aria-pressed="${listed && !allOn ? 'mixed' : allOn}" title="${action}. ${listed} of ${offers.length} listed." aria-label="${action}"${locked ? ' disabled' : ''}>${forced ? forcedSaleMark() : icon(allOn ? 'check' : 'trade', { size: 15 })}</button>`)
    + (t.subsidised == null ? '' : `<button type="button" class="rb${t.subsidised ? ' built' : ''}" data-act="subsidy" data-type="${esc(t.id)}" aria-pressed="${t.subsidised}" title="${t.subsidised ? `Subsidised: the treasury covers the weekly loss of every ${esc(t.name)}. Press to stop them all` : `Subsidise every ${esc(t.name)}: the treasury covers each one's weekly loss`}" aria-label="${t.subsidised ? 'Stop subsidy' : 'Subsidise'}">${icon('coin', { size: 15 })}</button>`)
    + `<button type="button" class="rb" data-act="pin" data-type="${esc(t.id)}" title="Pin to the outliner" aria-label="Pin to the outliner">${icon('pin', { size: 15 })}</button>`
    + (t.buildable === false ? '' : `<button type="button" class="rb" data-open="planner" data-args="${args({ type: t.id })}" title="Choose a state to build in" aria-label="Choose a state to build in">${icon('flag', { size: 15 })}</button>`)
    + (t.buildable === false ? '' : `<button type="button" class="rb rb-add" data-build-direct="${args({ type: t.id })}" title="Build one level in the best state" aria-label="Build one level in the best state">+</button>`)
    + `</span></div>`;
}

const forcedSaleLabel = 'Privatization ON · Locked by Laissez-Faire';
const forcedSaleMark = () => `<span aria-hidden="true">ON</span><i aria-hidden="true">${icon('lock', { size: 11 })}</i>`;

export function saleButton(site, page = false) {
  if (site.buildable === false) return '';
  const offer = site.sale, on = !!offer?.on, locked = !offer || offer.blocked || offer.forced;
  const label = !offer ? site.owner?.state ? 'Privatize · Public buildings and infrastructure stay in state hands' : 'Privatize · No eligible state levels' : offer.blocked ? 'Privatize · Command Economy bars private purchases'
    : offer.forced ? forcedSaleLabel : on ? 'Privatization on · Stop offering state levels' : 'Privatize · Offer current and future state levels';
  const tip = [label, offer && !offer.blocked && (offer.levels ? `${offer.levels} state level${offer.levels === 1 ? '' : 's'} at ${money(offer.price)} each. The investment pool buys profitable levels at month-end and pays the treasury. Future state levels are included.`
      : 'No state levels yet. ' + (on ? 'Future state levels go up for sale automatically.' : 'Turn on to offer future state levels automatically.')),
    !offer?.blocked && offer?.wait, offer?.pending && 'Ordered for next week.'].filter(Boolean).join(' ');
  return `<button type="button" class="${page ? 'bp-ib' : 'rb'}${offer?.forced ? ' sale-forced' : ''}${on ? ' on built' : ''}" data-sale="${esc(site.id)}" aria-pressed="${on}" title="${esc(tip)}" aria-label="${esc(label)}"${locked ? ' disabled' : ''}>${offer?.forced ? forcedSaleMark() : icon(on ? 'check' : 'trade', { size: page ? 18 : 15 })}</button>`;
}

/** stateRow(b, { hi }): Victoria 3's per-state row under an unfolded type, in its order. Line 1: state plate, productivity (green
 *  when above the type's average, `hi`), the level box (levels, a pip per level: blue staffed, orange empty), the owner chip and
 *  + (queue one level in this state, when it is ours) and the menu button (opens the building page). Line 2: one large plate per production-method group (the active option, a dot
 *  when technology opened a later one), the staff bar (workers) and the cash bar. b = a siteModel() row. */
export function stateRow(b, { hi = false } = {}) {
  const lv = Math.max(0, Math.round(b.levels ?? 0)), pips = Math.min(lv, 12), full = ok(b.staff) ? Math.round(b.staff * pips) : pips;
  const own = b.owner?.state ? ['state', 'State-owned'] : b.owner?.foreign ? ['for', 'Foreign-owned'] : ['priv', 'Privately owned'];
  const bar = (kind, v, text, title) => `<span class="sr-bar sr-${kind}" title="${esc(title)}"><i style="width:${(share(v) * 100).toFixed(1)}%"></i><b>${text}</b></span>`;
  const pms = b.pms?.length ? pmPlates(b.pms, { size: 40, count: false }) : `<span class="pms">${methodIcons(b.methods)}</span>`;
  return `<div class="br br-v3" role="row" tabindex="0" data-bid="${esc(b.id)}"${b.stateId ? ` data-state="${esc(b.stateId)}"` : ''}>`
    + `<span class="sr-1"><b class="sr-state" title="${esc(b.status ? `${b.stateName}: ${b.status}` : b.stateName ?? '')}">${esc(b.stateName ?? '')}${b.statusId && b.statusId !== 'running' ? ` ${icon('warning', { size: 12, label: b.status })}` : ''}</b>`
    + `<span class="sr-prod${hi ? ' hi' : ''}" title="${esc(RATIO_COLS[2].title)}">${ok(b.productivity) ? esc(money(b.productivity)) : DASH}</span>`
    + `<span class="sr-lv" title="${esc(`${num(lv)} levels${b.queued > 0 ? ` (+${num(b.queued)} being built)` : ''}${ok(b.cap) ? ` of at most ${num(b.cap)} here (level limit)` : ''}; ${full} of ${pips} staffed`)}"><b>${num(lv)}${b.queued > 0 ? `<small>+${num(b.queued)}</small>` : ''}${ok(b.cap) ? `<small class="sr-max">/${num(b.cap)}</small>` : ''}</b><span class="sr-pips">${Array.from({ length: pips }, (_, k) => `<i class="${k < full ? 'on' : ''}"></i>`).join('')}</span></span>`
    + `<span class="sr-own sr-own-${own[0]}" title="${esc(own[1])}">${icon(own[0] === 'state' ? 'flag' : 'coin', { size: 14, label: own[1] })}</span>`
    + saleButton(b)
    + (b.buildable === false || !b.stateId || !b.type ? '' : `<button type="button" class="rb rb-add sr-add" data-build-direct="${esc(JSON.stringify({ type: b.type, state: b.stateId }))}" title="${esc(`Queue one more level in ${b.stateName ?? 'this state'}`)}" aria-label="Queue one more level in this state">+</button>`)
    + `<button type="button" class="rb sr-menu" data-open="building" data-args="${esc(JSON.stringify({ building: b.id }))}" title="Open the building page" aria-label="Open the building page">≡</button></span>`
    + `<span class="sr-2">${pms}<span class="sr-bars">`
    + bar('staff', b.staff, ok(b.heads) ? esc(kHeadsText(b.heads)) : DASH, `Workers employed${ok(b.staff) ? `: ${Math.round(share(b.staff) * 100)}% of the jobs filled` : ''}`)
    + bar('cash', b.cash, ok(b.cash) ? `${Math.round(share(b.cash) * 100)}%` : DASH, 'Cash held, against the reserve it wants (four weeks of costs)')
    + `</span></span></div>`;
}

const kHeadsText = (h) => (h >= 1e6 ? `${(h / 1e6).toFixed(1)}M` : h >= 1000 ? `${(h / 1000).toFixed(1)}K` : `${Math.round(h)}`);

/** Click a row to open the building's page through open(id) (Victoria 3: a building in a list opens its panel). Without open, the
 *  click unfolds the process line instead (aria-expanded follows). Space or Enter on a focused row does the same. */
export function bindBuildRows(root, open) {
  const flip = (row) => { const on = row.classList.toggle('br-open'); row.setAttribute('aria-expanded', String(on)); };
  const act = (row) => (open ? open(row.dataset.bid) : flip(row));
  const click = (e) => {
    const row = e.target.closest?.('.br');
    if (!row || !root.contains(row) || e.target.closest('a, button, input, select, [data-open], [data-explain]')) return;
    if (root.dataset.pmdd && e.target.closest?.('.pm[data-group]')) return;   // a method plate opens its dropdown in place (blist.js)
    act(row);
  };
  const key = (e) => { const row = e.target.closest?.('.br'); if (row && e.target === row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); act(row); } };
  root.addEventListener('click', click); root.addEventListener('keydown', key);
  return () => { root.removeEventListener('click', click); root.removeEventListener('keydown', key); };
}
