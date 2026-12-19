// Map geometry (P9 U3; s.3.1 `geometry`, s.9). Pure: no DOM, Node-testable (tests/p9-u3-map.test.js).
// ready.static.geometry gives one { x, y, poly? } per state (map table; test maps: a generated grid). A state with a
// `poly` keeps it; the others get the Voronoi cell of their point, clipped to the map box, so every state is a
// closed, non-overlapping cell whatever the map gives. Same input -> same output (no randomness, plain maths only).
//
//   layout(geometry, { width = 1000, pad = 0.6 }) -> { width, height, scale, cells: [{ s, poly: [[x, y]...], cx, cy, path }] }
//   legLine(lay, from, to) -> { x1, y1, x2, y2 } (centre to centre) | null
//   edgePoint(lay, s, k) -> a point on the map edge for overseas ends (k = region number)
//   polyArea(poly) -> signed area (shoelace)

/** Signed area of a polygon [[x, y], ...] (counter-clockwise > 0). */
export function polyArea(poly) {
  let a = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % n];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

/** clip(poly, a, b, c): keep the part of poly where a*x + b*y <= c (Sutherland-Hodgman, one edge). */
function clip(poly, a, b, c) {
  const out = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const p = poly[i], q = poly[(i + 1) % n];
    const fp = a * p[0] + b * p[1] - c, fq = a * q[0] + b * q[1] - c;
    if (fp <= 0) out.push(p);
    if ((fp < 0 && fq > 0) || (fp > 0 && fq < 0)) {
      const t = fp / (fp - fq);
      out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
    }
  }
  return out;
}

const round = (v) => Math.round(v * 10) / 10;

/** layout(geometry, opts) -> cells in map units (width x height box; y down). */
export function layout(geometry, { width = 1000, pad = 0.6 } = {}) {
  const g = geometry ?? [];
  if (!g.length) return { width, height: width * 0.6, scale: 1, cells: [] };
  const xs = g.map((p) => p.x), ys = g.map((p) => p.y);
  // Include distant islands and the outer coastline in the viewport.
  for (const p of g) for (const ring of p.rings ?? []) for (const [x, y] of ring) {
    xs.push(x); ys.push(y);
  }
  const x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad;
  const scale = width / Math.max(1e-9, x1 - x0);
  const height = Math.max(1, (y1 - y0) * scale);
  const P = g.map((p) => [(p.x - x0) * scale, (p.y - y0) * scale]);
  const box = [[0, 0], [width, 0], [width, height], [0, height]];
  const cells = g.map((p, s) => {
    let poly;
    if (Array.isArray(p.poly) && p.poly.length >= 3) {
      poly = p.poly.map(([x, y]) => [(x - x0) * scale, (y - y0) * scale]);
    } else {
      poly = box;
      const [px, py] = P[s];
      for (let o = 0; o < P.length && poly.length; o++) {
        if (o === s) continue;
        const [qx, qy] = P[o];
        if (qx === px && qy === py) {   // same point: split by index so cells never overlap
          if (o < s) { poly = []; break; }
          continue;
        }
        // keep points nearer to p than to q: 2(q - p)·x <= |q|² - |p|²
        poly = clip(poly, 2 * (qx - px), 2 * (qy - py), qx * qx + qy * qy - px * px - py * py);
      }
    }
    const [cx, cy] = P[s];
    const rings = p.rings?.map((ring) => ring.map(([x, y]) => [(x - x0) * scale, (y - y0) * scale])) ?? [poly];
    return { s, poly, cx, cy, path: rings.map((ring) => ring.length ? `M${ring.map(([x, y]) => `${round(x)} ${round(y)}`).join('L')}Z` : '').join('') };
  });
  return { width, height, scale, cells };
}

/** legLine(lay, from, to) -> centre-to-centre segment, or null when an end is not a state. */
export function legLine(lay, from, to) {
  const a = lay.cells[from], b = lay.cells[to];
  if (!a || !b) return null;
  return { x1: a.cx, y1: a.cy, x2: b.cx, y2: b.cy };
}

/** edgePoint(lay, s, k) -> where an overseas route leaves the map: the nearest box edge to state s, offset by k. */
export function edgePoint(lay, s, k = 0) {
  const c = lay.cells[s];
  if (!c) return { x: 0, y: 0 };
  const d = [c.cx, lay.width - c.cx, c.cy, lay.height - c.cy];
  const m = d.indexOf(Math.min(...d));
  const off = ((k % 5) - 2) * 14;
  if (m === 0) return { x: 0, y: c.cy + off };
  if (m === 1) return { x: lay.width, y: c.cy + off };
  if (m === 2) return { x: c.cx + off, y: 0 };
  return { x: c.cx + off, y: lay.height };
}
