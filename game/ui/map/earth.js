import { prepare, assets, paint, height, wrap, clamp, intersects } from './earth-paint.js';
const tau = 2 * Math.PI;
export function createAtlas(root, ctx) {
  root.classList.add('earth');
  root.innerHTML = `<style>
 #world .mp-view.earth{inset:calc(var(--topbar-h)*var(--ui,1)) calc((var(--outliner-w) + 8px)*var(--ui,1)) 0 calc(var(--nav-w)*var(--ui,1))}
 .mp-view.earth{overflow:hidden;touch-action:none;cursor:grab;isolation:isolate;user-select:none}
 .earth canvas,.earth-values{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
 .earth canvas.ink{pointer-events:auto}
 .earth-tools{position:absolute;top:12px;right:12px;display:flex;gap:3px;align-items:center;padding:4px;background:#172a34e8;border:1px solid #b69c62;border-radius:5px;box-shadow:0 3px 12px #20170955}
 .earth-tools button{font:600 14px Georgia;color:#faebc7;border:1px solid #be9d5c80;border-radius:3px;background:linear-gradient(#344957,#172731);min-width:31px;height:29px;cursor:pointer;padding:0 8px}
 .earth-tools button:hover{color:white;border-color:#f4d08a}
 .earth-tip{position:absolute;pointer-events:none;color:#fff0cb;background:#14262ef2;border:1px solid #bc9e69;box-shadow:0 4px 16px #0006;padding:7px 12px;border-radius:4px;max-width:300px;font:15px Georgia}
 </style><canvas class="ground"></canvas><canvas class="terrain"></canvas><canvas class="ink" aria-label="Earth. Drag to pan, scroll or pinch to zoom, select a state to inspect it."></canvas><div class="earth-values mp-labels"></div><div class="earth-tip" hidden></div><div class="earth-tools mp-ui"><button title="Zoom out">−</button><button title="Zoom in">+</button><button>World</button><button>Capital</button><button title="Toggle detailed terrain">3D</button><button title="Zoom to the selected town or your capital">Town</button></div>`;
  const [flat, gl, ink] = root.querySelectorAll('canvas'),
    g = ink.getContext('2d'),
    f = flat.getContext('2d');
  const tip = root.querySelector('.earth-tip'),
    values = root.querySelector('.earth-values');
  const world = prepare(ctx),
    tiles = new Map(),
    abort = new AbortController(),
    { signal } = abort;
  const test = document.createElement('canvas').getContext('2d');
  const index = new Map();
  for (const s of world.states)
    for (let i = Math.floor(s.west); i <= s.east; i++)
      for (let j = Math.floor(s.north); j <= s.south; j++) {
        const key = i * 200 + j;
        if (!index.has(key)) index.set(key, []);
        index.get(key).push(s);
      }
  world.pickPoint = (x, y) => {
    const list = index.get(Math.floor(x) * 200 + Math.floor(y));
    if (!list) return -1;
    for (const s of list) if (intersects(s, x, y, 0, 0) && test.isPointInPath(s.path, x, y, 'evenodd')) return s.i;
    return -1;
  };
  const sheet = (world.sheet = document.createElement('canvas')),
    p = sheet.getContext('2d');
  let settle = 0,
    motion = 0,
    offsetX = 0,
    offsetY = 0,
    extraw = 0,
    extrah = 0;
  const layers = [flat, gl, values];
  function resetPan() {
    offsetX = offsetY = 0;
    for (const layer of [...layers, ink]) {
      layer.style.transition = '';
      layer.style.transform = '';
    }
  }
  let lastTown = -1;
  let x = 0,
    y = -4,
    z = 1,
    goal = 1,
    w = 0,
    h = 0,
    fit = 1,
    scale = 1,
    tilt = 0,
    amplitude = 0,
    anchor,
    selected = -1,
    hover = -1,
    frame = 0,
    scene,
    details = true,
    suppress = false,
    lastLabel,
    overlayLabel;
  const point = (e) => {
    const b = root.getBoundingClientRect();
    return [e.clientX - b.left + extraw, e.clientY - b.top + extrah];
  };
  const project = (a, b) => [
    w / 2 + wrap(a - x) * scale,
    h / 2 + ((b - y) * Math.cos(tilt) - height(world, a, b) * amplitude * Math.sin(tilt)) * scale,
  ];
  function ground([u, v]) {
    const a = wrap(x + (u - w / 2) / scale);
    let b = y + (v - h / 2) / scale / Math.cos(tilt);
    for (let i = 0; i < 4 && tilt; i++)
      b = y + (v - h / 2) / scale / Math.cos(tilt) + height(world, a, b) * amplitude * Math.tan(tilt);
    return [a, b];
  }
  function schedule() {
    if (!frame && !signal.aborted) frame = requestAnimationFrame(render);
  }
  function refresh() {
    tiles.clear();
    schedule();
  }
  assets(world, refresh, signal);
  const buttons = root.querySelectorAll('button');
  import('./earth-scene.js')
    .then(({ sceneFor }) => {
      if (signal.aborted) return;
      scene = sceneFor(gl, world);
      schedule();
    })
    .catch(() => {
      buttons[4].textContent = '2D';
      buttons[4].disabled = true;
    });
  function resize() {
    const rw = root.clientWidth,
      rh = root.clientHeight;
    extraw = Math.ceil(rw * 0.105);
    extrah = Math.ceil(rh * 0.105);
    w = ink.width = flat.width = rw + extraw * 2;
    h = ink.height = flat.height = rh + extrah * 2;
    for (const layer of [...layers, ink])
      Object.assign(layer.style, { width: w + 'px', height: h + 'px', left: -extraw + 'px', top: -extrah + 'px' });
    fit = Math.max(1, Math.min(rw / 366, rh / 183));
    schedule();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(root);
  resize();
  function zoom(dir, at = [w / 2, h / 2]) {
    anchor = at;
    goal = clamp(goal * 2 ** dir, 1, 1024);
    tip.hidden = true;
    clearTimeout(settle);
    cancelAnimationFrame(motion);
    const ratio = clamp(goal / z, 0.77, 2.5);
    for (const layer of [...layers, ink]) {
      layer.style.transformOrigin = at[0] + 'px ' + at[1] + 'px';
      layer.style.transition = 'transform 115ms ease-out';
      layer.style.transform = 'scale(' + ratio + ')';
    }
    settle = setTimeout(schedule, 95);
    if (goal / z >= 2.5 || goal / z <= 0.4) schedule();
  }
  function center(s, zoom = 32) {
    clearTimeout(settle);
    tip.hidden = true;
    hover = -1;
    x = s?.x ?? 0;
    y = s?.y ?? -4;
    goal = z = s ? zoom : 1;
    anchor = null;
    schedule();
  }
  buttons[0].onclick = () => zoom(-0.65);
  buttons[1].onclick = () => zoom(0.65);
  buttons[2].onclick = () => center();
  buttons[3].onclick = () => center(world.states[ctx.store.static.capital[ctx.store.me]]);
  buttons[4].onclick = () => {
    details = !details;
    buttons[4].textContent = details ? '3D' : '2D';
    schedule();
  };
  buttons[5].onclick = () =>
    center(world.states[lastTown >= 0 ? lastTown : ctx.store.static.capital[ctx.store.me]], 720);
  const touches = new Map();
  function gesture() {
    const [a, b] = touches.values();
    if (!b) return [...a, 0];
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.hypot(a[0] - b[0], a[1] - b[1])];
  }
  const on = (event, handler) => ink.addEventListener(event, handler, { signal, passive: false });
  on('wheel', (e) => {
    e.preventDefault();
    zoom(-clamp(e.deltaY * (e.deltaMode ? 16 : 1) * 0.004, -1, 1), point(e));
  });
  on('pointerdown', (e) => {
    if (e.button !== 0 && e.button !== 1) return;
    suppress = touches.size > 0 || e.button === 1;
    touches.set(e.pointerId, point(e));
    ink.setPointerCapture(e.pointerId);
    ink.style.cursor = 'grabbing';
    tip.hidden = true;
  });
  on('pointermove', (e) => {
    if (!touches.has(e.pointerId)) {
      const a = point(e),
        s = world.pickPoint(...ground(a));
      if (hover !== s) {
        hover = s;
        if (z === goal) schedule();
      }
      tip.hidden = s < 0;
      if (s >= 0) {
        const state = world.states[s],
          data = world.reply?.states?.[s];
        tip.textContent = state.name + ' · ' + state.n.name + (data?.note ? ' · ' + data.note : '');
        tip.style.left = clamp(a[0] + 16 - extraw, 0, root.clientWidth - tip.offsetWidth - 8) + 'px';
        tip.style.top = clamp(a[1] + 20 - extrah, 0, root.clientHeight - tip.offsetHeight - 8) + 'px';
        if (data?.explain) ink.dataset.explain = data.explain;
        else delete ink.dataset.explain;
      }
      return;
    }
    const before = gesture(),
      a = point(e);
    if (!suppress && Math.hypot(a[0] - before[0], a[1] - before[1]) < 4) return;
    suppress = true;
    touches.set(e.pointerId, a);
    const after = gesture();
    x = wrap(x - (after[0] - before[0]) / scale);
    y -= (after[1] - before[1]) / scale / Math.cos(tilt);
    if (before[2] && after[2]) zoom(Math.log2(after[2] / before[2]), after);
    offsetX += after[0] - before[0];
    offsetY += after[1] - before[1];
    if (!frame && Math.abs(offsetX) < extraw && Math.abs(offsetY) < extrah && z === goal) {
      cancelAnimationFrame(motion);
      for (const layer of [...layers, ink])
        layer.style.transform = 'translate3d(' + offsetX + 'px,' + offsetY + 'px,0)';
    } else schedule();
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'])
    on(event, (e) => {
      touches.delete(e.pointerId);
      if (!touches.size) {
        ink.style.cursor = 'grab';
        if (suppress || offsetX || offsetY) schedule();
      }
    });
  on('pointerleave', () => {
    hover = -1;
    tip.hidden = true;
    schedule();
  });
  function render() {
    clearTimeout(settle);
    frame = 0;
    if (!w || !h) return;
    resetPan();
    const old = anchor && ground(anchor);
    z = goal;
    scale = fit * z;
    const physical = scene && details && world.mode === 'political' && scale > 36;
    const moving = touches.size > 0;
    const blend = clamp(Math.log2(scale / 26) / 1.7, 0, 1);
    if (physical && !flat.hidden) {
      gl.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 260 });
    }
    tilt = physical ? (Math.PI / 4) * clamp(Math.log2(scale / 48) / 4, 0, 1) : 0;
    amplitude = physical ? Math.min(0.55, 110 / scale) : 0;
    if (old) {
      x = wrap(old[0] - (anchor[0] - w / 2) / scale);
      y =
        old[1] - (anchor[1] - h / 2) / scale / Math.cos(tilt) - height(world, ...old) * amplitude * Math.tan(tilt);
    }
    if (z === goal) anchor = null;
    y = clamp(y, -84, 84);
    gl.hidden = !physical;
    flat.hidden = !!physical;
    const H = physical ? Math.ceil(h * 1.6) : h;
    if (sheet.width !== w || sheet.height !== H) {
      sheet.width = w;
      sheet.height = H;
    }
    p.fillStyle = '#68412a';
    p.fillRect(0, 0, w, H);
    if (z < 2 || Math.abs(y) + H / 2 / scale > 85)
      for (let row = 0; row < H; row += 2) {
        p.fillStyle = 'rgba(255,180,92,' + (0.075 + 0.07 * Math.sin(row * 0.41 + Math.sin(row * 0.05))) + ')';
        p.fillRect(0, row, w, 1);
      }
    const n = 2 ** Math.max(1, Math.round(Math.log2((360 * scale) / 512))),
      size = 360 / n;
    const u0 = (x + 180 - w / 2 / scale) / size,
      v0 = (y + 90 - H / 2 / scale) / size;
    p.save();
    p.beginPath();
    p.rect(z === 1 ? w / 2 - 180 * scale : 0, H / 2 + (-85 - y) * scale, z === 1 ? 360 * scale : w, 170 * scale);
    p.clip();
    for (let i = Math.floor(u0); i < u0 + w / scale / size; i++)
      for (let j = Math.max(0, Math.floor(v0)); j < Math.min(n / 2, v0 + H / scale / size); j++) {
        const k = ((i % n) + n) % n,
          id = [n, k, j].join('/');
        let tile = tiles.get(id);
        if (!tile) tile = paint(world, k * size - 180, j * size - 90, size, 512);
        tiles.delete(id);
        tiles.set(id, tile);
        while (tiles.size > 162) tiles.delete(tiles.keys().next().value);
        const a = Math.round((i - u0) * size * scale),
          b = Math.round((j - v0) * size * scale);
        const width = Math.round((i + 1 - u0) * size * scale) - a,
          th = Math.round((j + 1 - v0) * size * scale) - b;
        p.drawImage(tile, a, b, width, th);
        if (blend > 0 && blend < 1 && world.mode === 'political') {
          const other = id + '-fade';
          if (!tiles.has(other)) tiles.set(other, paint(world, k * size - 180, j * size - 90, size, 512, n < 45));
          p.globalAlpha = n < 45 ? blend : 1 - blend;
          p.drawImage(tiles.get(other), a, b, width, th);
          p.globalAlpha = 1;
        }
      }
    p.restore();
    if (z === 1) {
      const dx = (w - scale * 360) / 2,
        dy = H / 2 + (-85 - y) * scale;
      p.lineWidth = 5;
      p.strokeStyle = '#cbb689';
      p.strokeRect(dx, dy, 360 * scale, 170 * scale);
      p.lineWidth = 1;
      p.strokeStyle = '#513e24';
      p.strokeRect(dx + 3, dy + 3, 360 * scale - 6, 170 * scale - 6);
      for (let i = 0; i < 360; i += 2) p.fillRect(dx + i * scale, dy + 3, 0.7, i % 10 ? 3 : 6);
    }
    p.save();
    p.translate(w / 2, H / 2);
    p.scale(scale, scale);
    p.translate(-x, -y);
    drawRoutes();
    for (const s of [hover, selected]) {
      if (s < 0 || !world.states[s]) continue;
      p.strokeStyle = s === selected ? '#ffd978' : '#ffffe9';
      p.lineWidth = 2.4 / scale;
      p.shadowColor = p.strokeStyle;
      p.shadowBlur = 7;
      for (const dx of [-360, 0, 360]) {
        p.save();
        p.translate(dx, 0);
        p.stroke(world.states[s].path);
        p.restore();
      }
    }
    p.restore();
    if (physical) scene.draw({ x, y, w, h, scale, tilt, amplitude, moving });
    else f.drawImage(sheet, 0, 0);
    drawLabels();
    cancelAnimationFrame(motion);
    if (
      !moving &&
      scale > 40 &&
      world.mode === 'political' &&
      details &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      let then = performance.now();
      function animate(now) {
        if (now - then > 90) {
          then = now;
          drawLabels();
        }
        motion = requestAnimationFrame(animate);
      }
      motion = requestAnimationFrame(animate);
    }
  }
  function drawRoutes() {
    const rails = ctx.store.get('atlasRails'),
      mode = world.mode;
    function line(a, b, col, width, dash = []) {
      if (!a || !b || Math.abs(b.x - a.x) > 180) return;
      p.strokeStyle = col;
      p.lineWidth = width / scale;
      p.setLineDash(dash.map((v) => v / scale));
      p.beginPath();
      p.moveTo(a.x, a.y);
      p.lineTo(b.x, b.y);
      p.stroke();
      p.setLineDash([]);
    }
    if (mode === 'flows') {
      for (const r of world.reply?.arrows ?? [])
        line(world.states[r.src], world.states[r.dst] ?? { x: 180, y: 0 }, '#de973c', 2, [6, 3]);
    } else if (world.reply?.legs && ['freight', 'railways', 'bottlenecks'].includes(mode)) {
      for (const l of world.reply.legs)
        line(
          world.states[l.from],
          world.states[l.to],
          l.closed ? '#ce432f' : '#e5d0a3',
          1 + Math.min(6, l.rail || l.used || 0),
        );
    } else if (scale > 48) {
      ctx.store.static.legs.forEach(({ from, to }, i) => {
        const a = world.states[from],
          b = world.states[to];
        if (
          Math.min(a.x, b.x) > x + w / scale ||
          Math.max(a.x, b.x) < x - w / scale ||
          Math.min(a.y, b.y) > y + h / scale ||
          Math.max(a.y, b.y) < y - h / scale
        )
          return;
        if (rails?.[i] > 0) {
          line(a, b, '#332821', 5);
          line(a, b, '#bba993', 3, [2, 3]);
        } else {
          if (Math.abs(a.x - b.x) > 180) return;
          const width = clamp(scale * 0.004, 1, 6);
          p.beginPath();
          p.moveTo(a.x, a.y);
          const dx = b.x - a.x,
            dy = b.y - a.y,
            d = Math.hypot(dx, dy);
          const segments = clamp(Math.floor(d * 10), 8, 120);
          for (let j = 1; j <= segments; j++) {
            const t = j / segments,
              m = 0.033 * Math.sin(t * Math.PI * 4) * Math.sin(t * Math.PI);
            p.lineTo(a.x + dx * t + dy * m, a.y + dy * t - dx * m);
          }
          p.lineWidth = (width + 1) / scale;
          p.strokeStyle = '#59402f69';
          p.stroke();
          p.lineWidth = width / scale;
          p.strokeStyle = '#d3b590c4';
          p.stroke();
        }
      });
    }
  }

  function drawLabels() {
    g.clearRect(0, 0, w, h);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const used = [],
      labels = [];
    const fontScale = clamp(root.clientHeight / 960, 1, 2);
    if (scale > 40 && world.mode === 'political') {
      const time = performance.now() / 1000,
        rails = ctx.store.get('atlasRails');
      if (scale < 330) {
        for (let i = 0; i < 14; i++) {
          const a = ((i * 731 + time * 5) % (w + 380)) - 190,
            b = h * (0.5 + 0.5 * Math.sin(i * 7));
          const cloud = g.createRadialGradient(a, b, 1, a, b, 155);
          cloud.addColorStop(0, '#ffffff2e');
          cloud.addColorStop(1, '#ffffff00');
          g.save();
          g.translate(a, b);
          g.scale(1, 0.23);
          g.translate(-a, -b);
          g.fillStyle = cloud;
          g.fillRect(a - 155, b - 155, 310, 310);
          g.restore();
        }
      }
      for (const s of world.states) {
        if (!s.dock || !(ctx.store.get('atlasPorts', s.i) > 0)) continue;
        const [u, v] = project(...s.dock);
        if (u < 0 || u > w || v < 0 || v > h) continue;
        const drift = 12 * Math.sin(time * 0.4 + s.i);
        g.save();
        g.translate(u + drift, v);
        g.fillStyle = '#512e1b';
        g.fillRect(-8, 0, 16, 4);
        g.fillRect(0, -14, 1, 15);
        g.fillStyle = '#f1deb3';
        g.beginPath();
        g.moveTo(1, -14);
        g.lineTo(8, -2);
        g.lineTo(1, -2);
        g.fill();
        g.restore();
      }
      if (rails)
        ctx.store.static.legs.forEach(({ from, to }, i) => {
          if (!(rails[i] > 0)) return;
          const a = world.states[from],
            b = world.states[to],
            t = (time * 0.035 + i * 0.135) % 1;
          const [u, v] = project(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
          if (u < 0 || u > w || v < 0 || v > h) return;
          g.save();
          g.translate(u, v);
          g.rotate(Math.atan2((b.y - a.y) * Math.cos(tilt), b.x - a.x));
          for (let j = 0; j < 4; j++) {
            g.fillStyle = j ? '#854331' : '#211d1a';
            g.fillRect(-j * 11, -3, 9, 6);
          }
          g.restore();
        });
    }
    function place(u, v, width, height) {
      if (
        u < 0 ||
        u > w ||
        v < 0 ||
        v > h ||
        used.some(
          ([a, b, c, d]) => Math.abs(a - u) < (width + c) / 2 + 5 && Math.abs(b - v) < (height + d) / 2 + 3,
        )
      )
        return false;
      used.push([u, v, width, height]);
      return true;
    }
    if (world.mode === 'political' && scale < 45) {
      for (const n of world.nations) {
        const [u, v] = project(n.x, n.y),
          name = n.name.replace('United States of America', 'United States');
        const size = clamp((n.width * scale) / (name.length * 0.62), 0, Math.min(52, 28 + z * 2) * fontScale);
        if (size < 9) continue;
        g.font = size + 'px Georgia';
        const width = g.measureText(name).width;
        if (!place(u, v, width, size)) continue;
        g.fillStyle = '#2e221be6';
        g.strokeStyle = '#fff1ce70';
        g.lineWidth = 2;
        let left = -width / 2;
        for (const ch of name) {
          const advance = g.measureText(ch).width,
            t = (left + advance / 2) / width;
          g.save();
          g.translate(u + t * width, v + width * 0.15 * t * t);
          g.rotate(0.3 * t);
          g.strokeText(ch, 0, 0);
          g.fillText(ch, 0, 0);
          g.restore();
          left += advance;
        }
      }
      for (const [a, b, name] of [
        [-140, 5, 'PACIFIC'],
        [-39, 1, 'ATLANTIC'],
        [76, 28, 'INDIAN OCEAN'],
        [162, -13, 'PACIFIC'],
      ]) {
        const [u, v] = project(a, b);
        g.font = 'italic 17px Georgia';
        g.fillStyle = '#59614c99';
        if (place(u, v, 125, 20)) g.fillText(name.split('').join(' '), u, v);
      }
      const [shipX, shipY] = project(-31, 24);
      if (place(shipX, shipY, 62, 48)) {
        g.save();
        g.translate(shipX, shipY);
        g.strokeStyle = '#826441b3';
        g.fillStyle = '#86613b85';
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(-27, 4);
        g.lineTo(25, 4);
        g.lineTo(15, 12);
        g.lineTo(-18, 12);
        g.closePath();
        g.fill();
        for (const [u, v] of [
          [-14, -19],
          [0, -28],
          [13, -17],
        ]) {
          g.beginPath();
          g.moveTo(u, 6);
          g.lineTo(u, v);
          g.lineTo(u + 10, v + 3);
          g.lineTo(u, v + 4);
          g.stroke();
          g.fillStyle = '#e5d2a4';
          g.beginPath();
          g.moveTo(u, v + 5);
          g.quadraticCurveTo(u + 11, v * 0.5, u + 6, 2);
          g.lineTo(u - 8, 2);
          g.closePath();
          g.fill();
          g.stroke();
        }
        for (let i = 0; i < 3; i++) {
          g.beginPath();
          g.moveTo(-28 + i * 6, 14 + i * 3);
          g.lineTo(28 - i * 6, 14 + i * 3);
          g.stroke();
        }
        g.restore();
      }
      const [a, b] = project(-126, 28);
      if (place(a, b, 92, 92)) {
        g.save();
        g.translate(a, b);
        g.strokeStyle = '#766342b5';
        g.lineWidth = 1;
        for (const r of [30, 35, 37]) {
          g.beginPath();
          g.arc(0, 0, r, 0, tau);
          g.stroke();
        }
        for (let i = 0; i < 16; i++) {
          g.rotate(tau / 16);
          g.beginPath();
          g.moveTo(-4, 0);
          g.lineTo(0, i % 4 ? 22 : 42);
          g.lineTo(4, 0);
          g.fillStyle = i % 2 ? '#7f624b' : '#c5a761';
          g.fill();
          g.stroke();
        }
        g.fillStyle = '#493d2f';
        g.font = '13px Georgia';
        g.fillText('N', 0, -49);
        g.restore();
      }
    }
    for (const s of world.states) {
      const [a, b] = project(s.x, s.y);
      if (a < 0 || b < 0 || a > w || b > h) continue;
      if (world.mode !== 'political') {
        if (place(a, b, 100, 26)) {
          const html = overlayLabel(world.reply?.states?.[s.i] ?? { band: 'none' }, world.reply, {
            zoom: z,
            name: z >= 7 ? s.name : '',
          });
          labels.push(
            '<span class="mp-lb" style="left:' +
              Math.round(a) +
              'px;top:' +
              Math.round(b) +
              'px">' +
              html +
              '</span>',
          );
        }
        continue;
      }
      if (scale < 32 || (!s.capital && scale < 58)) continue;
      const name = scale > 240 ? s.town || s.name : s.name;
      g.font = (s.capital ? 'bold ' : '') + 14 * fontScale + 'px Georgia';
      const width = g.measureText(name).width + 14;
      const v = b - Math.min(110 * fontScale, 15 * fontScale + scale * 0.032);
      if (!place(a, v, width, 22 * fontScale)) continue;
      if (scale < 400) {
        g.beginPath();
        g.arc(a, b, s.capital ? 4 : 2.3, 0, tau);
        g.fillStyle = '#f7d789';
        g.fill();
        g.strokeStyle = '#433628';
        g.stroke();
      }
      g.fillStyle = '#182735cf';
      g.beginPath();
      g.roundRect(a - width / 2, v - 10 * fontScale, width, 20 * fontScale, 4);
      g.fill();
      g.fillStyle = '#fff2cc';
      g.fillText(name, a, v);
    }
    const html = labels.join('');
    if (html !== lastLabel) {
      values.innerHTML = html;
      lastLabel = html;
    }
  }
  return {
    zoom,
    select(s) {
      selected = s;
      if (s >= 0) lastTown = s;
      schedule();
    },
    pick(e) {
      return e.target === ink && (!suppress || e.type === 'contextmenu')
        ? world.pickPoint(...ground(point(e)))
        : -1;
    },
    update(mode, reply, label) {
      overlayLabel = label;
      if (mode !== world.mode || (mode !== 'political' && reply !== world.reply)) tiles.clear();
      world.mode = mode;
      world.reply = reply;
      schedule();
    },
    dispose() {
      abort.abort();
      clearTimeout(settle);
      cancelAnimationFrame(motion);
      ro.disconnect();
      cancelAnimationFrame(frame);
      scene?.dispose();
      tiles.clear();
      for (const k of ['land', 'relief', 'wash']) world[k]?.close();
    },
  };
}
