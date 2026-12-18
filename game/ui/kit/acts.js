// Acting buttons (workflow audit, 17 Dec): a problem on screen carries the buttons that act on it, right there.
// Any element with data-order='{"kind":"guarantee"|"export_ban","state":sid,"good":g,"weeks":26}' is handled here, once, for the whole page:
// confirmOrder (the scope dialog), then ctx.send({ kind: 'override', args }); the button is marked ordered (class `built`, title "Ordered: ...").
// data-order='{"kind":"set_works","on":true}' sends the works programme switch (no dialog: one switch, no scope).
// Build buttons are the existing data-build-direct ones (directbuild.js).
//
//   orderArgs(kind, state, good, weeks = 26) -> override args
//   stapleBuilding(tables, good) -> the building type whose first method makes the good (start methods first), or null
//   actButtonsHtml(tables, { state, good, build? }) -> HTML: Guarantee supply, Ban export, Build (pure)
//   worksButtonHtml(on = true) -> HTML: the works programme switch
//   bestActHtml(tables, best, { main }) -> HTML: one button for a famine triage order (worker/famine.js best / also): Ban export, Guarantee, a sized Build, the works programme, Open Laws
//   installActs(ctx) -> one document-level click handler (guarded)
import { esc } from './html.js';
import { icon } from './icons.js';
import { directArgs } from './directbuild.js';
import { orderLabel } from '../orders.js';

export const ORDER_WEEKS = 26;
export const orderArgs = (kind, state, good, weeks = ORDER_WEEKS) => ({ kind, state, good, weeks });
const nm = (tables, t, id) => tables?.[t]?.rows?.find((r) => r.id === id)?.name ?? id;

/** stapleBuilding(tables, good) -> building type id (the start method that makes `good`), or null. */
export function stapleBuilding(tables, good) {
  const ms = (tables?.methods?.rows ?? []).filter((m) => m.outputs?.some((o) => o.good === good && o.qty > 0));
  const m = ms.find((x) => x.start && !x.openTech) ?? ms.find((x) => x.start) ?? ms[0];
  return m?.building ?? null;
}

const btn = (cls, ic, label, attr, title) => `<button type="button" class="${cls}" ${attr} title="${esc(title)}">${icon(ic)}${esc(label)}</button>`;

export function actButtonsHtml(tables, { state, good, build = null } = {}) {
  if (!state || !good) return '';
  const g = nm(tables, 'goods', good), s = nm(tables, 'states', state);
  const order = (kind) => `data-order='${esc(JSON.stringify(orderArgs(kind, state, good)))}'`;
  const type = build ?? stapleBuilding(tables, good);
  return `<span class="acts">`
    + btn('act', 'shield', `Guarantee supply of ${g} here`, order('guarantee'), `Guarantee ${g} supply in ${s} for ${ORDER_WEEKS} weeks`)
    + btn('act', 'crossed-export', `Ban ${g} export from ${s}`, order('export_ban'), `Ban ${g} exports from ${s} for ${ORDER_WEEKS} weeks`)
    + (type ? btn('act', 'crane', `Build ${nm(tables, 'buildings', type)}`, `data-build-direct='${directArgs(type, state)}'`, `Build one level of ${nm(tables, 'buildings', type)} in ${s}`) : '')
    + `</span>`;
}

export const worksButtonHtml = (on = true) => `<span class="acts">${btn('act', 'shovel-rail', on ? 'Start the works programme' : 'Stop the works programme', `data-order='${esc(JSON.stringify({ kind: 'set_works', on }))}'`, 'Hire the unemployed on public works (the budget screen switch)')}</span>`;

/** bestActHtml(tables, best, { main = false }) -> one button for a famine triage order; main = the card's first, larger button (pure). */
export function bestActHtml(tables, best, { main = false } = {}) {
  if (!best?.kind) return '';
  const cls = main ? 'act act-main' : 'act act-2', label = best.label ?? best.kind, title = best.note ? `${label}: ${best.note}` : label;
  const g = best.good, s = best.state;
  if (best.kind === 'guarantee') return btn(cls, 'shield', label, `data-order='${esc(JSON.stringify(orderArgs('guarantee', s, g)))}'`, title);
  if (best.kind === 'export_ban') return btn(cls, 'crossed-export', label, `data-order='${esc(JSON.stringify(orderArgs('export_ban', s, g)))}'`, title);
  if (best.kind === 'build') return btn(cls, 'crane', label, `data-build-direct='${directArgs(best.type, s, best.size ?? 1)}'`, title);
  if (best.kind === 'works') return btn(cls, 'shovel-rail', label, `data-order='${esc(JSON.stringify({ kind: 'set_works', on: true }))}'`, title);
  if (best.kind === 'laws') return `<button type="button" class="al-lv ${cls}" data-open="laws" data-args="{}" title="${esc(title)}">${icon('laws')}${esc(label)}</button>`;
  return '';
}

export function installActs(ctx) {
  if (typeof document === 'undefined' || globalThis.__acts) return;
  globalThis.__acts = true;
  document.addEventListener('click', async (e) => {
    const b = e.target.closest?.('[data-order]');
    if (!b || b.disabled) return;
    e.preventDefault(); e.stopPropagation();
    let a; try { a = JSON.parse(b.dataset.order); } catch { return; }
    b.disabled = true;
    try {
      let cmd, label;
      if (a.kind === 'set_works') { cmd = { kind: 'set_works', args: { on: a.on !== false } }; label = orderLabel(cmd, ctx.tables); }
      else {
        const args = orderArgs(a.kind, a.state, a.good, a.weeks ?? ORDER_WEEKS);
        const { confirmOrder } = await import('./confirm-order.js');
        if (!(await confirmOrder(ctx, args))) return;
        cmd = { kind: 'override', args }; label = `${orderLabel(cmd, ctx.tables)} for ${args.weeks} weeks`;
      }
      ctx.send(cmd);
      b.classList.add('built'); b.title = `Ordered: ${label}. It takes effect when the next week runs.`;
      b.dataset.ordered = '1';
    } catch (err) { console.error(err); } finally { b.disabled = false; }
  }, true);
}
