// Trade desk (markets-trade.md, Screens): the Trade tab's answers to "what should I trade, and what stops it", each with the
// lever that acts on it. Pure parts, Node-testable; trade.js draws them and handles the buttons.
//   Short goods    goods your states lack (the Market's Balance below zero, or rationed): for each, the best route in from every
//                  partner (worker detail `tradeDesk`, priced as the traders price them), what the route costs a unit and what blocks it.
//   Surplus goods  goods your states offer beyond their use: the best route out to every partner, the same way.
//   Blocked trade  routes that would pay but for one thing (freight, a tariff, an embargo or ban), widest price gap first.
// Victoria 3's world market panel lists, per good, each market's imports and exports with its import and export advantage
// (gui/goods_world_market_panel.gui, IMPORTS_TA / EXPORTS_TA); a quote here is that answer for one route, split into its costs.
//
// A quote's status (quoteStatus), checked in this order:
//   blocked  an embargo, export ban or closed leg (its code)       running  traders carry it now (waiting: goods wait for freight;
//            winding: it no longer covers its costs, so it shrinks)
//   pays     it would pay and is not running: traders take the cheapest paying sources first, at their monthly search
//   price    the far end's price is no better: nothing to gain     freight  freight alone eats the price gap
//   tariff   freight leaves a gap, tariffs eat it (yours or theirs)  thin  what is left is under the traders' minimum margin
import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { money, num, ok, ARROW, DASH } from '../kit/fmt.js';
import { goodName, stateName, nationName, goodLink, openLink, typeName } from '../kit/pricetip.js';
import { directArgs } from '../kit/directbuild.js';

export const QUOTES_SHOWN = 6, BLOCKED_SHOWN = 10, ASK_GOODS = 20;
const EPS = 1e-6;

export const STATUS = Object.freeze({
  running: { label: 'Running', ic: 'trade', tone: 'pos', tip: 'Traders carry it now' },
  winding: { label: 'Winding down', ic: 'trend', tone: 'warn', tip: 'Traders still carry it, but it no longer covers its costs: they cut it a quarter a week' },
  waiting: { label: 'Goods wait', ic: 'timer', tone: 'warn', tip: 'Traders carry it, but goods wait at the source for freight: more carriers would move them' },
  pays: { label: 'Would pay', ic: 'coin', tone: 'pos', tip: 'It pays after every cost. Traders take the cheapest paying sources first, at their monthly search; this one joins when cheaper ones run short' },
  blocked: { label: 'Blocked', ic: 'barred-gate', tone: 'neg', tip: 'An embargo, an export ban or a closed road stops it' },
  price: { label: 'No price gap', ic: 'scales', tone: 'neu', tip: 'The goods cost as much at the source as the buyer pays: nothing to gain' },
  freight: { label: 'Freight', ic: 'ship', tone: 'warn', tip: 'Freight alone costs more than the price gap: cheaper freight (more carriers, a railway) would open it' },
  tariff: { label: 'Tariff', ic: 'tax', tone: 'warn', tip: 'Freight leaves a gap, but tariffs take it' },
  none: { label: 'Not traded', ic: 'cross', tone: 'neu', tip: 'Traders do not carry this good between markets: it is made and used where it is' },
  thin: { label: 'Too thin', ic: 'info', tone: 'neu', tip: 'What is left after freight and tariffs is under the traders\u2019 3% minimum margin and the exchange fee' },
});
const BLOCK_TEXT = Object.freeze({ embargo: 'Embargo', embargo_good: 'Embargo on the good', export_ban: 'Export ban', closed_leg: 'Road or river closed' });
const CARRIER = Object.freeze({ road: 'wagonyard', river: 'wagonyard', canal: 'wagonyard', rail: 'railway', coast: 'port', sea: 'port' });

/**
 * quoteStatus(q, dir) -> { key, gap, rem, mine, theirs, whose? } (pure). dir 'imp' (you buy) or 'exp' (you sell).
 * gap = buyer price less source price; rem = what is left after freight (then after tariffs); mine / theirs = the duty each side
 * levies a unit (imports: your import tariff, their export tariff; exports the reverse); subventions count against duty.
 */
export function quoteStatus(q, dir) {
  const p = q.parts ?? {}, gap = (q.buyer ?? 0) - (p.src ?? 0);
  const mine = dir === 'imp' ? p.impDuty ?? 0 : p.expDuty ?? 0, theirs = dir === 'imp' ? p.expDuty ?? 0 : p.impDuty ?? 0;
  const base = { gap, mine, theirs, rem: gap - (p.freight ?? 0) };
  if (q.block) return { ...base, key: 'blocked' };
  if (q.flow > 0.01) return { ...base, key: q.pay + (p.margin ?? 0) < 0 ? 'winding' : q.waiting > q.flow * 0.25 ? 'waiting' : 'running' };
  if (q.pay >= 0) return { ...base, key: 'pays' };
  if (gap <= EPS) return { ...base, key: 'price' };
  if (base.rem < 0) return { ...base, key: 'freight' };
  const rem = base.rem - (mine + theirs - (p.sub ?? 0));
  if (rem < 0) return { ...base, rem, key: 'tariff', whose: mine >= theirs ? 'mine' : 'theirs' };
  return { ...base, rem, key: 'thin' };
}

/** pickBest(quotes) -> the quote a good's row leads with: the most carried route that still covers its costs, else the most carried
 *  one winding down, else the best paying; blocked ones last. */
export function pickBest(quotes) {
  const run = quotes.filter((q) => !q.block && q.flow > 0.01).sort((a, b) => b.flow - a.flow);
  const paying = run.find((q) => q.pay + (q.parts?.margin ?? 0) >= 0);
  if (paying || run.length) return paying ?? run[0];
  return quotes.find((q) => !q.block) ?? quotes[0] ?? null;
}

/**
 * wantedGoods(mm) -> good ids to quote: the short and the surplus goods of the Market model, largest worth first (pure).
 * Short = rationed in a state of yours, or buy orders over sell orders; surplus = sell orders over buy orders, not short.
 */
export function deskRowsOf(mm) {
  const short = [], spare = [];
  for (const r of mm?.categories?.flatMap((c) => c.rows) ?? []) {
    if (!ok(r.supply) || !ok(r.demand)) continue;
    const bal = r.supply - r.demand, tol = Math.max(0.5, 0.02 * r.demand), price = ok(r.price) ? r.price : 0;
    if (r.short || bal < -tol) { const qty = Math.max(-bal, r.unfilled ?? 0); if (qty > 0.05) short.push({ ...r, qty, worth: qty * price }); }
    else if (bal > tol) spare.push({ ...r, qty: bal, worth: bal * price });
  }
  const by = (a, b) => b.worth - a.worth || a.name.localeCompare(b.name);
  return { short: short.sort(by).slice(0, ASK_GOODS), spare: spare.sort(by).slice(0, ASK_GOODS) };
}
export const wantedGoods = (mm) => { const d = deskRowsOf(mm); return [...new Set([...d.short, ...d.spare].map((r) => r.gid))]; };

/**
 * deskModel(mm, desk) -> { short, spare, blocked, counts } (pure). desk: the worker's tradeDesk reply (or null while loading).
 * A row: the Market row plus { qty, worth, side: { at, quotes }, best, st (quoteStatus of best) }; blocked: quotes that would gain
 * from the price gap but are stopped by freight, a tariff or a block, with the row they belong to, widest gain first.
 */
export function deskModel(mm, desk) {
  const d = deskRowsOf(mm), byGood = new Map((Array.isArray(desk) ? desk : []).map((x) => [x.good, x]));
  const counts = { freight: 0, tariff: 0, blocked: 0, price: 0 }, blocked = [];
  const make = (r, dir) => {
    const side = byGood.get(r.gid)?.[dir] ?? null, quotes = (side?.quotes ?? []).slice().sort((a, b) => b.pay - a.pay);
    const best = pickBest(quotes), st = best ? quoteStatus(best, dir) : side || !desk ? null : { key: 'none' };
    for (const q of quotes) {
      const s = quoteStatus(q, dir);
      if (s.key in counts && s.gap > EPS) counts[s.key]++;
      if (['freight', 'tariff', 'blocked'].includes(s.key) && s.gap > EPS) blocked.push({ row: r, dir, q, st: s, gain: s.gap * r.qty });
    }
    return { ...r, dir, side, quotes, best, st };
  };
  blocked.sort((a, b) => b.gain - a.gain);
  return { short: d.short.map((r) => make(r, 'imp')), spare: d.spare.map((r) => make(r, 'exp')), blocked: blocked.slice(0, BLOCKED_SHOWN), counts, loading: !desk };
}

// ---------------------------------------------------------------- HTML

const regionName = (tables, id) => tables?.overseas_regions?.rows?.find((r) => r.id === id)?.name ?? id ?? 'overseas';
/** partnerHtml(q, tables, dir) -> the far end's owner as a link (nation: Diplomacy, region: Overseas) and the state the route starts or ends in. */
export function partnerHtml(q, tables, dir, nid = null) {
  const far = dir === 'imp' ? q.src : q.dst;
  if (q.region) return openLink('overseas', { region: far }, `${icon('overseas', { size: 13 })}${esc(regionName(tables, far))}`, { title: `open ${regionName(tables, far)}` });
  const who = q.partner && q.partner === nid ? `${icon('flag', { size: 13 })}Your states` : q.partner ? openLink('diplomacy', { nation: q.partner }, `${icon('flag', { size: 13 })}${esc(nationName(tables, q.partner))}`, { title: `open ${nationName(tables, q.partner)}` }) : '';
  return `${who}<small class="td-at">${esc(stateName(tables, far))}</small>`;
}

/** partsHtml(q) -> the landed cost as a line that adds up: price + freight + tariffs \u2212 subventions + fee and margin = landed, against the buyer's price. */
export function partsHtml(q, dir) {
  const p = q.parts ?? {}, duty = (p.impDuty ?? 0) + (p.expDuty ?? 0), fm = (p.fee ?? 0) + (p.margin ?? 0);
  const bit = (l, v, sign = '+') => (Math.abs(v) > 5e-5 ? ` ${sign} <span title="${esc(l)}">${esc(money(Math.abs(v)))} ${esc(l)}</span>` : '');
  return `<small class="td-sum" title="A unit, in your money: what the traders pay at the source, freight on every leg, tariffs, subventions, the exchange fee and their minimum margin">`
    + `<span>${esc(money(p.src ?? 0))} price</span>${bit('freight', p.freight ?? 0)}${bit('tariff', duty)}${bit('subvention', p.sub ?? 0, '\u2212')}${bit('fee and margin', fm)}`
    + ` = <b>${esc(money(q.landed))}</b> vs <b>${esc(money(q.buyer))}</b> ${dir === 'imp' ? 'here' : 'there'}</small>`;
}

export const statusChip = (st, q = null) => {
  const s = STATUS[st?.key] ?? STATUS.price;
  const label = st?.key === 'blocked' && q?.block ? BLOCK_TEXT[q.block] ?? s.label : st?.key === 'tariff' ? (st.whose === 'mine' ? 'Your tariff' : 'Their tariff') : s.label;
  return `<span class="td-st tn-${s.tone}" title="${esc(s.tip)}">${icon(s.ic, { size: 12 })}${esc(label)}</span>`;
};
const payHtml = (v) => (ok(v) ? `<span class="num ${v >= 0 ? 'tn-pos' : 'tn-neg'}" title="What the buyer pays less the landed cost, a unit: above 0 the route pays">${v >= 0 ? ARROW.up : ARROW.down} ${esc(money(Math.abs(v)))}</span>` : `<span class="mk-z">${DASH}</span>`);

/**
 * tariffFix(st, q, dir, tm, row, rateOf) -> { level, enough } or null: the mildest cut of your own level on this good that lets the
 * route pay (your duty scales with the rate), else No Tariffs (enough false). null when your level adds no duty or is locked.
 */
export function tariffFix(st, q, dir, trow, caps, rateOf) {
  if (!trow || st.key !== 'tariff') return null;
  const d = dir === 'imp' ? 'import' : 'export', cur = d === 'import' ? trow.imp : trow.exp, lock = d === 'import' ? trow.impLock : trow.expLock;
  if (!(cur > 0) || lock?.locked || !(st.mine > 0)) return null;
  const r0 = rateOf(caps, d, cur).rate;
  if (!(r0 > 0)) return null;
  for (let lv = cur - 1; lv >= 0; lv--) {
    const cut = st.mine * (1 - rateOf(caps, d, lv).rate / r0);
    if (q.pay + cut >= 0) return { level: lv, dir: d, enough: true };
  }
  return { level: 0, dir: d, enough: false };
}

/**
 * actsHtml(q, st, ctx) -> the buttons that act on a quote's status (pure): build the carrier where freight is dearest (if yours),
 * cut your tariff to the level that lets it pay, seek an agreement against theirs, lift your embargo or cancel your order,
 * build a maker at home when nobody sells cheaper, or stop a running import with an embargo on that partner.
 * ctx: { tables, row, dir, trows (good id -> tariffModel row), caps, rateOf, steps, overrides: [{ i, o }] (your orders, list index), nid }.
 */
export function actsHtml(q, st, ctx) {
  const { tables, row, dir } = ctx, gid = row.gid, gname = row.name, out = [];
  const btn = (ic, label, attrs, tip) => out.push(`<button type="button" class="td-b" ${attrs} title="${esc(tip)}">${icon(ic, { size: 13 })}${esc(label)}</button>`);
  if ((st.key === 'freight' || st.key === 'waiting') && q.dear) {
    const type = CARRIER[q.dear.mode];
    if (type && q.dear.mine) btn('crane', `Build ${typeName(tables, type)}`, `data-build-direct='${directArgs(type, q.dear.state)}'`, `Freight is dearest on the ${q.dear.mode} leg from ${stateName(tables, q.dear.state)}: one more level of ${typeName(tables, type)} there adds carriers and cheapens it`);
    else if (type) out.push(`<small class="td-why">${icon('info', { size: 12 })}Dearest freight is in ${esc(stateName(tables, q.dear.state))}, not yours</small>`);
  }
  if (st.key === 'tariff' && st.whose === 'mine') {
    const fix = tariffFix(st, q, dir, ctx.trows?.get(gid) ?? ctx.trow, ctx.caps, ctx.rateOf);
    if (fix) btn('tax', `${fix.dir === 'import' ? 'Import' : 'Export'}: ${ctx.steps?.[fix.level]?.name ?? fix.level}`, `data-lvl="${fix.level}" data-good="${esc(gid)}" data-dir="${fix.dir}"`,
      fix.enough ? `Your ${fix.dir} level on ${gname} at ${ctx.steps?.[fix.level]?.name}: the mildest cut that lets this route pay. Applies next week; locked 13 weeks after` : `Even with no tariff of yours this route falls short: their duty or freight still takes the rest`);
  }
  if ((st.key === 'tariff' && st.whose === 'theirs') && q.partner) btn('diplomacy', 'Seek agreement', `data-open="diplomacy" data-args='${esc(JSON.stringify({ nation: q.partner }))}'`, `${nationName(tables, q.partner)} levies the duty: a trade agreement cuts tariffs`);
  if (st.key === 'blocked') {
    if (q.block === 'embargo_good' && dir === 'imp') btn('barred-gate', 'Lift embargo', `data-exc="" data-good="${esc(gid)}"`, `Lift your embargo on ${gname}: routes may open again next week`);
    else {
      const mine = (ctx.overrides ?? []).find(({ o }) => (q.block === 'embargo' && o.kind === 'embargo' && o.target === q.partner && (o.good == null || o.good === gid))
        || (q.block === 'export_ban' && o.kind === 'export_ban' && (o.good == null || o.good === gid)) || (q.block === 'closed_leg' && o.kind === 'close_leg'));
      if (mine) btn('cross', 'Cancel order', `data-cancel="${mine.i}"`, `Your ${mine.o.kind.replace('_', ' ')} order stops this route: cancel it`);
      else if (q.partner) btn('diplomacy', 'Diplomacy', `data-open="diplomacy" data-args='${esc(JSON.stringify({ nation: q.partner }))}'`, `${nationName(tables, q.partner)}'s order stops this route`);
    }
  }
  if (st.key === 'price' && dir === 'imp') {
    const m = (row.makers ?? []).find((x) => x.open);
    if (m && ctx.at) btn('crane', `Build ${m.name}`, `data-build-direct='${directArgs(m.type, ctx.at)}'`, `Nobody sells ${gname} cheaper than it costs here: make it at home. One level of ${m.name} in ${stateName(tables, ctx.at)}`);
  }
  if (['running', 'waiting', 'winding'].includes(st.key) && dir === 'imp' && q.partner && q.partner !== ctx.nid) {
    btn('barred-gate', 'Stop', `data-tov='${esc(JSON.stringify({ kind: 'embargo', target: q.partner, good: gid, weeks: 26 }))}'`, `Embargo ${gname} with ${nationName(tables, q.partner)} for 26 weeks: this route and theirs stop (relations suffer)`);
  }
  // data-dk / data-qk / data-pay: trade.js notes the action on this good and route, so the row shows it and what the route pays now
  return out.length ? `<div class="td-acts" data-dk="${esc(`${dir}:${gid}`)}" data-qk="${esc(quoteKey(q))}" data-pay="${ok(q.pay) ? q.pay : ''}">${out.join('')}</div>` : '';
}

const QCOLS = 'minmax(0, 1fr) 58px 62px 84px';
export const quoteKey = (q) => `${q?.src}>${q?.dst}`;

/** quotesHtml(row, ctx) -> a good's unfolded part: the state quoted, then one block per partner (best first), each with its sum and buttons. */
export function quotesHtml(row, ctx) {
  const { tables } = ctx, dir = row.dir;
  if (!row.side) return `<p class="pn-empty">${icon('timer')}Pricing routes\u2026</p>`;
  if (!row.quotes.length) return `<p class="pn-empty">${icon('info')}No route reaches ${dir === 'imp' ? 'here' : 'a buyer'}: no road, river, rail or port links it.</p>`;
  const lead = `<div class="td-lead">${icon('state', { size: 13 })}${dir === 'imp' ? `Into ${esc(stateName(tables, row.side.at))}, your state that uses most beyond its own output` : `Out of ${esc(stateName(tables, row.side.at))}, your state with most to spare`}</div>`;
  const shown = row.best ? [row.best, ...row.quotes.filter((q) => q !== row.best)] : row.quotes;   // the row's lead first, then best paying
  const qs = shown.slice(0, QUOTES_SHOWN).map((q) => {
    const st = quoteStatus(q, dir);
    return `<div class="td-q" style="--cols:${QCOLS}"><div class="td-q1"><span class="td-p">${partnerHtml(q, tables, dir, ctx.nid)}</span><span class="n num" title="Landed cost a unit">${esc(money(q.landed))}</span><span class="n">${payHtml(q.pay)}</span><span class="n">${statusChip(st, q)}</span></div>`
      + `${partsHtml(q, dir)}${actsHtml(q, st, { ...ctx, row, dir, at: row.side.at })}</div>`;
  }).join('');
  return lead + qs;
}

/** acted(a, now) -> the last action taken on this row from here and what the best route paid then against what it pays now. */
const acted = (a, now) => (a ? `<small class="td-did" title="Your last action on this good from here (it applies when the next week runs), and what the best route paid then and pays now">${icon('check', { size: 12 })}${esc(a.what)} (wk ${esc(num(a.week, 0))})${ok(a.pay) && ok(now) ? ` \u00b7 pays ${esc(money(a.pay))} \u2192 ${esc(money(now))}` : ''}</small>` : '');

/** deskListHtml(rows, kind, ctx) -> the Short or Surplus list: good (best partner under it), units a week, best route's pay, its status. */
export function deskListHtml(rows, kind, ctx) {
  const { tables, opened = new Set(), done = new Map() } = ctx;
  if (!rows.length) return `<p class="pn-empty">${icon('check')}${kind === 'imp' ? 'No good is short in your states.' : 'No good is in surplus in your states.'}</p>`;
  const head = `<div class="pn-hd"><div title="Click a row for every partner">Good</div><div class="n" title="${kind === 'imp' ? 'Buy orders over sell orders in your states, or orders left unfilled, a week' : 'Sell orders over buy orders in your states, a week'}">${kind === 'imp' ? 'Short' : 'Surplus'}</div><div class="n" title="What the best route pays a unit after every cost">Pays</div><div class="n" title="What the best route is doing, or what stops it">Route</div></div>`;
  const body = rows.map((r) => {
    const key = `${kind}:${r.gid}`, open = opened.has(key), b = r.best, did = done.get(key);
    const sub = b ? `<small class="td-bp">${kind === 'imp' ? `${ARROW.down} from` : `${ARROW.up} to`} ${b.region ? esc(regionName(tables, kind === 'imp' ? b.src : b.dst)) : b.partner === ctx.nid ? 'your other states' : esc(nationName(tables, b.partner))}</small>` : '';
    return `<div class="pn-row td-row${open ? ' open' : ''}" data-key="${esc(key)}" data-fold="${esc(key)}"><div class="pn-r1">`
      + `<div class="pn-nm"><b class="pn-chev"></b>${icon(`g-${r.gid}`, { size: 24, label: r.name })}<span class="pn-t">${goodLink(r.gid, r.name)}${sub}${acted(did, did ? (r.quotes.find((q) => quoteKey(q) === did.qk) ?? b)?.pay : null)}</span></div>`
      + `<div class="n"><span class="num">${r.short && kind === 'imp' ? `${icon('warning', { size: 11, label: 'rationed' })}` : ''}${esc(num(r.qty))}</span></div><div class="n">${b ? payHtml(b.pay) : DASH}</div><div class="n">${r.st ? statusChip(r.st, b) : `<span class="mk-z">${ctx.loading ? '\u2026' : DASH}</span>`}</div></div>`
      + `<div class="pn-det">${open ? quotesHtml(r, ctx) : ''}</div></div>`;
  }).join('');
  return `<div class="tr-list" style="--cols:${QCOLS}">${head}${body}</div>`;
}

/** blockedHtml(model, ctx) -> the counts by cause, then the stopped routes with the widest price gap, each with its sum and lever. */
export function blockedHtml(m, ctx) {
  const { tables, opened = new Set() } = ctx, c = m.counts;
  const tag = (k, n) => `<span class="td-ct tn-${STATUS[k].tone}${n ? '' : ' mk-z'}" title="${esc(STATUS[k].tip)}">${icon(STATUS[k].ic, { size: 12 })}${esc(STATUS[k].label)} <b>${esc(num(n))}</b></span>`;
  const counts = `<div class="td-cts" title="Routes to or from your short and surplus goods, by what stops them">${tag('freight', c.freight)}${tag('tariff', c.tariff)}${tag('blocked', c.blocked)}${tag('price', c.price)}</div>`;
  if (!m.blocked.length) return `${counts}<p class="pn-empty">${icon('check')}${m.loading ? 'Pricing routes\u2026' : 'No route with a price gap is stopped by freight, tariffs or an order.'}</p>`;
  const rows = m.blocked.map((x, i) => {
    const key = `bk:${i}`, open = opened.has(key), q = x.q, from = x.dir === 'imp' ? q.src : q.dst;
    const far = q.region ? regionName(tables, from) : stateName(tables, from), home = stateName(tables, x.row.side?.at);
    return `<div class="pn-row td-row${open ? ' open' : ''}" data-key="${esc(key)}" data-fold="${esc(key)}"><div class="pn-r1">`
      + `<div class="pn-nm"><b class="pn-chev"></b>${icon(`g-${x.row.gid}`, { size: 24, label: x.row.name })}<span class="pn-t">${goodLink(x.row.gid, x.row.name)}<small class="td-bp">${esc(x.dir === 'imp' ? `${far} \u25b6 ${home}` : `${home} \u25b6 ${far}`)}</small></span></div>`
      + `<div class="n"><span class="num tn-pos" title="Buyer's price less the source price, a unit, before any cost">${esc(money(x.st.gap))}</span></div><div class="n">${payHtml(q.pay)}</div><div class="n">${statusChip(x.st, q)}</div></div>`
      + `<div class="pn-det">${open ? `${partsHtml(q, x.dir)}${actsHtml(q, x.st, { ...ctx, row: x.row, dir: x.dir, at: x.row.side?.at })}` : ''}</div></div>`;
  }).join('');
  const head = `<div class="pn-hd"><div>Route</div><div class="n" title="Price gap a unit, before costs">Gap</div><div class="n" title="Gap less every cost, a unit">Pays</div><div class="n">Stopped by</div></div>`;
  return `${counts}<div class="tr-list" style="--cols:${QCOLS}">${head}${rows}</div>`;
}

export const DESK_CSS = `
.td-row .pn-t small{display:block}
.td-bp{color:var(--muted,#9aa);font-size:11px}
.td-did{color:var(--pos,#7c6);font-size:11px}
.td-st{display:inline-flex;align-items:center;gap:3px;font-size:11px;white-space:nowrap}
.td-st.tn-pos{color:var(--pos,#7c6)}.td-st.tn-neg{color:var(--neg,#e66)}.td-st.tn-warn{color:var(--warn,#eb5)}.td-st.tn-neu{color:var(--muted,#9aa)}
.td-lead{font-size:11px;color:var(--muted,#9aa);margin:2px 0 4px;display:flex;gap:4px;align-items:center}
.td-q{border-top:1px solid var(--line,#334);padding:4px 0}
.td-q1{display:grid;grid-template-columns:var(--cols);align-items:center;gap:4px}
.td-q1 .n{text-align:right}
.td-p{min-width:0;overflow-wrap:anywhere}.td-p .td-at{display:block;color:var(--muted,#9aa);font-size:11px}
.td-sum{display:block;font-size:11px;color:var(--muted,#9aa);line-height:1.35;margin-top:2px}
.td-sum b{color:var(--text,#dde)}
.td-acts{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}
.td-b{display:inline-flex;align-items:center;gap:3px;font-size:11px;padding:2px 6px}
.td-b.sent{opacity:.6}
.td-why{font-size:11px;color:var(--muted,#9aa)}
.td-cts{display:flex;flex-wrap:wrap;gap:8px;margin:2px 0 6px;font-size:11px}
.td-ct{display:inline-flex;align-items:center;gap:3px}
.td-ct.tn-warn{color:var(--warn,#eb5)}.td-ct.tn-neg{color:var(--neg,#e66)}.td-ct.tn-neu{color:var(--muted,#9aa)}
`;
