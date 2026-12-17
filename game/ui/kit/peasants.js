// Depeasanting views (docs/ledger/DEPEASANTING.md s.9). Pure HTML builders over the worker's 'depeasant' detail and the
// building detail's methods / hires blocks. Colour always comes with an icon or arrow; every number has a hover.
//
//   peasantGaugeHtml(d, names) -> Workforce panel: the pool, crowding, income, leave threshold against the laborer wage
//   bindingChipHtml(b)         -> one chip: Capital / Labour / Resources and markets, hover breakdown
//   hiresHtml(h)               -> "Demand from hires" line of the building card
//   methodCostHtml(c)          -> equipment bill, learning ramp, break-even wage of one method card
//   rampNote()                 -> the switch-cost sentence that replaced "50% for 4 weeks"

import { esc } from './html.js';
import { icon } from './icons.js';
import { chip } from './chips.js';
import { money, pct, num, ok, MINUS } from './fmt.js';

export const PEAS_CSS = `
.pg { display: grid; gap: 4px; margin: 4px 0 8px; font-size: 13px; }
.pg-row { display: grid; grid-template-columns: minmax(110px, 1.1fr) repeat(4, minmax(70px, 1fr)) minmax(150px, 2fr); gap: 6px; align-items: center; padding: 3px 6px; border-bottom: 1px solid #ffffff14; }
.pg-row.h { color: var(--dim); font-size: 11.5px; } .pg-row.tot { background: var(--row-hi); }
.pg-track { position: relative; height: 10px; background: #00000050; border: 1px solid #ffffff30; }
.pg-track b { position: absolute; top: 0; bottom: 0; left: 0; background: var(--gold); } .pg-track i { position: absolute; top: -3px; bottom: -3px; width: 2px; background: #fff; z-index: 1; }
.pg-ch { display: inline-flex; gap: 4px; flex-wrap: wrap; align-items: center; }
.bind-chip { cursor: help; }
.mc-cost { display: grid; gap: 2px; font-size: 12px; color: var(--dim); } .mc-cost > span { display: flex; gap: 4px; align-items: center; flex-wrap: wrap; }
.mc-be.pos { color: #a8e0a0; } .mc-be.neg { color: #ffb0a0; } .bd-hires { margin: 4px 0; font-size: 12.5px; display: flex; gap: 4px; align-items: center; flex-wrap: wrap; }
`;

const PAY = (v) => money(v);

/** channelChips(list) -> the turning-point channels moving, each with its hover. */
export function channelChips(list) {
  if (!list?.length) return `<span class="tn tn-neutral" title="Nothing is lifting the leave threshold yet: crowding, the staple price and the size of the pool are all steady.">${icon('info', { size: 13 })}steady</span>`;
  const ic = { crowding: 'people', food: 'grain', pool: 'plot' };
  return list.map((c, i) => `<span class="tn tn-${i === 0 ? 'pos' : 'info'}" title="${esc(c.note)}">${icon(ic[c.id] ?? 'info', { size: 13 })}<b class="sg">${i === 0 ? '▲' : '·'}</b>${esc(c.label)}</span>`).join(' ');
}

function rowHtml(r, label, tot = false) {
  const gap = r.wage - r.threshold, can = gap >= 0;
  const frac = r.P0 > 0 ? r.peasants / r.P0 : null;
  const top = Math.max(r.wage, r.threshold, 1e-9) * 1.15;
  const bar = `<span class="pg-track" title="Black fill: nothing. White tick: the leave threshold (${esc(PAY(r.threshold))}). Gold bar: the going laborer wage (${esc(PAY(r.wage))}). Peasants leave once the wage reaches the tick."><b style="width:${Math.min(100, (r.wage / top) * 100).toFixed(1)}%"></b><i style="left:${Math.min(100, (r.threshold / top) * 100).toFixed(1)}%"></i></span>`;
  return `<div class="pg-row${tot ? ' tot' : ''}"><span>${icon(tot ? 'flag' : 'state', { size: 14 })}<b>${esc(label)}</b></span>`
    + `<span class="num" title="Peasant workers on the plots, counting wage workers parked there (staff units; 1 = 1,000 workers). Plot land is ${esc(num(r.P0, 1))}.">${icon('plot', { size: 13 })}${esc(num(r.peasants, 1))}</span>`
    + `<span class="num" title="Crowding: peasants over plot land. Above 1 the plot is overcrowded and each peasant earns less; below 1 each earns the full product.">${frac == null ? '—' : esc(num(frac, 2))}${frac != null && frac > 1 ? ` <b class="tn tn-warn">▲</b>` : ''}</span>`
    + `<span class="num" title="Peasant income a week: plot product at the 13-week staple price after dues, plus cottage cash.">${icon('coin', { size: 13 })}${esc(PAY(r.income))}</span>`
    + `<span class="num" title="The leave threshold: a peasant takes a wage job only if it pays at least 1.1 times peasant income. Going laborer wage: ${esc(PAY(r.wage))}.">${esc(PAY(r.threshold))} <small>vs</small> ${esc(PAY(r.wage))}</span>`
    + `<span class="${can ? 'tn tn-pos' : 'tn tn-neg'}" title="${can ? 'Laborer wages beat the threshold: peasants are free to leave for wage jobs' : 'Laborer wages are below the threshold: peasants stay on the land'}">${icon(can ? 'check' : 'lock', { size: 13 })}<b class="sg">${can ? '▲' : '▼'}</b>${esc(can ? '+' : MINUS)}${esc(PAY(Math.abs(gap)))}</span>`
    + `<span class="pg-ch">${bar}${tot ? '' : ''}</span></div>`;
}

/** peasantGaugeHtml(d) -> the pool gauge: a row for the nation, one per state, then the channels moving. d = depeasant detail. */
export function peasantGaugeHtml(d) {
  if (!d?.states?.length) return '';
  const head = `<div class="pg-row h"><span></span><span>${icon('plot', { size: 12 })}Peasants</span><span>${icon('people', { size: 12 })}Crowding</span><span>${icon('coin', { size: 12 })}Peasant income</span><span>${icon('worker', { size: 12 })}Leave threshold vs laborer wage</span><span>Gap</span><span>Wage against threshold</span></div>`;
  const nat = d.nation, rows = d.states.map((s) => rowHtml(s, s.name)).join('');
  const quota = d.states.some((s) => s.quota) ? `<p class="lw-dim">${icon('lock')}Serfdom's quota is holding some peasants back: only part of the pool may leave each week.</p>` : '';
  return `<div class="sect-h">${icon('plot')}Peasant pool<small class="wf-sm">who is left on the land, and what it takes to pull them off</small></div><div class="pg">${head}${rowHtml(nat, 'Nation', true)}${rows}</div>`
    + `<p class="wf-links"><span>${icon('trend')}<b>Turning point</b>: </span><span class="pg-ch" title="The leave threshold rises toward the wage by crowding easing as people leave, a higher food price, or the pool running out">${channelChips(nat.channel ? d.states.flatMap((s) => s.channels).reduce((a, c) => (a.some((x) => x.id === c.id) ? a : [...a, c]), []).sort((a, b) => b.value - a.value) : [])}</span></p>${quota}`;
}

const BIND = {
  capital: { label: 'Capital', ic: 'coin', kind: 'warn' },
  labour: { label: 'Labour', ic: 'worker', kind: 'warn' },
  resources: { label: 'Resources and markets', ic: 'crate', kind: 'info' },
};

/** bindingChipHtml(b) -> one chip naming what limits growth now; the hover lists all three counts. */
export function bindingChipHtml(b) {
  if (!b) return '';
  const k = BIND[b.kind] ?? BIND.resources;
  const tip = [
    `Capital: ${b.capital.count > 0 ? `${num(b.capital.count)} good projects found no money, costing ${money(b.capital.cost)}` : 'every project that beats the interest rate is funded'}.`,
    `Labour: ${b.labour.count > 0 ? `${num(b.labour.count)} buildings have had vacancies for 4 weeks or more with no candidate at the going wage` : 'no building has stalled vacancies'}${b.labour.quotaStates ? ` (${num(b.labour.quotaStates)} states held back by the Serfdom quota are not counted)` : ''}.`,
    `Resources and markets: ${num(b.resources.short)} buildings short of inputs, ${num(b.resources.loss)} selling below cost.`,
  ].join('\n');
  const n = b.kind === 'capital' ? b.capital.count : b.kind === 'labour' ? b.labour.count : b.resources.short + b.resources.loss;
  return `<span class="tb-i tb-s bind-chip tn tn-${k.kind}" title="${esc(`Binding factor now: ${k.label}\n${tip}`)}">${icon(k.ic, { size: 18 })}<span class="lbl">binding</span><b>${esc(k.label)}</b>${n > 0 ? ` <small>${esc(num(n))}</small>` : ''}<b class="sg">▲</b></span>`;
}

/** hiresHtml(h) -> "Demand from hires": families taken off the land x (wage - what a peasant spends in the market). */
export function hiresHtml(h) {
  if (!h || !(h.staff > 0)) return '';
  return `<div class="bd-hires" title="Staff hired from the land stop living off their plot and buy in the market. Staff ${esc(num(h.staff, 2))} (thousand workers) x (wage ${esc(PAY(h.wage))} − peasant market spend ${esc(PAY(h.peasantSpend))}) a week. An upper bound: staff hired from the jobless add less.">${icon('demand')}<b>Demand from hires</b> <span class="num tn tn-pos">${icon('coin', { size: 13 })}<b class="sg">▲</b>+${esc(PAY(h.demand))}</span> <small>a week of new spending in the market</small></div>`;
}

/** methodCostHtml(c) -> what a switch to this method costs: equipment bill, ramp, and the break-even wage (labour-saving only). */
export function methodCostHtml(c, goodNameOf = (g) => g) {
  if (c.current || !ok(c.rampMonths)) return '';
  const bill = (c.equip ?? []).map((x) => `${esc(goodNameOf(x.good))} ${esc(num(x.qty, 1))}`).join(', ');
  const cost = `<span title="Equipment bought from the market at today's prices during the retool: ${esc(bill || 'none')}. If the goods cannot be bought, the retool waits.">${icon('wrench', { size: 13 })}Equipment bill <b>${esc(PAY(c.equipCost ?? 0))}</b></span>`;
  const ramp = `<span title="Output starts at 50% and climbs to 100% over ${esc(num(c.rampMonths, 1))} months. Know-how: ${esc(pct(c.knowHow ?? 0))} of this building type already runs it in your nation; the more, the shorter the ramp (3 to 12 months).">${icon('timer', { size: 13 })}Learning ramp <b>${esc(num(c.rampMonths, 1))} months</b> from 50%</span>`;
  const be = c.breakEven;
  const brk = be?.any ? `<span class="mc-be ${be.any === 'always' ? 'pos' : 'neg'}" title="${be.any === 'always' ? 'Earns more than the current method at every wage level' : 'Earns less than the current method at every wage level'}, at today's prices.">${icon(be.any === 'always' ? 'check' : 'warning', { size: 13 })}<b class="sg">${be.any === 'always' ? '▲' : '▼'}</b>Break-even wage <b>${be.any === 'always' ? 'any wage' : 'never'}</b></span>`
    : be ? `<span class="mc-be ${be.pays ? 'pos' : 'neg'}" title="The wage level at which this method and the current one earn the same profit at today's prices: ${esc(PAY(be.wage))} a week per worker, against ${esc(PAY(be.wageNow))} now. Pays only ${be.side === 'below' ? 'below' : 'above'} it.">${icon(be.pays ? 'check' : 'warning', { size: 13 })}<b class="sg">${be.pays ? '▲' : '▼'}</b>Break-even wage <b>${esc(PAY(be.wage))}</b> <small>now ${esc(PAY(be.wageNow))}: ${be.pays ? 'pays already' : 'not yet'}</small></span>` : '';
  return `<div class="mc-cost">${cost}${ramp}${brk}</div>`;
}

/** rampNote() -> the switch-cost sentence for the method card note and the Switch dialog. */
export const rampNote = 'A switch is a project: it buys an equipment bill from the market, then output starts at 50% and climbs to 100% over a learning ramp (3 to 12 months, shorter as more of your buildings of this type use the method). Staff are paid in full throughout. Then no change for 8 weeks.';

/**
 * poolGaugeHtml(row, { name }) -> the State tile's half-circle gauge (UI rework s.9): peasants still on the land over the plot's places
 * (the 'depeasant' detail's peasants / P0). Under 100% the plots have room; the arc is the share, the hover gives the exact lines.
 */
export function poolGaugeHtml(row, { name = '' } = {}) {
  const f = row && row.P0 > 0 && ok(row.peasants) ? row.peasants / row.P0 : null;
  if (f == null) return `<div class="st" title="no plot land in this state"><b>${icon('plot', { size: 16 })}${'\u2014'}</b><span>peasant pool</span></div>`;
  const c = Math.max(0, Math.min(1, f)), R = 30, cx = 36, cy = 36, a = Math.PI * (1 - c);
  const x1 = cx + R * Math.cos(a), y1 = cy - R * Math.sin(a);
  const tone = f > 1 ? 'neg' : f > 0.6 ? 'warn' : 'pos';
  const tip = `Peasant pool${name ? ` in ${name}` : ''}: ${num(row.peasants, 1)} peasant workers on ${num(row.P0, 1)} of plot land (staff units, 1 = 1,000 workers), ${pct(f)}. Crowding ${num(f, 2)}${f > 1 ? ': overcrowded, each peasant earns less' : ''}. Peasant income ${PAY(row.income)} a week against a laborer wage of ${PAY(row.wage)}.`;
  return `<div class="st pool ${tone}" title="${esc(tip)}"><svg class="pgauge" width="72" height="42" viewBox="0 0 72 42" role="img" aria-label="peasant pool ${Math.round(f * 100)}%">`
    + `<path d="M${cx - R} ${cy}A${R} ${R} 0 0 1 ${cx + R} ${cy}" fill="none" stroke="var(--line)" stroke-width="7"/>`
    + `<path d="M${cx - R} ${cy}A${R} ${R} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}" fill="none" stroke="var(--${tone})" stroke-width="7"/></svg>`
    + `<b>${esc(pct(f))}${f > 1 ? ' ' + icon('warning', { size: 13 }) : ''}</b><span>peasants vs plot places</span></div>`;
}
