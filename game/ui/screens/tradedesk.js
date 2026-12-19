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
  thin: { label: 'Too thin', ic: 'info', tone: 'neu', tip: 'It makes a profit, but under the 3% traders need to open a new route' },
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

/** profitOf(q) -> revenue less cost a unit, the traders' own 3% margin not counted as a cost (a new route opens at or above it). */
export const profitOf = (q) => (q?.pay ?? 0) + (q?.parts?.margin ?? 0);
/** costOf(q) -> what a unit costs the traders to land: price at the source, freight, tariffs less subventions, exchange fee. */
export const costOf = (q) => (q?.landed ?? 0) - (q?.parts?.margin ?? 0);
const sgn = (v) => `${v >= 0 ? '+' : '\u2212'}${money(Math.abs(v))}`;

export const statusChip = (st, q = null) => {
  const s = STATUS[st?.key] ?? STATUS.price;
  const label = st?.key === 'blocked' && q?.block ? BLOCK_TEXT[q.block] ?? s.label : st?.key === 'tariff' ? (st.whose === 'mine' ? 'Your tariff' : 'Their tariff') : s.label;
  return `<span class="td-st tn-${s.tone}" title="${esc(s.tip)}">${icon(s.ic, { size: 12 })}${esc(label)}</span>`;
};
const profitHtml = (q) => {
  if (!q) return `<span class="mk-z">${DASH}</span>`;
  const v = profitOf(q);
  return `<span class="num ${v >= 0 ? 'tn-pos' : 'tn-neg'}" title="Profit a unit: revenue less cost. Traders open a new route at ${esc(money(q.parts?.margin ?? 0))} (3%) or more">${v >= 0 ? ARROW.up : ARROW.down} ${esc(money(Math.abs(v)))}</span>`;
};

/**
 * ledgerHtml(q, dir, tables) -> one route as an account a unit, in your money: revenue (the buyer's price), each cost line, the
 * total cost, the profit and the traders' minimum to open it; for a running route the goods a week and the profit a week.
 */
export function ledgerHtml(q, dir, tables) {
  const p = q.parts ?? {}, far = dir === 'imp' ? q.src : q.dst, home = dir === 'imp' ? q.dst : q.src;
  const place = (x) => (q.region && x === far ? regionName(tables, x) : stateName(tables, x));
  const mineD = dir === 'imp' ? p.impDuty ?? 0 : p.expDuty ?? 0, theirD = dir === 'imp' ? p.expDuty ?? 0 : p.impDuty ?? 0;
  const line = (l, v, cls = '') => `<div class="td-l${cls}"><span>${l}</span><b>${esc(v)}</b></div>`;
  const opt = (l, v, sign = '') => (Math.abs(v) > 5e-5 ? line(l, `${sign}${money(Math.abs(v))}`) : '');
  const prof = profitOf(q), min = p.margin ?? 0;
  return gapBarHtml(q) + `<div class="td-led" title="A unit, in your money, at this week's expected prices">`
    + line(`${icon('coin', { size: 12 })}Revenue: sells in ${esc(place(dir === 'imp' ? home : far))}`, money(q.buyer), ' td-rev')
    + line(`Buy in ${esc(place(dir === 'imp' ? far : home))}`, money(p.src ?? 0))
    + opt('Freight', p.freight ?? 0) + opt('Tariff, yours', mineD) + opt('Tariff, theirs', theirD) + opt('Subvention', p.sub ?? 0, '\u2212') + opt('Exchange fee', p.fee ?? 0)
    + line(`${icon('crate', { size: 12 })}Cost`, money(costOf(q)), ' td-cost')
    + line(`${prof >= 0 ? ARROW.up : ARROW.down} Profit`, sgn(prof), ` td-prof ${prof >= 0 ? 'tn-pos' : 'tn-neg'}`)
    + `<small class="td-min">Traders open a new route at ${esc(money(min))} profit or more (3% of the price), and keep a running one while profit stays above 0.</small>`
    + (q.flow > 0.01 ? line(`Carried ${esc(num(q.flow))} a week`, `${sgn(prof * q.flow)} /wk`, ' td-wk') : '')
    + `</div>`;
}

/**
 * tariffFix(st, q, dir, trow, caps, rateOf) -> { level, dir, enough, cut } or null: the mildest cut of your own level on this good that
 * lets the route open (profit at least the traders' minimum; your duty scales with the rate), else No Tariffs (enough false).
 * cut = the duty a unit it removes. null when your level adds no duty or is locked.
 */
export function tariffFix(st, q, dir, trow, caps, rateOf) {
  if (!trow || st.key !== 'tariff') return null;
  const d = dir === 'imp' ? 'import' : 'export', cur = d === 'import' ? trow.imp : trow.exp, lock = d === 'import' ? trow.impLock : trow.expLock;
  if (!(cur > 0) || lock?.locked || !(st.mine > 0)) return null;
  const r0 = rateOf(caps, d, cur).rate;
  if (!(r0 > 0)) return null;
  for (let lv = cur - 1; lv >= 0; lv--) {
    const cut = st.mine * (1 - rateOf(caps, d, lv).rate / r0);
    if (q.pay + cut >= 0) return { level: lv, dir: d, enough: true, cut };
  }
  return { level: 0, dir: d, enough: false, cut: st.mine };
}

/** volOf(row, q) -> goods a week a route carries now, or (not running) at most the row's shortage or surplus a week. */
export const volOf = (row, q) => (q.flow > 0.01 ? q.flow : row?.qty ?? 0);
const wk = (v) => `${v >= 0 ? '+' : '\u2212'}${money(Math.abs(v))}/wk`;

/**
 * leversOf(q, st, ctx) -> [{ kind, ic, label, attrs, tip, effect (HTML), perWeek (£ a week the move gains, profit to your traders;
 * null when it cannot be priced here), side (its cost or catch, text), upTo (perWeek is a ceiling: the route may carry less) }] (pure).
 * The moves on a quote's status: build the carrier where freight is dearest (if yours), cut your tariff to the mildest level that opens
 * the route, seek an agreement against theirs, lift your embargo or cancel your order, build a maker at home when nobody sells cheaper,
 * stop a running import. ctx: { tables, row, dir, trows (good id -> tariffModel row), caps, rateOf, steps, overrides: [{ i, o }], nid, at }.
 */
export function leversOf(q, st, ctx) {
  const { tables, row, dir } = ctx, gid = row.gid, gname = row.name, out = [], prof = profitOf(q), vol = volOf(row, q), upTo = !(q.flow > 0.01);
  const ba = (a, b) => `${esc(a)} <b class="ar">\u2192</b> <b>${esc(b)}</b>`;
  const qty = `${upTo ? 'up to ' : ''}${num(vol)} a week`;
  const add = (o) => out.push({ perWeek: null, side: '', upTo, ...o });
  if ((st.key === 'freight' || st.key === 'waiting') && q.dear) {
    const type = CARRIER[q.dear.mode];
    if (type && q.dear.mine) add({ kind: 'build', ic: 'crane', label: `Build ${typeName(tables, type)}`, attrs: `data-build-direct='${directArgs(type, q.dear.state)}'`,
      tip: `Freight is dearest on the ${q.dear.mode} leg from ${stateName(tables, q.dear.state)}: one more level of ${typeName(tables, type)} there adds carriers and cheapens it`,
      effect: `Freight ${esc(money(q.parts?.freight ?? 0))} a unit now; more carriers in ${esc(stateName(tables, q.dear.state))} lower it once built`, side: 'Hover the button for its cost and build time' });
    else if (type) add({ kind: 'note', effect: `Dearest freight is in ${esc(stateName(tables, q.dear.state))}, not yours` });
  }
  if (st.key === 'tariff' && st.whose === 'mine') {
    const fix = tariffFix(st, q, dir, ctx.trows?.get(gid) ?? ctx.trow, ctx.caps, ctx.rateOf);
    if (fix) {
      const f = fix.cut / st.mine, mineOf = (x) => (dir === 'imp' ? x.parts?.impDuty ?? 0 : x.parts?.expDuty ?? 0);
      const lost = f * (row.quotes ?? []).filter((x) => x.flow > 0.01 && !x.block).reduce((t, x) => t + x.flow * mineOf(x), 0);
      const after = prof + fix.cut, name = ctx.steps?.[fix.level]?.name ?? fix.level;
      add({ kind: 'tariff', ic: 'tax', label: `${fix.dir === 'import' ? 'Import' : 'Export'}: ${name}`, attrs: `data-lvl="${fix.level}" data-good="${esc(gid)}" data-dir="${fix.dir}"`,
        tip: fix.enough ? `Your ${fix.dir} level on ${gname} at ${name}: the mildest cut that opens this route. Applies next week` : 'Even with no tariff of yours this route falls short: their duty or freight still takes the rest',
        effect: `Your tariff ${ba(money(st.mine), money(st.mine - fix.cut))} a unit \u00b7 profit ${ba(sgn(prof), sgn(after))} a unit${fix.enough ? '' : ' (not enough alone)'}`,
        perWeek: fix.enough ? vol * after : null, side: `${lost > 0.005 ? `Tariff income ${wk(-lost)} on routes running now. ` : ''}Locked 13 weeks after the first week`,
        what: `cut your ${fix.dir} tariff on ${gname} to ${name}` });
    }
  }
  if (st.key === 'tariff' && st.whose === 'theirs' && q.partner) {
    const after = prof + 0.3 * st.theirs;
    add({ kind: 'agreement', ic: 'diplomacy', label: 'Seek agreement', attrs: `data-open="diplomacy" data-args='${esc(JSON.stringify({ nation: q.partner }))}'`,
      tip: `${nationName(tables, q.partner)} levies the duty: a trade agreement cuts their tariffs by 30%, a customs union removes them`,
      effect: `Their tariff ${esc(money(st.theirs))} a unit \u00b7 profit ${ba(sgn(prof), sgn(after))} with a trade agreement, ${esc(sgn(prof + st.theirs))} in a customs union`,
      perWeek: after >= (q.parts?.margin ?? 0) ? vol * after : null, side: 'They must accept it (Diplomacy)', what: `a trade agreement with ${nationName(tables, q.partner)}` });
  }
  if (st.key === 'blocked') {
    if (q.block === 'embargo_good' && dir === 'imp') add({ kind: 'lift', ic: 'barred-gate', label: 'Lift embargo', attrs: `data-exc="" data-good="${esc(gid)}"`,
      tip: `Lift your embargo on ${gname}: routes may open again next week`, effect: `${ba('Blocked', 'open')} \u00b7 profit ${esc(sgn(prof))} a unit before your tariff`,
      perWeek: prof >= (q.parts?.margin ?? 0) ? vol * prof : null, side: `Your import tariff on ${gname} applies again; home producers face the imports`, what: `lift the embargo on ${gname}` });
    else {
      const mine = (ctx.overrides ?? []).find(({ o }) => (q.block === 'embargo' && o.kind === 'embargo' && o.target === q.partner && (o.good == null || o.good === gid))
        || (q.block === 'export_ban' && o.kind === 'export_ban' && (o.good == null || o.good === gid)) || (q.block === 'closed_leg' && o.kind === 'close_leg'));
      if (mine) add({ kind: 'cancel', ic: 'cross', label: 'Cancel order', attrs: `data-cancel="${mine.i}"`, tip: `Your ${mine.o.kind.replace('_', ' ')} order stops this route: cancel it`,
        effect: `${ba('Blocked', 'open')} \u00b7 profit ${esc(sgn(prof))} a unit`, perWeek: prof >= (q.parts?.margin ?? 0) ? vol * prof : null,
        side: `What the ${mine.o.kind.replace('_', ' ')} protected is no longer protected`, what: `cancel your ${mine.o.kind.replace('_', ' ')} order` });
      else if (q.partner) add({ kind: 'diplomacy', ic: 'diplomacy', label: 'Diplomacy', attrs: `data-open="diplomacy" data-args='${esc(JSON.stringify({ nation: q.partner }))}'`, tip: `${nationName(tables, q.partner)}'s order stops this route`, effect: `${esc(nationName(tables, q.partner))}'s order stops it` });
    }
  }
  if (st.key === 'price' && dir === 'imp') {
    const m = (row.makers ?? []).find((x) => x.open);
    if (m && ctx.at) add({ kind: 'build', ic: 'crane', label: `Build ${m.name}`, attrs: `data-build-direct='${directArgs(m.type, ctx.at)}'`,
      tip: `Nobody sells ${gname} cheaper than it costs here: make it at home. One level of ${m.name} in ${stateName(tables, ctx.at)}`,
      effect: `Imports would cost ${esc(money(costOf(q)))} against ${esc(money(q.buyer))} here: make it at home instead`, side: 'Hover the button for its cost and build time' });
  }
  if (['running', 'waiting', 'winding'].includes(st.key) && dir === 'imp' && q.partner && q.partner !== ctx.nid) {
    add({ kind: 'stop', ic: 'barred-gate', label: 'Stop', attrs: `data-tov='${esc(JSON.stringify({ kind: 'embargo', target: q.partner, good: gid, weeks: 26 }))}'`,
      tip: `Embargo ${gname} with ${nationName(tables, q.partner)} for 26 weeks: this route and theirs stop`,
      effect: `Imports from ${esc(nationName(tables, q.partner))} ${ba(`${num(q.flow)} a week`, '0')} for 26 weeks`, perWeek: -q.flow * prof,
      side: `${num(q.flow)} a week less ${gname} here; relations with ${nationName(tables, q.partner)} suffer`, upTo: false });
  }
  return out;
}

/** leverHtml(l) -> one lever: its button, its effect before and after, and its weekly money and catch. */
const leverHtml = (l) => (l.kind === 'note' ? `<small class="td-why">${icon('info', { size: 12 })}${l.effect}</small>`
  : `<div class="td-lv"><div class="td-lvb"><button type="button" class="td-b" ${l.attrs} title="${esc(l.tip)}">${icon(l.ic, { size: 13 })}${esc(l.label)}</button>`
    + `${ok(l.perWeek) ? `<b class="td-pw ${l.perWeek >= 0 ? 'tn-pos' : 'tn-neg'}" title="Profit a week to your traders${l.upTo ? ': a ceiling, if the route carries the whole shortage' : ''}">${l.upTo && l.perWeek > 0 ? 'up to ' : ''}${esc(wk(l.perWeek))}</b>` : ''}</div>`
    + `${l.effect ? `<small class="td-eff">${l.effect}</small>` : ''}${l.side ? `<small class="td-side">${icon('warning', { size: 11 })}${esc(l.side)}</small>` : ''}</div>`);

/** actsHtml(q, st, ctx) -> the levers of leversOf as HTML (data-dk / data-qk / data-pay let trade.js note the move and the route's profit then). */
export function actsHtml(q, st, ctx) {
  const ls = leversOf(q, st, ctx), prof = profitOf(q);
  return ls.length ? `<div class="td-acts" data-dk="${esc(`${ctx.dir}:${ctx.row.gid}`)}" data-qk="${esc(quoteKey(q))}" data-pay="${ok(prof) ? prof : ''}">${ls.map(leverHtml).join('')}</div>` : '';
}

/**
 * bestMoves(model, ctx) -> the priced moves across every short and surplus good, most £ a week first (pure): [{ row, q, l }].
 * Only moves that open or widen a route with a known profit (tariff cuts, lifting an embargo, cancelling an order, an agreement).
 */
export function bestMoves(m, ctx, n = 5) {
  const out = [];
  for (const row of [...m.short, ...m.spare]) for (const q of row.quotes ?? []) {
    const st = quoteStatus(q, row.dir);
    for (const l of leversOf(q, st, { ...ctx, row, dir: row.dir, at: row.side?.at })) if (l.perWeek > 0.005 && l.kind !== 'stop') out.push({ row, q, l });
  }
  const seen = new Set();
  return out.sort((a, b) => b.l.perWeek - a.l.perWeek).filter((x) => { const k = `${x.l.kind}:${x.l.attrs}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, n);
}

/** movesHtml(moves, ctx) -> Best moves this week: one line each (what it does, for which good and route), its £ a week, its catch, one button. */
export function movesHtml(moves, ctx) {
  const { tables } = ctx;
  if (!moves.length) return `<p class="pn-empty">${icon('info')}${ctx.loading ? 'Pricing routes\u2026' : 'No tariff, embargo or order of yours stands between a short or surplus good and a route that would pay. Unfold a good below for freight and building moves.'}</p>`;
  return `<div class="td-mv">${moves.map(({ row, q, l }) => {
    const far = row.dir === 'imp' ? q.src : q.dst, where = q.region ? regionName(tables, far) : q.partner === ctx.nid ? stateName(tables, far) : nationName(tables, q.partner);
    return `<div class="td-mvr" data-dk="${esc(`${row.dir}:${row.gid}`)}" data-qk="${esc(quoteKey(q))}" data-pay="${profitOf(q)}"><div class="td-mvt">${icon(`g-${row.gid}`, { size: 22, label: row.name })}`
      + `<span><b>${esc(l.what ?? l.label)}</b><small>${row.dir === 'imp' ? `${esc(row.name)} from ${esc(where)}` : `${esc(row.name)} to ${esc(where)}`}: ${l.effect}</small>${l.side ? `<small class="td-side">${icon('warning', { size: 11 })}${esc(l.side)}</small>` : ''}</span>`
      + `<b class="td-pw tn-pos" title="Profit a week to your traders${l.upTo ? ': a ceiling, if the route carries the whole shortage or surplus' : ''}">${l.upTo ? 'up to ' : ''}${esc(wk(l.perWeek))}</b></div>`
      + `<button type="button" class="td-b" ${l.attrs} title="${esc(l.tip)}">${icon(l.ic, { size: 13 })}${esc(l.label)}</button></div>`;
  }).join('')}</div>`;
}

/**
 * gapBarHtml(q) -> what eats the price gap (buyer's price less the source price): freight, tariffs, fee, and the profit left (green) or the
 * costs beyond the gap past a marker line (the loss), one bar to scale with the amounts under it. Nothing when there is no gap.
 */
export function gapBarHtml(q) {
  const p = q.parts ?? {}, gap = (q.buyer ?? 0) - (p.src ?? 0);
  if (!(gap > 1e-6)) return `<small class="td-min">${icon('scales', { size: 11 })}No price gap: the goods cost ${esc(money(p.src ?? 0))} at the source, the buyer pays ${esc(money(q.buyer))}</small>`;
  const duty = Math.max(0, (p.impDuty ?? 0) + (p.expDuty ?? 0) - (p.sub ?? 0)), prof = profitOf(q);
  const segs = [['freight', p.freight ?? 0, 'Freight'], ['tariff', duty, 'Tariff'], ['fee', p.fee ?? 0, 'Fee'], ...(prof >= 0 ? [['profit', prof, 'Profit']] : [])].filter((s) => s[1] > 1e-6);
  const total = Math.max(gap, gap - prof) || 1;
  return `<div class="td-gap" title="The price gap a unit (${esc(money(gap))}) and what takes it: the bar is the gap${prof < 0 ? ' plus the loss beyond it (red)' : ''}"><div class="td-bar">${segs.map(([k, v, l]) => `<i class="td-s-${k}" style="width:${(100 * v / total).toFixed(1)}%" title="${esc(l)} ${esc(money(v))}"></i>`).join('')}${prof < 0 ? `<b class="td-gapm" style="left:${(100 * gap / total).toFixed(1)}%"></b>` : ''}</div>`
    + `<small>Gap ${esc(money(gap))}: ${segs.map(([k, v, l]) => `<span class="td-k-${k}">${esc(l)} ${esc(money(v))}</span>`).join(' \u00b7 ')}${prof < 0 ? ` \u00b7 <span class="td-k-loss">Loss ${esc(money(-prof))} (beyond the line)</span>` : ''}</small></div>`;
}

const QCOLS = 'minmax(0, 1fr) 50px 50px 60px', LCOLS = 'minmax(0, 1fr) 44px 64px 96px';   // partner lines; good and route lists
export const quoteKey = (q) => `${q?.src}>${q?.dst}`;

/**
 * quotesHtml(row, ctx) -> a good's unfolded part: the state quoted, then one line per partner (lead first): partner with its status under
 * it, revenue, cost and profit a unit; a line unfolds (the lead already is) to its account and the levers with their before and after.
 */
export function quotesHtml(row, ctx) {
  const { tables, opened = new Set() } = ctx, dir = row.dir;
  if (!row.side) return `<p class="pn-empty">${icon('timer')}Pricing routes\u2026</p>`;
  if (!row.quotes.length) return `<p class="pn-empty">${icon('info')}No route reaches ${dir === 'imp' ? 'here' : 'a buyer'}: no road, river, rail or port links it.</p>`;
  const lead = `<div class="td-lead">${icon('state', { size: 13 })}${dir === 'imp' ? `Into ${esc(stateName(tables, row.side.at))}, your state that uses most beyond its own output` : `Out of ${esc(stateName(tables, row.side.at))}, your state with most to spare`}</div>`;
  const head = `<div class="td-qh"><span>${dir === 'imp' ? 'Seller' : 'Buyer'}</span><span class="n" title="The buyer's price a unit">Revenue</span><span class="n" title="Price at the source, freight, tariffs and fee a unit">Cost</span><span class="n" title="Revenue less cost a unit">Profit</span></div>`;
  const shown = row.best ? [row.best, ...row.quotes.filter((q) => q !== row.best)] : row.quotes;   // the row's lead first, then best paying
  const qs = shown.slice(0, QUOTES_SHOWN).map((q, i) => {
    const st = quoteStatus(q, dir), fk = `q:${dir}:${row.gid}:${quoteKey(q)}`, open = i === 0 ? !opened.has(`${fk}:shut`) : opened.has(fk);
    return `<div class="td-q${open ? ' open' : ''}" data-qf="${esc(i === 0 ? `${fk}:shut` : fk)}"><div class="td-q1" title="Click for the account and what you can do"><span class="td-p"><b class="pn-chev"></b>${partnerHtml(q, tables, dir, ctx.nid)}${statusChip(st, q)}</span>`
      + `<span class="n num">${esc(money(q.buyer))}</span><span class="n num">${esc(money(costOf(q)))}</span><span class="n">${profitHtml(q)}</span></div>`
      + (open ? `${ledgerHtml(q, dir, tables)}${actsHtml(q, st, { ...ctx, row, dir, at: row.side.at })}` : '') + '</div>';
  }).join('');
  return lead + `<div class="td-qs" style="--cols:${QCOLS}">${head}${qs}</div>`;
}

/** acted(a, now) -> the last lever pulled on this row from here, with the route's profit a unit before it and now. */
const acted = (a, now) => (a ? `<small class="td-did" title="Your last action on this good from here (it applies when the next week runs): the route's profit a unit before it, and now">${icon('check', { size: 12 })}${esc(a.what)} (wk ${esc(num(a.week, 0))})${ok(a.pay) && ok(now) ? ` \u00b7 profit before ${esc(sgn(a.pay))}, now <b>${esc(sgn(now))}</b>` : ''}</small>` : '');

/** deskListHtml(rows, kind, ctx) -> the Short or Surplus list: good (best partner under it), units a week, best route's pay, its status. */
export function deskListHtml(rows, kind, ctx) {
  const { tables, opened = new Set(), done = new Map() } = ctx;
  if (!rows.length) return `<p class="pn-empty">${icon('check')}${kind === 'imp' ? 'No good is short in your states.' : 'No good is in surplus in your states.'}</p>`;
  const head = `<div class="pn-hd"><div title="Click a row for every partner">Good</div><div class="n" title="${kind === 'imp' ? 'Buy orders over sell orders in your states, or orders left unfilled, a week' : 'Sell orders over buy orders in your states, a week'}">${kind === 'imp' ? 'Short' : 'Surplus'}</div><div class="n" title="Profit a unit on the best route: revenue less cost">Profit</div><div class="n" title="What the best route is doing, or what stops it">Route</div></div>`;
  const body = rows.map((r) => {
    const key = `${kind}:${r.gid}`, open = opened.has(key), b = r.best, did = done.get(key);
    const sub = b ? `<small class="td-bp">${kind === 'imp' ? `${ARROW.down} from` : `${ARROW.up} to`} ${b.region ? esc(regionName(tables, kind === 'imp' ? b.src : b.dst)) : b.partner === ctx.nid ? 'your other states' : esc(nationName(tables, b.partner))}</small>` : '';
    return `<div class="pn-row td-row${open ? ' open' : ''}" data-key="${esc(key)}" data-fold="${esc(key)}"><div class="pn-r1">`
      + `<div class="pn-nm"><b class="pn-chev"></b>${icon(`g-${r.gid}`, { size: 24, label: r.name })}<span class="pn-t">${goodLink(r.gid, r.name)}${sub}${acted(did, did ? profitOf(r.quotes.find((q) => quoteKey(q) === did.qk) ?? b) : null)}</span></div>`
      + `<div class="n"><span class="num">${r.short && kind === 'imp' ? `${icon('warning', { size: 11, label: 'rationed' })}` : ''}${esc(num(r.qty))}</span></div><div class="n">${profitHtml(b)}</div><div class="n">${r.st ? statusChip(r.st, b) : `<span class="mk-z">${ctx.loading ? '\u2026' : DASH}</span>`}</div></div>`
      + `<div class="pn-det">${open ? quotesHtml(r, ctx) : ''}</div></div>`;
  }).join('');
  return `<div class="tr-list" style="--cols:${LCOLS}">${head}${body}</div>`;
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
      + `<div class="n"><span class="num tn-pos" title="Buyer's price less the source price, a unit, before any cost">${esc(money(x.st.gap))}</span></div><div class="n">${profitHtml(q)}</div><div class="n">${statusChip(x.st, q)}</div></div>`
      + `<div class="pn-det">${open ? `${ledgerHtml(q, x.dir, tables)}${actsHtml(q, x.st, { ...ctx, row: x.row, dir: x.dir, at: x.row.side?.at })}` : ''}</div></div>`;
  }).join('');
  const head = `<div class="pn-hd"><div>Route</div><div class="n" title="Price gap a unit, before costs">Gap</div><div class="n" title="Revenue less cost a unit">Profit</div><div class="n">Stopped by</div></div>`;
  return `${counts}<div class="tr-list" style="--cols:${LCOLS}">${head}${rows}</div>`;
}

export const DESK_CSS = `
.td-row .pn-t small{display:block}
.td-bp{color:var(--muted,#9aa);font-size:11px}
.td-did{color:var(--pos,#7c6);font-size:11px}
.td-st{display:inline-flex;align-items:center;gap:3px;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.td-st.tn-pos{color:var(--pos,#7c6)}.td-st.tn-neg{color:var(--neg,#e66)}.td-st.tn-warn{color:var(--warn,#eb5)}.td-st.tn-neu{color:var(--muted,#9aa)}
.td-lead{font-size:11px;color:var(--muted,#9aa);margin:2px 0 4px;display:flex;gap:4px;align-items:center}
.td-q{border-top:1px solid var(--line,#334);padding:4px 0}
.td-q1 .n{text-align:right}
.td-p{min-width:0;overflow-wrap:anywhere}.td-p .td-at{display:block;color:var(--muted,#9aa);font-size:11px}
.td-acts{display:flex;flex-direction:column;gap:5px;margin:4px 0 2px 14px}
.td-qs .td-qh,.td-q1{display:grid;grid-template-columns:var(--cols);align-items:center;gap:4px}
.td-qh{font-size:11px;color:var(--muted,#9aa)}.td-qh .n{text-align:right}
.td-q1{cursor:pointer}.td-p .td-st{display:flex}
.td-q:not(.open) .pn-chev::before{content:'\\203a'}.td-q.open .pn-chev::before{content:'\\2304'}
.td-led{margin:4px 0 2px 14px;font-size:12px}
.td-l{display:flex;justify-content:space-between;gap:8px;padding:1px 0}.td-l b{font-variant-numeric:tabular-nums}
.td-rev{border-bottom:1px solid var(--line,#334)}.td-cost{border-top:1px solid var(--line,#334);font-weight:600}
.td-prof{font-weight:700}.td-prof.tn-pos{color:var(--pos,#7c6)}.td-prof.tn-neg{color:var(--neg,#e66)}
.td-min{display:block;font-size:10.5px;color:var(--muted,#9aa)}.td-wk{color:var(--text,#dde)}
.td-lv{display:flex;flex-direction:column;gap:1px}.td-eff{font-size:11px;color:var(--muted,#9aa)}.td-eff b{color:var(--text,#dde)}

.td-b{display:inline-flex;align-items:center;gap:3px;font-size:11px;padding:2px 6px}
.td-b.sent{opacity:.6}
.td-why{font-size:11px;color:var(--muted,#9aa)}
.td-cts{display:flex;flex-wrap:wrap;gap:8px;margin:2px 0 6px;font-size:11px}
.td-ct{display:inline-flex;align-items:center;gap:3px}
.td-ct.tn-warn{color:var(--warn,#eb5)}.td-ct.tn-neg{color:var(--neg,#e66)}.td-ct.tn-neu{color:var(--muted,#9aa)}
.td-lvb{display:flex;align-items:center;gap:8px}.td-pw{font-size:12px;white-space:nowrap}.td-pw.tn-pos{color:var(--pos,#7c6)}.td-pw.tn-neg{color:var(--neg,#e66)}
.td-side{display:block;font-size:11px;color:var(--warn,#eb5)}
.td-mv{display:flex;flex-direction:column;gap:6px}.td-mvr{border-bottom:1px solid var(--line,#334);padding:3px 0 5px}
.td-mvt{display:grid;grid-template-columns:24px minmax(0,1fr) auto;gap:6px;align-items:start}.td-mvt small{display:block;font-size:11px;color:var(--muted,#9aa)}.td-mvt small b{color:var(--text,#dde)}
.td-mvr>.td-b{margin:3px 0 0 30px}
.td-gap{margin:4px 0 2px 14px}.td-gap small{font-size:11px;color:var(--muted,#9aa)}
.td-bar{position:relative;display:flex;height:9px;border-radius:2px;overflow:visible;background:var(--line,#334);margin-bottom:2px}
.td-bar i{display:block;height:100%}.td-gapm{position:absolute;top:-3px;bottom:-3px;width:2px;background:var(--text,#dde)}
.td-s-freight{background:#5b8fd6}.td-s-tariff{background:#d9a441}.td-s-fee{background:#7b8087}.td-s-profit{background:#6fbf5a}.td-s-loss{background:repeating-linear-gradient(45deg,#d65b5b 0 3px,#8a3434 3px 6px)}
.td-k-freight{color:#7aa7e6}.td-k-tariff{color:#e2b45a}.td-k-profit{color:#7c6}.td-k-loss{color:#e66}
`;
