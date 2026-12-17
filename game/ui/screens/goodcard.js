// Good card (P9 U5; specs/P9-screens.md s.8 T5): one good in detail beside the Market table. Capital price with its
// tooltip, 26-week sparkline (`series`), the five dearest and cheapest states from the worker's Prices overlay
// (`overlay prices`, converted to the player's money, median reference), being built, imports / exports, and the
// actions: tariff exception (opens Trade on the good: preview there), ban export, guarantee supply at the capital.
//
//   loadGoodCard(ctx, gid) -> Promise<{ gid, series, overlay: { median, header, dear, cheap, capBand } }>
//   goodCardHtml({ row, model, card, sent }) -> HTML (pure)
//   topStates(overlay, ids, k = 5) -> { dear, cheap } (pure; sorted by converted price, ties by state order)
//   goodCardAction(ctx, act, { gid, capId }, done)
//   goodFacts(store, tables, me, gid) -> { sold, bought, soldAt, boughtAt, states, made, used, other, homes, exception } (pure; "sold by" /
//     "bought by" estimated from each running building's primary output and its method's inputs, own states only)
//   priceChart(values, { base, width, height, label }) -> SVG price history with the base-price line (pure)
//
// Look (V3 good panel): painted good in a gold-ringed medallion, price block (week change, against base, gauge),
// market rows, trade policy, price chart, sold-by / bought-by lists with building art, continent spread, actions.

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { value, notYet, bandChip, chip } from '../kit/chips.js';
import { spark } from '../kit/spark.js';
import { ok, num, pct, money, DASH } from '../kit/fmt.js';
import { balanceBar } from '../kit/bar.js';
import { iconTier } from '../kit/icons.js';
import { priceCell, flagChip, comingChip, priceId, vsBase, baseGauge, stateLink, buildingLink } from '../kit/pricetip.js';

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
  const [series, ov, tariff] = await Promise.all([
    ctx.detail('series', null, { field: 'price', axis: 'C', index: Math.max(0, cap) * nG + g, weeks: CARD_WEEKS }).catch(() => null),
    ctx.detail('overlay', 'prices', { good: gid, ref: 'median' }).catch(() => null),
    ctx.meId ? ctx.detail('explain', `tariff:${ctx.meId}:${gid}`).catch(() => null) : Promise.resolve(null),
  ]);
  const top = ov ? topStates(ov, ids.states ?? []) : null;
  const rate = tariff?.lines?.find((l) => l.key === 'level')?.value;
  return { gid, series, tariff: ok(rate) ? { rate } : null,
    overlay: ov ? { median: ov.median, header: ov.header, note: ov.note, capBand: ov.states?.[cap]?.band ?? 'normal', ...top } : null };
}

const stateLabel = (tables, sid) => tables?.states?.rows?.find((r) => r.id === sid)?.name ?? sid;

/** Building type -> painted art id (the art set uses short names for some types); 'building' when there is none. */
const B_ART = { cottonp: 'b-cotton', rubberp: 'b-rubber', timbercamp: 'b-log', fishery: 'b-fish', coalmine: 'b-coal', ironmine: 'b-iron',
  goldmine: 'b-gold', sulfurpit: 'b-sulfur', derrick: 'b-oil', furniture: 'b-furn', steelworks: 'b-steel', toolworks: 'b-tools',
  machineworks: 'b-machine', chemworks: 'b-chem', powerstation: 'b-power', motorworks: 'b-autos', railway: 'b-rail', stock_exchange: 'b-exchange' };
export function buildingIcon(type) {
  if (type === 'plots') return 'plot';
  const a = B_ART[type] ?? `b-${type}`;
  return iconTier(a) === 'art' ? a : 'building';
}

/**
 * goodFacts(store, tables, me, gid) -> what the player's own states make and use of a good, by building type.
 *   Each running building's throughput = its primary output this week (bMade, else bSold for services) ÷ that output's
 *   method quantity; output of gid = throughput × method qty, input of gid = throughput × input qty (estimates).
 *   made / used = Σ made / used over own states (worker arrays); other = made − Σ buildings (family plots, …);
 *   homes = used − Σ building inputs (households, public buildings, …).
 */
export function goodFacts(store, tables, me, gid) {
  const ids = store?.static?.ids ?? {}, A = store?.snap?.arrays ?? {};
  const goods = ids.goods ?? [], g = goods.indexOf(gid), nG = goods.length;
  const sn = store?.static?.stateNation ?? [];
  const meth = new Map((tables?.methods?.rows ?? []).map((r) => [r.id, r]));
  const bName = (t) => (t === 'plots' ? 'Family plots' : tables?.buildings?.rows?.find((r) => r.id === t)?.name ?? t);
  const sold = new Map(), bought = new Map(), soldAt = [], boughtAt = [];
  const sIds = ids.states ?? [];
  const add = (m, type, amt, s, i, b) => {
    if (!(amt > 0)) return;
    const x = m.get(type) ?? { type, name: bName(type), amount: 0, states: new Set() };
    x.amount += amt; x.states.add(s); m.set(type, x);
    (m === sold ? soldAt : boughtAt).push({ i, id: b.id, type, name: x.name, sid: sIds[s], state: stateLabel(tables, sIds[s]), amount: amt });
  };
  (store?.lists?.buildings ?? []).forEach((b, i) => {
    if (sn[b.state] !== me || !b.method) return;
    const m = meth.get(b.method);
    if (!m?.outputs?.length) return;
    const out0 = m.outputs[0];
    const made = (A.bMade?.[i] || A.bSold?.[i] || 0);
    if (!(made > 0) || !(out0.qty > 0)) return;
    const f = made / out0.qty;
    for (const o of m.outputs) if (o.good === gid) add(sold, b.type, f * o.qty, b.state, i, b);
    for (const n of m.inputs ?? []) if (n.good === gid) add(bought, b.type, f * n.qty, b.state, i, b);
  });
  let made, used;
  if (g >= 0 && A.made) { made = 0; for (let s = 0; s < sn.length; s++) if (sn[s] === me) made += A.made[s * nG + g]; }
  if (g >= 0 && A.used) { used = 0; for (let s = 0; s < sn.length; s++) if (sn[s] === me) used += A.used[s * nG + g]; }
  const fin = (m) => [...m.values()].map((x) => ({ ...x, states: x.states.size })).sort((a, b) => b.amount - a.amount);
  const S = fin(sold), B = fin(bought);
  const sumS = S.reduce((t, x) => t + x.amount, 0), sumB = B.reduce((t, x) => t + x.amount, 0);
  const nid = ids.nations?.[me];
  const exception = (store?.lists?.exceptions ?? []).find((e) => e.nation === nid && e.good === gid)?.kind ?? null;
  const states = [];
  if (g >= 0) for (let s = 0; s < sn.length; s++) if (sn[s] === me) {
    const k = s * nG + g;
    states.push({ s, sid: sIds[s], name: stateLabel(tables, sIds[s]), price: A.price?.[k], last: A.lastPrice?.[k], band: A.band?.[k] ?? 0,
      supply: A.supply?.[k], demand: A.demand?.[k], explain: priceId(sIds[s], gid) });
  }
  const byAmt = (a, b) => b.amount - a.amount;
  return { states, soldAt: soldAt.sort(byAmt), boughtAt: boughtAt.sort(byAmt), sold: S, bought: B, made, used, other: ok(made) ? Math.max(0, made - sumS) : null, homes: ok(used) ? Math.max(0, used - sumB) : null, exception };
}

/** priceChart(values, { base }) -> SVG chart: gridlines, dashed gold base line, area + line, last-point dot, min / max labels. */
export function priceChart(values, { base = null, width = 420, height = 120, label = 'price history' } = {}) {
  const v = (values ?? []).map((x) => (ok(x) ? x : null));
  const have = v.filter((x) => x != null);
  if (have.length < 2) return `<div class="gc-chart-empty">${icon('timer')}too few weeks for a chart yet</div>`;
  let lo = Math.min(...have, ...(ok(base) ? [base] : [])), hi = Math.max(...have, ...(ok(base) ? [base] : []));
  if (hi - lo < 1e-9) { hi += 0.5; lo = Math.max(0, lo - 0.5); }
  const pad = (hi - lo) * 0.12; lo = Math.max(0, lo - pad); hi += pad;
  const L = 44, R = 8, T = 8, B = 18, W = width - L - R, H = height - T - B;
  const X = (i) => L + (v.length > 1 ? i / (v.length - 1) : 0) * W, Y = (x) => T + (1 - (x - lo) / (hi - lo)) * H;
  let line = '', area = '', pen = false, first = null, last = null;
  v.forEach((x, i) => {
    if (x == null) { pen = false; return; }
    line += `${pen ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(x).toFixed(1)}`;
    if (first == null) first = i;
    last = i; pen = true;
  });
  area = `${line.replace(/^M/, `M${X(first).toFixed(1)} ${(T + H).toFixed(1)}L`)}L${X(last).toFixed(1)} ${(T + H).toFixed(1)}Z`;
  const lastV = v[last];
  const col = ok(base) ? (lastV / base > 1.01 ? 'var(--px-dear)' : lastV / base < 0.99 ? 'var(--px-cheap)' : 'var(--px-norm)') : 'var(--gold)';
  const grid = [0, 0.5, 1].map((k) => { const y = T + k * H, val = hi - k * (hi - lo);
    return `<line x1="${L}" x2="${L + W}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#ffffff14"/><text x="${L - 5}" y="${(y + 4).toFixed(1)}" text-anchor="end">${esc(money(val))}</text>`; }).join('');
  const baseLine = ok(base) ? `<line x1="${L}" x2="${L + W}" y1="${Y(base).toFixed(1)}" y2="${Y(base).toFixed(1)}" stroke="var(--gold)" stroke-dasharray="5 4" stroke-width="1.2"/><text x="${L + W - 2}" y="${(Y(base) - 4).toFixed(1)}" text-anchor="end" fill="var(--gold)">base ${esc(money(base))}</text>` : '';
  const ticks = `<text x="${L}" y="${height - 4}">${esc(`${v.length - 1} wk ago`)}</text><text x="${L + W}" y="${height - 4}" text-anchor="end">now</text>`;
  return `<svg class="gc-chart" role="img" aria-label="${esc(label)}" viewBox="0 0 ${width} ${height}" width="100%" preserveAspectRatio="none" style="max-width:${width}px">`
    + `<defs><linearGradient id="gcfill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".35"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>`
    + `<rect x="${L}" y="${T}" width="${W}" height="${H}" fill="#00000040" stroke="#6f603888"/>${grid}${baseLine}`
    + `<path d="${area}" fill="url(#gcfill)"/><path d="${line}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round"/>`
    + `<circle cx="${X(last).toFixed(1)}" cy="${Y(lastV).toFixed(1)}" r="3.5" fill="${col}" stroke="#000"/>${ticks}<title>${esc(label)}</title></svg>`;
}

/** big(icon id) -> the 96 px painted art at a given size (falls back to the kit icon). */
function bigArt(id, size, label) {
  const h = icon(id, { size, label });
  const m = h.match(/srcset="[^"]* 1x, ([^"]+) 2x"/);
  return m ? h.replace(/ src="[^"]*"/, ` src="${m[1]}"`) : h;
}

function topList(list, tables, gid) {
  if (!list?.length) return `<p class="na">${icon('info')}no market</p>`;
  return `<ol class="gc-top5">${list.map((x) => `<li><span class="gc-st">${icon('state', { size: 13 })}${stateLink(x.sid, stateLabel(tables, x.sid), { good: gid })}</span>${value(x.v, 'money', { explain: x.explain ?? priceId(x.sid, gid) })} ${bandChip(x.r)}${x.mark === 'ceiling' ? ` ${icon('lid', { label: 'at the ceiling' })}` : x.mark === 'floor' ? ` ${icon('pallet', { label: 'at the floor' })}` : ''}</li>`).join('')}</ol>`;
}

/** Card tabs (V3 good panel: World Market / <Nation> Market / Local Prices). */
export const CARD_TABS = Object.freeze([
  { id: 'world', label: 'World market' },
  { id: 'mine', label: 'My market' },
  { id: 'local', label: 'Local prices' },
]);

const rbtn = (ic, title, attrsHtml) => `<button type="button" class="rbtn" title="${esc(title)}" ${attrsHtml}>${icon(ic, { size: 15, label: title })}</button>`;
const openArgs = (screen, args) => `data-open="${esc(screen)}" data-args="${esc(JSON.stringify(args))}"`;

/** userCol(kind, list, extra, total) -> one V3 "Sold by" / "Bought by" column: order total, then building rows. */
function userCol(kind, list, extra, total) {
  const sold = kind === 'sold';
  const rows = list.slice(0, 8).map((b) => `<li><span class="gc-bic">${icon(buildingIcon(b.type), { size: 30, label: b.name })}</span>`
    + `<span class="gc-un">${buildingLink(b.id, b.name)}<small>${stateLink(b.sid, b.state, { tab: 'buildings' })}</small></span>`
    + `<span class="num">≈${esc(num(b.amount))}</span>${rbtn('building', `open this ${b.name}`, openArgs('building', { building: b.id }))}</li>`);
  if (ok(extra) && extra > 0.005) rows.push(`<li><span class="gc-bic">${icon(sold ? 'plot' : 'people', { size: 26 })}</span><span class="gc-un"><b>${sold ? 'Family plots & other' : 'Households & public'}</b><small>${sold ? 'not from a building method' : 'needs, upkeep, works'}</small></span><span class="num">≈${esc(num(extra))}</span><span></span></li>`);
  return `<div class="gc-uc"><h4 class="gc-band">${sold ? 'Sold by' : 'Bought by'}</h4>
    <div class="gc-ord"><span>${sold ? 'Made at home' : 'Used at home'}</span><b>${ok(total) ? esc(num(total)) : DASH}</b></div>
    ${rows.length ? `<ul class="gc-users">${rows.join('')}</ul>` : `<p class="gc-none">${icon('info')}${sold ? 'Nothing makes it in your states.' : 'Nothing uses it in your states.'}</p>`}
    ${list.length > 8 ? `<p class="gc-none">${icon('info')}and ${num(list.length - 8)} more</p>` : ''}</div>`;
}

const kv = (ic, label, html, title = null) => `<div class="gc-kv"${title ? ` title="${esc(title)}"` : ''}><span>${icon(ic)}${esc(label)}</span><span>${html}</span></div>`;

/**
 * goodCardHtml({ row, model, card, sent, tables, facts, nav, tab }) -> the good panel (row = the Market row of the good;
 * facts = goodFacts(...) when the caller has the store; nav = { prev, next } good ids; tab = CARD_TABS id, default 'mine').
 */
export function goodCardHtml({ row, model, card = null, sent = null, tables = null, facts = null, nav = null, tab = 'mine' }) {
  if (!row) return '';
  const gid = row.gid;
  const gRow = tables?.goods?.rows?.find((r) => r.id === gid) ?? null;
  const base = ok(row.base) ? row.base : gRow?.basePrice;
  const nid = model?.nationId;
  const nName = tables?.nations?.rows?.find((n) => n.id === nid)?.name ?? 'your';
  const capId = model?.capId ?? '';
  const exc = facts?.exception;
  const cat = row.cat ?? gRow?.category ?? null;
  const tabs = `<nav class="vtabs gc-tabs" role="tablist">${CARD_TABS.map((t) => `<button type="button" role="tab" data-gtab="${t.id}"${t.id === tab ? ' class="on" aria-selected="true"' : ''}>${esc(t.id === 'mine' ? `${nName} market` : t.label)}</button>`).join('')}</nav>`;

  let trend = `<div class="gc-chart-empty">${icon('timer')}loading…</div>`;
  if (card?.series) {
    const vals = card.series.values?.[0] ?? [];
    trend = priceChart(vals, { base, label: `${row.name} price at the capital, last ${CARD_WEEKS} weeks` })
      + (vals.length < CARD_WEEKS ? `<small class="gc-dim">${icon('timer')}since week ${esc(card.series.fromWeek)}</small>` : '');
  } else if (card) trend = `<p>${notYet('price history')}</p>`;

  const tariffHtml = card?.tariff ? `<span class="num ex" data-explain="${esc(`tariff:${nid}:${gid}`)}" tabindex="0">${icon('tax')}${esc(pct(card.tariff.rate))}</span>`
    : nid ? `<span class="num ex" data-explain="${esc(`tariff:${nid}:${gid}`)}" tabindex="0">${icon('tax')}${card ? 'national rate' : 'reading…'}</span>` : notYet();

  // ---- hero: painted good in a gold ring + the price box (always shown, every tab)
  const hero = `<div class="gc-hero"${cat ? ` style="--gc:var(--gc-${esc(cat)})"` : ''}>
      <div class="gc-ring">${bigArt(`g-${gid}`, 92, row.name)}</div>
      <div class="gc-pbox">
        <div class="gc-ph"><span>Price at ${stateLink(capId, model?.capName ?? 'the capital', { good: gid })}</span>${rbtn('map', 'prices on the map', `data-act="map" data-gid="${esc(gid)}"`)}</div>
        <div class="gc-pbig">${priceCell(row.price, row.last, { explain: row.explain })}<span class="gc-vb">${vsBase(row.price, base)}${baseGauge(row.price, base, { width: 90 })}</span></div>
        <div class="gc-p3">${balanceBar(row.supply, row.demand, { width: 110 })}
          <span title="sell orders: offered a week">${icon('supply', { size: 18, label: 'sell orders' })}${value(row.supply, 'qty', { icon: null })}</span>
          <span title="buy orders: wanted a week">${icon('demand', { size: 18, label: 'buy orders' })}${value(row.demand, 'qty', { icon: null })}</span></div>
      </div>
      <div class="gc-tags">${cat ? `<span class="gchip" style="--gc:var(--gc-${esc(cat)})">${icon('market', { size: 13 })}${esc(cat)}</span>` : ''}${flagChip(row.band, { service: row.service })}
        ${row.coming === undefined ? '' : comingChip(row.coming, { explain: row.comingExplain })}${exc ? chip('info', exc, { icon: 'shield', title: 'tariff exception in force' }) : ''}
        <span class="gc-dim">${icon('coin', { size: 12 })}base ${esc(ok(base) ? money(base) : DASH)}</span></div>
    </div>`;

  let body = '';
  if (tab === 'world') {
    let spread = `<p class="gc-dim">${icon('timer')}loading…</p>`;
    if (card?.overlay) {
      const o = card.overlay;
      spread = `<div class="gc-box">${kv('scales', 'Continent median', value(o.median, 'money'))}`
        + (o.header?.spread != null ? kv('trend', 'Spread, dearest ÷ cheapest', `<span class="num">${esc((Math.round(o.header.spread * 100) / 100).toFixed(2))}×</span>`) : '')
        + `</div><div class="gc-two"><div><h4 class="gc-band">${icon('up-arrow')}Dearest</h4>${topList(o.dear, tables, gid)}</div><div><h4 class="gc-band">${icon('trend')}Cheapest</h4>${topList(o.cheap, tables, gid)}</div></div>`
        + (o.header?.converted ? `<small class="gc-dim">${icon('info')}Foreign prices ${esc(o.header.converted)}.</small>` : '');
    } else if (card) spread = `<p>${notYet('prices overlay')}</p>`;
    body = spread;
  } else if (tab === 'local') {
    const st = (facts?.states ?? []).slice().sort((a, b) => (b.price ?? 0) - (a.price ?? 0));
    body = `<h4 class="gc-band">Prices in your states</h4>` + (st.length ? `<ul class="gc-loc">${st.map((s) => `<li>${icon('state', { size: 18 })}<span class="gc-ln">${stateLink(s.sid, s.name, { good: gid })}${flagChip(s.band)}</span>`
      + `<span class="gc-lp">${priceCell(s.price, s.last, { explain: s.explain })}</span><span class="gc-lb">${vsBase(s.price, base)}${baseGauge(s.price, base, { width: 64 })}</span>`
      + `${balanceBar(s.supply, s.demand, { width: 80 })}${rbtn('state', `open ${s.name}`, openArgs('state', { state: s.sid, tab: 'markets', good: gid }))}</li>`).join('')}</ul>` : `<p class="gc-none">${icon('info')}no states</p>`);
  } else {
    body = `<div class="gc-pol">
        <div><h4 class="gc-st">Trade policy</h4>${kv('tax', 'Tariff on imports', tariffHtml)}${kv('shield', 'Exception', exc ? chip('info', exc, { icon: 'shield' }) : `<span class="num">${icon('check')}none</span>`)}
          <div class="gc-pa">${rbtn('shield', 'tariff exception…', `data-act="trade" data-gid="${esc(gid)}"`)}${rbtn('crossed-export', 'ban export', `data-act="ban" data-gid="${esc(gid)}"`)}${rbtn('padlocked-crate', 'guarantee supply at the capital', `data-act="guarantee" data-gid="${esc(gid)}" data-cap="${esc(capId)}"${capId ? '' : ' disabled'}`)}</div></div>
        <div><h4 class="gc-st">Stocks & trade</h4>
          ${row.service ? '' : kv('crate', 'Stocks + stores', value(row.stock, 'qty', { icon: 'crate' }))}
          ${row.service ? '' : kv('crate', 'Imports a week', value(row.imports, 'qty', { icon: 'crate' }))}
          ${row.service ? '' : kv('ship', 'Exports a week', value(row.exports, 'qty', { icon: 'ship' }))}
          ${row.service ? '' : kv('crane', 'Being built', row.coming === undefined ? notYet() : comingChip(row.coming, { explain: row.comingExplain }) || '<span class="num">±0</span>')}</div>
      </div>
      <div class="gc-chartbox"><h4 class="gc-st">Market price <small>capital, ${CARD_WEEKS} weeks</small></h4>${trend}</div>
      ${gRow?.need || gRow?.substitutes ? `<div class="gc-notes">${gRow?.need ? `<p class="gc-dim">${icon('basket', { size: 13 })}${esc(gRow.need)}</p>` : ''}${gRow?.substitutes ? `<p class="gc-dim">${icon('trade', { size: 13 })}Stands in for it: ${esc(gRow.substitutes)}</p>` : ''}</div>` : ''}
      ${facts ? `<div class="gc-sb">${userCol('sold', facts.soldAt, facts.other, facts.made)}${userCol('bought', facts.boughtAt, facts.homes, facts.used)}</div>
        <small class="gc-dim">${icon('info')}Building amounts are estimates a week from each building's output and its method.</small>` : ''}`;
  }
  return `<aside class="gcard" data-good-card="${esc(gid)}">
    <div class="gc-bar">
      <button type="button" class="x" data-act="close" data-gid="${esc(gid)}" aria-label="back to all goods">${icon('back')}All goods</button>
      <h3 class="gc-title">${esc(row.name)} <small>in the ${esc(nName)} market</small></h3>
      <span class="gc-nav">${nav?.prev ? `<button type="button" class="rbtn" data-good="${esc(nav.prev)}" title="previous good: ${esc(nav.prev)}">◀</button>` : ''}${nav?.next ? `<button type="button" class="rbtn" data-good="${esc(nav.next)}" title="next good: ${esc(nav.next)}">▶</button>` : ''}</span>
    </div>
    ${tabs}${hero}${body}
    ${sent ? `<p class="gc-sent">${icon('check')}${esc(sent)}</p>` : ''}
  </aside>`;
}

/** Card styles (injected by the Market screen). */
export const CARD_CSS = `
.gcard { display: flex; flex-direction: column; gap: 8px; }
.gc-bar { display: flex; align-items: center; gap: 10px; }
.gc-title { flex: 1; margin: 0; text-align: center; font-size: 24px; color: #f4ecd6; text-shadow: 0 2px 3px #000; }
.gc-title small { display: block; font: 15px var(--serif); font-variant: normal; color: var(--gold-hi); letter-spacing: 0; }
.gc-nav { display: flex; gap: 6px; } .gc-nav .rbtn { font-size: 11px; color: var(--gold-hi); }
.gc-tabs { margin: 0; }
.gc-hero { display: grid; grid-template-columns: auto 1fr; grid-template-rows: 1fr auto; gap: 6px 18px; align-items: center; padding: 10px 16px 8px; }
.gc-ring { grid-row: 1 / 3; width: 150px; height: 150px; border-radius: 50%; display: grid; place-items: center;
  background: radial-gradient(circle at 50% 40%, #3b4a52 0%, #1c262c 70%, #10171b 100%);
  border: 5px solid #5c4a24; box-shadow: 0 0 0 2px #000, 0 0 0 4px var(--gold-lo), 0 6px 16px #000c, inset 0 0 22px #000; }
.gc-ring .ic { width: 112px !important; height: 112px !important; filter: drop-shadow(0 6px 6px #000c); }
.gc-pbox { padding: 8px 14px; border: 1px solid #5c4f2c; border-radius: 3px; background: linear-gradient(180deg, #2e3a41, #1d262c); box-shadow: inset 0 1px 0 #ffffff14, 0 2px 6px #000a; }
.gc-ph { display: flex; align-items: center; gap: 8px; color: var(--gold-hi); font-size: 15px; } .gc-ph span { flex: 1; }
.gc-pbig { display: flex; align-items: center; gap: 12px; margin: 4px 0 6px; font-size: 26px; }
.gc-pbig > .num { font-size: 26px; font-weight: 600; color: #fff2cf; } .gc-pbig .dl { font-size: 14px; }
.gc-vb { display: inline-flex; gap: 8px; align-items: center; margin-left: auto; } .gc-vb .vb { font-size: 16px; }
.gc-p3 { display: flex; align-items: center; gap: 16px; padding-top: 6px; border-top: 1px solid #ffffff14; }
.gc-p3 > span { display: inline-flex; gap: 5px; align-items: center; } .gc-p3 .num { font-size: 15px; font-weight: 600; text-decoration: underline; text-decoration-color: #ffffff40; text-underline-offset: 3px; }
.gc-tags { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; } .gc-tags .gchip { text-transform: capitalize; }
.gc-dim { color: var(--dim); font-size: 12.5px; margin: 2px 0 0; display: flex; gap: 5px; align-items: center; }
.gc-band { margin: 6px 0 4px; padding: 4px 8px; text-align: center; font: 17px var(--serif); color: #c9bfa5; display: flex; gap: 6px; justify-content: center; align-items: center;
  background: linear-gradient(180deg, #3d4e5a, #26333c); border-top: 1px solid #ffffff1a; border-bottom: 2px solid #6f6038; box-shadow: 0 2px 4px #0008; }
.gc-st { margin: 0 0 4px; font: 16px var(--serif); color: var(--gold-hi); font-variant: normal; letter-spacing: 0; }
.gc-st small { color: var(--dim); font-size: 12px; margin-left: 6px; font-style: italic; }
.gc-pol { display: grid; grid-template-columns: 1fr 1fr; gap: 0; border: 1px solid #4c4126; border-radius: 3px; background: #0000002e; box-shadow: inset 0 1px 4px #0008; }
.gc-pol > div { padding: 8px 12px; } .gc-pol > div + div { border-left: 1px solid #ffffff14; }
.gc-pa { display: flex; gap: 6px; justify-content: center; margin-top: 6px; }
.gc-kv { display: flex; align-items: center; gap: 8px; padding: 3px 4px; border-bottom: 1px solid #ffffff0d; }
.gc-kv > span:first-child { flex: 1; color: var(--dim); display: inline-flex; gap: 6px; align-items: center; }
.gc-chartbox { padding: 8px 12px; border: 1px solid #5c4f2c; border-radius: 3px; background: linear-gradient(180deg, #3a3a33, #2a2a25); box-shadow: inset 0 0 12px #0009; }
.gc-chartbox .gc-st { text-align: center; color: #c9bfa5; }
.gc-chart { display: block; margin: 2px auto; } .gc-chart text { fill: var(--dim); font: 10.5px var(--serif); }
.gc-chart-empty { color: var(--dim); padding: 24px; display: flex; gap: 6px; align-items: center; justify-content: center; background: #00000030; }
.gc-notes { padding: 0 6px; }
.gc-sb { display: grid; grid-template-columns: 1fr 1fr; gap: 0 2px; }
.gc-uc { background: #0000002a; }
.gc-ord { display: flex; justify-content: space-between; padding: 4px 10px; font-size: 17px; color: var(--warn); border-bottom: 1px solid #ffffff14; } .gc-ord b { color: #f4ecd6; }
.gc-users { list-style: none; margin: 0; padding: 0; }
.gc-users li { display: grid; grid-template-columns: auto 1fr auto auto; gap: 8px; align-items: center; padding: 4px 8px; border-bottom: 1px solid #ffffff10; }
.gc-users li:hover { background: #ffffff0a; } .gc-users .num { font-weight: 600; }
.gc-bic { width: 40px; height: 40px; display: grid; place-items: center; border-radius: 3px; background: #00000045; box-shadow: inset 0 0 0 1px #6f603866; }
.gc-un { display: flex; flex-direction: column; line-height: 1.2; } .gc-un small { font-size: 11.5px; color: var(--dim); }
.gc-none { color: var(--dim); display: flex; gap: 6px; align-items: center; margin: 6px 10px; }
.gc-box { padding: 4px 10px; }
.gc-two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 4px; }
.gc-top5 { margin: 0; padding: 0; list-style: none; }
.gc-top5 li { display: flex; gap: 5px; align-items: center; flex-wrap: wrap; padding: 3px 6px; border-bottom: 1px solid #ffffff0d; font-size: 13px; }
.gc-top5 .gc-st { flex: 1; display: inline-flex; gap: 4px; align-items: center; min-width: 90px; font-size: 13px; color: var(--ink); margin: 0; }
.gc-loc { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 3px; }
.gc-loc li { display: grid; grid-template-columns: auto 1fr 150px 130px 100px auto; gap: 8px; align-items: center; padding: 4px 8px; border-radius: 2px;
  background: linear-gradient(180deg, #3a5568, #2b4252 50%, #223645); box-shadow: inset 0 1px 0 #ffffff26, 0 1px 2px #000a; }
.gc-ln { display: flex; gap: 6px; align-items: center; } .gc-lb { display: inline-flex; gap: 6px; align-items: center; }
.gc-sent { color: var(--pos); display: flex; gap: 6px; align-items: center; justify-content: center; }
`;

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

