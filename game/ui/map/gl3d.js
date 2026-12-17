// 3D terrain map renderer (raw WebGL2, no libraries). Browser only.
// Heightfield mesh from the v1 terrain (ui/map/terrain.js hg), water plane, painted terrain colouring in the fragment
// shader, political / overlay wash from a state-id texture + a 64-entry palette (an overlay change uploads 2 x 64
// texels), border + river lines and ground-painted names from two canvas textures, hover from a uniform.
// Camera like V3: zoomed out = nearly top-down; zoomed in = tilted toward the horizon.
//
//   createGlobe(canvas, { W, H, hg, mo, sid, forest, land }) -> globe | null (no WebGL2)
//   globe.setPalette(colours Uint8Array(64*4), flags Uint8Array(64*4))   flags: r = pattern (1 hatch, 2 dots)
//   globe.setNationField(Float32Array W*H)   distance to another nation's land (cap 8): white national borders
//   globe.setLines(canvas) / globe.setLabels(canvas)   (any size covering the W x H map)
//   globe.setHover(s) · globe.setSelected(s) · globe.setStyle({ wash, glow, natLab, stateLab, dark, labLight })
//   globe.cam { tx, tz, zoom 0..1 } · globe.zoomFor({ x0, y0, x1, y1 }) -> zoom that frames that box
//   createGlobe(..., bdist): per px distance to the nearest state edge (painted.js borderField): hover glow, selection rim
//   globe.resize(cssW, cssH, dpr) · globe.render(tSeconds) · globe.fit()
//   globe.groundAt(sx, sy) -> [x, z] on the sea-level plane | null · globe.pick(sx, sy) -> [x, z] on the terrain | null
//   globe.project(x, z, lift) -> [sx, sy, inFront] · globe.yAt(x, z) · globe.destroy()

export const HS = 28;          // land height exaggeration (map px units)
const FOV = 30 * Math.PI / 180;
const MAXPAL = 64;

/** Land height in world units from hg (same as the shader's yOf without the detail relief). */
export function yOf(h) {
  if (h <= 0) return 0;
  const m = Math.max(h - 0.3, 0) / 0.7;
  return 0.3 + HS * (0.12 * h + 0.88 * Math.pow(m, 1.7));
}

/** pitch (radians above the horizon) and distance factor for a zoom 0..1. */
export function camShape(zoom) {
  const t = Math.max(0, Math.min(1, zoom / 0.62));
  const s = t * t * (3 - 2 * t);
  return { pitch: (78 - 38 * s) * Math.PI / 180 };    // 78 deg (whole continent, near top-down) -> 40 deg (close, V3 tilt)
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
  float y = uFlat > .5 ? -.25 : Y(aP);
  vW = vec3(aP.x, y, aP.y);
  gl_Position = uVP * vec4(vW, 1.);
}`;

const FS = `#version 300 es
precision highp float; precision highp usampler2D;
in vec3 vW; out vec4 o;
uniform sampler2D tD, tLines, tLab, tPal; uniform usampler2D tId;
uniform vec3 uEye; uniform float uTime, uWash, uGlow, uNatLab, uStateLab, uDist, uDark, uLabLight; uniform int uHover, uSel;
${NOISE}
const vec3 SUN = normalize(vec3(-.5, .78, -.42));
float lum(vec3 c){ return dot(c, vec3(.299, .587, .114)); }
uint idAt(ivec2 i){ i = clamp(i, ivec2(0), ivec2(uSize) - 1); return texelFetch(tId, i, 0).r; }
vec4 palC(ivec2 i){ uint id = idAt(i); if (id == 0u) return vec4(0); vec4 c = texelFetch(tPal, ivec2(int(id) - 1, 0), 0); return vec4(c.rgb * c.a, c.a); }
vec4 washAt(vec2 p){ vec2 t = p - .5; ivec2 i = ivec2(floor(t)); vec2 f = fract(t);
  vec4 c = mix(mix(palC(i), palC(i + ivec2(1, 0)), f.x), mix(palC(i + ivec2(0, 1)), palC(i + ivec2(1, 1)), f.x), f.y);
  return c.a > .001 ? vec4(c.rgb / c.a, c.a) : vec4(0); }
void main(){
  vec2 p = vW.xz; vec2 uv = p / uSize;
  bool inMap = uv.x >= 0. && uv.y >= 0. && uv.x <= 1. && uv.y <= 1.;
  float h = hAt(p);
  vec3 V = normalize(uEye - vW);
  vec3 col;
  if (h > 0.) {
    float e = .6;
    vec3 n = normalize(vec3(Y(p - vec2(e, 0)) - Y(p + vec2(e, 0)), 2. * e, Y(p - vec2(0, e)) - Y(p + vec2(0, e))));
    vec4 D = texture(tD, uv);
    float m = clamp((D.r - .28) / .42, 0., 1.);
    vec3 DRY = vec3(.70, .63, .44), STEP = vec3(.60, .60, .40), MEAD = vec3(.47, .55, .32), LUSH = vec3(.34, .47, .27);
    vec3 c = m < .35 ? mix(DRY, STEP, m / .35) : m < .65 ? mix(STEP, MEAD, (m - .35) / .3) : mix(MEAD, LUSH, (m - .65) / .35);
    float nb = fbm(p / 38.);
    c *= 1. + (nb - .5) * .22;
    c = mix(c, c * vec3(1.06, 1., .9), smoothstep(.5, .7, fbm(p / 14. + 3.)) * .5);
    float fm = smoothstep(.5, .66, D.g * 1.15 + (fbm(p / 5.5) - .5) * .75 + (nb - .5) * .25) * (1. - smoothstep(.6, .8, h));
    vec3 fc = mix(vec3(.20, .32, .18), vec3(.29, .41, .23), vnoise(p * 1.9));
    c = mix(c, fc, fm * .88);
    float slope = 1. - n.y;
    float rock = clamp(smoothstep(.22, .5, slope) * .9 + smoothstep(.6, .82, h) * .7, 0., 1.);
    vec3 rc = mix(vec3(.44, .40, .35), vec3(.63, .59, .53), vnoise(p * .8) * .6 + smoothstep(.3, .6, slope) * .4);
    c = mix(c, rc, rock);
    float snow = smoothstep(.84, .93, h + (fbm(p / 4.) - .5) * .12) * (1. - smoothstep(.55, .8, slope) * .6);
    c = mix(c, vec3(.92, .93, .95), snow);
    c = mix(c, vec3(.78, .72, .55), (1. - smoothstep(.0, .022, h)) * .55);
    c = mix(c, vec3(lum(c)), .1);
    float dif = max(dot(n, SUN), 0.);
    float ao = .85 + .15 * smoothstep(-.5, .5, Y(p) - (Y(p + vec2(3, 0)) + Y(p - vec2(3, 0)) + Y(p + vec2(0, 3)) + Y(p - vec2(0, 3))) * .25);
    col = c * (.48 + .7 * dif) * ao;
    // market map mode (V3 ref 2): dark, desaturated land so only roads, rivers and the market stand out
    col = mix(col, vec3(lum(col)) * vec3(.42, .44, .40), uDark * .82);
  } else {
    float d = inMap ? -h : 1.;
    vec3 LAG = vec3(.36, .58, .58), SHA = vec3(.22, .45, .52), MID = vec3(.12, .32, .43), DEE = vec3(.08, .22, .33), ABY = vec3(.055, .16, .25);
    vec3 c = d < .03 ? mix(LAG, SHA, d / .03) : d < .12 ? mix(SHA, MID, (d - .03) / .09) : d < .4 ? mix(MID, DEE, (d - .12) / .28) : mix(DEE, ABY, clamp((d - .4) / .5, 0., 1.));
    float t = uTime;
    vec2 q = p * .32;
    float w0 = vnoise(q + vec2(t * .35, t * .12)) + .5 * vnoise(q * 2.7 - vec2(t * .22, -t * .3));
    float wx = vnoise(q + vec2(.15, 0) + vec2(t * .35, t * .12)) + .5 * vnoise((q + vec2(.15, 0)) * 2.7 - vec2(t * .22, -t * .3));
    float wz = vnoise(q + vec2(0, .15) + vec2(t * .35, t * .12)) + .5 * vnoise((q + vec2(0, .15)) * 2.7 - vec2(t * .22, -t * .3));
    float far = clamp(length(uEye - vW) / 900., 0., 1.);
    vec3 n = normalize(vec3((w0 - wx) * 1.6 * (1. - .7 * far), 1., (w0 - wz) * 1.6 * (1. - .7 * far)));
    c *= .92 + .12 * dot(n, SUN);
    float spec = pow(max(dot(reflect(-SUN, n), V), 0.), 80.);
    c += vec3(1., .96, .86) * spec * .22 * clamp(160. / length(uEye - vW), 0., 1.);
    c = mix(c, vec3(.5, .62, .68), pow(1. - max(V.y, 0.), 4.) * .35);
    if (inMap) {
      float foam = (1. - smoothstep(0., .007, d)) * (.6 + .4 * sin(d * 700. - t * 1.7 + vnoise(p * .7) * 6.));
      c = mix(c, vec3(.86, .9, .88), clamp(foam, 0., 1.) * .55);
    }
    col = mix(c, c * vec3(.5, .55, .6), uDark);
  }
  if (inMap) {
    // political / overlay wash: soft at state edges, terrain shows through
    vec4 w = washAt(p);
    uint idc = idAt(ivec2(floor(p)));
    if (w.a > 0. && idc > 0u) {
      vec4 fl = texelFetch(tPal, ivec2(int(idc) - 1, 1), 0);
      int pat = int(fl.r * 255. + .5);
      if (pat == 1 && fract((p.x + p.y) / 3.) < .3) w = vec4(mix(w.rgb, vec3(1), .55), max(w.a, .85));
      if (pat == 2 && length(fract(p / 3.) - .5) < .17) w = vec4(mix(w.rgb, vec3(1), .6), max(w.a, .9));
      vec3 tint = w.rgb * mix(.42 + 1.05 * lum(col), .6, uDark);
      tint = mix(tint, vec3(lum(tint)), uDark * .3);      // market map: muted colours on the dark land
      col = mix(col, tint, clamp(w.a * uWash * (1. - uDark * .45), 0., 1.) * (h > 0. ? 1. : 0.));
    }
    // national borders: white glow (V3)
    float nd = texture(tD, uv).b * 8.;
    if (h > 0. && uGlow > 0.) {
      col = mix(col, vec3(.97, .96, .92), (1. - smoothstep(.5, 1.7, nd)) * .85 * uGlow);
      col = mix(col, vec3(.95, .94, .9), (1. - smoothstep(1.5, 5.5, nd)) * .18 * uGlow);
    }
    float bd = texture(tD, uv).a * 12.;     // distance to the nearest state edge (map px)
    // selected state (V3 ref 1, Moscow): solid teal fill, a lighter inner rim, a darker edge
    if (uSel >= 0 && idc == uint(uSel + 1) && h > 0.) {
      col = mix(col, vec3(.13, .42, .42) * (.75 + .5 * lum(col)), .72);
      col = mix(col, vec3(.45, .74, .70), (1. - smoothstep(.8, 3.2, bd)) * smoothstep(.0, .9, bd) * .55);
      col = mix(col, vec3(.05, .17, .18), (1. - smoothstep(.0, .9, bd)) * .8);
    }
    vec4 L = texture(tLines, uv);
    col = col * (1. - L.a) + L.rgb;
    // hover (V3 refs 2, 5): a soft white glow band traced along the state's outline, inside and just outside
    if (uHover >= 0 && h > 0.) {
      uint hid = uint(uHover + 1);
      float g = 0.;
      if (idc == hid) g = 1. - smoothstep(.0, 5.5, bd);
      else if (bd < 3.5) {
        float near = 0.;
        for (int k = 0; k < 12; k++) { float an = float(k) * .5236; vec2 dd = vec2(cos(an), sin(an)) * (bd + 1.6); if (idAt(ivec2(floor(p + dd))) == hid) near = 1.; }
        g = near * (1. - smoothstep(.0, 3.5, bd));
      }
      g *= .75 + .5 * fbm(p / 2.2 + uTime * .05);
      col = mix(col, vec3(.97, .97, .95), clamp(g, 0., 1.) * .66);
    }
    // names painted on the ground; fills are alpha-tested so they stay sharp when the camera is close
    vec4 lt = texture(tLab, uv);
    // texels per screen pixel: < 1 when magnified (alpha-test the edge), >= 1 when minified (plain coverage)
    vec2 tdx = fwidth(uv * vec2(textureSize(tLab, 0)));
    float soft = smoothstep(.6, 1.4, max(tdx.x, tdx.y));
    float fw = max(fwidth(lt.r), 1e-3);
    float sf = mix(smoothstep(.5 - fw, .5 + fw, lt.r), lt.r, soft);
    float fwb = max(fwidth(lt.b), 1e-3);
    float nf = mix(smoothstep(.5 - fwb, .5 + fwb, lt.b), lt.b, soft);
    float nHalo = texture(tLab, uv, 2.5).b;
    // state names: dark brown-black at middle zoom (ref 5), pale grey-white with a soft dark halo when close (ref 1)
    vec3 sCol = mix(vec3(.11, .08, .05), vec3(.93, .92, .88), uLabLight);
    col = mix(col, vec3(.05, .04, .03), lt.g * .42 * uLabLight * uStateLab);
    col = mix(col, sCol, sf * mix(.78, .95, uLabLight) * uStateLab);
    // nation names (zoomed out): pale grey-white with a soft dark halo
    col = mix(col, vec3(.06, .05, .04), clamp(nHalo * 1.6, 0., 1.) * .45 * uNatLab);
    col = mix(col, vec3(.94, .93, .89), nf * .95 * uNatLab);
  }
  float dist = length(uEye - vW);
  float hz = clamp((dist / uDist - 1.15) * .4, 0., .4);
  col = mix(col, vec3(.66, .72, .76), hz);
  o = vec4(col, 1.);
}`;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`map shader: ${gl.getShaderInfoLog(s)}`);
  return s;
}

export function createGlobe(canvas, { W, H, hg, mo, sid, forest, land, bdist }) {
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
  for (const n of ['uVP', 'uFlat', 'uSize', 'uHS', 'uEye', 'uTime', 'uWash', 'uGlow', 'uNatLab', 'uStateLab', 'uDist', 'uDark', 'uLabLight', 'uHover', 'uSel', 'tH', 'tD', 'tLines', 'tLab', 'tPal', 'tId']) U[n] = gl.getUniformLocation(prog, n);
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
    dBytes[4 * i] = Math.max(0, Math.min(255, mo[i] * 255));
    dBytes[4 * i + 1] = Math.max(0, Math.min(255, (forest?.[i] ?? 0) * 255));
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

  const style = { wash: 0.7, glow: 0, natLab: 1, stateLab: 1, dark: 0, labLight: 0 };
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
  const hAt = (x, z) => {
    if (x < 0 || z < 0 || x > W - 1 || z > H - 1) return -1;
    const ix = Math.min(W - 2, Math.floor(x)), iz = Math.min(H - 2, Math.floor(z)), fx = x - ix, fz = z - iz, i = iz * W + ix;
    return (hg[i] * (1 - fx) + hg[i + 1] * fx) * (1 - fz) + (hg[i + W] * (1 - fx) + hg[i + W + 1] * fx) * fz;
  };
  const yAt = (x, z) => yOf(hAt(x - 0.5, z - 0.5));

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
      gl.clearColor(0.055, 0.16, 0.25, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
      gl.useProgram(prog);
      gl.uniformMatrix4fv(U.uVP, false, VP);
      gl.uniform3f(U.uEye, eye[0], eye[1], eye[2]);
      gl.uniform1f(U.uTime, t); gl.uniform1f(U.uDist, dist);
      gl.uniform1f(U.uWash, style.wash); gl.uniform1f(U.uGlow, style.glow); gl.uniform1f(U.uNatLab, style.natLab); gl.uniform1f(U.uStateLab, style.stateLab);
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
    pick(sx, sy) {
      const { o, d } = ray(sx, sy);
      if (d[1] >= -1e-6) return null;
      const top = HS + 8;
      let t = Math.max(0, (top - o[1]) / d[1]);
      const tEnd = -o[1] / d[1];
      const step = 0.5;
      let prev = t;
      for (; t <= tEnd; t += step) {
        const x = o[0] + d[0] * t, y = o[1] + d[1] * t, z = o[2] + d[2] * t;
        if (y <= yAt(x, z)) {
          let a = prev, b = t;
          for (let k = 0; k < 10; k++) { const m = (a + b) / 2; const yy = o[1] + d[1] * m; if (yy <= yAt(o[0] + d[0] * m, o[2] + d[2] * m)) b = m; else a = m; }
          return [o[0] + d[0] * b, o[2] + d[2] * b];
        }
        prev = t;
      }
      return [o[0] + d[0] * tEnd, o[2] + d[2] * tEnd];
    },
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
