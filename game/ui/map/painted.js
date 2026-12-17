// Painted map (V3-style art pass on the real Aurelith geometry). Pure maths, no DOM: Node-testable.
// data/aurelith/geometry.json (tools/map-export.js): width x height raster of state nums (-1 sea), RLE Int32 pairs
// (value, run) little-endian in base64; per-state seat / centroid / area / h / mtn / forest / moist; river polylines.
//
//   decodeRaster(b64, n)                    -> Int16Array of state nums (-1 sea)
//   matchStates(geo, rows)                  -> sim index per geometry num (Int16Array) | null when names do not match
//   buildModel(geo, rows)                   -> model | null: { W, H, sid (sim index per px, -1 sea), coastDist, seats,
//                                              areas, chains: Map(pairKey -> [Float32Array xy...]), rivers, land box }
//   nationField(model, stateNation)         -> Float32Array: px distance to the nearest other nation (cap 8)
//   labelFrames(model, groupOf)             -> [{ n, x, y, angle, len, thick }]: principal axis of each group's land
//                                              (groupOf(s) -> group id or -1; states: s => s, nations: s => nation)
//   pairKey(a, b) / pairOf(key)             -> border pair id (a < b, sea = -1)
// Same input -> same output (hash noise, no Math.random).

/** RLE (Int32 value, Int32 run) little-endian pairs in base64 -> Int16Array(n). */
export function decodeRaster(b64, n) {
  const bin = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
  const out = new Int16Array(n).fill(-1);
  const rd = (i) => (bin.charCodeAt(i) | (bin.charCodeAt(i + 1) << 8) | (bin.charCodeAt(i + 2) << 16) | (bin.charCodeAt(i + 3) << 24));
  let p = 0;
  for (let i = 0; i + 7 < bin.length && p < n; i += 8) {
    const v = rd(i), run = rd(i + 4);
    out.fill(v, p, Math.min(n, p + run));
    p += run;
  }
  return out;
}

/** matchStates(geo, rows) -> Int16Array: geometry num -> sim state index (rows order), or null if any state is missing. */
export function matchStates(geo, rows) {
  if (!geo?.states?.length || !rows?.length) return null;
  const maxNum = Math.max(...geo.states.map((g) => g.num));
  const map = new Int16Array(maxNum + 1).fill(-1);
  const byName = new Map(geo.states.map((g) => [String(g.name).toLowerCase(), g]));
  for (let s = 0; s < rows.length; s++) {
    const r = rows[s];
    const g = byName.get(String(r.name ?? r.id ?? '').toLowerCase()) ?? byName.get(String(r.id ?? '').toLowerCase());
    if (!g) return null;
    if (map[g.num] !== -1) return null;
    map[g.num] = s;
  }
  return map;
}

export const pairKey = (a, b) => (a < b ? (a + 1) * 4096 + (b + 1) : (b + 1) * 4096 + (a + 1));
export const pairOf = (k) => [Math.floor(k / 4096) - 1, (k % 4096) - 1];

/** Two-pass chamfer distance (3-4 metric / 3) from pixels where src[i] is true. */
function chamfer(W, H, src, cap = 1e9) {
  const d = new Float32Array(W * H);
  for (let i = 0; i < d.length; i++) d[i] = src(i) ? 0 : cap;
  const a = 1, b = Math.SQRT2;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; let v = d[i];
    if (v === 0) continue;
    if (x > 0) v = Math.min(v, d[i - 1] + a);
    if (y > 0) {
      v = Math.min(v, d[i - W] + a);
      if (x > 0) v = Math.min(v, d[i - W - 1] + b);
      if (x < W - 1) v = Math.min(v, d[i - W + 1] + b);
    }
    d[i] = v;
  }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
    const i = y * W + x; let v = d[i];
    if (v === 0) continue;
    if (x < W - 1) v = Math.min(v, d[i + 1] + a);
    if (y < H - 1) {
      v = Math.min(v, d[i + W] + a);
      if (x < W - 1) v = Math.min(v, d[i + W + 1] + b);
      if (x > 0) v = Math.min(v, d[i + W - 1] + b);
    }
    d[i] = v;
  }
  return d;
}

/** Chaikin corner cutting; open lines keep their ends. */
function chaikin(pts, closed, iters = 2) {
  let p = pts;
  for (let it = 0; it < iters; it++) {
    const n = p.length / 2;
    if (n < 3) return p;
    const out = [];
    if (!closed) out.push(p[0], p[1]);
    const m = closed ? n : n - 1;
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % n;
      const x0 = p[2 * i], y0 = p[2 * i + 1], x1 = p[2 * j], y1 = p[2 * j + 1];
      out.push(0.75 * x0 + 0.25 * x1, 0.75 * y0 + 0.25 * y1, 0.25 * x0 + 0.75 * x1, 0.25 * y0 + 0.75 * y1);
    }
    if (!closed) out.push(p[2 * n - 2], p[2 * n - 1]);
    p = out;
  }
  return p;
}

/** Border chains between pixel regions, grouped by pair (sea and the raster outside = -1). */
function borderChains(W, H, sid) {
  const V = W + 1;
  const segs = new Map();     // key -> flat [v1, v2, ...]
  const add = (a, b, v1, v2) => {
    const k = pairKey(a, b);
    let l = segs.get(k);
    if (!l) segs.set(k, (l = []));
    l.push(v1, v2);
  };
  for (let y = 0; y < H; y++) for (let x = 0; x <= W; x++) {
    const a = x > 0 ? sid[y * W + x - 1] : -1, b = x < W ? sid[y * W + x] : -1;
    if (a !== b) add(a, b, y * V + x, (y + 1) * V + x);
  }
  for (let y = 0; y <= H; y++) for (let x = 0; x < W; x++) {
    const a = y > 0 ? sid[(y - 1) * W + x] : -1, b = y < H ? sid[y * W + x] : -1;
    if (a !== b) add(a, b, y * V + x, y * V + x + 1);
  }
  const chains = new Map();
  for (const [k, l] of segs) {
    const n = l.length / 2;
    const adj = new Map();
    for (let s = 0; s < n; s++) for (const v of [l[2 * s], l[2 * s + 1]]) {
      let a = adj.get(v); if (!a) adj.set(v, (a = [])); a.push(s);
    }
    const used = new Uint8Array(n);
    const out = [];
    const walk = (start, s0) => {
      const vs = [start];
      let v = start, s = s0;
      while (s >= 0 && !used[s]) {
        used[s] = 1;
        v = l[2 * s] === v ? l[2 * s + 1] : l[2 * s];
        vs.push(v);
        s = -1;
        for (const t of adj.get(v)) if (!used[t]) { s = t; break; }
      }
      return vs;
    };
    // open chains first (from vertices of odd degree), then loops
    for (const [v, a] of adj) {
      if (a.length % 2 === 0) continue;
      for (const s of a) if (!used[s]) out.push({ vs: walk(v, s), closed: false });
    }
    for (let s = 0; s < n; s++) if (!used[s]) {
      const vs = walk(l[2 * s], s);
      out.push({ vs, closed: vs[0] === vs[vs.length - 1] });
    }
    chains.set(k, out.map(({ vs, closed }) => {
      const P = (v) => [v % V, Math.floor(v / V)];
      const pts = [];
      if (closed) {
        for (let i = 0; i < vs.length - 1; i++) { const [x0, y0] = P(vs[i]), [x1, y1] = P(vs[i + 1]); pts.push((x0 + x1) / 2, (y0 + y1) / 2); }
      } else {
        const [sx, sy] = P(vs[0]); pts.push(sx, sy);
        for (let i = 0; i < vs.length - 1; i++) { const [x0, y0] = P(vs[i]), [x1, y1] = P(vs[i + 1]); pts.push((x0 + x1) / 2, (y0 + y1) / 2); }
        const [ex, ey] = P(vs[vs.length - 1]); pts.push(ex, ey);
      }
      return { closed, pts: Float32Array.from(chaikin(pts, closed, 2)) };
    }));
  }
  return chains;
}

/** buildModel(geo, rows) -> the painted-map model, or null when the geometry does not belong to these states. */
export function buildModel(geo, rows) {
  const map = matchStates(geo, rows);
  if (!map) return null;
  const W = geo.width, H = geo.height, N = W * H;
  const raw = decodeRaster(geo.raster?.data ?? geo.raster, N);
  const sid = new Int16Array(N);
  for (let i = 0; i < N; i++) { const v = raw[i]; sid[i] = v >= 0 && v < map.length ? map[v] : -1; }
  const nS = rows.length;
  const props = new Array(nS);
  for (const g of geo.states) { const s = map[g.num]; if (s >= 0) props[s] = g; }
  const seats = props.map((g) => g?.seat ?? g?.centroid ?? [0, 0]);
  const areas = props.map((g) => g?.area ?? 0);
  const coastDist = chamfer(W, H, (i) => sid[i] < 0 ? hasLandNb(i) : hasSeaNb(i));
  function hasLandNb(i) { const x = i % W; return (x > 0 && sid[i - 1] >= 0) || (x < W - 1 && sid[i + 1] >= 0) || (i >= W && sid[i - W] >= 0) || (i < N - W && sid[i + W] >= 0); }
  function hasSeaNb(i) { const x = i % W; return (x > 0 && sid[i - 1] < 0) || (x < W - 1 && sid[i + 1] < 0) || (i >= W && sid[i - W] < 0) || (i < N - W && sid[i + W] < 0); }
  let x0 = W, x1 = 0, y0 = H, y1 = 0;
  for (let i = 0; i < N; i++) if (sid[i] >= 0) { const x = i % W, y = (i - x) / W; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const land = { x0, y0, x1: x1 + 1, y1: y1 + 1 };
  // per-pixel fields (state values blurred so terrain flows across state lines)
  const field = (key) => { const f = new Float32Array(N); for (let i = 0; i < N; i++) f[i] = sid[i] >= 0 ? (props[sid[i]]?.[key] ?? 0) : 0; return blur(f, W, H, 6, 3); };
  const fields = { forest: field('forest') };
  // rivers: oriented so the last point is the mouth (nearer the coast)
  const at = (p) => coastDist[Math.max(0, Math.min(H - 1, Math.round(p[1]))) * W + Math.max(0, Math.min(W - 1, Math.round(p[0])))];
  const rivers = (geo.rivers ?? []).filter((r) => r?.length > 1).map((r) => (at(r[0]) < at(r[r.length - 1]) ? [...r].reverse() : r));
  return { W, H, nS, sid, coastDist, seats, areas, land, fields, rivers, chains: borderChains(W, H, sid) };
}

/** Separable box blur, `passes` times (~ gaussian). */
function blur(src, W, H, r, passes = 2) {
  let a = src, b = new Float32Array(src.length);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < H; y++) {
      let acc = 0; const row = y * W;
      for (let x = -r; x <= r; x++) acc += a[row + Math.max(0, Math.min(W - 1, x))];
      for (let x = 0; x < W; x++) {
        b[row + x] = acc / (2 * r + 1);
        acc += a[row + Math.min(W - 1, x + r + 1)] - a[row + Math.max(0, x - r)];
      }
    }
    if (a === src) a = new Float32Array(src.length);
    for (let x = 0; x < W; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += b[Math.max(0, Math.min(H - 1, y)) * W + x];
      for (let y = 0; y < H; y++) {
        a[y * W + x] = acc / (2 * r + 1);
        acc += b[Math.min(H - 1, y + r + 1) * W + x] - b[Math.max(0, y - r) * W + x];
      }
    }
  }
  return a;
}

/** nationField(model, stateNation) -> per px distance (cap 8) to land of another nation (the border glow). */
export function nationField(m, stateNation) {
  const { W, H, sid } = m, N = W * H;
  const nat = (i) => (sid[i] >= 0 ? stateNation[sid[i]] ?? -1 : -2);
  const src = (i) => {
    const n = nat(i); if (n < -1) return false;
    const x = i % W;
    const o = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i >= W ? i - W : -1, i < N - W ? i + W : -1];
    for (const q of o) if (q >= 0) { const nq = nat(q); if (nq > -2 && nq !== n) return true; }
    return false;
  };
  return chamfer(W, H, src, 8);
}

/** labelFrames(model, groupOf) -> one label frame per group: centre, angle (principal axis), length, thickness. */
export function labelFrames(m, groupOf, maxAngle = 0.4) {
  const { W, H, sid } = m;
  const acc = new Map();
  for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
    const s = sid[y * W + x];
    if (s < 0) continue;
    const n = groupOf(s);
    if (n == null || n < 0) continue;
    let a = acc.get(n);
    if (!a) acc.set(n, (a = { c: 0, sx: 0, sy: 0, sxx: 0, syy: 0, sxy: 0 }));
    a.c++; a.sx += x; a.sy += y; a.sxx += x * x; a.syy += y * y; a.sxy += x * y;
  }
  const out = [];
  for (const [n, a] of acc) {
    if (a.c < 4) continue;
    const mx = a.sx / a.c, my = a.sy / a.c;
    const vxx = a.sxx / a.c - mx * mx, vyy = a.syy / a.c - my * my, vxy = a.sxy / a.c - mx * my;
    let angle = 0.5 * Math.atan2(2 * vxy, vxx - vyy);
    const tr = (vxx + vyy) / 2, det = Math.sqrt(Math.max(0, ((vxx - vyy) / 2) ** 2 + vxy * vxy));
    let l1 = tr + det, l2 = Math.max(0, tr - det);
    if (Math.abs(angle) > maxAngle + 0.35) { angle = 0; l1 = vxx; l2 = vyy; }   // too steep: keep the name level
    else angle = Math.max(-maxAngle, Math.min(maxAngle, angle));
    // snap to a land pixel of the nation if the centroid falls outside it (crescent shapes)
    let x = mx, y = my;
    const own = (px, py) => { const s = sid[Math.round(py) * W + Math.round(px)]; return s >= 0 && groupOf(s) === n; };
    if (!own(x, y)) {
      let best = 1e18;
      for (let yy = 0; yy < H; yy += 3) for (let xx = 0; xx < W; xx += 3) if (own(xx, yy)) { const d = (xx - mx) ** 2 + (yy - my) ** 2; if (d < best) { best = d; x = xx; y = yy; } }
    }
    out.push({ n, x, y, angle, len: Math.sqrt(12 * l1), thick: Math.sqrt(12 * l2) });
  }
  return out;
}
