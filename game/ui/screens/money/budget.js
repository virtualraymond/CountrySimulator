// Money tab 1: Budget (P9 s.8 T8, P5 data). Taxes this week by kind (flows.taxWeek, N x 6, slot 5 = tariffs),
// spending this week by line (flows.spendWeek, N x 11, budget table order), the treasury and its weekly change,
// the cash band (M3) and the works programme switch (P5 `set_works`). Absent P5 fields -> "— not yet" (R8).

import { TAX_NAMES, TAX_LEGITIMACY } from '../../../core/politics/loyalty.js';
import { icon } from '../../kit/icons.js';
import { esc } from '../../kit/html.js';
import { value, notYet, chip, delta, lockChip } from '../../kit/chips.js';
import { TAX_TECH } from '../../../core/research/gates.js';
import { RATE, BAND_IDS, DUTY_GOODS } from '../../../core/fiscal/consts.js';
import { table, rowsFromHtml } from '../../kit/table.js';
import { kvHtml, cardHtml, actButton, pvSlot, noteHtml, numInput, statusHtml, openBtn, tabBtn, jumpBtn, rowHtml, stepHtml, cmdAttrs, sortHead, sortedBy, v3Money, coinsHtml, v3Row, v3Btn } from './index.js';
import { unrealizedSection } from './states.js';
import { money as fmtMoney, pct as fmtPct } from '../../kit/fmt.js';
import { treemap } from '../../kit/treemap.js';
import { weekBalance } from '../weekbal.js';
import { goodName, typeName, stateName } from '../../kit/pricetip.js';

export const id = 'budget';
export const name = 'Overview';   // Victoria 3's first Budget tab
const ICON = 'treasury';
export { ICON as icon };

/** Tax slots of flows.taxWeek (P5-budget s.2: TAX_IDS + slot 5 tariffs). Static labels. */
export const TAX_SLOTS = Object.freeze([
  ['head', 'Head tax', 'tax'], ['land', 'Land tax', 'tax'], ['duty', 'Duties', 'tax'], ['profit', 'Profit tax', 'tax'],
  ['income', 'Income tax', 'tax'], ['tariffs', 'Tariffs', 'trade']]);
/** Budget lines of flows.spendWeek (P5-budget LINE_IDS order). Static labels. */
export const LINES = Object.freeze([
  ['admin', 'Administration', 'scroll'], ['education', 'Universities and trade schools', 'book'], ['health', 'Health', 'bandage'],
  ['police', 'Police', 'shield'], ['subsidies', 'Subsidies', 'coin'], ['infra', 'Infrastructure', 'rail'],
  ['state_works', 'Government Construction', 'building'], ['relief', 'Relief payments', 'life-ring'], ['works', 'Works programme', 'shovel-rail'],
  ['interest', 'Interest on bonds', 'scroll'], ['repay', 'Debt repayment', 'scroll'],
  ['food_guarantee', 'Food guarantees', 'grain'], ['export_subsidy', 'Subventions', 'push-arrow'],
  ['politics', 'Politics: campaigns, patronage, press, settlements', 'scroll'], ['buyout', 'Nationalisation: compensation to private owners', 'building'],
  ['bank_rescue', 'Bank rescues', 'broken-bank'], ['licences', 'Patent licences', 'book'],
  ['embassies', 'Embassies', 'diplomacy']]);
/** Obligation lines (no slider), from this index of LINES: what sets each. */
const OBLIGATION_FROM = 11;
const OBLIGATION_NOTE = Object.freeze({ food_guarantee: 'set by your trade orders', export_subsidy: 'set by your trade orders',
  politics: 'set by your law campaigns, press bureau and events', buyout: 'set by the buildings you nationalise',
  bank_rescue: 'set by bank failures you rescue', licences: 'set by the licences you buy',
  embassies: 'set by the embassies you keep (Diplomacy)' });

/** M3 cash band: 13-26 weeks of spending x the archetype factor (P7 `cashBand`; test maps: granary_crown = 1). */
export const CASH_BAND = Object.freeze({ LO: 13, HI: 26 });

/**
 * cashBand(treasury, spendWeek, factor = 1) -> { weeks, lo, hi, k: 'in' | 'low' | 'high' | null }.
 * weeks = treasury ÷ this week's spending; k null when there is no spending to measure against.
 */
export function cashBand(treasury, spendWeek, factor = 1) {
  const lo = CASH_BAND.LO * factor, hi = CASH_BAND.HI * factor;
  if (!(typeof treasury === 'number' && Number.isFinite(treasury)) || !(spendWeek > 0)) return { weeks: null, lo, hi, k: null };
  const weeks = treasury / spendWeek;
  return { weeks, lo, hi, k: weeks < lo ? 'low' : weeks > hi ? 'high' : 'in' };
}

/**
 * cashChartHtml(values, lo, hi) -> bible s.9.1 "52-week chart with the cash band as a shaded zone": the treasury each week
 * (oldest left), the band lo..hi in £ (weeks of this week's spending) shaded, and the zero line when the range crosses it.
 * '' with under 3 weeks of history.
 */
export function cashChartHtml(values, lo, hi) {
  const v = (values ?? []).filter((x) => typeof x === 'number' && Number.isFinite(x));
  if (v.length < 3) return '';
  const W = 420, H = 96, P = 4;
  const band = Number.isFinite(lo) && Number.isFinite(hi) && hi > lo;
  let min = Math.min(...v, 0), max = Math.max(...v, 0);
  if (band) { min = Math.min(min, lo); max = Math.max(max, hi); }
  if (max - min < 1e-9) max = min + 1;
  const y = (x) => P + (H - 2 * P) * (1 - (x - min) / (max - min));
  const x = (i) => P + (W - 2 * P) * (i / (v.length - 1));
  const path = v.map((val, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(val).toFixed(1)}`).join('');
  const zone = band ? `<rect x="${P}" y="${y(hi).toFixed(1)}" width="${W - 2 * P}" height="${(y(lo) - y(hi)).toFixed(1)}" fill="var(--pos)" opacity="0.14"><title>cash band: ${esc(fmtMoney(lo))} to ${esc(fmtMoney(hi))}</title></rect>` : '';
  const zero = min < 0 && max > 0 ? `<line x1="${P}" x2="${W - P}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" stroke="var(--neg)" stroke-dasharray="3 3" stroke-width="1"/>` : '';
  const label = `treasury over the last ${v.length} weeks: ${fmtMoney(v[0])} to ${fmtMoney(v[v.length - 1])}${band ? `; shaded: the cash band ${fmtMoney(lo)} to ${fmtMoney(hi)}` : ''}${zero ? '; dashed: zero' : ''}`;
  return `<figure class="cash-chart"><svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="${esc(label)}" preserveAspectRatio="none">${zone}${zero}`
    + `<path d="${path}" fill="none" stroke="currentColor" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`
    + `<figcaption><small>${esc(`Treasury, last ${v.length} weeks`)}${band ? ' · shaded: the cash band' : ''}${zero ? ' · dashed: £0' : ''}</small></figcaption></figure>`;
}

/** spanText(weeks) -> "18 weeks", "3 years" from 104 weeks, "over 10 years" from 520 (night 3: "16,605 wks"). */
export function spanText(weeks, short = false) {
  if (!Number.isFinite(weeks)) return '—';
  if (weeks >= 520) return short ? '10+ yrs' : 'over 10 years';
  if (weeks >= 104) return `${Math.round(weeks / 52)} ${short ? 'yrs' : 'years'}`;
  return `${Math.round(weeks)} ${short ? 'wks' : 'weeks'}`;
}

/** cashBandHtml(cb) -> chip: outside the band --warn + word (M3), inside neutral. */
export function cashBandHtml(cb) {
  if (cb.k == null) return `<span class="na">—</span> <small class="dim">no spending yet</small>`;
  if (cb.weeks < 0) return chip('neg', 'overdrawn: the treasury owes money', { icon: 'warning' });
  const txt = `${spanText(cb.weeks)} of spending (band ${Math.round(cb.lo)}–${Math.round(cb.hi)} weeks)`;
  if (cb.k === 'in') return chip('neutral', txt, { icon: 'check' });
  return chip('warn', `${txt}: ${cb.k === 'low' ? 'below the band' : 'above the band'}`, { icon: 'warning' });
}

/** factorOf(m) -> archetype cash-band factor from the tables (static), else 1 with a note. */
export function factorOf(m) {
  const arch = m.tables?.nations?.rows?.[m.me]?.archetype;
  const row = arch ? m.tables?.archetypes?.rows?.find((r) => r.id === arch) : null;
  return typeof row?.cashBand === 'number' ? { f: row.cashBand, from: row.name ?? arch } : { f: 1, from: null };
}

/** Tax rate ranges (core/fiscal/consts.js RATE; head tax is money a head a year, the rest shares). */
export const TAX_RANGE = Object.freeze({ head: [0, 1.5], land: [0, 1], profit: [0, 0.2] });
/** Budget lines the player sets (set_spending: lines 0-7). */
export const SETTABLE = 8;
export const CHANGE_WEEKS = 9;   // "what changed": this week against 8 weeks ago

export function wants(m) {
  const nT = TAX_SLOTS.length, nL = LINES.length;
  return [{ key: 'stateWorks', what: 'buildPlan', every: 1 }, { key: `series:treasury:${m.me}`, what: 'series', args: { field: 'treasury', axis: 'N', index: m.me, weeks: 52 }, every: 1 },   // night 3: 52 for the cash chart
    { key: `series:taxWeek:${m.me}`, what: 'series', args: { field: 'taxWeek', indices: TAX_SLOTS.map((_, k) => m.me * nT + k), weeks: CHANGE_WEEKS }, every: 1 },   // night 3: the headline 4-week average reads the last 3 weeks
    { key: `series:spendWeek:${m.me}`, what: 'series', args: { field: 'spendWeek', indices: LINES.map((_, k) => m.me * nL + k), weeks: CHANGE_WEEKS }, every: 1 },   // night 3: the headline 4-week average reads the last 3 weeks
    { key: 'levies', what: 'levies', every: 1 }];
}

/**
 * schoolsRowHtml(m) -> the Schools institution row in Politics (core/progress/schools.js, Victoria 3 institution_schools):
 * the investment level with − / + (set_schools), the institution's size, the access it gives, its weekly cost and what one more level costs.
 */
function sizeLabel(key, size, text) {
  if (!Number.isFinite(size)) return esc(text);
  const value = size.toFixed(4);
  return esc(text).replace('Size ' + value, `Size <span data-service-size="${key}">${value}</span>`);
}

export function schoolsRowHtml(m) {
  const S = m.get('schools');
  if (!S) return '';
  const off = !(S.max > 0), lv = S.level, to = (d) => Math.max(S.min, Math.min(S.max, lv + d));
  const mk = (d) => (off || to(d) === lv ? null : cmdAttrs({ cmd: 'set_schools', args: { level: to(d) }, slot: 'schools' }));
  const ctl = stepHtml({ down: mk(-1), up: mk(1), text: off ? 'none' : `${lv} of ${S.max}`,
    title: off ? 'The No Schools law has no institution: pass a schools law to invest in it' : `Investment level ${S.min} to ${S.max}; the institution's size moves about one level a year toward it` });
  const per = S.wealthRate > 0 ? `${fmtPct(S.wealthRate, 1)} per level for each wealth level of a pop` : `${fmtPct(S.rate, 1)} per level`;
  const schooled = S.wealthRate > 0 ? `${fmtPct(S.wealthRate, 1)} × pop wealth of children schooled per level` : `${fmtPct(S.rate, 1)} of children schooled per level`;
  const sub = off ? 'No Schools law: no schooling' : `Size ${S.size.toFixed(4)}, ${schooled}, ${fmtPct(S.access, 1)} reached`;
  const bur = (x) => `${(Math.round(x * 10) / 10).toLocaleString('en')} Bureaucracy`;
  const speed = S.speedBoost ? `Size grows ${fmtPct(S.speed * 52, 0)} of a level a year: ${fmtPct(S.speedBase * 52, 0)} base plus ${fmtPct(S.speedBoost, 0)} from the Advanced research principle (${fmtPct(S.speedBase * 52 * S.speedBoost, 0)})`
    : `Size grows ${fmtPct(S.speedBase * 52, 0)} of a level a year (the Advanced research principle would add 25% to 50%)`;
  const mults = (S.costLines ?? []).map((l) => `${{ religious_schools: 'Religious Schools law', private_schools: 'Private Schools law' }[l.factor] ?? 'Advanced research principle'} ${fmtPct(l.value, 0)}`).join(', ');
  const detail = off ? '' : `<div class="dl"><span class="k">Cost of one level</span>${esc(bur(S.costLevel))}${mults ? ` <small class="lw-dim">(${esc(mults)})</small>` : ''}</div>`
    + (S.costNext != null ? `<div class="dl"><span class="k">Raising it to ${lv + 1}</span>${esc(bur(S.costNext))} in all</div>` : '')
    + `<div class="dl">${esc(speed)}.</div>`
    + `<div class="dl">Access is the law's ${per} times the institution's size. A level costs Bureaucracy for the whole investment level, not the size: ${esc(bur(S.costLevel))} for ${esc(Math.round(S.people / 1000).toLocaleString('en'))} thousand people.</div>`;
  return v3Row({ key: 'sp:schools', name: `${icon('book', { size: 14 })} Schools institution`, sub: sizeLabel('schools', S.size, sub), mid: ctl, val: off ? '' : esc(bur(S.costNow)),
    title: `Victoria 3 Schools institution: each level costs ${off ? 'Bureaucracy' : bur(S.costLevel)}; ${speed}`, pv: pvSlot('schools'), detail });
}

/**
 * healthRowHtml(m) -> the Health System institution row in Politics (core/progress/health.js, Victoria 3 institution_health_system):
 * the investment level with − / + (set_health), the size, what it does now (hover lines per level x size that add up), its Bureaucracy
 * cost with the law's discount, what one more level costs, and the techs behind the cap.
 */
export function healthRowHtml(m) {
  const S = m.get('health');
  if (!S) return '';
  const off = !(S.max > 0), lv = S.level, to = (d) => Math.max(S.min, Math.min(S.max, lv + d));
  const mk = (d) => (off || to(d) === lv ? null : cmdAttrs({ cmd: 'set_health', args: { level: to(d) }, slot: 'health' }));
  const capTxt = (S.capLines ?? []).map((l) => `${l.factor.replace(/_/g, ' ')} +${l.value}`).join(', ');
  const ctl = stepHtml({ down: mk(-1), up: mk(1), text: off ? 'none' : `${lv} of ${S.max}`,
    title: off ? 'No Health System law: no institution. Pass a Health System law to invest in it' : `Investment level ${S.min} to ${S.max} (${capTxt || 'no tech yet: 1'}; at most 5); the size moves about one level a year toward it` });
  const bur = (x) => `${(Math.round(x * 10) / 10).toLocaleString('en')} Bureaucracy`;
  const E = S.effects ?? {}, k = S.size > 0 ? Math.max(1, Math.min(5, S.size)) : 0, per = (v) => (k > 0 ? v / k : 0);
  const sgn = (v, d = 0) => `${v >= 0 ? '+' : '−'}${fmtPct(Math.abs(v), d)}`;
  const at = (v, d = 0) => `${sgn(per(v), d)} a level x ${k.toFixed(2)} = ${sgn(v, d)}`;
  const pts = (v) => `${per(v) >= 0 ? '+' : '−'}${Math.abs(per(v)).toFixed(1)} a level x ${k.toFixed(2)} = +${v.toFixed(2)}`;
  const lines = off ? [] : [
    ...(E.mort ? [`Deaths ${at(E.mort)}`] : []),
    ...(E.mortWealth ? [`Deaths ${fmtPct(Math.abs(per(E.mortWealth)), 1)} a level per point of standard of living x ${k.toFixed(2)} (−${fmtPct(Math.abs(E.mortWealth) * 20, 0)} at 20)`] : []),
    ...(E.food ? [`Food security ${at(E.food)}`] : []),
    ...(E.solAll ? [`Standard of living ${pts(E.solAll)}`] : []),
    ...(E.solUpper ? [`Upper strata standard of living ${pts(E.solUpper)}`] : []),
    ...(E.clout ? [`${E.clout.group === 2 ? 'Devout' : 'Petty Bourgeoisie'} clout ${at(E.clout.value)}`] : []),
    `Pollution harm ${sgn(E.pollution ?? 0)}: no effect here (no pollution model)`];
  const sub = off ? 'No Health System law: no public health care' : `Size ${S.size.toFixed(4)}: ${lines[0] ?? ''}`;
  const law = { charitable_health_system: 'Charitable Health System law', private_health_insurance: 'Private Health Insurance law' };
  const mults = (S.costLines ?? []).map((l) => `${law[l.factor] ?? l.factor} ${fmtPct(l.value, 0)}`).join(', ');
  const detail = off ? '' : lines.map((x) => `<div class="dl">${esc(x)}</div>`).join('')
    + `<div class="dl"><span class="k">Cost of one level</span>${esc(bur(S.costLevel))}${mults ? ` <small class="lw-dim">(${esc(mults)})</small>` : ''}</div>`
    + (S.costNext != null ? `<div class="dl"><span class="k">Raising it to ${lv + 1}</span>${esc(bur(S.costNext))} in all</div>` : `<div class="dl">At the cap: ${esc(capTxt || 'research Teaching hospitals')}</div>`)
    + `<div class="dl">The size grows ${fmtPct(S.speed * 52, 0)} of a level a year. A level costs Bureaucracy for the whole investment level, not the size: ${esc(bur(S.costLevel))} for ${esc(Math.round(S.people / 1000).toLocaleString('en'))} thousand people.</div>`;
  return v3Row({ key: 'sp:health', name: `${icon('bandage', { size: 14 })} Health System institution`, sub: sizeLabel('health', S.size, sub), mid: ctl, val: off ? '' : esc(bur(S.costNow)),
    title: lines.join('\n') || 'Victoria 3 Health System institution', pv: pvSlot('health'), detail });
}

/**
 * workplaceRowHtml(m) -> the Workplace Safety institution row in Politics (core/politics/workplace.js, Victoria 3
 * institution_workplace_safety): the investment level with − / + (set_workplace_safety), the size, what it does to dangerous working
 * conditions and the wage floor (hover lines that add up), its Bureaucracy cost and what one more level costs.
 */
export function workplaceRowHtml(m) {
  const S = m.get('workplace');
  if (!S) return '';
  const off = !(S.max > 0), lv = S.level, to = (d) => Math.max(S.min, Math.min(S.max, lv + d));
  const mk = (d) => (off || to(d) === lv ? null : cmdAttrs({ cmd: 'set_workplace_safety', args: { level: to(d) }, slot: 'workplace' }));
  const ctl = stepHtml({ down: mk(-1), up: mk(1), text: off ? 'none' : `${lv} of ${S.max}`,
    title: off ? 'No Workers\' Rights: no institution. Pass Regulatory Bodies or Workers\' Protections to invest in it' : `Investment level ${S.min} to ${S.max}; the size moves about one level a year toward it` });
  const bur = (x) => `${(Math.round(x * 10) / 10).toLocaleString('en')} Bureaucracy`;
  const cut = 1 - S.conditions;
  const sub = off ? 'No Workers\' Rights: mines, mills and docks kill at full Dangerous Working Conditions'
    : `Size ${S.size.toFixed(4)}: dangerous working conditions -${fmtPct(cut, 0)}${S.minWage > 0 ? `, wage floor +${fmtPct(S.minWage, 0)}` : ''}`;
  const lines = off ? [] : [`Dangerous Working Conditions: ${fmtPct(S.conditionsCut, 0)} x level ${S.effLevel.toFixed(2)} = -${fmtPct(cut, 0)} (extra deaths of workers in mines, industry, plantations, logging, transport and fishing)`,
    S.minWageRate > 0 ? `Wage floor (Workers' Protections): ${fmtPct(S.minWageRate, 0)} x level ${S.effLevel.toFixed(2)} = +${fmtPct(S.minWage, 0)} on the Basic basket` : 'Wage floor: none under Regulatory Bodies (Workers\' Protections adds 10% a level)'];
  const detail = off ? '' : lines.map((x) => `<div class="dl">${esc(x)}</div>`).join('')
    + `<div class="dl"><span class="k">Cost of one level</span>${esc(bur(S.costLevel))}</div>`
    + (S.costNext != null ? `<div class="dl"><span class="k">Raising it to ${lv + 1}</span>${esc(bur(S.costNext))} in all</div>` : '')
    + `<div class="dl">The size grows ${fmtPct(S.speed * 52, 0)} of a level a year. A level costs Bureaucracy for the whole investment level, not the size: ${esc(bur(S.costLevel))} for ${esc(Math.round(S.people / 1000).toLocaleString('en'))} thousand people.</div>`;
  return v3Row({ key: 'sp:workplace', name: `${icon('hard-hat', { size: 14 })} Workplace Safety institution`, sub: sizeLabel('workplace', S.size, sub), mid: ctl, val: off ? '' : esc(bur(S.costNow)),
    title: lines.join('\n') || 'Victoria 3 Workplace Safety institution', pv: pvSlot('workplace'), detail });
}

/**
 * socialSecurityRowHtml(m) -> the Social Security institution row in Politics (core/fiscal/socialSecurity.js, Victoria 3
 * institution_social_security): the investment level with − / + (set_social_security), the size, the relief and wage target it gives
 * (hover lines that add up), its Bureaucracy cost and what one more level costs, and the techs behind the cap.
 */
export function socialSecurityRowHtml(m) {
  const S = m.get('socialSecurity');
  if (!S) return '';
  const off = !(S.max > 0), lv = S.level, to = (d) => Math.max(S.min, Math.min(S.max, lv + d));
  const mk = (d) => (off || to(d) === lv ? null : cmdAttrs({ cmd: 'set_social_security', args: { level: to(d) }, slot: 'socialSecurity' }));
  const capTxt = (S.capLines ?? []).map((l) => `${l.factor.replace(/_/g, ' ')} +${l.value}`).join(', ');
  const ctl = stepHtml({ down: mk(-1), up: mk(1), text: off ? 'none' : `${lv} of ${S.max}`,
    title: off ? 'No Social Security law: no institution. Pass a Welfare law to invest in it' : `Investment level ${S.min} to ${S.max} (${capTxt || 'no tech yet: 1'}; at most 5); the size moves about one level a year toward it` });
  const bur = (x) => `${(Math.round(x * 10) / 10).toLocaleString('en')} Bureaucracy`;
  const sub = off ? 'No Social Security law: the jobless and low paid get nothing from the state' : `Size ${S.size.toFixed(4)}: welfare tops pay up to ${fmtPct(S.relief, 0)} of the wage${S.wageTarget > 0 ? `, wage floor +${fmtPct(S.wageTarget, 0)}` : ''}`;
  const name = { social_security: 'Social Security institution', old_age_pension: 'Old Age Pension law' };
  const rl = (S.reliefLines ?? []).map((l) => `${name[l.factor] ?? l.factor}: ${fmtPct(l.per, 0)} x level ${l.level.toFixed(2)} = ${fmtPct(l.value, 0)}`);
  const hover = off ? '' : ['Welfare tops every covered worker, employed or jobless, up to this share of the local wage', ...rl, `= ${fmtPct(S.relief, 0)}`,
    ...(S.wagePer > 0 ? [`Wage floor: ${fmtPct(S.wagePer, 0)} x level ${S.eff.toFixed(2)} = +${fmtPct(S.wageTarget, 0)} on the Basic basket`] : []),
    `Food security +${fmtPct(S.food ?? 0, 1)}`,
    `New radicals from job losses: 1 - ${fmtPct(S.relief, 0)} / 2 = ${fmtPct(S.jobless, 0)}`].join('\n');
  const detail = off ? '' : rl.map((x) => `<div class="dl">${esc(x)}</div>`).join('')
    + `<div class="dl"><span class="k">Cost of one level</span>${esc(bur(S.costLevel))}</div>`
    + (S.costNext != null ? `<div class="dl"><span class="k">Raising it to ${lv + 1}</span>${esc(bur(S.costNext))} in all</div>` : `<div class="dl">At the cap: ${esc(capTxt || 'research Democracy to raise it')}</div>`)
    + `<div class="dl">The size grows ${fmtPct(S.speed * 52, 0)} of a level a year. A level costs Bureaucracy for the whole investment level, not the size: ${esc(bur(S.costLevel))} for ${esc(Math.round(S.people / 1000).toLocaleString('en'))} thousand people.</div>`;
  return v3Row({ key: 'sp:socialSecurity', name: `${icon('life-ring', { size: 14 })} Social Security institution`, sub: sizeLabel('socialSecurity', S.size, sub), mid: ctl, val: off ? '' : esc(bur(S.costNow)),
    title: hover || 'Victoria 3 Social Security institution', pv: pvSlot('socialSecurity'), detail });
}

export function colonialRowHtml() {
  return v3Row({ key:'sp:colonial', name:'Colonial Affairs', val:'Disabled',
    sub:'Aurelith has no colonial territories or settlement projects. No Bureaucracy is charged.' });
}

export function securityRowHtml(m,id) {
  const S = m.get(id), police = id === 'police';
  const name = police ? 'Police' : 'Home Affairs';
  const law = (police ? ['No Police','Local Police','Dedicated Police Force','Militarized Police Force']
    : ['No Home Affairs','National Guard','Secret Police','Guaranteed Liberties'])[S.law];
  const mk = level => !S.max || level < S.min || level > S.max ? null : cmdAttrs({cmd:'set_'+id,args:{level},slot:id});
  const ctl = stepHtml({ down:mk(S.level-1), up:mk(S.level+1), text:S.max ? S.level+' of '+S.max : 'none',
    title:S.max ? 'Changing investment commits Bureaucracy immediately. Service size follows over time.' : 'Choose a law to enable this institution.' });
  const f = S.effects, p = x => fmtPct(x,1);
  const lines = police ? [`Turmoil penalties −${p(f.turmoil)}`] : [`Revolution progress −${p(f.revolution)}`];
  if (police && S.law === 1) lines.push('Landowner strength +'+p(f.landowners));
  if (police && S.law >= 2 || !police && S.law === 3) lines.push('Movement radicals −'+p(.05*S.effective));
  if (police && S.law === 3) lines.push('Armed Forces strength +'+p(f.armed), 'Mortality +'+p(f.mortality)+' per point of turmoil');
  if (!police && S.law === 3) lines.push('Movement loyalists +'+p(f.loyalists));
  if (!police && f.activism) lines.push('Activism −'+p(f.activism), 'Officer strength '+(f.officers>0?'+':'')+p(f.officers));
  if (!police && f.petty) lines.push('Petty Bourgeoisie strength +'+p(f.petty),'Flood and drought losses −'+p(f.harvest));
  const cost = x => x.toLocaleString('en',{maximumFractionDigits:1})+' Bureaucracy';
  const detail = !S.max ? '' : [...lines, ...(S.size < 1 ? ['An active law guarantees level 1 effects while size grows.'] : []),'Per level '+cost(S.cost), S.weeks ? S.weeks+' weeks to target' : 'At target',
    ...S.research, ...(police && S.law === 1 ? ['Dedicated or Militarized Police allow two more levels.'] : [])]
    .map(x=>`<div class="dl">${esc(x)}</div>`).join('');
  return v3Row({ key:'sp:'+id, name:icon(police ? 'shield' : 'flag',{size:14})+' '+esc(name), mid:ctl, pv:pvSlot(id), detail,
    sub:sizeLabel(id, S.size, S.max ? law+' · Size '+S.size.toFixed(4)+' · '+lines[0] : law+' in force. Change the law to invest.'),
    val:S.max ? esc(cost(S.level*S.cost)) : '', title:S.max ? lines.join('\n') : law });
}

/**
 * bureaucracyRowHtml(m) -> the Bureaucracy panel (core/politics/bureaucracy.js, Victoria 3 country_bureaucracy): produced, used, balance, what the
 * balance does now, a hover whose lines add up, and a button to build Government offices in the capital (state_build, as the construction screen).
 */
export function bureaucracyRowHtml(m) {
  const B = m.get('bureaucracy');
  if (!B) return '';
  const f = (x) => (Math.round(x * 10) / 10).toLocaleString('en'), label = { base: 'Base', government_offices: 'Government offices (effective levels × method rate)', states: 'States', police: 'Police', home_affairs: 'Home Affairs', schools: 'Schools institution', health: 'Health System institution', workplace: 'Workplace Safety institution', social_security: 'Social Security institution', treasury_buildings: 'Treasury-owned building levels' };
  const lines = (arr, sign) => arr.map((l) => `${label[l.factor] ?? l.factor}: ${sign}${f(l.value)}`);
  const hover = ['Produced', ...lines(B.producedLines, '+'), `= ${f(B.produced)}`, 'Used', ...lines(B.usedLines, ''), `= ${f(B.used)}`, `Balance ${f(B.balance)}`].join('\n');
  const eff = B.d > 0 ? `Short: ${fmtPct(B.d, 0)} extra waste on taxes and government dividends` : B.s > 0 ? `Surplus: state construction +${fmtPct(B.effects.constructionMult, 1)}` : 'Balanced: no waste, no construction bonus';
  const cap = m.tables?.nations?.rows?.[m.me]?.capital;
  const build = cap ? v3Btn({ cmd: 'state_build', args: { state: cap, type: 'government_offices', size: 1 }, label: '+ Offices', slot: 'bur-build', title: 'Build in the capital. A fully staffed and supplied level provides 10, 50, 65 or 100 Bureaucracy depending on its method.' }) : '';
  const detail = `<div class="dl"><b>Produced</b></div>${lines(B.producedLines, '+').map((x) => `<div class="dl">${esc(x)}</div>`).join('')}`
    + `<div class="dl"><b>Used</b></div>${lines(B.usedLines, '').map((x) => `<div class="dl">${esc(x)}</div>`).join('')}`
    + `<div class="dl">${esc(eff)}</div>`;
  return v3Row({ key: 'sp:bureaucracy', name: `${icon('book', { size: 14 })} Bureaucracy`, sub: `${esc(f(B.produced))} produced, ${esc(f(B.used))} used. ${B.elected ? 'Elected Bureaucrats reduce institution costs by 15%. ' : ''}${esc(eff)}`, mid: build,
    val: `<span title="${esc(hover)}">${B.balance >= 0 ? '+' : ''}${esc(f(B.balance))}</span>`, title: hover, pv: pvSlot('bur-build'), detail });
}

/** changes(series, list) -> [{ k, label, ic, then, now, d }] this week against the oldest week held, largest move first. */
export function changes(ser, list) {
  const v = ser?.values;
  if (!v?.length) return [];
  return list.map(([k, label, ic], i) => {
    const row = (v[i] ?? []).filter((x) => x != null);
    if (row.length < 2) return null;
    const then = row[0], now = row[row.length - 1];
    return { k, label, ic, then, now, d: now - then };
  }).filter((x) => x && Math.abs(x.d) > 1e-6).sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
}

/** budgetAdvice(m, ...) -> the advice block: deficit or surplus, why (largest moves, largest lines), levers. */
/**
 * avg4(ser, week, now) -> the mean weekly total over this week (`now`, the live total) and the 3 weeks before it (from
 * the series, values[line][k] = week fromWeek + k), or null when those weeks are not in the series. The series is
 * fetched every few weeks, so its own last value can be a week or more old: only weeks before this one are read from it.
 */
export function avg4(ser, week, now) {
  const v = ser?.values, f = ser?.fromWeek ?? 0;
  if (!v?.length || !Number.isFinite(week) || !Number.isFinite(now)) return null;
  let s = now;
  for (let w = week - 3; w < week; w++) {
    const k = w - f;
    if (k < 0) return null;
    for (const row of v) { const x = row?.[k]; if (x == null) return null; s += x; }
  }
  return s / 4;
}

export function budgetAdvice(m, { tTax, tSpend, cb, taxes, spend, tMint = 0, tLevy = 0 }) {
  if (tTax == null || tSpend == null) return '';
  const week1 = weekBalance({ tax: tTax, levy: tLevy, mint: tMint, spend: tSpend }).bal;   // this week's balance, as the topbar, the head plate and the balance explain
  // night 3: profit tax comes at the month end, so a single week swings: week 26 read "Surplus £6.42 a week"
  // and week 25 "Deficit £0.93". The headline is this week's figure (as everywhere); the last 4 weeks' mean (one month end) is named beside it.
  const taxSer = m.get(`series:taxWeek:${m.me}`), spSer = m.get(`series:spendWeek:${m.me}`);
  const wk = m.week ?? m.snap?.week, t4 = avg4(taxSer, wk, tTax), s4 = avg4(spSer, wk, tSpend);
  const avg = t4 != null && s4 != null, bal = week1, mean4 = avg ? weekBalance({ tax: t4, levy: tLevy, mint: tMint, spend: s4 }).bal : null;
  const thisWeek = avg && Math.abs(week1 - mean4) > 0.005 ? ` (4-week average ${mean4 >= 0 ? '+' : '−'}${fmtMoney(Math.abs(mean4))})` : '';   // plain text: adviceHtml escapes the title
  const taxCh = changes(taxSer, TAX_SLOTS), spCh = changes(spSer, LINES);
  const why = [];
  const moves = [...taxCh.map((x) => ({ ...x, side: 'tax' })), ...spCh.map((x) => ({ ...x, side: 'spend' }))]
    .sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 4);
  for (const x of moves) {
    const good = x.side === 'tax' ? x.d > 0 : x.d < 0;
    why.push(`${icon(x.ic, { size: 13 })}${esc(x.label)} ${x.side === 'tax' ? 'brings in' : 'costs'} <b class="${good ? 'chg-up' : 'chg-dn'}">${esc(fmtMoney(Math.abs(x.d)))} a week ${x.d > 0 ? 'more' : 'less'}</b> than ${CHANGE_WEEKS - 1} weeks ago (${esc(fmtMoney(x.then))} → ${esc(fmtMoney(x.now))}).`);
  }
  if (spend && tSpend > 0) {
    const top = LINES.map(([k, label, ic], i) => ({ label, ic, v: spend[i] })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v).slice(0, 2);
    if (top.length) why.push(`Largest costs: ${top.map((x) => `${esc(x.label)} ${esc(fmtPct(x.v / tSpend))}`).join(', ')} of spending.`);
  }
  if (!moves.length) why.push(`${icon('timer', { size: 13 })}No change in the last weeks yet (history fills week by week).`);
  const works = m.v('works') === 1;
  // night 3: in a default spell no bond sells (finance/bonds.js), so borrowing is not offered as a fix
  const debtLink = m.v('spell') === 1 ? tabBtn('debt', 'Open Assets (no bonds sell in a default)', 'cracked-coin') : tabBtn('debt', 'Open Assets to issue bonds', 'scroll');
  let tone, title, meaning, todo;
  if (bal < 0) {
    tone = cb.k === 'low' ? 'neg' : 'warn';
    title = `Deficit of ${fmtMoney(-bal)} a week${thisWeek}`;
    meaning = `You spend more than taxes and minting bring in. ${cb.weeks == null ? '' : cb.weeks < 0 ? 'The treasury is already overdrawn: every week adds to what it owes.' : `The treasury covers ${spanText(cb.weeks)} of spending${cb.k === 'low' ? `, below the ${Math.round(cb.lo)}-week band: act soon` : ''}.`}`;
    const on = m.row('taxOn', m.me, 5), open = m.row('taxOpen', m.me, 5);
    // night 3: a tax whose technology is not known cannot be switched on: not offered as the fix
    const offTaxes = on ? TAX_SLOTS.slice(0, 5).filter(([k], t) => !on[t] && k !== 'income' && k !== 'duty' && (!open || open[t])) : [];
    const cuttable = spend ? spend.slice(0, SETTABLE).some((x) => x > 0) : true;
    if (offTaxes.length) why.push(`${icon('tax', { size: 13 })}Not collected: ${offTaxes.map(([, l]) => esc(l.toLowerCase())).join(', ')}.`);
    // night 3: taxes that are on and below their maximum (head, land, profit; duty and income are set elsewhere)
    const rates = m.row('taxRate', m.me, 5);
    const raisable = on && rates ? TAX_SLOTS.slice(0, 5).filter(([k], t) => on[t] && TAX_RANGE[k] && rates[t] < TAX_RANGE[k][1] - 1e-9) : null;
    const atMax = on && rates ? TAX_SLOTS.slice(0, 5).filter(([k], t) => on[t] && TAX_RANGE[k] && !(rates[t] < TAX_RANGE[k][1] - 1e-9)) : [];
    if (!offTaxes.length && raisable && !raisable.length && atMax.length) why.push(`${icon('tax', { size: 13 })}${esc(atMax.map(([, l]) => l).join(' and '))} ${atMax.length > 1 ? 'are' : 'is'} at the maximum: new taxes come with technology and tax laws.`);
    if (spend && !cuttable) why.push(`${icon('coin', { size: 13 })}Only bond interest and repayment are spent: there is nothing left to cut.`);
    // a rate to ask for: the weekly taxes (head, land) are rate x base, so the worker's unit yield gives the £ a week of any rate
    const unit = m.row('taxUnit', m.me, 5);
    const sug = on && rates && unit ? (raisable ?? []).map(([k, label], j) => { const t = TAX_SLOTS.findIndex((x) => x[0] === k), u = unit[t];
      if (!(u > 0)) return null;
      const head = k === 'head' || k === 'land', step = head ? 0.05 : 0.005, hi = TAX_RANGE[k][1], r = rates[t];
      const to = r4(Math.min(hi, Math.ceil((r + (-bal) / u) / step - 1e-9) * step)), gain = (to - r) * u;
      return to > r + 1e-9 ? { k, label, to, gain, head, covers: gain >= -bal - 0.005 } : null; }).filter(Boolean).sort((a, b) => b.gain - a.gain)[0] : null;
    if (sug) why.push(`${icon('tax', { size: 13 })}${esc(sug.label)} to ${esc(sug.head ? `${fmtMoney(sug.to)} per ${sug.k === 'land' ? 'worker' : 'head'} a year` : fmtPct(sug.to))} would bring in about <b class="chg-up">${esc(fmtMoney(sug.gain))} a week more</b>${sug.covers ? ', enough to close the deficit' : ` of the ${esc(fmtMoney(-bal))} short (its highest rate)`}.`);
    todo = [sug ? actButton({ cmd: 'set_tax', args: { tax: sug.k, rate: sug.to }, label: `Raise ${sug.label.toLowerCase()} to ${sug.head ? fmtMoney(sug.to) : fmtPct(sug.to)} (+${fmtMoney(sug.gain)} a week)`, icon: 'tax', slot: `tax-${sug.k}`, from: rates[TAX_SLOTS.findIndex((x) => x[0] === sug.k)], fmt: sug.head ? 'money-head' : 'pct' }) : '',
      offTaxes.length ? jumpBtn('taxes', `Switch on the ${offTaxes[0][1].toLowerCase()}`, 'tax') : raisable && !raisable.length ? '' : jumpBtn('taxes', sug ? 'Set another rate' : 'Raise a tax', 'tax'),
      cuttable ? jumpBtn('spending', 'Cut a spending line', 'coin') : '', debtLink,
      works ? actButton({ cmd: 'set_works', args: { on: false }, label: 'Stop the works programme', icon: 'shovel-rail', slot: 'works' }) : '',
      openBtn('laws', { tab: 'laws' }, 'Open Laws to add taxes', 'laws')].filter(Boolean);
  } else {
    tone = cb.k === 'high' ? 'info' : 'pos';
    title = bal > 0 ? `Surplus of ${fmtMoney(bal)} a week${thisWeek}` : `Budget balanced${thisWeek}`;
    meaning = `Taxes cover spending. ${cb.k === 'high' ? `The treasury holds ${spanText(cb.weeks)} of spending, above the band: idle money could work for you.` : ''}`;
    todo = cb.k === 'high'
      ? [jumpBtn('spending', 'Raise spending', 'book'), jumpBtn('taxes', 'Cut a tax', 'tax'), tabBtn('debt', 'Open Assets to repay early', 'scroll'), openBtn('planner', { type: 'railway', plan: true }, 'Build a railway', 'building')]
      : [jumpBtn('spending', 'Change spending', 'coin'), jumpBtn('taxes', 'Change taxes', 'tax')];
  }
  return statusHtml({ tone, title, meaning, why, todo });
}

/** taxLockHtml(m, k) -> night 3: a locked chip naming the technology a tax needs (core/research/gates.js TAX_TECH). */
export function taxLockHtml(m, k) {
  const tid = TAX_TECH[k], name = String(m.tables?.techs?.rows?.find((r) => r.id === tid)?.name ?? tid ?? 'a technology').replace(/\s*\[[^\]]*\]/g, '');   // the bracket is a designers' note
  return `${lockChip(`needs ${name}`)} ${openBtn('techtree', { tech: tid }, 'Open Technology', 'rp')}`;
}

/** balanceOf(m) -> the weekly balance for the head plate: { bal, html, title }. This week's, the figure of the topbar and the balance explain. */
export function balanceOf(m) {
  const taxes = m.row('taxWeek', m.me, TAX_SLOTS.length), spend = m.row('spendWeek', m.me, LINES.length);
  if (!taxes || !spend) return { bal: null, html: notYet(), v3: notYet(), title: 'Weekly balance: taxes and minting in, spending out' };
  const sum = (r) => r.reduce((s, x) => s + x, 0), tMint = m.v('mintWeek') ?? 0, tLevy = m.v('levyWeek') ?? 0;
  const tTax = sum(taxes), tSpend = sum(spend), week1 = weekBalance({ tax: tTax, levy: tLevy, mint: tMint, spend: tSpend }).bal;
  const wk = m.week ?? m.snap?.week, t4 = avg4(m.get(`series:taxWeek:${m.me}`), wk, tTax), s4 = avg4(m.get(`series:spendWeek:${m.me}`), wk, tSpend);
  const bal = week1, mean4 = t4 != null && s4 != null ? weekBalance({ tax: t4, levy: tLevy, mint: tMint, spend: s4 }).bal : null;
  const k = bal > 0.005 ? 'pos' : bal < -0.005 ? 'neg' : 'neutral', sign = bal > 0.005 ? '▲' : bal < -0.005 ? '▼' : '±';
  const word = k === 'pos' ? 'surplus' : k === 'neg' ? 'deficit' : 'balanced';
  const text = `${bal > 0.005 ? '+' : bal < -0.005 ? '−' : ''}${fmtMoney(Math.abs(bal))}`;
  return { bal, week1, v3: v3Money(bal, 1, { explain: `balance:${m.meId}` }), title: `${word}: taxes, duties and fees, and minting in, spending out, this week.${mean4 != null ? ` 4-week average ${mean4 >= 0 ? '+' : '−'}${fmtMoney(Math.abs(mean4))}.` : ''}`,
    html: `<span class="tn tn-${k} ex" data-explain="balance:${esc(m.meId)}" tabindex="0"><b class="ar">${sign}</b>${esc(text)}</span><small>a week · ${word}</small>` };
}
/** headWants(m) -> the two series the head plate's 4-week balance reads (every tab). */
export const headWants = (m) => wants(m).filter((w) => /^series:(taxWeek|spendWeek):\d+$/.test(w.key));

const r4 = (x) => Math.round(x * 1e4) / 1e4;
/** signTone(amt, dir) -> value() options as in Victoria 3's budget: money in green with +, money out red with −, nothing grey. */
export const signTone = (amt, dir) => (Number.isFinite(amt) && amt > 0.005 ? { tone: dir > 0 ? 'pos' : 'neg', arrow: dir > 0 ? '+' : '−' } : {});
const dashCol = (t = '') => `<span class="dim">${esc(t)}</span>`;

/** Victoria 3's five tax levels (very low to very high), as shares of each tax's highest rate. */
export const TAX_COINS = Object.freeze([0.2, 0.4, 0.6, 0.8, 1]);
/** Victoria 3's five wage levels for the spending lines: shares of need (the coins above your laws' limit are faded). */
export const LINE_COINS = Object.freeze([0.25, 0.5, 0.75, 1, 1.5]);
const TAX_SUB = { head: (r) => `${fmtMoney(r)} a head`, land: (r) => `${fmtMoney(r)} per worker`, profit: (r) => `${fmtPct(r)} of profits` };
/** fadedCoins(title) -> the five coins, faded and inert, as Victoria 3 shows a level you cannot set (a locked tax). */
const fadedCoins = (title) => coinsHtml({ levels: TAX_COINS, cur: NaN, top: -1, attrs: () => null, label: () => title });

/** taxControlsHtml(m, taxes) -> National Revenue lines as Victoria 3 draws them: coins for the rate, the money right; exact rate, limits and the switch unfold. */
export function taxControlsHtml(m, taxes) {
  const on = m.row('taxOn', m.me, 5), rate = m.row('taxRate', m.me, 5), open = m.row('taxOpen', m.me, 5);
  if (!on || !rate) return noteHtml('lock', 'Tax controls: not yet on this map.');
  const band = m.row('taxBand', m.me, BAND_IDS.length), nG = m.ids?.goods?.length ?? 0, duty = nG ? m.row('dutyRate', m.me, nG) : null;
  const tMint = m.v('mintWeek') ?? 0;
  const rows = TAX_SLOTS.map(([k, label], t) => {
    const amt = k === 'tariffs' ? taxes?.[5] : taxes?.[t];
    const val = taxes && Number.isFinite(amt) ? v3Money(amt, 1, { explain: k === 'tariffs' ? null : `taxrate:${m.meId}:${k}` }) : notYet();
    if (k === 'tariffs') return v3Row({ key: 'tax:tariffs', name: esc(label), val, title: 'Tariffs are set per good in Trade', detail: `<div class="dl">${openBtn('trade', {}, 'Set tariffs in Trade', 'trade')}</div>` });
    const locked = !on[t] && open && !open[t];
    const sw = locked ? `<div class="dl">${taxLockHtml(m, k)}</div>`
      : `<div class="dl">${actButton({ cmd: 'set_tax_on', args: { tax: k, on: !on[t] }, label: on[t] ? 'Switch off' : 'Switch on', icon: on[t] ? 'cross' : 'check', slot: `tax-${k}`,
        title: on[t] ? '' : 'The first time may need a budget act in parliament.' })}</div>`;
    const offMid = locked ? fadedCoins(`Locked: ${String(m.tables?.techs?.rows?.find((r) => r.id === TAX_TECH[k])?.name ?? 'a technology').replace(/\s*\[[^\]]*\]/g, '')} needed`) : v3Btn({ cmd: 'set_tax_on', args: { tax: k, on: true }, label: 'Switch on', slot: `tax-${k}`, title: 'The first time may need a budget act in parliament.' });
    const title = k === 'land' ? 'Peasants and Farmers pay weekly per worker and are exempt from head tax.' : k === 'profit' ? `${label}: paid at the month end.` : label;
    if (k === 'duty' || k === 'income') {
      // one stepper a band (income) or a dutiable good (duty); set_tax { band } / set_duty { good }
      const sub = (lbl, r, lo, hi, cmd, args) => {
        const to = (d) => r4(Math.max(lo, Math.min(hi, r + d)));
        const mk = (d) => (to(d) === r4(r) ? null : cmdAttrs({ cmd, args: { ...args, rate: to(d) }, arg: 'rate', slot: `tax-${k}`, from: r, fmt: 'pct' }));
        return `<div class="dl"><span class="k">${esc(lbl)}</span><span class="ctl">${stepHtml({ down: mk(-0.005), up: mk(0.005), text: esc(fmtPct(r, 1)), title: `${fmtPct(lo, 0)} to ${fmtPct(hi, 0)}` })}</span></div>`;
      };
      const subs = !on[t] ? '' : k === 'income'
        ? BAND_IDS.map((b, j) => sub(`${b[0].toUpperCase()}${b.slice(1)} incomes`, band?.[j] ?? 0, RATE.BAND_MIN[j], RATE.BAND_MAX[j], 'set_tax', { tax: 'income', band: b })).join('')
        : DUTY_GOODS.map((gid) => { const g = m.ids.goods.indexOf(gid); return g < 0 || !duty ? '' : sub(goodName(m.tables, gid), duty[g], RATE.DUTY_MIN, RATE.DUTY_MAX, 'set_duty', { good: gid }); }).join('');
      if (k === 'duty') {
        // Victoria 3's Consumption Taxes: a round icon per taxed good under the name, and a + to add one
        const taxed = on[t] && duty ? DUTY_GOODS.filter((gid) => { const g = m.ids.goods.indexOf(gid); return g >= 0 && duty[g] > 0; }) : [];
        const icons = on[t] ? `<span class="v3icons">${taxed.map((gid) => `<span class="rb" title="${esc(`${goodName(m.tables, gid)}: ${fmtPct(duty[m.ids.goods.indexOf(gid)], 1)}`)}">${icon(`g-${gid}`, { size: 20, label: goodName(m.tables, gid) })}</span>`).join('')}<span class="rb plus" title="Tax another good: open the line">+</span></span>` : '';
        return v3Row({ key: `tax:${k}`, name: `${esc(label)}${icons}`, cls: on[t] ? 'v3-duty' : '', sub: on[t] ? '' : (locked ? 'Locked' : 'Not collected'), mid: on[t] ? '' : offMid, val, title, pv: pvSlot(`tax-${k}`), detail: subs + sw });
      }
      const bands = on[t] && band ? `by band: ${band.map((x) => fmtPct(x, 1)).join(' / ')}` : (locked ? 'Locked' : 'Not collected');
      return v3Row({ key: `tax:${k}`, name: esc(label), sub: bands, mid: on[t] ? '' : offMid, val, title, pv: pvSlot(`tax-${k}`), detail: subs + sw });
    }
    const head = k === 'head' || k === 'land', [lo, hi] = TAX_RANGE[k] ?? [0, 1], r = rate[t];
    const step = head ? 0.05 : 0.005;
    const to = (d) => r4(Math.max(lo, Math.min(hi, r + d)));
    const mk = (d) => (to(d) === r4(r) ? null : cmdAttrs({ cmd: 'set_tax', args: { tax: k, rate: to(d) }, arg: 'rate', slot: `tax-${k}`, from: r, fmt: head ? 'money-head' : 'pct' }));
    const txt = (x) => k === 'land' ? `${fmtMoney(x)} per worker a year` : (head ? `${fmtMoney(x)} a head a year` : fmtPct(x));
    const coins = coinsHtml({ levels: k === 'land' ? [0.4, 0.55, 0.7, 0.85, 1] : TAX_COINS.map((f) => r4(f * hi)), cur: r, label: (x) => `${label}: ${txt(x)}`,
      attrs: (x) => cmdAttrs({ cmd: 'set_tax', args: { tax: k, rate: x }, arg: 'rate', slot: `tax-${k}`, from: r, fmt: head ? 'money-head' : 'pct' }) });
    const shown = head ? r : r * 100;
    const input = numInput(m, `tax-${k}`, Math.round(shown * 100) / 100, { min: head ? lo : lo * 100, max: head ? hi : hi * 100, step: head ? 0.01 : 0.5, label: `${label} rate` });
    const fine = on[t] ? `<div class="dl"><span class="k">Rate</span><span class="ctl">${stepHtml({ down: mk(-step), up: mk(step), text: esc(head ? fmtMoney(r) : fmtPct(r)), title: `${k === 'land' ? 'Per worker a year' : head ? 'A head a year' : 'Share'}; highest ${head ? fmtMoney(hi) : fmtPct(hi)}` })}</span></div>`
      + `<div class="dl"><span class="k">Exact rate</span><span class="ctl">${input}${head ? '' : '%'} ${actButton({ cmd: 'set_tax', args: { tax: k }, input: `tax-${k}`, arg: 'rate', scale: head ? 1 : 0.01, label: 'Set', icon: 'check', slot: `tax-${k}`,
        from: r, fmt: head ? 'money-head' : 'pct' })}</span></div>` : '';
    const lim = `<div class="dl"><span class="k">${k === 'land' ? 'Per worker a year, highest' : head ? 'A head a year, highest' : 'Highest rate'}</span>${esc(head ? fmtMoney(hi) : fmtPct(hi))}</div>`;
    return v3Row({ key: `tax:${k}`, name: esc(label), sub: on[t] ? (TAX_SUB[k]?.(r) ?? '') : (locked ? 'Locked' : 'Not collected'), mid: on[t] ? coins : offMid, val, title, pv: pvSlot(`tax-${k}`), detail: fine + lim + sw });
  });
  const tLevy = m.v('levyWeek') ?? 0;
  if (tLevy > 0 || taxes) rows.push(v3Row({ key: 'tax:levies', name: 'Stamp duties and licence fees', val: v3Money(tLevy, 1), title: 'Collected this week: share and building stamp duties (set below) and licence fees on buildings' }));
  if (tMint > 0 || taxes) rows.push(v3Row({ key: 'tax:mint', name: 'Minting', val: v3Money(tMint, 1, { explain: `mint:${m.meId}` }), title: 'Coin minted this week counts as income' }));
  return rows.join('');
}

/** revenueSection(m, taxes, tIn) -> National Revenue: the header band with the week's income, then a line per tax. */
export function revenueSection(m, taxes, tIn) {
  return cardHtml('National Revenue', 'tax', taxControlsHtml(m, taxes) + stampRows(m), 'v3b', { key: 'Revenue', anchor: 'taxes', total: tIn == null ? '' : v3Money(tIn, 1, { explain: `revenue:${m.meId}` }) });
}

/**
 * lineEffect(k, f) -> { text, tone } plain words for what level f does (bible s.9.1 "one plain-words effect"), from the
 * engine rules: core/fiscal/budget.js runCaps (admin / education and public infrastructure run at most f), payBonus
 * (f > 1: (f - 1) x wages as a pay bonus), payRelief (f x the relief owed), research.js (speed 0.5 + 0.5 x min(1, f)).
 */
export function lineEffect(k, f) {
  if (!(f >= 0)) return { text: '', tone: 'neutral' };
  const p = (x) => `${Math.round(x * 100)}%`, under = f < 1 - 1e-9, over = f > 1 + 1e-9;
  const bonus = over ? `; staff get a ${p(f - 1)} pay bonus` : '';
  const run = (what) => (!(f > 0) ? `${what} are shut: no money to run them` : under ? `${what} run at ${p(f)} at most` : `${what} run in full`) + bonus;
  const rt = under ? (f > 0 ? 'warn' : 'neg') : 'neutral';
  switch (k) {
    case 'admin': return { text: run('Tax offices and ministries'), tone: rt };
    case 'education': return { text: `${run('Universities and trade schools')}; research at ${p(0.5 + 0.5 * Math.min(1, f))} speed`, tone: rt };
    case 'infra': {
      if (!under) return { text: 'Railways, ports and telegraphs kept up in full', tone: 'neutral' };
      const yr = (d) => 1 - Math.pow(1 - d * (1 - f), 12);
      return { text: `Unkept: telegraphs lose about ${p(yr(0.004))} of capacity a year, railways and ports ${p(yr(0.0025))}`, tone: 'neg' };
    }
    case 'relief': return { text: f > 0 ? `Pays ${p(f)} of the welfare owed to the jobless and low paid` : 'No welfare paid to the jobless or low paid', tone: f < 0.5 ? 'warn' : 'neutral' };
    // core/fiscal/levies.js runFullSubsidies: a full subsidy pays each subsidised building's whole weekly loss; the level is not read
    case 'subsidies': return { text: 'Pays the whole weekly loss of every building type you subsidise. The level does not change it: stop a subsidy in the breakdown below', tone: 'neutral' };
    default: return { text: '', tone: 'neutral' };
  }
}

/** spendControlsHtml(m, spend, funding) -> National Expenses lines as Victoria 3 draws them: construction with Pause All /
 * Resume All, coins for each line's level, the money right; the exact level and what it does unfold. */
export function spendControlsHtml(m, spend, funding = null) {
  const lvl = m.row('spendLevel', m.me, LINES.length), cap = m.v('spendCap'), forced = m.v('forcedBudget') === 1;
  if (!lvl) return noteHtml('lock', 'Spending controls: not yet on this map.');
  const top = forced ? 0.8 : (Number.isFinite(cap) ? cap : 1);
  const valOf = (i, k) => (spend ? v3Money(spend[i], -1, { explain: `spend:${m.meId}:${k}` }) : notYet());
  const order = [6, ...LINES.map((_, i) => i).filter((i) => i !== 6)];   // V3 lists construction first
  return order.map((i) => {
    const [k, label] = LINES[i];
    // Old saves can still report cash on retired lines. Keep the accounts complete.
    if (k === 'police' || k === 'health') {
      return spend?.[i] > 0.005 ? v3Row({ key: `sp:${k}`, name: label, val: valOf(i, k) }) : '';
    }
    if (k === 'state_works') {
      const plan = funding?.cap ? `<div class="dl"><span class="k">Construction queue</span>${funding.queue.length} waiting</div><div class="dl">${funding.queue.map((q) => `<button type="button" data-open="planner" data-args="${esc(JSON.stringify({ state: q.state, type: q.type, plan: true }))}">${esc(typeName(m.tables, q.type))} · ${esc(stateName(m.tables, q.state))} × ${q.size}</button>`).join(' ')}</div>` : '';
      const pause = `<span class="v3stack">${v3Btn({ cmd: 'set_works_pause', args: { paused: true }, label: 'Pause All', slot: 'sw-pause', title: 'Pause every government construction: no new starts, no funding' })}`
        + `${v3Btn({ cmd: 'set_works_pause', args: { paused: false }, label: 'Resume All', slot: 'sw-pause', title: 'Resume government construction' })}</span>`;
      return v3Row({ key: `sp:${k}`, name: label, mid: pause, val: valOf(i, k), pv: pvSlot('sw-pause'), cls: 'v3-cons',
        title: 'Paid week by week as government sites buy their construction points and materials.',
        detail: plan || `<div class="dl">${openBtn('works', {}, 'Open the construction queue', 'crane')}</div>` });
    }
    if (k === 'works') {
      const on = m.v('works') === 1;
      const mid = m.v('works') === undefined ? '' : v3Btn({ cmd: 'set_works', args: { on: !on }, label: on ? 'Stop programme' : 'Start programme', slot: 'works', title: 'Jobs in a slump come from the works programme, not from the bank rate.' });
      return v3Row({ key: `sp:${k}`, name: esc(label), sub: on ? 'On: hiring the unemployed' : 'Off', mid, val: valOf(i, k), pv: pvSlot('works'), title: 'Public works programme, paid with bonds' });
    }
    if (i >= SETTABLE || k === 'subsidies') {
      // as Victoria 3 lists only the costs you carry: an obligation with nothing paid this week is left out
      if (k !== 'subsidies' && spend && !(spend[i] > 0.005)) return '';
      const sub = k === 'subsidies' ? 'The whole weekly loss of each subsidised building' : (OBLIGATION_NOTE[k] ?? (k === 'interest' ? 'set by the bonds outstanding' : k === 'repay' ? 'set by your repayment pace' : ''));
      return v3Row({ key: `sp:${k}`, name: esc(label), sub: sub ? esc(sub[0].toUpperCase() + sub.slice(1)) : '', val: valOf(i, k), title: `${label}: ${sub || 'set by your orders'}`,
        detail: k === 'subsidies' ? subsidyBreakdownHtml(m) : '' });
    }
    const L = lvl[i], eff = { ...lineEffect(k, L) };
    if (!(L > 0) && spend && spend[i] > 0.005) eff.text += `. This week's ${fmtMoney(spend[i])} paid the losses and debts of its state buildings, not their running`;
    const to = (d) => Math.max(0, Math.min(top, Math.round((L + d) * 100) / 100));
    const mk = (d) => (to(d) === L ? null : cmdAttrs({ cmd: 'set_spending', args: { line: k, level: to(d) }, slot: `sp-${k}` }));
    const coins = coinsHtml({ levels: LINE_COINS, cur: L, top, label: (x) => `${label}: ${fmtPct(x)} of need`, attrs: (x) => cmdAttrs({ cmd: 'set_spending', args: { line: k, level: x }, slot: `sp-${k}` }) });
    const warn = eff.tone === 'warn' || eff.tone === 'neg' ? `${icon('warning', { size: 12, label: 'below full' })} ` : '';
    const detail = `<div class="dl"><span class="k">Level</span><span class="ctl">${stepHtml({ down: mk(-0.1), up: mk(0.1), text: esc(fmtPct(L)), title: `Your laws allow up to ${fmtPct(top)}${forced ? ' (a forced budget caps every line at 80%)' : ''}` })}</span></div><div class="dl">${esc(eff.text)}</div>`;
    const row = v3Row({ key: `sp:${k}`, name: esc(label), sub: `${warn}${esc(fmtPct(L))}: ${esc(eff.text)}`, mid: coins, val: valOf(i, k), title: eff.text, pv: pvSlot(`sp-${k}`), detail });
    return row;
  }).join('') + (m.v('treasury') < 0 ? `<p class="note" title="At each month end every line is cut to what that month's taxes cover after bond interest, less the overdraft.">${icon('warning')}Overdrawn: a raise lasts only until the month end.</p>` : '');
}

export function expensesSection(m, spend, tSpend, funding) {
  return cardHtml('National Expenses', 'coin', openBtn('laws', { tab: 'institutions' }, 'Institutions · Bureaucracy', 'book') + spendControlsHtml(m, spend, funding), 'v3b', { key: 'Expenses', anchor: 'spending', total: tSpend == null ? '' : v3Money(tSpend, -1, { explain: `outgo:${m.meId}` }) });
}

/**
 * subsidyBreakdownHtml(m) -> the Subsidies line by building (Raymond, 17 Dec 2026: "subsidies have no breakdown"): one group
 * per subsidised type with this week's total and a Stop button (nudge subsidy off, as on the building page), then each
 * building with its state, levels and what the treasury paid it (levies detail, worker/detail.js; bd.subsidyWeek).
 */
export function subsidyBreakdownHtml(m) {
  const L = m.get('levies');
  if (!L?.subsidyTypes?.length) return '';
  const groups = L.subsidyTypes.map((t) => {
    const bs = (L.subsidised ?? []).filter((b) => b.type === t.type).sort((a, b) => b.paid - a.paid);
    return { ...t, bs, paid: bs.reduce((a, b) => a + b.paid, 0), levels: bs.reduce((a, b) => a + (b.level || 0), 0) };
  }).sort((a, b) => b.paid - a.paid);
  const total = groups.reduce((a, g) => a + g.paid, 0);
  const rows = groups.map((g) => {
    const stop = actButton({ cmd: 'nudge', args: { kind: 'subsidy', type: g.type, on: false, buildingName: g.typeName }, label: 'Stop subsidy', icon: 'cross', slot: `sub-${g.type}`,
      title: 'Stopping it makes them cut wages or lay off when they lose money.' });
    const head = `<tr class="sub-type"><td>${icon(`b-${g.type}`, { size: 16, label: g.typeName })}<b>${esc(g.typeName)}</b> <small class="lw-dim">${g.bs.length} building${g.bs.length === 1 ? '' : 's'}, ${g.levels} level${g.levels === 1 ? '' : 's'}</small></td><td class="n"><b>${esc(fmtMoney(g.paid))}</b></td><td>${stop}${pvSlot(`sub-${g.type}`)}</td></tr>`;
    const each = g.bs.map((b) => `<tr><td style="padding-left:28px"><a class="lk" role="link" tabindex="0" data-open="building" data-args="${esc(JSON.stringify({ building: b.id }))}">${esc(b.stateName)}</a> <small class="lw-dim">${b.level} level${b.level === 1 ? '' : 's'}</small></td><td class="n">${b.paid > 0.005 ? esc(fmtMoney(b.paid)) : '<small class="lw-dim">no loss</small>'}</td><td></td></tr>`).join('');
    return head + each;
  }).join('');
  return `<details class="sub-break" data-anchor="subsidies" data-ui="subBreak"${(m.ui.subBreak ?? true) ? ' open' : ''} style="margin-top:8px"><summary><b>${icon('coin')}Subsidies this week: ${esc(fmtMoney(total))}, by building</b></summary>
    <p class="note">The treasury pays each subsidised building's whole loss every week, so it never cuts wages or lays off. Stopping a subsidy saves this money; those buildings may then shrink.</p>
    <table class="ctl-tab"><thead><tr><th>Building</th><th class="n">Paid this week</th><th></th></tr></thead><tbody>${rows}</tbody></table></details>`;
}

/**
 * outlook(treasury, bal, week, year) -> the bible s.9.1 5-year line, "if nothing changes": this week's taxes less spending
 * carried forward with no growth, no new bonds and no interest change. { kind:'runs-out', weeks, when } when the cash
 * would hit zero inside 5 years, else { kind:'cash', in5 } (the cash after 260 weeks). null when not known.
 */
export function outlook(treasury, bal, week, year) {
  if (!Number.isFinite(treasury) || !Number.isFinite(bal)) return null;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (bal < 0 && treasury > 0 && treasury / -bal < 260) {
    const weeks = Math.floor(treasury / -bal), at = (Number.isFinite(week) ? week : 0) + weeks;
    const y0 = Number.isFinite(year) && Number.isFinite(week) ? year - Math.floor(week / 52) : 1836;
    return { kind: 'runs-out', weeks, when: `${MONTHS[Math.min(11, Math.floor(((at % 52) / 52) * 12))]} ${y0 + Math.floor(at / 52)}` };
  }
  return { kind: 'cash', in5: treasury + 260 * bal };
}

function outlookHtml(o) {
  if (!o) return notYet();
  if (o.kind === 'runs-out') return `${chip('neg', `cash runs out in ${o.weeks} weeks (${o.when})`, { icon: 'timer' })}`;
  return value(o.in5, 'money', { tone: o.in5 < 0 ? 'neg' : 'pos', word: 'in 5 years' });
}

/** compositionItems(list, arr) -> treemap items (£ a week) for the tax slots or budget lines, with their icon; null / empty when the row is missing. */
export function compositionItems(list, arr) {
  if (!arr) return [];
  return list.map(([k, label, ic], i) => ({ label, icon: ic, value: arr[i] })).filter((x) => Number.isFinite(x.value) && x.value > 0);
}

/** budgetTreemapsHtml(taxes, spend) -> UI rework s.10: where the money comes from and where it goes, as two composition treemaps. */
export function budgetTreemapsHtml(taxes, spend, mint = 0) {
  const tm = (items, title) => treemap(items, { w: 220, h: 150, top: 5, fmt: fmtMoney, title });
  return `<div class="grid">${cardHtml('Revenue by tax', 'tax', tm([...compositionItems(TAX_SLOTS, taxes), ...(mint > 0 ? [{ label: 'Minting', icon: 'coin', value: mint }] : [])], 'Income this week'))}${cardHtml('Spending by line', 'coin', tm(compositionItems(LINES, spend), 'Spending this week'))}</div>`;
}

/**
 * treasuryRows(m) -> the treasury's cash band, the 5-year outlook and its 52-week chart as Victoria 3 entry boxes (the
 * Assets tab, under the reserves bar).
 */
export function treasuryRows(m) {
  const me = m.me, nid = m.meId, treasury = m.v('treasury');
  const ser = m.get(`series:treasury:${me}`)?.values?.[0];
  const spend = m.row('spendWeek', me, LINES.length), tSpend = spend ? spend.reduce((s, x) => s + x, 0) : null;
  const fac = factorOf(m), cb = cashBand(treasury, tSpend, fac.f);
  const bandTip = `The cash band is ${CASH_BAND.LO}-${CASH_BAND.HI} weeks of spending${fac.f !== 1 ? ` x ${fac.f}${fac.from ? ` for ${fac.from}` : ''}` : ''}. "If nothing changes" carries a year's average revenue less this week's spending forward 5 years: no growth, no new bonds.`;
  const s = avg4(m.get(`series:spendWeek:${me}`), m.week, tSpend) ?? tSpend ?? NaN;
  const row = (k, v) => `<div class="as-row" title="${esc(bandTip)}"><span class="as-k">${esc(k)}</span><span class="as-v">${v}</span></div>`;
  return row('Cash band:', `<span data-explain="cashband:${esc(nid)}" class="ex">${cashBandHtml(cb)}</span>`)
    + row('If nothing changes:', outlookHtml(tSpend != null && ok(m.v('revenueYear')) ? outlook(treasury, m.v('revenueYear') / 52 - tSpend, m.week, m.date?.year) : null))
    + cashChartHtml(ser, cb.lo * s, cb.hi * s);
}

/** deskSection(m) -> the auto-budget switch (ours: Victoria 3 has no treasury desk), drawn as a header band and one line. */
export function deskSection(m) {
  const auto = m.v('autoBudget');
  if (auto === undefined) return '';
  const aOn = auto === 1;
  const btn = v3Btn({ cmd: 'set_auto_budget', args: { on: !aOn }, label: aOn ? 'Take it back' : 'Hand it over', slot: 'autobudget',
    title: aOn ? 'Your own changes still go through, and the desk may undo them at its next step.' : 'The desk follows the AI nations\' rule each week: it holds the cash band by changing taxes and spending lines (one step a quarter), sets the repayment pace and starts or stops the works programme at 7% / 5.5% unemployment. It never changes the tariff, lends abroad or answers event cards.' });
  return cardHtml('Treasury Desk', 'treasury', v3Row({ key: 'desk', name: 'Auto-budget', sub: aOn ? 'On: the treasury desk runs your budget' : 'Off: you set every tax and line', mid: btn, pv: pvSlot('autobudget') }), 'v3b', { key: 'Desk' });
}

export function html(m) {
  const me = m.me;
  const taxes = m.row('taxWeek', me, TAX_SLOTS.length);
  const spend = m.row('spendWeek', me, LINES.length);
  const sum = (r) => (r ? r.reduce((s, x) => s + x, 0) : null);
  const tMint = m.v('mintWeek') ?? 0;   // minting this week: income beside the taxes
  const tLevy = m.v('levyWeek') ?? 0;   // stamp duties and licence fees: revenue beside the taxes (revenueYear counts them)
  const tTax = sum(taxes), tSpend = sum(spend), tIn = tTax == null ? null : weekBalance({ tax: tTax, levy: tLevy, mint: tMint }).income;
  const cb = cashBand(m.v('treasury'), tSpend, factorOf(m).f);
  // ours: V3 shows the balance only; a deficit or a short treasury gets one line with its levers
  const adv = budgetAdvice(m, { tTax, tSpend, cb, taxes, spend, tMint, tLevy });
  const funding = m.get('stateWorks');
  const loss = m.v('treasuryDepositLoss') ?? 0;
  const afterLoss = tIn - tSpend - loss;
  const lossRow = loss > 0 ? `<div class="alertline tn tn-neg">${icon('broken-bank')}<span>Bank failure · Treasury deposits lost ${fmtMoney(loss)} outside spending. Weekly budget after this loss ${fmtMoney(afterLoss)}.</span></div>` : '';
  return lossRow + (/adv-(neg|warn)/.test(adv) ? adv : '')
    + (m.a?.taxPressure ? `<p>Tax pressure · ${TAX_NAMES[m.a.taxPressure[me]]} · ${TAX_LEGITIMACY[m.a.taxPressure[me]]>0?'+':''}${TAX_LEGITIMACY[m.a.taxPressure[me]]} legitimacy <button data-open="interests">Government · ${m.a.legitimacy[me]}/100</button></p>` : '')
    + revenueSection(m, taxes, tIn)
    + expensesSection(m, spend, tSpend, funding)
    + unrealizedSection(m)
    + deskSection(m);
}

const ok = (v) => typeof v === 'number' && Number.isFinite(v);

/** Stamp duties (bible s.9.1 Actions "set the stamp duty", core/fiscal/levies.js): words per kind. */
const STAMP_TEXT = {
  shares: ['scroll', 'Share duty', 'A cut of every new share issue. Collects nothing until companies issue shares.'],
  building: ['crane', 'Building duty', 'Paid once when a private site starts: cools late booms and spares banks; it will not stop a crash.'],
};

/** stampRows(m) -> the stamp duties as National Revenue lines: rate stepper in the middle, collected so far on the right. */
export function stampRows(m) {
  const L = m.get('levies');
  if (!L?.on) return '';
  return L.stamp.map((s) => {
    const [, label, what] = STAMP_TEXT[s.kind] ?? ['scroll', s.kind, ''];
    const key = `stamp_${s.kind}`;
    const to = (d) => r4(Math.max(0, Math.min(s.max, s.rate + d)));
    const mk = (d) => (to(d) === r4(s.rate) ? null : cmdAttrs({ cmd: 'set_stamp', args: { kind: s.kind, rate: to(d) }, arg: 'rate', slot: `stamp-${s.kind}` }));
    const mid = !s.open ? fadedCoins('Locked: needs a technology') : coinsHtml({ levels: TAX_COINS.map((f) => r4(f * s.max)), cur: s.rate, label: (x) => `${label}: ${fmtPct(x, 1)}`,
      attrs: (x) => cmdAttrs({ cmd: 'set_stamp', args: { kind: s.kind, rate: x }, arg: 'rate', slot: `stamp-${s.kind}` }) });
    const fine = s.open ? `<div class="dl"><span class="k">Rate</span><span class="ctl">${stepHtml({ down: mk(-0.005), up: mk(0.005), text: esc(fmtPct(s.rate, 1)), title: `0 to ${fmtPct(s.max, 0)}` })}</span></div>` : '';
    const exact = s.open ? `<div class="dl"><span class="k">Exact rate</span><span class="ctl">${numInput(m, key, +(100 * s.rate).toFixed(1), { min: 0, max: 100 * s.max, step: 0.5, label: `${label} %` })} % `
      + `${actButton({ cmd: 'set_stamp', args: { kind: s.kind }, input: key, arg: 'rate', scale: 0.01, label: 'Set', icon: 'check', slot: `stamp-${s.kind}` })}</span></div>` : '';
    return v3Row({ key: `stamp:${s.kind}`, name: esc(label), sub: s.open ? `${esc(fmtPct(s.rate, 1))}, ${esc(fmtMoney(s.collected))} so far` : esc(`Locked: needs ${String(m.tables?.techs?.rows?.find((r) => r.id === s.tech)?.name ?? s.tech ?? 'a technology').replace(/\s*\[[^\]]*\]/g, '')}`), mid, val: '', title: what, pv: pvSlot(`stamp-${s.kind}`),
      detail: `<div class="dl">${esc(what)}</div>${fine}<div class="dl"><span class="k">Allowed</span>0 to ${esc(fmtPct(s.max, 0))}</div>${exact}` });
  }).join('');
}

/** stampHtml(m) -> the stamp duties alone, as their own section (kept for the levies tests and callers). */
export function stampHtml(m) {
  const L = m.get('levies');
  if (!L) return '';
  if (!L.on) return cardHtml('Stamp duties', 'scroll', notYet('budget'), 'v3b', { shut: true });
  return cardHtml('Stamp duties', 'scroll', stampRows(m), 'v3b', { anchor: 'stamp' });
}
