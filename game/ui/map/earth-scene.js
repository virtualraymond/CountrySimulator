import * as T from './earth-engine.js';
import { height, random, wrap, clamp } from './earth-paint.js';

// Orthographic camera. A world unit is one projected degree, with south along +Z.
export function sceneFor(canvas, world) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  const scene = new T.Scene(),
    cam = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 1000);
  const sun = new T.DirectionalLight(0xffedc9, 2.2);
  sun.position.set(-5, 9, -4);
  scene.add(sun, new T.AmbientLight(0xdce9ff, 1.65));
  const grid = new T.PlaneGeometry(1, 1, 128, 96);
  grid.rotateX(-Math.PI / 2);
  const texture = new T.CanvasTexture(world.sheet);
  texture.colorSpace = T.SRGBColorSpace;
  texture.minFilter = T.LinearFilter;
  texture.generateMipmaps = false;
  const ground = new T.Mesh(grid, new T.MeshBasicMaterial({ map: texture }));
  scene.add(ground);
  const shapes = [
    new T.BoxGeometry(),
    new T.ConeGeometry(0.73, 1, 4),
    new T.IcosahedronGeometry(0.55, 0),
    new T.ConeGeometry(0.52, 1, 7),
  ];
  const groups = shapes.map((geo) => {
    const mesh = new T.InstancedMesh(geo, new T.MeshLambertMaterial(), 18000);
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  });
  const obj = new T.Object3D(),
    col = new T.Color();
  function box(kind, x, z, y, w, h, d, color, angle = 0) {
    const m = groups[kind];
    if (m.count >= 18000) return;
    obj.position.set(x, y + h / 2, z);
    obj.scale.set(w, h, d);
    obj.rotation.set(0, angle, 0);
    obj.updateMatrix();
    m.setMatrixAt(m.count, obj.matrix);
    m.setColorAt(m.count++, col.set(color));
  }
  function draw(v) {
    const { x, y, w, h, scale, tilt, amplitude } = v;
    const W = w / scale,
      H = h / scale;
    const ratio = Math.min(1, (v.moving ? 1000 : 2900) / w);
    const rw = Math.round(ratio * w),
      rh = Math.round(ratio * h);
    if (canvas.width !== rw || canvas.height !== rh) renderer.setSize(rw, rh, false);
    Object.assign(cam, { left: -W / 2, right: W / 2, top: H / 2, bottom: -H / 2 });
    cam.updateProjectionMatrix();
    cam.position.set(0, Math.cos(tilt) * 100, Math.sin(tilt) * 100);
    cam.lookAt(0, 0, 0);
    const elev = (a, b) => height(world, x + a, y + b) * amplitude;
    const pos = grid.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const a = ((i % 129) / 128 - 0.5) * W,
        b = (Math.floor(i / 129) / 96 - 0.5) * H * 1.6;
      pos.setXYZ(i, a, elev(a, b), b);
    }
    pos.needsUpdate = true;
    ground.frustumCulled = false;
    texture.needsUpdate = true;
    for (const m of groups) m.count = 0;
    if (scale > 200 && world.mode === 'political') {
      const data = world.ctx.store.get('landscape');
      const unit = 0.006 * clamp((scale - 200) / 350, 0, 1);
      for (const s of world.states) {
        const a = wrap(s.x - x),
          b = s.y - y;
        if (s.dock && data?.[s.i * 7 + 2]) {
          const u = wrap(s.dock[0] - x),
            t = s.dock[1] - y;
          if (Math.abs(u) < W / 2 + 0.1 && Math.abs(t) < H * 0.8 + 0.1) {
            const base = elev(u, t);
            for (let i = 0; i < Math.min(7, data[s.i * 7 + 2]); i++) {
              box(0, u + i * unit * 2, t, base, unit * 0.8, unit * 0.26, unit * 6, '#987247');
              box(0, u + i * unit * 2, t - unit * 2, base, unit * 1.7, unit * 1.5, unit * 2, '#cbad85');
              box(
                1,
                u + i * unit * 2,
                t - unit * 2,
                base + unit * 1.5,
                unit * 1.9,
                unit * 0.8,
                unit * 2.2,
                '#785141',
                0.785,
              );
            }
          }
        }
        if (Math.abs(a) > W / 2 + 0.22 || Math.abs(b) > H * 0.8 + 0.22) continue;
        const rng = random(1850 + s.i),
          read = (j) => data?.[s.i * 7 + j] || 0;
        const count = clamp(Math.floor(Math.sqrt(read(0) || s.pop) * 5.3), 12, 144);
        const style =
          s.x > 85 && Math.abs(s.y) < 48
            ? ['#e9dab1', '#374953']
            : Math.abs(s.y) < 30
              ? ['#dfbd8f', '#ac6346']
              : ['#dbc8a5', '#535a65'];
        // Lots grow outward in order. Existing houses stay put when a settlement expands.
        const lots = [];
        for (let row = -8; row <= 8; row++)
          for (let side = -8; side <= 8; side++) {
            const score = side * side + row * row * 1.45 + rng() * 16;
            if ((side || row) && rng() > 0.12) lots.push({ row, side, score });
          }
        lots.sort((l, r) => l.score - r.score);
        for (let i = 0; i < count; i++) {
          const { row, side } = lots[i];
          const u = a + (side * 1.54 + Math.sin(row * 0.63) * 0.65 + rng() * 0.37) * unit,
            t = b + (row * 1.48 + Math.sin(side * 0.5) * 0.63 + rng() * 0.39) * unit;
          const base = elev(u, t),
            size = unit * (0.54 + rng() * 0.53 + Math.max(0, 0.25 - i * 0.014));
          if (world.pickPoint(wrap(x + u), y + t) !== s.i) continue;
          box(0, u + size * 0.28, t + size * 0.23, base, size * 1.35, 0.04 * unit, size * 1.1, '#485038');
          box(0, u, t + unit * 0.66, base, unit * 1.54, 0.045 * unit, unit * 0.24, '#b09a78');
          box(0, u + unit * 0.685, t, base, unit * 0.17, unit * 0.05, unit * 1.48, '#ab9775');
          box(0, u, t, base, size, size, size * 0.8, i % 4 ? style[0] : '#a8674d');
          box(1, u, t, base + size, size * 1.15, size * 0.62, size, i % 3 ? style[1] : '#984932', Math.PI / 4);
          box(0, u, t + size * 0.405, base + size * 0.28, size * 0.22, size * 0.4, size * 0.06, '#373339');
          for (const side of [-0.32, 0.32]) {
            box(
              0,
              u + size * side,
              t + size * 0.408,
              base + size * 0.54,
              size * 0.16,
              size * 0.22,
              size * 0.04,
              i % 5 ? '#435160' : '#f7d188',
            );
          }
          if (i % 4 === 0)
            box(0, u + 0.25 * size, t, base + size, size * 0.16, size * 0.76, size * 0.16, '#795443');
        }
        // The central public building and bell tower mark the town centre.
        const level = elev(a, b);
        box(0, a + unit * 0.74, b, level, unit * 1.2, unit * 0.92, unit * 0.76, '#d6c29f');
        box(1, a + unit * 0.74, b, level + unit * 0.92, unit * 1.5, unit * 0.77, unit, '#567072', 0.785);
        box(0, a, b, level, unit * 0.81, unit * 2, unit * 0.8, '#e8d8b0');
        box(1, a, b, level + unit * 2, unit, unit * 1.6, unit, '#395854', 0.785);
        box(0, a, b, level + unit * 3.6, unit * 0.08, unit * 0.38, unit * 0.08, '#fac473');

        for (let i = 0; i < Math.min(9, read(4)); i++) {
          const u = a + (i - 4) * unit * 2.6,
            t = b - 8 * unit,
            base = elev(u, t);
          box(0, u, t, base, 2.3 * unit, unit, 1.4 * unit, '#9f513b');
          box(0, u, t, base + unit, 2.45 * unit, 0.22 * unit, 1.6 * unit, '#474950');
          box(0, u + unit * 0.7, t, base, unit * 0.34, unit * 3.5, unit * 0.34, '#833e29');
          if (read(5) > 0)
            for (let j = 0; j < 4; j++)
              box(
                2,
                u + unit * (0.7 + j * 0.4),
                t,
                base + unit * (3.5 + j * 0.63),
                unit * 0.86,
                unit * 0.88,
                unit * 0.8,
                '#aba59a',
              );
        }
        if (read(3) > 0) {
          const u = a - unit * 9,
            base = elev(u, b);
          box(0, u, b, base, unit * 2, unit * 2, unit * 2, '#624e39');
          box(1, u, b, base + unit * 2, unit * 2, unit * 2, unit * 2, '#3d3934', 0.78);
        }
        if (read(1) > 0)
          for (let i = 0; i < Math.min(32, read(1) * 6); i++) {
            const band = Math.floor(i / 4),
              lane = i % 4;
            const u = a + unit * (10 + lane * 3.4 + (band % 2) * 1.45),
              t = b + unit * (band * 2.8 - 6 + lane * 0.3);
            const angle = band % 2 ? 0.14 : -0.1;
            if (world.pickPoint(wrap(x + u), y + t) !== s.i) continue;
            box(
              0,
              u,
              t,
              elev(u, t),
              unit * 3.03,
              unit * 0.06,
              unit * 2.16,
              ['#b19553', '#8e954e', '#8e7542', '#999456', '#798641'][i % 5],
              angle,
            );
            for (let furrow = -5; furrow <= 5; furrow++)
              box(
                0,
                u + unit * furrow * 0.26,
                t - unit * furrow * 0.26 * angle,
                elev(u, t) + unit * 0.06,
                unit * 0.045,
                unit * 0.02,
                unit * 2.13,
                '#796439',
                angle,
              );
          }
      }
      // Stations on completed rail links only.
      const rails = world.ctx.store.get('atlasRails');
      if (rails)
        world.ctx.store.static.legs.forEach(({ from, to }, i) => {
          if (!(rails[i] > 0)) return;
          for (const j of [from, to]) {
            const s = world.states[j],
              u = wrap(s.x - x),
              t = s.y - y;
            if (Math.abs(u) > W / 2 + 0.1 || Math.abs(t) > H * 0.8 + 0.1) continue;
            const base = elev(u, t);
            box(0, u, t, base, unit * 4, unit * 0.4, unit * 1.5, '#7e6c5c');
            box(0, u, t + unit * 0.62, base + unit * 0.4, unit * 3, unit, unit, '#ac7158');
            box(1, u, t + unit * 0.62, base + unit * 1.4, unit * 3.4, unit * 0.6, unit * 1.3, '#434456', 0.785);
          }
        });
      // Stable tree clusters indexed by geographic cell, independent of the camera.
      const step = 0.055 * Math.max(1, 2 ** Math.ceil(Math.log2(1600 / scale)));
      for (let i = Math.floor((x - W / 2) / step); i <= (x + W / 2) / step; i++)
        for (let j = Math.floor((y - H * 0.8) / step); j <= (y + H * 0.8) / step; j++) {
          const rng = random(Math.imul(i, 3734731) ^ Math.imul(j, 95713));
          if (rng() > 0.72) continue;
          const a = i * step - x,
            b = j * step - y,
            s = world.states[world.pickPoint(wrap(x + a), y + b)];
          if (
            !s ||
            s.terrain === 'Steppe' ||
            Math.abs(y + b) > 69 ||
            Math.hypot(wrap(s.x - x - a), s.y - y - b) < 0.078
          )
            continue;
          const n = v.moving
            ? 3
            : Math.max(1, Math.min(s.terrain === 'Forest' ? 98 : 57, Math.floor((13500 * step * step) / (W * H))));
          for (let k = 0; k < n; k++) {
            const u = a + (rng() - 0.5) * step,
              t = b + (rng() - 0.5) * step,
              r = unit * (0.21 + rng() * 0.52);
            const localX = wrap(x + u - s.x),
              localY = y + t - s.y;
            if (
              localX > unit * 8 &&
              localX < unit * 29 &&
              localY > -unit * 12 &&
              localY < unit * 10 &&
              data?.[s.i * 7 + 1]
            )
              continue;
            if (world.pickPoint(wrap(x + u), y + t) < 0) continue;
            const base = elev(u, t);
            box(2, u + r * 0.3, t + r * 0.32, base, r * 0.95, r * 0.065, r * 0.9, '#425134');
            box(0, u, t, base, r * 0.19, r * 0.6, r * 0.19, '#56452e');
            box(
              k % 3 ? 3 : 2,
              u,
              t,
              base + r * 0.35,
              r,
              r * 1.55,
              r,
              ['#456335', '#608443', '#87994b', '#3f664c'][k % 4],
            );
          }
        }
    }
    for (const m of groups) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    renderer.render(scene, cam);
  }
  return {
    draw,
    dispose() {
      for (const m of [...groups, ground]) {
        m.dispose?.();
        m.material.dispose();
        m.geometry.dispose();
      }
      texture.dispose();
      renderer.dispose();
    },
  };
}
