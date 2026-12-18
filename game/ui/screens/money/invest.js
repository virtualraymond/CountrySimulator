// Money tab 6: Investment (P9 s.8 T13). Building sites of our nation (month block `sites`, `project:<site>`
// ledgers), what is being built per good (`nComing`, NG axis; crane "+x% coming" red ▼ above INVEST.DEMAND_GROWTH,
// `coming:n:g`), the investors' held decision (`month.invest.held`) and the owners' share of new buildings.
// P10 owner rule 1: each building type's expected return against the investors' hurdle (`month.invest.types`, the
// best state of the type by return − hurdle; `typeret:n:type`), with why investors hold back where they do.

import { icon } from '../../kit/icons.js';
import { esc } from '../../kit/html.js';
import { value, notYet, chip, goodChip } from '../../kit/chips.js';
import { table, rowsFromHtml } from '../../kit/table.js';
import { pctBar } from '../../kit/bar.js';
import { pct } from '../../kit/fmt.js';
import { kvHtml, cardHtml, noteHtml, adviceHtml, tabBtn, actButton, selectInput } from './index.js';

export const id = 'invest';
export const name = 'Investment';
const ICON = 'crane';
export { ICON as icon };

/** INVEST.DEMAND_GROWTH (core/finance/investment.js): demand growth expected over a build. */
export const DEMAND_GROWTH = 0.03;

/** Links: a building type opens its page (planner: sites, plan, why), a state opens its Buildings tab. */
const sidOf = (m, s) => (typeof s === 'number' ? m.ids.states?.[s] : s);
const openBtn = (screen, args, html, title, cls = 'lk') => `<button type="button" class="${cls}" data-open="${screen}" data-args="${esc(JSON.stringify(args))}" title="${esc(title)}">${html}</button>`;
const typeLink = (m, type, state) => openBtn('planner', { type, state: sidOf(m, state) ?? undefined }, esc(m.bName(type)), `open ${m.bName(type)}: your sites, why investors act or wait, and plans`);
const stateLink = (m, state) => openBtn('state', { state: sidOf(m, state), tab: 'buildings' }, `${icon('state')}${esc(m.sName(state))}`, `open ${m.sName(state)}: buildings, room and deposits`);
const planBtn = (m, type, state, label = 'Build') => openBtn('planner', { type, state: sidOf(m, state) ?? undefined, plan: true }, `${icon('crane', { size: 14 })}${esc(label)}`, `Build a ${m.bName(type)}${state != null ? ` in ${m.sName(state)}` : ''}: cost, time and what is missing`, 'sm');

const ok = (v) => typeof v === 'number' && Number.isFinite(v);

export function wants() { return [{ key: 'levies', what: 'levies', every: 1 }]; }

const NUDGE_TEXT = { subsidy: ['coin', 'Subsidy'], licence: ['tax', 'Licence fee'], guarantee: ['shield', 'Return guarantee'], invite: ['flag', 'Invitation to investors'] };

/**
 * nudgesHtml(m) -> "Your incentives" (bible s.9.6 Actions: subsidise, guarantee a return, invite foreign investment): the
 * running nudges with Stop, and an invite row (one per state every 5 years: investors' pool x1.2 for 5 years).
 * Subsidies, licence fees and guarantees are offered on each building's page.
 */
export function nudgesHtml(m) {
  const L = m.get('levies');
  if (!L?.on) return '';
  const wk = m.week ?? 0;
  const rows = L.nudges.map((x) => {
    const [ic, word] = NUDGE_TEXT[x.kind] ?? ['info', x.kind];
    const sIdx = (sid) => { const i = m.ids.states?.indexOf(sid) ?? -1; return i >= 0 ? i : sid; };
    const what = x.kind === 'invite' ? stateLink(m, sIdx(x.state)) : x.kind === 'guarantee' ? esc(String(x.building)) : typeLink(m, x.type);
    const rate = x.kind === 'subsidy' || x.kind === 'licence' ? `${pct(x.rate, 0)} of sales` : x.kind === 'guarantee' ? '5% a year on book' : 'pool ×1.2';
    const left = x.until == null ? 'until stopped' : `${Math.max(0, Math.ceil((x.until - wk) / 52 * 10) / 10)} years left`;
    const stop = x.kind === 'invite' ? '' : actButton({ cmd: 'nudge', args: { cancel: x.id }, label: 'Stop', icon: 'cross' });
    return `<tr><td>${icon(ic, { size: 14 })}${esc(word)}</td><td>${what}</td><td>${esc(rate)}</td><td>${esc(left)}</td><td>${stop}</td></tr>`;
  }).join('');
  const list = rows ? `<div class="tblwrap">${table({ sortId: 'incent', cols: [{ key: 'a', sort: true, label: 'Incentive' }, { key: 'b', sort: true, label: 'On' }, { key: 'c', sort: true, label: 'Rate' }, { key: 'd', sort: true, label: 'Time' }, { key: 'e', label: '' }], rows: rowsFromHtml(5, rows) })}</div>`
    : `<p class="note">No incentives running. Subsidies, licence fees and return guarantees are set on a building's page.</p>`;
  const opts = Object.entries(L.inviteLeft ?? {}).map(([sid, left]) => [sid, `${m.sName(m.ids.states?.indexOf(sid) ?? sid)}${left > 0 ? ` (again in ${Math.ceil(left / 52 * 10) / 10} yr)` : ''}`]);
  const open = Object.entries(L.inviteLeft ?? {}).find(([, left]) => left === 0);
  const invite = opts.length ? `<p>${icon('flag', { size: 14 })}<b>Invite foreign investment</b> into ${selectInput(m, 'inviteState', opts, open?.[0] ?? opts[0][0], 'state to invite investors to')} `
    + `${actButton({ cmd: 'nudge', args: { kind: 'invite' }, input: 'inviteState', arg: 'state', label: 'Invite investors', icon: 'flag', disabled: !open })}</p>`
    + `<p class="note">Investors' pool ×1.2 for 5 years; one invitation per state every 5 years.</p>` : '';
  return cardHtml('Your incentives', 'coin', list + invite);
}

/** Why investors hold back from a type (core/finance/investment.js placeHold codes, staffCap). */
export const HOLD_WORDS = Object.freeze({
  below_hurdle: 'return is below what investors need', no_imports: 'new line: buyers here order no more than the state already makes',
  state_return: 'it does not pay in this state', mothballed: 'idle levels reopen first',
  limit: 'no room left (land, deposits or harbour)', no_staff: 'too few local workers for a new level',
  low_employment: 'its levels here are under 80% employed and stopped hiring: they fill before new ones are built',
  site_limit: 'as many sites open as construction allows (1 + 5% of construction points a week): more construction levels let more start',
});

/**
 * returnsHtml(m) -> table of building types: return, hurdle, the gap in points and the investors' verdict, best gap
 * first (month block `invest.types`; "not yet" before the first month end or with investment off).
 */
export function returnsHtml(m) {
  const types = m.month?.invest?.types;
  if (!Array.isArray(types)) return notYet();
  const nid = m.meId;
  const sorted = [...types].sort((a, b) => b.gap - a.gap || String(a.type).localeCompare(String(b.type)));
  const rows = sorted.map((r) => {
    const up = r.gap > 0;
    const verdict = r.hold
      ? chip('warn', `held: ${HOLD_WORDS[r.hold] ?? String(r.hold).replace(/_/g, ' ')}`, { icon: 'hard-hat' })
      : chip('pos', `builds: ${r.places} state${r.places === 1 ? '' : 's'}`, { icon: 'crane' });
    return { key: r.type, cells: {
      type: `${icon(`b-${r.type}`, { label: m.bName(r.type) })}${typeLink(m, r.type, r.state)}<span class="ex" data-explain="typeret:${esc(nid)}:${esc(r.type)}" tabindex="0" title="how this return is worked out">${icon('why', { size: 13 })}</span>`
        + (r.has ? '' : ` ${chip('info', 'new to us', { icon: 'info' })}`),
      ret: value(r.ret, 'pct', { icon: 'trend', explain: `typeret:${nid}:${r.type}`, tone: up ? 'pos' : 'neg', arrow: up ? '▲' : '▼' }),
      hurdle: value(r.hurdle, 'pct', { icon: 'hurdle' }),
      gap: `<span class="num">${up ? '+' : r.gap < 0 ? '−' : '±'}${esc(pct(Math.abs(r.gap)))}</span>`,
      best: r.state != null ? stateLink(m, r.state) : notYet(),
      verdict,
      act: `${planBtn(m, r.type, r.state, r.hold ? 'See why' : 'Build')}${r.hold === 'limit' ? ` ${openBtn('map', { overlay: 'resources' }, `${icon('map', { size: 14 })}See other states`, 'see deposits and room on the map', 'sm')}` : ''}`,
    } };
  });
  return `<div class="tblwrap">${table({ sortId: 'inv-types', cols: [{ key: 'type', sort: true, label: 'Building type', icon: 'building' }, { key: 'ret', sort: true, label: 'Return a year', icon: 'trend', num: true },
    { key: 'hurdle', sort: true, label: 'Needed return', icon: 'hurdle', num: true }, { key: 'gap', sort: true, label: 'Margin', icon: 'scales', num: true }, { key: 'best', sort: true, label: 'Best place', icon: 'state' },
    { key: 'verdict', sort: true, label: 'Investors', icon: 'crane' }, { key: 'act', label: '', icon: 'setup' }], rows, cls: 'iv-ret', empty: 'No building types open to investors' })}</div>`
    + noteHtml('trend', 'A type is judged by its return across the nation. Investors build only where the return beats what they need, only in states where it pays there too and workers are free (idle levels reopen first), and a new line only where the state buys more than it makes. As of the last month end.');
}

/** comingHtml(v, explainId) -> -1 "new good"; > 3% red ▼ crane "+x% coming"; else neutral crane. */
export function comingHtml(v, explain) {
  if (!ok(v)) return notYet();
  if (v === -1) return chip('info', 'new good: none made yet', { icon: 'crane', explain });
  if (v > DEMAND_GROWTH) return `<span class="num tn tn-neg ex" data-explain="${esc(explain)}" tabindex="0">${icon('crane')}<b class="ar">▼</b>+${esc(pct(v))} coming</span>`;
  return `<span class="num ex" data-explain="${esc(explain)}" tabindex="0">${icon('crane')}+${esc(pct(v))} coming</span>`;
}

const HOLD_FIX = {
  below_hurdle: ['Returns too low', (m, list) => [tabBtn('central', 'Open credit tools', 'bank'), openBtn('planner', { type: list[0].type, state: sidOf(m, list[0].state) ?? undefined, plan: true }, `${icon('building', { size: 14 })}Build ${esc(m.bName(list[0].type))}`, 'government construction builds what investors will not', 'adv-go')]],
  no_staff: ['Too few workers', (m) => [openBtn('workforce', {}, `${icon('worker', { size: 14 })}See workforce`, 'who is idle and where', 'adv-go'), openBtn('population', {}, `${icon('people', { size: 14 })}See population`, 'growth and migration', 'adv-go')]],
  limit: ['No room (land, deposits or harbour)', (m) => [openBtn('map', { overlay: 'resources' }, `${icon('map', { size: 14 })}See deposits on the map`, 'where room is left', 'adv-go')]],
  no_imports: ['Nothing to replace (buyers here order no more than the state makes)', (m) => [openBtn('trade', { tab: 'goods' }, `${icon('trade', { size: 14 })}See imports`, 'what we buy abroad', 'adv-go')]],
  state_return: ['Pays elsewhere, not where room is', (m) => []],
  low_employment: ['Levels stand empty (under 80% employed)', (m) => [openBtn('building', {}, `${icon('building', { size: 14 })}See buildings`, 'margin, inputs and staff of each building', 'adv-go'), openBtn('workforce', {}, `${icon('worker', { size: 14 })}See workforce`, 'who is idle and where', 'adv-go')]],
  mothballed: ['Idle levels reopen first', (m) => [openBtn('building', {}, `${icon('building', { size: 14 })}See buildings`, 'idle levels', 'adv-go')]],
};

/** investAdvice(m) -> how many types investors build or hold (and why, by count), stalled sites and what they wait for. */
export function investAdvice(m) {
  const types = m.month?.invest?.types;
  if (!Array.isArray(types)) return '';
  const builds = types.filter((t) => !t.hold), held = types.filter((t) => t.hold && t.gap > 0);
  const byWhy = new Map();
  for (const t of held) byWhy.set(t.hold, [...(byWhy.get(t.hold) ?? []), t]);
  const why = [...byWhy.entries()].sort((a, b) => b[1].length - a[1].length).map(([k, list]) =>
    `<b>${list.length}</b> profitable type${list.length === 1 ? '' : 's'} held: ${esc(HOLD_FIX[k]?.[0] ?? HOLD_WORDS[k] ?? k)} (${list.slice(0, 3).map((t) => typeLink(m, t.type, t.state)).join(', ')}${list.length > 3 ? '…' : ''}).`);
  const sites = (m.month?.sites ?? []).filter((x) => x.nation === m.me), stalled = sites.filter((x) => x.stall > 0);
  if (stalled.length) {
    const want = new Map();
    for (const x of stalled) for (const [g, q] of Object.entries(x.want ?? {})) if (q > 0) want.set(g, (want.get(g) ?? 0) + q);
    const top = [...want.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
    why.push(`<b>${stalled.length}</b> of ${sites.length} building sites stalled${top.length ? `, waiting for ${top.map(([g]) => openBtn('market', { good: g }, goodChip(g, m.gName(g)), `open the ${m.gName(g)} market`, 'gbtn')).join(' ')}` : ''}.`);
  }
  const main = [...byWhy.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  const todo = main ? (HOLD_FIX[main[0]]?.[1](m, main[1]) ?? []) : [];
  if (stalled.length) todo.push(tabBtn('budget', 'Open government construction funding', 'building'));
  const tone = stalled.length > sites.length / 3 || (!builds.length && held.length) ? 'warn' : builds.length ? 'pos' : 'info';
  // night 3: "building nothing new" sat above a "+144% coming" table: new starts and sites under way are different things
  const underWay = sites.length ? `; ${sites.length} site${sites.length === 1 ? '' : 's'} already under way` : '';
  const title = builds.length ? `Investors are building ${builds.length} type${builds.length === 1 ? '' : 's'}${underWay}` : `Investors start nothing new${underWay}`;
  const meaning = held.length ? `${held.length} more type${held.length === 1 ? ' would' : 's would'} pay above the return investors need but something blocks them. Clear the block and private money builds for you.`
    : 'Nothing profitable is being held back.';
  return adviceHtml({ tone, title, meaning: esc(meaning), why, todo });
}

/**
 * boomGoods(m) -> goods (ids) where more is being built than the demand growth expected over a build (comingHtml's red ▼).
 * boomHtml(m) -> the bible s.9.5 "boom warning" (--warn + flame): shown when credit is overheating or 3+ goods are over-built.
 */
export function boomGoods(m) {
  const nG = m.ids.goods?.length ?? 0, out = [];
  if (!m.has?.('nComing')) return out;
  for (let g = 0; g < nG; g++) { const v = m.v('nComing', m.me * nG + g); if (ok(v) && v > DEMAND_GROWTH) out.push({ g: m.ids.goods[g], v }); }
  return out.sort((a, b) => b.v - a.v);
}
export function boomHtml(m) {
  const over = boomGoods(m), ph = m.v('phase', m.me), hot = ph === 2;
  if (!hot && over.length < 3) return '';
  const list = over.slice(0, 4).map((x) => openBtn('market', { good: x.g }, goodChip(x.g, m.gName(x.g)), `open the ${m.gName(x.g)} market`, 'gbtn')).join(' ');
  return `<div class="iv-boom">${icon('flame')}<b>Investment boom${hot ? ': credit is overheating' : ''}.</b> `
    + (over.length ? `More is being built than demand will need in ${over.length} good${over.length === 1 ? '' : 's'} ${list}: prices will fall when they open. ` : '')
    + `${tabBtn('central', 'Open credit tools', 'bank')}</div>`;
}

export function html(m) {
  const nid = m.meId, me = m.me;
  const lede = `<p class="lede">${icon('info')}What investors are building, and whether more is coming than demand will need.</p>`;
  const nG = m.ids.goods?.length ?? 0;

  // owners' share and the held decision
  const held = m.month?.invest?.held;
  const h = Array.isArray(held) ? held[me] : undefined;
  let heldHtml;
  if (held === undefined) heldHtml = notYet();
  else if (!h) heldHtml = chip('pos', 'none: investors are not holding back', { icon: 'check' });
  else heldHtml = chip('warn', `holding back from ${m.bName(h.type)} in ${m.sName(h.state)}${h.why ? `: ${HOLD_WORDS[h.why] ?? String(h.why).replace(/_/g, ' ')}` : ''}`, { icon: 'hard-hat' })
    + ` ${planBtn(m, h.type, h.state, 'See why')}`;
  const top = cardHtml('Investors', 'crane', kvHtml([
    // night 3: bible s.9.6 "investor pool size": the owners' cash they build, buy bonds and live from
    ['money', "Investment pool", value(m.v('ownersCash'), 'money', { explain: `pool:${m.meId}` })],
    ['building', "Owners' share of a new building", value(m.v('ownersShare'), 'pct', { icon: 'coin' })],
    ['hard-hat', 'Held back', heldHtml],
  ]) + noteHtml('info', "The rest is borrowed from the banks. The owners' share is set under Credit tools."));

  // sites
  const sites = m.month?.sites;
  let sitesHtml;
  if (!Array.isArray(sites)) sitesHtml = notYet();
  else {
    const own = sites.filter((s) => s.nation === me).sort((a, b) => b.frac - a.frac || a.id - b.id);
    const rows = own.slice(0, 60).map((s) => ({ key: String(s.id), cells: {
      what: `${icon('building')}${typeLink(m, s.type, s.state)}<span class="ex" data-explain="project:${esc(s.id)}" tabindex="0" title="this site's ledger">${icon('why', { size: 13 })}</span>${s.priority ? ` ${chip('info', 'priority', { icon: 'pin' })}` : ''}`,
      state: stateLink(m, s.state),
      size: value(s.size, 'qty', { icon: 'gear-run' }),
      done: `${pctBar(s.frac)} ${value(s.frac, 'pct', { icon: null })}`,
      weeks: value(s.weeks, 'weeks'),
      age: value(s.age, 'weeks'),
      // night 3: an idle site (no work done, nothing arriving) read "working"; after 52 idle weeks the bank takes over a site that owes a loan (it is never abandoned)
      stall: s.stall > 0 ? chip('warn', `stalled ${s.stall} wk`, { icon: 'timer' })
        : s.stuck >= 2 ? (() => { const noCrew = (s.crew ?? 1) < 0.01;
          const why = noCrew ? `no construction workers: nobody in ${m.sName?.(s.state) ?? 'this state'} is left to hire: construction takes only unemployed Laborers (and the professions that fill in for them), after the buildings have hired` : s.pub ? 'government construction funding' : '';
          return `<span title="${esc(`no work done and nothing delivered for ${s.stuck} weeks; the bank takes over a site with a loan owed after 52${why ? `. Cause: ${why}` : ''}`)}">${chip('warn', `idle ${s.stuck} wk${noCrew ? ': no construction workers' : s.pub ? ': government construction funding' : ''}`, { icon: 'timer' })}</span>`; })()
        : chip('neutral', 'working', { icon: 'crane' }),
      want: Object.entries(s.want ?? {}).filter(([, q]) => q > 0).slice(0, 3).map(([g, q]) => openBtn('market', { good: g }, goodChip(g, m.gName(g), { amount: q }), `open the ${m.gName(g)} market: who makes it, imports, price`, 'gbtn')).join(' ') || `<span class="count">${icon('check')}nothing</span>`,
    } }));
    sitesHtml = `<div class="tblwrap">${table({ sortId: 'inv-sites', cols: [{ key: 'what', sort: true, label: 'Building' }, { key: 'state', sort: true, label: 'State' }, { key: 'size', sort: true, label: 'Size', num: true },
      { key: 'done', sort: true, label: 'Done' }, { key: 'weeks', sort: true, label: 'Build time', num: true }, { key: 'age', sort: true, label: 'Age', num: true },
      { key: 'stall', sort: true, label: 'Status' }, { key: 'want', sort: true, label: 'Waiting for' }], rows, empty: 'No sites being built',
      caption: own.length > 60 ? `60 furthest along of ${own.length}` : null })}</div>${noteHtml('timer', 'Sites as of the last month end.')}`;
  }

  // being built per good (NG)
  let comingHtmlAll;
  if (!m.has('nComing') || !nG) comingHtmlAll = notYet();
  else {
    const rows = [];
    for (let g = 0; g < nG; g++) {
      const v = m.v('nComing', me * nG + g);
      if (!ok(v) || v === 0) continue;
      const gid = m.ids.goods[g];
      rows.push({ v, row: { key: gid, cells: { good: openBtn('market', { good: gid }, goodChip(gid, m.gName(gid)), `open the ${m.gName(gid)} market`, 'gbtn'), coming: comingHtml(v, `coming:${nid}:${gid}`) } } });
    }
    rows.sort((a, b) => (b.v === -1 ? 1e9 : b.v) - (a.v === -1 ? 1e9 : a.v));
    comingHtmlAll = table({ sortId: 'inv-coming', cols: [{ key: 'good', sort: true, label: 'Good' }, { key: 'coming', sort: true, label: 'Being built vs made now', num: true }], rows: rows.map((r) => r.row),
      // night 3: the headline said "2 sites already under way" above "Nothing being built": those sites make no traded good
      empty: (() => { const k = Array.isArray(sites) ? sites.filter((s) => s.nation === me).length : 0; return k ? `No site under way makes a traded good (the ${k} site${k === 1 ? '' : 's'} under way ${k === 1 ? 'is' : 'are'} services such as freight or housing, or government construction)` : 'Nothing being built'; })() }) + noteHtml('crane', `Red ▼ when more is coming than the ${Math.round(DEMAND_GROWTH * 100)}% demand growth expected over a build.`);
  }

  return lede + boomHtml(m) + investAdvice(m) + `<div class="grid">${top}${cardHtml('Being built, by good', 'crane', comingHtmlAll)}</div>`
    + cardHtml('Investor returns by building type', 'trend', returnsHtml(m)) + nudgesHtml(m) + cardHtml('Building sites', 'building', sitesHtml);
}
