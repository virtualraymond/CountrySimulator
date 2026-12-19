// Current Situation (Victoria 3's alert popover): the top bar's alert medallions open it. One foldable section per alert
// kind (chevron, icon, title with its concept in orange, count), one blue row per state or nation it touches, newest
// first; place names pale gold, concepts orange. A row opens its screen; hover shows ✕ (dismiss that row), the other
// levers and Why?; right-click snoozes the kind. A famine row keeps its acting button (Guarantee / Ban export / Build),
// so the player acts from here (design ai-and-ui.md, "a screen that shows a problem").
//
//   TITLES                       kind -> section title; {braces} mark the concept drawn orange
//   rowKey(a) -> the row a repeat of the same alert folds into (state, else nation, else the alert's other subject)
//   situationGroups(list) -> [{ kind, sev, info, rows: [a, ...] }] red, amber, blue; newest first (pure)
//   situationHtml(list, { tables, triage, folded }) -> the popover's body (pure; tests)
//   installSituation(ctx, { dismissRow, snooze, refresh }) -> { isOpen, toggle, close, update(build), off }

import { esc, attrs } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { bestActHtml, leverTitle } from '../kit/acts.js';
import { names } from './alerts.js';

export const TITLES = Object.freeze({
  'owners-overdrawn': 'Overdrawn {Owners}', 'override-expiring': 'Expiring {Trade Overrides}', 'override-expired': 'Expired {Trade Overrides}',
  'command-rejected': 'Rejected {Decisions}', 'command-unknown': 'Unknown {Decisions}',
  panic: '{Bank Panic}', strain: '{Banking Strain}', 'continent-crisis': 'Continental {Banking Crisis}', 'bank-failure': '{Bank Failures}',
  'tax-crisis': '{Tax Crisis}', 'gold-drain': '{Gold Drain}',
  unemployment: 'High {Unemployment}', 'servants-dismissed': 'Dismissed {Servants}', 'plots-full': 'Full {Subsistence Farms}',
  'mine-exhausted': 'Exhausted {Deposits}', 'disease-pressure': 'High {Disease Pressure}', cholera: '{Cholera} Outbreak', famine: '{Famine}',
  'treasury-overdrawn': 'Overdrawn {Treasury}', 'works-advice': 'Lasting {Unemployment}', 'budget-act': '{Budget Acts}',
  'relations-hit': 'Damaged {Relations}', 'default-card': '{Debt} Decision', 'forced-budget': 'Forced {Budget}', 'law-enacted': '{Laws} Enacted',
  'campaign-stalled': 'Stalled {Law Enactment}', 'campaign-failed': 'Failed {Law Enactment}', 'reserves-short': 'Short {Reserves}',
  agreement: 'New {Agreements}', bloc: '{Power Blocs}', 'agreement-strained': 'Strained {Agreements}', 'embassy-ended': 'Ended {Embassy}', 'tariff-war': '{Tariff War}', 'secession-vote': '{Secession} Vote',
  'general-strike': '{General Strike}', strike: '{Strikes}', 'bread-riot': '{Bread Riots}', defiant: 'Defiant {Interest Groups}',
  'group-angry': 'Angry {Interest Groups}', temperament: 'New {Interest Group} Leaders', 'regime-fall': 'Fallen {Government}',
  'movement-formed': 'New {Political Movement}', 'revolution-brewing': 'Brewing {Revolution}', revolution: '{Revolution}', 'regime-danger': '{Regime} in Danger',
  'methods-law': 'Forbidden {Production Methods}', 'methods-auto': 'Changed {Production Methods}', 'research-idle': 'Unused {Innovation}',
  'fork-open': 'Open {Paths}', 'creditors-restless': 'Restless {Creditors}', receivership: '{Receivership}', collapse: '{Collapse}',
  'game-over': 'Game Over', 'event-card': 'Pending {Events}', 'shortage-forecast': 'Coming {Shortages}', 'debt-nearing': 'Rising {Debt}',
  'service-nearing': 'Heavy {Debt Service}', 'overheat-nearing': 'Overheating {Credit}', 'rent-squeeze': 'Rising {Rents}',
  'bread-dear': 'Expensive {Staples}', gazette: '{Gazette}',
});
const titleOf = (kind) => TITLES[kind] ?? String(kind).replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const CONCEPTS = [...new Set([...Object.values(TITLES).flatMap((t) => [...t.matchAll(/\{([^}]+)\}/g)].map((m) => m[1])),
  'Standard of Living', 'Pops', 'Market', 'Bank Rate', 'Subsistence Farming', 'Interest Group', 'starving', 'severely'])].sort((a, b) => b.length - a.length);
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** titleHtml(kind): the title, its {concept} orange. */
export function titleHtml(kind) {
  return esc(titleOf(kind)).replace(/\{([^}]+)\}/g, '<span class="cs-c">$1</span>');
}

/** markText(text, places): one pass over the raw text; places pale gold, concepts orange, figures bright. */
export function markText(text, places = []) {
  const P = [...new Set(places.filter((p) => p && p !== '?'))].sort((a, b) => b.length - a.length);
  const alts = [...P.map((p) => `(?<p>${reEsc(p)})`), `(?<c>\\b(?:${CONCEPTS.map(reEsc).join('|')})\\b)`, '(?<n>[£$]?-?\\d[\\d,.]*(?:%|[kKM]\\b|×)?)'];
  const re = new RegExp(alts.map((a, i) => a.replace('(?<p>', `(?<p${i}>`)).join('|'), 'g');
  let out = '', at = 0;
  for (const m of String(text).matchAll(re)) {
    out += esc(text.slice(at, m.index));
    const g = m.groups, cls = Object.keys(g).find((k) => g[k] != null)?.[0];
    out += `<span class="cs-${cls}">${esc(m[0])}</span>`;
    at = m.index + m[0].length;
  }
  return out + esc(String(text).slice(at));
}

export const rowKey = (a) => String(a.state ?? a.nation ?? a.with ?? a.good ?? a.group ?? a.building ?? '');

export function situationGroups(list) {
  const by = new Map();
  for (const a of list) {
    let g = by.get(a.kind);
    if (!g) { g = { kind: a.kind, sev: a.info.sev, info: a.info, rows: new Map(), top: -Infinity }; by.set(a.kind, g); }
    const k = rowKey(a), o = g.rows.get(k);
    if (!o || (a.index ?? 0) >= (o.index ?? 0)) g.rows.set(k, a);
    if ((a.index ?? 0) >= g.top) { g.top = a.index ?? 0; g.info = a.info; g.sev = a.info.sev; }
  }
  const order = { red: 0, amber: 1, blue: 2 };
  return [...by.values()].map((g) => ({ ...g, rows: [...g.rows.values()].sort((x, y) => (y.index ?? 0) - (x.index ?? 0)) }))
    .sort((x, y) => order[x.sev] - order[y.sev] || y.top - x.top);
}

function rowHtml(a, N, tables, tri) {
  const [go, ...more] = a.info.levers;
  const places = [a.state != null ? N.state(a.state) : null, a.nation != null ? N.nation(a.nation) : null, a.with != null ? N.nation(a.with) : null, a.good != null ? N.good(a.good) : null];
  const x = tri?.find((t) => t.state === a.state);
  const tip = x ? `Cause: ${x.text}.${x.best ? ` ${leverTitle(x.best)}` : ''}` : go ? `Open ${go.label}` : '';
  const levers = more.filter((l) => !l.acts).map((l) => `<button type="button" class="cs-lv" title="Open ${esc(l.label)}"${attrs({ 'data-open': l.screen, 'data-args': JSON.stringify(l.args ?? {}) })}>${icon(l.icon)}</button>`).join('');
  const why = a.whyRef ?? (a.index >= 0 ? `alert:${a.index}` : null);
  return `<div class="cs-r" data-kind="${esc(a.kind)}" data-key="${esc(rowKey(a))}"${go && !go.acts ? attrs({ 'data-open': go.screen, 'data-args': JSON.stringify(go.args ?? {}) }) : ''}${tip ? ` title="${esc(tip)}"` : ''}>`
    + `<span class="cs-rt">${markText(a.info.text, places)}</span>`
    + (x?.best ? `<span class="cs-act">${bestActHtml(tables, x.best, { main: true })}</span>` : '')
    + `<span class="cs-ra">${levers}${why ? `<button type="button" class="cs-lv" data-why="${esc(why)}" title="Why?">${icon('why')}</button>` : ''}`
    + `<button type="button" class="cs-x" data-cs-x="1" title="Dismiss" aria-label="dismiss">${icon('close')}</button></span></div>`;
}

export function situationHtml(list, { tables = null, triage = null, folded = new Set(), meId = null } = {}) {
  const N = names(tables, meId), groups = situationGroups(list);
  if (!groups.length) return '<p class="cs-none">Nothing needs you right now.</p>';
  return groups.map((g) => {
    const f = folded.has(g.kind);
    return `<section class="cs-g${f ? ' folded' : ''}" data-sev="${g.sev}" data-kind="${esc(g.kind)}">`
      + `<button type="button" class="cs-gh" data-cs-fold="${esc(g.kind)}" aria-expanded="${!f}"><span class="cs-chev" aria-hidden="true"></span>`
      + `${icon(g.info.icon, { size: 26 })}<span class="cs-gt">${titleHtml(g.kind)}</span><b class="cs-n tn-${g.sev}">${g.rows.length}</b></button>`
      + `<div class="cs-rows">${g.rows.map((a) => rowHtml(a, N, tables, g.kind === 'famine' ? triage : null)).join('')}</div></section>`;
  }).join('');
}

// ------------------------------------------------------------------ popover

const CSS = `
.cs { position: fixed; z-index: 70; width: 470px; max-width: calc(100vw - 20px); display: flex; flex-direction: column; font-family: var(--serif);
  background: linear-gradient(180deg, #2d2f36 0%, #24262c 100%); border: 2px solid #8a7340; border-radius: 3px;
  box-shadow: 0 12px 34px #000d, inset 0 0 0 1px #000a, inset 0 0 40px #0006; }
.cs[hidden] { display: none; }
.cs-h { display: flex; align-items: center; padding: 12px 18px 10px; border-bottom: 1px solid #00000090; box-shadow: 0 1px 0 #ffffff12;
  background: linear-gradient(180deg, #34363d, #292b31); font: 600 21px/1.1 var(--serif); color: #f0e7d0; letter-spacing: .01em; text-shadow: 0 1px 2px #000; }
.cs-b { overflow-y: auto; padding: 8px 12px 14px 8px; scrollbar-width: thin; scrollbar-color: #3f6f7a #15171b; }
.cs-g + .cs-g { margin-top: 10px; }
.cs-gh { display: flex; align-items: center; gap: 12px; width: 100%; padding: 9px 14px 9px 12px; border: none; border-radius: 0; box-shadow: inset 0 1px 0 #ffffff14, 0 1px 2px #0008;
  background: linear-gradient(90deg, #4a423a 0%, #3b3630 55%, #2f2c29 100%); font: 400 21px/1.15 var(--serif); color: #d8cfbb; text-align: left; text-shadow: 0 1px 2px #000; }
.cs-gh:hover:not([disabled]) { background: linear-gradient(90deg, #574d42 0%, #453f37 55%, #36322e 100%); }
.cs-chev { flex: none; width: 11px; height: 11px; margin: -4px 4px 0 4px; border-right: 3.5px solid var(--gold); border-bottom: 3.5px solid var(--gold); transform: rotate(45deg); filter: drop-shadow(0 1px 1px #000); }
.cs-g.folded .cs-chev { transform: rotate(-45deg); margin-top: 0; }
.cs-gt { flex: 1; min-width: 0; }
.cs-gh .cs-n { margin-left: auto; font: 700 19px/1 var(--serif); color: #f4ecd6; }
.cs-gh .tn-red { color: #ff9b8a; }
.cs-rows { display: flex; flex-direction: column; gap: 7px; padding: 9px 0 4px 36px; }
.cs-g.folded .cs-rows { display: none; }
.cs-r { position: relative; padding: 10px 40px 10px 15px; border: 1px solid #0d1119; border-radius: 3px; cursor: pointer;
  background: linear-gradient(180deg, #3d4c66 0%, #2e3b53 48%, #232e42 100%);
  box-shadow: inset 0 1px 0 #ffffff2e, inset 0 -2px 0 #00000070, 0 2px 4px #000a; font: 17.5px/1.36 var(--serif); color: #ebe5d7; text-shadow: 0 1px 1px #000; }
.cs-r:hover { border-color: #a58a4c; background: linear-gradient(180deg, #485a7a 0%, #36466a 48%, #29364f 100%); }
.cs-p { color: #f4e3a6; } .cs-c { color: #eba25c; } .cs-n { color: #fbf6ea; }
.cs-ra { position: absolute; right: 5px; top: 50%; transform: translateY(-50%); display: flex; gap: 2px; align-items: center; opacity: 0; pointer-events: none; transition: opacity .12s; }
.cs-r:hover .cs-ra { opacity: 1; pointer-events: auto; }
.cs-ra button { padding: 2px 4px; background: #1a2232e6; border: 1px solid #5b6a86; box-shadow: none; color: #d9d2c0; }
.cs-ra .cs-x { background: none; border: none; color: #c8bea4; font-size: 18px; }
.cs-ra .cs-x:hover { color: #fff; }
.cs-act { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.cs-act button { font-size: 13px; padding: 2px 9px; }
.cs-none { margin: 14px 10px; color: #a99f86; font-style: italic; }
`;
function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-situation')) return;
  const s = document.createElement('style'); s.id = 'css-situation'; s.textContent = CSS; document.head.append(s);
}

const FOLD_KEY = 'lon.situation.folded';
function readFolded() { try { return new Set(JSON.parse(localStorage.getItem(FOLD_KEY) ?? '[]')); } catch { return new Set(); } }

/** installSituation(ctx, hooks): the popover under the medallions. The bus 'situation' event ({ sev }) toggles it. */
export function installSituation(ctx, { dismissRow, snooze, refresh }) {
  if (typeof document === 'undefined') return { isOpen: () => false, toggle() {}, close() {}, update() {}, off() {}, folded: new Set() };
  injectCss();
  const host = document.getElementById('app') ?? document.body;
  const pop = document.createElement('div');
  pop.className = 'cs'; pop.hidden = true; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Current Situation');
  pop.innerHTML = '<div class="cs-h">Current Situation</div><div class="cs-b"></div>';
  host.append(pop);
  const body = pop.querySelector('.cs-b'), folded = readFolded();
  let want = null;
  const place = () => {
    const r = document.getElementById('tb-badges')?.getBoundingClientRect();
    const w = pop.offsetWidth || 470, top = r ? r.bottom + 6 : 90;
    const left = r ? Math.max(10, Math.min(window.innerWidth - w - 10, r.left + r.width / 2 - w / 2)) : window.innerWidth - w - 20;
    Object.assign(pop.style, { top: `${top}px`, left: `${left}px`, maxHeight: `${Math.max(240, window.innerHeight - top - 90)}px` });
  };
  const api = {
    folded,
    isOpen: () => !pop.hidden,
    close() { pop.hidden = true; },
    toggle(sev = null) {
      if (!pop.hidden && (sev == null || sev === want)) { pop.hidden = true; return; }
      want = sev; pop.hidden = false; place(); refresh();
      const sec = sev && body.querySelector(`.cs-g[data-sev="${sev}"]`);
      if (sec) body.scrollTop = sec.offsetTop - body.offsetTop;
    },
    update(build) { if (!pop.hidden) { const y = body.scrollTop; body.innerHTML = build(folded); body.scrollTop = y; } },
  };
  const onClick = (e) => {
    const f = e.target.closest('[data-cs-fold]');
    if (f) {
      const k = f.dataset.csFold; if (folded.has(k)) folded.delete(k); else folded.add(k);
      try { localStorage.setItem(FOLD_KEY, JSON.stringify([...folded])); } catch { /* private mode */ }
      f.closest('.cs-g')?.classList.toggle('folded', folded.has(k)); f.setAttribute('aria-expanded', String(!folded.has(k)));
      return;
    }
    const row = e.target.closest('.cs-r');
    if (e.target.closest('[data-cs-x]') && row) { e.stopPropagation(); dismissRow(row.dataset.kind, row.dataset.key); return; }
    if (e.target.closest('[data-why]')) { pop.hidden = true; return; }        // the Why? link (alerts.js / app.js open the drawer)
    if (e.target.closest('[data-order]')) return;                               // an acting button: stays open to show it worked
    if (e.target.closest('[data-open]')) pop.hidden = true;                     // the router (app.js) opens the screen
  };
  const onCtx = (e) => { const row = e.target.closest('.cs-r'); if (row) { e.preventDefault(); snooze(row.dataset.kind); } };
  const onDown = (e) => { if (!pop.hidden && !pop.contains(e.target) && !e.target.closest('#tb-badges')) pop.hidden = true; };
  const onWhy = (e) => { const w = e.target.closest('.cs [data-why]'); if (w) { e.stopPropagation(); ctx.bus.emit('whyLink', { ref: w.dataset.why }); ctx.why?.(w.dataset.why); pop.hidden = true; } };
  pop.addEventListener('click', onWhy, true); pop.addEventListener('click', onClick); pop.addEventListener('contextmenu', onCtx);
  document.addEventListener('mousedown', onDown);
  const offBus = ctx.bus.on('situation', (p) => api.toggle(p?.sev ?? null));
  api.off = () => { offBus?.(); document.removeEventListener('mousedown', onDown); pop.remove(); };
  return api;
}
