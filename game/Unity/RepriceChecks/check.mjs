import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { legGraph, goodFreight } from '../../core/trade/legs.js';
import { pinRail } from '../../core/trade/rail.js';
import '../../core/stages/politics.js';

const cwd = import.meta.dirname;
const dir = resolve(process.argv[2] ?? resolve(cwd, '../Assets/StreamingAssets/Ledger'));
const read = name => readFileSync(resolve(dir, name));
const { reprice } = await import(pathToFileURL(resolve(dir,'Runtime/views/reprice.mjs')));
const file = new URL('../../core/trade/traders.js', import.meta.url);
const source = readFileSync(file, 'utf8').replace(/from '([.][^']+)'/g,
  (_, path) => "from '" + new URL(path, file).href + "'") + '\nexport { storeCosts };';
const { storeCosts, routeCosts } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
execFileSync('dotnet', ['build','-c','Release','--nologo','-p:NuGetAudit=false'], { cwd, stdio: 'inherit' });
for (const { id } of JSON.parse(read('catalog.json'))) {
  const tables = JSON.parse(read(id + '.runtime.json'));
  for (const t of Object.values(tables)) t.index = new Map(t.rows.map((r,i) => [r.id,i]));
  const world = decodeValue(JSON.parse(gunzipSync(read(id + '.opening.gz'))).state);
  const graph = legGraph(tables), { bulk } = goodFreight(tables), ctx = { world, tables };
  const goods = Array.from(bulk.keys()).filter(i => bulk[i] > 0);
  const owner = world.states.nation, cases = [], slice = { inSlice: dst => dst % 2 === 0 };
  let checked = 0, skipped = 0;
  pinRail(world, tables, true);
  function compare(routes, inventory = null, changed = null) {
    const expected = structuredClone(routes), actual = structuredClone(routes);
    let count = 0;
    for (const [k, r] of expected.entries()) {
      if (changed ? !r.legMode || !changed[k] : r.kept && inventory?.inSlice(r.dst)) {
        skipped++;
        continue;
      }
      storeCosts(world, r, routeCosts(ctx, r, graph));
      count++;
    }
    checked += count;
    const gen = reprice(ctx, actual, inventory, changed), first = gen.next();
    if (!count) {
      assert.ok(first.done);
      assert.deepEqual(actual, expected);
      return;
    }
    assert.equal(first.value.phase, 'reprice');
    cases.push({ packet: first.value.packet, gen, actual, expected });
  }
  compare(world.trade.routes);
  const nat = world.nations;
  for (let i = 0; i < nat.par.length; i++) nat.par[i] = .45 + i / 19;
  for (let i = 0; i < nat.tariffImp.length; i++) {
    nat.tariffImp[i] = i % 7 - 3;
    nat.tariffExp[i] = (i * 3) % 7 - 3;
  }
  const routes = [];
  for (let i = 0; i < graph.n; i++) {
    const src = graph.from[i], dst = graph.to[i], good = goods[i % goods.length];
    routes.push({ nation: owner[dst], src, dst, good, legs: [i], modes: [3], dir: [1],
      legMode: [i % 4 === 0 ? 0 : 3], legShare: [i % 8 / 7], kept: i % 3 !== 0, margin: -123 });
    routes.push({ nation: owner[src], src: dst, dst: src, good, legs: [i], modes: [i % 3],
      dir: [-1], kept: true, margin: -456 });
  }
  for (const r of world.trade.routes) if (r.sea) routes.push(r);
  compare(routes, slice);
  compare(routes, null, Uint8Array.from(routes, (_, k) => k % 3 !== 0));
  compare(routes, null, new Uint8Array(routes.length));
  compare(routes.filter(r => r.kept), { inSlice: () => true });
  world.trade.freeFreight = true;
  compare(routes);
  const result = execFileSync('dotnet', ['bin/Release/net8.0/RepriceChecks.dll', dir, id],
    { cwd, input: cases.map(c => JSON.stringify(c.packet)).join('\n'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const results = result.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(results.length, cases.length);
  for (const [k, { gen, actual, expected }] of cases.entries()) {
    assert.ok(gen.next(results[k]).done);
    for (let i = 0; i < actual.length; i++) assert.deepEqual(actual[i], expected[i]);
  }
  console.log(id, checked, 'exact quotes,', skipped, 'unchanged routes');
}
