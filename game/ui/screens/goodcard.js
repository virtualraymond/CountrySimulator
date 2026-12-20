// Good card (P9 U5; specs/P9-screens.md s.8 T5): one good in detail beside the Market table. Capital price with its
// tooltip, 26-week sparkline (`series`), the five dearest and cheapest states from the worker's Prices overlay
// (`overlay prices`, converted to the player's money, median reference), being built, imports / exports, and the
// actions: tariffs and embargo (opens Trade on the good), ban export, guarantee supply at the capital.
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
//
// Victoria 3 good pieces (design ai-and-ui.md), shared by the hover card and the good panel (good.js):
//   mktBoxHtml(box) -> a price box: title with open arrow, £ price and % against base, then balance, sell orders, buy orders
//   rankHtml(share, nid) / producingHtml(name, types) / consumedHtml(needs) / taxTariffHtml(duty, tariff) / priceBoxHtml(values, base)
//   goodHoverHtml(h) -> the hover card on any good link ([data-open="good"]); hoverModel(ctx, gid, state) -> h; attachGoodHover(ctx) (browser)

import { isShortage } from '../../core/market/shortage.js';
import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { value, notYet, bandChip, chip } from '../kit/chips.js';
import { coverChip, stockSplit } from '../kit/cover.js';
import { spark } from '../kit/spark.js';
import { ok, num, pct, money, DASH } from '../kit/fmt.js';
import { balanceBar } from '../kit/bar.js';
import { iconTier } from '../kit/icons.js';
import { priceCell, flagChip, comingChip, priceId, vsBase, baseGauge, stateLink, goodName, stateName, typeName } from '../kit/pricetip.js';
import { uiScale } from '../kit/scale.js';
import { methodRow } from '../../core/pm.js';
import { worldShare, goodMarketRow, localRows, worldOrders, needsOf, typeRows, dutyOf } from './gmodel.js';

// A policy cap can trigger rationing below the actual shortage threshold.
export const inputBand = (price, base, band) => isShortage(band) ? 1 : band < 0 ? -1 : 0;
export const inputFlag = band => band > 0
  ? chip('neg', 'short', { icon: 'lid', title: 'Rationed: every stock in the state is empty. A short input halves output once.' })
  : flagChip(band);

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
  const [series, ov, tariff, hh, abroad] = await Promise.all([
    ctx.detail('series', null, { field: 'price', axis: 'C', index: Math.max(0, cap) * nG + g, weeks: CARD_WEEKS }).catch(() => null),
    ctx.detail('overlay', 'prices', { good: gid, ref: 'median' }).catch(() => null),
    ctx.meId ? ctx.detail('explain', `tariff:${ctx.meId}:${gid}`).catch(() => null) : Promise.resolve(null),
    ctx.detail('hhbuy', null, { good: gid }).catch(() => null),
    ctx.detail('overseasPrices', null, { good: gid }).catch(() => null),
  ]);
  const top = ov ? topStates(ov, ids.states ?? []) : null;
  // bible s.6.2 "with ▲▼ and flags": each listed state carries its owner's id for the flag (night 3)
  const sn = store.static?.stateNation ?? [];
  if (top) for (const x of [...top.dear, ...top.cheap]) x.nid = ids.nations?.[sn[x.s]] ?? null;
  const rate = tariff?.lines?.find((l) => l.key === 'level')?.value;
  return { gid, series, tariff: ok(rate) ? { rate } : null, hh: hh?.rows ? hh : null, abroad: Array.isArray(abroad) ? abroad : null,
    overlay: ov ? { median: ov.median, header: ov.header, note: ov.note, capBand: ov.states?.[cap]?.band ?? 'normal', ...top } : null };
}

/** abroadHtml(rows) -> the overseas regions' prices for this good (bible s.6.2): buying from you or selling to you, against their reference. */
export function abroadHtml(rows, gid = null) {
  if (!rows) return '';
  if (!rows.length) return `<h4 class="gc-band">${icon('ship')}Overseas</h4><p class="gc-dim">${icon('info')}No overseas region trades it.</p>`;
  return `<h4 class="gc-band">${icon('ship')}Overseas</h4><div class="gc-box">${rows.map((r) => {
    const d = r.ref > 0 ? r.price / r.ref - 1 : 0;
    return kv(r.side === 'buys' ? 'ship' : 'crate', `${r.name} ${r.side === 'buys' ? 'buys at' : 'sells at'}`, `${value(r.price, 'money', { explain: gid && r.region ? `oprice:${r.region}:${gid}` : null })}${Math.abs(d) >= 0.01 ? ` <small class="gc-dim">${d > 0 ? '▲' : '▼'}${Math.abs(d * 100).toFixed(0)}% against normal</small>` : ''}`);
  }).join('')}</div>`;
}


/** Building type -> painted art id (the art set uses short names for some types); 'building' when there is none. */
export function buildingIcon(type) {
  if (type === 'plots') return 'plot';
  const a = `b-${type}`;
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
  const bName = (t) => typeName(tables, t);
  const sold = new Map(), bought = new Map(), soldAt = [], boughtAt = [];
  const sIds = ids.states ?? [];
  const add = (m, type, amt, s, i, b) => {
    if (!(amt > 0)) return;
    const x = m.get(type) ?? { type, name: bName(type), amount: 0, states: new Set() };
    x.amount += amt; x.states.add(s); m.set(type, x);
    (m === sold ? soldAt : boughtAt).push({ i, id: b.id, type, name: x.name, sid: sIds[s], state: stateName(tables, sIds[s]), amount: amt });
  };
  (store?.lists?.buildings ?? []).forEach((b, i) => {
    if (sn[b.state] !== me || !b.method) return;
    const m = methodRow(tables, b.type, b.method);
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
    const base = A.goodsLocalBase?.[k] ?? store.static.goodsBase?.[g] ?? tables?.goods?.rows?.find(r => r.id === gid)?.basePrice;
    states.push({ s, base, sid: sIds[s], name: stateName(tables, sIds[s]), price: A.price?.[k], last: A.lastPrice?.[k], band: inputBand(A.price?.[k], base, A.band?.[k]),
      supply: A.supply?.[k], demand: A.demand?.[k], explain: priceId(sIds[s], gid) });
  }
  const byAmt = (a, b) => b.amount - a.amount;
  const facts = { opening: store?.snap?.week === 0, states, soldAt: soldAt.sort(byAmt), boughtAt: boughtAt.sort(byAmt), sold: S, bought: B, made, used, other: ok(made) ? Math.max(0, made - sumS) : null, homes: ok(used) ? Math.max(0, used - sumB) : null, exception };
  for (const role of ['output', 'input']) facts[role] = goodGroups(store, tables, me, gid, facts, role);
  return facts;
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
  return `<ol class="gc-top5">${list.map((x) => `<li><span class="gc-st">${x.nid && iconTier(`fl-${x.nid}`) !== 'missing' ? icon(`fl-${x.nid}`, { size: 14, label: tables?.nations?.rows?.find((r) => r.id === x.nid)?.name ?? x.nid }) : icon('state', { size: 13 })}${stateLink(x.sid, stateName(tables, x.sid), { good: gid })}</span>${value(x.v, 'money', { explain: x.explain ?? priceId(x.sid, gid) })} ${bandChip(x.r)}${x.mark === 'ceiling' ? ` ${icon('lid', { label: 'rationed' })}` : x.mark === 'floor' ? ` ${icon('pallet', { label: 'glut' })}` : ''}</li>`).join('')}</ol>`;
}

/** Card tabs (V3 good panel: World Market / <Nation> Market / Local Prices). */
export const CARD_TABS = Object.freeze([
  { id: 'world', label: 'World market' },
  { id: 'mine', label: 'My market' },
  { id: 'local', label: 'Local prices' },
]);

const rbtn = (ic, title, attrsHtml) => `<button type="button" class="rbtn" title="${esc(title)}" ${attrsHtml}>${icon(ic, { size: 15, label: title })}</button>`;
const openArgs = (screen, args) => `data-open="${esc(screen)}" data-args="${esc(JSON.stringify(args))}"`;

// Capabilities come from the method catalogue. Current output alone omits both idle and unbuilt sites.
export function goodGroups(store, tables, me, gid, facts, role) {
  const key = role === 'output' ? 'outputs' : 'inputs';
  const amounts = new Map((role === 'output' ? facts.soldAt : facts.boughtAt).map(b => [b.id, b.amount]));
  const groups = new Map();
  // techniques, and the steps of other groups (a secondary's by-product: Luxury furniture), as gmodel usesRows lists them
  const steps = (tables?.methodsteps?.rows ?? []).filter((r) => r.group !== 'alias' && r.delta).map((r) => ({ id: r.id, building: r.building, [key]: r.delta[key] }));
  for (const m of [...(tables?.methods?.rows ?? []), ...steps]) {
    if (!m.building || !m[key]?.some(x => x.good === gid && x.qty > 0)) continue;
    const type = m.building;
    if (!groups.has(type)) {
      const name = typeName(tables, type);
      groups.set(type, { type, name, methods: new Set(), sites: [], amount: 0 });
    }
    groups.get(type).methods.add(m.id);
  }
  for (const b of store?.lists?.buildings ?? []) {
    const group = groups.get(b.type);
    if (!group || store.static.stateNation[b.state] !== me) continue;
    const sid = store.static.ids.states[b.state];
    const amount = amounts.get(b.id) ?? 0;
    group.sites.push({ id: b.id, sid, state: stateName(tables, sid), amount, matches: !!methodRow(tables, b.type, b.method)?.[key]?.some((x) => x.good === gid && x.qty > 0) });
    group.amount += amount;
  }
  for (const g of groups.values()) g.sites.sort((a, b) => b.amount - a.amount || Number(b.matches) - Number(a.matches));
  return [...groups.values()].sort((a, b) => b.amount - a.amount || b.sites.length - a.sites.length);
}

function userCol(role, gid, facts, hh = null, tables = null) {
  const output = role === 'output';
  const groups = facts[role] ?? [];
  const total = output ? facts.made : facts.used;
  const extra = output ? facts.other : facts.homes;
  const estimate = n => facts.opening ? DASH : '≈' + esc(num(n));
  const rows = groups.map(({ type, name, sites, amount }) => {
    const args = { good: gid, type, role };
    const plan = site => `<button type="button" class="gc-plan" ${openArgs('planner', { ...args, plan: true, state: site?.sid })}
      aria-label="Build ${esc(name)}${site ? ' in ' + esc(site.state) : ''}">${site ? 'Build here' : 'Build'}</button>`;
    const count = sites.filter(s => s.matches).length;
    const label = !sites.length ? 'No domestic sites' : count === sites.length
      ? sites.length + (sites.length === 1 ? ' site' : ' sites') : count + ' of ' + sites.length + ' sites use this production method';
    const head = `<li><span class="gc-bic">${icon(buildingIcon(type), { size: 30, label: name })}</span>
      <span class="gc-un"><button type="button" class="lk" ${openArgs('planner', { ...args, plan: false })}>${esc(name)}</button><small>${label}</small></span>
      <span class="num">${count ? estimate(amount) : DASH}</span>${plan()}</li>`;
    if (!sites.length) return head;
    const entries = sites.map(s => `<li><span></span><span class="gc-un">
      <button type="button" class="lk" ${openArgs('building', { building: s.id, good: gid, role })}>${esc(name)} · ${esc(s.state)}</button>
      <small>${stateLink(s.sid, 'See buildings here', { tab: 'buildings' })}${s.matches ? '' : ' · Other production method'}</small></span>
      <span class="num">${s.matches ? estimate(s.amount) : DASH}</span>${plan(s)}</li>`).join('');
    return head + `<li class="gc-locations"><details data-visit-key="${esc([gid, role, type].join(':'))}">
      <summary>${esc(name)} by state</summary><ul class="gc-users">${entries}</ul></details></li>`;
  });
  if (!output && hh?.rows?.length && !facts.opening) {
    // priority 5: which of your people buy it (households by profession, last week; worker/detail.js hhbuy)
    const pn = (id) => tables?.professions?.rows?.find((r) => r.id === id)?.name ?? id;
    const top = hh.rows.slice(0, 5).map((r) => `<li><span></span><span class="gc-un"><button type="button" class="lk" ${openArgs('workforce', { prof: r.prof })}>${esc(pn(r.prof))}</button><small>${esc(pct(r.share))} of pop buying · ${esc(money(r.value))} a week</small></span><span class="num">≈${esc(num(r.qty))}</span><span></span></li>`).join('');
    // night 3: "25% of all buying" divided by every order, the unfilled ones too; it is 43 of the 98 used
    rows.push(`<li><span class="gc-bic">${icon('people', { size: 26 })}</span><span class="gc-un"><b>Pops</b><small>${esc(pct(ok(total) && total > 0 ? Math.min(1, hh.qty / total) : 0))} of what is used at home</small></span><span class="num">≈${esc(num(hh.qty))}</span><span></span></li>${top}`);
    // and what households do not explain (traders buying to export, the treasury and its stores): the Users list added to 62 of 98
    const rest = ok(extra) ? extra - hh.qty : NaN;
    if (ok(rest) && rest > 0.005 * Math.max(1, total)) rows.push(`<li><span class="gc-bic">${icon('crate', { size: 26 })}</span><span class="gc-un"><b>Other uses</b><small>Estimated remainder: traders buying to export, the state and its stores</small></span><span class="num">${estimate(rest)}</span><span></span></li>`);
  }
  else if (!facts.opening && ok(extra) && extra > 0.005) rows.push(`<li><span class="gc-bic">${icon(output ? 'plot' : 'crate', { size: 26 })}</span><span class="gc-un"><b>${output ? 'Subsistence Farming & other' : 'Other uses'}</b><small>Estimated remainder</small></span><span class="num">${estimate(extra)}</span><span></span></li>`);
  return `<div class="gc-uc"><h4 class="gc-band">${output ? 'Producers' : 'Users'}</h4>
    <div class="gc-ord"><span>${output ? 'Made at home' : 'Used at home'}</span><b>${!facts.opening && ok(total) ? esc(num(total)) : DASH}</b></div>
    ${rows.length ? `<ul class="gc-users">${rows.join('')}</ul>` : ''}
    ${!groups.length ? '<p class="gc-none">No matching building production method.</p>' : ''}</div>`;
}

const kv = (ic, label, html, title = null) => `<div class="gc-kv"${title ? ` title="${esc(title)}"` : ''}><span>${icon(ic)}${esc(label)}</span><span>${html}</span></div>`;

/**
 * goodCardHtml({ row, model, card, sent, tables, facts, nav, tab }) -> the good panel (row = the Market row of the good;
 * facts = goodFacts(...) when the caller has the store; nav = { prev, next } good ids; tab = CARD_TABS id, default 'mine').
 */
/** Profession short codes used in the goods table's need notes (tables/goods.md). */
const PROF_CODE = Object.freeze({ Co: 'Peasants', Fm: 'Farmers', Fa: 'Laborers', Bu: 'Bureaucrats', Sv: 'Servants', Ha: 'Laborers', Op: 'Machinists', Me: 'Engineers',
  Bk: 'Clerks', Mr: 'Shopkeepers', Pf: 'Academics', Pr: 'Capitalists', Ge: 'Aristocrats' });
/**
 * needWords(text) -> the goods table's need note in words (night 3: the good card showed "Staple food N1, everyone
 * (weight 1.0)" and "Small comforts N2 (Ha+, ◐ Co Fa Sv; weight 1.0)"). Drops the need-tier codes N1..N4, spells the
 * profession codes ("Op+" -> "Operatives and up"), "◐" -> "partly", "weight" -> "share of the need". Pure.
 */
export function needWords(text) {
  if (!text) return text;
  return String(text)
    .replace(/\s?\bN[1-4]\b/g, '')
    .replace(/\b(Co|Fa|Sv|Ha|Op|Me|Bk|Mr|Pf|Pr|Ge)(\+?)(?![a-z])/g, (_, c, plus) => `${PROF_CODE[c]}${plus ? ' and up' : ''}`)
    .replace(new RegExp(`\\b(${Object.values(PROF_CODE).join('|')}) (?=(${Object.values(PROF_CODE).join('|')})\\b)`, 'g'), '$1, ')
    .replace(/◐\s?/g, 'partly ')
    .replace(/\bweight (\d)/g, 'share weight $1')
    .replace(/\(\s*;\s*/g, '(').replace(/\s{2,}/g, ' ').trim();
}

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
        <div class="gc-ph"><span>Price at ${stateLink(capId, model?.capName ?? 'the capital', { good: gid })}</span>${rbtn('map', 'prices on the map', `data-act="map" data-gid="${esc(gid)}"`)}${capId ? rbtn('pin', 'watch this price (set an alert in the Outliner)', `data-watch='${esc(JSON.stringify({ kind: 'price', good: gid, state: capId }))}'`) : ''}</div>
        <div class="gc-pbig">${priceCell(row.price, row.last, { explain: row.explain })}<span class="gc-vb">${vsBase(row.price, base)}${baseGauge(row.price, base, { width: 90 })}</span></div>
        <div class="gc-p3">${balanceBar(row.supply, row.demand, { width: 110 })}
          <span ${orderAttrs(gid, 'sell')}>${icon('supply', { size: 18, label: 'sell orders' })}${value(row.supply, 'qty', { icon: null })}</span>
          <span ${orderAttrs(gid, 'buy')}>${icon('demand', { size: 18, label: 'buy orders' })}${value(row.demand, 'qty', { icon: null })}</span></div>
      </div>
      <div class="gc-tags">${cat ? `<span class="gchip" style="--gc:var(--gc-${esc(cat)})">${icon('market', { size: 13 })}${esc(cat)}</span>` : ''}${row.service ? flagChip(row.band, { service: true }) : inputFlag(row.band)}
        ${row.coming === undefined ? '' : comingChip(row.coming, { explain: row.comingExplain })}${exc ? chip('info', exc, { icon: 'shield', title: 'embargo in force' }) : ''}
        <span class="gc-dim">${icon('coin', { size: 12 })}base ${esc(ok(base) ? money(base) : DASH)}</span></div>
    </div>`;

  let body = '';
  if (tab === 'world') {
    let spread = `<p class="gc-dim">${icon('timer')}loading…</p>`;
    if (card?.overlay) {
      const o = card.overlay;
      spread = `<div class="gc-box">${kv('scales', 'Continent median', value(o.median, 'money'))}`
        + (o.header?.spread != null ? kv('trend', 'Spread, most expensive ÷ cheapest', `<span class="num">${esc((Math.round(o.header.spread * 100) / 100).toFixed(2))}×</span>`) : '')
        + `</div><div class="gc-two"><div><h4 class="gc-band">${icon('up-arrow')}Most expensive</h4>${topList(o.dear, tables, gid)}</div><div><h4 class="gc-band">${icon('trend')}Cheapest</h4>${topList(o.cheap, tables, gid)}</div></div>`
        + (o.header?.converted ? `<small class="gc-dim">${icon('info')}Foreign prices ${esc(o.header.converted)}.</small>` : '')
        + abroadHtml(card.abroad, gid);
    } else if (card) spread = `<p>${notYet('prices map mode')}</p>`;
    body = spread;
  } else if (tab === 'local') {
    const st = (facts?.states ?? []).slice().sort((a, b) => (b.price ?? 0) - (a.price ?? 0));
    body = `<h4 class="gc-band">Prices in your states</h4>` + (st.length ? `<ul class="gc-loc">${st.map((s) => `<li>${icon('state', { size: 18 })}<span class="gc-ln">${stateLink(s.sid, s.name, { good: gid })}${inputFlag(s.band)}</span>`
      + `<span class="gc-lp">${priceCell(s.price, s.last, { explain: s.explain })}</span><span class="gc-lb">${vsBase(s.price, s.base ?? base)}${baseGauge(s.price, s.base ?? base, { width: 64 })}</span>`
      + `${balanceBar(s.supply, s.demand, { width: 80 })}${rbtn('state', `See ${s.name}`, openArgs('state', { state: s.sid, tab: 'prices', good: gid }))}</li>`).join('')}</ul>` : `<p class="gc-none">${icon('info')}no states</p>`);
  } else {
    body = `${facts ? `<small class="gc-dim">${icon('info')}${facts.opening ? 'No weekly activity recorded yet. Sites show installed capacity.' : 'Site inputs show recipe requirements at this output. Actual deliveries may be lower. Totals show recorded quantities.'}</small>
      <div class="gc-sb">${userCol('output', gid, facts)}${userCol('input', gid, facts, card?.hh, tables)}</div>` : ''}
      <div class="gc-pol">
        <div><h4 class="gc-st">Trade policy</h4>${kv('tax', 'Tariff on imports', tariffHtml)}${kv('shield', 'Exception', exc ? chip('info', exc, { icon: 'shield' }) : `<span class="num">${icon('check')}none</span>`)}
          <div class="gc-pa">${rbtn('shield', 'tariffs and embargo…', `data-act="trade" data-gid="${esc(gid)}"`)}${rbtn('crossed-export', 'ban export', `data-act="ban" data-gid="${esc(gid)}"`)}${rbtn('padlocked-crate', 'guarantee supply at the capital', `data-act="guarantee" data-gid="${esc(gid)}" data-cap="${esc(capId)}"${capId ? '' : ' disabled'}`)}</div></div>
        <div><h4 class="gc-st">Stocks and trade</h4>
          ${row.service ? '' : `<span title="${esc(stockSplit(row))}">${kv('crate', 'Stocks and stores', value(row.stock, 'qty', { icon: 'crate' }))}</span>`}
          ${row.service ? '' : kv('timer', 'Weeks of cover', coverChip(row.cover, { title: "Weeks all stocks last at this week's orders" }))}
          ${row.service ? '' : kv('crate', 'Imports a week', value(row.imports, 'qty', { icon: 'crate' }))}
          ${row.service ? '' : kv('ship', 'Exports a week', value(row.exports, 'qty', { icon: 'ship' }))}
          ${row.service ? '' : kv('crane', 'Being built', row.coming === undefined ? notYet() : comingChip(row.coming, { explain: row.comingExplain }) || '<span class="num">±0</span>')}</div>
      </div>
      <div class="gc-chartbox"><h4 class="gc-st">Market price <small>capital, ${CARD_WEEKS} weeks</small></h4>${trend}</div>
      ${gRow?.need || gRow?.substitutes ? `<div class="gc-notes">${gRow?.need ? `<p class="gc-dim">${icon('basket', { size: 13 })}${esc(needWords(gRow.need))}</p>` : ''}${gRow?.substitutes ? `<p class="gc-dim">${icon('trade', { size: 13 })}Stands in for it: ${esc(gRow.substitutes)}</p>` : ''}</div>` : ''}`;
  }
  return `<aside class="gcard" data-good-card="${esc(gid)}">
    <div class="gc-bar">
      <button type="button" class="x" data-act="close" data-gid="${esc(gid)}" aria-label="back to all goods">${icon('back')}Back to all goods</button>
      <h3 class="gc-title">${esc(row.name)} <small>in the ${esc(nName)} market</small></h3>
      <span class="gc-nav">${nav?.prev ? `<button type="button" class="rbtn" data-good="${esc(nav.prev)}" title="Previous good">◀</button>` : ''}${nav?.next ? `<button type="button" class="rbtn" data-good="${esc(nav.next)}" title="Next good">▶</button>` : ''}</span>
    </div>
    ${tabs}${hero}
    ${!row.service && (row.short || row.unfilled > 0) ? `<p class="gc-notes">${ok(row.unfilled) ? `${icon('warning', { size: 13 })}${esc(num(row.unfilled))} units of orders went unfilled this week${ok(row.demand) && row.demand > 0 ? ` (${esc(pct(Math.max(0, 1 - row.unfilled / row.demand)))} of ${esc(num(row.demand))} filled)` : ''}. ` : ''}
      ${row.short ? `<button class="lk" type="button" data-gtab="local">See shortage in ${num(row.shortStates)} ${row.shortStates === 1 ? 'state' : 'states'}</button> · Where every shelf is empty the good is rationed by law. Multiple shortages apply this cut only once.` : 'No state was rationed this week.'}</p>` : ''}
    ${body}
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
.gc-pbox { padding: 8px 14px; border: 1px solid #5c4f2c; border-radius: 3px; background: linear-gradient(180deg, #435057, #1d262c); box-shadow: inset 0 1px 0 #ffffff14, 0 2px 6px #000a; }
.gc-ph { display: flex; align-items: center; gap: 8px; color: var(--gold-hi); font-size: 15px; } .gc-ph span { flex: 1; }
.gc-pbig { display: flex; align-items: center; gap: 12px; margin: 4px 0 6px; font-size: 26px; }
.gc-pbig > .num { font-size: 26px; font-weight: 600; color: #fff2cf; } .gc-pbig .dl { font-size: 14px; }
.gc-vb { display: inline-flex; gap: 8px; align-items: center; margin-left: auto; } .gc-vb .vb { font-size: 16px; }
.gc-p3 { display: flex; align-items: center; gap: 16px; padding-top: 6px; border-top: 1px solid #ffffff14; }
.gc-p3 > span { display: inline-flex; gap: 5px; align-items: center; } .gc-p3 .num { font-size: 15px; font-weight: 600; text-decoration: underline; text-decoration-color: #ffffff40; text-underline-offset: 3px; }
.gc-tags { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; } .gc-tags .gchip { text-transform: capitalize; }
.gc-dim { color: var(--dim); font-size: 12.5px; margin: 2px 0 0; display: flex; gap: 5px; align-items: center; }
.gc-band { margin: 6px 0 4px; padding: 4px 8px; text-align: center; font: 17px var(--serif); color: #c9bfa5; display: flex; gap: 6px; justify-content: center; align-items: center;
  background: linear-gradient(180deg, #3d4e5a, #3d4850); border-top: 1px solid #ffffff1a; border-bottom: 2px solid #6f6038; box-shadow: 0 2px 4px #0008; }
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
.gc-sb { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,270px),1fr)); gap: 0 2px; }
.gc-uc { background: #0000002a; }
.gc-ord { display: flex; justify-content: space-between; padding: 4px 10px; font-size: 17px; color: var(--warn); border-bottom: 1px solid #ffffff14; } .gc-ord b { color: #f4ecd6; }
.gc-users { list-style: none; margin: 0; padding: 0; }
.gc-users li { display: grid; grid-template-columns: auto 1fr auto auto; gap: 8px; align-items: center; padding: 4px 8px; border-bottom: 1px solid #ffffff10; }
.gc-users li.gc-locations { display:block; padding: 0; background:#0002; }
.gc-locations summary { padding:4px 8px; cursor:pointer; color:var(--dim); font-size:13px; }
.gc-locations summary:hover { color:var(--ink); }
.gc-users .lk { text-align:left; white-space:normal; padding:0; }
.gc-users button.lk { padding:3px 6px; align-self:flex-start; }
.gc-users .gc-plan { font-size:13px; padding:5px 7px; white-space:nowrap; }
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
  background: linear-gradient(180deg, #3a5568, #49565f 50%, #404b53); box-shadow: inset 0 1px 0 #ffffff26, 0 1px 2px #000a; }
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
    case 'ban': {
      const args = { kind: 'export_ban', good: gid, state: null, weeks: 26 };
      ctx.send({ kind: 'override', args }); done(`Submitted: ban exports of ${gid} for 26 weeks, all states. It takes effect when the next week runs.`);
      break;
    }
    case 'guarantee': {
      if (!capId) return;
      const args = { kind: 'guarantee', state: capId, good: gid, weeks: 26 };
      ctx.send({ kind: 'override', args }); done(`Submitted: guarantee ${gid} at the capital for 26 weeks. It takes effect when the next week runs.`);
      break;
    }
    default: break;
  }
}

// ---------------------------------------------------------------------------------------------------------------------------
// Victoria 3 good pieces: the hover card and the good panel draw the same boxes. Every number comes from the snapshot models.

const vsPct = (price, base) => (ok(price) && ok(base) && base > 0 ? price / base - 1 : null);
const signedPct = (d) => (d == null ? '' : `<span class="gx-pc ${d > 0.005 ? 'up' : d < -0.005 ? 'dn' : ''}">${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.round(Math.abs(d) * 100)}%</span>`);
const qty = (v) => (ok(v) ? esc(num(v)) : 'N/A');
const openArrow = (screen, args, title) => (screen ? `<button type="button" class="gx-go" data-open="${esc(screen)}" data-args="${esc(JSON.stringify(args ?? {}))}" title="${esc(title)}" aria-label="${esc(title)}">➔</button>` : '');

export const orderAttrs = (gid, side) => gid
  ? `data-explain="marketorders:${side}:${esc(gid)}" tabindex="0"`
  : `title="${side === 'sell' ? 'Sell' : 'Buy'} orders a week"`;

/** mktBoxHtml({ title, price, base, supply, demand, open: [screen, args], explain, na }) -> one V3 price box (N/A when it has no price). */
export function mktBoxHtml(b) {
  const has = ok(b.price);
  let bal = ok(b.supply) && ok(b.demand) ? b.supply - b.demand : null;
  if (bal != null && !/[1-9]/.test(num(Math.abs(bal)))) bal = 0;
  const any = has || ok(b.supply) || ok(b.demand);
  return `<div class="gx-box${any ? '' : ' na'}"><div class="gx-bt"><span>${esc(b.title)}</span>${has && b.open ? openArrow(b.open[0], b.open[1], `Open ${b.title}`) : ''}</div>`
    + `<div class="gx-bp">${has ? `<b${b.explain ? ` data-explain="${esc(b.explain)}" tabindex="0"` : ''}>${esc(money(b.price))}</b>${icon('coin', { size: 18 })}${signedPct(vsPct(b.price, b.base))}` : '<b>N/A</b>'}</div>`
    + `<div class="gx-b3"><span title="Balance: sell orders minus buy orders">${icon('scales', { size: 13, label: 'balance' })}<i class="${bal > 0 ? 'up' : bal < 0 ? 'dn' : ''}">${bal != null ? `${bal > 0 ? '+' : bal < 0 ? '−' : ''}${esc(num(Math.abs(bal)))}` : 'N/A'}</i></span>`
    + `<span ${orderAttrs(b.gid, 'sell')}>${icon('supply', { size: 13, label: 'sell orders' })}<u>${qty(b.supply)}</u></span>`
    + `<span ${orderAttrs(b.gid, 'buy')}>${icon('demand', { size: 13, label: 'buy orders' })}<u>${qty(b.demand)}</u></span></div></div>`;
}

/** rankHtml(share, nid) -> "#4 Producer Worldwide" with your flag; '' when you make none. */
export function rankHtml(share, nid = null) {
  if (!ok(share?.rank) || !(share.own > 0)) return '';
  const flag = nid && iconTier(`fl-${nid}`) !== 'missing' ? icon(`fl-${nid}`, { size: 16 }) : icon('flag', { size: 14 });
  return `<div class="gx-rank" title="Your rank among the nations by output, ${esc(pct(share.share ?? 0))} of the world's">${flag}<u>#${esc(num(share.rank))} Producer Worldwide</u></div>`;
}

/** producingHtml(name, types, { build }) -> "Producing <good>:" and a tile per building type that makes it (levels; greyed when locked). */
export function producingHtml(name, types, { build = false, label = 'Producing' } = {}) {
  const head = label ? `<span class="gx-l">${esc(label)} ${esc(name)}:</span>` : '';
  if (!types?.length) return `<div class="gx-prod">${head}<span class="gx-dim">No building makes it.</span></div>`;
  return `<div class="gx-prod">${head}<div class="gx-tiles">${types.map((t) => {
    const tip = t.locked ? `${t.name}: needs ${t.needs.join(', ')}` : `${t.name}: ${num(t.levels)} levels of yours`;
    const inner = `${icon(buildingIcon(t.type), { size: 40, label: t.name })}${t.levels > 0 ? `<b>${esc(num(t.levels))}</b>` : ''}${t.locked ? `<s>${icon('lock', { size: 11 })}</s>` : ''}`;
    return build ? `<button type="button" class="gx-tile${t.locked ? ' off' : ''}" data-open="planner" data-args="${esc(JSON.stringify({ type: t.type }))}" title="${esc(tip)}">${inner}<em>${esc(t.name)}</em></button>`
      : `<span class="gx-tile${t.locked ? ' off' : ''}" title="${esc(tip)}">${inner}</span>`;
  }).join('')}</div></div>`;
}

/** consumedHtml(needs) -> "Consumed by Pops of Comfortable to Prosperous standards (Fine goods)", one clause per need. */
export function consumedHtml(needs) {
  if (!needs?.length) return `<div class="gx-cons">${icon('people', { size: 14 })}No pop need includes this good.</div>`;
  return `<div class="gx-cons">${needs.map((n) => `Consumed by <em>Pops</em> at ${/^\d+$/.test(n.from) ? 'wealth' : 'standard of living'} <b>${esc(n.from ?? '')}</b>${n.to && n.to !== n.from ? ` to <b>${esc(n.to)}</b>` : ''} (<em>${esc(n.name)}</em>)`).join('<br>')}</div>`;
}

/** taxTariffHtml(duty, tariff) -> the Consumption Taxes | Tariffs block. tariff = { imp, exp, net } with the two step controls (trade.js levelControlHtml), or null. */
export function taxTariffHtml(duty, tariff) {
  if (duty == null && !tariff) return '';
  const tax = `<div class="gx-tax"><h5>Consumption Taxes</h5>${duty != null && duty > 0 ? `<span class="gx-taxv">${icon('tax', { size: 22 })}<b>${esc(pct(duty))}</b></span>` : `<span class="gx-taxv none" title="No consumption tax on this good">${icon('tax', { size: 26 })}</span>`}</div>`;
  const tar = tariff ? `<div class="gx-tar"><h5>Tariffs<b>${ok(tariff.net) ? `${tariff.net < 0 ? '−' : ''}${esc(money(Math.abs(tariff.net)))}` : ''}</b></h5>`
    + `<div class="gx-tr"><span title="Imports">${icon('crate', { size: 18, label: 'imports' })}<i class="gx-in">◀</i></span>${tariff.imp}</div>`
    + `<div class="gx-tr"><span title="Exports">${icon('crate', { size: 18, label: 'exports' })}<i class="gx-out">▶</i></span>${tariff.exp}</div></div>` : '';
  return `<div class="gx-tt">${tax}${tar}</div>`;
}

/** priceBoxHtml(values, base) -> the Market Price box: the chart, or "No historical data". */
export function priceBoxHtml(values, base, { loading = false, label = 'market price' } = {}) {
  const have = (values ?? []).filter(ok).length;
  const inner = have >= 2 ? priceChart(values, { base, width: 420, height: 110, label }) : `<div class="gx-nohist">${loading ? 'Loading…' : 'No historical data'}</div>`;
  return `<div class="gx-chart"><h5>Market Price</h5>${inner}</div>`;
}

/** goodHoverHtml(h) -> the V3 hover card: header, Local / Market / World boxes, rank, producing, consumed by, taxes and tariffs, price chart. */
export function goodHoverHtml(h) {
  if (!h) return '';
  return `<div class="gx gx-hover" data-good-hover="${esc(h.gid)}"><div class="gx-head"><span class="gx-med">${bigArt(`g-${h.gid}`, 40, h.name)}</span><h4>${esc(h.name)}</h4><span class="gx-kind">${h.service ? 'Service' : 'Good'}</span><span class="gx-go" aria-hidden="true">➔</span></div>`
    + `<div class="gx-boxes">${mktBoxHtml({ title: 'Local Price', ...(h.local ?? {}) })}${mktBoxHtml({ title: h.marketName, ...(h.market ?? {}) })}${mktBoxHtml({ title: 'World Market', ...(h.world ?? {}) })}</div>`
    + rankHtml(h.share, h.nid) + producingHtml(h.name, h.types) + consumedHtml(h.needs) + taxTariffHtml(h.duty, h.tariff)
    + priceBoxHtml(h.series, h.market?.base, { loading: h.loading }) + `</div>`;
}

/** hoverModel(ctx, gid, state) -> h (sync part; series and world price arrive in fillHover). */
export async function hoverModel(ctx, gid, state = null) {
  const { store, tables, me } = ctx;
  const row = goodMarketRow(store, tables, me, gid);
  if (!row) return null;
  const ids = store.static?.ids ?? {}, nid = ids.nations?.[me];
  const local = state ? localRows(store, tables, me, gid).find((x) => x.sid === state) : null;
  const wo = worldOrders(store, gid);
  let tariff = null;
  if (!row.service) {
    try {
      const T = await import('./trade.js'), tm = T.tariffModel(store, tables, me), tr = tm?.goods.find((x) => x.gid === gid);
      if (tr) tariff = { imp: T.levelControlHtml(tm, tr, 'import'), exp: T.levelControlHtml(tm, tr, 'export'), net: (tr.impNet ?? 0) + (tr.expNet ?? 0) };
    } catch { tariff = null; }
  }
  return { gid, name: row.name ?? goodName(tables, gid), service: !!row.service, nid,
    local: local && ok(local.price) ? { title: `Local Price`, price: local.price, base: local.base ?? row.base, supply: local.offered, demand: local.wanted, explain: local.explain } : null,
    marketName: `${tables?.nations?.rows?.find((n) => n.id === nid)?.name ?? 'Your'} Market`,
    market: { gid, price: row.price, base: row.base, supply: row.supply, demand: row.demand, explain: row.explain },
    world: { price: null, base: row.base, supply: wo.supply, demand: wo.demand },
    share: worldShare(store, me, gid), types: typeRows(store, tables, me, gid, 'output'), needs: needsOf(tables, gid),
    duty: row.service ? null : dutyOf(store, me, gid), tariff, series: null, loading: true, localName: state ? stateName(tables, state) : null };
}

/** fillHover(ctx, h) -> h with the 26-week price at the capital and the continent median as the World Market price. */
export async function fillHover(ctx, h) {
  const ids = ctx.store.static?.ids ?? {}, g = ids.goods?.indexOf(h.gid) ?? -1, nG = ids.goods?.length ?? 0, cap = ctx.store.static?.capital?.[ctx.me] ?? 0;
  const [sr, ov] = await Promise.all([
    g < 0 ? null : ctx.detail('series', null, { field: 'price', axis: 'C', index: Math.max(0, cap) * nG + g, weeks: CARD_WEEKS }).catch(() => null),
    ctx.detail('overlay', 'prices', { good: h.gid, ref: 'median' }).catch(() => null),
  ]);
  const med = ov?.header?.median ?? ov?.median;
  return { ...h, series: sr?.values?.[0] ?? null, loading: false, world: { ...h.world, price: ok(med) ? med : null } };
}

/** attachGoodHover(ctx): pointing at any good link for a moment shows the V3 hover card beside it (browser only). */
export function attachGoodHover(ctx) {
  if (typeof document === 'undefined' || document.getElementById('gx-hover-box')) return;
  if (!document.getElementById('css-gx')) { const st = document.createElement('style'); st.id = 'css-gx'; st.textContent = GX_CSS; document.head.append(st); }
  const box = document.createElement('div'); box.id = 'gx-hover-box'; box.hidden = true; box.setAttribute('role', 'tooltip'); document.body.append(box);
  let cur = null, timer = 0, seq = 0;
  const hide = () => { clearTimeout(timer); cur = null; seq++; box.hidden = true; };
  const place = (el) => {
    const z = uiScale(), r = el.getBoundingClientRect(), w = box.offsetWidth * z, hgt = box.offsetHeight * z;
    let left = r.right + 10; if (left + w > window.innerWidth - 4) left = Math.max(4, r.left - w - 10);
    const top = Math.max(4, Math.min(window.innerHeight - hgt - 4, r.top - 20));
    box.style.left = `${left / z}px`; box.style.top = `${top / z}px`;
  };
  const show = async (el) => {
    const raw = el.dataset.args ?? '';
    let a; try { a = JSON.parse(raw); } catch { a = { good: raw }; }
    if (typeof a === 'string') a = { good: a };
    if (!a?.good || !ctx.store?.snap) return;
    const my = ++seq;
    let h = await hoverModel(ctx, a.good, a.state ?? null);
    if (my !== seq || !h) return;
    box.innerHTML = goodHoverHtml(h); box.hidden = false; place(el);
    h = await fillHover(ctx, h);
    if (my !== seq) return;
    box.innerHTML = goodHoverHtml(h); place(el);
  };
  document.addEventListener('pointerover', (e) => {
    const el = e.target instanceof Element ? e.target.closest('[data-open="good"]') : null;
    if (el === cur) return;
    if (!el || e.target.closest('[data-explain]')) { if (cur) hide(); return; }
    hide(); cur = el;
    if (el.hasAttribute('title')) { el.dataset.gxTitle = el.getAttribute('title'); el.removeAttribute('title'); }
    timer = setTimeout(() => show(el), 350);
  });
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('wheel', hide, { passive: true, capture: true });
}

export const GX_CSS = `
.gx { --gx-bg: linear-gradient(180deg, #3b3346, #2b2533); color: #e9e2cf; }
.gx-hover { width: 560px; padding: 8px 10px 10px; display: grid; gap: 7px; background: var(--gx-bg); border: 2px solid #8a7440; border-radius: 4px; box-shadow: 0 0 0 1px #000, 0 10px 24px #000d; font-size: 14px; }
#gx-hover-box { position: fixed; z-index: 9000; pointer-events: none; }
.gx-head { display: flex; align-items: center; gap: 10px; padding-bottom: 6px; border-bottom: 1px solid #ffffff1c; }
.gx-head h4 { flex: 1; margin: 0; font: 600 22px var(--title); color: #f4ecd6; } .gx-kind { color: var(--gold-hi); font-size: 14px; }
.gx-med { width: 52px; height: 52px; border-radius: 50%; display: grid; place-items: center; background: radial-gradient(circle at 50% 40%, #3b4a52, #10171b); border: 3px solid #5c4a24; box-shadow: 0 0 0 1px #000, 0 0 0 2px var(--gold-lo); }
.gx-boxes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.gx-box { padding: 5px 8px; border: 1px solid #6f6038; border-radius: 3px; background: #00000038; box-shadow: inset 0 0 10px #0008; }
.gx-box.na { opacity: .55; } .gx-bt { display: flex; align-items: center; justify-content: space-between; color: var(--gold-hi); font: 15px var(--serif); min-height: 22px; }
.gx-bp { display: flex; align-items: center; gap: 6px; margin: 2px 0 4px; } .gx-bp b { font-size: 22px; font-weight: 600; color: #fff2cf; } .gx-bp .gx-pc { margin-left: auto; font-size: 15px; }
.gx-pc.up { color: var(--neg); } .gx-pc.dn { color: var(--pos); }
.gx-b3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 2px; padding-top: 4px; border-top: 1px solid #ffffff1a; font-size: 13px; }
.gx-b3 span { display: inline-flex; gap: 3px; align-items: center; justify-content: center; } .gx-b3 span + span { border-left: 1px solid #ffffff1a; }
.gx-b3 i { font-style: normal; } .gx-b3 i.up { color: var(--pos); } .gx-b3 i.dn { color: #7fb6e6; } .gx-b3 [data-explain] u { text-decoration: none; } .gx-b3 u { text-underline-offset: 3px; text-decoration-color: #ffffff55; }
.gx-tr i { font-style: normal; font-size: 11px; } .gx-in { color: #5fc4d8; } .gx-out { color: #e79a4b; }
.gx-go { padding: 0; font-size: 13px; color: #f4ecd6; background: radial-gradient(circle at 50% 35%, #6d9cc4, #3b6589 50%, #183049); border: 1px solid #c9a35a; width: 22px; height: 22px; border-radius: 50%; display: inline-grid; place-items: center; }
.gx-rank { display: flex; gap: 6px; align-items: center; font: 600 15px var(--serif); color: #f1e6c8; }
.gx-prod { display: grid; gap: 4px; } .gx-l { color: var(--dim); font-size: 14px; } .gx-dim { color: var(--dim); font-size: 13px; }
.gx-tiles { display: flex; flex-wrap: wrap; gap: 6px; }
.gx-tile { position: relative; display: inline-grid; justify-items: center; padding: 2px; min-width: 48px; border: 1px solid #6f6038; border-radius: 3px; background: #00000040; color: inherit; }
.gx-tile b { position: absolute; top: 1px; right: 3px; font-size: 12px; color: var(--pos); text-shadow: 0 1px 2px #000; } .gx-tile s { position: absolute; top: 2px; left: 3px; }
.gx-tile em { font-style: normal; font-size: 11.5px; max-width: 90px; text-align: center; line-height: 1.1; } .gx-tile.off { opacity: .45; filter: grayscale(.8); }
.gx-cons { font-size: 13.5px; line-height: 1.5; } .gx-cons em { font-style: normal; color: #e7a85b; } .gx-cons b { color: #fff; }
.gx-tt { display: grid; grid-template-columns: minmax(110px, .7fr) 2fr; border: 1px solid #4c4126; border-radius: 3px; background: #0000002e; }
.gx-tt h5 { margin: 0 0 4px; font: 15px var(--serif); color: #e7a85b; text-align: center; display: flex; justify-content: space-between; gap: 6px; } .gx-tt h5 b { color: #f4ecd6; }
.gx-tax { padding: 6px 8px; display: grid; justify-items: center; align-content: start; } .gx-tax h5 { justify-content: center; } .gx-tar { padding: 6px 8px; border-left: 1px solid #ffffff14; display: grid; gap: 3px; }
.gx-taxv { display: inline-flex; gap: 4px; align-items: center; width: 46px; height: 46px; justify-content: center; border-radius: 50%; border: 2px solid #6f6038; background: radial-gradient(#2f4a5a, #14212a); }
.gx-taxv.none { opacity: .7; } .gx-taxv b { font-size: 12px; }
.gx-tr { display: flex; gap: 6px; align-items: center; } .gx-tr > span { display: inline-flex; align-items: center; width: 36px; }
.gx-tr .tl-ctl { display: flex; gap: 2px; align-items: center; background: #00000040; border-radius: 12px; padding: 1px 4px; }
.gx-tr .tl-st { padding: 2px 3px; min-width: 24px; height: 24px; display: inline-flex; align-items: center; justify-content: center; gap: 1px; opacity: .55; }
.gx-tr .tl-st i { font-size: 10px; font-style: normal; } .gx-tr .tl-st.on { opacity: 1; border-color: var(--gold-hi); box-shadow: inset 0 0 0 1px var(--gold); font-weight: 700; }
.gx-tr .tl-st.tn-pos { color: var(--pos); } .gx-tr .tl-st.tn-warn { color: var(--warn, #d9a441); } .gx-tr .tl-st.tn-neg { color: var(--neg); } .gx-tr .tl-st:disabled { opacity: .25; }
.gx-tr .tl-lk, .gx-tr .tl-net { font-size: 11px; color: var(--dim); margin-left: 3px; }
.gx-chart { padding: 6px 8px; border: 1px solid #5c4f2c; border-radius: 3px; background: linear-gradient(180deg, #3a3a33, #2a2a25); box-shadow: inset 0 0 12px #0009; }
.gx-chart h5 { margin: 0 0 4px; text-align: center; font: 15px var(--serif); color: #c9bfa5; } .gx-chart .gc-chart text { fill: var(--dim); font: 10.5px var(--serif); }
.gx-nohist { padding: 22px; text-align: center; color: #c9bfa5; background: repeating-linear-gradient(0deg, #0000 0 15px, #ffffff0a 15px 16px), repeating-linear-gradient(90deg, #0000 0 15px, #ffffff0a 15px 16px), #00000040; }
`;
