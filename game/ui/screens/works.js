// Construction queue in Victoria 3's form (its gui/construction_queue.gui): header with the time the queue takes, what
// construction costs this week, points used / made, a Government / Private funding filter with Clear queue, then one numbered
// 40px row per project: building icon, a progress bar carrying "Building in State", points a week and weeks left, and move up /
// move down / cancel on government rows (state_build_move / state_build_cancel). Reads worksQueue (worker/works-queue.js) weekly.
import { esc } from '../kit/html.js';
import { num, pct, money, dateText } from '../kit/fmt.js';
import { icon } from '../kit/icons.js';
import { goodName, stateName, typeName } from '../kit/pricetip.js';
import { buildingIcon } from './goodcard.js';
import { siteCancelButton, cancelSite } from '../kit/sitecancel.js';
import { openBuildingAt } from '../kit/buildlink.js';
import { directArgs } from '../kit/directbuild.js';
import { pendingPause, pendingAutoPause, pauseState } from './conbar.js';
import { morph } from './morph.js';
import { pmsOf } from './bmodel.js';
import { registerTip } from '../kit/tooltip.js';
import { histChart } from '../kit/histchart.js';
import { BUILDING_ART } from '../kit/building-art.js';

export const id = 'works';

const open = (name, screen, args = {}) =>
  `<button type="button" class="lnk" data-open="${screen}" data-args="${esc(JSON.stringify(args))}">${esc(name)}</button>`;

const p1 = (x) => (Math.round(x * 10) / 10).toLocaleString();

/** effTitle(tables, e) -> the efficiency tile's hover text: what the sector could make, what it makes, and what cuts it. */
function effTitle(tables, e) {
  const L = [`Construction points this week: ${p1(e.made)} of ${p1(e.full)} a week (${pct(e.full > 0 ? e.made / e.full : 1)})`,
    `${num(e.levels)} construction sector level${e.levels === 1 ? '' : 's'} across the nation; points go to every project in the nation, top of the queue first.`];
  if (e.run < 0.995) L.push(`Staffing and open levels: ${pct(e.run)} (unfilled jobs make fewer points).`);
  if (e.input < 0.995) L.push(`Input throughput: ${pct(e.input)}. A level works only as far as its scarcest input arrives (never under 50%):`);
  for (const x of e.shorts) L.push(`   ${goodName(tables, x.good)}: ${pct(x.fill)} delivered`);
  L.push(`Used by projects: ${p1(e.used)} a week. Paid construction points advance projects at the end of Day 7.`);
  if (!e.dry) L.push('Spare points: more projects could build at full pace.');
  else L.push('All points are used: build construction sector levels, or fix its inputs, to build faster.');
  return L.join('\n');
}

/** effLine(tables, e) -> a warning under the tiles while short inputs cut the nation's construction points. */
function effLine(tables, e) {
  if (!e || !(e.full > 0) || !e.shorts.length) return '';
  const lost = e.full * e.run * (1 - e.input);
  const names = e.shorts.slice(0, 3).map((x) => `${goodName(tables, x.good)} ${pct(x.fill)}`).join(', ');
  return `<p class="wk-eff" title="${esc(effTitle(tables, e))}">${icon('warning', { size: 13 })}Construction at ${pct(e.made / e.full)}: short of ${esc(names)} delivered, so the nation makes ${p1(lost)} fewer points a week for the whole queue.</p>`;
}

/** sectorsHtml(tables, e, isOpen) -> Victoria 3's construction sector breakdown under the points: a toggle line, then one row
 *  per state with a sector (levels, points made of full, its method plates, short inputs). A row opens that state's sector,
 *  where its methods switch (technique: the frame; power: site power) with their cost per point compared. */
export function sectorsHtml(tables, e, isOpen, q = null) {
  const rows = e?.sectors ?? [];
  // government levels of the sector under construction or queued in each state: the row shows what its + button added
  const ordered = (st) => (q?.sites ?? []).filter((x) => x.public && x.type === 'construction' && x.state === st).reduce((a, x) => a + (x.size ?? 1), 0)
    + (q?.queue ?? []).filter((x) => x.type === 'construction' && x.state === st).reduce((a, x) => a + (x.size ?? 1), 0);
  if (!rows.length) return '';
  const head = `<button type="button" class="wk-sec-t" data-wsec aria-expanded="${isOpen ? 'true' : 'false'}" title="${isOpen ? 'Hide' : 'Show'} the construction sector in each state: its levels, points and production methods">`
    + `${icon('crane', { size: 14 })}<span>Construction sectors in <b>${num(rows.length)}</b> state${rows.length === 1 ? '' : 's'}</span>${icon(isOpen ? 'up-arrow' : 'down-arrow', { size: 12 })}</button>`;
  if (!isOpen) return `<div class="wk-sec">${head}</div>`;
  const li = rows.map((r) => {
    const pms = pmsOf(tables, 'construction', r.method), to = r.to ? pmsOf(tables, 'construction', r.to) : [];
    const plates = pms.map((m) => `<span class="wk-pm" title="${esc(`${m.label}: ${m.name}. Click to open this sector and switch methods.`)}">${icon(m.icon, { size: 20, label: m.name })}<small>${esc(m.name)}</small></span>`).join('');
    const sw = to.filter((m, i) => m.id !== pms[i]?.id).map((m) => m.name);
    const short = r.shorts.map((x) => `${goodName(tables, x.good)} ${pct(x.fill)}`).join(', ');
    const tip = `${stateName(tables, r.state)}: ${num(r.levels)} level${r.levels === 1 ? '' : 's'}, ${p1(r.made)} of ${p1(r.full)} construction points a week.`
      + (short ? `\nShort of ${short} delivered.` : '') + (sw.length ? `\nSwitching to ${sw.join(', ')}: ${pct(r.got)} of the equipment in; it keeps its old methods until then.` : '')
      + '\nClick to open this construction sector: switch its methods and compare their cost per point.';
    const add = ordered(r.state), nm = stateName(tables, r.state);
    return `<li class="wk-sl"><button type="button" class="wk-sr" data-at-type="construction" data-at-state="${esc(r.state)}" title="${esc(tip)}">`
      + `<span class="wk-sn">${esc(nm)}<small>${num(r.levels)} level${r.levels === 1 ? '' : 's'}${add > 0 ? ` <b class="wk-sq">+${num(add)} building</b>` : ''}</small></span>`
      + `<span class="wk-sp2"><b>${p1(r.made)}</b><small>of ${p1(r.full)} a week</small></span>`
      + `<span class="wk-pms">${plates}</span>`
      + (short || sw.length ? `<span class="wk-sx">${short ? `${icon('warning', { size: 12 })}short of ${esc(short)}` : ''}${sw.length ? `${short ? ' · ' : ''}${icon('wrench', { size: 12 })}switching to ${esc(sw.join(', '))}, ${pct(r.got)} in` : ''}</span>` : '')
      + '</button>'
      + `<button type="button" class="wk-sadd" data-build-direct="${directArgs('construction', r.state, 1, true)}" title="${esc(`Build one construction sector level in ${nm}, first in the queue${add > 0 ? ` (${num(add)} already building or queued here)` : ''}`)}" aria-label="${esc(`Build one construction sector level in ${nm}`)}">${icon('crane', { size: 14 })}+1</button></li>`;
  });
  return `<div class="wk-sec">${head}<ul>${li.join('')}</ul></div>`;
}

/** barTitle(tables, s, e) -> a project bar's hover text: points this week against its full pace, why, and what would help. */
function barTitle(tables, s, e) {
  const c = s.cp;
  if (!c) return '';
  const L = [`This week: ${p1(c.got)} of ${p1(c.rate)} construction points (full pace).`];
  if (s.paceWeeks) L.push(`${p1(s.left)} points left. Estimated from ${p1(s.pace)} points per week over ${s.paceWeeks === 1 ? 'one week' : 'the last ' + s.paceWeeks + ' weeks'}.`);
  if (s.to == null && s.size > 1) L.push(`${num(s.size)} levels to build, each on its own: ${num(s.active ?? 0)} got points this week (${p1(s.got ?? 0)} in all), the rest wait their turn. `
    + (s.allWeeks != null ? `All of them: about ${num(s.allWeeks)} weeks at the recent pace.` : 'None got points this week.'));
  const shorts = (s.shortages ?? []).map((g) => goodName(tables, g));
  if (s.waiting) {
    L.push(s.public ? `Waiting: the government's share of the nation's points went to the projects above it (${p1(c.ahead)} this week).`
      : `Waiting: the private share of the nation's points went to the projects above it (${p1(c.ahead)} this week).`);
    if (shorts.length) L.push(`Its own materials are also short here: ${shorts.join(', ')}.`);
    L.push(s.public ? 'To start it sooner: move it up the queue, or build construction sector levels.' : 'Private projects share the same points: more construction sector levels help them too.');
    return L.join('\n');
  }
  const needs = (s.needs ?? []).map((g) => goodName(tables, g));
  if (shorts.length || needs.length) L.push(`Waiting for its own materials: ${(shorts.length ? shorts : needs).join(', ')}. Work runs at most one week ahead of what has arrived; its points go to the next project meanwhile.`);
  else if (s.stalled) L.push(s.public ? 'This project could not fund all its construction points this week.' : 'Its owners cannot pay for this week\'s points.');
  else if (c.got >= c.rate - 0.05) L.push('Building at full pace.');
  else if (c.got > 0) L.push(c.ahead > 0 ? `Earlier projects used ${p1(c.ahead)} points this week.` : 'Building below full pace.');
  else L.push('It took no points this week although some were left; it starts again next week.');
  if (!shorts.length && !needs.length && c.got < c.rate - 0.05 && !s.stalled) {
    if (e && e.shorts.length) L.push(`The construction sector is short of ${e.shorts.slice(0, 3).map((x) => goodName(tables, x.good)).join(', ')}, so it makes ${pct(e.full > 0 ? e.made / e.full : 1)} of its points.`);
    L.push(s.public ? 'To speed it up: move it up the queue, build construction sector levels, or supply the sector\'s inputs.' : 'Private projects share the same points: more construction sector levels help them too.');
  }
  return L.join('\n');
}

const PAYER = { treasury: 'the treasury (government)', owners: 'its private owners (their cash and loan)', bank: 'the bank that took it over' };

/** costText(s) -> a project's cost for its hover text: the whole of it, what is paid, still to pay, this week, and who pays. */
function costText(s) {
  const c = s.cost;
  if (!c) return '';
  return `Cost: about ${money(c.paid + c.left)} in all. Paid so far: ${money(c.paid)} (construction points and materials).\n`
    + `Still to pay: about ${money(c.left)} at today's prices. This week: ${money(c.week)}. Paid by ${PAYER[c.payer] ?? c.payer}.`;
}

/** goodsTipHtml(tables, q) -> Victoria 3's Goods for Construction hover: the week's total, then government and private
 *  construction each with its total and "£x spent on <good>" (most first), the crew wages the points paid, and the last 52
 *  weeks of the total (worker works-queue goodsFor). The lines of a side add up to its total. */
export function goodsTipHtml(tables, q) {
  const G = q?.goods;
  if (!G) return '<div class="tip wk-gt"><h4>Goods for Construction</h4><p>No data yet: advance one week.</p></div>';
  const neg = (v) => `<b class="wk-neg">${esc(money(-v))}</b>`;
  const side = (name, o) => `<h5>${esc(name)}:</h5><div class="wk-gl">Total: ${neg(o.total)}</div>`
    + (o.total > 0.005 ? '' : '<div class="wk-gl wk-dim">Nothing this week</div>')
    + o.lines.map((x) => `<div class="wk-gl">${neg(x.value)} spent on ${icon(`g-${x.good}`, { size: 18, label: goodName(tables, x.good) })}<span>${esc(goodName(tables, x.good))}</span></div>`).join('')
    + (o.wage > 0.005 ? `<div class="wk-gl">${neg(o.wage)} paid to ${icon('crane', { size: 18 })}<span>construction workers</span></div>` : '');
  const total = G.gov.total + G.priv.total;
  const chart = G.chart ? histChart([{ label: 'Construction Goods', values: G.chart.values }], { fromWeek: G.chart.fromWeek, title: 'Construction Goods', width: 300, height: 90 }) : '';
  return `<div class="tip wk-gt"><h4>Goods for Construction</h4><div class="wk-gl">Total: ${neg(total)}</div><hr>`
    + side('Government Construction', G.gov) + side('Private Construction', G.priv)
    + `<p class="wk-dim">Sites pay for their construction points (the bill of goods and the crew's wages a point costs this week) and for the goods they buy themselves.</p>`
    + `${chart}</div>`;
}

/** sectorHtml(tables, q, view) -> Victoria 3's Construction Sector block: the sector's painting with its levels, its title
 *  (click: the sector in each state), the build button with the levels on order, points used / made, and what construction
 *  paid this week (hover: Goods for Construction). */
function sectorHtml(tables, q, view) {
  const e = q.eff, sp = q.spend ?? { gov: { week: 0 }, priv: { week: 0 } };
  const ordered = (q.sites ?? []).filter((x) => x.public && x.type === 'construction').reduce((a, x) => a + (x.size ?? 1), 0)
    + (q.queue ?? []).filter((x) => x.type === 'construction').reduce((a, x) => a + (x.size ?? 1), 0);
  const cost = sp.gov.week + sp.priv.week;
  return `<section class="wk-sector">
    <button type="button" class="wk-sart" data-wsec title="${esc(`${num(e?.levels ?? 0)} construction sector levels in the nation. Click to show the sector in each state.`)}">${icon(BUILDING_ART.construction ?? 'crane', { size: 68 })}<b>${num(e?.levels ?? 0)}</b></button>
    <div class="wk-sbody">
      <button type="button" class="wk-stitle" data-wsec aria-expanded="${view.secOpen ? 'true' : 'false'}">${icon(view.secOpen ? 'down-arrow' : 'back', { size: 14 })}<span>Construction Sector</span></button>
      <div class="wk-sline">
        <button type="button" class="wk-sbuild" data-build-direct="${directArgs('construction', null, 1, true)}" title="${esc(`Order one construction sector level, first in the queue: more points a week for every project${ordered ? `\n${num(ordered)} level${ordered === 1 ? '' : 's'} already on order` : ''}`)}">${icon('crane', { size: 22 })}${ordered ? `<b>${num(ordered)}</b>` : '<b class="wk-plus">+</b>'}</button>
        <span class="wk-cpv" title="${esc(e ? effTitle(tables, e) : 'Construction points')}">${icon('crane', { size: 18 })}<b>${e ? p1(e.used) : '—'}/${e ? p1(e.made) : '—'}</b></span>
        <span class="wk-cost" data-explain="wkgoods:">${esc(money(-cost))}</span>
      </div>
    </div></section>`;
}

/** investHtml(q) -> Victoria 3's Investment Pool line: the owners' money and its change since last week, and how many private
 *  projects are under way. */
function investHtml(q) {
  const P = q.pool;
  const nPriv = (q.sites ?? []).filter((s) => !s.public).length;
  const ch = P?.change == null ? '' : ` <span class="${P.change < 0 ? 'wk-neg' : 'wk-pos'}">(${P.change < 0 ? '' : '+'}${esc(money(P.change))})</span>`;
  return `<div class="wk-inv"><span title="Investment Pool: the money private owners hold to build with (their cash). Private projects start only with their full cost in hand, from this and their loans.">Investment Pool: <b class="wk-pos">${esc(money(P?.cash ?? 0))}</b>${ch}</span>`
    + `<span title="Private projects under construction">${num(nPriv)} Private</span></div>`;
}

/** msgHtml(tables, q, view) -> the line under the pool (Victoria 3's "... Waiting for funding"): what holds the queue now. */
function msgHtml(tables, q, view) {
  const L = [];
  const { paused, status } = pauseState(q, view.pend?.paused, view.pend?.autoPause);
  if (status) L.push(status);
  const w0 = (q.queue ?? []).find((x) => x.why);
  if (!paused && !q.paused && w0) L.push(`${inState(tables, w0.type, w0.state)} waits: ${esc(WAIT_SHORT[w0.why] ?? 'Queued')}`);
  const waiting = (q.sites ?? []).filter((s) => s.waiting).length;
  if (waiting) L.push(`${num(waiting)} project${waiting === 1 ? '' : 's'} waiting for construction points`);
  const p = q.points;
  if (p && p.queued > 0.05 && (p.weeks == null || p.weeks > 52)) L.push(p.weeks == null ? 'Nothing is being built' : `About ${num(p.weeks)} weeks for the whole queue: build construction sector levels`);
  // One fixed-height line, always present, so messages coming and going never move the queue below it:
  // the first message shows, the rest count as "+n" and every one is in the tooltip.
  const tip = L.map((x) => x.replace(/<[^>]*>/g, '')).join('\n');
  return L.length
    ? `<div class="wk-msg" title="${esc(tip)}"><p>${L[0]}</p>${L.length > 1 ? `<b>+${num(L.length - 1)}</b>` : ''}${pauseHtml(q, view)}</div>`
    : `<div class="wk-msg ok"><p>${(q.sites ?? []).length + (q.queue ?? []).length ? 'Every project has its construction points' : 'Nothing under construction'}</p>${pauseHtml(q, view)}</div>`;
}

/** etaHtml(q) -> the queue header's right text (Victoria 3's estimated construction time): weeks left in the whole queue. */
function etaHtml(q) {
  const p = q.points;
  if (!p || !(p.queued > 0.05)) return '';
  const tip = `Estimated construction time\nEvery project under way or waiting, government and private, still needs ${p1(p.queued)} construction points.\n`
    + `The nation makes ${p1(p.made)} a week, so the whole queue takes ${p.weeks == null ? 'for ever' : 'about ' + num(p.weeks) + ' weeks'} at this pace.`;
  return `<span class="wk-eta${p.weeks == null || p.weeks > 52 ? ' slow' : ''}" title="${esc(tip)}">${icon('timer', { size: 14 })}${p.weeks == null ? '—' : `~${num(p.weeks)} weeks`}</span>`;
}

const ARROW = { up: 'up-arrow', down: 'down-arrow' };
const glyph = (dir) => icon(dir ? ARROW[dir] : 'cross', { size: 14 });
const ctl = (data, k, dir, title, dis) => `<button type="button" class="wk-rb" data-${data}="${k}"${dir ? ` data-dir="${dir}"` : ''} title="${esc(title)}"${dis ? ' disabled' : ''}>${glyph(dir)}</button>`;
const PAGE = 10;   // rows a page (Victoria 3 pages its queues: Previous page, Page n/m, Next page)
const SITE_TIP = 'Already under construction: it keeps its place at the top of the queue.';

/** item(...) -> one Victoria 3 queue row: place, building icon, a progress bar
 *  carrying "Building in State" and its points a week and weeks left, then the controls. */
const item = (n, type, state, tables, f, cls, nameHtml, right, tip, ctls, count = 1) => `<li class="wk-r ${cls}">
    <span class="wk-no">#${num(n)}</span>
    <button type="button" class="wk-ic" data-at-type="${esc(type)}" data-at-state="${esc(state)}" title="Open this building">${icon(buildingIcon(type), { size: 28 })}</button>
    <span class="wk-pb" title="${esc(tip)}"><i style="width:${(f * 100).toFixed(0)}%"></i><span class="wk-nm">${nameHtml}</span>${count > 1 ? `<b class="wk-lv" title="${num(count)} levels, each its own construction">×${num(count)}</b>` : ''}<span class="wk-rt">${right}</span></span>
    <span class="wk-ctl">${ctls}</span></li>`;

const inState = (tables, type, state) => `${esc(typeName(tables, type))} in ${esc(stateName(tables, state))}`;

/** siteRow(tables, s, n, busy, e, paused) -> a project under way: its bar is the level at the front; right side points this week and weeks left. */
function siteRow(tables, s, n, busy, e = null, paused = false) {
  const shorts = (s.shortages ?? []).map(g => goodName(tables, g)), needs = (s.needs ?? []).map(g => goodName(tables, g));
  const stall = !s.waiting && (s.stalled || shorts.length || needs.length);
  const f = s.work == null ? 0 : Math.max(0, Math.min(1, s.work));
  const lv = s.levels ?? s.all ?? s.size;   // a railway's size is track x leg size: it shows its track levels
  const levels = s.to == null && (s.all ?? s.size) > 1 ? ` <small>${s.all > s.size ? `${num(s.all - s.size)} running` : s.size > 1 ? `${num(s.active ?? 0)} building · ${num(s.size - (s.active ?? 0))} waiting` : ''}</small>` : '';
  const m = shorts.length ? shorts : needs;
  const held = paused && s.stalled && !m.length && !s.waiting;
  const right = held ? '<span class="wk-bad">Paused</span>'
    : stall ? `<span class="wk-bad">${icon('warning', { size: 13 })}${m.length ? 'Materials' : 'Stalled'}</span>`
    : s.waiting ? '<span class="wk-dim">Queued</span>'
    : `<span class="wk-al">${icon('crane', { size: 13 })}${p1(s.cp?.got ?? 0)}</span><span class="wk-wl">${s.weeksLeft != null ? `~${num(s.weeksLeft)}w` : '—'}</span>`;
  const tip = (s.to != null ? `${typeName(tables, s.type)} from ${stateName(tables, s.state)} to ${stateName(tables, s.to)}, one stretch of the line (${num(s.track ?? 0, 2)} of a track level, its own construction): ${pct(f)} built\n`
    : `${typeName(tables, s.type)} in ${stateName(tables, s.state)}: ${s.work == null ? '' : pct(f) + (s.size > 1 ? ' of the next level built' : ' built')}\n`)
    + (stall ? (m.length ? `Waiting for materials: ${m.join(', ')}.\n` : 'Work has stopped.\n') : '')
    + `${held ? 'Government payments are paused. See the status above the queue.' : barTitle(tables, s, e)}${s.cost ? '\n\n' + costText(s) : ''}`;
  const cls = `${s.public ? 'gov' : 'priv'}${stall ? ' stall' : s.waiting ? ' wait' : s.cp && s.cp.got < s.cp.rate - 0.05 ? ' slow' : ''}`;
  const ctls = s.public
    ? `${['up', 'down'].map((d) => ctl('qmove-site', 0, d, SITE_TIP, true)).join('')}${siteCancelButton(s, busy, true).replace('<button type="button"', '<button type="button" class="wk-rb"')}`
    : '';
  return item(n, s.type, s.state, tables, f, cls, (s.to != null ? `${esc(typeName(tables, s.type))} ${esc(stateName(tables, s.state))} to ${esc(stateName(tables, s.to))}` : inState(tables, s.type, s.state)) + levels, right, tip, ctls, lv);
}

// why a waiting government project has not started (worker works-queue: statebuild.waitReason)
export const WAIT_SHORT = { paused: 'Paused', share: 'Law share full', private_site: 'Slot taken' };
export const WAIT_WHY = {
  paused: 'Government construction is paused.',
  share: 'Your Economic system law caps the government’s share of construction while private owners are building. It starts when private sites finish or the law changes.',
  private_site: 'A private site under construction in this state uses the last free level for this building. If no room is left when it finishes, this project is dropped.',
};

/** queuedRow(tables, x, k, n, q, busy) -> a government project waiting to start: move up / down, cancel (nothing paid on it yet). */
function queuedRow(tables, x, k, n, q, busy) {
  const name = `${typeName(tables, x.type)} in ${stateName(tables, x.state)}`, why = busy ? 'Order sent: advance one week' : null;
  const tip = `${name} × ${num(x.size)}: queued, place ${num(k + 1)} of ${num((q.queue ?? []).length)} waiting.\n`
    + (x.why ? WAIT_WHY[x.why] ?? '' : 'It starts when construction points and the budget reach it.');
  const n0 = (q.queue ?? []).length;
  const first = busy || k === 0, last = busy || k === n0 - 1;
  const ctls = ctl('qmove', k, 'up', why ?? `Move up in the construction queue: ${name} starts sooner\nAlt-click to move to top`, first)
    + ctl('qmove', k, 'down', why ?? `Move down in the construction queue: ${name} starts later\nAlt-click to move to bottom`, last)
    + ctl('qcancel', k, null, why ?? `Cancel construction of ${name}: nothing has been paid on it yet`, busy);
  return item(n, x.type, x.state, tables, 0, 'gov wait', inState(tables, x.type, x.state),
    `<span class="wk-dim">${esc(x.why ? WAIT_SHORT[x.why] ?? 'Queued' : 'Queued')}</span>`, tip, ctls, x.size);
}

function queueTabs(returns) {
  return '<nav class="wk-tabs">' + [['queue', 'National Queue'], ['returns', 'Returns']].map(([key, name]) =>
    `<button type="button" data-wview="${key}" aria-pressed="${returns === (key === 'returns')}">${name}</button>`).join('') + '</nav>';
}

const returnReason = {
  below_hurdle: 'Below required return', state_return: 'Local return too low', no_staff: 'Too few workers',
  mothballed: 'Idle levels must reopen', low_employment: 'Understaffed and not hiring', limit: 'No room to expand',
  site_limit: 'Construction slots full', owners_cash: 'Insufficient cash and credit', minimum_size: 'Below minimum size',
  forecast: 'Passes initial checks', different_output_method: 'Other production method needed', government_only: 'Government only',
  not_buildable: 'Cannot expand', no_build_cost: 'No construction cost', no_output: 'No output', restricted: 'Restricted location',
  year: 'Not yet available',
};
const rate = v => Number.isFinite(v) ? (100 * v).toFixed(2) + '%' : '—';

function returnsHtml(tables, q, view) {
  const plan = q.returns;
  if (!plan) return '<p class="wk-dim">Loading returns…</p>';
  const picks = plan.ranking.filter(x => x.selected);
  const filter = view.returnFilter ?? 'all';
  const types = [...new Set([...plan.ranking, ...plan.excluded].map(x => x.type))]
    .sort((a, b) => typeName(tables, a).localeCompare(typeName(tables, b)));
  const type = types.includes(view.returnType) ? view.returnType : '';
  const matches = x => !type || x.type === type;
  const goods = filter === 'cap' ? [...new Set([...plan.ranking.flatMap(x => x.goods), ...plan.excluded.map(x => x.good)])]
    .sort((a, b) => goodName(tables, a).localeCompare(goodName(tables, b))) : [];
  const good = goods.includes(view.returnGood) ? view.returnGood : '';
  const rows = plan.ranking.filter(matches).filter(x => filter === 'all' || (filter === 'picked' ? x.selected : good ? x.goods.includes(good) : x.goods.length));
  if (filter === 'cap') for (const x of plan.excluded) if (matches(x) && (!good || x.good === good)) rows.push({ ...x, goods: [x.good] });
  const raw = x => x.cost > 0 ? x.exp / x.cost : null;
  const score = x => (view.byCost ? raw(x) : view.byReturn ? x.ret : x.priority?.score ?? x.ret) ?? -Infinity;
  rows.sort((a, b) => score(b) - score(a));
  const pages = Math.max(1, Math.ceil(rows.length / PAGE)), page = Math.min(pages - 1, view.page?.returns ?? 0);
  const heading = plan.preview ? 'Current estimates' : 'Private investment';
  const note = plan.why ? 'Private construction was disabled.' : plan.preview
    ? 'Local estimates until the next monthly decision. Funding and competing projects can change the result.'
    : picks.length ? 'Numbers reflect each decision. Earlier starts can change later forecasts.' : 'Owners started no projects this month.';
  const sort = (key, label, active) => `<button type="button" data-wsort="${key}" aria-pressed="${active}">${label}${active ? ' ↓' : ''}</button>`;
  const line = x => {
    const name = typeName(tables, x.type), state = stateName(tables, x.state);
    const reason = x.selected ? 'Chosen #' + (picks.indexOf(x) + 1) : x.why.startsWith('locked:') ? 'Requires research' : returnReason[x.why] ?? x.why;
    const cap = x.goods.map(g => goodName(tables, g)).join(', ');
    const ordered = [...(q.sites ?? []), ...(q.queue ?? [])].filter(s => s.type === x.type && s.state === x.state && s.public !== false).reduce((n, s) => n + s.size, 0);
    const pounds = value => '£' + value.toLocaleString('en-GB', { maximumFractionDigits: 2 });
    const tip = x.cost > 0 ? [
      name + ' · ' + state,
      'Expected annual profit ' + pounds(x.exp) + ' ÷ building cost ' + pounds(x.cost) + ' = ' + rate(raw(x)),
      ...(x.funding ? [
        'Available cash ' + pounds(x.funding.available) + ' · owner contribution ' + pounds(x.funding.equity),
        'Loan needed ' + pounds(x.funding.loan) + (x.funding.missing ? ' · no lender has room' : x.funding.loan > 0 ? ' at ' + rate(x.funding.rate) : ' · cash only'),
        ...(x.funding.missing ? [] : ['Required return = borrowing share ' + rate(x.funding.loan / (x.funding.loan + x.funding.equity)) + ' × interest ' + rate(x.funding.rate ?? 0)]),
      ] : []),
      ...(x.funding?.missing ? ['Financing unavailable · returns shown before interest'] : [
      'Required return ' + rate(x.hurdle) + ' · construction ' + (x.T ?? 0).toFixed(2) + ' years',
      'Owner return = ' + rate(raw(x)) + ' ÷ (1 + ' + rate(x.hurdle) + ' × ' + (x.T ?? 0).toFixed(2) + ') = ' + rate(x.ret),
      ]),
      ...(x.priority ? [
        'Private priority ' + x.priority.score.toFixed(1) + ' points',
        'Base 1,000 + profit per worker ' + x.priority.earnings.toFixed(1) + ' + output ' + x.priority.output.toFixed(1),
        'Price adjustment ' + x.priority.price.toFixed(1) + ' · industrial and military demand ' + x.priority.industry.toFixed(1),
        'Shortages ×' + x.priority.shortage + ' · investor preference ×' + (x.priority.variation ?? 1).toFixed(3) + ' ÷ construction cost factor ' + x.priority.divisor.toFixed(3),
      ] : []),
      ...(x.why === 'site_limit' && picks.length ? ['Chosen this round · ' + picks.slice(0, 3).map(p => typeName(tables, p.type) + ' in ' + stateName(tables, p.state)).join(', ')] : []),
      ...(x.prior != null ? ['Before earlier projects ' + rate(x.prior)] : []), reason,
    ].join('\n') : reason;
    return `<div class="wk-invest-row${x.selected ? ' picked' : ''}" title="${esc(tip)}">
      <button type="button" class="wk-invest-name" data-at-type="${esc(x.type)}" data-at-state="${esc(x.state)}">${icon(buildingIcon(x.type), { size: 26 })}<span><b>${esc(name)}</b><small>${esc(state)}</small></span></button>
      <span>${money(x.exp)}<small>${money(x.cost)}</small></span>
      <b>${rate(raw(x))}</b><b>${rate(x.ret)}${x.priority ? '<small>' + num(Math.round(x.priority.score)) + ' pts</small>' : ''}</b>
      ${!x.full && x.leg == null && x.cost > 0 ? `<button type="button" class="wk-sadd" data-build-direct="${directArgs(x.type, x.state)}" aria-label="Order one ${esc(name)} level in ${esc(state)}">${icon('crane', { size: 14 })}+</button>` : '<span></span>'}
      <div class="wk-invest-status"><strong>${x.selected ? '✓ ' : ''}${esc(reason)}</strong>${cap ? `<span>+75% ${esc(cap)}</span>` : ''}${ordered ? `<span>Government orders · ${num(ordered)}</span>` : ''}</div>
    </div>`;
  };
  return `<div class="wk-invest">
    <div class="wk-invest-title">${icon('crane', { size: 20 })}<b>${heading}</b><span>${esc(dateText(plan.date))}</span></div>
    <p>Owners use cash first and borrow the rest. Returns must beat the interest on the borrowed share. Priority ranks eligible projects. ${note}</p>
    <div class="wk-invest-filters">${sort('priority', 'Priority', !view.byCost && !view.byReturn)}${[['all', 'All projects'], ['picked', 'Chosen · ' + picks.length], ['cap', '+75% goods']].map(([key, text]) =>
      `<button type="button" data-wfilter="${key}" aria-pressed="${key === filter}">${text}</button>`).join('')}</div>
    <div class="wk-cap-filter"><select data-wbuilding aria-label="Building type"><option value="">All buildings</option>${types.map(t => `<option value="${esc(t)}"${type === t ? ' selected' : ''}>${esc(typeName(tables, t))}</option>`).join('')}</select>
      ${filter === 'cap' && goods.length ? `<select data-wgood aria-label="Good at the price ceiling"><option value="">All +75% goods</option>${goods.map(g => `<option value="${esc(g)}"${good === g ? ' selected' : ''}>${esc(goodName(tables, g))}</option>`).join('')}</select>
      <span>${picks.length ? 'Chosen · ' + picks.map(p => esc(typeName(tables, p.type)) + ' ' + rate(view.byCost ? raw(p) : p.ret) + (p.priority ? ' (' + num(Math.round(p.priority.score)) + ' pts)' : '')).join(' · ') : ''}</span>` : ''}</div>
    <div class="wk-invest-row wk-invest-head"><span>Building · State</span><span>Profit/yr<small>Build cost</small></span>${sort('cost', 'Profit ÷ cost', !!view.byCost)}${sort('owner', 'Owner return', !!view.byReturn)}<span></span></div>
    ${rows.slice(page * PAGE, (page + 1) * PAGE).map(line).join('') || '<p class="wk-empty">No matching projects</p>'}
    ${pages > 1 ? `<div class="wk-pg"><button data-wpage="${page - 1}" data-ptab="returns" aria-label="Previous page" ${page === 0 ? 'disabled' : ''}>‹</button>Page ${page + 1}/${pages} · ${rows.length} projects<button data-wpage="${page + 1}" data-ptab="returns" aria-label="Next page" ${page + 1 === pages ? 'disabled' : ''}>›</button></div>` : ''}
  </div>`;
}

/** worksHtml(ctx, q, view) -> the whole panel in Victoria 3's form (gui/construction_queue.gui): the National Queue tab; the
 *  Construction Sector block (levels, points used / made, what construction paid this week, hover: Goods for Construction);
 *  the Investment Pool line and what holds the queue; then the Construction Queue: Clear queue, the funding filters
 *  (government / private) and one filter per building type queued, and one numbered row per project with move up / move
 *  down / cancel. q is null until the first reply; view.busy locks the queue buttons; view.tab picks the funding, view.type a
 *  building type. */
export function worksHtml(ctx, q, view = {}) {
  const tables = ctx.tables;
  if (!q) return '<div class="wk"><p class="wk-dim">Loading the construction queue…</p></div>';
  if (view.returns) return `<div class="wk">${queueTabs(true)}${returnsHtml(tables, q, view)}</div>`;
  const sites = q.sites ?? [], waiting = q.queue ?? [];
  const gov = sites.filter(s => s.public), priv = sites.filter(s => !s.public);   // both in the pool's order (works-queue)
  const e = q.eff ?? null, busy = !!view.busy;
  const tab = view.tab ?? (gov.length + waiting.length === 0 && priv.length ? 'priv' : 'gov');   // opens on the side that has projects
  const types = [...new Set((tab === 'gov' ? [...gov, ...waiting] : priv).map((x) => x.type))];
  const type = types.includes(view.type) ? view.type : null;
  const keep = (x) => !type || x.type === type;
  const all = tab === 'gov'   // row builders, so only the page shown is rendered; numbers stay the queue's places
    ? [...gov.map((s, i) => [s, () => siteRow(tables, s, i + 1, busy, e, q.paused)]), ...waiting.map((x, k) => [x, () => queuedRow(tables, x, k, gov.length + k + 1, q, busy)])]
      .filter(([x]) => keep(x)).map(([, f]) => f)
    : priv.map((s, i) => [s, () => siteRow(tables, s, i + 1, false, e)]).filter(([x]) => keep(x)).map(([, f]) => f);
  const pages = Math.max(1, Math.ceil(all.length / PAGE)), page = Math.min(pages - 1, Math.max(0, view.page?.[tab] ?? 0));
  const rows = all.slice(page * PAGE, page * PAGE + PAGE).map((f) => f());
  const pager = pages > 1 ? `<div class="wk-pg">
      <button type="button" data-wpage="${page - 1}" data-ptab="${tab}" title="Previous page"${page === 0 ? ' disabled' : ''}>${icon('back', { size: 13 })}</button>
      <span>Page ${num(page + 1)}/${num(pages)} <small>· ${num(all.length)} projects</small></span>
      <button type="button" data-wpage="${page + 1}" data-ptab="${tab}" title="Next page"${page === pages - 1 ? ' disabled' : ''}><span class="wk-fl">${icon('back', { size: 13 })}</span></button></div>` : '';
  const nGov = [...gov, ...waiting].reduce((a, x) => a + (x.all ?? x.size ?? 1), 0);
  const fund = (k, ic, name, n, tip) => `<button type="button" class="wk-rf${tab === k ? ' on' : ''}" data-wtab="${k}" aria-pressed="${tab === k}" title="${esc(`${name} (${num(n)})\n${tip}`)}">${icon(ic, { size: 24 })}</button>`;
  const clear = tab === 'gov' && waiting.length && !busy
    ? `<button type="button" class="wk-rf wk-clr" data-qclear title="Clear queue: cancel every government construction that has no progress yet (the queued ones). Nothing has been paid on them.">${icon('crane', { size: 24 })}<i>${icon('cross', { size: 30 })}</i></button>`
    : `<button type="button" class="wk-rf wk-clr" disabled title="${esc(busy ? 'Order sent: advance one week' : 'Clear queue: nothing is waiting to start')}">${icon('crane', { size: 24 })}<i>${icon('cross', { size: 30 })}</i></button>`;
  const tfil = types.length > 1 ? `<div class="wk-tf">${types.map((t) => `<button type="button" class="wk-rf${type === t ? ' on' : ''}" data-wtype="${esc(t)}" aria-pressed="${type === t}" title="${esc(type === t ? `Showing only ${typeName(tables, t)}: click to show every project` : `Show only ${typeName(tables, t)}`)}">${icon(buildingIcon(t), { size: 24 })}</button>`).join('')}</div>` : '';
  return `<div class="wk">
    ${queueTabs(false)}
    ${sectorHtml(tables, q, view)}
    ${view.secOpen ? sectorsHtml(tables, e, true, q).replace(/<button type="button" class="wk-sec-t"[\s\S]*?<\/button>/, '') : ''}
    ${investHtml(q)}
    ${msgHtml(tables, q, view)}
    ${effLine(tables, e)}
    <div class="wk-qh"><h3>Construction Queue</h3>${clear}<span class="wk-fund">${fund('gov', 'crown', 'Government', nGov, 'Show government construction: paid by the treasury, can be reprioritized or cancelled')}${fund('priv', 'money', 'Private', priv.length, 'Show private construction: paid by owners and their loans; it cannot be cancelled or reprioritized')}</span></div>
    ${tfil}
    <div class="wk-filt">${icon('back', { size: 14 })}<span>Filters</span><b>${tab === 'gov' ? 'Government' : 'Private'}${type ? ` · ${esc(typeName(tables, type))}` : ''}</b>${etaHtml(q)}</div>
    ${tab === 'priv' ? banHtml(q, view) : ''}
    ${rows.length ? `<ol class="wk-q">${rows.join('')}</ol>${pager}` : `<p class="wk-empty">${tab === 'gov' ? 'No government construction queued' : 'Nothing is under construction by private owners'}</p>`}
    <p class="wk-dim">${busy ? `${icon('timer', { size: 12 })}Queue order sent: it takes effect when the next week runs. ` : ''}${tab === 'gov'
      ? 'Construction points go to projects from the top, each at full pace, until they run out; your Economic system law sets the government’s share and either side’s unused points go to the other. Alt-click an arrow to move to the top or bottom.'
      : 'Private owners choose what to build by expected profit and pay from their cash and loans; their projects share the nation’s construction points.'}</p>
    <div class="wk-foot">${autoHtml(q, view)}${buildHtml(q, view)}<span>${open('Construction budget', 'money', { tab: 'budget' })}
      <button type="button" class="wk-go" data-open="planner">${icon('crane', { size: 14 })}Open Construction</button></span></div></div>`;
}

/** pauseHtml(q, view) -> pause / resume government construction (set_works_pause). */
function pauseHtml(q, view) {
  const { paused, tip: pz } = pauseState(q, view.pend?.paused, view.pend?.autoPause);
  return `<button type="button" class="wk-pz" data-wpause="${paused ? 0 : 1}" title="${esc(pz)}">${icon(paused ? 'play' : 'pause', { size: 14 })}${paused ? 'Resume' : 'Pause'}</button>`;
}

/** autoHtml(q, view) -> the auto-pause at £0 toggle; view.pend shows orders not yet run. */
function autoHtml(q, view) {
  const auto = view.pend?.autoPause ?? !!q.autoPause;
  return `<label class="wk-auto" title="Takes effect next week. Each start and payment checks available cash. Work can resume as soon as cash rises above £0, even within a week. Manual pauses stay in effect. Payments never take the treasury below £0."><input type="checkbox" data-wauto${auto ? ' checked' : ''}> Pause automatically when the treasury reaches £0</label>`;
}

/** buildHtml(q, view) -> the auto-build toggle (set_auto_build): the AI works desk queues government construction. */
function buildHtml(q, view) {
  const on = view.pend?.autoBuild ?? !!q.autoBuild;
  return `<label class="wk-auto" title="Each week, auto-build fills your government's construction share and any unused private points after existing orders. It checks profit, workers and room for each level. It reviews construction sectors and freight every four weeks. It waits when paused or low on cash."><input type="checkbox" data-wbuild${on ? ' checked' : ''}> Auto-build: the works desk queues construction</label>`;
}

/** banHtml(q, view) -> debug toggle: ban private construction in every nation (set_private_ban); sites under way finish. */
function banHtml(q, view) {
  const on = view.pend?.privateBan ?? !!q.privateBan;
  return `<div class="wk-pause wk-dbg${on ? ' on' : ''}"><label title="Debug: private investors start no new construction in any nation while this is on. Sites already under way finish.">`
    + `<input type="checkbox" data-pban${on ? ' checked' : ''}> Debug: ban private construction (all nations)</label>`
    + `${on ? `<span class="wk-warn">${icon('warning', { size: 13 })}Private construction is banned${view.pend && 'privateBan' in view.pend ? ' (from next week)' : ''}.</span>` : ''}</div>`;
}

const CSS = `
.wk { display: grid; gap: 6px; padding: 8px 10px; font-variant-numeric: tabular-nums; min-width: 0 }
.wk h2, .wk h3, .wk p { margin: 0 }
.wk ol, .wk ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px }
.wk-dim { color: var(--dim); font-size: 12px } .wk-warn { display: inline-flex; align-items: center; gap: 4px; color: var(--warn); font-size: 12px }
.wk-neg { color: #e0533f } .wk-pos { color: #7fc35a }
.wk-tabs { display: flex; gap: 4px; border-bottom: 2px solid #8a7440 }
.wk-tabs button[aria-pressed=false] { background: #17222c; color: #b3bdc7; border-color: #52606b }
.wk-invest { min-width:0; font-size:13px; container-type:inline-size }
.wk-invest-title,.wk-invest-filters,.wk-invest-status { display:flex; align-items:center; gap:8px; flex-wrap:wrap }
.wk-invest-title { font: 16px var(--serif, Georgia); color:#ebd3a1; padding:7px 0 }
.wk-invest-title span { margin-left:auto; font:13px var(--sans, sans-serif) }
.wk-invest p { margin:2px 0 10px; color:#c6cbd0; line-height:1.4 }
.wk-cap-filter { display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin:8px 0; color:#a6e7b4; font-size:12px }
.wk-cap-filter select { flex:1 1 145px; min-width:0; max-width:100%; font:13px var(--serif, Georgia); padding:5px 7px; color:#f1e3bd; background:#18232e; border:1px solid #8a7440; border-radius:4px }
.wk-invest-filters button { padding:5px 10px; font-size:13px }
.wk-invest-filters button[aria-pressed=true] { border-color:#c19c56; color:#ffe6aa; background:#493f2d }
.wk-invest-row { display:grid; grid-template-columns:minmax(0,1fr) 17% 19% 19% 35px; text-align:right; align-items:center; gap:3px; padding:6px 4px; border-bottom:1px solid #ffffff1c }
.wk-invest-row:nth-child(even) { background:#0002 }
.wk-invest-row.picked { background:#29473f; box-shadow:inset 3px 0 #90c29c }
.wk-invest-row small { display:block; color:#b4bfcb; font-size:12px }
.wk-invest-head { margin-top:8px; background:#101a24; font-size:12px; color:#bdcddd }
.wk-invest-head span:first-child { text-align:left }
.wk-invest-head button,.wk-invest-name { padding:2px; background:none; border:0; box-shadow:none; color:inherit; font-size:inherit; line-height:1.2; white-space:normal; height:auto; text-align:right }
.wk-invest-head button[aria-pressed=true] { color:#f4ce80 }
.wk-invest-name { text-align:left; display:flex; gap:5px; align-items:center; overflow-wrap:anywhere }
.wk-invest-name span { min-width:0 }
.wk-invest-name:hover,.wk-invest-head button:hover { color:#ffda8d; text-decoration:underline }
.wk-invest-status { grid-column:1/-1; font-size:12px; color:#c6cdd7; padding-left:5px; text-align:left }
.wk-invest-status strong { font-weight:normal }
.picked .wk-invest-status strong { color:#a6e7b4; font-weight:bold }
.wk-invest-status span { color:#efd294 }
.wk-invest .wk-sadd { padding:0; justify-content:center; min-width:0; height:26px }
.wk-invest .wk-pg { padding:8px 0 }
@container (max-width:440px) { .wk-invest-row { font-size:12px; grid-template-columns:minmax(0,1fr) 16% 18% 18% 32px } .wk-invest-name> :first-child { display:none } }
.wk-tabs button { padding: 5px 18px; font: 600 14px var(--serif, Georgia, serif); color: #f1e3bd; background: linear-gradient(180deg, #3d4d5f, #26313d); border: 1px solid #8a7440; border-bottom: 0; border-radius: 8px 8px 0 0 }
.wk-sector { display: grid; grid-template-columns: 72px minmax(0, 1fr); gap: 8px; align-items: center; padding: 8px; background: linear-gradient(180deg, #2c3946, #222c36); border: 1px solid #5a6b7c }
.wk-sart { grid-template: minmax(0, 1fr) / minmax(0, 1fr); position: relative; display: grid; place-items: center; width: 72px; height: 72px; padding: 0; overflow: hidden; background: #111; border: 2px solid #7c6a45; border-radius: 4px; cursor: pointer }
.wk-sart img, .wk-sart svg { width: 100%; height: 100% ; object-fit: cover }
.wk-sart b { position: absolute; left: 4px; bottom: 2px; font: 700 16px var(--serif, Georgia, serif); color: #e8e0cc; text-shadow: 0 0 3px #000, 0 1px 2px #000 }
.wk-sbody { display: grid; gap: 8px; min-width: 0 }
.wk-stitle { display: flex; align-items: center; gap: 8px; width: 100%; padding: 4px 8px; text-align: left; font: 600 16px var(--serif, Georgia, serif); color: #f1e3bd; background: linear-gradient(90deg, #00000055, #00000010); border: 0; border-bottom: 1px solid #ffffff1a }
.wk-stitle > :first-child { color: #c9a75a }
.wk-sline { display: flex; align-items: center; gap: 10px; flex-wrap: wrap }
.wk-sbuild { position: relative; display: grid; place-items: center; width: 36px; height: 36px; padding: 0; background: linear-gradient(180deg, #4a5563, #2c333c); border: 2px solid #7c6a45; border-radius: 4px }
.wk-sbuild b { position: absolute; top: -2px; right: 2px; font-size: 12px; color: #e8e0cc; text-shadow: 0 1px 2px #000 } .wk-sbuild .wk-plus { color: #7fc35a; font-size: 15px }
.wk-cpv { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; font: 600 14px var(--serif, Georgia, serif); color: #f1e3bd; background: #00000045; border-radius: 3px; cursor: help }
.wk-cost { margin-left: auto; padding: 3px 10px; font: 600 14px var(--serif, Georgia, serif); color: #e0533f; background: #00000045; border-radius: 3px; cursor: help }
.wk-inv { display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding: 6px 10px; font: 13px var(--serif, Georgia, serif); color: #e0b25c; background: linear-gradient(180deg, #2d4b55, #233a43) }
.wk-inv b { font-weight: 600 } .wk-inv > span:last-child { color: #f1e3bd; font-weight: 600 }
.wk-msg { display: flex; justify-content: center; align-items: center; gap: 6px; min-height: 28px; box-sizing: border-box; padding: 0 10px; font: 13px var(--serif, Georgia, serif); color: #e8d27a; background: linear-gradient(180deg, #2a3e4a, #22323c) }
.wk-msg p { margin: 0; min-width: 0; white-space: normal; overflow-wrap: anywhere; }
.wk-msg b { flex: none; color: #e8e0cc; font-size: 12px }
.wk-msg.ok { color: #9aa7ad }
.wk-eff { display: flex; align-items: center; gap: 5px; color: var(--warn); font-size: 12px; cursor: help }
.wk-qh { display: flex; align-items: center; gap: 8px; padding: 6px 10px; background: linear-gradient(90deg, #314052, #26313d); border-block: 2px solid #8a7440 }
.wk-qh h3 { font: 600 16px var(--serif, Georgia, serif); color: #e0b25c }
.wk-fund { display: inline-flex; gap: 4px; margin-left: auto }
.wk-tf { display: flex; justify-content: center; gap: 5px; flex-wrap: wrap }
.wk-rf { position: relative; display: grid; place-items: center; width: 34px; height: 34px; padding: 0; border-radius: 50%; background: radial-gradient(circle at 50% 35%, #4b5a6a, #1e2731); border: 2px solid #8a7440; box-shadow: inset 0 0 0 1px #00000080; opacity: .7 }
.wk-rf.on, .wk-rf:hover:not(:disabled) { opacity: 1; border-color: #e0c070 } .wk-rf:disabled { opacity: .35 }
.wk-clr i { position: absolute; inset: 0; display: grid; place-items: center; color: #d23b2b }
.wk-filt { display: flex; align-items: center; gap: 8px; padding: 5px 10px; font: 14px var(--serif, Georgia, serif); color: #9aa3ad; background: linear-gradient(90deg, #2f3640, #262c34) }
.wk-filt > :first-child { color: #c9a75a; transform: scaleX(-1) } .wk-filt b { margin-left: auto; color: #e0b25c; font-weight: 600 }
.wk-eta { display: inline-flex; align-items: center; gap: 4px; font: 13px var(--sans, inherit); color: #cfd6dc; cursor: help } .wk-eta.slow { color: var(--warn) }
.wk-r { display: grid; grid-template-columns: 26px 36px minmax(0, 1fr) auto; align-items: center; gap: 5px; min-height: 40px; padding: 2px 4px; background: #1d242c; border: 1px solid #ffffff0f }
.wk-no { color: #cfd6dc; font: 13px var(--serif, Georgia, serif); text-align: right }
.wk-ic { display: grid; place-items: center; width: 36px; height: 36px; padding: 0; background: linear-gradient(180deg, #4a5563, #2c333c); border: 1px solid #7c6a45; border-radius: 3px; cursor: pointer }
.wk-pb { position: relative; display: flex; align-items: center; gap: 6px; min-height: 32px; padding: 2px 8px 2px 10px; overflow: hidden; background: #151a20; border: 2px solid #3d4a57; border-radius: 6px; cursor: help }
.wk-pb > i { position: absolute; inset: 0 auto 0 0; background: linear-gradient(180deg, #3f8db0, #1f5d7a) }
.wk-r.slow .wk-pb > i { background: linear-gradient(180deg, #9b8a44, #6b5c26) } .wk-r.stall .wk-pb > i { background: linear-gradient(180deg, #a5603a, #70401f) }
.wk-r.wait .wk-pb > i { background: #3f8db040 }
.wk-nm, .wk-rt, .wk-lv { position: relative; text-shadow: 0 1px 2px #000 }
.wk-nm { flex: 1; min-width: 0; white-space: normal; overflow-wrap: anywhere; font: 14px var(--serif, Georgia, serif); color: #f1e3bd } .wk-nm small { color: #cfd6dc; font: 12px var(--sans, inherit) }
.wk-rt { display: inline-flex; align-items: center; gap: 8px; font: 13px var(--serif, Georgia, serif); color: #e8e0cc; white-space: nowrap } .wk-al { display: inline-flex; align-items: center; gap: 4px }
.wk-wl { min-width: 28px; text-align: right } .wk-bad { display: inline-flex; align-items: center; gap: 3px; color: var(--warn) } .wk-r.wait .wk-dim { color: #b8c0c8; font-size: 12px }
.wk-lv { flex: none; color: #e0b25c; font-size: 12px }
.wk-ctl { display: inline-flex; gap: 4px; justify-content: flex-end; min-width: 104px } .wk-ctl:empty { display: none }
.wk-rb { display: grid; place-items: center; width: 32px; height: 32px; padding: 0; border-radius: 50%; color: #e8d27a; background: radial-gradient(circle at 50% 35%, #4b5a6a, #1e2731); border: 2px solid #8a7440 }
.wk-rb[data-qcancel], .wk-rb[data-site-cancel] { color: #e8e0cc } .wk-rb:disabled { opacity: .3 } .wk-rb:hover:not(:disabled) { border-color: #e0c070 }
.wk-pg { display: flex; align-items: center; justify-content: center; gap: 10px; font-size: 12.5px } .wk-pg small { color: var(--dim) }
.wk-pg button { display: grid; place-items: center; width: 28px; height: 26px; padding: 0 } .wk-fl { display: grid; transform: scaleX(-1) }
.wk-empty { padding: 14px; text-align: center; color: var(--dim); background: #00000028; border: 1px dashed var(--line) }
.wk-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: 12px; padding-top: 4px; border-top: 1px solid var(--line) }
.wk-foot > span { display: inline-flex; align-items: center; gap: 10px } .wk-auto { display: inline-flex; align-items: center; gap: 5px; cursor: pointer }
.wk-pz { flex: none; white-space: nowrap }
.wk-pz, .wk-foot button { display: inline-flex; align-items: center; gap: 5px; font-size: 12px }
.wk-pause { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; padding: 6px 8px; border: 1px dashed var(--line); border-radius: 4px; font-size: 12.5px }
.wk-pause.on { border-color: var(--warn) } .wk-pause label { display: inline-flex; align-items: center; gap: 5px; cursor: pointer }
.wk-sec { display: grid; gap: 4px } .wk-sl { display: flex; gap: 4px; align-items: stretch } .wk-sl .wk-sr { flex: 1; min-width: 0 }
.wk-sadd { display: inline-flex; align-items: center; gap: 3px; padding: 0 8px; white-space: nowrap } .wk-sq { color: var(--pos); font-weight: 600 }
.wk-sr { display: grid; grid-template-columns: minmax(0, 1fr) 90px auto; grid-template-areas: "n p m" "x x x"; gap: 2px 8px; align-items: center; width: 100%; text-align: left; padding: 4px 8px }
.wk-sn { grid-area: n; display: grid; min-width: 0 } .wk-sn small, .wk-sp2 small, .wk-pm small { color: var(--dim); font-size: 11px }
.wk-sp2 { grid-area: p; display: grid; justify-items: end } .wk-sp2 b { color: var(--gold-hi) }
.wk-pms { grid-area: m; display: inline-flex; gap: 6px } .wk-pm { display: grid; justify-items: center; max-width: 76px; text-align: center; line-height: 1.1 }
.wk-sx { grid-area: x; display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px; color: var(--warn); font-size: 11.5px }
.wk .lnk { padding: 0; background: none; border: 0; color: var(--info); cursor: pointer; font: inherit } .wk .lnk:hover { text-decoration: underline }
.wk-gt { display: grid; gap: 3px; min-width: 300px; font: 15px var(--sans, inherit); color: #e8e0cc }
.wk-gt h4 { margin: 0; font-size: 17px; color: #e0b25c } .wk-gt h5 { margin: 8px 0 0; font-size: 15px; font-weight: 400; color: #e0b25c }
.wk-gt hr { width: 70%; margin: 6px 0; border: 0; border-top: 1px solid #ffffff22 } .wk-gt p { margin: 6px 0 0; font-size: 11.5px }
.wk-gl { display: flex; align-items: center; gap: 6px; padding-left: 8px } .wk-gt > .wk-gl:nth-of-type(1) { padding-left: 0 }
.wk-gt .hc { margin-top: 8px; padding: 6px; background: #2a2f36; border: 1px solid #ffffff22 }
`;
function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-works')) return;
  const st = document.createElement('style'); st.id = 'css-works'; st.textContent = CSS; document.head.append(st);
}

// ---- the screen
let offPause, root, ctx, view, data, request = 0, snapWeek = null, fetchedWeek;
registerTip('wkgoods', () => (ctx && data ? goodsTipHtml(ctx.tables, data) : null));
// patched in place, not rebuilt: rebuilding every icon each week made the panel flash (morph.js)
function paint() {
  const y = root.scrollTop, paused = pendingPause();
  morph(root, worksHtml(ctx, data, { ...view, pend: { ...view.pend, paused: paused ?? view.pend?.paused, autoPause: pendingAutoPause() ?? view.pend?.autoPause } }));
  root.scrollTop = y;
}

async function refresh() {
  const token = ++request;
  try {
    const next = await ctx.detail('worksQueue', null, { returns: !!view.returns });
    if (token !== request || !root) return;
    data = next; paint();
  } catch (err) {
    if (token === request && root) root.innerHTML = `<p class="wk-dim">Could not load the queue. ${esc(err.message)}</p>`;
  }
}

function queueOrder(kind, k, dir) {
  const x = data?.queue?.[k];
  if (!x || view.busy) return;
  const args = { index: k, state: x.state, type: x.type, ...(dir ? { dir } : {}) };
  const origin = view;
  const send = () => {
    if (!root || view !== origin || view.busy) return;
    view.busy = true;
    ctx.send({ kind, args });
    paint();
  };
  return send();
}
/** clearQueue() -> Victoria 3's Clear queue: cancel every waiting government project, last first so each index still holds. */
function clearQueue() {
  const q = data?.queue ?? [];
  if (!q.length || view.busy) return;
  view.busy = true;
  for (let k = q.length - 1; k >= 0; k--) ctx.send({ kind: 'state_build_cancel', args: { index: k, state: q[k].state, type: q[k].type } });
  paint();
}
function click(e) {
  const section = e.target.closest('[data-wview]');
  if (section) {
    view.returns = section.dataset.wview === 'returns';
    paint(); root.scrollTop = 0;
    if (view.returns) refresh();
    return;
  }
  const filter = e.target.closest('[data-wfilter]'), sort = e.target.closest('[data-wsort]');
  if (filter || sort) {
    if (filter) view.returnFilter = filter.dataset.wfilter;
    if (sort) { view.byCost = sort.dataset.wsort === 'cost'; view.byReturn = sort.dataset.wsort === 'owner'; }
    view.page = { ...view.page, returns: 0 }; paint(); return;
  }
  const at = e.target.closest('[data-at-type]');
  if (at) { openBuildingAt(ctx, at.dataset.atType, at.dataset.atState); return; }
  if (e.target.closest('[data-wsec]')) { view.secOpen = !view.secOpen; paint(); return; }
  const tb = e.target.closest('[data-wtab]');
  if (tb) { view.tab = tb.dataset.wtab; view.type = null; paint(); return; }
  const ty = e.target.closest('[data-wtype]');
  if (ty) { view.type = view.type === ty.dataset.wtype ? null : ty.dataset.wtype; paint(); return; }
  const clr = e.target.closest('[data-qclear]');
  if (clr) { if (!clr.disabled) clearQueue(); return; }
  const pz = e.target.closest('[data-wpause]');
  if (pz) { const paused = pz.dataset.wpause === '1'; view.pend = { ...view.pend, paused }; ctx.send({ kind: 'set_works_pause', args: { paused } }); paint(); return; }
  const mv = e.target.closest('[data-qmove]');
  if (mv) {   // Victoria 3: alt-click moves to the top / bottom
    const dir = !e.altKey ? mv.dataset.dir : { up: 'top', down: 'bottom' }[mv.dataset.dir] ?? mv.dataset.dir;
    if (!mv.disabled) queueOrder('state_build_move', Number(mv.dataset.qmove), dir);
    return;
  }
  const pg = e.target.closest('[data-wpage]');
  if (pg) { if (!pg.disabled) { view.page = { ...view.page, [pg.dataset.ptab]: Number(pg.dataset.wpage) }; paint(); if (view.returns) root.scrollTop = 0; } return; }
  const cancel = e.target.closest('[data-site-cancel]');
  if (cancel && !cancel.disabled) {
    const origin = view;
    cancelSite(cancel, ctx.tables, order => {
      if (!root || view !== origin || view.busy) return;
      view.busy = true;
      ctx.send(order);
      paint();
    });
    return;
  }
  const cx = e.target.closest('[data-qcancel]');
  if (cx) { if (!cx.disabled) queueOrder('state_build_cancel', Number(cx.dataset.qcancel)); }
}
export function mount(target, context) {
  root = target; ctx = context; data = null; view = { busy: false }; fetchedWeek = undefined;
  injectCss();
  offPause = ctx.bus?.on?.('command', c => {
    if (c.kind === 'set_works_pause') paint();
  });
  root.innerHTML = worksHtml(ctx, null, view);
  root.addEventListener('click', click);
  root.addEventListener('change', change);
}
function change(e) {
  if (e.target.matches?.('[data-wgood], [data-wbuilding]')) {
    if (e.target.matches('[data-wbuilding]')) view.returnType = e.target.value;
    else view.returnGood = e.target.value;
    view.page = { ...view.page, returns: 0 }; paint(); return;
  }
  const ban = e.target.closest?.('[data-pban]');
  if (ban) {
    view.pend = { ...view.pend, privateBan: ban.checked };
    ctx.send({ kind: 'set_private_ban', args: { on: ban.checked } });
    paint();
    return;
  }
  const ab = e.target.closest?.('[data-wbuild]');
  if (ab) {
    view.pend = { ...view.pend, autoBuild: ab.checked };
    ctx.send({ kind: 'set_auto_build', args: { on: ab.checked } });
    paint();
    return;
  }
  const cb = e.target.closest?.('[data-wauto]');
  if (!cb) return;
  view.pend = { ...view.pend, autoPause: cb.checked };
  ctx.send({ kind: 'set_works_autopause', args: { on: cb.checked } });
  paint();
}
export function update(snap, context) {
  ctx = context;
  if (snap?.week != null && snap.week !== snapWeek) { snapWeek = snap.week; if (view) { view.busy = false; view.pend = null; } }
  // the queue changes once a week: fetch then, not on every snapshot
  if (snap?.week !== fetchedWeek) { fetchedWeek = snap?.week; refresh(); }
}
export function unmount() { offPause?.(); request++; root?.removeEventListener('click', click); root?.removeEventListener('change', change); root = null; }
