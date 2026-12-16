// Building page (P9 U4; specs/P9-screens.md s.8 T4). Profit ledger (`bprofit:b`), use (`buse:b`), staff (P4), idle chip
// with the decay timer (`decay:b`), capacity bar with the worn part hatched ("−x%"), method cards (profit per method
// needs the owed P1 helper `methodProfit`: locked), loans, owners. Change method / subsidise / guarantee / expand are
// owed commands (P5 / P6): disabled with a lock + "not yet" (R4), never a dead click.
// Reads the `building` detail and the explain entries once a week while open, plus the B snapshot arrays.
// P10 (specs/P10-employment.md s.5-6, s.12.5): its own wage (`bWage`, `bwage:b`), margin (`bMargin`, `bmargin:b`),
// reserve (`bReserve`, `breserve:b`), staff employed / needed (`bEmp` / `bNeed`) and what it does next with its
// staff: hiring, paused, cutting wages, laying off, riding out (`bstaff:b`, a chip in the outlook's tone).
//
// args: { building?: id | index (default: the first building in the player's states) }
// Pure parts (Node-testable): buildingIndex(store, args, me), headerHtml(...), ledgerHtml(entry), pageHtml(...), idleChip(...).

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { value, notYet, lockChip, chip, goodChip } from '../kit/chips.js';
import { capacityBar } from '../kit/bar.js';
import { pct, num, ok, MINUS } from '../kit/fmt.js';
import { table } from '../kit/table.js';
import { entryLines } from '../kit/tooltip.js';
import { goodName, stateName, nationName } from '../kit/pricetip.js';

export const id = 'building';

/** Owed actions (R4): label, icon, who owes the command. */
export const OWED_ACTIONS = Object.freeze([
  { id: 'method', label: 'Change method', icon: 'gear-run', owed: 'P5/P6 setMethod' },
  { id: 'subsidise', label: 'Subsidise', icon: 'coin', owed: 'P5 budget' },
  { id: 'guarantee', label: 'Guarantee', icon: 'shield', owed: 'P5 budget' },
  { id: 'expand', label: 'Expand', icon: 'crane', owed: 'P5/P6 build' },
]);

const OWNER_TYPE = { 1: 'a building', 2: 'households', 3: 'private owners (Gentry and Proprietors)', 4: 'the state', 5: 'traders', 7: 'overseas' };

/** buildingIndex(store, args, me) -> index in lists.buildings (B axis); default: first building in an own state. */
export function buildingIndex(store, args, me) {
  const list = store.lists?.buildings ?? [];
  const a = args?.building;
  if (typeof a === 'number' && a >= 0 && a < list.length) return a;
  if (typeof a === 'string') {
    if (/^\d+$/.test(a) && Number(a) < list.length) return Number(a);
    const i = list.findIndex((b) => b.id === a);
    if (i >= 0) return i;
  }
  const sn = store.static?.stateNation ?? [];
  const own = list.findIndex((b) => sn[b.state] === me);
  return own >= 0 ? own : list.length ? 0 : -1;
}

/** idleChip(A, i, bid) -> idle share > 0 ⇒ --warn "idle" + timer (decay explain); closed / mothballed words. */
export function idleChip(A, i, bid) {
  if (A.bClosed?.[i]) return chip('neg', 'closed', { icon: 'cross' });
  const run = A.bRun?.[i];
  const parts = [];
  if (A.bMothballed?.[i]) parts.push(chip('info', 'mothballed', { icon: 'gear-idle' }));
  if (ok(run) && run < 1 && (A.bBuilt?.[i] ?? 0) > 0) parts.push(chip('warn', `idle ${pct(1 - run)}`, { icon: 'timer', explain: `decay:${bid}`, title: 'idle capacity wears out: see the decay ledger' }));
  return parts.join(' ') || chip('pos', 'running', { icon: 'gear-run' });
}

/** Staff outlook chip tones and icons by outlook id (worker/explain/staff.js STAFF_OUTLOOK; unknown ids: neutral). */
export const OUTLOOK_TONE = Object.freeze({
  idle: ['neutral', 'gear-idle'], plot: ['neutral', 'plot'], public: ['info', 'treasury'], new: ['info', 'hire'], cut: ['neg', 'layoff'],
  layoff: ['neg', 'layoff'], losing: ['warn', 'reserve'], ride: ['warn', 'reserve'], trim: ['warn', 'layoff'], raise: ['pos', 'hire'],
  hiring: ['pos', 'hire'], paused: ['warn', 'timer'], staffed: ['pos', 'check'], holding: ['neutral', 'gauge'],
});

/** outlookChip(entry, bid) -> the bstaff entry as a chip (word in its tone + icon, explain bstaff:b), or loading / not yet. */
export function outlookChip(entry, bid) {
  if (!entry) return `<span class="na">${icon('timer')}loading</span>`;
  if (entry.error || entry.value == null) return notYet();
  const [k, ic] = OUTLOOK_TONE[entry.outlook] ?? ['neutral', 'hard-hat'];
  const text = entry.wait > 0 ? `${entry.value} (next step in ${entry.wait} wk)` : String(entry.value);
  return chip(k, text, { icon: ic, explain: `bstaff:${bid}` });
}

/** ledgerHtml(entry) -> an Explain entry as rows (exact-sum display from the kit), or "not yet". */
export function ledgerHtml(entry) {
  if (!entry) return `<p class="na">${icon('timer')}loading…</p>`;
  if (entry.error) return `<p>${notYet()} <small>${esc(entry.error)}</small></p>`;
  if (entry.pending) return `<p>${notYet()}</p>`;
  const { rows, total } = entryLines(entry);
  return `<div class="bd-ledger" data-explain-id="${esc(entry.id)}">${rows.map((r) => `<div class="bd-row${r.info ? ' info' : ''}">${icon(r.icon ?? 'info')}<span>${esc(r.label)}</span><b class="num">${esc(r.text)}</b></div>`).join('')}`
    + `<div class="bd-row tot"><span>${icon(entry.icon?.startsWith('b-') ? 'coin' : entry.icon ?? 'info')}${esc(entry.title)}</span><b class="num ex" data-explain="${esc(entry.id)}" tabindex="0">${esc(total)}</b></div>`
    + (entry.hint ? `<div class="bd-hint">${icon('info')}${esc(entry.hint)}</div>` : '') + '</div>';
}

/** headerHtml(store, tables, i) -> title, state link, owner, status chips. */
export function headerHtml(store, tables, i) {
  const b = store.lists.buildings[i], A = store.snap?.arrays ?? {};
  const typeName = tables?.buildings?.rows?.find((r) => r.id === b.type)?.name ?? (b.type === 'plots' ? 'Family plots' : b.type);
  const sid = store.static.ids.states[b.state];
  return `<h2>${icon(b.type === 'plots' ? 'plot' : `b-${b.type}`, { size: 20, label: typeName })}${esc(typeName)} <small>${esc(b.id)}</small></h2>`
    + `<button type="button" data-open="state" data-args='${esc(JSON.stringify({ state: sid, tab: 'buildings' }))}'>${icon('state')}${esc(stateName(tables, sid))}</button>`
    + idleChip(A, i, b.id);
}

/** pageHtml(store, tables, me, i, d) -> the page body. d = { rec, bprofit, buse, decay, bstaff } (detail replies; any may be null). */
export function pageHtml(store, tables, me, i, d = {}) {
  const b = store.lists.buildings[i], A = store.snap?.arrays ?? {}, bid = b.id;
  const rec = d.rec && !d.rec.error ? d.rec : null;
  const built = A.bBuilt?.[i], cap = A.bCap?.[i];
  const lost = ok(built) && built > 0 && ok(cap) ? Math.max(0, built - cap) / built : null;
  const capBlock = `<div class="bd-block"><h3>${icon('gear-run')}Capacity</h3>${capacityBar(cap, built)}`
    + `<div class="bd-kv">${icon('gear-run')}<span>Built</span>${value(built, 'qty', { icon: 'gear-run' })}</div>`
    + `<div class="bd-kv">${icon('wrench')}<span>Lost to wear</span>${lost == null ? notYet() : lost > 0 ? `<span class="num tn tn-warn">${icon('wrench')}${MINUS}${esc(pct(lost))}</span>` : `<span class="num">±0</span>`}</div>`
    + `<div class="bd-kv">${icon('timer')}<span>Wear while idle</span>${idleChip(A, i, bid)}</div>`
    + `<div class="bd-kv">${icon('wrench')}<span>Lost this month</span>${value(A.bDecay?.[i], 'qty', { icon: 'wrench', explain: `decay:${bid}` })}</div></div>`;
  const profit = `<div class="bd-block"><h3>${icon('coin')}Profit this week</h3>${ledgerHtml(d.bprofit)}</div>`;
  const use = `<div class="bd-block"><h3>${icon('gear-run')}In use</h3>${ledgerHtml(d.buse)}</div>`;
  // staff: the P1 staff fill; P10 per-building wage, margin, reserve, employed / needed and the hiring / lay-off outlook
  const p10 = !!A.bWage && !b.plot;
  const staff = `<div class="bd-block"><h3>${icon('worker')}Staff and pay</h3>`
    + (p10 ? `<div class="bd-kv">${icon('hire')}<span>Hiring and lay-offs</span>${outlookChip(d.bstaff, bid)}</div>`
      + `<div class="bd-kv">${icon('coin')}<span>Wage a week (per Farmhand-equivalent)</span>${value(A.bWage?.[i], 'money', { explain: `bwage:${bid}` })}</div>`
      + `<div class="bd-kv">${icon('margin')}<span>Margin</span>${value(A.bMargin?.[i], 'pct', { icon: 'margin', explain: `bmargin:${bid}` })}</div>`
      + `<div class="bd-kv">${icon('reserve')}<span>Reserve (share of 4 weeks of costs)</span>${value(A.bReserve?.[i], 'pct', { icon: 'reserve', explain: `breserve:${bid}` })}</div>`
      + `<div class="bd-kv">${icon('worker')}<span>Employed / needed (staff units)</span><span>${value(A.bEmp?.[i], 'qty', { icon: 'worker', explain: `bstaff:${bid}` })} / ${value(A.bNeed?.[i], 'qty', { icon: 'hard-hat' })}</span></div>` : '')
    + `<div class="bd-kv">${icon('worker')}<span>Jobs filled</span>${rec ? value(rec.staffFill, 'pct', { icon: 'worker' }) : `<span class="na">${icon('timer')}loading</span>`}</div>`
    + `<div class="bd-kv">${icon('people')}<span>By profession</span>${A.pHead ? lockChip('not yet: building staff list (P4)') : notYet('staff by profession (P4)')}</div></div>`;
  // inputs held and their fill
  let held = `<p class="na">${icon('timer')}loading…</p>`;
  if (rec) {
    const ids = store.static.ids.goods;
    const goods = (rec.heldByGood ?? []).map((q, g) => [ids[g], q]).filter(([, q]) => q > 0);
    held = goods.length ? goods.map(([g, q]) => goodChip(g, goodName(tables, g), { amount: q })).join(' ') : `<span>${icon('info')}nothing held</span>`;
  }
  const method = `<div class="bd-block"><h3>${icon('gear-run')}Method</h3>`
    + `<div class="bd-kv">${icon('gear-run')}<span>Now</span><span>${esc(b.method ?? 'standard')}</span></div>`
    + `<div class="bd-kv">${icon('coin')}<span>Profit per method at local prices</span>${lockChip('not yet: methodProfit (P1)')}</div></div>`;
  let loans = `<p class="na">${icon('timer')}loading…</p>`;
  if (rec) {
    loans = table({ cols: [{ key: 'k', label: 'Loan', icon: 'bank' }, { key: 'p', label: 'Owed', icon: 'coin', num: true }, { key: 'r', label: 'Rate', icon: 'trend', num: true },
      { key: 'w', label: 'A week', icon: 'coin', num: true }, { key: 'a', label: 'Arrears', icon: 'warning', num: true }],
    rows: (rec.loans ?? []).map((L) => ({ key: String(L.id), cells: {
      k: `${icon('bank')}${esc(L.kind ?? 'loan')}${L.foreign ? ` ${chip('info', 'foreign', { icon: 'flag' })}` : ''}`,
      p: value(L.principal, 'money'), r: value(L.rate, 'pct', { icon: 'trend' }), w: value(L.weekly, 'money'),
      a: L.arrears > 0 || L.missedMonths > 0 ? `<span class="num tn tn-warn">${icon('warning')}${esc(num(L.arrears, 2))}${L.missedMonths ? ` · ${esc(num(L.missedMonths))} months missed` : ''}</span>` : `<span class="num">±0</span>` } })),
    empty: 'No loans' });
  }
  const debt = `<div class="bd-kv">${icon('coin')}<span>Debt (loans + arrears)</span>${value(A.bDebt?.[i], 'money')}</div>`;
  let owners = `<p class="na">${icon('timer')}loading…</p>`;
  if (rec?.owners) {
    const nid = store.static.ids.nations[rec.owners.nation];
    owners = `<div class="bd-kv">${icon('flag')}<span>Nation</span><span>${esc(nationName(tables, nid))}</span></div>`
      + `<div class="bd-kv">${icon('ig')}<span>Owned by</span><span>${esc(OWNER_TYPE[rec.owners.type] ?? String(rec.owners.type ?? 'owners'))}</span></div>`;
  }
  const cash = `<div class="bd-kv">${icon('coin')}<span>Cash</span>${value(A.bCash?.[i], 'money')}</div>`;
  const acts = `<div class="bd-acts">${OWED_ACTIONS.map((x) => `<button type="button" disabled title="not yet: ${esc(x.owed)}">${icon(x.icon)}${esc(x.label)} ${lockChip('not yet')}</button>`).join('')}</div>`;
  return `${acts}<div class="bd-cols">${profit}${use}${capBlock}${staff}`
    + `<div class="bd-block"><h3>${icon('crate')}Goods held</h3>${held}</div>${method}`
    + `<div class="bd-block"><h3>${icon('bank')}Loans</h3>${debt}${loans}</div>`
    + `<div class="bd-block"><h3>${icon('ig')}Owners</h3>${owners}${cash}</div></div>`;
}

// ---------------------------------------------------------------- browser part

const CSS = `
.bd-head { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-bottom: 8px; }
.bd-head h2 { margin: 0; font-size: 18px; display: flex; gap: 8px; align-items: center; }
.bd-head h2 small { color: var(--dim); font-weight: 400; font-size: 12px; }
.bd-cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 12px; align-items: start; }
.bd-block { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; overflow-x: auto; }
.bd-block h3 { margin: 0 0 6px; font-size: 15px; display: flex; gap: 6px; align-items: center; }
.bd-row, .bd-kv { display: flex; gap: 6px; align-items: center; padding: 2px 0; flex-wrap: wrap; }
.bd-row span, .bd-kv > span:first-of-type { flex: 1; }
.bd-row.info { color: var(--dim); }
.bd-row.tot { border-top: 1px solid var(--line); margin-top: 3px; padding-top: 4px; font-weight: 700; }
.bd-row.tot span { display: inline-flex; gap: 5px; align-items: center; }
.bd-hint { color: var(--dim); display: flex; gap: 5px; align-items: center; font-size: 12px; margin-top: 3px; }
.bd-acts { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
`;
function injectCss(key, css) {
  if (typeof document === 'undefined' || document.getElementById(key)) return;
  const st = document.createElement('style'); st.id = key; st.textContent = css; document.head.append(st);
}

let el = null, ctxR = null, bi = -1, d = {}, dWeek = -1, busy = false;

async function fetchAll(force = false) {
  if (!el || busy || bi < 0) return;
  const store = ctxR.store;
  if (!force && dWeek === store.week) return;
  busy = true;
  const want = bi, bid = store.lists.buildings[want].id;
  const get = (what, x) => ctxR.detail(what, x).catch((e) => ({ error: e.message }));
  try {
    const [rec, bprofit, buse, decay, bstaff] = await Promise.all([get('building', String(want)), get('explain', `bprofit:${bid}`), get('explain', `buse:${bid}`),
      get('explain', `decay:${bid}`), get('explain', `bstaff:${bid}`)]);
    if (want === bi) { d = { rec, bprofit, buse, decay, bstaff }; dWeek = store.week; }
  } finally { busy = false; }
  draw();
}

function draw() {
  if (!el || !ctxR.store.snap) return;
  if (bi < 0) { el.querySelector('.bd-head').innerHTML = `<h2>${icon('building', { size: 20 })}Building</h2>`; el.querySelector('.bd-body').innerHTML = `<p>${icon('info')}No buildings on this map yet.</p>`; return; }
  el.querySelector('.bd-head').innerHTML = headerHtml(ctxR.store, ctxR.tables, bi);
  el.querySelector('.bd-body').innerHTML = pageHtml(ctxR.store, ctxR.tables, ctxR.me, bi, d);
}

export function mount(target, ctx) {
  injectCss('css-building', CSS);
  el = target; ctxR = ctx; d = {}; dWeek = -1;
  bi = buildingIndex(ctx.store, ctx.args, ctx.me);
  el.innerHTML = `<section class="bd" data-screen="building"><div class="bd-head"></div><div class="bd-body"></div></section>`;
  if (bi >= 0) ctx.bus.emit('select', { type: 'building', id: ctx.store.lists.buildings[bi].id });
  if (ctx.store.snap) { draw(); fetchAll(true); }
}

export function update(snap, ctx) {
  if (!el) return;
  ctxR = { ...ctxR, ...ctx };
  draw();
  fetchAll(false);
}

export function unmount() { el = null; d = {}; }
