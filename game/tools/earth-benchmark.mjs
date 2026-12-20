// Run from game with the local server running. See maps/earth.md.
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
const { chromium } = createRequire(import.meta.url)('playwright');
const [folder, size = '3840', mode = 'trace'] = process.argv.slice(2);
if (!folder || !['trace', 'video'].includes(mode))
  throw Error('Supply an output folder, width and trace or video.');
const out = resolve(folder),
  width = Number(size),
  height = Math.round((width * 9) / 16);
mkdirSync(out, { recursive: true });
const hashes = {};
let bytes = 0;
for (const path of readdirSync('data/earth1836', { recursive: true }).sort()) {
  const f = join('data/earth1836', path);
  if (!statSync(f).isFile()) continue;
  const data = readFileSync(f);
  bytes += data.length;
  hashes[path] = createHash('sha256').update(data).digest('hex');
}
const indy = JSON.parse(readFileSync('data/earth1836/states.json')).rows.find(
  (s) => s.town === 'Indianapolis',
);
const browser = await chromium.launch({
  args: ['--enable-gpu', '--enable-gpu-rasterization'],
  executablePath: process.env.EARTH_BROWSER || chromium.executablePath(),
});
const video = mode === 'video';
const viewport = { width, height };
const page = await browser.newPage({
  viewport,
  ...(video ? { recordVideo: { dir: out, size: viewport } } : {}),
});
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('response', (r) => {
  if (!r.ok() && r.status() !== 304) errors.push([r.status(), r.url()]);
});
const cdp = await page.context().newCDPSession(page);
const save = (file, value) => writeFileSync(join(out, file), JSON.stringify(value));
function stats(values, intervals = false) {
  const a = values.toSorted((a, b) => a - b);
  if (!a.length) return null;
  const pct = (q) => a[Math.ceil(a.length * q) - 1];
  const tail = a.slice(-Math.ceil(a.length * 0.01));
  return {
    n: a.length,
    median: pct(0.5),
    p95: pct(0.95),
    p99: pct(0.99),
    worst: a.at(-1),
    low1fps: intervals ? (1000 * tail.length) / tail.reduce((a, b) => a + b) : undefined,
    over: [33, 50, 100].map((v) => a.filter((t) => t > v).length),
  };
}
function gaps(a) {
  return stats(
    a.slice(1).map((t, i) => t - a[i]),
    true,
  );
}
try {
  await page.addInitScript(() => {
    const frames = [],
      inputs = [],
      tasks = [],
      ticks = [];
    window.__earthFrameObserver = (f) => frames.push(f);
    window.sample = { frames, inputs, tasks, ticks };
    for (const name of ['pointermove', 'pointerdown', 'pointerup', 'wheel'])
      addEventListener(
        name,
        (e) => inputs.push([name, e.timeStamp, performance.now(), e.clientX, e.clientY, e.deltaY]),
        { capture: true, passive: true },
      );
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) tasks.push([e.startTime, e.duration]);
    }).observe({ type: 'longtask' });
    requestAnimationFrame(function tick(t) {
      ticks.push(t);
      requestAnimationFrame(tick);
    });
  });
  await page.goto(
    'http://127.0.0.1:' + (process.env.EARTH_PORT || 8790) + '/index.html?map=earth1836&nation=usa&seed=1836',
  );
  await page.waitForFunction(() => window.sample.frames.at(-1)?.physical);
  await sleep(1800);
  const rect = await page.locator('.mp-view.earth').boundingBox();
  const cx = rect.x + rect.width / 2,
    cy = rect.y + rect.height / 2;
  const gl = await page.evaluate(() => {
    const g = document.querySelector('.terrain').getContext('webgl2');
    return [
      g.getParameter(g.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
      g.drawingBufferWidth,
      g.drawingBufferHeight,
    ];
  });
  const memory = () => cdp.send('Runtime.getHeapUsage');
  const system = await browser.newBrowserCDPSession();
  const { gpu } = await system.send('SystemInfo.getInfo');
  save('adapter.json', gpu);
  const before = await memory();
  if (!video)
    await cdp.send('Tracing.start', {
      categories: 'benchmark,cc,viz,blink.user_timing,disabled-by-default-devtools.timeline.frame',
      transferMode: 'ReturnAsStream',
    });
  await page.evaluate(() => {
    const g = document.querySelector('.terrain').getContext('webgl2');
    const timer = g.getExtension('EXT_disjoint_timer_query_webgl2');
    sample.gpu = timer ? [] : null;
    if (!timer) return;
    const queue = [];
    const run = window.requestAnimationFrame;
    // Only time the renderer callback. Results arrive asynchronously, never gl.finish().
    window.requestAnimationFrame = function (callback) {
      if (callback.name !== 'render') return run.call(window, callback);
      return run.call(window, (t) => {
        if (g.getParameter(timer.GPU_DISJOINT_EXT)) for (const q of queue.splice(0)) g.deleteQuery(q);
        while (queue.length && g.getQueryParameter(queue[0], g.QUERY_RESULT_AVAILABLE)) {
          const q = queue.shift();
          sample.gpu.push(g.getQueryParameter(q, g.QUERY_RESULT) / 1e6);
          g.deleteQuery(q);
        }
        const q = g.createQuery();
        g.beginQuery(timer.TIME_ELAPSED_EXT, q);
        try {
          callback(t);
        } finally {
          g.endQuery(timer.TIME_ELAPSED_EXT);
          queue.push(q);
        }
      });
    };
  });
  const t0 = await page.evaluate(() => performance.mark('earthStart').startTime);
  const start = performance.now();
  const until = (t) => sleep(Math.max(0, start + t - performance.now()));
  const move = (x, y) => page.mouse.move(x, y);
  async function wheel(time, n, delta, step) {
    for (let i = 0; i < n; i++) {
      await until(time + i * step);
      await page.mouse.wheel(0, delta);
    }
  }
  async function pan(time, duration, from, to) {
    await until(time);
    await move(cx + from * rect.width, cy);
    await page.mouse.down();
    let t = 0;
    do {
      t = Math.min(1, (performance.now() - start - time) / duration);
      await move(cx + (from + (to - from) * t) * rect.width, cy);
    } while (t < 1);
    await page.mouse.up();
  }
  const current = () => page.evaluate(() => window.sample.frames.at(-1));
  const fit = (await current()).scale;
  await move(cx - 58 * fit, cy - 30 * fit);
  await wheel(0, 5, -160, 280);
  await wheel(2000, 5, 160, 265);
  await pan(4000, 1900, 0.22, 0.07);
  await pan(6000, 1900, 0.07, -0.09);
  await pan(8000, 880, -0.09, 0.22);
  const at = await current();
  const px = cx + (indy.x - at.x) * at.scale,
    py = cy + (indy.y - at.y) * at.scale;
  await move(px, py);
  await wheel(9000, 6, -210, 135);
  await until(10500);
  await move(px + 5, py + 2);
  const state = await page.locator('.earth-tip').textContent();
  await move(px, py);
  await wheel(12000, 7, -248, 87);
  await wheel(13000, 10, 230, 144);
  await until(17000);
  const t1 = await page.evaluate(() => performance.mark('earthEnd').startTime);
  const after = await memory();
  let presentation = null;
  if (!video) {
    const done = new Promise((ok) => cdp.once('Tracing.tracingComplete', ok));
    await cdp.send('Tracing.end');
    const { stream } = await done;
    let raw = '';
    for (;;) {
      const data = await cdp.send('IO.read', { handle: stream });
      raw += data.base64Encoded ? Buffer.from(data.data, 'base64').toString() : data.data;
      if (data.eof) break;
    }
    await cdp.send('IO.close', { handle: stream });
    writeFileSync(join(out, 'trace.json'), raw);
    const events = JSON.parse(raw).traceEvents;
    const marks = events
      .filter((e) => e.name === 'earthStart' || e.name === 'earthEnd')
      .map((e) => e.ts)
      .sort((a, b) => a - b);
    const shown = events
      .filter((e) => e.name === 'Display::FrameDisplayed' && e.ts >= marks[0] && e.ts <= marks.at(-1))
      .map((e) => e.ts / 1000)
      .sort((a, b) => a - b);
    if (shown.length > 1) presentation = { intervals: gaps(shown), fps: (shown.length * 1000) / (t1 - t0) };
  }
  const sample = await page.evaluate(() => window.sample);
  save('frames.json', { rect, t0, t1, ...sample });
  const frames = sample.frames.filter((f) => f.started >= t0 && f.started <= t1);
  const changed = frames.filter((f, i) => !i || ['x', 'y', 'z'].some((k) => frames[i - 1][k] !== f[k]));
  const report = {
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    workingChanges: execFileSync('git', ['status', '--short'], { encoding: 'utf8' }).trim(),
    browser: browser.version(),
    viewport,
    gl,
    mode,
    bytes,
    duration: t1 - t0,
    state,
    errors,
    before,
    after,
    presentation,
    gpuExecution: stats(sample.gpu || []),
    inputDelay: stats(sample.inputs.filter((e) => e[2] >= t0 && e[2] <= t1).map((e) => e[2] - e[1])),
    callbacks: gaps(sample.ticks.filter((t) => t >= t0 && t < t1)),
    scene: gaps(frames.map((f) => f.started)),
    changed: changed.length,
    rebuilds: frames.filter((f) => !f.reused).length,
    preparation: stats(frames.map((f) => f.prepared - f.started)),
    submissionAndLabels: stats(frames.map((f) => f.finished - f.prepared)),
    maxDrift: Math.max(...frames.map((f) => f.drift)),
    maxZoom: Math.max(...frames.map((f) => f.z)),
    longTasks: sample.tasks.filter(([t]) => t >= t0 && t < t1).length,
  };
  save('report.json', { ...report, hashes });
  console.log(JSON.stringify(report));
  if (errors.length || !state.includes('Indiana') || report.maxZoom < 1000 || frames.at(-1).z > 10)
    process.exitCode = 1;
} finally {
  await page.close();
  await browser.close();
}
