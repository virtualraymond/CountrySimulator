// The Gazette (P9 U2; s.8 T21; UI s.17): the year's news, built from the worker's reason records (`detail reasons`,
// per section so one busy kind does not crowd the others out) and the cards the yearly cap sent to the Gazette
// (alerts 'gazette', from the alerts bar's feed on the bus). Sections: money and banks, building and industry, trade,
// politics and events, rivals' big moves (each with its reasons), and "The year's causes": one paragraph per crisis
// from its Why? trail. A continent-wide crisis (bank 'crisis' record) is named after the first nation to panic that year
// ("The Joror panic of 1857").
//
//   gazetteOf(records, { year, startYear, me, meId, name }) -> { year, sections: [{ id, title, icon, items }], crises, crisisName }
//   SECTIONS (pure; tests)

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { reasonText, reasonNamer } from '../kit/reasons.js';
import { num, pct, money } from '../kit/fmt.js';
import { vpState, vpTile, vpHead, vpTabs, vpSec, vpStrip, vpRow, vpSorted, vpBind, vpEmpty, vpCss } from '../kit/vpanel.js';

export const id = 'gazette';

/** Sections in print order: [id, title, icon, kinds, keep(rec)] */
export const SECTIONS = Object.freeze([
  ['money', 'Money and banks', 'bank', ['bank', 'bond', 'central', 'fx', 'lend'], (r) => !(r.kind === 'lend' && r.act === 'loan')],
  ['industry', 'Building and industry', 'crane', ['invest', 'default'], (r) => ['build', 'finish', 'abandon', 'foreclose', 'bankrupt', 'sold', 'scrap', 'downsize'].includes(r.act)],
  ['trade', 'Trade', 'trade', ['trade'], (r) => ['route', 'blocked', 'drop'].includes(r.act)],
  ['politics', 'Politics and events', 'laws', ['law', 'politics', 'event', 'diplo', 'research', 'ai'], () => true],
  ['weather', 'Weather and harvests', 'grain', ['harvest'], (r) => ['regime', 'blight', 'flood', 'drought', 'frost'].includes(r.act)],   // bible s.17: the weather regime named
]);
const CRISIS_ACTS = new Set(['bank.panic', 'bank.fail', 'bank.crisis', 'bond.default', 'bond.partial_default']);
const RIVAL_KINDS = new Set(['invest', 'central', 'bond', 'law', 'ai', 'diplo', 'trade']);

// night 3: group actors carry their nation ({ type: 'group', id, nation }); without it other nations' Millmasters showed as yours
const actorNation = (who) => (who && ['nation', 'bank', 'owners', 'central', 'trader'].includes(who.type) ? who.id : who?.nation ?? undefined);

/** rivalWhy(because) -> up to 3 factors that are not zero, "premium 2.0%; premium base 0.5%" (night 3: zero factors such
 * as "premium debt level 0.0%" or "good year 0.0%" read as noise). */
// night 3: factor-aware wording. "phase 100%", "cash 665.8", "deficit 100%" and "choice A" read as noise or wrong units.
const PHASES = ['recovery', 'expansion', 'overheating', 'panic', 'depression'];
const MONEY_F = /^(cash|band_high|band_low|gap_year|debt|treasury|spend|spend_week|revenue|cost|cost_\w+|war_cost|hole|face|loss12|amount)$/;
const DIRECTION_F = new Set(['deficit', 'surplus', 'debt_output', 'tax_floor']);
// night 3 (Gazette read at week 52): engine factor names in plain words; "kind protect", "crews live 2.8",
// "band high £205", "payers clout 1.1" and "premium standard 1.5%" read as code.
export const FACTOR_WORDS = {
  band_high: 'upper cash band', band_low: 'lower cash band', crews_target: 'construction workers wanted', crews_live: 'construction workers at work',
  payers_clout: 'payers\u2019 clout', hated_per_pound: 'resentment per pound', premium_base: 'base premium',
  premium_standard: 'standard-credit premium', premium_low_conf: 'low-confidence premium', premium_debt: 'debt premium',
  highest_rate: 'highest rate', tax_floor: 'minimum tax level', score: 'case for it', bar: 'bar to act',
  cost_level: 'weekly cost of a Schools level', spend_week: 'spending a week', war_cost: 'cost of the war', cost_fail: 'cost of letting banks fail', cost_bailout: 'cost of a bail-out',
  hole: 'hole in the banks', weeks_low: 'weeks short of food', food_fill: 'food supplied', ban_weeks: 'weeks banned', premium_past_default: 'past-default premium',
  conf: 'bank confidence', profit_trend: 'profit trend', coming_share: 'share already being built', open_sites: 'sites open', site_limit: 'site limit', low_employment: 'levels under 80% employed', shortage_cut: 'shortage cut',
};
function factorText(f, v) {
  if (f === 'kind') return v === 'protect' ? 'it was a tariff' : v === 'subsidise' ? 'it was a subsidy' : `it was a ${String(v).replace(/_/g, ' ')}`;
  const name = FACTOR_WORDS[f] ?? String(f).replace(/_/g, ' ');
  if (f === 'choice' || f === 'good') return '';   // already in the line's own text
  if (f === 'good_year' && (v === 1 || v === 0)) return v ? 'a good year' : 'a lean year';
  if (DIRECTION_F.has(f) && Math.abs(v) === 1) return `to meet a ${name}`;
  if (f === 'phase') return typeof v === 'number' ? `${PHASES[v] ?? v} phase` : `${v} phase`;
  if (typeof v !== 'number') return `${name} ${v ?? ''}`;
  // night 3: the default record's ratios ("debt output 76%; service revenue 57.2" in The year's causes)
  if (f === 'debt_output') return `debt ${pct(v)} of a year's output`;
  if (f === 'service_revenue') return v > 1 ? `debt service ${num(v, 1)}× revenue` : `debt service ${pct(v)} of revenue`;
  if (f === 'premium') return `risk premium ${pct(v)}`;
  // night 3: the investors' build record read "expected return 2.0" beside "expected return 28%", "conf 50.1" and
  // "profit trend −31.4" (the change in mean weekly profit, recent 12 weeks against the older 24: money a week)
  if (f === 'expected_return' || f === 'hurdle' || f === 'coming_share' || f === 'shortage_cut') return `${name} ${pct(v)}`;
  if (f === 'profit_trend') return `profits ${v < 0 ? 'falling' : 'rising'} ${money(Math.abs(v))} a week`;
  if (f === 'conf') return `bank confidence ${num(v, 0)}`;
  if (MONEY_F.test(f)) return `${name} ${money(v)}`;
  if (/weeks|rounds/.test(f)) return `${name} ${num(v, 0)}`;
  return `${name} ${Math.abs(v) <= 1 ? pct(v) : num(v, 1)}`;
}
export function rivalWhy(because) {
  // night 3: a record whose because is not a list crashed the whole Gazette (TypeError: filter is not a function)
  if (typeof because === 'string') return because;
  const list = Array.isArray(because) ? because : because && typeof because === 'object' ? Object.entries(because).map(([factor, value]) => ({ factor, value })) : [];
  // night 3: a trade desk drop ({ score: 0, kind: 'protect' }) read "because: it was a tariff": the zero score, the
  // actual reason, was filtered out as noise. A case that fell to nothing is said as such.
  const sc = list.find((b) => b.factor === 'score');
  if (sc && typeof sc.value === 'number' && sc.value <= 5e-4 && list.some((b) => b.factor === 'kind')) return 'the case for it has gone';
  // a factor that rounds to zero ("resentment per pound 0.0%") reads as noise too
  return list.filter((b) => b.value != null && b.value !== '' && (typeof b.value !== 'number' || Math.abs(b.value) >= 5e-4)).map((b) => factorText(b.factor, b.value)).filter(Boolean).slice(0, 3).join('; ');
}


/** gazetteOf(records, opts): records of the year (any order) -> the paper (pure). */
export function gazetteOf(records, { year, startYear = 1836, me = 0, meId = null, name = null } = {}) {
  const from = (year - startYear) * 52, to = from + 52;
  const recs = records.filter((r) => r.week >= from && r.week < to).sort((a, b) => a.week - b.week || (a.i ?? 0) - (b.i ?? 0));
  const isMe = (n) => n === me || (meId != null && n === meId);
  const sections = SECTIONS.map(([sid, title, ic, kinds, keep]) => {
    const own = recs.filter((r) => kinds.includes(r.kind) && keep(r) && (actorNation(r.actor) === undefined || isMe(actorNation(r.actor))));
    // many alike records (e.g. every new site) fold into one line with a count
    const byKey = new Map();
    for (const r of own) {
      const k = `${r.kind}.${r.act}`;
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k).push(r);
    }
    const items = [];
    for (const [k, list] of byKey) {
      const last = list[list.length - 1];
      const t = reasonText(last, { name });
      items.push({ key: k, icon: t.icon, tone: t.tone, text: list.length > 2 ? `${t.text} (and ${list.length - 1} more like it)` : t.text, count: list.length, week: last.week,
        ref: last.i != null ? `reason:${last.week}:${last.i}` : null });
      if (list.length === 2) { const t0 = reasonText(list[0], { name }); items.push({ key: `${k}.0`, icon: t0.icon, tone: t0.tone, text: t0.text, count: 1, week: list[0].week, ref: list[0].i != null ? `reason:${list[0].week}:${list[0].i}` : null }); }
    }
    items.sort((a, b) => a.week - b.week);
    return { id: sid, title, icon: ic, items };
  });
  // night 3: the unclaimed land is not a rival ("Unorganised territory treasury is in its surplus band")
  const rivals = recs.filter((r) => RIVAL_KINDS.has(r.kind) && actorNation(r.actor) !== undefined && !isMe(actorNation(r.actor)) && actorNation(r.actor) !== 'unclaimed'
    && (r.kind !== 'invest' || r.act === 'build') && (r.kind !== 'trade' || r.act === 'route'));
  const byNation = new Map();
  for (const r of rivals) { const n = actorNation(r.actor); if (!byNation.has(n)) byNation.set(n, []); byNation.get(n).push(r); }
  const rivalItems = [];
  for (const [n, list] of byNation) {
    // night 3: one item per kind of move (the latest, "and N more like it"), so two small bond issues by one rival
    // don't fill the list; the nation's last three kinds of move of the year
    const byAct = new Map();
    for (const r of list) { const k = `${r.kind}.${r.act}`; byAct.delete(k); byAct.set(k, [...(byAct.get(k) ?? []), r]); }
    const big = [...byAct.values()].slice(-3);
    for (const same of big) {
      const r = same[same.length - 1];
      const t = reasonText(r, { name });
      const why = rivalWhy(r.because);
      const more = same.length > 1 ? ` (and ${same.length - 1} more like it)` : '';
      rivalItems.push({ key: `${n}.${r.week}.${r.i}`, icon: t.icon, tone: t.tone, text: `${t.text}${more}${why ? ` (because: ${why})` : ''}`, week: r.week, ref: r.i != null ? `reason:${r.week}:${r.i}` : null, nation: n });
    }
  }
  rivalItems.sort((a, b) => a.week - b.week);
  sections.push({ id: 'rivals', title: "Rivals' big moves", icon: 'flag', items: rivalItems });
  const crises = recs.filter((r) => CRISIS_ACTS.has(`${r.kind}.${r.act}`)).map((r) => ({ week: r.week, ref: r.i != null ? `reason:${r.week}:${r.i}` : null, text: reasonText(r, { name }).text, rec: r }));
  let crisisName = null;
  if (recs.some((r) => r.kind === 'bank' && r.act === 'crisis')) {
    const first = recs.find((r) => r.kind === 'bank' && r.act === 'panic');
    const who = first ? (name ? name('nation', actorNation(first.actor)) : String(actorNation(first.actor))) : 'continental';
    crisisName = `The ${who} panic of ${year}`;
  }
  return { year, sections, crises, crisisName };
}

const CSS = `
.gz { display: flex; flex-direction: column; gap: 4px; } .gz h2 { margin: 0; font-size: 18px; font-family: Georgia, serif; display: flex; gap: 6px; align-items: center; }
.gz-years { display: flex; flex-wrap: wrap; gap: 4px; margin: 4px 0 6px; } .gz-years button { font-size: 12px; padding: 1px 7px; } .gz-years button.on { outline: 1px solid var(--gold); background: #e2c27c22; }
.gz-t { min-width: 0; white-space: normal; overflow-wrap: anywhere; } .gz-full { white-space: normal; overflow-wrap: anywhere; }
.gz-trail { display: flex; flex-wrap: wrap; gap: 3px; align-items: center; }
`;
function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-u2-gazette')) return;
  const s = document.createElement('style'); s.id = 'css-u2-gazette'; s.textContent = CSS; document.head.append(s);
  vpCss('css-vp-gazette');
}

function nameFn(tables) { return reasonNamer(tables); }   // shared namer (buildings, groups, professions, laws)

/** defaultYear(date): the Gazette is yearly, so in the first month it opens on the year just finished, not a
 * near-empty "(so far)" one ("A quiet year" read wrong in Jan 1837 after a year of defaults). Night 3. Pure. */
export function defaultYear(date) {
  const y = date?.year ?? startYear();
  return date && date.month === 0 && y > startYear() ? y - 1 : y;
}

let el = null, C = null, year = null, paper = null, causes = new Map(), capped = [], loadingYear = null, ST = vpState('news'), unbind = null;
const TABS = [{ id: 'news', label: 'News' }, { id: 'causes', label: 'Causes' }];

const startYear = () => { const d = C?.store?.date; return d ? d.year - Math.floor((C.store.week ?? 0) / 52) : 1836; };

const TN_ICON = { pos: 'check', neg: 'warning', warn: 'timer', info: 'info', fame: 'laurel' };

function itemRow(it, sid) {
  const tn = TN_ICON[it.tone];
  return vpRow(ST, { id: `${sid}:${it.key}:${it.week}`, name: `${icon(it.icon, { size: 14 })}${tn ? `<span class="tn tn-${esc(it.tone)}">${icon(tn, { size: 12 })}</span>` : ''}<span class="gz-t">${esc(it.text)}</span>`,
    tip: `wk ${(it.week % 52) + 1}: ${it.text}`, cols: [`<span class="count">wk ${(it.week % 52) + 1}</span>`],
    more: `<div class="gz-full">${esc(it.text)}</div>${it.ref ? `<div class="vp-acts"><button type="button" data-why="${esc(it.ref)}">${icon('why')}Why?</button></div>` : ''}` });
}

function sectionHtml(s) {
  const items = vpSorted(s.items.map((it, i) => ({ it, i })), `gz:${s.id}`, ST, { what: (x) => x.it.text, date: (x) => x.it.week }).map((x) => x.it);
  const body = !items.length ? vpEmpty(`${icon('info')}Nothing of note.`)
    : vpStrip(`gz:${s.id}`, [{ key: 'what', label: 'What happened', num: false }, { key: 'date', label: 'Date' }], ST) + items.map((it) => itemRow(it, s.id)).join('');
  return vpSec(ST, `sec:${s.id}`, esc(s.title), s.icon, esc(String(s.items.length)), body);
}

function causesHtml() {
  const nm = nameFn(C?.tables);
  const lab = (l) => (l.rec ? reasonText(l.rec, { name: nm }).text : l.label);
  if (!paper.crises.length) return vpEmpty(`${icon('check')}A quiet year: no panics or defaults.`);
  return vpStrip('gz:causes', [{ key: 'what', label: 'Crisis', num: false }, { key: 'date', label: 'Date' }], ST)
    + vpSorted(paper.crises, 'gz:causes', ST, { what: (c) => c.text, date: (c) => c.week }).map((c) => {
      const tr = causes.get(c.ref);
      // a trail that is only the crisis itself shows what it was taken on instead of repeating the headline
      const self = tr?.links?.length === 1 && tr.links[0].rec && lab(tr.links[0]) === c.text;
      const on = self ? rivalWhy(tr.because) : '';
      const links = !tr ? `${icon('timer')}tracing…`
        : self ? (on ? `${icon('scales')}taken on ${esc(on)}` : `${icon('info')}no earlier cause recorded`)
        : tr.links?.length ? tr.links.slice().reverse().map((l) => `${icon(l.icon ?? 'info')}${esc(lab(l))}`).join(` <b class="ar">▶</b> `) : `${icon('info')}no earlier cause recorded`;
      return vpRow(ST, { id: `cause:${c.ref ?? c.week}`, ic: 'broken-bank', name: `<span class="gz-t">${esc(c.text)}</span>`, tip: c.text, cols: [`<span class="count">wk ${(c.week % 52) + 1}</span>`],
        more: `<div class="gz-trail">${links}${tr?.also?.length ? ` <small>(also: ${tr.also.map((a) => esc(a.label)).join(', ')})</small>` : ''}</div>`
          + (c.ref ? `<div class="vp-acts"><button type="button" data-why="${esc(c.ref)}">${icon('why')}Why?</button></div>` : '') });
    }).join('');
}

function render() {
  if (!el) return;
  const y0 = startYear(), yNow = C.store.date?.year ?? y0;
  const years = []; for (let y = yNow; y >= y0; y--) years.push(y);
  const chips = `<div class="gz-years" role="group" aria-label="year">${years.map((y) => `<button type="button" data-gzy="${y}" class="${y === year ? 'on' : ''}" aria-pressed="${y === year}"${y === yNow ? ' title="the year so far"' : ''}>${y}${y === yNow ? ' ▸' : ''}</button>`).join('')}</div>`;
  const top = '';   // the panel title already says Gazette (V3 panels carry one title)
  if (!paper) { el.innerHTML = `<section class="gz" data-screen="gazette">${top}${chips}${vpEmpty(`${icon('timer')}Setting the type…`)}</section>`; return; }
  const capList = capped.filter((a) => a.week >= (year - y0) * 52 && a.week < (year - y0 + 1) * 52 && a.mine !== false);
  const news = paper.sections.map(sectionHtml).join('')
    + (capList.length ? vpSec(ST, 'sec:capped', 'Decided for you', 'cards', esc(String(capList.length)), capList.map((a) => vpRow(ST, { id: `cap:${a.week}:${a.event ?? ''}`, ic: 'cards', name: `<span class="gz-t">${esc(a.info?.text ?? a.event)}</span>`, tip: 'Cards past the yearly limit of six were decided for you',
      cols: [`<span class="count">wk ${(a.week % 52) + 1}</span>`], more: `<div class="gz-full">${esc(a.info?.text ?? a.event)}</div>` })).join(''), 'Cards past the yearly limit of six were decided for you') : '');
  const total = paper.sections.reduce((a, s) => a + s.items.length, 0);
  const plate = vpHead({ ic: 'gazette', big: esc(String(year)), label: paper.crisisName ? esc(paper.crisisName) : 'the year in review', tip: paper.crisisName ? 'The continent-wide crisis of the year, named after the first nation to panic.' : 'News of your nation and its rivals, from the year\u2019s records.' },
    [vpTile('log', esc(String(total)), 'items', 'Items printed this year'), vpTile(paper.crises.length ? 'broken-bank' : 'check', esc(String(paper.crises.length)), 'crises', 'Panics, bank failures and defaults this year', paper.crises.length ? 'neg' : ''),
      vpTile('flag', esc(String(paper.sections.find((s) => s.id === 'rivals')?.items.length ?? 0)), 'rival moves', 'Big moves by the other nations')]);
  el.innerHTML = `<section class="gz" data-screen="gazette">${top}${chips}${plate}${vpTabs(TABS, ST.tab)}${ST.tab === 'causes' ? causesHtml() : news}</section>`;
}

async function load(y) {
  if (!C || loadingYear === y) return;
  loadingYear = y;
  const y0 = startYear(), from = (y - y0) * 52;
  const recs = [];
  for (const [, , , kinds] of SECTIONS) {
    try { recs.push(...(await C.detail('reasons', null, { kinds, from, limit: 200 }))); } catch { /* keep the rest */ }
  }
  if (!el || year !== y) { loadingYear = null; return; }
  paper = gazetteOf(recs, { year: y, startYear: y0, me: C.me, meId: C.meId, name: nameFn(C.tables) });
  C.bus.emit('alertsFeed', { reply: (list) => { capped = list.filter((a) => a.kind === 'gazette'); } });
  render();
  for (const c of paper.crises) {
    if (!c.ref || causes.has(c.ref)) continue;
    try { causes.set(c.ref, await C.detail('why', c.ref)); } catch { causes.set(c.ref, { links: [], also: [] }); }
    if (!el) return;
    render();
  }
  loadingYear = null;
}

export function mount(target, ctx) {
  injectCss();
  el = document.createElement('div');   // our own root: listeners go with it on unmount (#screen is shared)
  target.append(el);
  C = ctx; paper = null; ST = vpState('news');
  year = ctx.args?.year ?? defaultYear(ctx.store.date);
  unbind = vpBind(el, ST, render);
  el.addEventListener('click', (e) => {
    const y = e.target.closest('[data-gzy]');
    if (y) { year = Number(y.dataset.gzy); paper = null; render(); load(year); return; }
    const w = e.target.closest('[data-why]');
    if (w) { ctx.bus.emit('whyLink', { ref: w.dataset.why }); ctx.why(w.dataset.why); }
  });
  render();
  load(year);
}

let lastWeek = null;
export function update(snap) {
  if (!el || !snap) return;
  // the current year's paper is reprinted each month end
  if (year === snap.date?.year && snap.date?.monthEnd && snap.week !== lastWeek) { lastWeek = snap.week; load(year); }
}

export function unmount() { unbind?.(); unbind = null; el?.remove(); el = null; C = null; loadingYear = null; }
