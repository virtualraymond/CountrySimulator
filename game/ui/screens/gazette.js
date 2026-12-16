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
import { reasonText } from '../kit/reasons.js';
import { num, pct } from '../kit/fmt.js';

export const id = 'gazette';

/** Sections in print order: [id, title, icon, kinds, keep(rec)] */
export const SECTIONS = Object.freeze([
  ['money', 'Money and banks', 'bank', ['bank', 'bond', 'central', 'fx', 'lend'], (r) => !(r.kind === 'lend' && r.act === 'loan')],
  ['industry', 'Building and industry', 'crane', ['invest', 'default'], (r) => ['build', 'finish', 'abandon', 'bankrupt', 'scrap'].includes(r.act)],
  ['trade', 'Trade', 'trade', ['trade'], (r) => ['route', 'blocked', 'drop'].includes(r.act)],
  ['politics', 'Politics and events', 'laws', ['law', 'politics', 'event', 'diplo', 'research', 'ai'], () => true],
]);
const CRISIS_ACTS = new Set(['bank.panic', 'bank.fail', 'bank.crisis', 'bond.default', 'bond.partial_default']);
const RIVAL_KINDS = new Set(['invest', 'central', 'bond', 'law', 'ai', 'diplo', 'trade']);

const actorNation = (who) => (who && ['nation', 'bank', 'owners', 'central', 'trader'].includes(who.type) ? who.id : undefined);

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
  const rivals = recs.filter((r) => RIVAL_KINDS.has(r.kind) && actorNation(r.actor) !== undefined && !isMe(actorNation(r.actor))
    && (r.kind !== 'invest' || r.act === 'build') && (r.kind !== 'trade' || r.act === 'route'));
  const byNation = new Map();
  for (const r of rivals) { const n = actorNation(r.actor); if (!byNation.has(n)) byNation.set(n, []); byNation.get(n).push(r); }
  const rivalItems = [];
  for (const [n, list] of byNation) {
    const big = list.slice(-3);   // the nation's last three big moves of the year
    for (const r of big) {
      const t = reasonText(r, { name });
      const why = (r.because ?? []).slice(0, 3).map((b) => `${String(b.factor).replace(/_/g, ' ')} ${typeof b.value === 'number' ? (Math.abs(b.value) <= 1 ? pct(b.value) : num(b.value, 1)) : b.value ?? ''}`).join('; ');
      rivalItems.push({ key: `${n}.${r.week}.${r.i}`, icon: t.icon, tone: t.tone, text: `${t.text}${why ? ` (because: ${why})` : ''}`, week: r.week, ref: r.i != null ? `reason:${r.week}:${r.i}` : null, nation: n });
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
.gz { max-width: 860px; display: flex; flex-direction: column; gap: 10px; }
.gz-h { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.gz-h h2 { margin: 0; font-size: 22px; font-family: Georgia, serif; display: flex; gap: 8px; align-items: center; }
.gz-sec { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 8px 12px; }
.gz-sec h3 { margin: 0 0 4px; font-size: 15px; display: flex; gap: 6px; align-items: center; font-family: Georgia, serif; }
.gz-it { display: flex; gap: 6px; align-items: baseline; padding: 2px 0; font-size: 13px; }
.gz-it .tx { flex: 1; }
.gz-it button { padding: 0 6px; font-size: 11.5px; }
.gz-cause { font-size: 13px; padding: 3px 0; display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.gz-big { font-size: 17px; font-family: Georgia, serif; }
`;
function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-u2-gazette')) return;
  const s = document.createElement('style'); s.id = 'css-u2-gazette'; s.textContent = CSS; document.head.append(s);
}

function nameFn(tables) {
  return (type, x) => {
    const t = { nation: 'nations', bank: 'nations', owners: 'nations', central: 'nations', trader: 'nations', state: 'states', good: 'goods', tech: 'techs' }[type];
    if (!t) return x == null ? '' : String(x);
    const rows = tables?.[t]?.rows ?? [];
    const r = typeof x === 'number' ? rows[x] : rows.find((y) => y.id === x);
    return r?.name ?? String(x ?? '');
  };
}

let el = null, C = null, year = null, paper = null, causes = new Map(), capped = [], loadingYear = null;

const startYear = () => { const d = C?.store?.date; return d ? d.year - Math.floor((C.store.week ?? 0) / 52) : 1836; };

function itemHtml(it) {
  const tn = { pos: 'check', neg: 'warning', warn: 'timer', info: 'info', fame: 'laurel' }[it.tone];
  return `<div class="gz-it">${icon(it.icon)}${tn ? `<span class="tn tn-${esc(it.tone)}">${icon(tn, { size: 12 })}</span>` : ''}<span class="count">wk ${(it.week % 52) + 1}</span>`
    + `<span class="tx">${esc(it.text)}</span>${it.ref ? `<button type="button" data-why="${esc(it.ref)}">${icon('why')}Why?</button>` : ''}</div>`;
}

function render() {
  if (!el) return;
  const y0 = startYear(), yNow = C.store.date?.year ?? y0;
  const years = []; for (let y = yNow; y >= y0; y--) years.push(y);
  const head = `<div class="gz-h"><h2>${icon('gazette', { size: 22 })}The Gazette</h2><label>${icon('calendar')} Year <select class="gz-y" aria-label="year">`
    + `${years.map((y) => `<option value="${y}"${y === year ? ' selected' : ''}>${y}${y === yNow ? ' (so far)' : ''}</option>`).join('')}</select></label></div>`;
  if (!paper) { el.innerHTML = `<section class="gz" data-screen="gazette">${head}<p>${icon('timer')}Setting the type…</p></section>`; return; }
  const secs = paper.sections.map((s) => `<div class="gz-sec"><h3>${icon(s.icon)}${esc(s.title)}</h3>${s.items.length ? s.items.map(itemHtml).join('') : `<div class="gz-it">${icon('info')}<span class="tx">Nothing of note.</span></div>`}</div>`).join('');
  const capList = capped.filter((a) => a.week >= (year - y0) * 52 && a.week < (year - y0 + 1) * 52 && a.mine !== false);
  const capHtml = capList.length ? `<div class="gz-sec"><h3>${icon('cards')}Decided for you (more than six cards this year)</h3>${capList.map((a) => `<div class="gz-it">${icon('cards')}<span class="count">wk ${(a.week % 52) + 1}</span><span class="tx">${esc(a.info?.text ?? a.event)}</span></div>`).join('')}</div>` : '';
  const causeHtml = paper.crises.length
    ? paper.crises.map((c) => {
      const tr = causes.get(c.ref);
      const links = tr?.links?.length ? tr.links.slice().reverse().map((l) => `${icon(l.icon ?? 'info')}${esc(l.label)}`).join(` <b class="ar">▶</b> `) : `${icon('timer')}tracing…`;
      return `<div class="gz-cause"><b>${esc(c.text)}:</b> ${links}${tr?.also?.length ? ` <small>(also: ${tr.also.map((a) => esc(a.label)).join(', ')})</small>` : ''}</div>`;
    }).join('')
    : `<div class="gz-it">${icon('check')}<span class="tx">A quiet year: no panics or defaults.</span></div>`;
  el.innerHTML = `<section class="gz" data-screen="gazette">${head}${paper.crisisName ? `<div class="gz-big tn tn-neg">${icon('broken-bank')}${esc(paper.crisisName)}</div>` : ''}`
    + `${secs}${capHtml}<div class="gz-sec"><h3>${icon('why')}The year's causes</h3>${causeHtml}</div></section>`;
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
  C = ctx; paper = null;
  year = ctx.args?.year ?? ctx.store.date?.year ?? startYear();
  el.addEventListener('change', (e) => {
    if (!e.target.classList.contains('gz-y')) return;
    year = Number(e.target.value); paper = null; render(); load(year);
  });
  el.addEventListener('click', (e) => {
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

export function unmount() { el?.remove(); el = null; C = null; loadingYear = null; }
