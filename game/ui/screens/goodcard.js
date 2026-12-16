// Good card (P9 U5; specs/P9-screens.md s.8 T5): one good in detail beside the Market table. Capital price with its
// tooltip, 26-week sparkline (`series`), the five dearest and cheapest states from the worker's Prices overlay
// (`overlay prices`, converted to the player's money, median reference), being built, imports / exports, and the
// actions: tariff exception (opens Trade on the good: preview there), ban export, guarantee supply at the capital.
//
//   loadGoodCard(ctx, gid) -> Promise<{ gid, series, overlay: { median, header, dear, cheap, capBand } }>
//   goodCardHtml({ row, model, card, sent }) -> HTML (pure)
//   topStates(overlay, ids, k = 5) -> { dear, cheap } (pure; sorted by converted price, ties by state order)
//   goodCardAction(ctx, act, { gid, capId }, done)

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { value, notYet, goodChip, bandChip } from '../kit/chips.js';
import { spark } from '../kit/spark.js';
import { ok } from '../kit/fmt.js';
import { priceCell, flagChip, comingChip, priceId } from '../kit/pricetip.js';

export const CARD_WEEKS = 26;

/** topStates(overlay, stateIds, k) -> five dearest / cheapest states with a market (s.8 T5). */
export function topStates(ov, stateIds, k = 5) {
  const list = (ov?.states ?? []).map((x, s) => ({ s, sid: stateIds[s], v: x.v, r: x.r, band: x.band, mark: x.mark ?? null, explain: x.explain ?? null }))
    .filter((x) => x.band !== 'none' && ok(x.v));
  const dear = list.slice().sort((a, b) => b.v - a.v || a.s - b.s).slice(0, k);
  const cheap = list.slice().sort((a, b) => a.v - b.v || a.s - b.s).slice(0, k);
  return { dear, cheap };
}

export async function loadGoodCard(ctx, gid) {
  const store = ctx.store;
  const ids = store.static?.ids ?? {};
  const g = ids.goods.indexOf(gid), nG = ids.goods.length;
  const cap = store.static?.capital?.[ctx.me] ?? 0;
  const [series, ov] = await Promise.all([
    ctx.detail('series', null, { field: 'price', axis: 'C', index: Math.max(0, cap) * nG + g, weeks: CARD_WEEKS }).catch(() => null),
    ctx.detail('overlay', 'prices', { good: gid, ref: 'median' }).catch(() => null),
  ]);
  const top = ov ? topStates(ov, ids.states ?? []) : null;
  return { gid, series, overlay: ov ? { median: ov.median, header: ov.header, note: ov.note, capBand: ov.states?.[cap]?.band ?? 'normal', ...top } : null };
}

const stateLabel = (tables, sid) => tables?.states?.rows?.find((r) => r.id === sid)?.name ?? sid;

function topList(list, tables, gid) {
  if (!list?.length) return `<p class="na">${icon('info')}no market</p>`;
  return `<ol>${list.map((x) => `<li>${esc(stateLabel(tables, x.sid))} ${value(x.v, 'money', { explain: x.explain ?? priceId(x.sid, gid) })} ${bandChip(x.r)}${x.mark === 'ceiling' ? ` ${icon('lid', { label: 'at the ceiling' })}` : x.mark === 'floor' ? ` ${icon('pallet', { label: 'at the floor' })}` : ''}</li>`).join('')}</ol>`;
}

/** goodCardHtml({ row, model, card, sent, tables }) -> the card (row = the Market row of the good). */
export function goodCardHtml({ row, model, card = null, sent = null, tables = null }) {
  if (!row) return '';
  const gid = row.gid;
  const kv = (ic, label, html) => `<span>${icon(ic)}${esc(label)}</span><span>${html}</span>`;
  let trend = `<span class="spark-empty">${icon('timer')}loading…</span>`;
  if (card?.series) {
    const vals = card.series.values?.[0] ?? [];
    trend = spark(vals, { width: 300, height: 40, band: card.overlay?.capBand && card.overlay.capBand !== 'none' ? card.overlay.capBand : 'normal', label: `${row.name} price, last ${CARD_WEEKS} weeks` })
      + (vals.length < CARD_WEEKS ? `<small class="sent">${icon('timer')}since week ${esc(card.series.fromWeek)}</small>` : '');
  } else if (card) trend = notYet('price history');
  let spread = '';
  if (card?.overlay) {
    const o = card.overlay;
    spread = `<div class="kv">${kv('scales', 'Continent median', value(o.median, 'money'))}${o.header?.spread != null ? kv('trend', 'Spread max ÷ min', `<span class="num">${esc((Math.round(o.header.spread * 100) / 100).toFixed(2))}×</span>`) : ''}</div>`
      + `<div class="two"><div><h4>${icon('up-arrow')}Dearest</h4>${topList(o.dear, tables, gid)}</div><div><h4>${icon('trend')}Cheapest</h4>${topList(o.cheap, tables, gid)}</div></div>`
      + (o.header?.converted ? `<small class="sent">${icon('info')}Foreign prices ${esc(o.header.converted)}.</small>` : '');
  } else if (card) spread = `<p>${notYet('prices overlay')}</p>`;
  const capId = model?.capId ?? '';
  return `<aside class="gcard" data-good-card="${esc(gid)}">
    <h3>${goodChip(gid, row.name, { cat: row.cat })}<button type="button" class="x" data-act="close" data-gid="${esc(gid)}" aria-label="close card">${icon('close')}</button></h3>
    <div class="kv">
      ${kv('coin', `Price at ${model?.capName ?? 'capital'}`, `${priceCell(row.price, row.last, { explain: row.explain })} ${flagChip(row.band)}`)}
      ${kv('crane', 'Being built', row.coming === undefined ? notYet() : comingChip(row.coming, { explain: row.comingExplain }) || '<span class="num">±0</span>')}
      ${kv('crate', 'Imports a week', value(row.imports, 'qty', { icon: 'crate' }))}
      ${kv('ship', 'Exports a week', value(row.exports, 'qty', { icon: 'ship' }))}
    </div>
    <h4>${icon('trend')}Capital price, ${CARD_WEEKS} weeks</h4>${trend}
    ${spread}
    <div class="acts">
      <button type="button" data-act="trade" data-gid="${esc(gid)}">${icon('shield')}Tariff exception…</button>
      <button type="button" data-act="ban" data-gid="${esc(gid)}">${icon('crossed-export')}Ban export</button>
      <button type="button" data-act="guarantee" data-gid="${esc(gid)}" data-cap="${esc(capId)}"${capId ? '' : ' disabled'}>${icon('padlocked-crate')}Guarantee supply</button>
      <button type="button" data-act="map" data-gid="${esc(gid)}">${icon('map')}Prices on the map</button>
    </div>
    ${sent ? `<p class="sent">${icon('check')}${esc(sent)}</p>` : ''}
  </aside>`;
}

/** goodCardAction(ctx, act, { gid, capId }, done(msg)) -> runs one card button. Commands only via ctx.send (R4). */
export function goodCardAction(ctx, act, { gid, capId }, done = () => {}) {
  switch (act) {
    case 'close': done('close'); break;
    case 'trade': ctx.open('trade', { tab: 'goods', good: gid }); break;
    case 'map':
      ctx.bus?.emit('overlay', { id: 'prices', good: gid, ref: 'median' });
      ctx.open('map', { overlay: 'prices', good: gid });
      break;
    case 'ban':
      ctx.send({ kind: 'override', args: { kind: 'export_ban', good: gid } });
      done(`Export ban on ${gid} ordered (26 weeks; cancel it on the Trade screen).`);
      break;
    case 'guarantee':
      if (!capId) return;
      ctx.send({ kind: 'override', args: { kind: 'guarantee', state: capId, good: gid } });
      done(`Supply of ${gid} guaranteed at the capital (26 weeks).`);
      break;
    default: break;
  }
}

