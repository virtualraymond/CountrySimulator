// Money tab 4: Banks (P9 s.8 T11; M4 bank health, PROV: one banking sector per nation, s.13 issue 3). One row
// per nation: health word + cracks (month block, rule in worker/snapshot.js healthOf), deposits, loans, capital,
// capital ÷ loans, confidence, phase, failures, weeks left of strain / rebuilding (weekly N arrays).

import { icon } from '../../kit/icons.js';
import { esc } from '../../kit/html.js';
import { value, notYet, chip } from '../../kit/chips.js';
import { table } from '../../kit/table.js';
import { phaseTone } from '../../kit/tone.js';
import { cardHtml, noteHtml } from './index.js';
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

export function html(m) {
  const lede = `<p class="lede">${icon('info')}One banking sector per nation. Health is judged at each month end; the other columns are this week's.</p>`;
  if (!m.has('deposits')) return lede + cardHtml('Banks', 'bank', notYet('finance'));
  const healthBy = new Map((m.month?.banks ?? []).map((b) => [b.n, b]));
  const rows = [];
  for (let n = 0; n < m.nNations; n++) {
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
      failures: `<span class="count">${icon('broken-bank')}${esc(m.v('failures', n) ?? '—')}</span>`,
      timers: timers || `<span class="count">${icon('check')}none</span>`,
    } });
  }
  const cols = [{ key: 'nation', label: 'Nation' }, { key: 'health', label: 'Health', icon: 'bank' }, { key: 'deposits', label: 'Deposits', num: true },
    { key: 'loans', label: 'Loans', num: true }, { key: 'capital', label: 'Capital', num: true }, { key: 'ratio', label: 'Capital ÷ loans', num: true },
    { key: 'conf', label: 'Confidence', num: true }, { key: 'phase', label: 'Phase' }, { key: 'failures', label: 'Failures', num: true },
    { key: 'timers', label: 'Weeks left' }];
  const legend = noteHtml('info', 'Failing: capital below 0 · Rebuilding: 26 weeks after a failure · Weak: capital below 1.6% of deposits · Stretched: capital below 8% of loans, or calling in loans · else Sound.');
  return lede + cardHtml('Banks by nation', 'bank', `<div class="tblwrap">${table({ cols, rows, empty: 'No nations' })}</div>${legend}`);
}
