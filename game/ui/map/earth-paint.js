import { cellStyle } from './overlays.js';
const surface = () =>
  typeof document === 'undefined' ? new OffscreenCanvas(512, 512) : document.createElement('canvas');
export const clamp = (v, a, b) => Math.max(a, Math.min(v, b));
export const wrap = (x) => x - 360 * Math.floor((x + 180) / 360);
export function random(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}
export function pathOf(rings) {
  const path = new Path2D();
  let west = Infinity,
    east = -Infinity,
    north = Infinity,
    south = -Infinity;
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const [x, y] = ring[i];
      if (i) path.lineTo(x, y);
      else path.moveTo(x, y);
      west = Math.min(x, west);
      east = Math.max(x, east);
      north = Math.min(y, north);
      south = Math.max(y, south);
    }
  }
  return { path, west, east, north, south };
}
export const intersects = (p, x, y, w, h) =>
  p.west <= x + w && p.east >= x && p.north <= y + h && p.south >= y;
const lettering = {
  usa: [-99, -39, 37],
  can: [-103, -57, 62],
  rus: [88, -61, 118],
  bra: [-53, 11, 31],
  chn: [103, -36, 48],
  mex: [-106, -25, 21],
  aus: [134, 25, 36],
  ind: [79, -23, 22],
  fra: [2, -47, 10],
  jpn: [139, -37, 9],
  gbr: [-3, -54, 8],
  arg: [-66, 39, 15],
};
const pigments = {
  usa: '#8caede',
  gbr: '#ec8783',
  fra: '#61adcf',
  rus: '#a7be75',
  chn: '#f2d37a',
  mex: '#77bb87',
  bra: '#7bbd9d',
  esp: '#ecc75d',
  deu: '#698ca7',
  aut: '#ede2ca',
  jpn: '#e9cec1',
  tur: '#a2bd9e',
  ind: '#ddb388',
  can: '#e79992',
  ita: '#e6cf97',
};
export function prepare(ctx) {
  const nations = ctx.tables.nations.rows.map((n, i) => ({
    ...n,
    path: new Path2D(),
    color: pigments[n.id] || 'hsl(' + ((i * 137.508) % 360) + ' 49% 73%)',
    weight: 0,
  }));
  const states = ctx.tables.states.rows.map((s, i) => {
    const n = nations[ctx.store.static.stateNation[i]],
      shape = pathOf(s.rings);
    n.path.addPath(shape.path);
    const main = pathOf([s.rings[0]]),
      area = (main.east - main.west) * (main.south - main.north);
    if (area > n.weight)
      Object.assign(n, {
        weight: area,
        x: (main.west + main.east) / 2,
        y: (main.north + main.south) / 2,
        width: main.east - main.west,
      });
    return { ...s, ...shape, i, n, area };
  });
  // Cancel internal edges before inking the political outline.
  for (const n of nations) {
    const pos = lettering[n.id];
    if (pos) Object.assign(n, { x: pos[0], y: pos[1], width: pos[2], weight: pos[2] ** 2 });
    const edges = new Map();
    for (const s of states)
      if (s.n === n)
        for (const ring of s.rings) {
          for (let i = 1; i < ring.length; i++) {
            const a = ring[i - 1],
              b = ring[i],
              key = a.toString() < b.toString() ? a + ';' + b : b + ';' + a;
            if (!edges.delete(key)) edges.set(key, [a, b]);
          }
        }
    n.path = new Path2D();
    const chunks = new Map();
    for (const [a, b] of edges.values()) {
      const key = Math.floor(a[0] / 4) * 100 + Math.floor(a[1] / 4);
      if (!chunks.has(key))
        chunks.set(key, { path: new Path2D(), west: 180, east: -180, north: 90, south: -90 });
      const c = chunks.get(key);
      c.west = Math.min(c.west, a[0], b[0]);
      c.east = Math.max(c.east, a[0], b[0]);
      c.north = Math.min(c.north, a[1], b[1]);
      c.south = Math.max(c.south, a[1], b[1]);
      c.path.moveTo(...a);
      c.path.lineTo(...b);
    }
    n.outline = [...chunks.values()];
  }
  const grain = surface();
  grain.width = grain.height = 512;
  const gc = grain.getContext('2d'),
    noise = gc.createImageData(512, 512),
    rand = random(1836);
  for (let i = 0; i < noise.data.length; i += 4) {
    const v = rand() * 255;
    noise.data.set([v, v * 0.96, v * 0.85, 255], i);
  }
  gc.putImageData(noise, 0, 0);
  return { grain, states, nations: nations.sort((a, b) => b.weight - a.weight), water: [], ctx };
}
export async function assets(world, refresh, signal) {
  const url = (name) => new URL('../../data/earth1836/' + name, import.meta.url);
  async function image(key, file) {
    const bitmap = await createImageBitmap(await (await fetch(url(file), { signal })).blob());
    if (signal.aborted) {
      bitmap.close();
      return;
    }
    world[key] = bitmap;
    if (key === 'relief') {
      const c = surface();
      c.width = bitmap.width;
      c.height = bitmap.height;
      const g = c.getContext('2d');
      g.drawImage(bitmap, 0, 0);
      world.heights = g.getImageData(0, 0, c.width, c.height).data;
    }
  }
  await Promise.allSettled([
    image('relief', 'relief.png'),
    ...(typeof document !== 'undefined' && world.states.some((s) => s.town === 'Indianapolis')
      ? [image('block', 'indy-block.png')]
      : []),
    image('land', 'land.webp'),
    image('wash', 'wash.webp'),
    fetch(url('water.json'), { signal })
      .then((r) => r.json())
      .then((rows) => {
        world.water = rows.map(([lake, rank, points]) => ({ ...pathOf([points]), lake, rank }));
      }),
  ]);
  if (!signal.aborted) refresh();
}
// Page in only the elevation sheets beneath the camera. Shared borders use
// samples on both sides, including where longitude wraps.
export function streamRelief(world, x, y, w, h, signal, refresh) {
  const pages = (world.pages ??= new Map());
  if (w > 50 || h > 50) return;
  for (let i = Math.floor((x + 180 - w / 2) / 22.5); i <= Math.floor((x + 180 + w / 2) / 22.5); i++)
    for (
      let j = Math.max(0, Math.floor((y + 85 - h / 2) / 21.25));
      j <= Math.min(7, Math.floor((y + 85 + h / 2) / 21.25));
      j++
    ) {
      const k = (i + 16) % 16,
        id = j * 16 + k;
      if (pages.has(id)) {
        const page = pages.get(id);
        pages.delete(id);
        pages.set(id, page);
        continue;
      }
      const page = { x: k * 22.5 - 180, y: j * 21.25 - 85 };
      pages.set(id, page);
      if (pages.size > 20) pages.delete(pages.keys().next().value);
      fetch(new URL('../../data/earth1836/heights/' + k + '-' + j + '.png', import.meta.url), { signal })
        .then((r) => r.blob())
        .then((blob) => createImageBitmap(blob))
        .then((bitmap) => {
          if (signal.aborted || pages.get(id) !== page) {
            bitmap.close();
            return;
          }
          const canvas = surface();
          canvas.width = 1024;
          canvas.height = 967;
          const g = canvas.getContext('2d');
          g.drawImage(bitmap, 0, 0);
          bitmap.close();
          const pixels = g.getImageData(0, 0, 1024, 967);
          const samples = (page.samples = new Uint8Array(1024 * 967));
          for (let n = 0; n < samples.length; n++) samples[n] = pixels.data[4 * n];
          for (let n = 0; n < samples.length; n++) {
            const x = n % 1024;
            const slope =
              samples[x ? n - 1 : n] -
              samples[x === 1023 ? n : n + 1] +
              samples[n - 1024 >= 0 ? n - 1024 : n] -
              samples[n + 1024 < samples.length ? n + 1024 : n];
            const value = 128 - clamp(slope * (1 + samples[n] * 0.026), -90, 90);
            pixels.data[4 * n] = pixels.data[4 * n + 1] = pixels.data[4 * n + 2] = value;
          }
          g.putImageData(pixels, 0, 0);
          page.shade = canvas;
          refresh(page);
        })
        .catch(() => {
          /* The bundled global relief remains available offline. */
        });
    }
}
export function height(world, x, y) {
  if (world.pages?.size) {
    const u = ((wrap(x) + 180) / 360) * 16384,
      v = clamp(((y + 85) / 170) * 7735, 0, 7734.999);
    const i = Math.floor(u),
      j = Math.floor(v),
      dx = u - i,
      dy = v - j;
    const sample = (a, b) =>
      world.pages.get(Math.floor(b / 967) * 16 + (Math.floor(a / 1024) % 16))?.samples?.[
        (b % 967) * 1024 + (a % 1024)
      ];
    const h0 = sample(i, j),
      h1 = sample(i + 1, j),
      h2 = sample(i, j + 1),
      h3 = sample(i + 1, j + 1);
    if (h0 != null && h1 != null && h2 != null && h3 != null)
      return (((1 - dy) * (h0 * (1 - dx) + h1 * dx) + dy * (h2 * (1 - dx) + h3 * dx)) / 255) ** 2;
  }
  if (!world.heights) return 0;
  const u = ((wrap(x) + 180) / 360) * 4096,
    v = clamp(((y + 85) / 170) * 1934, 0, 1932);
  const i = Math.floor(u),
    j = Math.floor(v);
  const value = (i, j) => world.heights[(j * 4096 + (i % 4096)) * 4] / 255;
  const row = (j) => value(i, j) * (1 - u + i) + value(i + 1, j) * (u - i);
  return (row(j) * (1 - v + j) + row(j + 1) * (v - j)) ** 2;
}
export function paint(world, x, y, size, res, physical) {
  const c = surface();
  c.width = c.height = res;
  const g = c.getContext('2d', { willReadFrequently: true }),
    scale = res / size,
    close = physical ?? scale >= 64,
    political = world.mode === 'political';
  const sea = close ? '#254d67' : '#e5dfc8';
  g.fillStyle = sea;
  g.fillRect(0, 0, res, res);
  g.globalCompositeOperation = 'soft-light';
  g.globalAlpha = close ? 0.23 : 0.14;
  g.drawImage(world.grain, 0, 0);
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;
  g.setTransform(scale, 0, 0, scale, -x * scale, -y * scale);
  const visible = (p) => intersects(p, x - 5 / scale, y - 5 / scale, size + 10 / scale, size + 10 / scale);
  if (!close) {
    g.strokeStyle = '#89785142';
    g.lineWidth = 0.8 / scale;
    for (let t = -180; t <= 180; t += 15) {
      g.beginPath();
      g.moveTo(t, -85);
      g.lineTo(t, 85);
      g.moveTo(-180, t);
      g.lineTo(180, t);
      g.stroke();
    }
    for (const [a, b] of [
      [-37, 4],
      [74, 30],
      [-137, -14],
    ]) {
      g.beginPath();
      for (let t = 0; t < 32; t++) {
        g.moveTo(a, b);
        g.lineTo(a + Math.cos((t * Math.PI) / 16) * 100, b + Math.sin((t * Math.PI) / 16) * 100);
      }
      g.strokeStyle = '#8d775528';
      g.stroke();
    }
  }
  const land = new Path2D(),
    local = world.states.filter(visible),
    nations = new Set();
  for (const s of local) {
    land.addPath(s.path);
    nations.add(s.n);
  }
  const outlines = new Map();
  for (const n of nations) {
    const path = new Path2D();
    for (const c of n.outline) if (visible(c)) path.addPath(c.path);
    outlines.set(n, path);
  }
  g.lineJoin = 'round';
  g.lineCap = 'round';
  for (const [width, color] of close
    ? [
        [8, '#477f9244'],
        [3, '#72a6ae88'],
      ]
    : [
        [9, '#67543915'],
        [5, '#64563729'],
        [2, '#66543a80'],
      ]) {
    g.lineWidth = width / scale;
    g.strokeStyle = color;
    for (const n of nations) g.stroke(outlines.get(n));
  }
  for (const s of local) {
    const style = political
      ? null
      : cellStyle(world.reply?.states?.[s.i], { nationColour: world.ctx.store.static.nationColour });
    g.fillStyle = style?.fill || s.n.color;
    g.fill(s.path, 'evenodd');
    if (style?.pattern) {
      g.save();
      g.clip(s.path, 'evenodd');
      g.strokeStyle = '#fff8';
      g.lineWidth = 1.5 / scale;
      g.beginPath();
      for (let i = -res; i < res; i += 8) {
        g.moveTo(x + i / scale, y);
        g.lineTo(x + i / scale + size, y + size);
      }
      g.stroke();
      g.restore();
    }
  }
  g.save();
  g.clip(land, 'evenodd');
  const img = close ? world.land : world.wash;
  if (img && world.wash) {
    g.globalCompositeOperation = close ? 'source-over' : 'multiply';
    g.globalAlpha = political ? (close ? 1 : 0.75) : 0.14;
    g.drawImage(img, -180, -85, 360, 170);
    if (close && political) {
      g.globalAlpha = 0.78;
      g.globalCompositeOperation = 'hard-light';
      for (const page of world.pages?.values() ?? []) {
        if (page.shade && page.x < x + size && page.x + 22.5 > x && page.y < y + size && page.y + 21.25 > y)
          g.drawImage(page.shade, page.x, page.y, 22.5, 21.25);
      }
      g.globalAlpha = 0.09;
      g.globalCompositeOperation = 'overlay';
      for (const period of [18, 2, 0.23]) {
        const span = period * Math.max(1, Math.ceil(size / period));
        for (let a = Math.floor(x / span) * span; a < x + size; a += span)
          for (let b = Math.floor(y / span) * span; b < y + size; b += span) {
            g.drawImage(world.wash, a, b, span, span);
            g.globalAlpha = 0.15;
            g.drawImage(world.grain, a, b, span, span);
            g.globalAlpha = 0.09;
          }
      }
    }
  }
  g.restore();
  g.save();
  g.resetTransform();
  g.globalCompositeOperation = 'soft-light';
  g.globalAlpha = close ? 0.38 : 0.17;
  g.drawImage(world.grain, 0, 0);
  g.restore();
  for (const r of world.water) {
    if (!visible(r) || r.rank > Math.log2(scale) + 0.5) continue;
    g.fillStyle = sea;
    g.strokeStyle = close ? '#80b5c5' : '#668b9977';
    g.lineWidth = clamp(scale * 0.002, 0.6, 6) / scale;
    if (r.lake) g.fill(r.path);
    if (close && !r.lake) {
      const sw = clamp((8 - r.rank) * scale * 0.00085, 1.3, 18) / scale;
      for (const [width, col] of [
        [sw + 3 / scale, '#d1ba8e'],
        [sw + 1 / scale, '#8cb3ba'],
        [sw, '#416c80'],
      ]) {
        g.strokeStyle = col;
        g.lineWidth = width;
        g.stroke(r.path);
      }
    } else g.stroke(r.path);
  }
  if (scale >= 9) {
    g.lineWidth = (close ? 1 : 0.55) / scale;
    g.strokeStyle = close ? '#f6efc96b' : '#493c313f';
    for (const s of local) g.stroke(s.path);
  }
  for (const n of nations) {
    g.lineWidth = (close ? 4 : 3) / scale;
    g.strokeStyle = close ? n.color + '' : '#503d302c';
    g.globalAlpha = close ? 0.62 : 1;
    g.stroke(outlines.get(n));
    g.globalAlpha = 1;
    g.lineWidth = 1 / scale;
    g.strokeStyle = close ? '#ffefc1bd' : '#493934b0';
    g.stroke(outlines.get(n));
  }
  return c;
}

// Only the dedicated raster worker handles these messages. The same painter
// remains usable on the main thread for overlays and browsers without workers.
if (import.meta.url.endsWith('?raster') && typeof document === 'undefined') {
  let world;
  self.onmessage = async ({ data }) => {
    if (data.tables) {
      world = prepare(data);
      world.mode = 'political';
      world.pages = new Map();
      await new Promise((resolve) => assets(world, resolve, new AbortController().signal));
      self.postMessage({ ready: true });
      // Warm a coarse parent for both styles before the first wheel gesture.
      for (const close of [true, false])
        for (let i = 0; i < 4; i++)
          for (let j = 0; j < 2; j++) {
            const tile = paint(world, i * 90 - 180, j * 90 - 90, 90, 512, close).transferToImageBitmap();
            self.postMessage({ base: true, id: [4, i, j, close].join('/'), tile }, [tile]);
          }
    } else if (data.region) {
      streamRelief(world, ...data.region, new AbortController().signal, (page) => {
        const key = [...world.pages].find(([, p]) => p === page)[0];
        self.postMessage({ key, keys: [...world.pages.keys()], page: { samples: page.samples } });
      });
    } else {
      const { id, n, i, j, close, epoch } = data;
      const size = 360 / n;
      const tile = paint(world, i * size - 180, j * size - 90, size, 512, close).transferToImageBitmap();
      self.postMessage({ id, tile, epoch }, [tile]);
    }
  };
}
