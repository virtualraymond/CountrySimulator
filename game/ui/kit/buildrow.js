// Building row and building type row (UI rework s.2, docs/ledger/UI-REWORK.md "Building row" / "Building type row";
// pictures: reference/ui/mockups/buildings-panel.png, building-registry.png). The same rows everywhere a building appears:
// registry, state Buildings tab, construction state rows, good producers and users. Pure HTML strings; styles in theme.css (.br, .tr).
//
//   buildingRow(b, { open }) -> one site:
//     [tile] State · owner bar · Levels 12/40 (+2 building) · method icons · Staff bar (blue) · Cash bar (gold) · Balance £/wk · Productivity
//     b = { id, type, typeName?, stateName, stateId?, owner?: { private, state, foreign } (shares 0..1), levels, cap?, building? (levels being built),
//           methods?: [{ id, name, icon? }], staff? (0..1 filled), cash? (0..1 of the cash it wants to hold), profitWeek (the Balance), revenue? (£/wk, in the Balance tooltip), productivity? (V3: £ a year per 1,000 workers),
//           status?: 'running' | 'short of inputs' | 'short of staff' | 'losing money' | 'mothballed',
//           process?: { inputs: [{ good, name, qty, value }], outputs: [{ good, name, qty, value }], wages?, upkeep? } }  (£ per week)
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

const levelsText = (b) => `${num(b.levels)}${ok(b.cap) ? `/${num(b.cap)}` : ''}${b.building > 0 ? ` <small class="br-bld" title="levels under construction">+${num(b.building)} ${icon('crane', { size: 12, label: 'building' })}</small>` : ''}`;

/** processLine(p) -> 'Cotton 150 £780 + Coal 24 £103 → Cloth 180 £1,764' (£ a week). */
export function processLine(p) {
  if (!p) return '';
  const side = (xs = []) => xs.map((x) => `<span class="pl-i">${x.good ? icon(`g-${x.good}`, { size: 14, label: x.name ?? x.good }) : ''}${esc(x.name ?? x.good ?? '')} ${esc(num(x.qty))} <b>${esc(money(x.value))}</b></span>`).join('<span class="pl-p">+</span>');
  const extra = [ok(p.wages) ? `wages ${money(p.wages)}` : null, ok(p.upkeep) ? `upkeep ${money(p.upkeep)}` : null].filter(Boolean);
  return `<div class="pl">${side(p.inputs) || '<span class="pl-i na">no inputs</span>'}<span class="pl-a" aria-hidden="true">→</span>${side(p.outputs) || '<span class="pl-i na">no output</span>'}${extra.length ? `<span class="pl-x">${esc(extra.join(' · '))}</span>` : ''}</div>`;
}

export function buildingRow(b, { open = false } = {}) {
  const sid = b.stateId ? ` data-state="${esc(b.stateId)}"` : '';
  const status = b.status ? `<span class="br-st" title="${esc(b.status)}">${esc(b.status)}</span>` : '';
  return `<div class="br${open ? ' br-open' : ''}" role="row" tabindex="0" data-bid="${esc(b.id)}"${sid} aria-expanded="${open}">`
    + `<span class="br-tile">${icon(`b-${b.type}`, { size: 32, label: b.typeName ?? b.type })}</span>`
    + `<span class="br-who"><b class="br-st-n">${esc(b.stateName ?? '')}</b>${ownerBar(b.owner)}${status}</span>`
    + `<span class="br-lv" title="levels${ok(b.cap) ? ' / room' : ''}">${levelsText(b)}${b.buildable === false ? '' : `<button type="button" class="rb rb-plus" data-build-direct="${esc(JSON.stringify({ type: b.type, state: b.stateId }))}" title="Build one more level here" aria-label="Build one more level here">+</button>`}</span>`
    + `<span class="br-ms">${methodIcons(b.methods)}</span>`
    + `<span class="br-bar">${meter(b.staff, 'staff', 'staff filled')}</span>`
    + `<span class="br-bar br-cash">${meter(b.cash, 'cash', 'cash held')}</span>`
    + `<span class="br-pf" title="${esc(balanceTip(b.revenue))}">${profitCell(b.profitWeek)}</span>`
    + `<span class="br-pw" title="${esc(RATIO_COLS[2].title)}">${ok(b.productivity) ? esc(money(b.productivity)) : DASH}</span>`
    + `<div class="br-proc">${processLine(b.process)}</div></div>`;
}

export function typeRow(t) {
  const range = ok(t.prodLo) && ok(t.prodHi) ? (Math.round(t.prodLo) === Math.round(t.prodHi) ? money(t.prodLo) : `${money(t.prodLo)}–${money(t.prodHi)}`) : DASH;
  const c = ratioCells(t.ratios ?? {});
  const args = (a) => esc(JSON.stringify(a));
  return `<div class="tr" role="row" data-type="${esc(t.id)}">`
    + `<span class="tr-tile">${icon(`b-${t.id}`, { size: 32, label: t.name })}<b class="tr-lv" title="levels built${t.building > 0 ? ' + being built' : ''}">${num(t.levels)}${t.building > 0 ? `+${num(t.building)}` : ''}</b></span>`
    + `<span class="tr-name"><b>${esc(t.name)}</b>${ok(t.sites) ? `<small>${num(t.sites)} site${t.sites === 1 ? '' : 's'}</small>` : ''}</span>`
    + `<span class="br-ms">${methodIcons(t.methods)}</span>`
    + `<span class="tr-prod" title="${esc(RATIO_COLS[2].title)}">${range}</span>`
    + `<span class="tr-pf" title="${esc(balanceTip(t.ratios?.revenue) + ' All sites.')}">${profitCell(t.profitWeek)}</span>`
    + RATIO_COLS.map((col) => `<span class="tr-rt" title="${esc(col.title)}">${c[col.key]}</span>`).join('')
    + `<span class="tr-act">`
    + (t.buildable === false ? '' : `<button type="button" class="rb" data-build-direct="${args({ type: t.id })}" title="Build one level in the best state" aria-label="Build one level in the best state">${icon('crane', { size: 16 })}</button><button type="button" class="rb" data-open="planner" data-args="${args({ type: t.id })}" title="Choose a state to build in" aria-label="Choose a state to build in">${icon('flag', { size: 16 })}</button>`)
    + `<button type="button" class="rb" data-act="show" data-type="${esc(t.id)}" title="Show on map" aria-label="Show on map">${icon('map', { size: 16 })}</button>`
    + `<button type="button" class="rb" data-act="pin" data-type="${esc(t.id)}" title="Pin to the outliner" aria-label="Pin to the outliner">${icon('pin', { size: 16 })}</button></span></div>`;
}

/** Click a row to open the building's page through open(id) (Victoria 3: a building in a list opens its panel). Without open, the
 *  click unfolds the process line instead (aria-expanded follows). Space or Enter on a focused row does the same. */
export function bindBuildRows(root, open) {
  const flip = (row) => { const on = row.classList.toggle('br-open'); row.setAttribute('aria-expanded', String(on)); };
  const act = (row) => (open ? open(row.dataset.bid) : flip(row));
  const click = (e) => {
    const row = e.target.closest?.('.br');
    if (!row || !root.contains(row) || e.target.closest('a, button, input, select, [data-open], [data-explain]')) return;
    act(row);
  };
  const key = (e) => { const row = e.target.closest?.('.br'); if (row && e.target === row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); act(row); } };
  root.addEventListener('click', click); root.addEventListener('keydown', key);
  return () => { root.removeEventListener('click', click); root.removeEventListener('keydown', key); };
}
