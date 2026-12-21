const eps = 1e-12;
const compare = (a, b) => a.priority - b.priority || b.gain - a.gain ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : a.key - b.key);

export function addUse(b, id, weight) {
  const sum = (b.uses.get(id) ?? 0) + weight;
  if (!(weight > 0 && Number.isFinite(sum))) throw Error('Invalid freight use');
  b.uses.set(id, sum);
}

export function bundles(desired, cells, grant, metadata, improve = true, diagnostic = false) {
  const left = Array.from(grant), width = left.length;
  const shared = new Map();
  const cargo = new Float64Array(desired.length), bottleneck = new Int32Array(desired.length).fill(-1);
  function resource(name, amount) {
    if (!shared.has(name)) { shared.set(name, left.length); left.push(Math.max(0, amount)); }
    const id = shared.get(name);
    left[id] = Math.min(left[id], Math.max(0, amount));
    return id;
  }
  const bids = Array.from(desired, (quantity, key) => {
    const b = { quantity, key, id: '', priority: 1, gain: 0, uses: new Map() };
    if (quantity > 0) metadata?.(b, resource);
    if (!Number.isFinite(b.gain) || !Number.isFinite(b.quantity)) throw Error('Invalid freight bid');
    return b;
  });
  function visit(fn) {
    for (let c = 0; c < width; c++) {
      const list = cells[c];
      if (!list) continue;
      for (let j = 0; j < list.length; j += 4) {
        const a = list[j+2], u = list[j+3];
        if (a === 0 || u === 0) continue;
        if (!(a > 0 && u > 0)) throw Error('Invalid freight posting');
        fn(bids[list[j]], c, a * u, list[j+1] % 64);
      }
    }
  }
  visit(addUse);
  if (left.some(x => !(x >= 0 && Number.isFinite(x)))) throw Error('Invalid freight balance');
  const order = bids.filter(b => b.quantity > 0).sort(compare);
  function bound(b) {
    let q = b.quantity - cargo[b.key];
    for (const [i, w] of b.uses) q = Math.min(q, left[i] / w);
    return q;
  }
  function move(b, q) {
    for (const [i, w] of b.uses) left[i] = Math.max(0, left[i] - w*q);
    cargo[b.key] += q;
  }
  if (diagnostic) {
    const gaps = [];
    for (let pass = 0; pass < 2; pass++) for (const b of order) {
      if (b.gain < 0) continue;
      while (b.quantity - cargo[b.key] > eps) {
        let q = b.quantity - cargo[b.key];
        const missing = new Map();
        // Paid stock is private to this route. Only additional purchases
        // draw against the shared residual opening seller lots.
        if (b.stock != null) {
          const paid = Math.max(0, b.paid-cargo[b.key]);
          if (paid > eps) q = Math.min(q, paid);
          else if (!b.eligible) break;
          else b.uses.set(b.stock, 1);
        }
        for (const [i, w] of b.uses) {
          if (i < width && left[i]/w <= eps) missing.set(i, w);
          else q = Math.min(q, left[i]/w);
        }
        if (q <= eps || (!pass && missing.size)) break;
        for (const [i, w] of missing) missing.set(i, w*q);
        move(b, q);
        gaps.push({ key: b.key, cargo: q, missing, additionalBudget: missing.size ? q*b.gain : 0 });
      }
    }
    return gaps;
  }
  const demand = new Float64Array(left.length);
  for (let i = 0, end; i < order.length; i = end) {
    const a = order[i];
    end = i + 1;
    while (end < order.length && order[end].priority === a.priority && order[end].gain === a.gain) end++;
    if (end === i+1) { move(a, bound(a)); continue; }
    let active = order.slice(i, end).filter(b => bound(b) > eps);
    while (active.length) {
      for (const b of active) for (const [k, w] of b.uses) demand[k] += (b.quantity-cargo[b.key])*w;
      for (const b of active) {
        let ratio = 1;
        for (const k of b.uses.keys()) ratio = Math.min(ratio, left[k]/demand[k]);
        b.amount = ratio*(b.quantity-cargo[b.key]);
      }
      for (const b of active) {
        move(b, Math.min(b.amount, bound(b)));
        for (const k of b.uses.keys()) demand[k] = 0;
      }
      active = active.filter(b => bound(b) > eps);
    }
  }
  let truncated = 0;
  if (improve) {
    const index = new Map();
    for (const b of order) if (b.quantity-cargo[b.key] > eps)
      for (const [i, w] of b.uses) if (left[i]/w <= eps) {
        if (!index.has(i)) index.set(i, []);
        index.get(i).push(b);
      }
    for (const a of order) {
      const old = cargo[a.key];
      if (!(old > eps && a.uses.size >= 2 && a.gain > 0)) continue;
      const pool = new Set();
      collect: for (const i of a.uses.keys()) for (const b of index.get(i) ?? []) {
        if (b.priority !== a.priority || b === a || b.gain <= 0 || pool.has(b)) continue;
        if (pool.size === 12) { truncated++; break collect; }
        pool.add(b);
      }
      if (pool.size < 2) continue;
      let best = old*a.gain, winners;
      move(a, -old);
      for (const b of pool) {
        const q = bound(b);
        if (q <= eps) continue;
        move(b, q);
        for (const c of pool) if (b !== c) {
          const t = bound(c), gain = q*b.gain + t*c.gain;
          if (t > eps && gain > best + eps) { best = gain; winners = [[b,q],[c,t]]; }
        }
        move(b, -q);
      }
      if (winners) for (const [b,q] of winners) move(b, Math.min(q, bound(b)));
      else move(a, old);
    }
  }
  visit((b, c, w, slot) => {
    const refused = grant[c] <= 0;
    if (cargo[b.key] < b.quantity && left[c] <= eps &&
        (bottleneck[b.key] < 0 || (refused && !b.refused) || (refused === b.refused && slot < bottleneck[b.key]))) {
      bottleneck[b.key] = slot;
      b.refused = refused;
    }
  });
  return { cargo, bottleneck, truncated };
}
