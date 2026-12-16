// Money tab 6: Investment (P9 s.8 T13). Building sites of our nation (month block `sites`, `project:<site>`
// ledgers), what is being built per good (`nComing`, NG axis; crane "+x% coming" red ▼ above INVEST.DEMAND_GROWTH,
// `coming:n:g`), the investors' held decision (`month.invest.held`) and the owners' share of new buildings.

import { icon } from '../../kit/icons.js';
import { esc } from '../../kit/html.js';
import { value, notYet, chip, goodChip } from '../../kit/chips.js';
import { table } from '../../kit/table.js';
import { pctBar } from '../../kit/bar.js';
import { pct } from '../../kit/fmt.js';
import { kvHtml, cardHtml, noteHtml } from './index.js';

export const id = 'invest';
export const name = 'Investment';
const ICON = 'crane';
export { ICON as icon };

/** INVEST.DEMAND_GROWTH (core/finance/investment.js): demand growth expected over a build. */
export const DEMAND_GROWTH = 0.03;

const ok = (v) => typeof v === 'number' && Number.isFinite(v);

/** comingHtml(v, explainId) -> -1 "new good"; > 3% red ▼ crane "+x% coming"; else neutral crane. */
export function comingHtml(v, explain) {
  if (!ok(v)) return notYet();
  if (v === -1) return chip('info', 'new good: none made yet', { icon: 'crane', explain });
  if (v > DEMAND_GROWTH) return `<span class="num tn tn-neg ex" data-explain="${esc(explain)}" tabindex="0">${icon('crane')}<b class="ar">▼</b>+${esc(pct(v))} coming</span>`;
  return `<span class="num ex" data-explain="${esc(explain)}" tabindex="0">${icon('crane')}+${esc(pct(v))} coming</span>`;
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
  else heldHtml = chip('warn', `holding back from ${m.bName(h.type)} in ${m.sName(h.state)}${h.why ? `: ${String(h.why).replace(/_/g, ' ')}` : ''}`, { icon: 'hard-hat' });
  const top = cardHtml('Investors', 'crane', kvHtml([
    ['building', "Owners' share of a new building", value(m.v('ownersShare'), 'pct', { icon: 'coin' })],
    ['hard-hat', 'Held back', heldHtml],
  ]) + noteHtml('info', "The rest is borrowed from the banks. The owners' share is a central bank tool (T-44) under Credit."));

  // sites
  const sites = m.month?.sites;
  let sitesHtml;
  if (!Array.isArray(sites)) sitesHtml = notYet();
  else {
    const own = sites.filter((s) => s.nation === me).sort((a, b) => b.frac - a.frac || a.id - b.id);
    const rows = own.slice(0, 60).map((s) => ({ key: String(s.id), cells: {
      what: `${icon('building')}<span data-explain="project:${esc(s.id)}" tabindex="0">${esc(m.bName(s.type))}</span>${s.priority ? ` ${chip('info', 'priority', { icon: 'pin' })}` : ''}`,
      state: `${icon('state')}${esc(m.sName(s.state))}`,
      size: value(s.size, 'qty', { icon: 'gear-run' }),
      done: `${pctBar(s.frac)} ${value(s.frac, 'pct', { icon: null })}`,
      weeks: value(s.weeks, 'weeks'),
      age: value(s.age, 'weeks'),
      stall: s.stall > 0 ? chip('warn', `stalled ${s.stall} wk`, { icon: 'timer' }) : chip('neutral', 'working', { icon: 'crane' }),
      want: Object.entries(s.want ?? {}).filter(([, q]) => q > 0).slice(0, 3).map(([g, q]) => goodChip(g, m.gName(g), { amount: q })).join(' ') || `<span class="count">${icon('check')}nothing</span>`,
    } }));
    sitesHtml = `<div class="tblwrap">${table({ cols: [{ key: 'what', label: 'Building' }, { key: 'state', label: 'State' }, { key: 'size', label: 'Size', num: true },
      { key: 'done', label: 'Done' }, { key: 'weeks', label: 'Build time', num: true }, { key: 'age', label: 'Age', num: true },
      { key: 'stall', label: 'Work' }, { key: 'want', label: 'Waiting for' }], rows, empty: 'No sites being built',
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
      rows.push({ v, row: { key: gid, cells: { good: goodChip(gid, m.gName(gid)), coming: comingHtml(v, `coming:${nid}:${gid}`) } } });
    }
    rows.sort((a, b) => (b.v === -1 ? 1e9 : b.v) - (a.v === -1 ? 1e9 : a.v));
    comingHtmlAll = table({ cols: [{ key: 'good', label: 'Good' }, { key: 'coming', label: 'Being built ÷ made now', num: true }], rows: rows.map((r) => r.row),
      empty: 'Nothing being built' }) + noteHtml('crane', `Red ▼ when more is coming than the ${Math.round(DEMAND_GROWTH * 100)}% demand growth expected over a build.`);
  }

  return lede + `<div class="grid">${top}${cardHtml('Being built, by good', 'crane', comingHtmlAll)}</div>` + cardHtml('Building sites', 'building', sitesHtml);
}
