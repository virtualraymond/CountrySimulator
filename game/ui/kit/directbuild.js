// Direct build (owner rule 17 Dec): "Build" and "+" buttons build at once and never just open Construction.
// Any element with data-build-direct='{"type":"farm","state":"elelard"?,"size":3?}' is handled here, once, for the whole page:
//   quote the type (buildPlan, one level), rank the states as Construction does (planner.js stateRows: buildable first, then return),
//   take the named state or else the best state that can build, and send state_build for `size` levels (default one; ctx.send posts
//   the receipt note).
// If no state can take it, say why and offer "Choose a state" (opens Construction on the type).
import { icon } from './icons.js';
import { esc } from './html.js';
import { stateRows, buildFace } from '../screens/planner.js';
import { stateName } from './pricetip.js';

export const directArgs = (type, state = null, size = 1, priority = false) => esc(JSON.stringify({ type, ...(state ? { state } : {}), ...(size > 1 ? { size } : {}), ...(priority ? { priority: true } : {}) }));

/** buildOne(ctx, type, state?, size = 1, priority = false) -> { ok, state?, size?, why? }; priority: first in the construction queue. */
export async function buildOne(ctx, type, state = null, size = 1, priority = false) {
  size = Math.max(1, Math.floor(Number(size) || 1));
  const q = await ctx.detail('buildPlan', type, { size: 1 });
  const c = { store: ctx.store, tables: ctx.tables, me: ctx.me, args: { type } };
  const rows = stateRows(c, q);
  const row = state ? rows.find((r) => r.state === state) : rows.find((r) => r.canBuild);
  if (!row) return { ok: false, why: 'No state of yours can build it.' };
  if (!row.canBuild) return { ok: false, state: row.state, why: buildFace(c, q, row, { size: 1 }).why };
  ctx.send({ kind: 'state_build', args: { type, state: row.state, size, ...(row.q.leg != null ? { leg: row.q.leg } : {}), ...(priority ? { priority: true } : {}) } });
  return { ok: true, state: row.state, size };
}

export function installDirectBuild(ctx) {
  if (typeof document === 'undefined' || globalThis.__directBuild) return;
  globalThis.__directBuild = true;
  document.addEventListener('click', async (e) => {
    const b = e.target.closest?.('[data-build-direct]');
    if (!b || b.disabled) return;
    e.preventDefault(); e.stopPropagation();
    let a; try { a = JSON.parse(b.dataset.buildDirect); } catch { return; }
    b.disabled = true;
    try {
      const r = await buildOne(ctx, a.type, a.state ?? null, a.size ?? 1, !!a.priority);
      b.classList.toggle('built', r.ok);
      if (r.ok) { b.title = `Ordered: ${r.size > 1 ? `${r.size} levels` : 'one level'} in ${stateName(ctx.tables, r.state)}${a.priority ? ', first in the queue from next week' : ''}`; setTimeout(() => { b.classList.remove('built'); }, 1600); }
      else {
        const { openDialog } = await import('./dialog.js');
        openDialog({ title: 'Cannot build it', icon: 'lock', body: `<p>${esc(r.why)}</p>`,
          actions: [{ label: 'Choose a state', icon: 'crane', onClick: () => ctx.open('planner', { type: a.type }) }, { label: 'Cancel', icon: 'cross' }] });
      }
    } catch (err) { console.error(err); } finally { b.disabled = false; }
  }, true);
}
