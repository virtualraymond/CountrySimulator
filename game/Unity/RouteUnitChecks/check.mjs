import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { legGraph, goodFreight, MODE } from '../../core/trade/legs.js';

// Load the private browser helpers in isolation, leaving shipped modules intact.
const file = new URL('../../core/trade/traders.js', import.meta.url);
const source = readFileSync(file, 'utf8').replace(/from '([.][^']+)'/g, (_, path) => "from '" + new URL(path, file).href + "'")
  + '\nexport { unitsOf, lagOf, stepUnitsNow, stepUnits };';
const trader = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const cwd = import.meta.dirname;
const dir = resolve(process.argv[2] ?? resolve(cwd, '../Assets/StreamingAssets/Ledger'));
const read = name => readFileSync(resolve(dir, name));
execFileSync('dotnet', ['build','-c','Release','--nologo','-p:NuGetAudit=false'], { cwd, stdio: 'inherit' });
for (const { id } of JSON.parse(read('catalog.json'))) {
  const tables = JSON.parse(read(id + '.runtime.json'));
  for (const t of Object.values(tables)) t.index = new Map(t.rows.map((x, i) => [x.id, i]));
  const graph = legGraph(tables), { bulk, cls } = goodFreight(tables);
  const steam = Uint8Array.from(tables.states.rows, (_, i) => i % 2);
  const ports = [{ steam }, { steam: steam.map(x => 1 - x) }, { steam, free: true }];
  const cases = [];
  function check(route) {
    const { good, legs, modes, dir, legMode, legShare, sea } = route;
    const expected = [bulk[good], cls[good], trader.lagOf(route, graph), trader.seaUnitsOf(bulk[good], cls[good], sea)];
    for (const p of ports) {
      const a = trader.unitsOf(tables, graph, p, route), b = trader.stepUnitsNow(tables, graph, p, route);
      expected.push(a.land.length, ...a.land, b.plan.length);
      for (let i = 0; i < legs.length; i++)
        expected.push(a.start[i], a.plan[i], a.road[i], b.start[i], b.plan[i], b.road[i], trader.stepUnits(a, route, i, MODE.ROAD));
    }
    cases.push(JSON.stringify({ route: { good, legs, modes, dir, legMode, legShare, sea }, expected },
      (_, x) => typeof x === 'number' && !Number.isFinite(x) ? String(x) : x));
  }
  if (id === 'aurelith')
    for (const route of JSON.parse(gunzipSync(read(id + '.opening.gz'))).state.trade.routes) check(route);
  // All four land modes in both directions, including non-navigable links and rail exclusions.
  const g = bulk.findIndex(x => x > 0);
  for (let l = 0; l < graph.n; l++) {
    check({ good: g, legs: Array(8).fill(l), modes: [0,1,2,3,0,1,2,3], dir: [1,1,1,1,-1,-1,-1,-1],
      legMode: [0,0,2,0,0,1,2,3], legShare: Array(8).fill(.5) });
  }
  // Interior sail and steam voyages, short current-mode arrays, and each commodity class.
  for (let good = 0; good < bulk.length; good++) {
    const p = good % steam.length, q = (good + 1) % steam.length;
    check({ good, legs: [0,p,-1,q,0], modes: [3,4,5,4,0], dir: [1,1,1,1,-1],
      legMode: [0,4,5], sea: { port: q, region: null, sailWeeks: 3.5, steam: good % 2 === 0 } });
    check({ good, legs: [], dir: [], modes: [] });
  }
  const result = execFileSync('dotnet', ['bin/Release/net8.0/RouteUnitChecks.dll', dir, id],
    { cwd, input: cases.join('\n'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  console.log(result.trim());
}
