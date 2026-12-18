// Construction queue (Victoria 3's): every project in your states in one place. Government sites under way, then the waiting
// queue (move up / down, cancel: state_build_move / state_build_cancel, as Construction does), then private sites under way.
// Reads the worksQueue detail (worker/works-queue.js), refreshed each week.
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

const bLink = (tables, type, state) =>   // the building of this type in this state: its page, or its "being built" card in the state (kit/buildlink.js)
  `<button type="button" class="lnk" data-at-type="${esc(type)}" data-at-state="${esc(state)}" title="Open this building">${esc(typeName(tables, type))}</button>`;

const tile = (ic, big, label, title) => `<div class="wk-tile" title="${esc(title)}">${icon(ic, { size: 22 })}<b>${big}</b><span>${esc(label)}</span></div>`;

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

/** pointsLine(q) -> points the nation makes a week against the points every project still needs, and the order that closes the
 *  gap: construction sector levels, queued first (a level ordered at the end would wait behind everything it is meant to speed up). */
function pointsLine(q) {
  const p = q.points;
  if (!p || !(p.queued > 0.05)) return '';
  const slow = p.weeks == null || p.weeks > 52;
  const tip = `Every project under way or waiting, government and private, still needs ${p1(p.queued)} construction points in all.\n`
    + `The nation makes ${p1(p.made)} a week, so the whole queue takes ${p.weeks == null ? 'for ever' : 'about ' + num(p.weeks) + ' weeks'} at this pace.\n`
    + 'More construction sector levels make more points a week. The button orders one level in your best state and puts it first in the queue.';
  return `<p class="wk-pts${slow ? ' slow' : ''}" title="${esc(tip)}">${icon(slow ? 'warning' : 'crane', { size: 14 })}<span><b>${p1(p.made)}</b> points made a week · <b>${p1(p.queued)}</b> queued · ${p.weeks == null ? 'nothing is being built' : `about <b>${num(p.weeks)}</b> weeks for the whole queue`}</span>
    <button type="button" data-build-direct="${directArgs('construction', null, 1, true)}" title="Order one construction sector level, first in the queue: more points a week for every project">${icon('crane', { size: 13 })}Build construction sector</button></p>`;
}

/** sectorsHtml(tables, e, isOpen) -> Victoria 3's construction sector breakdown under the points: a toggle line, then one row
 *  per state with a sector (levels, points made of full, its method plates, short inputs). A row opens that state's sector,
 *  where its methods switch (technique: the frame; power: site power) with their cost per point compared. */
export function sectorsHtml(tables, e, isOpen) {
  const rows = e?.sectors ?? [];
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
    return `<li><button type="button" class="wk-sr" data-at-type="construction" data-at-state="${esc(r.state)}" title="${esc(tip)}">`
      + `<span class="wk-sn">${esc(stateName(tables, r.state))}<small>${num(r.levels)} level${r.levels === 1 ? '' : 's'}</small></span>`
      + `<span class="wk-sp2"><b>${p1(r.made)}</b><small>of ${p1(r.full)} a week</small></span>`
      + `<span class="wk-pms">${plates}</span>`
      + (short || sw.length ? `<span class="wk-sx">${short ? `${icon('warning', { size: 12 })}short of ${esc(short)}` : ''}${sw.length ? `${short ? ' · ' : ''}${icon('wrench', { size: 12 })}switching to ${esc(sw.join(', '))}, ${pct(r.got)} in` : ''}</span>` : '')
      + '</button></li>';
  });
  return `<div class="wk-sec">${head}<ul>${li.join('')}</ul></div>`;
}

/** barTitle(tables, s, e) -> a project bar's hover text: points this week against its full pace, why, and what would help. */
function barTitle(tables, s, e) {
  const c = s.cp;
  if (!c) return s.work == null ? '' : pct(s.work) + ' built';
  const L = [`${s.size > 1 ? 'The level at the front is ' : ''}${pct(s.work ?? 0)} built. This week: ${p1(c.got)} of ${p1(c.rate)} construction points (full pace).`];
  if (s.size > 1) L.push(`${num(s.size)} levels to build, each on its own: ${num(s.active ?? 0)} got points this week (${p1(s.got ?? 0)} in all), the rest wait their turn. `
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

/** costLine(s) -> a project's cost: the whole of it (paid + still to pay at today's prices), what is paid, this week, and who pays. */
function costLine(s) {
  const c = s.cost;
  if (!c) return '';
  const total = c.paid + c.left;
  const tip = `Cost of this project: about ${money(total)} in all.\nPaid so far: ${money(c.paid)} (construction points and materials).\n`
    + `Still to pay: about ${money(c.left)} at today's prices (points still to build at their cost, materials not yet delivered).\n`
    + `This week: ${money(c.week)}.\nPaid by ${PAYER[c.payer] ?? c.payer}.`;
  return `<span class="wk-cost" title="${esc(tip)}">${icon('coin', { size: 13 })}<b>${esc(money(total))}</b> cost · ${esc(money(c.paid))} paid · ${esc(money(c.left))} to go`
    + ` · ${esc(money(c.week))} this week<i class="wk-who ${esc(c.payer)}">${c.payer === 'treasury' ? 'Government' : c.payer === 'bank' ? 'Bank' : 'Private'}</i></span>`;
}

/** spendHtml(q) -> who pays for construction: this week, paid so far and still to pay, government and private side by side. */
function spendHtml(q) {
  const sp = q.spend;
  if (!sp) return '';
  const col = (k, name, who, x) => `<div class="wk-sp ${k}" title="${esc(`${name} construction is paid by ${who}. This week: ${money(x.week)}. Paid so far on the projects now under way: ${money(x.paid)}. Still to pay to finish them, at today's prices: about ${money(x.left)}.`)}">
      <h4>${esc(name)} <small>${esc(who)}</small></h4>
      <div><b>${esc(money(x.week))}</b><span>this week</span></div><div><b>${esc(money(x.left))}</b><span>to finish</span></div><div><b>${esc(money(x.paid + x.left))}</b><span>total cost</span></div></div>`;
  return `<div class="wk-spend">${col('gov', 'Government', 'the treasury', sp.gov)}${col('priv', 'Private', 'owners and their loans', sp.priv)}</div>`;
}

/** siteRow(tables, s, busy, e) -> one project under way: icon, building, state, levels, progress bar, time left or stalled. */
function siteRow(tables, s, busy, e = null) {
  const shorts = (s.shortages ?? []).map(g => goodName(tables, g));
  const needs = (s.needs ?? []).map(g => goodName(tables, g));
  const stall = !s.waiting && (s.stalled || shorts.length || needs.length);
  const status = stall
    ? (() => { const m = shorts.length ? shorts : needs; return `<span class="wk-stall" title="${esc(m.length ? 'Waiting for ' + m.join(', ') : 'Work has stopped')}">${icon('warning', { size: 13 })}${m.length ? 'materials: ' + esc(m.slice(0, 2).join(', ')) + (m.length > 2 ? '…' : '') : 'stalled'}</span>`; })()
    : s.waiting ? `<span class="wk-dim" title="Construction points are national and go to the queue from the top; this project gets them once those above it are served">${icon('timer', { size: 13 })}waiting for points</span>`
    : s.weeksLeft != null ? `<span>${icon('timer', { size: 13 })}${num(s.weeksLeft)} wk left</span>` : '<span class="wk-dim">—</span>';
  const f = s.work == null ? 0 : Math.max(0, Math.min(1, s.work));
  return `<li class="wk-r">${icon(buildingIcon(s.type), { size: 24 })}
    <span class="wk-n">${bLink(tables, s.type, s.state)} · ${open(stateName(tables, s.state), 'state', { state: s.state, tab: 'buildings' })} × ${num(s.all ?? s.size)}${s.all > s.size ? ` <span class="wk-dim" title="Levels open one by one: each finished level already runs">${icon('gear-run', { size: 12 })}${num(s.all - s.size)} running</span>` : ''}${s.size > 1 && !(s.all > s.size) ? ` <span class="wk-dim" title="Each level is its own construction and opens when it is built. The bar shows the level at the front.">${icon('crane', { size: 12 })}${num(s.active ?? 0)} building · ${num(s.size - (s.active ?? 0))} waiting</span>` : ''}</span>
    <span class="wk-bar${stall ? ' stall' : s.cp && s.cp.got < s.cp.rate - 0.05 ? ' slow' : ''}" title="${esc(barTitle(tables, s, e))}"><i style="width:${(f * 100).toFixed(0)}%"></i></span>
    <span class="wk-pc" title="${esc(barTitle(tables, s, e))}">${s.work == null ? '—' : pct(f) + (s.size > 1 ? ' next level' : ' built')}</span>${status}
    ${s.cancel ? `<span class="wk-act">${siteCancelButton(s, busy)}</span>` : ''}${costLine(s)}</li>`;
}

// why a waiting government project has not started (worker works-queue: statebuild.waitReason)
const WAIT_SHORT = { paused: 'paused', share: 'law share full', private_site: 'slot taken' };
const WAIT_WHY = {
  paused: 'Government construction is paused.',
  share: 'Your Economic system law caps the government’s share of construction while private owners are building. It starts when private sites finish or the law changes.',
  private_site: 'A private site under construction in this state uses the last free level for this building. If no room is left when it finishes, this project is dropped.',
};

/** worksHtml(ctx, q, view) -> the whole screen. q is null until the first reply; view.busy locks the queue buttons. */
export function worksHtml(ctx, q, view = {}) {
  const tables = ctx.tables;
  if (!q) return '<div class="wk"><p class="wk-dim">Loading the construction queue…</p></div>';
  const sites = q.sites ?? [], waiting = q.queue ?? [];
  const gov = sites.filter(s => s.public), priv = sites.filter(s => !s.public);   // both in the pool's order (works-queue)
  const e = q.eff ?? null;
  const busy = !!view.busy, off = no => (busy || no ? ' disabled' : '');
  const tools = waiting.map((x, k) => {
    const name = `${typeName(tables, x.type)} in ${stateName(tables, x.state)}`, why = busy ? 'Order sent: advance one week' : null;
    return `<li class="wk-r">${icon(buildingIcon(x.type), { size: 24 })}
      <span class="wk-n">${bLink(tables, x.type, x.state)} · ${open(stateName(tables, x.state), 'state', { state: x.state, tab: 'buildings' })} × ${num(x.size)}</span>
      <span class="wk-bar wait"><i style="width:0"></i></span><span class="wk-pc"${x.why ? ` title="${esc(WAIT_WHY[x.why] ?? '')}"` : ''}>${x.why ? esc(WAIT_SHORT[x.why] ?? 'waiting') : 'waiting'}</span>
      <span class="wk-q">${icon('timer', { size: 13 })}place ${num(k + 1)} of ${num(q.maxQueue)}</span>
      <span class="wk-act">
        <button type="button" data-qmove="${k}" data-dir="up" title="${esc(why ?? 'Start sooner: move ' + name + ' up one place')}"${off(k === 0)}>${icon('up-arrow', { size: 13 })}</button>
        <button type="button" data-qmove="${k}" data-dir="down" title="${esc(why ?? 'Start later: move ' + name + ' down one place')}"${off(k === waiting.length - 1)}>${icon('down-arrow', { size: 13 })}</button>
        <button type="button" data-qcancel="${k}" title="${esc(why ?? 'Cancel ' + name + ': nothing has been paid on it yet')}"${off(false)}>${icon('cross', { size: 13 })}</button></span></li>`;
  });
  const list = (rows, empty) => rows.length ? `<ul>${rows.join('')}</ul>` : `<p class="wk-dim">${empty}</p>`;
  return `<div class="wk">
    <h2>${icon('timer', { size: 22 })}Construction queue</h2>
    <div class="wk-tiles">
      ${tile('crane', `${num(gov.length)} <small>+ ${num(priv.length)}</small>`, 'under way', `${gov.length} government and ${priv.length} private projects under way`)}
      ${tile('timer', `${num(waiting.length)} <small>of ${num(q.maxQueue)}</small>`, 'waiting', 'Government projects waiting to start (held by a pause, the law share or a private site)')}
      ${e ? tile('crane', `${p1(e.made)} <small>${pct(e.full > 0 ? e.made / e.full : 1)}</small>`, 'points a week', effTitle(tables, e)) : ''}
    </div>
    ${spendHtml(q)}
    ${pointsLine(q)}
    ${sectorsHtml(tables, e, !!view.secOpen)}
    ${effLine(tables, e)}
    ${pauseHtml(q, view)}
    <p class="wk-line">${open('Open construction budget', 'money', { tab: 'budget' })}
      <button type="button" class="wk-go" data-open="planner">${icon('crane', { size: 14 })}Open Construction</button></p>
    <section><h3>Government</h3>
      ${list([...gov.map(s => siteRow(tables, s, busy, e)), ...tools], 'No government projects.')}
      <p class="wk-dim">${busy ? `${icon('timer', { size: 12 })}Queue order sent: it takes effect when the next week runs. ` : ''}The nation's construction points go to projects from the top, each at full pace, until they run out. Your Economic system law sets the government's share; private projects get the rest, and either side's unused points go to the other. Each level is its own construction and starts running as soon as it is built. Waiting projects start in order as the budget pays for them. Cancelling a waiting project costs nothing.</p></section>
    <section><h3>Private</h3>
      ${banHtml(q, view)}
      ${list(priv.map(s => siteRow(tables, s, false, e)), 'Investors are building nothing now.')}</section></div>`;
}

/** pauseHtml(q, view) -> pause / resume government construction and the auto-pause at £0 toggle; view.pend shows orders not yet run. */
function pauseHtml(q, view) {
  const paused = view.pend?.paused ?? !!q.paused, auto = view.pend?.autoPause ?? !!q.autoPause;
  const tip = paused ? 'Resume: waiting projects start again and sites are paid' : 'Pause: no new starts and no payments to government sites (they stall once their cash runs out). Nothing is lost.';
  return `<div class="wk-pause${paused ? ' on' : ''}">
      <button type="button" data-wpause="${paused ? 0 : 1}" title="${esc(tip)}">${icon(paused ? 'play' : 'pause', { size: 14 })}${paused ? 'Resume construction' : 'Pause construction'}</button>
      <label title="When the treasury reaches £0, government construction pauses and stays paused until you resume it. Payments never take the treasury below £0."><input type="checkbox" data-wauto${auto ? ' checked' : ''}> Pause automatically when the treasury reaches £0</label>
      ${paused ? `<span class="wk-warn">${icon('pause', { size: 13 })}Government construction is paused${view.pend && 'paused' in view.pend ? ' (from next week)' : ''}.</span>` : ''}</div>`;
}

/** banHtml(q, view) -> debug toggle: ban private construction in every nation (set_private_ban); sites under way finish. */
function banHtml(q, view) {
  const on = view.pend?.privateBan ?? !!q.privateBan;
  return `<div class="wk-pause wk-dbg${on ? ' on' : ''}"><label title="Debug: private investors start no new construction in any nation while this is on. Sites already under way finish.">`
    + `<input type="checkbox" data-pban${on ? ' checked' : ''}> Debug: ban private construction (all nations)</label>`
    + `${on ? `<span class="wk-warn">${icon('warning', { size: 13 })}Private construction is banned${view.pend && 'privateBan' in view.pend ? ' (from next week)' : ''}.</span>` : ''}</div>`;
}

const CSS = `
.wk-dbg { margin-bottom: 6px; border-style: dashed }
.wk-cost { grid-area: c; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; color: var(--dim); font-size: 12px }
.wk-cost b { color: var(--gold-hi) }
.wk-who { margin-left: auto; font-style: normal; padding: 0 6px; border-radius: 8px; font-size: 11px; border: 1px solid var(--line) }
.wk-who.treasury { color: var(--info); border-color: var(--info) } .wk-who.owners { color: var(--pos); border-color: var(--pos) } .wk-who.bank { color: var(--warn); border-color: var(--warn) }
.wk-spend { display: grid; grid-template-columns: 1fr 1fr; gap: 6px }
.wk-sp { display: grid; grid-template-columns: repeat(3, 1fr); gap: 2px 6px; padding: 6px 8px; background: #00000030; border: 1px solid var(--line); border-radius: 5px; border-top: 3px solid var(--line) }
.wk-sp.gov { border-top-color: var(--info) } .wk-sp.priv { border-top-color: var(--pos) }
.wk-sp h4 { grid-column: 1 / -1; margin: 0; font-size: 13px; color: var(--gold) } .wk-sp h4 small { color: var(--dim); font-weight: 400 }
.wk-sp div { display: grid; justify-items: center } .wk-sp b { font-size: 15px } .wk-sp span { color: var(--dim); font-size: 11px }
.wk-pause { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; padding: 6px 8px; border: 1px solid var(--line); border-radius: 5px; background: #00000028; font-size: 12.5px }
.wk-pause.on { border-color: var(--warn) } .wk-pause button { display: inline-flex; align-items: center; gap: 5px }
.wk-pause label { display: inline-flex; align-items: center; gap: 5px; cursor: pointer } .wk-pause .wk-warn { flex-basis: 100%; display: inline-flex; gap: 5px; align-items: center }
.wk { display: grid; gap: 12px; padding: 10px 12px; font-variant-numeric: tabular-nums; min-width: 0 }
.wk h2, .wk h3, .wk p { margin: 0 } .wk h2 { display: flex; align-items: center; gap: 8px; color: var(--gold-hi); font-size: 20px }
.wk h3 { color: var(--gold); text-transform: uppercase; letter-spacing: .06em; font-size: 12px; margin-bottom: 4px }
.wk section { display: grid; gap: 4px; padding: 8px 10px; background: #00000028; border: 1px solid var(--line); border-radius: 5px }
.wk ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px }
.wk-dim { color: var(--dim); font-size: 12px } .wk-warn { color: var(--warn); font-size: 12px }
.wk-tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px }
.wk-tile { display: grid; justify-items: center; gap: 2px; padding: 6px 4px; background: #00000030; border: 1px solid var(--line); border-radius: 5px }
.wk-tile b { font-size: 18px } .wk-tile small { color: var(--dim); font-weight: 400; font-size: 12px } .wk-tile span { color: var(--dim); font-size: 11px }
.wk-line { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap }
.wk-go { display: inline-flex; align-items: center; gap: 5px }
.wk-r { display: grid; grid-template-columns: 24px minmax(0, 1fr) 90px auto; grid-template-areas: "i n n n" ". b p s" ". c c c"; gap: 3px 8px; align-items: center; padding: 3px 0; border-bottom: 1px solid #ffffff10 }
.wk-r > :nth-child(1) { grid-area: i } .wk-n { grid-area: n; min-width: 0 } .wk-bar { grid-area: b } .wk-pc { grid-area: p; color: var(--dim); font-size: 12px }
.wk-r > :nth-child(5) { grid-area: s; justify-self: end; font-size: 12px }
.wk-r:has(.wk-act) { grid-template-areas: "i n n a" ". b p s" ". c c c" }
.wk-act { grid-area: a; display: inline-flex; gap: 3px; justify-content: flex-end }
.wk-act button { display: inline-flex; align-items: center; gap: 3px; font-size: 12px }
.wk-bar { height: 10px; background: #00000066; border-radius: 5px; overflow: hidden } .wk-bar i { display: block; height: 100%; background: var(--pos) }
.wk-bar.stall i { background: var(--warn) } .wk-bar.wait { background: repeating-linear-gradient(45deg, #ffffff14 0 6px, #00000055 6px 12px) }
.wk-stall { color: var(--warn) } .wk-q { color: var(--dim) }
.wk-bar.slow i { background: var(--gold) } .wk-eff { display: flex; align-items: center; gap: 5px; color: var(--warn); font-size: 12px; cursor: help }
.wk-pts { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 6px 8px; border: 1px solid var(--line); border-radius: 5px; background: #00000028; font-size: 12.5px }
.wk-pts.slow { border-color: var(--warn) } .wk-pts.slow > svg, .wk-pts.slow > .ic { color: var(--warn) } .wk-pts span { flex: 1 1 220px; min-width: 0 } .wk-pts b { color: var(--gold-hi) }
.wk-pts button { display: inline-flex; align-items: center; gap: 5px } .wk-pts button.built { border-color: var(--pos); color: var(--pos) }
.wk-sec { display: grid; gap: 4px }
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
function click(e) {
  const at = e.target.closest('[data-at-type]');
  if (at) { openBuildingAt(ctx, at.dataset.atType, at.dataset.atState); return; }
  if (e.target.closest('[data-wsec]')) { view.secOpen = !view.secOpen; paint(); return; }
  const pz = e.target.closest('[data-wpause]');
  if (pz) { const paused = pz.dataset.wpause === '1'; view.pend = { ...view.pend, paused }; ctx.send({ kind: 'set_works_pause', args: { paused } }); paint(); return; }
  const mv = e.target.closest('[data-qmove]');
  if (mv) { if (!mv.disabled) queueOrder('state_build_move', Number(mv.dataset.qmove), mv.dataset.dir); return; }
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
