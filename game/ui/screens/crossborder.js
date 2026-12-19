// crossBorder: the one list of trade routes that cross your border, shared by the Trade screens, Diplomacy and the Market nation row.
/**
 * crossBorder(store, me) -> one entry per live route that crosses your border: { g (good index), dir: 'out' | 'in', qty, value, other, route }.
 * qty is the route's smoothed actual shipments a week (snapshot `shipped`), never the flow its traders ask for; value prices it in your own
 * state at that end. A route between two of your own states is domestic trade, not an export (V3: exports leave the market).
 */
export function crossBorder(store, me) {
  const sn = store.static?.stateNation ?? [], A = store.snap?.arrays ?? {}, nG = store.static?.ids?.goods?.length ?? 0;
  const out = [];
  for (const r of store.snap?.trade?.routes ?? []) {
    if (r.blocked || !(r.shipped > 0)) continue;
    const srcMine = r.src >= 0 && sn[r.src] === me, dstMine = r.dst >= 0 && sn[r.dst] === me;
    if (srcMine === dstMine) continue;
    const at = srcMine ? r.src : r.dst;
    out.push({ g: r.good, dir: srcMine ? 'out' : 'in', qty: r.shipped, value: r.shipped * (A.price?.[at * nG + r.good] ?? 0), other: srcMine ? r.dst : r.src, route: r });
  }
  return out;
}
