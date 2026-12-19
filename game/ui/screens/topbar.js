// Top bar (P9 U2; s.8 T1; UI s.2). The nation's pulse: treasury (weekly change from the worker history), credit dial,
// voice ring (P5), research (P6), Standing (P6), jobless with the works badge (P4/P5), food (P4). Date, speed and the
// run state are the shell's (ui/app.js). Every item opens its screen; every number has its unit icon and an Explain id
// (hover shows the ledger, click pins it). A field whose phase is not built shows "—" + lock "not yet" (R8).
//
//   topbarHtml(model) -> HTML (pure; tests)
//   topbarModel(get, { me, meId, ids, treasuryWeek }) -> model (pure; get(field) -> array | undefined)
//   PHASE_IDS (same order as core/finance/banks.js; test checks), MOOD_WORDS

import { esc, attrs } from '../kit/html.js';
import { icon, iconTier } from '../kit/icons.js';
import { notYet } from '../kit/chips.js';
import { dial } from '../kit/gauge.js';
import { money, pct, num, ok, MINUS, ARROW, kHeads } from '../kit/fmt.js';
import { tone } from '../kit/tone.js';
import { cashBand, spanText } from './money/budget.js';
import { bindingChipHtml, PEAS_CSS } from '../kit/peasants.js';
import { campaignOf, lawModel } from './laws.js';
import { weekBalance, weekFigures } from './weekbal.js';
import { enactCard, enactCardHtml, ENACT_CARD_CSS } from './enactcard.js';
import { ownStatesOf } from '../kit/own.js';
import { rlBar } from './radicals.js';

export const id = 'topbar';

/** Credit phases by index (core/finance/banks.js PHASE_IDS; tests/p9-u2-topbar.test.js pins the order). */
export const PHASE_IDS = Object.freeze(['recovery', 'expansion', 'overheating', 'panic', 'depression']);
/** Mood by value (P5 politics.mood: −2 defiant .. 1 pleased) -> word + glyph (s.0 R9 "Mood"). */
export const MOOD_WORDS = Object.freeze({ '-2': ['angry', '✕', 'neg'], '-1': ['unhappy', '✕', 'neg'], 0: ['neutral', '·', 'neutral'], 1: ['happy', '▲', 'pos'] });


const CSS = `
.tb { display: flex; gap: 6px; align-items: center; min-width: 0; overflow-x: auto; scrollbar-width: thin; }
.tb-i { display: inline-flex; gap: 5px; align-items: center; padding: 2px 7px; border: 1px solid transparent; border-radius: 6px; background: transparent; white-space: nowrap; font-size: 12.5px; flex: none; }
.tb-i:hover { border-color: var(--gold); }
.tb-i .lbl { color: var(--dim); font-size: 11px; }
.tb-ring { display: inline-flex; }
.tb-badge { display: inline-flex; align-items: center; gap: 2px; padding: 0 5px; border-radius: 8px; border: 1px solid var(--tc, var(--line)); font-size: 11px; }
`;
function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-u2-topbar')) return;
  const st = document.createElement('style'); st.id = 'css-u2-topbar'; st.textContent = CSS + PEAS_CSS + ENACT_CARD_CSS; document.head.append(st);
}

/** signedPct(x) -> '+3.1%' / '-0.4%'. growthChip(x) -> GDP growth a year, real: green ▲ / red ▼ / grey ■ within ±0.5%. */
const signedPct = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(100 * x).toFixed(1)}%`;
const growthChip = (x) => (!Number.isFinite(x) ? '' : ` <small class="tn ${x > 0.005 ? 'tn-pos' : x < -0.005 ? 'tn-neg' : 'tn-neutral'}" aria-label="real growth a year">${x > 0.005 ? '▲' : x < -0.005 ? '▼' : '■'}${signedPct(x)}</small>`);
const at = (a, i) => (a === undefined || a === null ? undefined : a[i]);

/** topbarModel(get, opts) -> plain model of every item (absent fields stay undefined: R8). */
export function topbarModel(get, { me = 0, meId = null, ids = {}, stateNation = [], treasuryWeek = null } = {}) {
  const nid = meId ?? ids.nations?.[me] ?? String(me);
  const own = ownStatesOf(stateNation, me);
  const m = { nid };
  // The weekly balance is this week's budget: taxes, stamp duties and licence fees, and minting in, spending out. One formula
  // (weekbal.js) shared with the Budget, the Money head plate and the balance:<n> explain. The cash change stays the fallback.
  const wf = weekFigures(get, me), budgetWeek = wf ? weekBalance(wf).bal : null;
  m.treasury = { cash: at(get('treasury'), me), week: budgetWeek ?? treasuryWeek };
  const sw = get('spendWeek'), nNat = get('treasury')?.length ?? 0;   // bible s.2: weeks of spending held (cash band)
  if (sw && nNat > 0) { const nL = Math.round(sw.length / nNat); let t = 0; for (let l = 0; l < nL; l++) t += sw[me * nL + l] || 0; m.treasury.spend = t; }
  const phase = at(get('phase'), me);
  m.credit = { conf: at(get('conf'), me), phase: phase == null ? undefined : PHASE_IDS[phase] ?? null, panic: at(get('panic'), me) ?? 0,
    strain: at(get('strain'), me) ?? 0, bankRate: at(get('bankRate'), me), on: get('conf') !== undefined };
  const voice = get('voice'), mood = get('mood'), igs = ids.interests ?? [];
  m.voice = voice && igs.length ? igs.map((g, k) => ({ id: g, voice: voice[me * igs.length + k], mood: mood ? mood[me * igs.length + k] : undefined })) : undefined;
  const st = at(get('studying'), me);
  m.research = { rp: at(get('rpWeek'), me), studying: st != null && st >= 0 ? ids.techs?.[st] ?? null : st === -1 ? null : undefined, left: at(get('studyLeft'), me) };
  m.standing = at(get('standing'), me);
  // night 3: before the first year end every nation's standing is 0 and the bar read "0" (its explain says the first
  // score comes at the end of the first year): show "not yet" until any nation has been scored
  { const sa = get('standing'); if (sa && !Array.from(sa).some((v) => Number.isFinite(v) && v > 0)) m.standing = undefined; }
  { const sa = get('standing'); if (sa && ok(m.standing) && m.standing > 0) m.standingRank = 1 + Array.from(sa).filter((v, n) => n !== me && Number.isFinite(v) && v > m.standing).length; }
  const jl = get('jobless');
  const op = get('onPlot');   // P10 owner Q1: on family plots, at work (shown beside the jobless)
  m.jobless = { count: jl ? own.reduce((a, s) => a + (jl[s] ?? 0), 0) : undefined, works: at(get('works'), me) ? 1 : 0,
    onPlot: op ? own.reduce((a, s) => a + (op[s] ?? 0), 0) : undefined, rate: at(get('joblessRate'), me) };
  // Raymond 18 Dec: the food figure is the share of our people starving (under 40% food security, Victoria 3), head-weighted
  // over own states, the same number as Population › Food Security's donut; famines = own states in famine (35% / 15%)
  const stv = get('starveS'), fam = get('famineS'), hd = get('pHead'), nP = ids.professions?.length ?? 0;
  if (stv && own.length) {
    let people = 0, starving = 0, famines = 0, worst = own[0];
    for (const s of own) {
      let h = 0;
      if (hd && nP) for (let p = 0; p < nP; p++) h += hd[s * nP + p] || 0; else h = 1;
      people += h; starving += h * (stv[s] || 0);
      if (fam?.[s] > 0) famines++;
      if ((stv[s] || 0) > (stv[worst] || 0)) worst = s;
    }
    m.food = { starving: people > 0 ? starving / people : 0, famines, state: ids.states?.[worst] ?? String(worst) };
  } else m.food = { starving: undefined };
  // V3 top block extras: GDP, debt, people, literacy, unrest; bars measure us against the best nation
  const best = (f) => { const a = get(f); if (!a) return undefined; let b = 0; for (const v of a) if (Number.isFinite(v) && v > b) b = v; return b; };
  m.econ = { gdp: at(get('outputYear'), me), gReal: at(get('gdpReal'), me), gNom: at(get('gdpNominal'), me), gdpBest: best('outputYear'), debt: at(get('debt'), me), rev: at(get('revenueYear'), me) };
  m.research.best = best('rpWeek');
  m.standingBest = best('standing');
  const ph = get('pHead'), lit = get('literacy'), un = get('unrest'), nS = stateNation.length;
  if (ph && nS && own.length) {
    const nP = Math.round(ph.length / nS);
    // radicals and loyalists: head-weighted shares of each state x profession group (snapshot radG / loyG), as the Radicals screen counts them
    const rg = get('radG'), lg = get('loyG'), rl = rg && lg && rg.length === nS * nP && lg.length === nS * nP;
    let pop = 0, l = 0, u = 0, rad = 0, loy = 0;
    for (const s of own) {
      let h = 0;
      for (let p = 0; p < nP; p++) { const hh = ph[s * nP + p] || 0; h += hh; if (rl) { rad += hh * (rg[s * nP + p] || 0); loy += hh * (lg[s * nP + p] || 0); } }
      pop += h; if (lit) l += h * (lit[s] || 0); if (un) u += h * (un[s] || 0);
    }
    m.people = { pop, literacy: lit && pop > 0 ? l / pop : undefined, unrest: un && pop > 0 ? u / pop : undefined,
      rad: rl && pop > 0 ? rad / pop : undefined, loy: rl && pop > 0 ? loy / pop : undefined };
  } else m.people = {};
  return m;
}

/** art(id, fallback, label, size) -> the painted icon when the art exists, else the glyph. */
const art = (id, fb, label, size) => icon(iconTier(id) === 'art' ? id : fb, { label, size });
const item = (screen, args, body, title) =>
  `<button type="button" class="tb-i"${attrs({ 'data-open': screen, 'data-args': args ? JSON.stringify(args) : null, title })}>${body}</button>`;
const ex = (explainId, html) => `<span class="num ex" data-explain="${esc(explainId)}" tabindex="0">${html}</span>`;

/** worksChip(w) -> the construction indicator: crane + "N under way · M waiting"; opens the Construction queue. */
export function worksChip(w) {
  const n = Number(w?.underway) || 0, q = Number(w?.waiting) || 0;
  return item('works', null, `${icon('crane', { label: 'construction', size: 20 })}<span>${num(n, 0)} under way · ${num(q, 0)} waiting</span>`, `Construction: ${n} project${n === 1 ? '' : 's'} under way, ${q} waiting for the budget. Opens the Construction queue`).replace('class="tb-i"', 'class="tb-i tb-s"');
}

/** topbarHtml(model) -> the top bar items (s.8 T1). */
export function topbarHtml(m) {
  const r1 = [], r2 = [];   // V3: the big meters on the first row, the smaller figures under them
  const bar = (f, kind = 'gold') => `<span class="tb-bar ${kind}"><i style="width:${ok(f) ? Math.round(Math.max(0, Math.min(1, f)) * 100) : 0}%"></i></span>`;
  const meter = (screen, args, ic, big, f, kind, title) => item(screen, args, `${ic}<span class="tb-mv">${big}${bar(f, kind)}</span>`, title).replace('class="tb-i"', 'class="tb-i tb-m"');
  // Treasury and the weekly balance together, "£854 (+£34/wk)" (green / red with ▲▼); bar = cash on hand against a year's revenue
  const T = m.treasury;
  let week = notYet();
  if (ok(T.cash)) {
    let wk = '';
    if (ok(T.week)) {
      const shown = money(Math.abs(T.week));
      if (shown === money(0)) wk = ` (<span class="dl tn tn-neutral"><b class="ar">±</b>0<small>/wk</small></span>)`;
      else { const t = tone(T.week > 0 ? 'pos' : 'neg', { sign: T.week > 0 ? '+' : MINUS });
        wk = ` (<span class="dl ${t.cls}"><b class="ar">${T.week > 0 ? ARROW.up : ARROW.down}</b>${T.week > 0 ? '+' : MINUS}${esc(shown)}<small>/wk</small></span>)`; }
    }
    week = ex(`balance:${m.nid}`, `<span class="dl">${esc(money(T.cash))}</span>${wk}`);
  }
  const E = m.econ ?? {};
  const cb = ok(T.cash) ? cashBand(T.cash, T.spend, m.cashFactor ?? 1) : null;
  const cbTip = cb?.k ? `; cash covers ${cb.weeks < 0 ? 'nothing (overdrawn)' : spanText(cb.weeks)} of spending (aim for ${num(cb.lo, 0)}–${num(cb.hi, 0)} weeks)` : '';
  const cbWarn = cb && cb.k && cb.k !== 'in' ? ` <span class="tn tn-warn">${icon('warning', { size: 12 })}${cb.weeks < 0 ? 'overdrawn' : spanText(cb.weeks, true)}</span>` : '';
  r1.push(meter('money', { tab: 'budget' }, art('ui-treasury', 'treasury', 'treasury', 30), week + cbWarn, ok(T.cash) && E.rev > 0 ? T.cash / E.rev : null, ok(T.cash) && T.cash < 0 ? 'neg' : 'gold', `Treasury and weekly balance (taxes and minting in, spending out); bar: cash against a year of revenue${cbTip}. Opens the Budget`));
  // GDP a year; bar against the largest economy
  r1.push(meter('money', { tab: 'budget' }, art('ui-gdp', 'gdp', 'output', 30), ok(E.gdp) ? ex(`gdp:${m.nid}`, `<span class="tb-big">${esc(money(E.gdp))}<small>/yr</small></span>${growthChip(E.gReal)}`) : notYet(), E.gdpBest > 0 ? E.gdp / E.gdpBest : null, 'pos',
    `Output a year (GDP)${ok(E.gReal) ? `; growth a year ${signedPct(E.gReal)} with prices taken out${ok(E.gNom) ? `, ${signedPct(E.gNom)} in money` : ''}` : '; growth shows after a quarter'}; bar: against the largest economy`));
  // Research (P6)
  const R = m.research;
  r1.push(meter('techtree', null, art('ui-research', 'rp', 'Innovation', 30), ok(R.rp)
    ? `${ex(`rp:${m.nid}`, `<span class="tb-big tn tn-info">+${esc(num(R.rp, 1))}<small>/wk</small></span>`)}` : notYet(), R.best > 0 ? R.rp / R.best : null, 'info',
    `Research a week${R.studying === null ? ' (Innovation unused: pick a technology)' : ''}${R.studying ? `, studying ${R.studying}${ok(R.left) ? ` (${num(R.left, 0)} Innovation left${R.rp > 0 ? `, about ${R.left / R.rp > 104 ? `${Math.round(R.left / R.rp / 52)} years` : `${Math.ceil(R.left / R.rp)} weeks`} at this pace` : ''})` : ''}` : R.studying === null ? ', nothing studied' : ''}. Opens the Technology`));
  // Standing (P6)
  if (ok(m.standing)) r1.push(meter('verdict', null, icon('laurel', { label: 'Prestige', size: 30 }), ok(m.standing)
    ? ex(`standing:${m.nid}`, `<span class="tb-big tn tn-fame">${esc(num(m.standing, 0))}${m.standingRank ? `<small> #${m.standingRank}</small>` : ''}</span>`)   : '', m.standingBest > 0 ? m.standing / m.standingBest : null, 'gold', 'Prestige; bar: against the leading nation. Opens the Verdict'));
  // Credit dial (kept: phase word + icon, strain, notch)
  const Cr = m.credit;
  if (Cr.on) r1.push(item('money', { tab: 'credit' }, `<span data-explain="conf:${esc(m.nid)}" tabindex="0">${dial({ conf: Cr.conf, phase: Cr.phase, panic: Cr.panic, strain: Cr.strain, size: 40 })}</span>${ok(Cr.bankRate) ? `<span class="tb-mv">${ex(`conf:${m.nid}`, `<span class="tb-big">${esc(pct(Cr.bankRate))}</span>`)}</span>` : ''}`, creditTip(Cr)).replace('class="tb-i"', 'class="tb-i tb-m tb-cr"'));
  else r1.push(item('money', { tab: 'credit' }, `${icon('gauge', { size: 30, label: 'credit' })}${notYet()}`, 'Credit').replace('class="tb-i"', 'class="tb-i tb-m"'));
  // second row (V3): icon and number, with a title that names the item
  const warn = [];   // warnings sit in the top bar's right half beside the alert medallions (theme.css .tb-warn), not in the strip
  const small = (screen, args, ic, body, title) => r2.push(item(screen, args, `${ic}${body}`, title).replace('class="tb-i"', 'class="tb-i tb-s"'));
  if (ok(E.debt) && E.debt > 0) small('money', { tab: 'credit' }, icon('scroll', { label: 'debt', size: 20 }), ex(`debt:${m.nid}`, `<span class="tn tn-warn">${esc(money(E.debt))}</span>`), 'National debt');
  const P = m.people ?? {};
  if (ok(P.pop)) small('population', null, art('ui-population', 'people', 'people', 20), ex(`pop:${m.nid}`, esc(kHeads(P.pop))), `People in your states${ok(P.literacy) ? `; literacy ${pct(P.literacy)}` : ''}. Opens Population`);
  const J = m.jobless;
  // bible s.2: jobless %: above 5% warn, above 15% neg; above about 7% with the works programme off, the advisor flag
  const jr = J.rate, jk = ok(jr) ? (jr > 0.15 ? 'neg' : jr > 0.05 ? 'warn' : null) : null;
  const jrHtml = ok(jr) ? ` <span class="${jk ? `tn tn-${jk}` : ''}">${jk ? icon('warning', { size: 12 }) : ''}${esc(pct(jr))}</span>` : '';
  small('workforce', null, icon('worker', { label: 'unemployment', size: 20 }), ok(J.count) ? `${ex(`jobless:${m.nid}`, esc(kHeads(J.count)))}${jrHtml}` : notYet(), `Unemployed${ok(jr) ? ` (${pct(jr)} of the labour force)` : ''}${ok(J.onPlot) ? `; ${kHeads(J.onPlot)} in Subsistence Farming` : ''}. Opens Workforce`);
  if (m.research?.studying === null) warn.push(`<span class="tb-badge tn tn-warn" data-open="techtree" title="Nothing is being researched: opens Technology">${icon('warning', { size: 12 })}Innovation unused</span>`);
  if (ok(jr) && jr > 0.07 && !J.works) warn.push(`<span class="tb-badge tn tn-warn" data-open="money" data-args='{"tab":"budget"}' title="Unemployment is past 7% and public works are off: opens the Budget">${icon('warning', { size: 12 })}${icon('shovel-rail', { size: 14 })}start public works</span>`);
  // no player nation yet (world.setup.player = -1, R10): the AI runs this nation too and overrides any order given here
  if (m.aiRuns) warn.push(`<button type="button" class="tb-badge tn tn-warn" data-tb="takeover" title="No player nation is set, so the AI runs this nation and will undo your decisions. Click to take it over now (the game goes on from here).">${icon('warning', { size: 14 })}<span class="tb-long">AI is running this nation: take over</span><span class="tb-short">AI runs: take over</span></button>`);
  if (J.works) warn.push(`<span class="tb-badge tn tn-info" data-open="money" data-args='{"tab":"budget"}' title="public works running: opens the Budget">${icon('shovel-rail', { label: 'public works' })}public works</span>`);
  const F = m.food;
  let food;
  if (!ok(F.starving)) food = notYet();
  else {
    const k = F.famines > 0 ? 'neg' : F.starving > 0 ? 'warn' : null;
    const t = k ? tone(k, { icon: 'warning' }) : null;
    food = ex(`fed:${F.state}`, `${t ? `<span class="${t.cls}">${icon('warning', { size: 12 })}` : '<span>'}${esc(pct(F.starving))} starving${F.famines > 0 ? `, ${F.famines} famine${F.famines > 1 ? 's' : ''}` : ''}</span>`);
  }
  // Raymond 17 Dec: the famine number is the way in to the Famine tab (causes and relief per state), not a card
  small('population', { tab: 'famine' }, art('ui-food', 'grain', 'food', 20), food, 'Share of your people starving (under 40% food security), and states in famine: opens Population › Food Security (why each state starves and what to do)');
  // radicals: share of your people (heads-weighted radical share of own states); opens Radicals and Loyalists. Turmoil itself is a
  // state status (state panel and map marker, kit/turmoil.js), not a national number.
  if (ok(P.rad) && ok(P.loy)) {
    const rc = P.rad >= 0.25 ? 'tn tn-neg' : P.rad >= 0.10 ? 'tn tn-warn' : '';
    small('radicals', null, art('ui-unrest', 'unrest', 'radicals and loyalists', 20), ex(`unrest:${m.nid}`, `<span class="tb-rl"><span class="${rc}">${esc(pct(P.rad))} radical</span><span class="tn tn-pos">${icon('crown', { size: 12 })}${esc(pct(P.loy))} loyal</span>${rlBar(P.rad, P.loy)}</span>`),
      `Radicals ${pct(P.rad)} oppose the government, loyalists ${pct(P.loy)} back it, ${pct(Math.max(0, 1 - P.rad - P.loy))} neutral. Opens Radicals and Loyalists`);
  } else if (ok(P.unrest)) small('radicals', null, art('ui-unrest', 'unrest', 'radicals', 20), ex(`unrest:${m.nid}`, `<span class="${P.unrest >= 25 ? 'tn tn-neg' : P.unrest >= 10 ? 'tn tn-warn' : ''}">${esc(num(P.unrest, 0))}% radical</span>`), 'Radicals: share of your people who oppose the government. Opens Radicals and Loyalists');
  if (m.works) r2.push(worksChip(m.works));
  if (m.binding) r2.push(bindingChipHtml(m.binding));   // DEPEASANTING s.9: what limits growth now
  r2.push(item('interests', null, m.voice ? voiceRing(m.voice, m.nid) : `${icon('ig', { label: 'clout' })}${notYet()}`, 'Interest Groups: clout and approval').replace('class="tb-i"', 'class="tb-i tb-s"'));
  return `<div class="tb" role="group" aria-label="nation"><div class="tb-r1">${r1.join('')}</div><div class="tb-r2">${r2.join('')}</div></div>${warn.length ? `<div class="tb-warn" role="group" aria-label="warnings">${warn.join('')}</div>` : ''}`;
}

/** voiceRing(list, nid) -> small SVG ring + mood glyphs (pure). */
export { kHeads };   // night 3: moved to kit/fmt.js so kit modules can say heads too

/** creditTip(Cr) -> the credit gauge's tooltip: confidence, phase, strain (bible s.2; night 3: it said only "Credit: opens…"). */
export function creditTip(Cr) {
  const bits = [];
  if (ok(Cr?.conf)) bits.push(`confidence ${Math.round(Cr.conf)} of 100`);
  if (Cr?.phase) bits.push(Cr.phase);
  if (Cr?.panic) bits.push('bank panic');
  else if (Cr?.strain) bits.push('strain ahead');
  if (ok(Cr?.bankRate)) bits.push(`bank rate ${pct(Cr.bankRate)}`);
  return `Credit${bits.length ? `: ${bits.join(', ')}` : ''}. Opens Credit and central bank`;
}

export function voiceRing(list, nid) {
  const R = 9, r = 5, cx = 11, cy = 11;
  let a0 = -Math.PI / 2;
  const total = list.reduce((s, g) => s + (ok(g.voice) ? Math.max(0, g.voice) : 0), 0) || 1;
  const segs = list.map((g) => {
    const f = (ok(g.voice) ? Math.max(0, g.voice) : 0) / total;
    const a1 = a0 + f * 2 * Math.PI;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const p = (rad, a) => `${(cx + rad * Math.cos(a)).toFixed(2)} ${(cy + rad * Math.sin(a)).toFixed(2)}`;
    const d = f >= 0.999 ? `M${cx - R} ${cy}a${R} ${R} 0 1 0 ${2 * R} 0a${R} ${R} 0 1 0 ${-2 * R} 0Z` : `M${p(R, a0)}A${R} ${R} 0 ${large} 1 ${p(R, a1)}L${p(r, a1)}A${r} ${r} 0 ${large} 0 ${p(r, a0)}Z`;
    a0 = a1;
    return f > 0 ? `<path d="${d}" fill="var(--ig-${esc(g.id)}, var(--neutral))"/>` : '';
  }).join('');
  const glyphs = list.map((g) => {
    const mw = MOOD_WORDS[g.mood];
    if (!mw) return '';
    return `<span class="tn tn-${mw[2]}" title="${esc(`${g.name ?? g.id}: ${pct(g.voice)} clout, ${mw[0]}`)}">${iconTier(`ig-${g.id}`) === 'missing' ? '' : icon(`ig-${g.id}`, { size: 11 })}<b class="ar">${mw[1]}</b></span>`;
  }).join('');
  const ringTip = list.map((g) => `${g.name ?? g.id} ${pct(g.voice)}${MOOD_WORDS[g.mood] ? ` ${MOOD_WORDS[g.mood][0]}` : ''}`).join(' · ');
  // night 3: "voice:<nation>" is not an explain id (the worker wants voice:<nation>:<group>, and the drawer showed an error);
  // the ring explains the group with the most voice
  const topG = list.reduce((b, g) => (ok(g.voice) && (!b || g.voice > b.voice) ? g : b), null);
  return `<span class="tb-ring"${topG ? ` data-explain="voice:${esc(nid)}:${esc(topG.id)}"` : ''} tabindex="0" title="${esc(`Clout and approval: ${ringTip}`)}"><svg width="22" height="22" viewBox="0 0 22 22" role="img" aria-label="clout ring">${segs}</svg></span>${glyphs}`;
}

// ------------------------------------------------------------------ screen

let bindData = null, bindWeek = -99, worksData = null;
let el = null, C = null, tWeek = null, lastWeek = null, offClick = null, offCmd = null;
// night 3: a player set by progress_setup lands at the next week; until then do not say the AI runs this nation
const setupSent = { week: null, player: null };

function render() {
  if (!el || !C?.store?.snap) return;
  const S = C.store;
  const model = topbarModel((f) => S.get(f), { me: C.me, meId: C.meId, ids: S.static?.ids ?? {}, stateNation: S.static?.stateNation ?? [], treasuryWeek: tWeek });
  // P10 final check: show the tech's name, not its id (the tech tree screen does the same)
  const T = C.tables?.techs, sid = model.research?.studying;
  if (sid && T?.index?.has?.(sid)) model.research.studying = (T.rows[T.index.get(sid)].name ?? sid).replace(/\s*\[[^\]]*\]\s*$/, '');
  { const arch = C.tables?.nations?.rows?.[C.me]?.archetype, row = arch ? C.tables?.archetypes?.rows?.find((r) => r.id === arch) : null; model.cashFactor = typeof row?.cashBand === 'number' ? row.cashBand : 1; }
  const su = S.snap?.cont?.setup;
  const sentNow = setupSent.week === S.week && (setupSent.player === C.me || setupSent.player === C.meId);
  model.aiRuns = !!su && su.player !== C.me && su.player !== C.meId && !sentNow;
  // night 3: the voice-ring tooltips showed table ids ("reform_clubs: 5.8% voice"); name the groups
  { const igRows = C.tables?.interest_groups?.rows ?? []; for (const g of model.voice ?? []) g.name = igRows.find((r) => r.id === g.id)?.name; }
  model.binding = bindData;
  model.works = worksData;
  el.innerHTML = topbarHtml(model);
  enactSlot(S.snap);
  // warnings show in the right half, in a row with the alert medallions (app.js #tb-warn-slot); the clicks still come here
  const w = el.querySelector('.tb-warn'), dst = document.getElementById('tb-warn-slot');
  if (dst) dst.replaceChildren(...(w ? [w] : []));
}

/** enactSlot(snap): the running enactment as V3's outliner card (enactcard.js), first in the outliner; gone when none runs. */
function enactSlot(snap) {
  const c = campaignOf(snap, C.me);
  let box = document.getElementById('ol-enact');
  if (!c) { box?.remove(); return; }
  if (!box) {
    const ol = document.getElementById('outliner');
    if (!ol) return;
    box = document.createElement('div'); box.id = 'ol-enact';
    const host = ol.querySelector('.ol-scroll') ?? ol;
    const after = host === ol ? document.getElementById('slot-conbar') : null;
    host.insertBefore(box, after ? after.nextSibling : host.firstChild);
  }
  const g = typeof c.lg === 'number' ? lawModel(C.tables, snap, C.me).groups[c.lg] : null;
  const html = enactCardHtml(enactCard(c, g, C.meId ?? C.me));
  if (box.innerHTML !== html) box.innerHTML = html;
}

async function fetchBinding(week) {
  if (!C?.detail || week - bindWeek < 4) return;
  bindWeek = week;
  try { const r = await C.detail('depeasant', null, {}); bindData = r?.binding ?? null; render(); } catch { /* not there yet */ }
}

async function fetchWorks() {
  try { const r = await C.detail('worksQueue', null, {}); worksData = { underway: r.sites.length, waiting: r.queue.length }; render(); } catch { /* not there yet */ }
}

async function fetchWeek() {
  try {
    const r = await C.detail('series', null, { field: 'treasury', axis: 'N', index: C.me, weeks: 2 });
    const v = r?.values?.[0] ?? [];
    tWeek = v.length >= 2 && ok(v[0]) && ok(v[1]) ? v[1] - v[0] : null;
    render();
  } catch { /* history not there yet: no weekly change shown */ }
}

export function mount(target, ctx) {
  injectCss();
  el = target; C = ctx;
  // a click on an underlined number pins its Explain entry instead of opening the item's screen
  const click = (e) => {
    const x = e.target.closest('[data-explain]');
    const mine = (n) => n && (el.contains(n) || document.getElementById('tb-warn-slot')?.contains(n));
    if (mine(x)) { e.stopPropagation(); ctx.pin(x.dataset.explain); return; }
    // no player nation (R10 player -1): take this one over without restarting (progress_setup { player })
    const tk = e.target.closest('[data-tb="takeover"]');
    if (mine(tk)) {
      e.stopPropagation();
      const nid = C.meId ?? C.store?.id?.('nations', C.me);
      if (nid != null) { C.send({ kind: 'progress_setup', args: { player: nid } }); tk.disabled = true; tk.textContent = 'Taking over next week…'; }
    }
  };
  el.addEventListener('click', click);
  const slot = document.getElementById('tb-warn-slot');
  slot?.addEventListener('click', click);
  offClick = () => { el?.removeEventListener('click', click); slot?.removeEventListener('click', click); slot?.replaceChildren(); };
  offCmd = C.bus?.on?.('command', (p) => { if (p?.kind === 'progress_setup' && p.args?.player != null) { setupSent.week = C.store?.week ?? null; setupSent.player = p.args.player; render(); } }) ?? null;
  render();
}

export function update(snap) {
  if (!el) return;
  if (snap?.week !== lastWeek) { lastWeek = snap?.week; fetchWeek(); fetchBinding(snap?.week ?? 0); fetchWorks(); }
  render();
}

export function unmount() { offClick?.(); offCmd?.(); offCmd = null; document.getElementById('ol-enact')?.remove(); if (el) el.innerHTML = ''; el = null; C = null; }
