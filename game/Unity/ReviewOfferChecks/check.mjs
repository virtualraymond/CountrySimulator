import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { legGraph, goodFreight, ports, relayOffers } from '../../core/trade/legs.js';
import { pinRail } from '../../core/trade/rail.js';
import '../../core/stages/politics.js';

const cwd = import.meta.dirname;
const dir = resolve(process.argv[2] ?? resolve(cwd, '../Assets/StreamingAssets/Ledger'));
const read = name => readFileSync(resolve(dir, name));
const { nativeReview } = await import(pathToFileURL(resolve(dir,'Runtime/views/review-offers.mjs')));
const file = new URL('../../core/trade/traders.js', import.meta.url);
const source = readFileSync(file, 'utf8').replace(/from '([.][^']+)'/g,
  (_, path) => "from '" + new URL(path, file).href + "'") + `
export { makerStates, routeKey, ownOutput, spareGoods };
export function reference(ctx, ...args) {
  candidateUnits = true;
  try { withRates(ctx.world, () => reviewOffers(ctx, ...args)); }
  finally { candidateUnits = false; }
}`;
const { reference, makerStates, routeKey, ownOutput, spareGoods, offerPacket, TRADE } =
  await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
execFileSync('dotnet', ['build','-c','Release','--nologo','-p:NuGetAudit=false'], { cwd, stdio: 'inherit' });
for (const { id } of JSON.parse(read('catalog.json'))) {
  const tables = JSON.parse(read(id + '.runtime.json'));
  for (const t of Object.values(tables)) t.index = new Map(t.rows.map((r,i) => [r.id,i]));
  const world = decodeValue(JSON.parse(gunzipSync(read(id + '.opening.gz'))).state);
  const graph = legGraph(tables), { bulk } = goodFreight(tables), ctx = { world, tables };
  const goods = Array.from(bulk.keys()).filter(i => bulk[i] > 0);
  const owner = world.states.nation, cases = [], G = world.dims.nGoods;
  pinRail(world, tables, true);
  const makers = makerStates(world, tables), spare = spareGoods(world, tables, ownOutput(world,tables));
  function compare(chunks) {
    const byKey = new Map(world.trade.routes.map((r,i) => [r.key,i]));
    const expected = [], actual = [];
    reference(ctx, graph, c => expected.push(c), chunks, byKey, spare);
    const gen = nativeReview(ctx, c => actual.push(c), chunks, byKey, spare, makers, TRADE.KEEP);
    const first = gen.next();
    if (!chunks.some(a => a.length)) {
      assert.ok(first.done);
      assert.deepEqual(actual, expected);
      return;
    }
    assert.equal(first.value.phase, 'reviewOffers');
    cases.push({ packet: JSON.stringify(first.value.packet), gen, actual, expected });
  }
  compare([[]]);
  world.trade.network = true;
  const packet = offerPacket(ctx);
  if (packet) compare([relayOffers(packet,1,2),relayOffers(packet,0,2)]);

  // Price gradients and rival road/rail offers exercise reverse paths,
  // broken connections, ties, maker eligibility and live-route preference.
  const chunks = [[],[],[]];
  world.trade.routes = [];
  spare.fill(1);
  world.services.price.fill(.05);
  for (let i = 0; i < world.markets.pe.length; i++) world.markets.pe[i] = 1 + (i * 17 % 81);
  // The small opening slices may have no offers yet. Build actual relay
  // itineraries for several goods with cheap suppliers and competing buyers.
  world.markets.flowAvg.fill(0);
  for (let s = 0; s < owner.length; s++) for (const g of goods.slice(0,6))
    world.markets.flowAvg[s * G + g] = 1;
  const dense = offerPacket(ctx);
  if (dense) {
    dense.goods = dense.goods.filter(x => goods.slice(0,6).includes(x.g));
    for (const { g, ask, bid } of dense.goods) for (let s = 0; s < owner.length; s++)
      ask[s] = bid[s] = world.markets.pe[s * G + g] * world.nations.par[owner[s]];
    compare([relayOffers(dense,2,3),relayOffers(dense,0,3),relayOffers(dense,1,3)]);
  }
  for (let i = 0; i < graph.n; i++) {
    let src = graph.from[i], dst = graph.to[i], g = goods[i % goods.length];
    if (world.markets.pe[src*G+g] > world.markets.pe[dst*G+g]) [src,dst] = [dst,src];
    for (let m = 0; m <= 3; m++) chunks[(i+m)%3].push(g,dst,src,1,i,m,src);
    if (i % 5 === 0) {
      const nation = owner[dst], key = routeKey(tables,nation,src,dst,g);
      world.trade.routes.push({key,nation,src,dst,good:g,flow:1,legs:[i],modes:[0],dir:[src===graph.from[i]?1:-1]});
    }
  }
  const levels = ports(world, tables).levels;
  const harbors = Array.from(levels.keys()).filter(s => levels[s] > 0);
  for (const src of harbors) for (const dst of harbors.slice(0,4)) if (src !== dst)
    chunks[src%3].push(goods[0],dst,src,1,-1,5,src);
  compare(chunks);
  for (let i=0;i<graph.n;i+=9) world.legs.closed[i] = 1;
  for (let i=0;i<world.nations.tariffImp.length;i++) {
    world.nations.tariffImp[i] = i%7 - 3;
    world.nations.tariffExp[i] = (i*3)%7 - 3;
  }
  for (let i=0;i<world.nations.par.length;i++) world.nations.par[i] = .5 + i/9;
  world.trade.overrides = [{kind:'export_ban',nation:tables.nations.rows[0].id}];
  world.trade.exceptions = [{kind:'embargo',nation:tables.nations.rows[1].id,good:tables.goods.rows[goods[0]].id}];
  for (let i=0;i<spare.length;i+=3) spare[i] = 0;
  compare(chunks);
  world.trade.freeFreight = true;
  compare(chunks);
  const result = execFileSync('dotnet', ['bin/Release/net8.0/ReviewOfferChecks.dll', dir, id],
    { cwd, input: cases.map(c => c.packet).join('\n'), encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const results = result.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(results.length, cases.length);
  for (const [k, { gen, actual, expected }] of cases.entries()) {
    assert.ok(gen.next(results[k]).done);
    assert.equal(actual.length,expected.length);
    for (let i = 0; i < actual.length; i++) assert.deepEqual(actual[i], expected[i]);
  }
  console.log(id, cases.map(c => c.actual.length), 'winners in browser order');
}
