// Painted paper map renderer (raw WebGL2, no libraries). Browser only.
// A flat sheet seen straight down, drawn like an old printed map (Raymond, 18 Dec 2026: no 3D terrain, V3's
// political map mode made artistic): pale paper, flat watercolour nations with a deeper rim, a grey-blue coastal
// shadow, compass lines on the sea and small painted mountains where the v1 terrain (ui/map/terrain.js hg) is high.
// Political / overlay wash from a state-id texture + a 64-entry palette (an overlay change uploads 2 x 64 texels),
// border + river lines and painted names from two canvas textures, hover from a uniform.
//
//   createGlobe(canvas, { W, H, hg, sid, land, bdist, coast }) -> globe | null (no WebGL2); coast: per px distance to the coast
//   globe.setPalette(colours Uint8Array(64*4), flags Uint8Array(64*4))   flags: r = pattern (1 hatch, 2 dots)
//   globe.setNationField(Float32Array W*H)   distance to another nation's land (cap 8): white national borders
//   globe.setLines(canvas) / globe.setLabels(canvas)   (any size covering the W x H map)
//   globe.setHover(s) · globe.setSelected(s) · globe.setStyle({ wash, paint, glow, natLab, stateLab, dark, labLight })
//     paint 1 = political watercolour, 0 = data map colours as given
//   globe.cam { tx, tz, zoom 0..1 } · globe.zoomFor({ x0, y0, x1, y1 }) -> zoom that frames that box
//   createGlobe(..., bdist): per px distance to the nearest state edge (painted.js borderField): hover glow, selection rim
//   globe.resize(cssW, cssH, dpr) · globe.render(tSeconds) · globe.fit()
//   globe.groundAt(sx, sy) -> [x, z] on the map sheet | null · globe.pick(sx, sy) (same: the sheet is flat)
//   globe.project(x, z, lift) -> [sx, sy, inFront] · globe.yAt(x, z) (always 0) · globe.destroy()

export const HS = 28;          // land height exaggeration (map px units)
const FOV = 30 * Math.PI / 180;
const MAXPAL = 64;

/** Land height in world units from hg (same as the shader's yOf without the detail relief). */
export function yOf(h) {
  if (h <= 0) return 0;
  const m = Math.max(h - 0.3, 0) / 0.7;
  return 0.3 + HS * (0.12 * h + 0.88 * Math.pow(m, 1.7));
}

/** Camera pitch (radians above the horizon): straight down at every zoom (a flat paper map, no tilt). */
export function camShape() {
  return { pitch: 89.5 * Math.PI / 180 };
}

// ------------------------------------------------------------------ small mat4 (column-major)
function persp(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
}
function lookAt(e, c, u) {
  let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2];
  let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
  let xx = u[1] * zz - u[2] * zy, xy = u[2] * zx - u[0] * zz, xz = u[0] * zy - u[1] * zx;
  l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  return new Float32Array([xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
    -(xx * e[0] + xy * e[1] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1]);
}
function mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s;
  }
  return o;
}
function inv(m) {
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m;
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12, b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  const det = 1 / (b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06);
  return new Float32Array([
    (a11 * b11 - a12 * b10 + a13 * b09) * det, (a02 * b10 - a01 * b11 - a03 * b09) * det, (a31 * b05 - a32 * b04 + a33 * b03) * det, (a22 * b04 - a21 * b05 - a23 * b03) * det,
    (a12 * b08 - a10 * b11 - a13 * b07) * det, (a00 * b11 - a02 * b08 + a03 * b07) * det, (a32 * b02 - a30 * b05 - a33 * b01) * det, (a20 * b05 - a22 * b02 + a23 * b01) * det,
    (a10 * b10 - a11 * b08 + a13 * b06) * det, (a01 * b08 - a00 * b10 - a03 * b06) * det, (a30 * b04 - a31 * b02 + a33 * b00) * det, (a21 * b02 - a20 * b04 - a23 * b00) * det,
    (a11 * b07 - a10 * b09 - a12 * b06) * det, (a00 * b09 - a01 * b07 + a02 * b06) * det, (a31 * b01 - a30 * b03 - a32 * b00) * det, (a20 * b03 - a21 * b01 + a22 * b00) * det]);
}
const xf = (m, x, y, z, w = 1) => [m[0] * x + m[4] * y + m[8] * z + m[12] * w, m[1] * x + m[5] * y + m[9] * z + m[13] * w,
  m[2] * x + m[6] * y + m[10] * z + m[14] * w, m[3] * x + m[7] * y + m[11] * z + m[15] * w];

// ------------------------------------------------------------------ shaders

const NOISE = `
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y); }
float fbm(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 4; i++){ s += a * vnoise(p); p = p * 2.03 + 17.1; a *= .5; } return s / .9375; }
uniform sampler2D tH; uniform vec2 uSize; uniform float uHS;
float hAt(vec2 p){ vec2 uv = p / uSize; if (uv.x < 0. || uv.y < 0. || uv.x > 1. || uv.y > 1.) return -1.; return textureLod(tH, uv, 0.).r; }
float yOf(float h){ if (h <= 0.) return 0.; float m = max(h - .3, 0.) / .7; return .3 + uHS * (.12 * h + .88 * pow(m, 1.7)); }
float relief(vec2 p, float h){ float mt = smoothstep(.5, .85, h); float r = 1. - abs(fbm(p / 9.) * 2. - 1.);
  return (fbm(p / 3.) - .5) * (.35 + 1.8 * mt) + r * r * r * mt * 3.5; }
float Y(vec2 p){ float h = hAt(p); return h > 0. ? yOf(h) + relief(p, h) * smoothstep(0., .05, h) : 0.; }
`;

const VS = `#version 300 es
precision highp float;
in vec2 aP;
uniform mat4 uVP; uniform float uFlat;
out vec3 vW;
${NOISE}
void main(){
  float y = uFlat > .5 ? -.25 : 0.;
  vW = vec3(aP.x, y, aP.y);
  gl_Position = uVP * vec4(vW, 1.);
}`;

const FS = `#version 300 es
precision highp float; precision highp usampler2D;
in vec3 vW; out vec4 o;
uniform sampler2D tD, tLines, tLab, tPal; uniform usampler2D tId;
uniform vec3 uEye; uniform vec2 uVp; uniform float uTime, uWash, uPaint, uGlow, uNatLab, uStateLab, uDist, uDark, uLabLight; uniform int uHover, uSel;
${NOISE}
float lum(vec3 c){ return dot(c, vec3(.299, .587, .114)); }
uint idAt(ivec2 i){ i = clamp(i, ivec2(0), ivec2(uSize) - 1); return texelFetch(tId, i, 0).r; }
vec4 palW(ivec2 i, out float l){ uint id = idAt(i); if (id == 0u) { l = 0.; return vec4(0); } l = 1.; vec4 c = texelFetch(tPal, ivec2(int(id) - 1, 0), 0); return vec4(c.rgb * c.a, c.a); }
// state colour, blended over land texels only so it runs right up to the coast
vec4 washAt(vec2 p){ vec2 t = p - .5; ivec2 i = ivec2(floor(t)); vec2 f = fract(t);
  float l0, l1, l2, l3;
  vec4 c0 = palW(i, l0), c1 = palW(i + ivec2(1, 0), l1), c2 = palW(i + ivec2(0, 1), l2), c3 = palW(i + ivec2(1, 1), l3);
  float w0 = (1. - f.x) * (1. - f.y) * l0, w1 = f.x * (1. - f.y) * l1, w2 = (1. - f.x) * f.y * l2, w3 = f.x * f.y * l3, ws = w0 + w1 + w2 + w3;
  if (ws < 1e-4) return vec4(0);
  vec4 c = (c0 * w0 + c1 * w1 + c2 * w2 + c3 * w3) / ws;
  return c.a > .001 ? vec4(c.rgb / c.a, c.a) : vec4(0); }
// one sketched peak (q: peak space, y down, foot at .45): x coverage, y 1 on the shadow side, z outline
vec3 peak(vec2 q, float lean, float fq){
  float hw = (q.y + .62) * .74;
  float cov = smoothstep(-fq, fq, hw - abs(q.x)) * step(-.62, q.y) * (1. - smoothstep(.05, .45, q.y));
  float side = smoothstep(-.05, .05, q.x - (q.y + .62) * lean);
  float edge = (1. - smoothstep(0., fq * 1.6, hw - abs(q.x))) * (1. - smoothstep(-.25, .2, q.y));
  return vec3(cov, side, edge);
}
// a thin line where v crosses a whole number, about w screen pixels wide; fades out where it would get too dense
float gridLine(float v, float w){ float f = max(fwidth(v), 1e-5); return (1. - smoothstep(w * .5 * f, (w * .5 + 1.) * f, abs(fract(v + .5) - .5))) * (1. - smoothstep(.12, .3, f)); }
vec3 paperAt(vec2 p){
  vec3 c = vec3(.905, .895, .845);
  c *= 1. + (fbm(p / 80.) - .5) * .07;
  c *= 1. + (fbm(p * 1.4) - .5) * .025;
  return c;
}
void main(){
  vec2 p = vW.xz; vec2 uv = p / uSize;
  bool inMap = uv.x >= 0. && uv.y >= 0. && uv.x <= 1. && uv.y <= 1.;
  vec4 D = texture(tD, clamp(uv, 0., 1.));
  float sd = -16.;                                     // signed distance to the coast (map px, + on land)
  if (inMap) {
    vec2 tx = 1. / uSize;
    sd = (D.r * 2. + texture(tD, uv + vec2(.8, 0) * tx).r + texture(tD, uv - vec2(.8, 0) * tx).r
        + texture(tD, uv + vec2(0, .8) * tx).r + texture(tD, uv - vec2(0, .8) * tx).r) / 6.;
    sd = (sd - .5) * 32. + (fbm(p * .7) - .5) * .7;
  }
  float fsd = max(fwidth(sd), 1e-3);
  float landM = smoothstep(-fsd, fsd, sd);
  vec3 paper = paperAt(p);
  // ---- sea: pale paper, a soft grey-blue shadow off the coast with fine hatching, faint compass lines
  float ds = max(-sd, 0.);
  vec3 sea = paper * vec3(.965, .98, .975);
  sea *= 1. - smoothstep(.5, .8, fbm(p / 110. + 4.)) * .07;
  sea = mix(sea, vec3(.62, .69, .71), (1. - smoothstep(.0, 7., ds)) * .5);
  sea = mix(sea, vec3(.45, .53, .57), exp(-ds / 1.6) * .7);
  float hatch = gridLine(p.y / 1.15 + vnoise(p * .25) * .8, .6) * (1. - smoothstep(1., 4.5, ds)) * step(.35, vnoise(p * .6));
  sea = mix(sea, vec3(.4, .48, .52), hatch * .3);
  float rh = 0.;
  for (int i = 0; i < 2; i++) {
    vec2 v = p - uSize * (i == 0 ? vec2(.1, .85) : vec2(.92, .12));
    rh = max(rh, gridLine(atan(v.y, v.x) / 6.2832 * 32., .7) * smoothstep(6., 40., length(v)));
  }
  sea = mix(sea, vec3(.42, .44, .43), rh * .2);
  sea = mix(sea, sea * vec3(.72, .76, .8), uDark);
  // ---- land: flat watercolour in the state's colour, deeper and more saturated at the national border and the coast
  vec4 w = inMap ? washAt(p) : vec4(0);
  float nd = D.b * 8.;      // distance to another nation's land (map px)
  float bd = D.a * 12.;     // distance to the nearest state edge (map px)
  uint idc = idAt(ivec2(floor(p)));
  vec3 base = paper * vec3(1., .99, .96);
  float a = clamp(w.a * uWash, 0., 1.);
  vec3 nc = w.rgb;
  if (inMap && idc > 0u) {
    vec4 fl = texelFetch(tPal, ivec2(int(idc) - 1, 1), 0);
    int pat = int(fl.r * 255. + .5);
    if (pat == 1 && fract((p.x + p.y) / 3.) < .3) { nc = mix(nc, vec3(1), .55); a = max(a, .85); }
    if (pat == 2 && length(fract(p / 3.) - .5) < .17) { nc = mix(nc, vec3(1), .6); a = max(a, .9); }
  }
  vec3 lc = mix(base, nc * (.92 + .2 * fbm(p / 24. + 5.)), a * mix(1., .88, uPaint));
  lc *= 1. + (fbm(p * .8) - .5) * .035 * uPaint;
  float rim = (1. - smoothstep(.0, 3.2, min(nd, sd))) * a * uPaint;
  lc = mix(lc, nc * .7, rim * .62);
  lc = mix(lc, nc * .5, (1. - smoothstep(.0, .55, nd)) * a * .45 * uPaint);
  lc = mix(lc, vec3(lum(lc)) * vec3(.9, .9, .86), uDark * .75);   // market map: grey paper
  // ---- painted mountains: small sketched peaks in the land's own colour, lit from the left, fading at their foot
  if (sd > 3.5) {
    vec2 mc = p / 13., ci = floor(mc);
    for (int oy = -1; oy <= 1; oy++) for (int ox = -1; ox <= 1; ox++) {
      vec2 cell = ci + vec2(ox, oy);
      float r1 = hash(cell), r2 = hash(cell + 31.7), r3 = hash(cell + 77.1);
      vec2 c = cell + .5 + (vec2(r1, r2) - .5) * .7;
      float hc = hAt(c * 13.);
      if (r3 > smoothstep(.6, .78, hc) * .6) continue;
      float sz = .6 + .3 * r2 + .3 * smoothstep(.75, .92, hc);
      vec2 q = (mc - c) / sz;
      float fq = max(fwidth(q.x), 1e-3);
      // a main peak and a lower one in front, to one side (ranges, not single cones)
      vec2 o2 = vec2(r1 < .5 ? -.42 : .42, .2);
      for (int k = 0; k < 2; k++) {
        vec3 pk = k == 0 ? peak(q, (r1 - .5) * .35, fq) : peak((q - o2) / .62, (r2 - .5) * .35, fq / .62);
        if (pk.x <= 0.) continue;
        vec3 face = mix(lc * 1.05 + .02, lc * .76, pk.y);
        lc = mix(lc, mix(face, lc * .55, pk.z * .32), pk.x);
      }
    }
  }
  vec3 col = mix(sea, lc, landM);
  if (inMap) {
    // selected state (V3 ref 1): solid teal fill, a lighter inner rim, a darker edge
    if (uSel >= 0 && idc == uint(uSel + 1) && landM > .5) {
      col = mix(col, vec3(.13, .42, .42) * (.75 + .5 * lum(col)), .72);
      col = mix(col, vec3(.45, .74, .70), (1. - smoothstep(.8, 3.2, bd)) * smoothstep(.0, .9, bd) * .55);
      col = mix(col, vec3(.05, .17, .18), (1. - smoothstep(.0, .9, bd)) * .8);
    }
    vec4 L = texture(tLines, uv);
    col = col * (1. - L.a) + L.rgb;
    // hover (V3 refs 2, 5): a soft white glow band traced along the state's outline, inside and just outside
    if (uHover >= 0 && landM > .5) {
      uint hid = uint(uHover + 1);
      float g = 0.;
      if (idc == hid) g = 1. - smoothstep(.0, 5.5, bd);
      else if (bd < 3.5) {
        float near = 0.;
        for (int k = 0; k < 12; k++) { float an = float(k) * .5236; vec2 dd = vec2(cos(an), sin(an)) * (bd + 1.6); if (idAt(ivec2(floor(p + dd))) == hid) near = 1.; }
        g = near * (1. - smoothstep(.0, 3.5, bd));
      }
      g *= .75 + .5 * fbm(p / 2.2 + uTime * .05);
      col = mix(col, vec3(1., .99, .96), clamp(g, 0., 1.) * .7);
    }
    // names printed on the map: soft grey ink, a little see-through (pale on the dark market map)
    vec4 lt = texture(tLab, uv);
    vec2 tdx = fwidth(uv * vec2(textureSize(tLab, 0)));
    float soft = smoothstep(.6, 1.4, max(tdx.x, tdx.y));
    float fw = max(fwidth(lt.r), 1e-3);
    float sf = mix(smoothstep(.5 - fw, .5 + fw, lt.r), lt.r, soft);
    float fwb = max(fwidth(lt.b), 1e-3);
    float nf = mix(smoothstep(.5 - fwb, .5 + fwb, lt.b), lt.b, soft);
    vec3 ink = vec3(.21, .2, .18), pale = vec3(.94, .93, .89);
    col = mix(col, vec3(.05, .04, .03), lt.g * .42 * uLabLight * uStateLab);
    col = mix(col, mix(ink, pale, uLabLight), sf * mix(.7, .95, uLabLight) * uStateLab);
    col = mix(col, mix(ink, pale, uLabLight), nf * mix(.72, .95, uLabLight) * uNatLab);
  }
  vec2 sv = gl_FragCoord.xy / uVp - .5;
  col *= 1. - smoothstep(.4, .9, length(sv * vec2(1., .85))) * .14;
  o = vec4(col, 1.);
}`;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`map shader: ${gl.getShaderInfoLog(s)}`);
  return s;
}

export function createGlobe(canvas, { W, H, hg, sid, land, bdist, coast }) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FS));
  gl.bindAttribLocation(prog, 0, 'aP');
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`map shader link: ${gl.getProgramInfoLog(prog)}`);
  gl.useProgram(prog);
  const U = {};
  for (const n of ['uVP', 'uVp', 'uPaint', 'uFlat', 'uSize', 'uHS', 'uEye', 'uTime', 'uWash', 'uGlow', 'uNatLab', 'uStateLab', 'uDist', 'uDark', 'uLabLight', 'uHover', 'uSel', 'tH', 'tD', 'tLines', 'tLab', 'tPal', 'tId']) U[n] = gl.getUniformLocation(prog, n);
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

  // meshes: grid over the map (step 2) and a big flat sea quad beyond it
  const ST = 2, nx = Math.floor(W / ST) + 1, nz = Math.floor(H / ST) + 1;
  const gv = new Float32Array(nx * nz * 2);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const k = 2 * (j * nx + i); gv[k] = Math.min(W, i * ST); gv[k + 1] = Math.min(H, j * ST); }
  const gi = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let q = 0;
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
    gi[q++] = a; gi[q++] = c; gi[q++] = b; gi[q++] = b; gi[q++] = c; gi[q++] = d;
  }
  const mkVao = (verts, idx) => {
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, n: idx.length, bufs: [vb, ib] };
  };
  const grid = mkVao(gv, gi);
  const E = 6000;
  const sea = mkVao(new Float32Array([-E, -E, W + E, -E, -E, H + E, W + E, H + E]), new Uint32Array([0, 2, 1, 1, 2, 3]));

  // textures
  const tex = (unit, setup) => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); setup(t); return t; };
  const params = (minF, magF) => {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minF); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, magF);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  };
  const tH = tex(0, () => { params(gl.LINEAR, gl.LINEAR); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, W, H, 0, gl.RED, gl.FLOAT, hg); });
  const dBytes = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const sd = sid[i] >= 0 ? (coast?.[i] ?? 15) + 0.5 : -((coast?.[i] ?? 15) + 0.5);     // signed coast distance, + on land
    dBytes[4 * i] = Math.max(0, Math.min(255, Math.round((0.5 + sd / 32) * 255)));
    dBytes[4 * i + 2] = 255; dBytes[4 * i + 3] = bdist ? Math.max(0, Math.min(255, (bdist[i] / 12) * 255)) : 255;
  }
  const tD = tex(1, () => { params(gl.LINEAR, gl.LINEAR); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, dBytes); });
  const idBytes = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) idBytes[i] = sid[i] >= 0 && sid[i] < MAXPAL ? sid[i] + 1 : 0;
  const tId = tex(2, () => { params(gl.NEAREST, gl.NEAREST); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, W, H, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, idBytes); });
  const tPal = tex(3, () => { params(gl.NEAREST, gl.NEAREST); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, MAXPAL, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(MAXPAL * 2 * 4)); });
  const blank = (unit) => tex(unit, () => { params(gl.LINEAR, gl.LINEAR); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); });
  const tLines = blank(4), tLab = blank(5);
  const canvasTex = (t, unit, cv, premul) => {
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premul);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, cv);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
    params(gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
  };
  gl.uniform1i(U.tH, 0); gl.uniform1i(U.tD, 1); gl.uniform1i(U.tId, 2); gl.uniform1i(U.tPal, 3); gl.uniform1i(U.tLines, 4); gl.uniform1i(U.tLab, 5);
  gl.uniform2f(U.uSize, W, H); gl.uniform1f(U.uHS, HS);

  const style = { wash: 0.7, paint: 1, glow: 0, natLab: 1, stateLab: 1, dark: 0, labLight: 0 };
  let sel = -1;
  let hover = -1, vw = 1, vh = 1, dpr = 1, VP = null, IVP = null, eye = [0, 0, 0], dist = 1;
  const cam = { tx: (land.x0 + land.x1) / 2, tz: (land.y0 + land.y1) / 2, zoom: 0 };
  const lw = land.x1 - land.x0, lh = land.y1 - land.y0;
  const dMax = () => Math.max(lh * 0.56 / Math.tan(FOV / 2), lw * 0.56 / (Math.tan(FOV / 2) * (vw / vh)));
  const D_MIN = 150;

  function update() {
    const zoom = Math.max(0, Math.min(1, cam.zoom));
    cam.tx = Math.max(land.x0, Math.min(land.x1, cam.tx));
    cam.tz = Math.max(land.y0, Math.min(land.y1, cam.tz));
    const { pitch } = camShape(zoom);
    dist = dMax() * Math.pow(D_MIN / dMax(), zoom);
    eye = [cam.tx, dist * Math.sin(pitch), cam.tz + dist * Math.cos(pitch)];
    const P = persp(FOV, vw / vh, Math.max(1, dist * 0.05), dist * 4 + 3000);
    VP = mul(P, lookAt(eye, [cam.tx, 0, cam.tz], [0, 1, 0]));
    IVP = inv(VP);
  }

  function ray(sx, sy) {
    const x = (sx / vw) * 2 - 1, y = 1 - (sy / vh) * 2;
    const a = xf(IVP, x, y, -1), b = xf(IVP, x, y, 1);
    const o = [a[0] / a[3], a[1] / a[3], a[2] / a[3]], f = [b[0] / b[3], b[1] / b[3], b[2] / b[3]];
    const d = [f[0] - o[0], f[1] - o[1], f[2] - o[2]];
    const l = Math.hypot(...d);
    return { o, d: [d[0] / l, d[1] / l, d[2] / l] };
  }
  const yAt = () => 0;     // the sheet is flat

  const globe = {
    cam,
    get dist() { return dist; },
    setPalette(colours, flags) {
      const b = new Uint8Array(MAXPAL * 2 * 4);
      b.set(colours.subarray(0, MAXPAL * 4), 0); b.set(flags.subarray(0, MAXPAL * 4), MAXPAL * 4);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, tPal);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, MAXPAL, 2, gl.RGBA, gl.UNSIGNED_BYTE, b);
    },
    setNationField(f) {
      for (let i = 0; i < W * H; i++) dBytes[4 * i + 2] = Math.max(0, Math.min(255, (f[i] / 8) * 255));
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tD);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, dBytes);
    },
    setLines(cv) { canvasTex(tLines, 4, cv, true); },
    setLabels(cv) { canvasTex(tLab, 5, cv, false); },
    setHover(s) { hover = s ?? -1; },
    setSelected(s) { sel = s ?? -1; },
    setStyle(s) { Object.assign(style, s); },
    resize(w, h, r) {
      vw = Math.max(1, w); vh = Math.max(1, h); dpr = r;
      canvas.width = Math.round(vw * dpr); canvas.height = Math.round(vh * dpr);
      update();
    },
    fit() { cam.tx = (land.x0 + land.x1) / 2; cam.tz = (land.y0 + land.y1) / 2 + lh * 0.02; cam.zoom = 0; update(); },
    /** zoomFor(box) -> the zoom (0..1) at which a box of land { x0, y0, x1, y1 } fills the view. */
    zoomFor(b) {
      const need = Math.max(((b.y1 - b.y0) * 0.5) / Math.tan(FOV / 2), ((b.x1 - b.x0) * 0.5) / (Math.tan(FOV / 2) * (vw / vh)));
      const z = Math.log(Math.max(D_MIN, need) / dMax()) / Math.log(D_MIN / dMax());
      return Math.max(0, Math.min(1, z));
    },
    update,
    render(t = 0) {
      update();
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0.66, 0.71, 0.69, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
      gl.useProgram(prog);
      gl.uniformMatrix4fv(U.uVP, false, VP);
      gl.uniform3f(U.uEye, eye[0], eye[1], eye[2]);
      gl.uniform1f(U.uTime, t); gl.uniform1f(U.uDist, dist);
      gl.uniform2f(U.uVp, canvas.width, canvas.height); gl.uniform1f(U.uPaint, style.paint); gl.uniform1f(U.uWash, style.wash); gl.uniform1f(U.uGlow, style.glow); gl.uniform1f(U.uNatLab, style.natLab); gl.uniform1f(U.uStateLab, style.stateLab);
      gl.uniform1i(U.uHover, hover); gl.uniform1i(U.uSel, sel);
      gl.uniform1f(U.uDark, style.dark); gl.uniform1f(U.uLabLight, style.labLight);
      gl.uniform1f(U.uFlat, 1); gl.bindVertexArray(sea.vao); gl.drawElements(gl.TRIANGLES, sea.n, gl.UNSIGNED_INT, 0);
      gl.uniform1f(U.uFlat, 0); gl.bindVertexArray(grid.vao); gl.drawElements(gl.TRIANGLES, grid.n, gl.UNSIGNED_INT, 0);
      gl.bindVertexArray(null);
    },
    groundAt(sx, sy) {
      const { o, d } = ray(sx, sy);
      if (d[1] >= -1e-6) return null;
      const t = -o[1] / d[1];
      return [o[0] + d[0] * t, o[2] + d[2] * t];
    },
    pick(sx, sy) { return globe.groundAt(sx, sy); },
    project(x, z, lift = 0) {
      const c = xf(VP, x, yAt(x, z) + lift, z);
      return [((c[0] / c[3]) * 0.5 + 0.5) * vw, (1 - ((c[1] / c[3]) * 0.5 + 0.5)) * vh, c[3] > 0];
    },
    yAt,
    destroy() {
      for (const t of [tH, tD, tId, tPal, tLines, tLab]) gl.deleteTexture(t);
      for (const m of [grid, sea]) { gl.deleteVertexArray(m.vao); for (const b of m.bufs) gl.deleteBuffer(b); }
      gl.deleteProgram(prog);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
  return globe;
}
