// Canvas layers for the 3D map (ui/map/gl3d.js textures). Browser only (2D canvas).
//
//   linesCanvas(model, { stateNation, me, S }) -> canvas: state borders (thin, dashed), coast, rivers, gold player border
//   labelsCanvas(model, { stateNation, stateNames, nationNames, font, S }) -> opaque canvas, one channel per layer:
//       R = state-name fill, G = state-name halo, B = nation-name fill (the shader colours and fades them by zoom)

import { pairOf, labelFrames } from './painted.js';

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

export function linesCanvas(m, { stateNation, me, S = 3 }) {
  const cv = mkCanvas(m.W * S, m.H * S);
  const ctx = cv.getContext('2d');
  ctx.scale(S, S);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const nat = (s) => (s < 0 ? -1 : stateNation[s] ?? -1);
  const coast = [], states = [], nations = [], mine = [];
  for (const [k, list] of m.chains) {
    const [a, b] = pairOf(k);
    if (a < 0 || b < 0) coast.push(...list);
    else if (nat(a) === nat(b)) states.push(...list);
    else nations.push(...list);
    if ((nat(a) === me) !== (nat(b) === me)) mine.push(...list);
  }
  // rivers: tapered, thin at the source, wider at the mouth
  ctx.strokeStyle = 'rgba(58, 104, 128, 0.92)';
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
  ctx.setLineDash([1.6, 1.1]);
  ctx.strokeStyle = 'rgba(40, 32, 20, 0.42)'; ctx.lineWidth = 0.4;
  strokeChains(ctx, states);
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(36, 28, 18, 0.55)'; ctx.lineWidth = 0.45;
  strokeChains(ctx, nations);
  ctx.strokeStyle = 'rgba(16, 30, 38, 0.75)'; ctx.lineWidth = 0.5;
  strokeChains(ctx, coast);
  ctx.strokeStyle = 'rgba(40, 26, 6, 0.55)'; ctx.lineWidth = 1.5;
  strokeChains(ctx, mine);
  ctx.strokeStyle = 'rgba(236, 198, 98, 0.95)'; ctx.lineWidth = 0.8;
  strokeChains(ctx, mine);
  return cv;
}

/** Draw `text` centred on (x, y), rotated, spaced; size and spacing in map units. */
function drawName(ctx, text, f, { font, size, spacing, halo, haloStyle, fillStyle }) {
  ctx.save();
  ctx.translate(f.x, f.y); ctx.rotate(f.angle);
  ctx.font = `${size}px ${font}`;
  ctx.letterSpacing = `${spacing}px`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const dx = spacing / 2;   // letterSpacing adds a trailing gap: re-centre
  if (halo > 0) { ctx.strokeStyle = haloStyle; ctx.lineWidth = halo; ctx.lineJoin = 'round'; ctx.strokeText(text, dx, 0); }
  ctx.fillStyle = fillStyle; ctx.fillText(text, dx, 0);
  ctx.restore();
}

function fitSize(ctx, text, font, spacingK, len, thick, maxSize) {
  ctx.font = `10px ${font}`; ctx.letterSpacing = `${10 * spacingK}px`;
  const w10 = Math.max(1, ctx.measureText(text).width);
  return Math.max(2, Math.min((len / w10) * 10, thick, maxSize));
}

export function labelsCanvas(m, { stateNation, stateNames, nationNames, font = 'Palatino Linotype, serif', S = 3 }) {
  const cv = mkCanvas(m.W * S, m.H * S);
  const ctx = cv.getContext('2d', { alpha: false });
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.scale(S, S);
  ctx.globalCompositeOperation = 'lighter';
  // nations (B): huge, widely spaced capitals across the nation's land
  for (const f of labelFrames(m, (s) => stateNation[s] ?? -1, 0.45)) {
    const name = nationNames[f.n];
    if (!name) continue;
    const text = name.toUpperCase();
    const size = fitSize(ctx, text, font, 0.55, f.len * 0.8, f.thick * 0.42, 46);
    drawName(ctx, text, f, { font, size, spacing: size * 0.55, halo: 0, fillStyle: 'rgb(0,0,255)' });
  }
  // states (R fill, G halo): spaced serif names along each state's long axis
  for (const f of labelFrames(m, (s) => s, 1.35)) {
    const text = stateNames[f.n];
    if (!text) continue;
    const size = fitSize(ctx, text, font, 0.22, f.len * 0.72, f.thick * 0.5, 15);
    drawName(ctx, text, f, { font, size, spacing: size * 0.22, halo: Math.max(0.5, size * 0.16), haloStyle: 'rgb(0,255,0)', fillStyle: 'rgb(255,0,0)' });
  }
  return cv;
}
