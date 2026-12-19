// Direct build (owner rule 17 Dec): "Build" and "+" buttons build at once and never just open Construction.
// Any element with data-build-direct='{"type":"farm","state":"elelard"?,"size":3?}' is handled here, once, for the whole page:
//   quote the type (buildPlan, one level), rank the states as Construction does (planner.js stateRows: buildable first, then return),
//   take the named state or else the best state that can build, and send state_build for `size` levels (default one; ctx.send posts
//   the receipt note).
// If no state can take it, say why and offer "Choose a state" (opens Construction on the type).
// Hover (owner rule 18 Dec): every such button shows Construction's expansion tip (planner.js expandTip) for the state the click
//   would build in; the button's own title becomes the tip's click line, so no native title sits over it.
import { icon } from './icons.js';
import { esc } from './html.js';
import { stateRows, buildFace, expandTip, buildClick, orderSize } from '../screens/planner.js';
import { registerTip, registerTipSource } from './tooltip.js';
import { stateName } from './pricetip.js';

export const directArgs = (type, state = null, size = 1, priority = false) => esc(JSON.stringify({ type, ...(state ? { state } : {}), ...(size > 1 ? { size } : {}), ...(priority ? { priority: true } : {}) }));

/** pickRow(ctx, type, state?) -> { c, q, row }: the type's quote and the state a build goes to (the named one, else the best that can build). */
async function pickRow(ctx, type, state = null) {
  const q = await ctx.detail('buildPlan', type, { size: 1 });
  const c = { store: ctx.store, tables: ctx.tables, me: ctx.me, args: { type } };
  const rows = stateRows(c, q);
  return { c, q, row: state ? rows.find((r) => r.state === state) : rows.find((r) => r.canBuild) };
}

/** buildTip(ctx, args, hint) -> the hover of a build button: Construction's expansion tip for the state the click builds in. */
export async function buildTip(ctx, a, hint = null) {
  const { c, q, row } = await pickRow(ctx, a.type, a.state ?? null);
  if (!row) return `<div class="tip pn-tip"><div class="tip-hint">${icon('lock')}No state of yours can build it.</div></div>`;
  const size = Math.max(1, Math.floor(Number(a.size) || 1));
  return expandTip(c, q, { size }, row.state, hint ?? `Click to queue ${size} level${size === 1 ? '' : 's'} in ${stateName(ctx.tables, row.state)}${a.priority ? ', first in the queue' : ''}, paid from the construction budget.`);
}

/** buildOne(ctx, type, state?, size = 1, priority = false) -> { ok, state?, size?, why? }; priority: first in the construction queue. */
export async function buildOne(ctx, type, state = null, size = 1, priority = false, front = false) {
  size = Math.max(1, Math.floor(Number(size) || 1));
  const { c, q, row } = await pickRow(ctx, type, state);
  if (!row) return { ok: false, why: 'No state of yours can build it.' };
  if (!row.canBuild) return { ok: false, state: row.state, why: buildFace(c, q, row, { size: 1 }).why };
  size = orderSize(row, { size });
  ctx.send({ kind: 'state_build', args: { type, state: row.state, size, ...(front ? { front: true } : {}), ...(row.q.leg != null ? { leg: row.q.leg } : {}), ...(priority ? { priority: true } : {}) } });
  return { ok: true, state: row.state, size };
}

export function installDirectBuild(ctx) {
  if (typeof document === 'undefined' || globalThis.__directBuild) return;
  globalThis.__directBuild = true;
  // the hover: the button's title moves into the tip (its click line), so the browser's own tooltip does not cover it
  registerTipSource('[data-build-direct]', (el) => {
    const t = el.getAttribute('title');
    if (t) { el.dataset.buildHint = t; el.removeAttribute('title'); }
    return `build:${el.dataset.buildDirect}`;
  });
  registerTip('build', (json, el) => { let a; try { a = JSON.parse(json); } catch { return null; } return buildTip(ctx, a, el?.dataset.buildHint || null); });
  document.addEventListener('click', async (e) => {
    const b = e.target.closest?.('[data-build-direct]');
    if (!b || b.disabled) return;
    e.preventDefault(); e.stopPropagation();
    let a; try { a = JSON.parse(b.dataset.buildDirect); } catch { return; }
    b.disabled = true;
    try {
      const order = buildClick(e, a);
      const r = await buildOne(ctx, a.type, a.state ?? null, order.size, order.priority, order.front);
      b.classList.toggle('built', r.ok);
      if (r.ok) { b.dataset.buildHint = `Ordered: ${r.size > 1 ? `${r.size} levels` : 'one level'} in ${stateName(ctx.tables, r.state)}${order.front || order.priority ? ', first in the queue from next week' : ''}`; setTimeout(() => { b.classList.remove('built'); }, 1600); }
      else {
        const { openDialog } = await import('./dialog.js');
        openDialog({ title: 'Cannot build it', icon: 'lock', body: `<p>${esc(r.why)}</p>`,
          actions: [{ label: 'Choose a state', icon: 'crane', onClick: () => ctx.open('planner', { type: a.type }) }, { label: 'Cancel', icon: 'cross' }] });
      }
    } catch (err) { console.error(err); } finally { b.disabled = false; }
  }, true);
}
