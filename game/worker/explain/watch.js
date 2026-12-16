// Why? trail contributors of P4-P7 quantities (specs/P9-screens.md s.7: "others registered by their phase with
// registerWatch"). Each walk starts at the quantity, follows its largest part (|share|) to the explain entry or reason
// record behind it, and lists the other parts with a share >= 20% under `also`. Read-only.

import { registerWatch } from '../why.js';
import { explain } from './index.js';
import { G, NG } from '../../core/politics/consts.js';

const ALSO = 0.2;

/** byParts(entry) -> ledger lines of an entry sorted by |signed value| (largest first) with their share of Σ|x|. */
function byParts(e) {
  const extra = e.extraInfo ?? 0;
  const ls = (e.lines ?? []).slice(0, (e.lines?.length ?? 0) - extra).filter((l) => l.value > 0);
  const tot = ls.reduce((a, l) => a + l.value, 0);
  return ls.map((l) => ({ l, share: tot > 0 ? l.value / tot : 0 })).sort((a, b) => b.share - a.share);
}

/** walk(env, start, next) -> trail: the start entry, then next(top part) (a link or null), others under also. */
function walk(env, start, next) {
  let e;
  try { e = explain(env, `${start.kind}:${start.args.join(':')}`); } catch { return null; }
  const w = env.sim.world;
  const out = { links: [{ week: w.week, icon: e.icon, label: e.title, value: e.value, unit: e.unit, ref: start.ref }], also: [], stop: 'start' };
  const parts = byParts(e);
  if (!parts.length) return out;
  for (const p of parts.slice(1)) if (p.share >= ALSO) out.also.push({ week: w.week, icon: p.l.icon, label: `${p.l.label} (${Math.round(100 * p.share)}%)`, value: p.l.sign * p.l.value, unit: e.unit, ref: p.l.link ? `explain:${p.l.link}` : null });
  const top = parts[0].l;
  const link = next(top, e) ?? (top.link ? { ref: `explain:${top.link}` } : null);
  out.links.push({ week: w.week, icon: top.icon, label: `${top.label} (${Math.round(100 * parts[0].share)}%)`, value: top.sign * top.value, unit: e.unit,
    ref: link?.ref ?? null });
  if (link?.rec) { out.links.push({ week: link.rec.week, icon: 'scroll', label: `${link.rec.kind} ${link.rec.act}`, value: link.rec.amount ?? null, unit: 'qty',
    ref: link.rec.i != null ? `reason:${link.rec.week}:${link.rec.i}` : null }); out.stop = link.stop ?? 'event'; }
  return out;
}

// unrest of a state: the largest target term -> the entry behind it (jobless, fed / grain price, angriest group's mood)
registerWatch('unrest', (env, start) => {
  const t = env.sim.tables, w = env.sim.world;
  if (!t.states.index.has(start.args[0])) return null;
  const s = t.states.index.get(start.args[0]), n = w.states.nation[s], nId = t.nations.rows[n]?.id;
  return walk(env, start, (top) => {
    if (top.key === 'jobless') return { ref: `explain:jobless:${start.args[0]}` };
    if (top.key === 'bread') return t.goods.index.has('grain') ? { ref: `explain:price:${start.args[0]}:grain` } : null;
    if (top.key === 'angry' && w.politics) {
      let g = -1; for (let k = 0; k < NG; k++) if (w.politics.mood[n * NG + k] < 0 && (g < 0 || w.politics.approval[n * NG + k] < w.politics.approval[n * NG + g])) g = k;
      return g >= 0 ? { ref: `explain:mood:${nId}:${G[g]}` } : null;
    }
    if (top.key === 'events') {
      const rec = env.hist?.reasons({ kinds: ['politics', 'bank', 'law'], from: w.week - 26, limit: 1 })?.[0];
      return rec ? { rec, stop: 'event' } : null;
    }
    return null;
  });
});

// mood of a group: the largest approval part; a law or memory part ends at the latest politics / law decision of n
registerWatch('mood', (env, start) => walk(env, start, (top) => {
  const w = env.sim.world, nId = start.args[0];
  if (top.key === 'tax' || top.key === 'budget') return { ref: `explain:balance:${nId}` };
  if (top.key === 'phase') return { ref: `explain:phase:${nId}` };
  if (top.key === 'law' || top.key === 'memory' || top.key === 'custom') {
    const rec = env.hist?.reasons({ kinds: ['law', 'politics'], from: w.week - 52, limit: 1 })?.[0];
    return rec ? { rec, stop: rec.kind === 'law' ? 'law' : 'decision' } : null;
  }
  return null;
}));

// jobless, budget balance, voice, relations, research: follow the largest ledger line to its own entry
for (const kind of ['jobless', 'balance', 'voice', 'relations', 'rp', 'deaths', 'migration', 'literacy', 'verdict']) {
  registerWatch(kind, (env, start) => walk(env, start, () => null));
}
