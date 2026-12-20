import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { legGraph, relayOffers } from '../../core/trade/legs.js';
import '../../core/stages/politics.js';

const cwd = import.meta.dirname;
const dir = resolve(process.argv[2] ?? resolve(cwd, '../Assets/StreamingAssets/Ledger'));
const read = name => readFileSync(resolve(dir, name));
const file = new URL('../../core/trade/traders.js', import.meta.url);
const source = readFileSync(file, 'utf8').replace(/from '([.][^']+)'/g,
  (_, path) => "from '" + new URL(path, file).href + "'") + `
export { ownOutput, spareGoods };
export function reference(ctx, ...args) {
  candidateUnits = true;
  try { withRates(ctx.world, () => reviewOffers(ctx, ...args)); }
  finally { candidateUnits = false; }
}`;
const { reference, ownOutput, spareGoods, offerPacket } =
  await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
execFileSync('dotnet', ['build','-c','Release','--nologo','-p:NuGetAudit=false'], { cwd, stdio: 'inherit' });
for (const { id } of JSON.parse(read('catalog.json'))) {
  const tables = JSON.parse(read(id + '.runtime.json'));
  for (const t of Object.values(tables)) t.index = new Map(t.rows.map((r,i) => [r.id,i]));
  const world = decodeValue(JSON.parse(gunzipSync(read(id + '.opening.gz'))).state);
  const ctx = { world, tables };
  world.trade.network = true;
  world.trade.routes = [];
  const { pe, flowAvg } = world.markets;
  for (let i = 0; i < pe.length; i++) {
    pe[i] = 1 + i % 11;
    flowAvg[i] = 1;
  }
  const offers = relayOffers(offerPacket(ctx));
  const actual = JSON.parse(execFileSync('dotnet', ['bin/Release/net8.0/NativeRelayChecks.dll', dir, id],
    { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
  const bytes = Buffer.from(actual.offers.data, 'base64');
  assert.equal(bytes.length, offers.length * 4);
  for (let i = 0; i < offers.length; i++) assert.equal(bytes.readInt32LE(i * 4), offers[i], id + ' offer ' + i);
  const counts = [];
  for (const pass of [0, 1]) {
    if (pass === 1) {
      for (let i = 0; i < world.legs.closed.length; i += 3) world.legs.closed[i] = 1;
      for (let i = 0; i < pe.length; i += 7) pe[i] = .25;
    }
    const expected = [];
    const spare = spareGoods(world, tables, ownOutput(world,tables));
    reference(ctx, legGraph(tables), ({route:r,c}) => expected.push([
      r.nation,r.src,r.dst,r.good,r.legs,r.modes,r.dir,c.srcPrice,c.before,c.after,c.fx,c.tariff,
      c.subsidy,c.expTariff,c.impSub,c.border,c.landed,c.costUnit,c.costN
    ]), [offers], new Map(), spare);
    const winners = actual.results[pass];
    assert.equal(winners.length, expected.length, id + ' pass ' + pass);
    for (let i = 0; i < winners.length; i++) assert.deepEqual(winners[i], expected[i], id + ' winner ' + i);
    counts.push(winners.length);
  }
  console.log(id, offers.length, 'relay integers, winners before and after closures', counts);
}
