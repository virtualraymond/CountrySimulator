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
//   bestActHtml(tables, best, { main }) -> HTML: one button for a famine triage lever (worker/famine.js best / also), built from the lever's own command:
//     overrides (Ban export, Guarantee, close leg, cancel), a sized Build, store order, works programme, head tax, subsidy, buy-held, reopen, Open Laws
//   leverTitle(best) -> the lever's tooltip: cost, time, side effect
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

const LEVER_ICON = { export_ban: 'crossed-export', guarantee: 'shield', close_leg: 'cross', cancel: 'cross', store: 'coin', works: 'shovel-rail', tax: 'coin', subsidy: 'coin', buy_held: 'check', open: 'check', build: 'crane', laws: 'laws' };

/** leverTitle(best) -> "label. Cost: ... Takes: ... Side effect: ... (note)": the button's tooltip and the small line under the main button (pure). */
export function leverTitle(best) {
  const label = best.label ?? best.kind, bits = [best.cost && best.cost !== '-' ? `Cost: ${best.cost}` : null, best.time ? `Takes: ${best.time}` : null, best.side ? `Side effect: ${best.side}` : null, best.note].filter(Boolean);
  return bits.length ? `${label}. ${bits.join('. ')}.` : label;
}

/** leverVerb(best) -> the short button word for a lever card (verb: true in bestActHtml): Build, Ban, Guarantee, else Do it (pure). */
export const leverVerb = (best) => ({ build: 'Build', export_ban: 'Ban', guarantee: 'Guarantee' }[best?.kind] ?? 'Do it');

/**
 * bestActHtml(tables, best, { main = false }) -> one button for a famine triage lever (worker/famine.js: best / also); main = the card's first, larger button; verb = the short word (Build / Ban / Guarantee / Do it) as its label (pure).
 * A lever carries the command the UI sends: an override goes through the scope dialog (data-order { override }), a Build through the direct builder,
 * Laws opens the screen, any other order (store order, works, head tax, subsidy, buy, reopen) is sent as it is (data-order { cmd }).
 */
export function bestActHtml(tables, best, { main = false, verb = false } = {}) {
  if (!best?.kind) return '';
  const cls = main ? 'act act-main' : 'act act-2', label = verb ? leverVerb(best) : best.label ?? best.kind, title = leverTitle(best), ic = LEVER_ICON[best.kind] ?? 'check';
  if (best.kind === 'build') return btn(cls, ic, label, `data-build-direct='${directArgs(best.type, best.state, best.size ?? 1)}'`, title);
  if (best.kind === 'laws') return `<button type="button" class="al-lv ${cls}" data-open="laws" data-args="{}" title="${esc(title)}">${icon('laws')}${esc(label)}</button>`;
  if (!best.cmd) return '';
  const attr = best.cmd.kind === 'override' ? { override: best.cmd.args } : { cmd: best.cmd };
  return btn(cls, ic, label, `data-order='${esc(JSON.stringify(attr))}'`, title);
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
      else if (a.cmd?.kind) { cmd = { kind: a.cmd.kind, args: a.cmd.args ?? {} }; label = orderLabel(cmd, ctx.tables); }   // a famine lever: sent as it is
      else if (a.override) {   // a famine lever that is an override: the scope dialog, except a cancel
        const { confirmOrder } = await import('./confirm-order.js');
        if (a.override.cancel == null && !(await confirmOrder(ctx, a.override))) return;
        cmd = { kind: 'override', args: a.override }; label = orderLabel(cmd, ctx.tables);
      }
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
