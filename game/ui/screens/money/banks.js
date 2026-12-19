// Money tab 4: Banks (P9 s.8 T11; M4 bank health, PROV: one banking sector per nation, s.13 issue 3). One row
// per nation: health word + cracks (month block, rule in worker/snapshot.js healthOf), deposits, loans, capital,
// capital ÷ loans, confidence, phase, failures, weeks left of strain / rebuilding (weekly N arrays).

import { icon } from '../../kit/icons.js';
import { esc } from '../../kit/html.js';
import { value, notYet, chip } from '../../kit/chips.js';
import { table } from '../../kit/table.js';
import { phaseTone } from '../../kit/tone.js';
import { cardHtml, noteHtml, adviceHtml, tabBtn } from './index.js';
import { PHASE_IDS } from './central.js';

export const id = 'banks';
export const name = 'Banks';
const ICON = 'bank';
export { ICON as icon };

/** M4 words worst first, with their tone and pair (neg+warning, info+timer, neg+warning, warn+word, pos+check). */
export const HEALTH = Object.freeze({
  failing: { kind: 'neg', icon: 'warning', word: 'Failing', cracks: 4 },
  rebuilding: { kind: 'info', icon: 'timer', word: 'Rebuilding', cracks: 3 },
  weak: { kind: 'neg', icon: 'warning', word: 'Weak', cracks: 2 },
  stretched: { kind: 'warn', icon: null, word: 'Stretched', cracks: 1 },
  sound: { kind: 'pos', icon: 'check', word: 'Sound', cracks: 0 },
});

/** healthChip(health, cracks, explainId) -> toned word with its pair and the crack marks (●○). */
export function healthChip(h, cracks, explain = null) {
  const d = HEALTH[h];
  if (!d) return notYet();
  const c = Number.isFinite(cracks) ? cracks : d.cracks;
  return `${chip(d.kind, d.word, { icon: d.icon, word: d.icon ? null : d.word, explain })} <span class="cracks count" aria-label="${c} cracks">${'●'.repeat(c)}${'○'.repeat(4 - c)}</span>`;
}

const ok = (v) => typeof v === 'number' && Number.isFinite(v);

export function wants(m) {
  return [{ key: `explain:health:${m.meId}`, what: 'explain', id: `health:${m.meId}`, every: 4 },
    { key: 'reasons:bankfail', what: 'reasons', args: { kinds: ['bank'], acts: ['fail'], limit: 200 }, every: 4 }];
}

/** banksAdvice(m) -> our banks' health in words, its causes (capital against loans, bad loans) and the tools. */
export function banksAdvice(m) {
  const h = (m.month?.banks ?? []).find((b) => b.n === m.me);
  if (!h || !HEALTH[h.health]) return '';
  const e = m.get(`explain:health:${m.meId}`), by = new Map((e?.lines ?? []).map((l) => [l.key, l.value]));
  const why = [];
  if (ok(h.capitalRatio)) why.push(`Capital is ${(h.capitalRatio * 100).toFixed(1)}% of loans (yardstick 8%)${h.capitalRatio < 0.08 ? ': thin' : ''}.`);
  const bad = by.get('bad');
  if (ok(bad) && bad > 0) why.push(`Bad loans in the last 12 months: <b>${Math.round(bad)}</b>. These eat capital and confidence.`);
  // night 3: strain is the alert window after confidence fell 5+ points in three months (core/finance/banks.js); it
  // does not call in loans (that is the lend.call record), so "Sound … banks are calling in loans" contradicted itself
  if ((m.v('strain') ?? 0) > 0) why.push(`Confidence fell 5 points or more in three months: on watch for ${m.v('strain')} more weeks.`);
  if ((m.v('freeze') ?? 0) > 0) why.push(`Rebuilding after a failure: ${m.v('freeze')} weeks left.`);
  const tone = { failing: 'neg', weak: 'neg', rebuilding: 'warn', stretched: 'warn', sound: 'pos' }[h.health];
  const meaning = {
    sound: 'Banks have the capital to keep lending. Investors can borrow for new buildings.',
    stretched: 'Banks are near their limit: they lend less, so fewer buildings get expanded.',
    weak: 'Capital is very thin. One more wave of bad loans could start a panic.',
    failing: 'Capital is gone. Without a bailout or last-resort lending, depositors lose money.',
    rebuilding: 'After a failure the banks rebuild capital before lending normally again.',
  }[h.health];
  const todo = h.health === 'sound' ? [tabBtn('invest', 'Open Investment to see what investors build', 'building')]
    : [tabBtn('central', 'Open credit tools', 'bank'), tabBtn('budget', 'Open Overview: works programme', 'shovel-rail'), tabBtn('debt', 'Open Assets to check room for a bailout', 'treasury')];
  return adviceHtml({ tone, title: `Our banks: ${HEALTH[h.health].word}`, meaning: esc(meaning), why, todo });
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * lastFailures(m) -> Map nation index -> { week, when, cut } for each nation's latest bank failure (bible s.9.4: "Failed
 * March 1857: depositors lost 18%; recapitalised"), from the `bank fail` reason records (actor = the bank, id = nation).
 */
export function lastFailures(m) {
  const out = new Map();
  const y0 = m.date?.year != null && Number.isFinite(m.week) ? m.date.year - Math.floor(m.week / 52) : 1836;
  for (const r of m.get('reasons:bankfail') ?? []) {
    const n = typeof r.actor?.id === 'number' ? r.actor.id : m.ids.nations?.indexOf(r.actor?.id);
    if (!(n >= 0) || (out.get(n)?.week ?? -1) > r.week) continue;
    const cut = (r.because ?? []).find((b) => b.factor === 'cut_share')?.value;
    out.set(n, { week: r.week, when: `${MONTHS[Math.min(11, Math.floor(((r.week % 52) / 52) * 12))]} ${y0 + Math.floor(r.week / 52)}`, cut });
  }
  return out;
}

export function html(m) {
  const lede = `<p class="lede">${icon('info')}One banking sector per nation. Health is judged at each month end; the other columns are this week's.</p>`;
  if (!m.has('deposits')) return lede + cardHtml('Banks', 'bank', notYet('finance'));
  const healthBy = new Map((m.month?.banks ?? []).map((b) => [b.n, b]));
  const lastFail = lastFailures(m);
  const rows = [];
  for (let n = 0; n < m.nNations; n++) {
    if (m.isNation?.(n) === false) continue;   // night 3: not the unorganised territory
    const nid = m.nid(n), h = healthBy.get(n);
    const ph = PHASE_IDS[m.v('phase', n)] ?? null;
    const pt = ph ? phaseTone(ph) : null;
    const strain = m.v('strain', n) ?? 0, freeze = m.v('freeze', n) ?? 0;
    const timers = [strain > 0 ? chip('warn', `strain ${strain} wk`, { icon: 'warning' }) : '', freeze > 0 ? chip('info', `rebuilding ${freeze} wk`, { icon: 'timer' }) : ''].join(' ').trim();
    rows.push({ key: nid, cls: n === m.me ? 'me' : null, cells: {
      nation: `${icon('flag', { label: 'nation' })}${esc(m.nName(n))}${n === m.me ? ' <small>(us)</small>' : ''}`,
      health: h ? healthChip(h.health, h.cracks, `health:${nid}`) : notYet(),
      deposits: value(m.v('deposits', n), 'money'),
      loans: value(m.v('loans', n), 'money'),
      capital: value(m.v('capital', n), 'money', { explain: `health:${nid}` }),
      ratio: h && ok(h.capitalRatio) ? value(h.capitalRatio, 'pct', { icon: 'bank' }) : `<span class="count">${icon('info')}no loans</span>`,
      conf: value(m.v('conf', n), 'qty', { icon: 'gauge', explain: `conf:${nid}` }),
      phase: ph ? `<span class="chip ${pt.cls}" data-explain="phase:${esc(nid)}" tabindex="0">${icon(`ph-${ph}`)}${esc(ph)}</span>` : notYet(),
      failures: `<span class="count">${icon('broken-bank')}${esc(m.v('failures', n) ?? '—')}</span>`
        + (lastFail.has(n) ? `<div class="note">Failed ${esc(lastFail.get(n).when)}${ok(lastFail.get(n).cut) ? `: depositors lost ${Math.round(100 * lastFail.get(n).cut)}%` : ''}; recapitalised</div>` : ''),
      timers: timers || `<span class="count">${icon('check')}none</span>`,
    } });
  }
  const cols = [{ key: 'nation', sort: true, label: 'Nation' }, { key: 'health', sort: true, label: 'Health', icon: 'bank' }, { key: 'deposits', sort: true, label: 'Deposits', num: true },
    { key: 'loans', sort: true, label: 'Loans', num: true }, { key: 'capital', sort: true, label: 'Capital', num: true }, { key: 'ratio', sort: true, label: 'Capital ÷ loans', num: true },
    { key: 'conf', sort: true, label: 'Confidence', num: true }, { key: 'phase', sort: true, label: 'Credit cycle' }, { key: 'failures', sort: true, label: 'Failures', num: true },
    { key: 'timers', sort: true, label: 'Weeks left' }];
  const legend = noteHtml('info', 'Failing: capital below 0 · Rebuilding: 26 weeks after a failure · Weak: capital below 1.6% of deposits · Stretched: capital below 8% of loans, or calling in loans · else Sound.');
  return lede + banksAdvice(m) + cardHtml('Banks by nation', 'bank', `<div class="tblwrap">${table({ sortId: 'banks', cols, rows, empty: 'No nations' })}</div>${legend}`);
}
