import { prepare, assets, streamRelief, paint, height, wrap, clamp, intersects } from './earth-paint.js';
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
 .earth-tools button[hidden]{display:none!important}
 .earth-tools button:hover{color:white;border-color:#f4d08a}
 .earth-tip{position:absolute;pointer-events:none;color:#fff0cb;background:#14262ef2;border:1px solid #bc9e69;box-shadow:0 4px 16px #0006;padding:7px 12px;border-radius:4px;max-width:300px;font:15px Georgia}
 </style><canvas class="ground"></canvas><canvas class="terrain"></canvas><canvas class="ink" aria-label="Earth. Drag to pan, scroll or pinch to zoom, select a state to inspect it."></canvas><div class="earth-values mp-labels"></div><div class="earth-tip" hidden></div><div class="earth-tools mp-ui"><button title="Zoom out">−</button><button title="Zoom in">+</button><button>World</button><button>Capital</button><button title="Toggle detailed terrain">3D</button><button title="Zoom to the selected town or your capital">Town</button><button hidden title="Inspect the Indianapolis street prototype">Street</button></div>`;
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
    for (const s of list)
      if (intersects(s, x, y, 0, 0) && test.isPointInPath(s.path, x, y, 'evenodd')) return s.i;
    return -1;
  };
  const sheet = (world.sheet = document.createElement('canvas'));
  const terrain = (world.terrain = document.createElement('canvas'));
  let p = sheet.getContext('2d');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let motion = 0,
    flight,
    previous = 0,
    cache,
    revision = 0;
  const layers = [flat, gl, values];
  gl.hidden = true;
  gl.style.filter = 'saturate(1.12)';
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
    return [e.clientX - b.left, e.clientY - b.top];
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
  let epoch = 0,
    dirtyTimer,
    raster,
    ready = false,
    busy = false;
  const requests = new Map();
  function pump() {
    if (!ready || busy || !requests.size) return;
    let request;
    for (const job of requests.values()) if (!request || job.priority < request.priority) request = job;
    requests.delete(request.id);
    busy = true;
    raster.postMessage(request);
  }
  function remember(id, tile) {
    tiles.get(id)?.close?.();
    tiles.set(id, tile);
    while (tiles.size > 280) {
      const first = tiles.keys().next().value;
      tiles.get(first).close?.();
      tiles.delete(first);
    }
  }
  function invalidate() {
    requests.clear();
    epoch++;
    for (const t of tiles.values()) t.close?.();
    tiles.clear();
  }
  if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
    try {
      raster = new Worker(new URL('./earth-paint.js?raster', import.meta.url), { type: 'module' });
      raster.onmessage = ({ data }) => {
        if (data.ready) {
          ready = true;
          schedule();
        } else if (data.page) {
          const pages = (world.pages ??= new Map());
          for (const key of pages.keys()) if (!data.keys.includes(key)) pages.delete(key);
          pages.set(data.key, data.page);
          invalidateDetail();
        } else if (data.base) {
          if (world.mode === 'political' && !tiles.has(data.id)) remember(data.id, data.tile);
          else data.tile.close();
        } else {
          busy = false;
          if (data.epoch === epoch) {
            requests.delete(data.id);
            remember(data.id, data.tile);
            if (!requests.size && !dirtyTimer)
              dirtyTimer = setTimeout(() => {
                dirtyTimer = 0;
                cache = null;
                schedule();
              }, 16);
          } else data.tile.close();
        }
        pump();
      };
      raster.onerror = () => {
        ready = false;
        world.pages = null;
        raster.terminate();
        raster = null;
        invalidate();
        cache = null;
        schedule();
      };
      raster.postMessage({
        tables: { states: { rows: ctx.tables.states.rows }, nations: { rows: ctx.tables.nations.rows } },
        store: { static: { stateNation: ctx.store.static.stateNation } },
      });
    } catch {
      raster?.terminate();
      raster = null;
    }
  }
  let lastRegion = '';
  function requestRelief() {
    const width = (w * 1.4) / scale,
      height = (h * 1.8 + 180) / scale;
    if (!ready) {
      if (!raster) streamRelief(world, x, y, width, height, signal, invalidateDetail);
      return;
    }
    if (width > 50 || height > 50) return;
    const box = [
      Math.floor((x - width / 2) / 22.5),
      Math.floor((x + width / 2) / 22.5),
      Math.floor((y + 85 - height / 2) / 21.25),
      Math.floor((y + 85 + height / 2) / 21.25),
    ].join('/');
    if (lastRegion === box) return;
    lastRegion = box;
    raster.postMessage({ region: [x, y, width, height] });
  }
  function refresh() {
    revision++;
    invalidate();
    schedule();
  }
  function invalidateDetail() {
    for (const [key, tile] of tiles)
      if (key.endsWith('/true') && +key.split('/')[0] > 4) {
        tile.close?.();
        tiles.delete(key);
      }
    requests.clear();
    epoch++;
    revision++;
    schedule();
  }
  assets(world, refresh, signal);
  const buttons = root.querySelectorAll('button');
  import('./earth-scene.js')
    .then(({ sceneFor }) => {
      if (signal.aborted) return;
      scene = sceneFor(gl, world, schedule, signal);
      schedule();
    })
    .catch(() => {
      buttons[4].textContent = '2D';
      buttons[4].disabled = true;
    });
  function resize() {
    const rw = root.clientWidth,
      rh = root.clientHeight;
    cache = null;
    w = ink.width = flat.width = rw;
    h = ink.height = flat.height = rh;
    for (const layer of [...layers, ink]) Object.assign(layer.style, { width: w + 'px', height: h + 'px' });
    fit = Math.max(1, Math.min(rw / 366, rh / 183));
    schedule();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(root);
  resize();
  function zoom(dir, at = [w / 2, h / 2]) {
    anchor = at;
    goal = clamp(goal * 2 ** dir, 1, world.states[lastTown]?.town === 'Indianapolis' ? 16384 : 4096);
    tip.hidden = true;
    flight = null;
    hover = -1;
    schedule();
  }
  function center(s, target = 32) {
    tip.hidden = true;
    hover = -1;
    anchor = null;
    goal = s ? target : 1;
    const destX = s?.x ?? 0,
      destY = s?.y ?? -4;
    flight = {
      x: destX,
      y: destY,
      dx: wrap(destX - x),
      dy: destY - y,
      start: performance.now(),
      from: z,
      duration: clamp(300 + Math.abs(Math.log2(goal / z)) * 65, 320, 1120),
    };
    previous = 0;
    schedule();
  }
  buttons[0].onclick = () => zoom(-0.65);
  buttons[1].onclick = () => zoom(0.65);
  buttons[2].onclick = () => center();
  buttons[3].onclick = () => center(world.states[ctx.store.static.capital[ctx.store.me]]);
  buttons[4].onclick = () => {
    details = !details;
    buttons[6].hidden = world.states[lastTown]?.town !== 'Indianapolis' || !scene || !details;
    buttons[4].textContent = details ? '3D' : '2D';
    schedule();
  };
  buttons[5].onclick = () => {
    const town = world.states[lastTown >= 0 ? lastTown : ctx.store.static.capital[ctx.store.me]];
    center(town, town?.town === 'Indianapolis' ? Math.min(4096, w / (0.214 * fit)) : 720);
  };
  buttons[6].onclick = () => {
    const s = world.states[lastTown];
    if (s?.town !== 'Indianapolis') return;
    // Front row just southwest of the courthouse, in the rotated street grid.
    center({ x: s.x - 0.019, y: s.y + 0.0189 }, Math.min(16384, w / (fit * 0.028)));
  };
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
    flight = anchor = null;
    goal = z;
    suppress = touches.size > 0 || e.button === 1;
    touches.set(e.pointerId, point(e));
    ink.setPointerCapture(e.pointerId);
    ink.style.cursor = 'grabbing';
    tip.hidden = true;
  });
  on('pointermove', (e) => {
    if (!touches.has(e.pointerId)) {
      if (flight || z !== goal) return;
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
        tip.style.left = clamp(a[0] + 16, 0, root.clientWidth - tip.offsetWidth - 8) + 'px';
        tip.style.top = clamp(a[1] + 20, 0, root.clientHeight - tip.offsetHeight - 8) + 'px';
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
    schedule();
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'])
    on(event, (e) => {
      if (!touches.delete(e.pointerId)) return;
      if (!touches.size) {
        ink.style.cursor = 'grab';
        if (suppress) schedule();
      }
    });
  on('pointerleave', () => {
    hover = -1;
    tip.hidden = true;
    schedule();
  });
  // The benchmark installs this observer before navigation. Never retain frames in the game.
  const observe = globalThis.__earthFrameObserver;
  function render(now) {
    const started = observe && performance.now();
    const focus = observe && anchor;
    frame = 0;
    if (!w || !h) return;
    const old = anchor && ground(anchor);
    const dt = previous ? clamp(now - previous, 1, 48) : 16;
    if (flight) {
      // Interpolate the visible geographic span. This keeps the target on
      // screen during a long dive, even if a frame takes longer than expected.
      const progress = reduced.matches ? 1 : clamp((now - flight.start) / flight.duration, 0, 1);
      const t = progress * progress * (3 - 2 * progress);
      const ratio = flight.from / goal;
      z = flight.from * ratio ** -t;
      const remaining = Math.abs(1 - ratio) < 1e-6 ? 1 - t : (flight.from / z - ratio) / (1 - ratio);
      x = wrap(flight.x - flight.dx * remaining);
      y = flight.y - flight.dy * remaining;
      if (progress === 1) {
        x = flight.x;
        y = flight.y;
        z = goal;
        flight = null;
      }
    } else {
      const t = reduced.matches ? 1 : 1 - Math.exp(-dt / 76);
      const dz = Math.log2(goal / z);
      z = Math.abs(dz) < 0.001 || t === 1 ? goal : z * 2 ** (dz * t);
    }
    scale = fit * z;
    const physical = scene && details && world.mode === 'political';
    const blend = clamp(Math.log2(scale / 26) / 1.7, 0, 1);
    const pitch = clamp(Math.log2(scale / 48) / 4, 0, 1);
    tilt = physical ? (Math.PI / 4) * pitch * pitch * (3 - 2 * pitch) : 0;
    amplitude = physical ? blend * Math.min(0.55, 110 / scale) : 0;
    if (old) {
      x = wrap(old[0] - (anchor[0] - w / 2) / scale);
      y =
        old[1] -
        (anchor[1] - h / 2) / scale / Math.cos(tilt) -
        height(world, ...old) * amplitude * Math.tan(tilt);
    }
    if (z === goal) anchor = null;
    const edge = 85 - Math.min(80 / z, h / (2 * scale * Math.cos(tilt)));
    y = clamp(y, -edge, edge);
    const animating = z !== goal || !!flight;
    previous = animating ? now : 0;
    if (animating) schedule();
    const moving = animating || touches.size > 0;
    if (physical && scale > 44 && !flight) requestRelief();
    const dual = physical && blend > 0 && blend < 1;
    const key = [
      revision,
      world.mode,
      hover,
      selected,
      dual ? 'transition' : blend,
      z === 1,
      x === 0 && z === 1,
    ].join('/');
    // Keep a geographic collar around the camera. Panning inside it only moves the GPU mesh.
    const reuse =
      physical &&
      cache &&
      cache.key === key &&
      Math.abs(wrap(x - cache.x)) + w / (2 * scale) <= cache.width / 2 &&
      Math.abs(y - cache.y) + h / (2 * scale * Math.cos(tilt)) + amplitude * Math.tan(tilt) <=
        cache.height / 2 &&
      z > 4096 === cache.streetZoom &&
      [200, 650, 850, 1700, 5000].every((limit) => scale > limit === cache.scale > limit) &&
      scale / cache.scale < (animating ? 1.75 : 1.08) &&
      cache.scale / scale < 1.4;
    if (!reuse) {
      const width = physical ? Math.ceil(w * 1.18) : w;
      const H = physical ? Math.ceil(h * 1.58 + 156) : h;
      cache = { x, y, key, width: width / scale, height: H / scale, scale, dual, streetZoom: z > 4096 };
      requests.clear();
      // At street zoom the meadow shader supplies the fine grain. Upload only
      // the broad ground colors when the camera crosses the cached area.
      const limit = cache.streetZoom ? 768 : 2400;
      const ratio = physical ? Math.min(1, limit / width, limit / H) : 1;
      compose(sheet, width, H, dual ? 0 : blend, ratio);
      if (dual) compose(terrain, width, H, 1, ratio);
      pump();
    }
    const prepared = observe && performance.now();
    if (physical) scene.draw({ x, y, w, h, scale, tilt, amplitude, cache, blend });
    else f.drawImage(sheet, 0, 0);
    gl.hidden = !physical;
    flat.hidden = !!physical;
    drawLabels();
    if (observe) {
      const projected = old && project(...old);
      observe({
        now,
        started,
        prepared,
        finished: performance.now(),
        x,
        y,
        z,
        scale,
        tilt,
        goal,
        reused: Boolean(reuse),
        physical: Boolean(physical),
        pending: requests.size,
        drift: projected ? Math.hypot(projected[0] - focus[0], projected[1] - focus[1]) : null,
      });
    }
    clearTimeout(motion);
    if (!moving && scale > 40 && physical && !reduced.matches) {
      const animate = () => {
        drawLabels();
        motion = setTimeout(animate, 50);
      };
      motion = setTimeout(animate, 50);
    }
  }
  function compose(target, w, H, blend, ratio) {
    const tw = Math.round(w * ratio),
      th = Math.round(H * ratio);
    if (target.width !== tw || target.height !== th) {
      target.width = tw;
      target.height = th;
    }
    p = target.getContext('2d');
    p.setTransform(tw / w, 0, 0, th / H, 0, 0);
    p.fillStyle = '#68412a';
    p.fillRect(0, 0, w, H);
    if (z < 2 || Math.abs(y) + H / 2 / scale > 85)
      for (let row = 0; row < H; row += 2) {
        p.fillStyle = 'rgba(255,180,92,' + (0.075 + 0.07 * Math.sin(row * 0.41 + Math.sin(row * 0.05))) + ')';
        p.fillRect(0, row, w, 1);
      }
    const n = 2 ** Math.max(1, Math.round(Math.log2((360 * scale * ratio) / 512))),
      size = 360 / n;
    const u0 = (x + 180 - w / 2 / scale) / size,
      v0 = (y + 90 - H / 2 / scale) / size;
    p.save();
    p.beginPath();
    p.rect(
      z === 1 && x === 0 ? w / 2 - 180 * scale : 0,
      H / 2 + (-85 - y) * scale,
      z === 1 && x === 0 ? 360 * scale : w,
      170 * scale,
    );
    p.clip();
    for (let i = Math.floor(u0); i < u0 + w / scale / size; i++)
      for (let j = Math.max(0, Math.floor(v0)); j < Math.min(n / 2, v0 + H / scale / size); j++) {
        const k = ((i % n) + n) % n;
        const a = Math.round((i - u0) * size * scale),
          b = Math.round((j - v0) * size * scale);
        const width = Math.round((i + 1 - u0) * size * scale) - a,
          th = Math.round((j + 1 - v0) * size * scale) - b;
        // Keep the closest available ancestor visible until its child is ready.
        function layer(close, opacity) {
          if (opacity <= 0) return;
          const id = [n, k, j, close].join('/');
          let factor = 1,
            tile = tiles.get(id);
          if (!tile && ready && n > 4 && world.mode === 'political') {
            const priority = Math.hypot(a + width / 2 - w / 2, b + th / 2 - H / 2);
            requests.set(id, { id, n, i: k, j, close, epoch, priority });
            while (!tile && n / factor > 4) {
              factor *= 2;
              tile = tiles.get([n / factor, Math.floor(k / factor), Math.floor(j / factor), close].join('/'));
            }
          }
          if (!tile) {
            const i = Math.floor(k / factor),
              row = Math.floor(j / factor),
              span = size * factor;
            tile = paint(world, i * span - 180, row * span - 90, span, 512, close);
            remember([n / factor, i, row, close].join('/'), tile);
          }
          if (factor === 1) {
            // Keep the current viewport in the cache while neighbouring jobs complete.
            tiles.delete(id);
            tiles.set(id, tile);
          }
          const crop = 512 / factor;
          p.globalAlpha = opacity;
          p.drawImage(tile, (k % factor) * crop, (j % factor) * crop, crop, crop, a, b, width, th);
        }
        if (world.mode !== 'political') layer(false, 1);
        else {
          if (blend < 1) layer(false, 1);
          layer(true, blend);
        }
      }
    p.restore();
    if (z === 1 && x === 0) {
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
    drawRoutes(w, H);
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
  }
  function drawRoutes(w, h) {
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

  // Rasterize the curved lettering once per country. Reuse it across pans and
  // nearby scales instead of submitting a stroke and a fill for each glyph.
  const lettering = new Map();
  function countryName(name, size) {
    const existing = lettering.get(name);
    if (existing && size <= existing.size && size >= existing.size * 0.45) return existing;
    const px = Math.ceil(size * 1.28);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const font = px + 'px Georgia';
    ctx.font = font;
    const advances = Array.from(name, (ch) => ctx.measureText(ch).width);
    const width = advances.reduce((sum, n) => sum + n, 0);
    const baseline = Math.ceil(px * 0.87);
    canvas.width = Math.ceil(width + px);
    canvas.height = Math.ceil(baseline * 2 + width * 0.04);
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#2e221be6';
    ctx.strokeStyle = '#fff1ce70';
    ctx.lineWidth = (2 * px) / size;
    let left = -width / 2;
    Array.from(name).forEach((ch, i) => {
      const advance = advances[i],
        t = (left + advance / 2) / width;
      ctx.setTransform(1, 0, 0, 1, canvas.width / 2 + t * width, baseline + width * 0.15 * t * t);
      ctx.rotate(0.3 * t);
      ctx.strokeText(ch, 0, 0);
      ctx.fillText(ch, 0, 0);
      left += advance;
    });
    const stamp = { canvas, width, baseline, size: px };
    lettering.set(name, stamp);
    return stamp;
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
        const stamp = countryName(name, size);
        const ratio = size / stamp.size;
        if (!place(u, v, stamp.width * ratio, size)) continue;
        g.globalAlpha = clamp((45 - scale) / 15, 0, 1) * clamp((size - 9) / 3, 0, 1);
        const sw = stamp.canvas.width * ratio,
          sh = stamp.canvas.height * ratio;
        g.drawImage(stamp.canvas, u - sw / 2, v - stamp.baseline * ratio, sw, sh);
      }
      g.globalAlpha = 1;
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
      const v =
        b -
        (s.town === 'Indianapolis' && scale > 1800
          ? 18 * fontScale + 0.036 * scale
          : Math.min(110 * fontScale, 15 * fontScale + scale * 0.032));
      if (!place(a, v, width, 22 * fontScale)) continue;
      g.globalAlpha = clamp((scale - (s.capital ? 32 : 58)) / 16, 0, 1);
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
      g.globalAlpha = 1;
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
      buttons[6].hidden = world.states[lastTown]?.town !== 'Indianapolis' || !scene || !details;
      schedule();
    },
    pick(e) {
      return e.target === ink && (!suppress || e.type === 'contextmenu')
        ? world.pickPoint(...ground(point(e)))
        : -1;
    },
    update(mode, reply, label) {
      revision++;
      overlayLabel = label;
      if (mode !== world.mode || (mode !== 'political' && reply !== world.reply)) invalidate();
      world.mode = mode;
      world.reply = reply;
      schedule();
    },
    dispose() {
      abort.abort();
      clearTimeout(motion);
      ro.disconnect();
      cancelAnimationFrame(frame);
      scene?.dispose();
      clearTimeout(dirtyTimer);
      raster?.terminate();
      invalidate();
      for (const k of ['land', 'relief', 'wash', 'block']) world[k]?.close();
    },
  };
}
