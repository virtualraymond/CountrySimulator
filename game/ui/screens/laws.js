// Laws board (P9 U8; specs/P9-screens.md s.8 T14, design ui_screens.md s.10). One row per law group (17, laws table
// group order), steps left to right, the step in force lit, the six Interests' table stances under every step
// (Interest icon + ▲ for / ▼ against / · indifferent). Joint-stock and Taxation are techs and budget choices: one
// pointer line each to the Tech tree. Campaigns go to P5-politics `startCampaign { lawGroup, step }` /
// `cancelCampaign {}` (P5-politics s.12). Reads `law` (NL) with ?. (R8): before P5 the board shows "not yet".
//
// Pure builders (Node-testable): lawModel(tables, snap, me), lawsHtml(model, tables), stanceMark(v), campaignOf(snap, me).

import { esc, attrs } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { notYet, lockChip, chip, value } from '../kit/chips.js';
import { tone } from '../kit/tone.js';
import { openDialog } from '../kit/dialog.js';

export const id = 'laws';

/** Law-group glyphs (law group ids, laws table). */
export const LG_GLYPH = Object.freeze({
  economic_system: '⚙', tariff: '🛃', monetary_standard: '🪙', banking: '🏦', working_hours: '⏱', combination: '✊',
  poor_relief: '🍲', land_tenure: '🌾', immigration: '🧳', education: '📖', press: '📰', public_spending: '🏗',
  factory_smoke: '🏭', franchise: '🗳', patents: '💡', movement: '🚶', housing: '🏠',
});
/** Interest glyphs (interest_groups ids), drawn in the Interest's own colour (--ig-<id>). */
export const IG_GLYPH = Object.freeze({ millmasters: '🏭', squires: '🐎', exchange: '🏦', leagues: '✊', grange: '🌾', reform_clubs: '📢' });

/** glyph(g, label, colourVar?) -> an icon element (.ic, role img, aria-label) like the kit's third tier. */
export function glyph(g, label, colourVar = null) {
  return `<span class="ic ic-glyph" role="img" aria-label="${esc(label)}"${colourVar ? ` style="color:var(${colourVar})"` : ''}>${g}</span>`;
}
export const igIcon = (r) => glyph(IG_GLYPH[r.id] ?? '👥', r.name ?? r.id, `--ig-${r.id}`);

/** stanceMark(v) -> { sign, kind, word }: +2 ▲▲, +1 ▲ (pos, for), 0 · (neutral), −1 ▼, −2 ▼▼ (neg, against). */
export function stanceMark(v) {
  const x = Number.isFinite(v) ? Math.max(-2, Math.min(2, Math.round(v))) : 0;
  if (x > 0) return { sign: '▲'.repeat(x), kind: 'pos', word: x > 1 ? 'strongly for' : 'for' };
  if (x < 0) return { sign: '▼'.repeat(-x), kind: 'neg', word: x < -1 ? 'strongly against' : 'against' };
  return { sign: '·', kind: 'neutral', word: 'indifferent' };
}

/** campaignOf(snap, me) -> the player's campaign record when the snapshot carries one (P5 `campaign`, plain), else undefined. */
export function campaignOf(snap, me) {
  const c = snap?.campaign ?? snap?.arrays?.campaign;
  if (c === undefined) return undefined;
  if (Array.isArray(c)) return c[me] ?? null;
  return c;
}

/** lawModel(tables, snap, me) -> { groups: [{ id, name, glyph, steps, cur }], hasLaw, campaign }. */
export function lawModel(tables, snap, me = 0) {
  const rows = tables?.laws?.rows ?? [];
  const groups = [];
  const byId = new Map();
  for (const r of rows) {
    let g = byId.get(r.group);
    if (!g) { g = { id: r.group, name: r.groupName ?? r.group, order: r.groupOrder ?? groups.length + 1, steps: [] }; byId.set(r.group, g); groups.push(g); }
    g.steps.push({ id: r.id, name: r.name ?? r.id, order: r.order, stances: r.stances ?? {}, needs: r.needs ?? [], effects: r.effects ?? '' });
  }
  groups.sort((a, b) => a.order - b.order);
  for (const g of groups) g.steps.sort((a, b) => a.order - b.order);
  const law = snap?.arrays?.law;
  const nLG = groups.length;
  const hasLaw = !!law && nLG > 0 && law.length >= (me + 1) * nLG;
  groups.forEach((g, lg) => {
    g.glyph = LG_GLYPH[g.id] ?? '📜';
    const v = hasLaw ? law[me * nLG + lg] : undefined;
    g.cur = Number.isInteger(v) && v >= 0 && v < g.steps.length ? v : null;
  });
  return { groups, hasLaw, campaign: campaignOf(snap, me) };
}

/** canCampaign(group, step index) -> one step from the step in force (Housing: any other step), P5-politics s.4.1. */
export function canCampaign(g, k) {
  if (g.cur == null || k === g.cur) return false;
  return g.id === 'housing' ? true : Math.abs(k - g.cur) === 1;
}

export function stanceDots(step, igs) {
  return `<span class="lw-dots">${igs.map((r) => {
    const m = stanceMark(step.stances?.[r.id]);
    const t = tone(m.kind, { sign: m.sign });
    return `<span class="lw-dot ${t.cls}" title="${esc(`${r.name}: ${m.word}`)}">${igIcon(r)}<b>${m.sign}</b></span>`;
  }).join('')}</span>`;
}

function campaignPanel(model, me, groups) {
  const c = model.campaign;
  const head = `<h3>${icon('scales')}Campaign</h3>`;
  if (c === undefined) {
    return `<section class="lw-camp">${head}<p>${notYet('campaign status (odds, weeks left, cost a week)')}</p>`
      + `<p class="lw-dim">${icon('info')}Pick a step next to the one in force to start a campaign. One campaign at a time; a changed law is locked for 26 weeks.</p>`
      + `<p><button type="button" data-cancel="1">${icon('cross')}Abandon a running campaign</button> ${lockChip('concessions and patronage: not yet')}</p></section>`;
  }
  if (c === null) return `<section class="lw-camp">${head}<p>${icon('info')}No campaign running. Pick a step next to the one in force to start one.</p></section>`;
  const lg = typeof c.lg === 'number' ? groups[c.lg] : null;
  const target = lg?.steps?.[c.target];
  const what = lg ? `${esc(lg.name)}: ${esc(target?.name ?? '—')}` : esc(String(c.lg ?? '—'));
  return `<section class="lw-camp">${head}<p>${lg ? glyph(lg.glyph, lg.name) : icon('tax')} <b>${what}</b></p>`
    + `<p>${icon('timer')}progress ${value(c.progress, 'pct', { icon: null, explain: `campaign:${me}` })}`
    + `${c.unpaid > 0 ? ` ${chip('warn', `unpaid ${c.unpaid} wk`, { icon: 'timer' })}` : ''}</p>`
    + `<p><button type="button" data-cancel="1">${icon('cross')}Abandon the campaign</button> ${lockChip('concessions and patronage: not yet')}</p></section>`;
}

/** lawsHtml(model, tables, { me }) -> the board. */
export function lawsHtml(model, tables, { me = 0 } = {}) {
  const igs = tables?.interest_groups?.rows ?? [];
  const legend = `<p class="lw-legend">${igs.map((r) => `<span>${igIcon(r)}${esc(r.name)}</span>`).join('')}`
    + ` <span class="tn tn-pos"><b>▲</b> for</span> <span class="tn tn-neg"><b>▼</b> against</span> <span class="tn tn-neutral"><b>·</b> indifferent</span>`
    + ` <small>(table stances; leaders and wants can shift them)</small></p>`;
  const rows = model.groups.map((g, lg) => {
    const cells = g.steps.map((st, k) => {
      const on = g.cur === k;
      const can = model.hasLaw && canCampaign(g, k);
      const top = on ? chip('pos', 'in force', { icon: 'check', explain: `lawstep:${me}:${lg}` })
        : can ? `<button type="button" class="lw-go" ${attrs({ 'data-lg': lg, 'data-step': k })}>${icon('scales')}campaign</button>` : '';
      const needs = st.needs?.length ? `<small class="lw-needs">${icon('lock', { label: 'needs research' })}${esc(st.needs.join(', '))}</small>` : '';
      return `<td class="lw-step${on ? ' on' : ''}"><div class="lw-name">${esc(st.name)}</div>${needs}${stanceDots(st, igs)}<div class="lw-act">${top}</div></td>`;
    }).join('');
    const pad = Math.max(0, 4 - g.steps.length);
    return `<tr data-lg="${lg}"><th scope="row">${glyph(g.glyph, g.name)}${esc(g.name)}${g.cur == null ? `<div>${notYet()}</div>` : ''}</th>${cells}${'<td class="lw-empty"></td>'.repeat(pad)}</tr>`;
  }).join('');
  const pointers = `<div class="lw-ptr">`
    + `<p>${icon('tech')}<b>Joint-stock companies</b> are not a law: research opens them (T-31, T-33, T-37, T-45). <button type="button" data-open="techtree">${icon('tech')}Tech tree</button></p>`
    + `<p>${icon('tax')}<b>Taxation</b> is not a law: research opens new taxes (Profit tax T-36, Income tax T-42) and the Budget sets them. <button type="button" data-open="techtree">${icon('tech')}Tech tree</button> <button type="button" data-open="money" data-args='{"tab":"budget"}'>${icon('money')}Budget</button></p></div>`;
  const status = model.hasLaw ? '' : `<p class="note tn tn-neutral">${icon('lock')}Laws in force: not yet (the politics system is not running). Steps and stances below come from the laws table.</p>`;
  return `<h2>${icon('laws', { size: 20 })}Laws</h2>${status}${campaignPanel(model, me, model.groups)}${legend}`
    + `<div class="lw-wrap"><table class="kt lw"><tbody>${rows}</tbody></table></div>${pointers}`;
}

const CSS = `.lw-wrap{overflow-x:auto}.lw th{vertical-align:top;white-space:nowrap}.lw td.lw-step{vertical-align:top;white-space:normal;min-width:150px;border-left:1px solid var(--line)}
.lw td.lw-step.on{background:#e2c27c14;box-shadow:inset 0 0 0 1px var(--gold)}.lw-name{font-weight:600}.lw-needs{display:block;color:var(--dim)}
.lw-dots{display:flex;flex-wrap:wrap;gap:2px 6px;margin:3px 0;font-size:12px}.lw-dot{display:inline-flex;gap:1px;align-items:center}
.lw-act{min-height:24px}.lw-go{padding:1px 7px;font-size:12px}.lw-legend{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;font-size:12.5px}
.lw-legend small,.lw-dim{color:var(--dim)}.lw-camp{border:1px solid var(--line);border-radius:8px;padding:6px 12px;margin:8px 0;background:var(--card)}
.lw-camp h3{margin:2px 0;display:flex;gap:6px;align-items:center;font-size:15px}.lw-ptr p{display:flex;gap:6px;align-items:center;flex-wrap:wrap}`;

let el = null, ctxRef = null, lastKey = null, onClick = null;

function ensureCss() {
  if (typeof document === 'undefined' || document.getElementById('css-laws')) return;
  const s = document.createElement('style'); s.id = 'css-laws'; s.textContent = CSS; document.head.append(s);
}

export function mount(target, ctx) {
  el = target; ctxRef = ctx; lastKey = null;
  ensureCss();
  el.innerHTML = `<section class="scr-laws"></section>`;
  onClick = (e) => {
    const go = e.target.closest('.lw-go');
    if (go) { startDialog(Number(go.dataset.lg), Number(go.dataset.step)); return; }
    if (e.target.closest('[data-cancel]')) ctxRef.send({ kind: 'cancelCampaign', args: {} });
  };
  el.addEventListener('click', onClick);
}

function startDialog(lg, k) {
  const model = lawModel(ctxRef.tables, ctxRef.store.snap, ctxRef.me);
  const g = model.groups[lg], st = g?.steps[k];
  if (!st) return;
  const igs = ctxRef.tables?.interest_groups?.rows ?? [];
  const body = `<p>${glyph(g.glyph, g.name)}<b>${esc(g.name)}</b>: ${esc(g.steps[g.cur]?.name ?? '—')} ▶ <b>${esc(st.name)}</b></p>`
    + `<p>${esc(st.effects)}</p><p>${stanceDots(st, igs)}</p>`
    + `<p class="lw-dim">${icon('info')}Odds, weeks and cost a week are worked out when the campaign starts. A campaign needs at least one Interest in favour with 5% voice or more.</p>`;
  openDialog({ title: 'Start a campaign', icon: 'scales', body, actions: [
    { label: 'Start campaign', icon: 'check', kind: 'pos', onClick: () => ctxRef.send({ kind: 'startCampaign', args: { lawGroup: g.id, step: st.id } }) },
    { label: 'Not now', icon: 'close' },
  ] });
}

export function update(snap, ctx) {
  if (!el) return;
  ctxRef = ctx;
  const model = lawModel(ctx.tables, snap, ctx.me);
  const key = JSON.stringify([model.groups.map((g) => g.cur), model.hasLaw, model.campaign ?? 'x']);
  if (key === lastKey) return;          // the board only changes when a law or the campaign changes
  lastKey = key;
  el.firstElementChild.innerHTML = lawsHtml(model, ctx.tables, { me: ctx.me });
}

export function unmount() {
  if (el && onClick) el.removeEventListener('click', onClick);
  if (el) el.innerHTML = '';
  el = null; ctxRef = null; onClick = null;
}
