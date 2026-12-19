// Food Security tab of the Population screen (Victoria 3's market panel "Food Security" tab). Pure HTML builders over a model
// (Node-testable, as population.js); the screen module only fetches the data and routes the clicks.
// Definition and numbers: core/pop/starve.js (docs: design/population-migration.md): a group starves under 40% food security (households.fE),
// severely under 20%; a state is in famine at 35% of its people starving and 15% severely.
//
//   foodSecModel({ tables, snap, statik, me, detail, triage, filter }) -> model     (detail = the worker's 'foodsec' detail, triage = 'famine' detail)
//   foodSecHtml(model, { tables, shut }) -> the tab body
//   foodSecBadge(model) -> number of the player's states in famine (the tab badge)

import { esc, attrs } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { chip } from '../kit/chips.js';
import { pct, kHeads, qtyText, num, money } from '../kit/fmt.js';
import { bestActHtml } from '../kit/acts.js';
import { POP } from '../../core/pop/params.js';
import { HARVEST } from '../../core/events/harvest.js';
import { goodName, stateName } from '../kit/pricetip.js';

export const FOOD_NEED = 'staple_food';
export const FAMINE_TIP = `A Famine is the result of a large part of the population in a state suffering from starvation. It is primarily a political classification: the people suffer from starvation whether or not a famine is declared, but a famine opens laws and decisions that a state in plain hunger does not. A famine is declared in a state if at least ${Math.round(POP.FAM_SHARE * 100)}% of the population is starving and at least ${Math.round(POP.FAM_SEVERE * 100)}% is suffering from severe starvation. Starving: food security under ${Math.round(POP.STARVE * 100)}%. Severe starvation: under ${Math.round(POP.SEVERE * 100)}%. Starvation cuts births and raises deaths.`;

const lower = (s) => String(s ?? '').toLowerCase();
const okn = (v) => typeof v === 'number' && Number.isFinite(v);
const nav = (screen, args) => attrs({ 'data-open': screen, 'data-args': JSON.stringify(args ?? {}) });
const tip = (lines) => esc([].concat(lines).filter(Boolean).join('\n'));

/** stapleGoods(tables) -> [{ id, name, weight }] the goods of the staple food need, in the table's order. */
export function stapleGoods(tables) {
  const need = (tables?.needs?.rows ?? []).find((r) => r.id === FOOD_NEED);
  return (need?.goods ?? []).map((x) => ({ id: x.good, name: goodName(tables, x.good), weight: x.weight ?? 1 }));
}

/** harvestRows(detail, sel, names) -> [{ key, name, icon, states, intensity (% change of yield, signed) }] active conditions in the filtered states. */
export function harvestRows(detail, sel, goodName = (id) => id) {
  const hv = detail?.harvest;
  if (!hv?.on || !sel.length) return [];
  const rows = [], by = new Map();
  for (const x of sel) {
    const st = hv.states?.[x.id];
    if (!st) continue;
    if (st.disaster && st.disaster !== 'none') {
      const r = by.get(st.disaster) ?? { key: st.disaster, name: st.disaster[0].toUpperCase() + st.disaster.slice(1), icon: 'warning', states: 0, sum: 0 };
      r.states++; r.sum += (st.dMult - 1) * 100; by.set(st.disaster, r);
    }
    if (okn(st.q) && st.q <= HARVEST.POOR_AT) {
      const r = by.get('poor') ?? { key: 'poor', name: 'Poor harvest', icon: 'grain', states: 0, sum: 0 };
      r.states++; r.sum += (st.q - 1) * 100; by.set('poor', r);
    }
  }
  rows.push(...by.values());
  if (hv.regime && hv.regime !== 'normal') rows.push({ key: hv.regime, name: hv.regime === 'wet' ? 'Wet run of years' : 'Dry run of years', icon: 'weather', states: sel.length, sum: HARVEST.RUN_SHIFT * 100 * sel.length });
  if (hv.blight) rows.push({ key: 'blight', name: `Blight (${goodName(hv.blight)})`, icon: 'warning', states: sel.length, sum: (HARVEST.BLIGHT_MULT - 1) * 100 * sel.length });
  return rows.map((r) => ({ key: r.key, name: r.name, icon: r.icon, states: r.states, intensity: r.states > 0 ? r.sum / r.states : 0 }));
}

/**
 * foodSecModel({ tables, snap, statik, me, detail, triage, filter }) -> the tab's numbers.
 * filter = { country: 'own' | 'all' | nation index, state: state id | null }. Every state with people is listed under states;
 * `sel` is the filtered subset. Fields read with ?. (R8): older snapshots give zeros.
 */
export function foodSecModel({ tables = null, snap = null, statik = null, me = 0, detail = null, triage = null, filter = {} } = {}) {
  const A = snap?.arrays ?? {}, sids = statik?.ids?.states ?? [], sn = statik?.stateNation ?? [], gids = statik?.ids?.goods ?? [], nG = gids.length;
  const nS = sids.length, nP = statik?.ids?.professions?.length ?? 0, head = A.pHead && nP > 0 && A.pHead.length === nS * nP ? A.pHead : null;
  const nat = (n) => tables?.nations?.rows?.[n]?.name ?? statik?.ids?.nations?.[n] ?? String(n);
  const sname = (s) => (sids[s] != null ? stateName(tables, sids[s]) : String(s));
  const states = [];
  for (let s = 0; s < nS; s++) {
    let people = 0;
    if (head) for (let p = 0; p < nP; p++) people += head[s * nP + p] || 0;
    if (!(people > 0)) continue;
    const starve = A.starveS?.[s] ?? 0, severe = A.severeS?.[s] ?? 0;
    states.push({ s, id: sids[s], name: sname(s), nation: sn[s], people, starve, severe, famine: A.famineS?.[s] > 0 ? 1 : 0, fed: A.fed?.[s] });
  }
  const country = filter.country ?? 'own';
  const inCountry = (x) => country === 'all' || (country === 'own' ? x.nation === me : x.nation === country);
  const pool = states.filter(inCountry);
  const stateId = pool.some((x) => x.id === filter.state) ? filter.state : null;
  const sel = stateId ? pool.filter((x) => x.id === stateId) : pool;
  const nations = [...new Set(states.map((x) => x.nation))].sort((a, b) => (a === me ? -1 : b === me ? 1 : String(nat(a)).localeCompare(String(nat(b))))).map((n) => ({ n, name: nat(n) }));
  const goods = stapleGoods(tables);
  // goods table: price = demand-weighted mean over the filtered states' markets; sell = supply, buy = demand (snapshot per state x good);
  // short = rationed (A.band +1, every stock in the state empty) in at least one filtered state: the test the Market screen uses
  const rows = goods.map((g) => {
    const gi = gids.indexOf(g.id);
    let sell = 0, buy = 0, pw = 0, pn = 0, pu = 0, px = 0, ration = 0;
    if (gi >= 0 && A.price) for (const x of sel) {
      const i = x.s * nG + gi, d = A.demand?.[i] ?? 0;
      sell += A.supply?.[i] ?? 0; buy += d;
      if ((A.band?.[i] ?? 0) > 0) ration++;
      if (okn(A.price[i])) { pw += d; pn += d * A.price[i]; pu++; px += A.price[i]; }
    }
    const price = pw > 0 ? pn / pw : pu > 0 ? px / pu : null;
    return { id: g.id, name: g.name, price, sell, buy, balance: sell - buy, short: ration > 0, priced: buy > 0 && sell < buy * 0.98 && !(ration > 0) };
  });
  // contribution: what the households of the filtered states bought of each good (worker 'foodsec' detail, households' own orders filled).
  // No purchases read yet (first week, older worker): the bar says so rather than guess.
  const bought = goods.map((g) => sel.reduce((a, x) => a + (detail?.bought?.[x.id]?.[g.id] ?? 0), 0));
  const haveBought = bought.some((q) => q > 0);
  const basis = haveBought ? bought : goods.map(() => 0);
  const tot = basis.reduce((a, b) => a + b, 0);
  const contribution = goods.map((g, i) => ({ id: g.id, name: g.name, qty: haveBought ? bought[i] : null, share: tot > 0 ? basis[i] / tot : 0 }));
  // starvation donut over the filtered people
  const people = sel.reduce((a, x) => a + x.people, 0);
  const starving = sel.reduce((a, x) => a + x.people * x.starve, 0), severe = sel.reduce((a, x) => a + x.people * x.severe, 0);
  const donut = { people, none: Math.max(0, people - starving), mild: Math.max(0, starving - severe), severe };
  const own = states.filter((x) => x.nation === me);
  const gname = (id) => goods.find((g) => g.id === id)?.name ?? goodName(tables, id);
  const list = sel.filter((x) => x.starve > 0).sort((a, b) => b.famine - a.famine || b.starve * b.people - a.starve * a.people);
  const trs = Array.isArray(triage) ? triage : null;
  const target = stateId ?? list[0]?.id ?? null;
  return { me, filter: { country, state: stateId }, nations, pool, sel, states, ownFamine: own.filter((x) => x.famine).length, famineNames: sel.filter((x) => x.famine).map((x) => x.name),
    rows, contribution, haveBought, donut, starving: list, harvest: harvestRows(detail, sel, gname), triage: trs, target, targetTriage: trs?.find((x) => x.state === target) ?? null,
    scopeName: stateId ? sel[0]?.name : country === 'all' ? 'all countries' : nat(country === 'own' ? me : country) };
}

/** foodSecBadge(model) -> how many of the player's states are in famine (the Food Security tab's badge). */
export const foodSecBadge = (model) => model?.ownFamine ?? 0;

// ---------------------------------------------------------------- pieces
function bannerHtml(m) {
  const n = m.famineNames.length, bad = n > 0;
  const title = bad ? `<span class="fs-gold">Famine</span> in ${esc(m.famineNames.join(', '))}` : `No Ongoing <span class="fs-gold">Famines</span>`;
  return `<div class="fs-banner${bad ? ' bad' : ''}" title="${esc(FAMINE_TIP)}" tabindex="0">${icon(bad ? 'warning' : 'check', { size: 26 })}<h2 class="fs-bt">${title}</h2>`
    + `<span class="fs-info" title="${esc(FAMINE_TIP)}">${icon('info', { size: 16 })}</span></div>`;
}

function filterHtml(m) {
  const copt = [`<option value="own"${m.filter.country === 'own' ? ' selected' : ''}>${esc(m.nations.find((x) => x.n === m.me)?.name ?? 'Your nation')}</option>`,
    `<option value="all"${m.filter.country === 'all' ? ' selected' : ''}>All Countries</option>`,
    ...m.nations.filter((x) => x.n !== m.me).map((x) => `<option value="${x.n}"${m.filter.country === x.n ? ' selected' : ''}>${esc(x.name)}</option>`)].join('');
  const sopt = [`<option value=""${!m.filter.state ? ' selected' : ''}>All States</option>`, ...m.pool.map((x) => `<option value="${esc(x.id)}"${m.filter.state === x.id ? ' selected' : ''}>${esc(x.name)}</option>`)].join('');
  return `<div class="fs-plate"><span class="fs-pt">${icon('grain', { size: 15 })}Staple Food Pop Need</span></div>`
    + `<div class="fs-filter"><label title="Show one country, or all of them">${icon('people', { size: 14 })}<select data-fs-country aria-label="Country">${copt}</select></label>`
    + `<label title="Show one state of the chosen country, or all of them">${icon('state', { size: 14 })}<select data-fs-state aria-label="State">${sopt}</select></label></div>`;
}

const gicon = (id, name) => icon(`g-${id}`, { size: 18, label: name });

function tableHtml(m) {
  const mx = Math.max(1e-9, ...m.rows.map((r) => Math.abs(r.balance)));
  const rows = m.rows.map((r) => {
    const w = Math.min(50, Math.abs(r.balance) / mx * 50), tone = r.balance < 0 ? 'neg' : r.balance > 0 ? 'pos' : 'dim';
    const bar = `<span class="fs-bal" title="Sell orders minus buy orders">${r.balance < 0 ? `<i class="neg" style="width:${w.toFixed(1)}%"></i>` : r.balance > 0 ? `<i class="pos" style="left:50%;width:${w.toFixed(1)}%"></i>` : ''}</span>`;
    const sign = r.balance < 0 ? '▼ ' : r.balance > 0 ? '▲ ' : '';
    return `<tr class="fs-row" ${nav('good', { good: r.id, ...(m.filter.state ? { state: m.filter.state } : {}) })} role="link" tabindex="0" title="${esc(`Open ${r.name}`)}">`
      + `<td class="fs-g">${gicon(r.id, r.name)}<span>${esc(r.name)}</span></td>`
      + `<td class="n" title="${tip(['Average price: the mean over the markets of the states shown, weighted by what each wants', 'Each state\'s own base price differs; see Local Prices on the good for the rise or fall against base'])}">${okn(r.price) ? esc(money(r.price)) : '—'}</td>`
      + `<td class="${r.short ? 'tn tn-neg' : 'fs-dim'}" title="${tip([r.short ? 'Short: in at least one of these states the price is at its +75% ceiling and buyers still go without' : r.priced ? `Orders unfilled below the price ceiling (priced out; the price can still rise): ${qtyText(r.sell)} offered against ${qtyText(r.buy)} wanted a week` : 'Every order is filled'])}">${r.short ? `${icon('warning', { size: 13 })}Shortage` : r.priced ? 'Priced out' : 'No Shortage'}</td>`
      + `<td class="n tn tn-${tone}" title="${tip([`Sell ${qtyText(r.sell)} minus buy ${qtyText(r.buy)} a week`])}">${sign}${esc(qtyText(Math.abs(r.balance)))}${bar}</td>`
      + `<td class="n" title="Goods offered for sale a week">${esc(qtyText(r.sell))}</td><td class="n" title="Goods wanted a week">${esc(qtyText(r.buy))}</td></tr>`;
  }).join('');
  return `<table class="fs-t kt"><caption>Staple Food consists of the following substitutable goods</caption>`
    + `<thead><tr><th>Good</th><th class="n" title="Average price per unit over the states shown, weighted by demand">Avg price</th><th>Shortage</th><th class="n" title="Sell minus buy orders">Balance</th><th class="n" title="Sell orders: goods offered a week">Sell</th><th class="n" title="Buy orders: goods wanted a week">Buy</th></tr></thead><tbody>${rows || `<tr><td colspan="6" class="fs-dim">${icon('info', { size: 13 })}No staple goods.</td></tr>`}</tbody></table>`;
}

function contributionHtml(m) {
  const segs = m.contribution.filter((c) => c.share > 0).map((c) => `<span class="fs-seg" style="flex:${(c.share * 100).toFixed(2)} 1 0" title="${tip([`${c.name}: ${pct(c.share)} of the Staple Food need`, c.qty != null ? `${qtyText(c.qty)} bought by households last week` : 'Share by the need\'s weights (no purchases read yet)'])}">${gicon(c.id, c.name)}</span>`).join('');
  return `<section class="fs-sec"><h3>Goods contribution to the Staple Food need</h3><div class="fs-contrib" role="img" aria-label="Goods contribution to the Staple Food need">${segs || `<span class="fs-dim">${icon('info', { size: 13 })}Nothing bought yet.</span>`}</div></section>`;
}

/** donutSvg(d) -> inline SVG ring of no / mild / severe starvation. */
export function donutSvg(d) {
  const R = 40, C = 2 * Math.PI * R, tot = d.people > 0 ? d.people : 1;
  const parts = [['none', d.none, 'var(--pos)'], ['mild', d.mild, 'var(--warn)'], ['severe', d.severe, 'var(--neg)']];
  let off = 0;
  const arcs = parts.map(([k, v, col]) => { const len = Math.max(0, v) / tot * C, a = `<circle class="fs-arc ${k}" cx="50" cy="50" r="${R}" fill="none" stroke="${col}" stroke-width="16" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 50 50)"/>`; off += len; return a; }).join('');
  return `<svg class="fs-donut" viewBox="0 0 100 100" role="img" aria-label="People by starvation">${d.people > 0 ? arcs : `<circle cx="50" cy="50" r="${R}" fill="none" stroke="#ffffff22" stroke-width="16"/>`}</svg>`;
}

function harvestHtml(m) {
  const li = m.harvest.map((h) => `<li class="fs-hc" title="${tip([`${h.name} in ${h.states} state${h.states === 1 ? '' : 's'}`, `Harvest yield ${h.intensity >= 0 ? '+' : '−'}${Math.abs(Math.round(h.intensity))}% (average of the states)`])}">${icon(h.icon, { size: 16 })}<span>${esc(h.name)}</span><b class="num tn tn-${h.intensity < 0 ? 'neg' : 'pos'}">${h.intensity < 0 ? '▼' : '▲'} ${Math.abs(Math.round(h.intensity))}%</b></li>`).join('');
  return `<section class="fs-sec"><h3>Harvest Conditions</h3>${li ? `<ul class="fs-hl">${li}</ul>` : `<p class="fs-dim">${icon('check', { size: 13 })}None</p>`}</section>`;
}

function starvationHtml(m) {
  const d = m.donut, P = (v) => (d.people > 0 ? pct(v / d.people) : '—');
  const leg = [['none', 'No starvation', d.none, 'Food security of 40% or more', 'check'], ['mild', 'Mild starvation', d.mild, `Food security under ${Math.round(POP.STARVE * 100)}%: births down, deaths up`, 'warning'],
    ['severe', 'Severe starvation', d.severe, `Food security under ${Math.round(POP.SEVERE * 100)}%: births far down, deaths far up`, 'warning']]
    .map(([k, n, v, why, ic]) => `<li class="fs-lg ${k}" title="${tip([`${n}: ${kHeads(v)} people (${P(v)})`, why])}"><i class="sw ${k}"></i>${icon(ic, { size: 13 })}<span>${n}</span><b class="num">${esc(kHeads(v))}</b><small>${esc(P(v))}</small></li>`).join('');
  return `<section class="fs-sec"><h3>Starvation</h3><div class="fs-sv">${donutSvg(d)}<ul class="fs-leg">${leg}</ul></div></section>`;
}

function listHtml(m) {
  if (!m.starving.length) return '';
  const rows = m.starving.map((x) => `<li class="fs-sr${x.id === m.filter.state ? ' on' : ''}" data-fs-pick="${esc(x.id)}" role="button" tabindex="0" title="${tip([`Show only ${x.name}`, `${pct(x.starve)} of ${kHeads(x.people)} people starving, ${pct(x.severe)} severely`])}">`
    + `<button type="button" class="fs-so" ${nav('state', { state: x.id })} title="Open ${esc(x.name)}">${icon('state', { size: 14 })}${esc(x.name)}</button>`
    + `<span class="num tn tn-${x.starve >= POP.FAM_SHARE ? 'neg' : 'warn'}" title="People starving">${icon('warning', { size: 12 })}${esc(pct(x.starve))}</span>`
    + `<span class="num tn tn-${x.severe >= POP.FAM_SEVERE ? 'neg' : 'warn'}" title="People severely starving">${icon('warning', { size: 12 })}${esc(pct(x.severe))} severe</span>`
    + `${x.famine ? chip('neg', 'Famine', { icon: 'warning', title: FAMINE_TIP }) : ''}</li>`).join('');
  return `<section class="fs-sec"><h3>Starving states</h3><ul class="fs-sl">${rows}</ul></section>`;
}

const LOCKED = /not available|no .*lever|not a button|not offered|not yet/i;

/** famineCards(x, tables) -> the option cards of one triage entry: best first, then also, then locked notes (greyed, no button). */
export function famineCards(x, tables) {
  const levers = [x.best, ...(x.also ?? [])].filter((l) => l?.kind && bestActHtml(tables, l, { main: true, verb: true }));
  const cards = levers.map((l, i) => {
    const btn = bestActHtml(tables, l, { main: true, verb: true });
    const meta = [l.cost && l.cost !== '-' ? `<span>${icon('coin', { size: 12 })}${esc(l.cost)}</span>` : '', l.time ? `<span>${icon('timer', { size: 12 })}${esc(l.time)}</span>` : '', l.side ? `<span>${icon('warning', { size: 12 })}${esc(l.side)}</span>` : ''].join('');
    return `<li class="fam-card${i === 0 ? ' rec' : ''}"><div class="fam-cb"><b>${esc(l.label ?? l.kind)}</b>${i === 0 ? ' <small class="fam-recd">Recommended</small>' : ''}`
      + (l.note ? `<p class="fam-eff">${esc(l.note)}</p>` : '') + `<p class="fam-meta">${meta}</p></div><div class="fam-ba">${btn}</div></li>`;
  });
  for (const n of (x.notes ?? []).filter((n) => LOCKED.test(n))) cards.push(`<li class="fam-card pp-lock lock"><div class="fam-cb"><b>${icon('lock', { size: 13 })}${esc(n)}</b></div></li>`);
  if (!cards.length) cards.push(`<li class="fam-card lock"><div class="fam-cb"><b>${icon('check')}No order available.</b></div></li>`);
  return `<ul class="fam-cards">${cards.join('')}</ul>`;
}

function doHtml(m, tables) {
  const x = m.targetTriage;
  if (!m.triage) return `<section class="fs-sec"><h3>What you can do</h3><p class="fs-dim">${icon('timer', { size: 13 })}Reading the granaries…</p></section>`;
  if (!x) return `<section class="fs-sec"><h3>What you can do</h3><p class="fs-dim">${icon('check', { size: 13 })}Nothing to do: ${m.target ? 'this state is not short of food that an order of yours can fix' : 'none of your states is starving'}.</p></section>`;
  return `<section class="fs-sec fs-do"><h3>What you can do in ${esc(x.name)}</h3><p class="fam-why" title="${tip([`Need ${qtyText(x.need ?? 0)} ${x.goodName} a week`, `Short ${qtyText(x.short ?? 0)} a week`])}">${esc(pct(x.share ?? 0))} starving, ${esc(pct(x.severe ?? 0))} severely. ${esc(x.text)}</p>`
    + famineCards(x, tables)
    + `<p class="fam-whyl"><button type="button" class="al-why" data-why="explain:fed:${esc(x.state)}">${icon('why')}Why? (full chain)</button></p></section>`;
}

/** foodSecHtml(model, { tables }) -> the Food Security tab body (pure). */
export function foodSecHtml(m, { tables = null } = {}) {
  if (!m.states.length) return `<div class="fs">${bannerHtml(m)}<p class="fs-dim">${icon('timer', { size: 13 })}Reading the granaries…</p></div>`;
  return `<div class="fs">${bannerHtml(m)}${filterHtml(m)}${tableHtml(m)}${contributionHtml(m)}<div class="fs-two">${harvestHtml(m)}${starvationHtml(m)}</div>${listHtml(m)}${doHtml(m, tables)}</div>`;
}

export const FOODSEC_CSS = `
.fs { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.fs-banner { display: flex; align-items: center; gap: 10px; padding: 12px 16px; border: 1px solid #6f6038aa; border-left: 4px solid var(--gold); background: linear-gradient(100deg, #2a2112 0%, #3b2e16 45%, #1d1a14 100%); color: var(--pos); }
.fs-banner.bad { color: var(--neg); border-left-color: var(--neg); background: linear-gradient(100deg, #3a1713 0%, #2b1a14 55%, #1d1a14 100%); }
.fs-bt { margin: 0; font: 700 22px var(--serif); color: var(--text, #eadfc4); flex: 1 1 auto; } .fs-gold { color: var(--gold-hi); } .fs-info { color: var(--dim); cursor: help; }
.fs-plate { padding: 3px 10px; background: var(--row); border-bottom: 2px solid var(--gold); } .fs-pt { display: inline-flex; align-items: center; gap: 6px; font: 600 13px var(--serif); color: var(--gold-hi); letter-spacing: .04em; text-transform: uppercase; }
.fs-filter { display: flex; flex-wrap: wrap; gap: 8px; } .fs-filter label { display: inline-flex; align-items: center; gap: 4px; color: var(--dim); } .fs-filter select { min-width: 150px; }
.fs-t { width: 100%; border-collapse: collapse; } .fs-t caption { text-align: left; color: var(--dim); font-size: 12px; padding: 2px 0 4px; }
.fs-t { font-size: 12.5px; } .fs-t th, .fs-t td { padding: 3px 4px; text-align: left; white-space: nowrap; } .fs-t th.n, .fs-t td.n { text-align: right; } .fs-t thead th { font-size: 12px; color: var(--dim); border-bottom: 1px solid #ffffff22; }
.fs-row { cursor: pointer; } .fs-row:hover, .fs-row:focus { background: var(--row-hi); } .fs-g { display: flex; align-items: center; gap: 6px; font-weight: 600; }
.fs-dim { color: var(--dim); } .fs-bal { display: block; position: relative; height: 4px; margin-top: 2px; background: #0008; } .fs-bal::after { content: ''; position: absolute; left: 50%; top: -1px; bottom: -1px; width: 1px; background: #fff5; }
.fs-bal i { position: absolute; top: 0; bottom: 0; } .fs-bal i.neg { right: 50%; background: var(--neg); } .fs-bal i.pos { background: var(--pos); }
.fs-sec h3 { margin: 0 0 4px; font: 600 14px var(--serif); color: var(--gold-hi); } .fs-sec p { margin: 2px 0; }
.fs-contrib { display: flex; height: 34px; border: 1px solid #6f603866; background: #0006; } .fs-seg { display: flex; align-items: center; justify-content: center; min-width: 26px; border-right: 1px solid #000a; background: var(--row); } .fs-seg:last-child { border-right: 0; } .fs-seg:nth-child(2n) { background: var(--row-hi); }
.fs-two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; } @media (max-width: 760px) { .fs-two { grid-template-columns: 1fr; } }
.fs-hl, .fs-leg, .fs-sl { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 3px; }
.fs-hc { display: flex; align-items: center; gap: 6px; padding: 3px 8px; background: var(--row); } .fs-hc span { flex: 1 1 auto; }
.fs-sv { display: flex; flex-direction: column; align-items: stretch; gap: 8px; } .fs-donut { width: 96px; height: 96px; flex: 0 0 auto; align-self: center; } .fs-leg { flex: 1 1 auto; min-width: 0; }
.fs-lg { display: flex; align-items: center; gap: 6px; } .fs-lg span { flex: 1 1 auto; white-space: nowrap; } .fs-lg small { color: var(--dim); min-width: 38px; text-align: right; } .fs-lg .sw { width: 10px; height: 10px; border-radius: 2px; display: inline-block; } .sw.none { background: var(--pos); } .sw.mild { background: var(--warn); } .sw.severe { background: var(--neg); }
.fs-sr { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; padding: 4px 8px; background: var(--row); border-left: 3px solid transparent; cursor: pointer; } .fs-sr:hover, .fs-sr.on { background: var(--row-hi); border-left-color: var(--gold); }
.fs-so { flex: 1 1 140px; text-align: left; font-weight: 600; background: none; border: none; box-shadow: none; padding: 0; }
`;
