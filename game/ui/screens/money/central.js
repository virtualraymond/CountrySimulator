// Money tab 3: Credit and central bank (P9 s.8 T10). Large credit dial and the credit cycle chart (52 weeks of
// conf from history; panic pins from `bank panic` records, continent crisis pins from `bank crisis` records); tool
// rows by tech gate (bank rate T-29 with the Central bank law `cbOn`, last-resort lending T-38, lending limit and
// owners' share T-44 under "More tools"); crisis cards shown iff panic == 1 && card == 0 (one card per Panic).
// Commands: setBankRate { rate }, setLendingLimit { factor }, setOwnersShare { share }, crisisCard { card };
// each tool's "auto" box sends { auto: true } (hands the tool back to the bank desk).

import { icon } from '../../kit/icons.js';
import { esc } from '../../kit/html.js';
import { value, notYet, lockChip, chip } from '../../kit/chips.js';
import { dial } from '../../kit/gauge.js';
import { phaseTone } from '../../kit/tone.js';
import { entryLines } from '../../kit/tooltip.js';
import { kvHtml, cardHtml, actButton, pvSlot, numInput, noteHtml, adviceHtml, openBtn, tabBtn, jumpBtn, lawBtn } from './index.js';

export const id = 'central';
export const name = 'Credit and central bank';
const ICON = 'bank';
export { ICON as icon };

/** The header line (s.8 T8-T13 acceptance, exact text). */
export const HEADER = 'Fewer bank failures, smaller panics. For jobs in a slump, use the works programme (Budget).';
/** Static mirrors of core ids (core/finance/banks.js PHASE_IDS, centralbank.js CARD order; pinned by the test). */
export const PHASE_IDS = Object.freeze(['recovery', 'expansion', 'overheating', 'panic', 'depression']);
export const CARD_IDS = Object.freeze(['none', 'lend', 'bailout', 'fail', 'suspend_gold']);
/** Tech gates (core/finance/centralbank.js GATE). */
export const GATES = Object.freeze({ RATE: 'T-29', LOLR: 'T-38', LIMITS: 'T-44' });
const BANKING_CHARTERED = 2, STANDARD_GOLD = 2;
const CARD_TEXT = {
  lend: ['life-ring', 'Lend as last resort', 'The central bank lends the banks the metal they need this week.'],
  bailout: ['treasury', 'Bail the banks out', 'The treasury pays the missing capital; depositors lose nothing.'],
  fail: ['broken-bank', 'Let the banks fail', 'Depositors lose part of their money; owners put capital back.'],
  suspend_gold: ['gold', 'Suspend gold payments', 'Gold is kept in the vaults; the currency goes onto paper.'],
};

const ok = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * phaseKeptNote(ph, growth) -> a note when the phase word is kept from before (core banks.phaseOf: a phase changes only on a
 * Panic, lending growth of 5%+ or over 15%, or the way out of a Depression): night 3 the panel read "expansion" while lending
 * shrank 15% and confidence sat at its floor. Pure.
 */
export function phaseKeptNote(ph, growth) {
  if (ph !== 'expansion' || !Number.isFinite(growth) || growth >= 0.05) return '';
  return ` <small class="tn tn-warn" title="The phase changes only on a Panic, lending growth of 5% or more (Expansion) or over 15% (Overheating), or on the way out of a Depression">(kept from before: lending ${growth < 0 ? 'is shrinking' : 'grows under 5%'})</small>`;
}

/** tools(m) -> { rate, lolr, limit } availability with the reason when locked (gate text + tech id). */
export function toolsOf(m) {
  const on = m.v('cbOn');
  if (on === undefined) return { known: false, rate: false, lolr: false, limit: false };
  const law = on === 1;
  const t38 = m.tech(GATES.LOLR), t44 = m.tech(GATES.LIMITS);
  return { known: true, law, rate: law, lolr: law && t38 === true, limit: law && t44 === true };
}

/**
 * neighbours(m, k = 5) -> the k largest other economies by yearly output in gold (outputYear x par), each
 * { n, name, conf, phase, panic, rate } (bible s.9.3 "Neighbours": 5 small gauges, their bank rate and phase).
 */
export function neighbours(m, k = 5) {
  const rows = [];
  for (let n = 0; n < (m.nNations ?? 0); n++) {
    if (n === m.me) continue;
    const row = m.tables?.nations?.rows?.[n];
    if (row && row.capital == null) continue;   // the 'unclaimed' pseudo-nation (no capital) is not an economy
    const out = m.v('outputYear', n), par = m.v('par', n) ?? 1;
    if (!(out > 0)) continue;
    const ph = m.v('phase', n);
    rows.push({ n, name: m.nName(n), size: out * (par > 0 ? par : 1), conf: m.v('conf', n), phase: ok(ph) ? PHASE_IDS[ph] ?? null : null,
      panic: m.v('panic', n) === 1, rate: m.v('bankRate', n) });
  }
  return rows.sort((a, b) => b.size - a.size).slice(0, k);
}

function neighboursHtml(m) {
  const rows = neighbours(m);
  if (!rows.length) return '';
  const cell = (r) => {
    const pt = r.phase ? phaseTone(r.phase) : null;
    return `<div class="cb-nb">${dial({ conf: r.conf, phase: r.phase, panic: r.panic ? 1 : 0, strain: 0, size: 74 })}`
      + `<div class="cb-nbt"><b>${esc(r.name)}</b>`
      + `${r.phase ? `<span class="chip ${pt.cls}">${icon(`ph-${r.phase}`)}${esc(r.phase)}</span>` : notYet()}`
      + `<span class="note">${icon('bank', { size: 12 })}rate ${ok(r.rate) ? `${(100 * r.rate).toFixed(1)}%` : '—'}</span></div></div>`;
  };
  return cardHtml('Neighbours', 'flag', `<div class="cb-nbs">${rows.map(cell).join('')}</div>`
    + `<p class="note">The ${rows.length} largest other economies by output. ${openBtn('map', { overlay: 'confidence' }, 'Confidence on the map', 'gauge')}</p>`);
}

/** showCards(m) -> crisis cards visible iff panic == 1 && card == 0 (acceptance). */
export const showCards = (m) => m.v('panic') === 1 && m.v('card') === 0;

/** cardsOf(m) -> [{ card, available, why }] in CARD_IDS order (availability as the crisisCard command checks it). */
export function cardsOf(m) {
  const t = toolsOf(m);
  const banking = m.v('banking'), standard = m.v('standard');
  return ['lend', 'bailout', 'fail', 'suspend_gold'].map((card) => {
    if (card === 'lend') return { card, available: t.lolr, why: t.lolr ? null : `needs ${GATES.LOLR} and the Central bank law` };
    if (card === 'bailout') return { card, available: banking >= BANKING_CHARTERED, why: banking >= BANKING_CHARTERED ? null : 'needs chartered banks' };
    if (card === 'suspend_gold') return { card, available: standard === STANDARD_GOLD, why: standard === STANDARD_GOLD ? null : 'only on the gold standard' };
    return { card, available: true, why: null };
  });
}

export function wants(m) {
  const out = [
    { key: `series:conf:${m.me}`, what: 'series', args: { field: 'conf', axis: 'N', index: m.me, weeks: 52 }, every: 1 },
    { key: `reasons:panic:${m.me}`, what: 'reasons', args: { kinds: ['bank'], acts: ['panic'], actor: m.meId, limit: 50 }, every: 4 },
    { key: 'reasons:crisis', what: 'reasons', args: { kinds: ['bank'], acts: ['crisis'], limit: 50 }, every: 4 },
    { key: `explain:conf:${m.meId}`, what: 'explain', id: `conf:${m.meId}`, every: 4 },
  ];
  if (showCards(m)) for (const c of ['lend', 'bailout', 'fail', 'suspend_gold']) out.push({ key: `explain:crisis:${m.meId}:${c}`, what: 'explain', id: `crisis:${m.meId}:${c}`, every: 1 });
  return out;
}

/**
 * cycleSvg(values, fromWeek, pins) -> the credit cycle chart: conf 0-100 over the weeks held, the floor (20) and the
 * Depression line (40) dashed, pins at panic (red, broken bank) and continent crisis (dark, warning) weeks in view.
 */
export function cycleSvg(values, fromWeek, pins = []) {
  const v = (values ?? []).map((x) => (ok(x) ? x : null));
  if (v.filter((x) => x != null).length < 2) return `<span class="note">${icon('timer')}Too few weeks held for the chart yet.</span>`;
  const W = 520, H = 90, n = v.length, dx = W / Math.max(1, n - 1);
  const y = (c) => (H - 4 - (Math.max(0, Math.min(100, c)) / 100) * (H - 8)).toFixed(1);
  let d = '', pen = false;
  v.forEach((c, i) => { if (c == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${(i * dx).toFixed(1)} ${y(c)}`; pen = true; });
  const pinSvg = pins.filter((p) => p.week >= fromWeek && p.week < fromWeek + n).map((p) => {
    const x = ((p.week - fromWeek) * dx).toFixed(1);
    const col = p.kind === 'panic' ? 'var(--neg)' : 'var(--warn)';
    return `<line x1="${x}" y1="2" x2="${x}" y2="${H - 2}" stroke="${col}" stroke-width="1.5" stroke-dasharray="${p.kind === 'panic' ? '0' : '3 2'}"><title>${p.kind === 'panic' ? 'bank panic' : 'continent crisis'}, week ${p.week}</title></line>`
      + `<text x="${x}" y="10" font-size="10" text-anchor="middle" fill="${col}">${p.kind === 'panic' ? '▼' : '◆'}</text>`;
  }).join('');
  return `<svg class="cycle" role="img" aria-label="credit confidence, last ${n} weeks" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">`
    + `<line x1="0" x2="${W}" y1="${y(40)}" y2="${y(40)}" stroke="var(--line)" stroke-dasharray="4 3"/>`
    + `<line x1="0" x2="${W}" y1="${y(20)}" y2="${y(20)}" stroke="var(--dim)" stroke-dasharray="2 3"/>`
    + `${pinSvg}<path d="${d}" fill="none" stroke="var(--info)" stroke-width="2"/></svg>`;
}

function weeksChip(kind, n, ic, text) {
  return n > 0 ? chip(kind, `${text}: ${n} weeks left`, { icon: ic }) : chip('neutral', `${text}: none`);
}

function cardsHtml(m) {
  const meId = m.meId;
  const list = cardsOf(m).map(({ card, available, why }) => {
    const [ic, title, blurb] = CARD_TEXT[card];
    const entry = m.get(`explain:crisis:${meId}:${card}`);
    let lines = `<div class="ln">${icon('timer')}<span>Working out the effects…</span></div>`;
    if (entry) {
      const { rows } = entryLines(entry);
      lines = rows.map((r) => `<div class="ln">${icon(r.icon ?? 'info')}<span>${esc(r.label)}</span><span class="num" data-explain="crisis:${esc(meId)}:${esc(card)}">${esc(r.text)}</span></div>`).join('');
    } else if (m.cache.get(`explain:crisis:${meId}:${card}`)?.error) lines = `<div class="ln">${notYet()}</div>`;
    return `<div class="ccard"><h4>${icon(ic, { size: 20 })}${esc(title)}</h4><div class="note">${esc(blurb)}</div>${lines}`
      + `<div>${available ? actButton({ cmd: 'crisisCard', args: { card }, slot: 'card', label: 'Play this card', icon: ic,
        confirm: `${title}: one card per Panic, and it cannot be taken back.`, confirmTitle: 'Crisis card', confirmOk: 'Play it' })
        : `${lockChip(why ? `locked: ${why}` : 'locked', card === 'lend' ? GATES.LOLR : null)}`}</div></div>`;
  }).join('');
  return `<div class="card"><div class="alertline tn tn-neg">${icon('broken-bank')}<b>Panic: choose how to meet it.</b> <span>If no card is played, the banks are let fail.</span></div>`
    + `<div class="cards">${list}</div>${pvSlot('card')}</div>`;
}

function rateRow(m, t) {
  const head = `<div class="nm">${icon('bank')}Bank rate <small>${esc(GATES.RATE)}</small></div>`;
  if (!t.known) return `<div class="tool first">${head}<div class="ctl">${notYet()}</div></div>`;
  const now = m.v('bankRate'), target = m.v('rateTarget');
  if (!t.rate) {
    return `<div class="tool first">${head}<div class="ctl">${lockChip('locked: needs the Central bank law', GATES.RATE)}`
      + `<span>Continent rate in use: ${value(now, 'pct', { icon: 'bank', explain: `bond:${m.meId}` })}</span></div></div>`;
  }
  const auto = m.ui.autoRate ?? true;
  return `<div class="tool first">${head}<div class="ctl">`
    + `<span>now ${value(now, 'pct', { icon: 'bank', explain: `conf:${m.meId}` })}</span><span>target ${value(target, 'pct', { icon: 'bank' })}</span>`
    + `<span>rule of thumb ${m.has('rateRule') ? value(m.v('rateRule'), 'pct', { icon: 'bank' }) : notYet()}</span>`
    + `${numInput(m, 'rate', ok(target) ? Math.round(target * 1000) / 10 : 4, { min: 2, max: 10, step: 0.5, label: 'bank rate %' })}<span class="count">%</span>`
    + `${actButton({ preview: 'bankRate', input: 'rate', arg: 'rate', scale: 0.01, slot: 'rate', label: 'Show effect' })}`
    + `${actButton({ cmd: 'setBankRate', input: 'rate', arg: 'rate', scale: 0.01, slot: 'rate', label: 'Set', icon: 'bank', after: { autoRate: false } })}`
    + `<label class="auto"><input type="checkbox" data-ui="autoRate" data-auto-cmd="setBankRate"${auto ? ' checked' : ''}>bank desk sets it (auto)</label>`
    + `</div>${pvSlot('rate')}${noteHtml('info', 'Moves at most 0.5 point every 4 weeks. Steers prices and the currency; little effect on how deep a slump goes.')}</div>`;
}

function lolrRow(m, t) {
  const head = `<div class="nm">${icon('life-ring')}Last-resort lending <small>${esc(GATES.LOLR)}</small></div>`;
  if (!t.known) return `<div class="tool">${head}<div class="ctl">${notYet()}</div></div>`;
  if (!t.lolr) return `<div class="tool">${head}<div class="ctl">${lockChip(t.law ? 'locked: needs the tech' : 'locked: needs the Central bank law and the tech', GATES.LOLR)}</div></div>`;
  return `<div class="tool">${head}<div class="ctl"><span>lent now ${value(m.v('lolrLent'), 'money', { explain: `crisis:${m.meId}:lend` })}</span>`
    + `<span>central bank gold ${value(m.v('cbGold'), 'money', { icon: 'gold' })}</span>`
    + `<span class="note">${icon('info')}Lends by itself to sound banks in a Panic or a run; repaid once confidence is back above 40.</span></div></div>`;
}

function limitRows(m, t) {
  const limHead = `<div class="nm">${icon('bank')}Lending limit <small>${esc(GATES.LIMITS)}</small></div>`;
  const shHead = `<div class="nm">${icon('building')}Owners' share of new buildings <small>${esc(GATES.LIMITS)}</small></div>`;
  if (!t.known) return `<div class="tool first">${limHead}<div class="ctl">${notYet()}</div></div><div class="tool">${shHead}<div class="ctl">${notYet()}</div></div>`;
  if (!t.limit) {
    const lk = lockChip(t.law ? 'locked: needs the tech' : 'locked: needs the Central bank law and the tech', GATES.LIMITS);
    return `<div class="tool first">${limHead}<div class="ctl">${lk}</div></div><div class="tool">${shHead}<div class="ctl">${lk}</div></div>`;
  }
  const f = m.v('limitFactor'), s = m.v('ownersShare');
  const autoL = m.ui.autoLimit ?? true, autoS = m.ui.autoShare ?? true;
  return `<div class="tool first">${limHead}<div class="ctl"><span>now ${value(f, 'ratio', { icon: 'bank', word: '× the capital rule' })}</span>`
    + `${numInput(m, 'limit', ok(f) ? Math.round(f * 100) / 100 : 1, { min: 0.75, max: 1.75, step: 0.05, label: 'lending limit factor' })}<span class="count">×</span>`
    + `${actButton({ preview: 'lendingLimit', input: 'limit', arg: 'factor', slot: 'limit', label: 'Show effect' })}`
    + `${actButton({ cmd: 'setLendingLimit', input: 'limit', arg: 'factor', slot: 'limit', label: 'Set', icon: 'bank', after: { autoLimit: false } })}`
    + `<label class="auto"><input type="checkbox" data-ui="autoLimit" data-auto-cmd="setLendingLimit"${autoL ? ' checked' : ''}>bank desk sets it (auto)</label></div>${pvSlot('limit')}</div>`
    + `<div class="tool">${shHead}<div class="ctl"><span>now ${value(s, 'pct', { icon: 'coin' })}</span>`
    + `${numInput(m, 'share', ok(s) ? Math.round(s * 100) : 30, { min: 15, max: 80, step: 1, label: "owners' share %" })}<span class="count">%</span>`
    + `${actButton({ preview: 'ownersShare', input: 'share', arg: 'share', scale: 0.01, slot: 'share', label: 'Show effect' })}`
    + `${actButton({ cmd: 'setOwnersShare', input: 'share', arg: 'share', scale: 0.01, slot: 'share', label: 'Set', icon: 'building', after: { autoShare: false } })}`
    + `<label class="auto"><input type="checkbox" data-ui="autoShare" data-auto-cmd="setOwnersShare"${autoS ? ' checked' : ''}>bank desk sets it (auto)</label></div>${pvSlot('share')}</div>`;
}

const PART_WORDS = {
  part_profit: ['bank profits', 'Bank profits are above their 3-year trend', 'Bank profits are below their 3-year trend'],
  part_loss: ['bad loans', '', 'Loans gone bad in the last 12 months (borrowers who could not pay)'],
  part_politics: ['politics', 'A happy Exchange and calm streets', 'Unhappy interest groups or turmoil'],
};

/** creditAdvice(m) -> what confidence and the phase mean, the parts pulling it, and the tools for this phase. */
export function creditAdvice(m) {
  const conf = m.v('conf'), ph = PHASE_IDS[m.v('phase')] ?? null, panic = m.v('panic') === 1;
  if (!ok(conf)) return '';
  const t = toolsOf(m), entry = m.get(`explain:conf:${m.meId}`);
  const by = new Map((entry?.lines ?? []).map((l) => [l.key, l.value]));
  const target = by.get('target');
  const why = [];
  if (ok(target)) why.push(Math.abs(target - conf) <= 1
    ? `Confidence is holding steady: its target is <b>${Math.round(target)}</b>, the same as now.`   // night 3: was "heading nowhere"
    : `Confidence is heading ${target > conf ? 'up' : 'down'}: target <b>${Math.round(target)}</b> against ${Math.round(conf)} now (moves a little each month end).`);
  const parts = Object.keys(PART_WORDS).map((k) => ({ k, v: by.get(k) })).filter((x) => ok(x.v) && Math.abs(x.v) >= 0.5).sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
  for (const { k, v } of parts) why.push(`<span class="${v > 0 ? 'chg-up' : 'chg-dn'}">${v > 0 ? '+' : '−'}${Math.abs(Math.round(v))} points</span>: ${esc(PART_WORDS[k][v > 0 ? 1 : 2] || PART_WORDS[k][0])}.`);
  const g = m.v('lendGrowth');
  if (ok(g)) why.push(g < 0 ? `Bank lending shrank ${Math.abs(Math.round(g * 100))}% in 12 months.` : `Bank lending grew ${Math.round(g * 100)}% in 12 months${g > 0.15 ? ' (over 15%: overheating)' : ''}.`);
  if (!entry) why.push(`${icon('timer', { size: 13 })}Working out the causes…`);
  const rateTool = t.rate ? jumpBtn('tools', 'Set the bank rate', 'bank') : lawBtn(m, /central|bank/i, 'Central bank law');
  const lockedTech = !t.known || t.rate ? '' : openBtn('techtree', { tech: GATES.RATE }, `Research ${GATES.RATE}`, 'tech');
  let tone = 'info', title, meaning, todo = [];
  if (panic) {
    tone = 'neg'; title = 'Bank panic';
    meaning = 'Bad loans have eaten a third of the banks’ normal capital. Depositors run, banks call in loans and firms lose credit. Play a crisis card above, or the banks fail by themselves.';
    todo = [t.lolr ? jumpBtn('tools', 'Set up last-resort lending', 'life-ring') : openBtn('techtree', { tech: GATES.LOLR }, `Research ${GATES.LOLR} (last-resort lending)`, 'tech'), tabBtn('banks', 'Open Banks to see bank health', 'bank'), tabBtn('budget', 'Open Budget: works programme', 'shovel-rail')];
  } else if (ph === 'depression' || conf < 40) {
    tone = 'warn'; title = `Credit is scarce (confidence ${Math.round(conf)})`;
    meaning = 'Banks lend little and charge more, so fewer buildings are expanded and firms hold back. Confidence returns slowly as bad loans age out of the 12-month window.';
    todo = [t.rate ? jumpBtn('tools', 'Lower the bank rate', 'bank') : rateTool, t.limit ? jumpBtn('tools', 'Raise the lending limit', 'bank') : '', tabBtn('budget', 'Open Budget to start the works programme', 'shovel-rail'), tabBtn('invest', 'Open Investment: government construction', 'building'), lockedTech].filter(Boolean);
  } else if (ph === 'overheating') {
    tone = 'warn'; title = 'Credit is overheating';
    meaning = 'Lending grows faster than 15% a year. Prices and wages rise, and loans made now are the bad loans of the next downturn.';
    todo = [t.rate ? jumpBtn('tools', 'Raise the bank rate', 'bank') : rateTool, t.limit ? jumpBtn('tools', 'Tighten the lending limit', 'bank') : '', tabBtn('budget', 'Open Budget to run a surplus', 'treasury'), lockedTech].filter(Boolean);
  } else if (ok(target) && target < conf - 10) {
    tone = 'warn'; title = `Credit confidence is sliding (${Math.round(conf)}, heading for ${Math.round(target)})`;
    meaning = 'Lenders expect worse. Below 40 credit dries up and investment stalls. Act on the biggest cause below before it gets there.';
    todo = [t.rate ? jumpBtn('tools', 'Lower the bank rate', 'bank') : rateTool, tabBtn('banks', 'Open Banks to see bank health', 'bank'), tabBtn('invest', 'Open Investment to see why profits are low', 'building'), lockedTech].filter(Boolean);
  } else {
    tone = 'pos'; title = `Credit is healthy (${ph ?? 'steady'}, confidence ${Math.round(conf)})`;
    meaning = 'Banks lend at normal rates; investors can borrow for new buildings.';
    todo = [tabBtn('invest', 'Open Investment to see what investors build', 'building'), t.rate ? jumpBtn('tools', 'Set the bank rate', 'bank') : rateTool].filter(Boolean);
  }
  if (parts.some((x) => x.k === 'part_politics' && x.v < -0.5)) todo.push(openBtn('interests', {}, 'Open Interest groups to see who is unhappy', 'ig'));
  todo.push(openBtn('map', { overlay: 'confidence' }, 'Every nation\u2019s credit on the map', 'map'));
  return adviceHtml({ tone, title, meaning: esc(meaning), why, todo });
}

export function html(m) {
  const nid = m.meId;
  const conf = m.v('conf'), phIdx = m.v('phase'), panic = m.v('panic') ?? 0, strain = m.v('strain') ?? 0;
  const ph = ok(phIdx) ? PHASE_IDS[phIdx] ?? null : null;
  const header = `<p class="lede">${icon('info')}<b>${esc(HEADER.split('. ')[0])}.</b> ${esc(HEADER.split('. ').slice(1).join('. '))} `
    + `<button type="button" data-tab="budget">${icon('shovel-rail')}Budget</button></p>`;

  if (conf === undefined) return header + cardHtml('Credit', 'gauge', `${notYet('finance')}`);

  const t = toolsOf(m);
  const pt = ph ? phaseTone(ph) : null;
  const phaseChip = ph ? `<span class="chip ${pt.cls}" data-explain="phase:${esc(nid)}" tabindex="0">${icon(`ph-${ph}`)}${esc(ph)}</span>` : notYet();
  const card = m.v('card');
  const played = panic === 1 && card > 0 ? chip('info', `Card played: ${CARD_TEXT[CARD_IDS[card]]?.[1] ?? CARD_IDS[card]}`, { icon: 'check' }) : '';

  const dialCard = cardHtml('Credit confidence', 'gauge',
    `<div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap"><span data-explain="conf:${esc(nid)}" tabindex="0">${dial({ conf, phase: ph, panic, strain, size: 170 })}</span>`
    + kvHtml([
      ['gauge', 'Phase', `${phaseChip} ${played}${phaseKeptNote(ph, m.v('lendGrowth'))}`],
      ['trend', 'Lending growth, 12 months', value(m.v('lendGrowth'), 'pct', { icon: 'trend', explain: `phase:${nid}` })],
      ['warning', 'Strain', weeksChip('warn', strain, 'warning', 'strain')],
      ['broken-bank', 'Panic', panic === 1 ? chip('neg', 'in a Panic', { icon: 'broken-bank' }) : chip('pos', 'no panic', { icon: 'check' })],
      ['bank', 'Continent rate', value(m.cont?.contRate ?? undefined, 'pct', { icon: 'bank' })],
    ]) + `</div>`);

  const ser = m.get(`series:conf:${m.me}`);
  const pins = [
    ...(m.get(`reasons:panic:${m.me}`) ?? []).map((r) => ({ week: r.week, kind: 'panic' })),
    ...(m.get('reasons:crisis') ?? []).map((r) => ({ week: r.week, kind: 'crisis' })),
  ];
  const held = ser?.values?.[0]?.length ?? 0;
  const cycle = cardHtml('Credit cycle', 'trend', cycleSvg(ser?.values?.[0], ser?.fromWeek ?? 0, pins)
    + `<p class="note">${icon('broken-bank')}▼ bank panic · ${icon('warning')}◆ continent crisis · dashed: Depression line 40, floor 20${held ? ` · <span class="count">last ${held} weeks</span>` : ''}${m.cont?.crisisCount ? ` · <span class="count">${m.cont.crisisCount} continent crises so far</span>` : ''}</p>`);

  const toolsCard = `<div data-anchor="tools"></div>` + cardHtml('Central bank tools', 'bank', rateRow(m, t) + lolrRow(m, t)
    + `<details data-ui="more"${m.ui.more ? ' open' : ''}><summary>${icon('menu')}More tools</summary>${limitRows(m, t)}</details>`);

  return header + (showCards(m) ? cardsHtml(m) : '') + creditAdvice(m) + `<div class="grid">${dialCard}${cycle}</div>` + toolsCard + neighboursHtml(m);
}
