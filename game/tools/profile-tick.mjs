// profile-tick.mjs: where the weekly tick spends its time, and whether a speed change left the game identical.
// Runs Aurelith from the start (seed 1). Use --map earth1836 for full Earth and --network for experimental merchant offers. Skill: ledger-profile.
//
//   node tools/profile-tick.mjs trend [weeks=104] [every=13]   ms per stage, averaged per block, normal weeks and month ends apart,
//                                                              with the counts that make a cost grow (routes, sites, buildings)
//   node tools/profile-tick.mjs bench 52 --map earth1836 --network --threads 4
//     JSON lines with weekly stage, heap and offer timings, quarterly hashes. Zero threads runs inline.
//   node tools/profile-tick.mjs hash [weeks=30]                world hash after N weeks: equal before and after = bit-identical
//   node tools/profile-tick.mjs cpu [weeks=52] [--dir D] [--kids f,g] [--callers f,g]
//                                                              CPU profile of N weeks, then the summary below
//   node tools/profile-tick.mjs summary <file.cpuprofile> [--kids f,g] [--callers f,g]
//                                                              top functions by self and inclusive time; --kids: what each named
//                                                              function spends its time in; --callers: who calls it, 3 frames up
import fs from 'node:fs';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(import.meta.url);
const GAME = new URL('../', import.meta.url);
const argv = process.argv.slice(2);
const mode = argv[0] ?? 'trend';
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const nums = argv.slice(1).filter((a, i, all) => /^\d+$/.test(a) && !(i > 0 && all[i - 1].startsWith('--'))).map(Number);
const list = (name) => (flag(name) ?? '').split(',').filter(Boolean);

async function makeSim() {
  const map = flag('--map') ?? 'aurelith';
  if (!/^[a-z0-9_-]+$/i.test(map)) throw new Error('Invalid map folder');
  const { loadTables } = await import(new URL('data/load.js', GAME));
  const { createSim, runWeek, STAGES } = await import(new URL('core/tick.js', GAME));
  const { tables, hash } = await loadTables([new URL('data/tables/', GAME), new URL(`data/${map}/`, GAME)]);
  return { sim: createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836, network: argv.includes('--network') }), runWeek, STAGES };
}

async function bench(weeks) {
  const threads = Number(flag('--threads') ?? 0);
  if (!Number.isInteger(threads) || threads < 0 || threads > 32) throw Error('Expected 0 to 32 threads');
  const { sim, runWeek, STAGES } = await makeSim();
  const { runInterimDay } = await import('../core/tick.js');
  const { hashWorld } = await import('../core/state.js');
  const { offerPacket, splitOffers } = await import('../core/trade/traders.js');
  const { relayOffers } = await import('../core/trade/legs.js');
  const workers = [];
  let ms;
  const stages = STAGES.map(s => ({ ...s, run(ctx) {
    const start = performance.now();
    s.run(ctx);
    ms[s.id] = performance.now() - start;
  }}));
  try {
    for (let week = 1; week <= weeks; week++) {
      ms = {};
      const start = performance.now();
      while ((sim.world.dayOfWeek ?? 0) < 6) runInterimDay(sim);
      const t = performance.now(), packet = offerPacket(sim);
      let offers = null;
      if (packet && threads) {
        offers = await Promise.all(splitOffers(packet, threads).map(async ({ packet, transfer }, i) => {
          const w = workers[i] ??= new Worker(new URL(import.meta.url));
          w.postMessage(packet, transfer);
          return (await once(w, 'message'))[0];
        }));
      } else if (packet) offers = [relayOffers(packet)];
      ms.offers = performance.now() - t;
      const result = runWeek(sim, { stages, offers });
      ms.total = performance.now() - start;
      const { heapUsed, arrayBuffers } = process.memoryUsage();
      const hash = week % 13 === 0 || week === weeks ? hashWorld(sim.world) : undefined;
      console.log(JSON.stringify({ week, threads, monthEnd: result.date.monthEnd, ms,
        routes: sim.world.trade?.routes.length, heapUsed, arrayBuffers, hash }));
    }
  } finally {
    await Promise.all(workers.map(w => w.terminate()));
  }
}

async function trend(weeks, every) {
  const { sim, runWeek, STAGES } = await makeSim();
  const acc = { week: {}, month: {} }, n = { week: 0, month: 0 };
  let cur = {};
  const timed = STAGES.map((s) => ({ ...s, run: (ctx) => { const a = performance.now(); s.run(ctx); cur[s.id] = (cur[s.id] ?? 0) + performance.now() - a; } }));
  const fmt = (o, k) => Object.entries(o).map(([id, v]) => `${id.slice(0, 6)} ${(v / k).toFixed(0)}`).join(' | ');
  for (let i = 1; i <= weeks; i++) {
    cur = {};
    const a = performance.now();
    const res = runWeek(sim, { stages: timed });
    cur.TOTAL = performance.now() - a;
    const kind = res.date?.monthEnd ? 'month' : 'week';
    n[kind]++;
    for (const [k, v] of Object.entries(cur)) acc[kind][k] = (acc[kind][k] ?? 0) + v;
    if (i % every === 0 || i === weeks) {
      const w = sim.world, sites = w.sites ?? [];
      console.log(`wk ${i}  routes ${w.trade?.routes?.length ?? 0}  sites ${sites.length} (live ${sites.filter((s) => !s.done && !s.abandoned).length})  buildings ${w.buildings.length}`);
      if (n.week) console.log(`  week  x${n.week}: ${fmt(acc.week, n.week)}`);
      if (n.month) console.log(`  month x${n.month}: ${fmt(acc.month, n.month)}`);
      acc.week = {}; acc.month = {}; n.week = 0; n.month = 0;
    }
  }
}

async function hash(weeks) {
  const { sim, runWeek } = await makeSim();
  const { hashWorld } = await import(new URL('core/state.js', GAME));
  const a = performance.now();
  for (let i = 0; i < weeks; i++) runWeek(sim);
  console.log(`weeks ${weeks}  hash ${hashWorld(sim.world)}  ${((performance.now() - a) / weeks).toFixed(0)} ms a week`);
}

function summary(file, kids, callers) {
  const p = JSON.parse(fs.readFileSync(file, 'utf8'));
  const byId = new Map(p.nodes.map((x) => [x.id, x])), parent = new Map();
  for (const x of p.nodes) for (const c of x.children ?? []) parent.set(c, x.id);
  const counts = new Map();
  p.samples.forEach((id, i) => counts.set(id, (counts.get(id) ?? 0) + (p.timeDeltas[i] ?? 0)));
  const name = (id) => byId.get(id).callFrame.functionName || '(anon)';
  const where = (id) => { const cf = byId.get(id).callFrame; return `${cf.url.split('/game/')[1] ?? cf.url}:${cf.lineNumber + 1}`; };
  const key = (id) => `${name(id)} ${where(id)}`;
  const stack = (id) => { const out = []; for (let c = id; c; c = parent.get(c)) out.push(c); return out; };
  const self = new Map(), incl = new Map();
  for (const [id, t] of counts) {
    self.set(key(id), (self.get(key(id)) ?? 0) + t);
    const seen = new Set();
    for (const c of stack(id)) { const k = key(c); if (!seen.has(k)) { seen.add(k); incl.set(k, (incl.get(k) ?? 0) + t); } }
  }
  const ms = (v) => (v / 1000).toFixed(0).padStart(6);
  const top = (m, k, f = () => true) => [...m].filter(([x]) => f(x)).sort((a, b) => b[1] - a[1]).slice(0, k).forEach(([x, v]) => console.log(ms(v), x));
  console.log('total ms', ms([...counts.values()].reduce((a, b) => a + b, 0)));
  console.log('--- self time'); top(self, 25);
  console.log('--- inclusive time (game code)'); top(incl, 40, (x) => /\b(core|worker)\//.test(x));
  const under = (fn, pick) => {
    const agg = new Map();
    for (const [id, t] of counts) {
      const s = stack(id), i = s.findIndex((c) => name(c) === fn);
      if (i < 0) continue;
      const k = pick(s, i);
      agg.set(k, (agg.get(k) ?? 0) + t);
    }
    console.log(`=== ${fn}`); top(agg, 10);
  };
  for (const fn of kids) under(fn, (s, i) => (i === 0 ? '(self)' : key(s[i - 1])));
  for (const fn of callers) under(fn, (s, i) => s.slice(i + 1, i + 4).map((c) => `${name(c)}@${byId.get(c).callFrame.lineNumber + 1}`).join(' < ') || '(top)');
}

if (!isMainThread) {
  const { relayOffers } = await import('../core/trade/legs.js');
  parentPort.on('message', packet => {
    const result = relayOffers(packet);
    parentPort.postMessage(result, [result.buffer]);
  });
} else if (mode === 'bench') await bench(nums[0] ?? 52);
else if (mode === 'trend') await trend(nums[0] ?? 104, nums[1] ?? 13);
else if (mode === 'hash') await hash(nums[0] ?? 30);
else if (mode === 'run') { const { sim, runWeek } = await makeSim(); for (let i = 0; i < (nums[0] ?? 52); i++) runWeek(sim); }
else if (mode === 'cpu') {
  const dir = flag('--dir') ?? fs.mkdtempSync(path.join(os.tmpdir(), 'lon-prof-'));
  const r = spawnSync(process.execPath, ['--cpu-prof', `--cpu-prof-dir=${dir}`, HERE, 'run', String(nums[0] ?? 52), '--map', flag('--map') ?? 'aurelith', ...(argv.includes('--network') ? ['--network'] : [])], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
  const f = fs.readdirSync(dir).filter((x) => x.endsWith('.cpuprofile')).sort().pop();
  console.log('profile', path.join(dir, f));
  summary(path.join(dir, f), list('--kids'), list('--callers'));
} else if (mode === 'summary') summary(argv[1], list('--kids'), list('--callers'));
else { console.error('modes: bench | trend | hash | cpu | summary (see the top of this file)'); process.exit(1); }
