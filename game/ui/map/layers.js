// Canvas layers for the 3D map (ui/map/gl3d.js textures). Browser only (2D canvas).
//
//   linesCanvas(model, { stateNation, S, market }) -> canvas: state borders (thin, dark), country borders (a little
//       darker), coast, rivers; market = true: brighter rivers plus roads between neighbouring seats (market map mode)
//   labelsCanvas(model, { stateNation, stateNames, nationNames, font, S }) -> opaque canvas, one channel per layer:
//       R = state-name fill, G = state-name halo, B = nation-name fill (the shader colours and fades them by zoom).
//       Names are set letter by letter along a curve through each state's / nation's long axis (painted.js
//       labelCurves), widely spaced like V3's; a name that would touch an already placed one shrinks, then is dropped.

import { pairOf, labelCurves } from './painted.js';

function mkCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function strokeChains(ctx, chains) {
  ctx.beginPath();
  for (const { closed, pts } of chains) {
    ctx.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    if (closed) ctx.closePath();
  }
  ctx.stroke();
}

export function linesCanvas(m, { stateNation, S = 3, market = false }) {
  const cv = mkCanvas(m.W * S, m.H * S);
  const ctx = cv.getContext('2d');
  ctx.scale(S, S);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const nat = (s) => (s < 0 ? -1 : stateNation[s] ?? -1);
  const coast = [], states = [], nations = [], pairs = [];
  for (const [k, list] of m.chains) {
    const [a, b] = pairOf(k);
    if (a < 0 || b < 0) coast.push(...list);
    else {
      if (nat(a) === nat(b)) states.push(...list); else nations.push(...list);
      if (list.reduce((t, c) => t + c.pts.length, 0) > 16) pairs.push([a, b]);
    }
  }
  if (market) {
    // roads: a gently bent track from seat to seat across every shared border (V3's market map shows only roads and rivers)
    ctx.strokeStyle = 'rgba(214, 196, 150, 0.55)'; ctx.lineWidth = 0.55;
    ctx.beginPath();
    for (const [a, b] of pairs) {
      const p = m.seats[a], q = m.seats[b];
      if (!p || !q) continue;
      const mx = (p[0] + q[0]) / 2 + (q[1] - p[1]) * 0.08, my = (p[1] + q[1]) / 2 - (q[0] - p[0]) * 0.08;
      ctx.moveTo(p[0], p[1]); ctx.quadraticCurveTo(mx, my, q[0], q[1]);
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(196, 92, 70, 0.9)';
    for (const p of m.seats) { if (!p) continue; ctx.beginPath(); ctx.arc(p[0], p[1], 1.2, 0, Math.PI * 2); ctx.fill(); }
  }
  // rivers: tapered, thin at the source, wider at the mouth
  ctx.strokeStyle = market ? 'rgba(96, 150, 176, 0.95)' : 'rgba(62, 108, 138, 0.85)';
  for (const r of m.rivers) {
    const n = r.length, K = 6;
    for (let k = 0; k < K; k++) {
      const i0 = Math.floor((k * (n - 1)) / K), i1 = Math.floor(((k + 1) * (n - 1)) / K);
      ctx.lineWidth = 0.35 + 0.95 * ((k + 0.5) / K);
      ctx.beginPath(); ctx.moveTo(r[i0][0], r[i0][1]);
      for (let i = i0 + 1; i <= i1; i++) ctx.lineTo(r[i][0], r[i][1]);
      ctx.stroke();
    }
  }
  // ink on paper: dotted state lines, solid country lines, a firm coastline (the wash change does the rest)
  ctx.strokeStyle = market ? 'rgba(170, 160, 130, 0.28)' : 'rgba(52, 38, 24, 0.5)'; ctx.lineWidth = 0.3;
  ctx.setLineDash([0.9, 0.75]);
  strokeChains(ctx, states);
  ctx.setLineDash([]);
  ctx.strokeStyle = market ? 'rgba(190, 178, 140, 0.4)' : 'rgba(40, 28, 16, 0.68)'; ctx.lineWidth = 0.55;
  strokeChains(ctx, nations);
  ctx.strokeStyle = 'rgba(40, 52, 58, 0.82)'; ctx.lineWidth = 0.5;
  strokeChains(ctx, coast);
  return cv;
}

/** Arc-length table along a polyline. */
function arcOf(pts) {
  const L = [0];
  for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return L;
}
function atArc(pts, L, s) {
  let i = 1;
  while (i < L.length - 1 && L[i] < s) i++;
  const t = (s - L[i - 1]) / Math.max(1e-6, L[i] - L[i - 1]);
  const x = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, y = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t;
  return [x, y, Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0])];
}

/**
 * layoutName(ctx, text, curve, { font, spacingK, maxSize, fill, minSize }) -> { size, glyphs: [{ ch, x, y, a, r }] } | null:
 * the size that fits both the curve's length (fill of it) and its thinnest land, letters centred along the arc.
 */
export function layoutName(ctx, text, curve, { font, spacingK, maxSize, fill = 0.86, minSize = 2.2, shrink = 1 }) {
  const L = arcOf(curve.pts), len = L[L.length - 1];
  const chars = [...text];
  ctx.font = `10px ${font}`;
  const w10 = chars.map((ch) => ctx.measureText(ch).width);
  const tot10 = w10.reduce((a, b) => a + b, 0) + 10 * spacingK * (chars.length - 1);
  let size = Math.min((len * fill) / tot10 * 10, curve.thick * 0.62, maxSize) * shrink;
  if (!(size >= minSize)) return null;
  const k = size / 10, sp = size * spacingK;
  const total = tot10 * k;
  let s = (len - total) / 2;
  const glyphs = [];
  for (let i = 0; i < chars.length; i++) {
    const cw = w10[i] * k;
    const [x, y, a] = atArc(curve.pts, L, s + cw / 2);
    glyphs.push({ ch: chars[i], x, y, a, r: Math.max(cw, size * 0.7) * 0.55 });
    s += cw + sp;
  }
  return { size, glyphs };
}

/** Circle hits against placed glyphs (a coarse grid keeps it linear). */
function makeSpace(cell = 16) {
  const grid = new Map();
  const key = (i, j) => `${i},${j}`;
  return {
    hits(gl) {
      for (const g of gl) {
        const i0 = Math.floor((g.x - g.r) / cell), i1 = Math.floor((g.x + g.r) / cell), j0 = Math.floor((g.y - g.r) / cell), j1 = Math.floor((g.y + g.r) / cell);
        for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (const h of grid.get(key(i, j)) ?? []) if (Math.hypot(h.x - g.x, h.y - g.y) < h.r + g.r) return true;
      }
      return false;
    },
    add(gl) {
      for (const g of gl) {
        const i = Math.floor(g.x / cell), j = Math.floor(g.y / cell);
        for (let di = -2; di <= 2; di++) for (let dj = -2; dj <= 2; dj++) { const k = key(i + di, j + dj); if (!grid.has(k)) grid.set(k, []); }
        grid.get(key(i, j)).push(g);
        // a glyph can be bigger than a cell: register it in every cell it covers
        const i0 = Math.floor((g.x - g.r) / cell), i1 = Math.floor((g.x + g.r) / cell), j0 = Math.floor((g.y - g.r) / cell), j1 = Math.floor((g.y + g.r) / cell);
        for (let a = i0; a <= i1; a++) for (let b = j0; b <= j1; b++) if (a !== i || b !== j) { const k = key(a, b); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(g); }
      }
    },
  };
}

function drawGlyphs(ctx, lay, { font, halo, haloStyle, fillStyle }) {
  ctx.font = `${lay.size}px ${font}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  const dy = lay.size * 0.33;    // centre the x-height / caps on the line
  for (const g of lay.glyphs) {
    ctx.save();
    ctx.translate(g.x, g.y); ctx.rotate(g.a);
    if (halo > 0) { ctx.strokeStyle = haloStyle; ctx.lineWidth = halo; ctx.lineJoin = 'round'; ctx.strokeText(g.ch, 0, dy); }
    ctx.fillStyle = fillStyle; ctx.fillText(g.ch, 0, dy);
    ctx.restore();
  }
}

/** placeNames(ctx, curves, nameOf, opts) -> placed layouts, biggest land first; overlapping names shrink, then drop. */
function placeNames(ctx, curves, nameOf, opts) {
  const space = makeSpace();
  const out = [];
  for (const c of [...curves].sort((a, b) => b.area - a.area)) {
    const text = nameOf(c.n);
    if (!text) continue;
    for (const shrink of [1, 0.82, 0.66]) {
      const lay = layoutName(ctx, text, c, { ...opts, shrink });
      if (!lay) break;
      if (space.hits(lay.glyphs)) continue;
      space.add(lay.glyphs);
      out.push({ n: c.n, ...lay });
      break;
    }
  }
  return out;
}

export function labelsCanvas(m, { stateNation, stateNames, nationNames, font = 'Palatino Linotype, serif', S = 4 }) {
  const cv = mkCanvas(m.W * S, m.H * S);
  const ctx = cv.getContext('2d', { alpha: false });
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.scale(S, S);
  ctx.globalCompositeOperation = 'lighter';
  // nations (B): big, very widely spaced names bending across the nation's land (shown zoomed out)
  const nat = placeNames(ctx, labelCurves(m, (s) => stateNation[s] ?? -1, { maxBend: 0.12, step: 2 }), (n) => nationNames[n],
    { font, spacingK: 0.62, maxSize: 54, fill: 0.84 });
  for (const l of nat) drawGlyphs(ctx, l, { font, halo: 0, fillStyle: 'rgb(0,0,255)' });
  // states (R fill, G halo): spaced serif names along each state's long axis (shown zoomed in)
  const st = placeNames(ctx, labelCurves(m, (s) => s, { maxBend: 0.16 }), (n) => stateNames[n],
    { font, spacingK: 0.34, maxSize: 30, fill: 0.84 });
  for (const l of st) drawGlyphs(ctx, l, { font, halo: Math.max(0.5, l.size * 0.14), haloStyle: 'rgb(0,255,0)', fillStyle: 'rgb(255,0,0)' });
  cv.placed = { nations: nat.length, states: st.length };
  return cv;
}
