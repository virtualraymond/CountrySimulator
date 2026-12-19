// Construction queue in Victoria 3's form (its gui/construction_queue.gui): header with the time the queue takes, what
// construction costs this week, points used / made, a Government / Private funding filter with Clear queue, then one numbered
// 40px row per project: building icon, a progress bar carrying "Building in State", points a week and weeks left, and move up /
// move down / cancel on government rows (state_build_move / state_build_cancel). Reads worksQueue (worker/works-queue.js) weekly.
import { esc } from '../kit/html.js';
import { num, pct, money } from '../kit/fmt.js';
import { icon } from '../kit/icons.js';
import { goodName, stateName } from '../kit/pricetip.js';
import { buildingIcon } from './goodcard.js';
import { siteCancelButton, cancelSite } from '../kit/sitecancel.js';
import { openBuildingAt } from '../kit/buildlink.js';
import { directArgs } from '../kit/directbuild.js';
import { morph } from './morph.js';
import { pmsOf } from './bmodel.js';

export const id = 'works';

const typeName = (tables, type) => tables?.buildings?.rows?.find(b => b.id === type)?.name ?? type;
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
  L.push(`Used by projects: ${p1(e.used)} a week.`);
  if (!e.dry) L.push('Spare points: more projects could build at full pace.');
  else L.push('All points are used: build construction sector levels, or fix its inputs, to build faster.');
  return L.join('\n');
}

/** effLine(tables, e) -> a warning under the tiles while short inputs cut the nation's construction points. */
function effLine(tables, e) {
  if (!e || !(e.full > 0) || !e.shorts.length) return '';
  const lost = e.full * e.run * (1 - e.input);
  const names = e.shorts.slice(0, 3).map((x) => `${goodName(tables, x.good)} ${pct(x.fill)}`).join(', ');
  return `<p class="wk-eff" title="${esc(effTitle(tables, e))}">${icon('warning', { size: 13 })}Construction at ${pct(e.made / e.full)}: short of ${esc(names)} delivered, −${p1(lost)} points a week for every project in the queue.</p>`;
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
  if (!c) return s.work == null ? '' : pct(s.work) + ' built';
  const L = [`${s.to == null && s.size > 1 ? 'The level at the front is ' : ''}${pct(s.work ?? 0)} built. This week: ${p1(c.got)} of ${p1(c.rate)} construction points (full pace).`];
  if (s.to == null && s.size > 1) L.push(`${num(s.size)} levels to build, each on its own: ${num(s.active ?? 0)} got points this week (${p1(s.got ?? 0)} in all), the rest wait their turn. `
    + (s.allWeeks != null ? `All of them: about ${num(s.allWeeks)} weeks at this week's points.` : 'None got points this week.'));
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
  else if (s.stalled) L.push('Its owners cannot pay for this week\'s points.');
  else if (c.got >= c.rate - 0.05) L.push('Building at full pace.');
  else if (c.got > 0) L.push(`Slowed: the projects above it took ${p1(c.ahead)} points and it got what was left.`);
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

/** poolHtml(q) -> Victoria 3's strip above the queue: what private and government construction pay this week (hover: the rest). */
function poolHtml(q) {
  const sp = q.spend;
  if (!sp) return '';
  const half = (k, name, who, x) => `<span class="wk-pl ${k}" title="${esc(`${name} construction is paid by ${who}.\nThis week: ${money(x.week)}.\nPaid so far on the projects now under way: ${money(x.paid)}.\nStill to pay to finish them, at today's prices: about ${money(x.left)} (${money(x.paid + x.left)} in all).`)}">`
    + `${icon(k === 'gov' ? 'crown' : 'money', { size: 14 })}${esc(name)}: <b>${esc(money(x.week))}</b> <small>this week · ${esc(money(x.left))} to finish</small></span>`;
  return `<div class="wk-pool">${half('priv', 'Private', 'owners and their loans', sp.priv)}${half('gov', 'Government', 'the treasury', sp.gov)}</div>`;
}

/** consHtml(tables, q, view) -> the construction line: points used of points made a week (Victoria 3's used/base), pause, and
 *  the order that adds points: construction sector levels, queued first (a level ordered last would wait behind what it speeds up). */
function consHtml(tables, q, view) {
  const e = q.eff, p = q.points;
  const paused = view.pend?.paused ?? !!q.paused;
  const pz = paused ? 'Resume: waiting projects start again and sites are paid' : 'Pause government construction: no new starts and no payments to government sites (they stall once their cash runs out). Nothing is lost.';
  return `<div class="wk-cons${paused ? ' on' : ''}">
    <span class="wk-cp" title="${esc(e ? effTitle(tables, e) : 'Construction points')}">${icon('crane', { size: 16 })}Construction <b>${e ? p1(e.used) : '—'}</b> / <b>${e ? p1(e.made) : '—'}</b></span>
    <button type="button" data-build-direct="${directArgs('construction', null, 1, true)}" title="Order one construction sector level, first in the queue: more points a week for every project">${icon('crane', { size: 13 })}Build construction sector</button>
    <button type="button" class="wk-pz" data-wpause="${paused ? 0 : 1}" title="${esc(pz)}">${icon(paused ? 'play' : 'pause', { size: 14 })}${paused ? 'Resume' : 'Pause'}</button>
    ${paused ? `<span class="wk-warn">${icon('pause', { size: 13 })}Government construction is paused${view.pend && 'paused' in view.pend ? ' (from next week)' : ''}.</span>` : ''}
    ${p && p.queued > 0.05 && (p.weeks == null || p.weeks > 52) ? `<span class="wk-warn">${icon('warning', { size: 13 })}${p.weeks == null ? 'Nothing is being built' : `About ${num(p.weeks)} weeks for the whole queue`}: build construction sector levels to build faster.</span>` : ''}</div>`;
}

/** etaHtml(q) -> the header's right text (Victoria 3's estimated construction time): weeks left in the whole queue. */
function etaHtml(q) {
  const p = q.points;
  if (!p || !(p.queued > 0.05)) return '';
  const tip = `Estimated construction time\nEvery project under way or waiting, government and private, still needs ${p1(p.queued)} construction points.\n`
    + `The nation makes ${p1(p.made)} a week, so the whole queue takes ${p.weeks == null ? 'for ever' : 'about ' + num(p.weeks) + ' weeks'} at this pace.`;
  return `<span class="wk-eta${p.weeks == null || p.weeks > 52 ? ' slow' : ''}" title="${esc(tip)}">${icon('timer', { size: 14 })}${p.weeks == null ? '—' : `~${num(p.weeks)} weeks`}</span>`;
}

const ARROW = { up: 'up-arrow', down: 'down-arrow', top: 'up-arrow', bottom: 'down-arrow' };
const glyph = (dir) => !dir ? icon('cross', { size: 13 })
  : dir === 'top' || dir === 'bottom' ? `<span class="wk-end ${dir}">${icon(ARROW[dir], { size: 12 })}</span>` : icon(ARROW[dir], { size: 13 });   // arrow to a bar
const ctl = (data, k, dir, title, dis) => `<button type="button" data-${data}="${k}"${dir ? ` data-dir="${dir}"` : ''} title="${esc(title)}"${dis ? ' disabled' : ''}>${glyph(dir)}</button>`;
const PAGE = 10;   // rows a page (Victoria 3 pages its queues: Previous page, Page n/m, Next page)
const PRIV_TIP = 'Private construction\nThis queue item is funded by private owners and cannot be cancelled or reprioritized.';
const SITE_TIP = 'Already under construction: it keeps its place at the top of the queue.';

/** item(...) -> one Victoria 3 queue row: place, building icon, a progress bar
 *  carrying "Building in State" and its points a week and weeks left, then the controls. */
const item = (n, type, state, tables, f, cls, nameHtml, right, tip, ctls, count = 1) => `<li class="wk-r ${cls}">
    <span class="wk-no">#${num(n)}</span>
    <button type="button" class="wk-ic" data-at-type="${esc(type)}" data-at-state="${esc(state)}" title="Open this building">${icon(buildingIcon(type), { size: 28 })}</button>
    <span class="wk-pb" title="${esc(tip)}"><i style="width:${(f * 100).toFixed(0)}%"></i><span class="wk-nm">${nameHtml}</span>${count > 1 ? `<b class="wk-lv" title="${num(count)} levels, each its own construction">×${num(count)}</b>` : ''}<span class="wk-rt">${right}</span></span>
    <span class="wk-ctl">${ctls}</span></li>`;

const inState = (tables, type, state) => `${esc(typeName(tables, type))} in ${esc(stateName(tables, state))}`;

/** siteRow(tables, s, n, busy, e) -> a project under way: its bar is the level at the front; right side points this week and weeks left. */
function siteRow(tables, s, n, busy, e = null) {
  const shorts = (s.shortages ?? []).map(g => goodName(tables, g)), needs = (s.needs ?? []).map(g => goodName(tables, g));
  const stall = !s.waiting && (s.stalled || shorts.length || needs.length);
  const f = s.work == null ? 0 : Math.max(0, Math.min(1, s.work));
  const lv = s.levels ?? s.all ?? s.size;   // a railway's size is track x leg size: it shows its track levels
  const levels = s.to == null && (s.all ?? s.size) > 1 ? ` <small>${s.all > s.size ? `${num(s.all - s.size)} running` : s.size > 1 ? `${num(s.active ?? 0)} building · ${num(s.size - (s.active ?? 0))} waiting` : ''}</small>` : '';
  const m = shorts.length ? shorts : needs;
  const right = stall ? `<span class="wk-bad">${icon('warning', { size: 13 })}${m.length ? 'Materials' : 'Stalled'}</span>`
    : s.waiting ? '<span class="wk-dim">Queued</span>'
    : `<span class="wk-al">${icon('crane', { size: 13 })}${p1(s.cp?.got ?? 0)}</span><span class="wk-wl">${s.weeksLeft != null ? `${num(s.weeksLeft)} wk` : '—'}</span>`;
  const tip = (s.to != null ? `${typeName(tables, s.type)} from ${stateName(tables, s.state)} to ${stateName(tables, s.to)}, one stretch of the line (${num(s.track ?? 0, 2)} of a track level, its own construction): ${pct(f)} built\n`
    : `${typeName(tables, s.type)} in ${stateName(tables, s.state)}: ${s.work == null ? '' : pct(f) + (s.size > 1 ? ' of the next level built' : ' built')}\n`)
    + (stall ? (m.length ? `Waiting for materials: ${m.join(', ')}.\n` : 'Work has stopped.\n') : '')
    + `${barTitle(tables, s, e)}${s.cost ? '\n\n' + costText(s) : ''}`;
  const cls = `${s.public ? 'gov' : 'priv'}${stall ? ' stall' : s.waiting ? ' wait' : s.cp && s.cp.got < s.cp.rate - 0.05 ? ' slow' : ''}`;
  const ctls = s.public
    ? `${['top', 'up', 'down', 'bottom'].map((d) => ctl('qmove-site', 0, d, SITE_TIP, true)).join('')}${siteCancelButton(s, busy, true)}`
    : `<span class="wk-own" title="${esc(PRIV_TIP)}">${icon('money', { size: 18 })}</span>`;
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
  const ctls = ctl('qmove', k, 'top', why ?? `Move to top of the construction queue: ${name} starts next`, first)
    + ctl('qmove', k, 'up', why ?? `Move up in the construction queue: ${name} starts sooner\nAlt-click to move to top`, first)
    + ctl('qmove', k, 'down', why ?? `Move down in the construction queue: ${name} starts later\nAlt-click to move to bottom`, last)
    + ctl('qmove', k, 'bottom', why ?? `Move to bottom of the construction queue: ${name} starts last`, last)
    + ctl('qcancel', k, null, why ?? `Cancel construction of ${name}: nothing has been paid on it yet`, busy);
  return item(n, x.type, x.state, tables, 0, 'gov wait', inState(tables, x.type, x.state),
    `<span class="wk-dim">${esc(x.why ? WAIT_SHORT[x.why] ?? 'Queued' : 'Queued')}</span>`, tip, ctls, x.size);
}

/** worksHtml(ctx, q, view) -> the whole panel, Victoria 3's construction queue: header with the time the queue takes, what
 *  construction costs this week, construction points used / made, the funding filter (government / private) with Clear
 *  queue, one numbered row per project. q is null until the first reply; view.busy locks the queue buttons; view.tab picks the funding. */
export function worksHtml(ctx, q, view = {}) {
  const tables = ctx.tables;
  if (!q) return '<div class="wk"><p class="wk-dim">Loading the construction queue…</p></div>';
  const sites = q.sites ?? [], waiting = q.queue ?? [];
  const gov = sites.filter(s => s.public), priv = sites.filter(s => !s.public);   // both in the pool's order (works-queue)
  const e = q.eff ?? null, busy = !!view.busy;
  const tab = view.tab ?? (gov.length + waiting.length === 0 && priv.length ? 'priv' : 'gov');   // opens on the side that has projects
  const all = tab === 'gov'   // row builders, so only the page shown is rendered
    ? [...gov.map((s, i) => () => siteRow(tables, s, i + 1, busy, e)), ...waiting.map((x, k) => () => queuedRow(tables, x, k, gov.length + k + 1, q, busy))]
    : priv.map((s, i) => () => siteRow(tables, s, i + 1, false, e));
  const pages = Math.max(1, Math.ceil(all.length / PAGE)), page = Math.min(pages - 1, Math.max(0, view.page?.[tab] ?? 0));
  const rows = all.slice(page * PAGE, page * PAGE + PAGE).map((f) => f());
  const pager = pages > 1 ? `<div class="wk-pg">
      <button type="button" data-wpage="${page - 1}" data-ptab="${tab}" title="Previous page"${page === 0 ? ' disabled' : ''}>${icon('back', { size: 13 })}</button>
      <span>Page ${num(page + 1)}/${num(pages)} <small>· ${num(all.length)} projects</small></span>
      <button type="button" data-wpage="${page + 1}" data-ptab="${tab}" title="Next page"${page === pages - 1 ? ' disabled' : ''}><span class="wk-fl">${icon('back', { size: 13 })}</span></button></div>` : '';
  const fund = (k, ic, name, n, tip) => `<button type="button" class="wk-tab${tab === k ? ' on' : ''}" data-wtab="${k}" aria-pressed="${tab === k}" title="${esc(tip)}">${icon(ic, { size: 14 })}${name} (${num(n)})</button>`;
  const clear = tab === 'gov' && waiting.length
    ? `<button type="button" class="wk-clr" data-qclear title="${esc(busy ? 'Order sent: advance one week' : 'Clear queue: cancel every government construction that has no progress yet (the queued ones). Nothing has been paid on them.')}"${busy ? ' disabled' : ''}>${icon('cross', { size: 13 })}Clear queue</button>` : '';
  return `<div class="wk">
    <header class="wk-hd"><h2>${icon('crane', { size: 22 })}Construction Queue</h2>${etaHtml(q)}</header>
    ${poolHtml(q)}
    ${consHtml(tables, q, view)}
    ${effLine(tables, e)}
    ${sectorsHtml(tables, e, !!view.secOpen, q)}
    <div class="wk-fund"><span class="wk-dim">Funding</span>
      ${fund('gov', 'crown', 'Government', [...gov, ...waiting].reduce((a, x) => a + (x.all ?? x.size ?? 1), 0), 'Show only government construction: paid by the treasury, can be reprioritized or cancelled')}
      ${fund('priv', 'money', 'Private', priv.length, 'Show only private construction: paid by owners and their loans, cannot be reprioritized or cancelled')}${clear}</div>
    ${tab === 'priv' ? banHtml(q, view) : ''}
    ${rows.length ? `<ol class="wk-q">${rows.join('')}</ol>${pager}` : `<p class="wk-empty">${tab === 'gov' ? 'No government construction queued' : 'Nothing is under construction by private owners'}</p>`}
    <p class="wk-dim">${busy ? `${icon('timer', { size: 12 })}Queue order sent: it takes effect when the next week runs. ` : ''}${tab === 'gov'
      ? 'Construction points go to projects from the top, each at full pace, until they run out; your Economic system law sets the government’s share and either side’s unused points go to the other. Each level is its own construction and runs as soon as it is built.'
      : 'Private owners choose what to build by expected profit and pay from their cash and loans; their projects share the nation’s construction points.'}</p>
    <div class="wk-foot">${autoHtml(q, view)}<span>${open('Construction budget', 'money', { tab: 'budget' })}
      <button type="button" class="wk-go" data-open="planner">${icon('crane', { size: 14 })}Open Construction</button></span></div></div>`;
}

/** autoHtml(q, view) -> the auto-pause at £0 toggle; view.pend shows orders not yet run. */
function autoHtml(q, view) {
  const auto = view.pend?.autoPause ?? !!q.autoPause;
  return `<label class="wk-auto" title="When the treasury reaches £0, government construction pauses and stays paused until you resume it. Payments never take the treasury below £0."><input type="checkbox" data-wauto${auto ? ' checked' : ''}> Pause automatically when the treasury reaches £0</label>`;
}

/** banHtml(q, view) -> debug toggle: ban private construction in every nation (set_private_ban); sites under way finish. */
function banHtml(q, view) {
  const on = view.pend?.privateBan ?? !!q.privateBan;
  return `<div class="wk-pause wk-dbg${on ? ' on' : ''}"><label title="Debug: private investors start no new construction in any nation while this is on. Sites already under way finish.">`
    + `<input type="checkbox" data-pban${on ? ' checked' : ''}> Debug: ban private construction (all nations)</label>`
    + `${on ? `<span class="wk-warn">${icon('warning', { size: 13 })}Private construction is banned${view.pend && 'privateBan' in view.pend ? ' (from next week)' : ''}.</span>` : ''}</div>`;
}

const CSS = `
.wk { display: grid; gap: 8px; padding: 10px 12px; font-variant-numeric: tabular-nums; min-width: 0 }
.wk h2, .wk p { margin: 0 }
.wk ol, .wk ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px }
.wk-dim { color: var(--dim); font-size: 12px } .wk-warn { display: inline-flex; align-items: center; gap: 4px; color: var(--warn); font-size: 12px; flex-basis: 100% }
.wk-hd { display: flex; align-items: center; gap: 8px; padding: 6px 10px; background: linear-gradient(90deg, #00000070, #00000020); border-bottom: 2px solid var(--gold) }
.wk-hd h2 { display: flex; align-items: center; gap: 8px; flex: 1; color: var(--gold-hi); font-size: 19px }
.wk-eta { display: inline-flex; align-items: center; gap: 4px; font-size: 14px; cursor: help } .wk-eta.slow { color: var(--warn) }
.wk-pool { display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding: 6px 10px; background: #00000030; border-block: 1px solid var(--line); font-size: 12.5px }
.wk-pl { display: inline-flex; align-items: center; gap: 4px; cursor: help } .wk-pl b { color: var(--gold-hi) } .wk-pl small { color: var(--dim) }
.wk-pl.gov > :first-child { color: var(--info) } .wk-pl.priv > :first-child { color: var(--pos) }
.wk-cons { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; padding: 6px 10px; background: #00000028; border: 1px solid var(--line); border-radius: 4px; font-size: 13px }
.wk-cons.on { border-color: var(--warn) }
.wk-cp { display: inline-flex; align-items: center; gap: 5px; flex: 1; cursor: help } .wk-cp b { color: var(--gold-hi) }
.wk-cons button, .wk-fund button, .wk-go { display: inline-flex; align-items: center; gap: 5px; font-size: 12px }
.wk-eff { display: flex; align-items: center; gap: 5px; color: var(--warn); font-size: 12px; cursor: help }
.wk-fund { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding-top: 2px; border-top: 1px solid var(--line) }
.wk-tab { opacity: .6 } .wk-tab.on { opacity: 1; border-color: var(--gold); color: var(--gold-hi) }
.wk-clr { margin-left: auto }
.wk-r { display: grid; grid-template-columns: 22px 30px minmax(0, 1fr) auto; align-items: center; gap: 6px; height: 40px; padding: 0 4px; background: #00000030; border: 1px solid #ffffff12 }
.wk-r.gov { border-left: 3px solid var(--info) } .wk-r.priv { border-left: 3px solid var(--pos) }
.wk-no { color: var(--dim); font-size: 11px; text-align: right }
.wk-ic { display: grid; place-items: center; width: 30px; height: 34px; padding: 0; background: none; border: 0; cursor: pointer }
.wk-pb { position: relative; display: flex; align-items: center; gap: 6px; height: 30px; padding: 0 6px; overflow: hidden; background: #00000066; border: 1px solid #ffffff18; border-radius: 3px; cursor: help }
.wk-pb > i { position: absolute; inset: 0 auto 0 0; background: linear-gradient(180deg, #5f8a4ccc, #3c6030cc) }
.wk-r.slow .wk-pb > i { background: linear-gradient(180deg, #a98b3fcc, #75602acc) } .wk-r.stall .wk-pb > i { background: linear-gradient(180deg, #a5603acc, #70401fcc) }
.wk-r.wait .wk-pb { background: repeating-linear-gradient(45deg, #ffffff0c 0 6px, #00000055 6px 12px) } .wk-r.wait .wk-nm { color: var(--dim) }
.wk-nm, .wk-rt { position: relative; text-shadow: 0 1px 2px #000 }
.wk-nm { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 13.5px } .wk-nm small { color: var(--dim); font-size: 11.5px }
.wk-rt { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; white-space: nowrap } .wk-al { display: inline-flex; align-items: center; gap: 3px }
.wk-wl { min-width: 32px; text-align: right } .wk-bad { display: inline-flex; align-items: center; gap: 3px; color: var(--warn) }
.wk-ctl { display: inline-flex; gap: 1px; justify-content: flex-end } .wk-ctl button { display: grid; place-items: center; width: 22px; height: 28px; padding: 0 }
.wk-end { display: grid; place-items: center; padding: 0 1px } .wk-end.top { border-top: 2px solid currentColor } .wk-end.bottom { border-bottom: 2px solid currentColor }
.wk-pg { display: flex; align-items: center; justify-content: center; gap: 10px; font-size: 12.5px } .wk-pg small { color: var(--dim) }
.wk-pg button { display: grid; place-items: center; width: 28px; height: 26px; padding: 0 } .wk-fl { display: grid; transform: scaleX(-1) }
.wk-own { display: grid; place-items: center; width: 24px; height: 28px; color: var(--pos); cursor: help }
.wk-empty { padding: 14px; text-align: center; color: var(--dim); background: #00000028; border: 1px dashed var(--line) }
.wk-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: 12px }
.wk-foot > span { display: inline-flex; align-items: center; gap: 10px } .wk-auto { display: inline-flex; align-items: center; gap: 5px; cursor: pointer }
.wk-pause { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; padding: 6px 8px; border: 1px dashed var(--line); border-radius: 4px; font-size: 12.5px }
.wk-pause.on { border-color: var(--warn) } .wk-pause label { display: inline-flex; align-items: center; gap: 5px; cursor: pointer }
.wk-sec { display: grid; gap: 4px } .wk-sl { display: flex; gap: 4px; align-items: stretch } .wk-sl .wk-sr { flex: 1; min-width: 0 }
.wk-sadd { display: inline-flex; align-items: center; gap: 3px; padding: 0 8px; white-space: nowrap } .wk-sq { color: var(--pos); font-weight: 600 }
.wk-lv { position: relative; flex: none; color: var(--gold-hi); font-size: 13px; text-shadow: 0 1px 2px #000 }
.wk-sec-t { display: flex; align-items: center; gap: 6px; width: 100%; text-align: left } .wk-sec-t span { flex: 1 } .wk-sec-t b { color: var(--gold-hi) }
.wk-sr { display: grid; grid-template-columns: minmax(0, 1fr) 90px auto; grid-template-areas: "n p m" "x x x"; gap: 2px 8px; align-items: center; width: 100%; text-align: left; padding: 4px 8px }
.wk-sn { grid-area: n; display: grid; min-width: 0 } .wk-sn small, .wk-sp2 small, .wk-pm small { color: var(--dim); font-size: 11px }
.wk-sp2 { grid-area: p; display: grid; justify-items: end } .wk-sp2 b { color: var(--gold-hi) }
.wk-pms { grid-area: m; display: inline-flex; gap: 6px } .wk-pm { display: grid; justify-items: center; max-width: 76px; text-align: center; line-height: 1.1 }
.wk-sx { grid-area: x; display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px; color: var(--warn); font-size: 11.5px }
.wk .lnk { padding: 0; background: none; border: 0; color: var(--info); cursor: pointer; font: inherit } .wk .lnk:hover { text-decoration: underline }
`;
function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-works')) return;
  const st = document.createElement('style'); st.id = 'css-works'; st.textContent = CSS; document.head.append(st);
}

// ---- the screen
let root, ctx, view, data, request = 0, snapWeek = null, fetchedWeek;
// patched in place, not rebuilt: rebuilding every icon each week made the panel flash (morph.js)
function paint() { const y = root.scrollTop; morph(root, worksHtml(ctx, data, view)); root.scrollTop = y; }

async function refresh() {
  const token = ++request;
  try {
    const next = await ctx.detail('worksQueue', null, {});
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
  const at = e.target.closest('[data-at-type]');
  if (at) { openBuildingAt(ctx, at.dataset.atType, at.dataset.atState); return; }
  if (e.target.closest('[data-wsec]')) { view.secOpen = !view.secOpen; paint(); return; }
  const tb = e.target.closest('[data-wtab]');
  if (tb) { view.tab = tb.dataset.wtab; paint(); return; }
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
  if (pg) { if (!pg.disabled) { view.page = { ...view.page, [pg.dataset.ptab]: Number(pg.dataset.wpage) }; paint(); } return; }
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
  root.innerHTML = worksHtml(ctx, null, view);
  root.addEventListener('click', click);
  root.addEventListener('change', change);
}
function change(e) {
  const ban = e.target.closest?.('[data-pban]');
  if (ban) {
    view.pend = { ...view.pend, privateBan: ban.checked };
    ctx.send({ kind: 'set_private_ban', args: { on: ban.checked } });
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
export function unmount() { request++; root?.removeEventListener('click', click); root?.removeEventListener('change', change); root = null; }
