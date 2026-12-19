// Price cells, ceiling / floor flags and "being built" chips (P9 U5; specs/P9-screens.md s.8 T5, s.13 item 11).
// Pure HTML strings (Node-testable). Every price cell carries its Explain id, so hovering it shows the price tooltip
// (kit tooltip.js renders the worker's `price:s:g` entry: headline, <= 8 ledger lines, band bar, being built, hint)
// and clicking pins it in the drawer. Shared by the Market, State and Trade screens.
//
//   priceId(sid, gid) / spriceId(sid, kid)          explain ids
//   priceCell(price, last, { explain })              price + neutral ▲/▼ week change (prices: neutral tone, UI 0.1)
//   flagChip(b, { service })                         band[s,g] +1 -> lid "short" (ceiling); -1 -> pallet "glut" (floor)
//   comingChip(x, { explain, mark })                 nComing: −1 new good; > mark (3%) -> red ▼ crane "+x% coming"
//   vsBase(price, base, { explain })                 price ÷ base as a coloured signed % with arrow (blue cheap / orange expensive, as V3)
//   baseGauge(price, base)                           small "barrel" gauge: 0.25× .. 1.75× of base, base tick, marker
//   openLink(screen, args, html, { title })          a name that opens that thing's panel (app.js [data-open]; Back works)
//   goodLink / stateLink / buildingLink              the same for a good (Market panel), a state, a building
//   KIT_CSS                                          styles for vsBase / baseGauge / balanceBar (screens inject it)
//   goodName(tables, gid) / stateName(tables, sid)   static labels (R1)

import { CEILING } from '../../core/market/shortage.js';
import { esc } from './html.js';
import { icon } from './icons.js';
import { value, chip } from './chips.js';
import { pct, ok, ARROW, DASH, move, band } from './fmt.js';
import { DEMAND_GROWTH } from '../../core/finance/consts.js';

export { DEMAND_GROWTH };   // core/finance/consts.js

export const priceId = (sid, gid) => `price:${sid}:${gid}`;
export const spriceId = (sid, kid) => `sprice:${sid}:${kid}`;

/** weekMove(price, last) -> the week's change with ▲ / ▼ in the neutral price colour (bible s.0.1: price movements are
 *  neutral-coloured with an arrow; only the band word is coloured. Night 3: it was dearer --px-high, cheaper --px-low). */
export function weekMove(price, last) {
  const m = move(price, last);
  if (m.ratio == null) return `<span class="dl tn tn-neutral">${DASH}</span>`;
  if (m.arrow === '±') return `<span class="dl tn tn-neutral"><b class="ar">±</b>0</span>`;
  return `<span class="dl px-normal" title="change since last week"><b class="ar">${esc(m.arrow)}</b>${esc(m.text)}<small class="per"> wk</small></span>`;   // night 3: say the period (next to the "yr" move it was unlabelled)
}

/** priceCell(price, last, { explain }) -> price with the coin icon and its Explain id, then the week's change. */
export function priceCell(price, last = null, { explain = null } = {}) {
  const v = value(price, 'money', { explain });
  return ok(last) && ok(price) ? `${v} ${weekMove(price, last)}` : v;
}

// One set of price bands for every screen: fmt.js BANDS (0.75 / 0.9 / 1.15 / 1.3), the same the map uses.
const baseTone = (r) => band(r).k;

/** vsBase(price, base) -> '▼ −20%' green (below base) / '▲ +35%' red (above base); '±0' grey at base; '' if absent. */
export function vsBase(price, base, { explain = null, title = 'against the base price' } = {}) {
  if (!ok(price) || !ok(base) || base <= 0) return '';
  const r = price / base, k = baseTone(r), d = r - 1;
  // A rounded near-ceiling price must not look like an active shortage.
  const delta = pct(Math.abs(d));
  const near = false;   // no price ceiling any more (18 Dec 2026): a rounded price can't be mistaken for one
  const txt = k === 'normal' ? '±0%' : `${near ? '<' : ''}${d > 0 ? '+' : '−'}${delta}`;
  const ar = k === 'normal' ? '·' : d > 0 ? ARROW.up : ARROW.down;
  // night 3, bible s.0.1: a price band colour comes with its band word (cheap, low, high, dear), not the arrow alone
  const word = k === 'normal' ? '' : `<small class="vb-w"> ${k}</small>`;
  return `<span class="vb px-${k}" title="${esc(title)}"${explain ? ` data-explain="${esc(explain)}" tabindex="0"` : ''}><b class="ar">${ar}</b>${esc(txt)}${word}</span>`;
}

/** baseGauge(price, base) -> a small barrel gauge: linear scale 0.25× .. 1.75× of base, centre tick = base, filled to the price. */
export function baseGauge(price, base, { width = 70 } = {}) {
  if (!ok(price) || !ok(base) || base <= 0) return '';
  const x = Math.max(0, Math.min(100, 50 + 50 * (price / base - 1) / (CEILING - 1)));
  const k = baseTone(price / base);
  const lo = Math.min(50, x), w = Math.abs(x - 50);
  return `<span class="bg-g" style="width:${width}px" role="img" aria-label="price ${esc(pct(price / base))} of base"><i class="bg-f bgf-${k}" style="left:${lo.toFixed(1)}%;width:${w.toFixed(1)}%"></i><s></s><b style="left:${x.toFixed(1)}%"></b></span>`;
}

/** openLink(screen, args, html) -> a link-styled name that opens another panel through the shell's [data-open] handler. */
export const openLink = (screen, args, html, { title = null } = {}) =>
  `<a class="lk" role="link" tabindex="0" data-open="${esc(screen)}" data-args="${esc(JSON.stringify(args ?? {}))}"${title ? ` title="${esc(title)}"` : ''}>${html}</a>`;
export const goodLink = (gid, name, { icon: withIcon = false } = {}) =>
  openLink('market', { good: gid }, `${withIcon ? icon(`g-${gid}`, { label: name }) : ''}${esc(name)}`, { title: `open ${name}` });
export const stateLink = (sid, name, { tab = 'prices', good = null } = {}) =>
  openLink('state', { state: sid, tab, ...(good ? { good } : {}) }, esc(name), { title: `open ${name}` });
export const buildingLink = (bid, name) => openLink('building', { building: bid }, esc(name), { title: `open this ${name}` });

/** Styles for the kit pieces above and bar.js balanceBar (theme.css belongs to the shell; screens inject this once). */
export const KIT_CSS = `
.vb { display: inline-flex; gap: 2px; align-items: center; font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; font-weight: 600; text-shadow: 0 1px 1px #000; }
.vb.px-cheap, .dl.px-low, .vb.px-low { color: var(--px-cheap); } .vb.px-dear, .vb.px-high, .dl.px-high { color: var(--px-dear); } .vb.px-normal { color: var(--px-norm); }
.vb.px-low { color: var(--px-low); } .vb.px-high { color: var(--px-high); }
.bg-g { position: relative; display: inline-block; height: 9px; border-radius: 5px; vertical-align: middle; overflow: hidden;
  background: linear-gradient(180deg, #0b1116, #1f2a31 60%, #0e151a); border: 1px solid #6f6038aa; box-shadow: inset 0 1px 2px #000c, 0 1px 0 #ffffff12; }
.bg-g .bg-f { position: absolute; top: 0; bottom: 0; }
.bgf-cheap, .bgf-low { background: linear-gradient(180deg, #a9dcf2, #3f86b0); } .bgf-high, .bgf-dear { background: linear-gradient(180deg, #ffc08f, #c0622a); } .bgf-normal { background: #b3ab98; }
.bg-g s { position: absolute; left: 50%; top: -1px; bottom: -1px; width: 1px; background: var(--gold-hi); text-decoration: none; }
.bg-g b { position: absolute; top: -1px; bottom: -1px; width: 3px; margin-left: -1.5px; background: #fff; box-shadow: 0 0 3px #000; border-radius: 1px; }
.bal { display: inline-grid; grid-template-columns: auto; justify-items: center; gap: 1px; }
.bal-bar { position: relative; display: block; height: 12px; border-radius: 6px; overflow: hidden;
  background: linear-gradient(180deg, #0b1116, #1d282f 60%, #0e151a); border: 1px solid #6f6038aa; box-shadow: inset 0 1px 3px #000d, 0 1px 0 #ffffff12; }
.bal-bar i { position: absolute; top: 1px; bottom: 1px; }
.bal-bar i.sur { left: 50%; border-radius: 0 5px 5px 0; background: linear-gradient(180deg, #a6ee95, #4fa84f 55%, #2c6e30); }
.bal-bar i.sho { right: 50%; border-radius: 5px 0 0 5px; background: linear-gradient(180deg, #ffa08c, #c8452f 55%, #7c2114); }
.bal-bar s { position: absolute; left: 50%; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: var(--gold); text-decoration: none; box-shadow: 0 0 2px #000; }
.bal-n { font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; display: inline-flex; gap: 3px; align-items: center; text-shadow: 0 1px 1px #000; }
.bal-n.sur { color: var(--pos); } .bal-n.sho { color: var(--neg); } .bal-n.even { color: var(--neutral); }
.bal.na { color: var(--dim); }
a.lk { color: #f1e6c8; cursor: pointer; text-decoration: underline; text-decoration-color: #d8b86688; text-underline-offset: 3px; display: inline-flex; gap: 4px; align-items: center; }
a.lk:hover, a.lk:focus-visible { color: var(--gold-hi); text-decoration-color: var(--gold-hi); }
.rbtn { width: 28px; height: 28px; padding: 0; border-radius: 50%; justify-content: center; flex: none;
  background: radial-gradient(circle at 50% 35%, var(--enamel-hi), var(--enamel) 50%, var(--enamel-dk)); border: 2px solid var(--gold-lo); box-shadow: 0 0 0 1px #000, inset 0 2px 2px #fff3, inset 0 -2px 4px #0009; }
.rbtn:hover:not([disabled]) { border-color: var(--gold-hi); background: radial-gradient(circle at 50% 35%, #6d9cc4, #3b6589 50%, #183049); }
.rbtn .ic { width: 15px; height: 15px; }
.sqt { width: 34px; height: 26px; padding: 0; justify-content: center; border-radius: 3px; }
.sqt.on { box-shadow: inset 0 0 0 1px var(--gold-hi), 0 0 6px #e6c66f66; }
`;

/** flagChip(b) -> ceiling / floor flag of a market (band array: +1 ceiling, −1 floor, 0 none -> ''). */
export function flagChip(b, { service = false } = {}) {
  if (b > 0) return chip('neg', service ? 'at ceiling' : 'short', { icon: 'lid', title: 'rationed: every stock in the state is empty' });
  if (b < 0) return chip('info', service ? 'below cost' : 'glut', { icon: 'pallet', title: service ? 'running below cost (price floor)' : 'glut: the shelf holds more than twice the cover at normal output' });
  return '';
}

/**
 * comingChip(x) -> "being built" chip for nComing (Σ pipeline ÷ Σ made, worker s.3.2):
 *   absent -> '' ; −1 -> "new: none made yet"; 0 -> ''; above `mark` -> red ▼ crane "+x% coming" (prices likely to fall);
 *   else neutral crane "+x% coming".
 */
export function comingChip(x, { explain = null, mark = DEMAND_GROWTH } = {}) {
  if (!ok(x) || x === 0) return '';
  if (x === -1) return chip('info', 'new: none made yet', { icon: 'crane', explain, title: 'being built; none made now' });
  if (x > mark) return `<span class="chip tn tn-neg coming"${explain ? ` data-explain="${esc(explain)}" tabindex="0"` : ''}>${icon('crane')}<b class="ar">${ARROW.down}</b>+${esc(pct(x))} coming</span>`;
  return `<span class="chip tn tn-neutral coming"${explain ? ` data-explain="${esc(explain)}" tabindex="0"` : ''}>${icon('crane')}+${esc(pct(x))} coming</span>`;
}

const rowOf = (tables, name, id) => tables?.[name]?.rows?.find((r) => r.id === id) ?? null;
export const goodName = (tables, gid) => rowOf(tables, 'goods', gid)?.name ?? rowOf(tables, 'services', gid)?.name ?? String(gid ?? '');
/** typeName(tables, type) -> a building type's name; family plots read Subsistence Farming. The one place a type is named. */
export const typeName = (tables, type) => (type === 'plots' ? 'Subsistence Farming' : rowOf(tables, 'buildings', type)?.name ?? String(type ?? ''));
export const stateName = (tables, sid) => rowOf(tables, 'states', sid)?.name ?? String(sid ?? '');
export const nationName = (tables, nid) => rowOf(tables, 'nations', nid)?.name ?? String(nid ?? '');
