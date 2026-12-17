// Aurelith terrain heights (port of the v1 generator's terrain block, lon/v2/index.html "terrain", seed 1847).
// Pure and deterministic: the same hg / mo as v1, so it matches data/aurelith/geometry.json's raster (land = hg > 0).
//
//   computeTerrain() -> { W: 1000, H: 640, hg: Float32Array (height: < 0 sea, 0..1 land), mo: Float32Array (moisture) }
//
// Run once (ui/map/terrain-worker.js runs it off the main thread); callers cache the result.

export function computeTerrain() {
  const W = 1000, H = 640, N = W * H;
  let sd = 1847;
  const R = () => { sd = sd + 0x6D2B79F5 | 0; let t = Math.imul(sd ^ sd >>> 15, 1 | sd); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const P = new Float32Array(65536); for (let i = 0; i < 65536; i++) P[i] = R();
  const sm = (t) => t * t * (3 - 2 * t);
  function vn(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = sm(x - xi), yf = sm(y - yi);
    const g = (a, b) => P[((b & 255) << 8) | (a & 255)];
    const a = g(xi, yi), b = g(xi + 1, yi), c = g(xi, yi + 1), d = g(xi + 1, yi + 1);
    return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
  }
  function fbm(x, y, o) { let s = 0, a = 0.5, f = 1, n = 0; for (let i = 0; i < o; i++) { s += a * vn(x * f + i * 31.7, y * f + i * 17.3); n += a; a *= 0.5; f *= 2.03; } return s / n; }
  const el = new Float32Array(N), mo = new Float32Array(N), hg = new Float32Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, nx = x / W - 0.5, ny = y / H - 0.5;
    const r = 1 - Math.abs(fbm(x / 120 + 9, y / 120 + 9, 5) * 2 - 1);
    el[i] = fbm(x / 210, y / 210, 7) + r * r * 0.16 - (nx * nx * 3.0 + ny * ny * 3.4) * 0.9;
    mo[i] = fbm(x / 160 + 200, y / 160 + 200, 5) + (y / H - 0.5) * 0.12;
  }
  const smp = []; for (let i = 0; i < N; i += 7) smp.push(el[i]); smp.sort((a, b) => a - b);
  const sea = smp[Math.floor(smp.length * 0.57)], emax = smp[smp.length - 1], emin = smp[0];
  for (let i = 0; i < N; i++) hg[i] = el[i] >= sea ? (el[i] - sea) / (emax - sea) : -(sea - el[i]) / (sea - emin);
  return { W, H, hg, mo };
}
