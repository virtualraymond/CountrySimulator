import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue, encodeValue } from '../../saves/codec.js';
import { routeCosts } from '../../core/trade/traders.js';
import { legGraph, ports, goodFreight } from '../../core/trade/legs.js';
import { pinRail, railNet } from '../../core/trade/rail.js';
import { fx } from '../../core/politics/principles.js';
import '../../core/stages/politics.js';

const cwd = import.meta.dirname;
const dir = resolve(process.argv[2] ?? resolve(cwd, '../Assets/StreamingAssets/Ledger'));
const read = name => readFileSync(resolve(dir, name));
execFileSync('dotnet', ['build','-c','Release','--nologo','-p:NuGetAudit=false'], { cwd, stdio: 'inherit' });
for (const { id } of JSON.parse(read('catalog.json'))) {
  const tables = JSON.parse(read(id + '.runtime.json'));
  for (const t of Object.values(tables)) t.index = new Map(t.rows.map((r,i) => [r.id,i]));
  const world = decodeValue(JSON.parse(gunzipSync(read(id + '.opening.gz'))).state);
  const graph = legGraph(tables), { bulk } = goodFreight(tables);
  const { nNations: N, nStates: S, nGoods: G } = world.dims;
  const goods = Array.from(bulk.keys()).filter(i => bulk[i] > 0);
  const nat = world.nations, D = world.diplo, owner = world.states.nation;
  const cases = [];
  pinRail(world, tables, true);
  const rail = railNet(world, tables);
  function book() {
    const ocean = world.continent?.overseas, { steam, free } = ports(world, tables);
    const data = { nation: owner, pe: world.markets.pe, servicePrice: world.services.price,
      cap: rail.cap, w: rail.w, legacy: rail.legacy, steam, free, par: nat.par,
      ask: ocean?.price, side: ocean?.side, tariffLevel: nat.tariffLevel, tariffImp: nat.tariffImp, tariffExp: nat.tariffExp,
      exceptions: world.trade.exceptions, union: D.union, agree: D.agree, warPts: D.warPts,
      tradeAdv: Float64Array.from({ length: N }, (_, n) => fx(world, n, 'tradeAdv')) };
    cases.push(JSON.stringify({book:encodeValue(data)}));
  }
  function compare({ nation, src, dst, good, legs, modes, dir, legMode, legShare, sea }) {
    const route = { nation, src, dst, good, legs, modes, dir, legMode, legShare, sea };
    const quote = routeCosts({ world, tables }, route, graph);
    cases.push(JSON.stringify({ route, quote }, (_, v) => typeof v === 'number' && !Number.isFinite(v) ? String(v) : v));
  }
  book();
  for (const r of world.trade.routes) compare(r);

  // Fixed stress books exercise every division of rail ownership, currency,
  // treaty reductions, retaliation, both directions of subsidies and free freight.
  for (let i = 0; i < world.services.price.length; i++) world.services.price[i] = .37 + i % 67 / 11;
  for (let i = 0; i < N; i++) {
    nat.par[i] = .41 + i / 29;
    nat.tariffLevel[i] = i % 3;
  }
  for (let i = 0; i < N * G; i++) {
    nat.tariffImp[i] = i % 7 - 3;
    nat.tariffExp[i] = (i * 3) % 7 - 3;
  }
  D.union.fill(-1);
  D.union[0] = D.union[1] = 1;
  D.blocs = [{ leader: 1, members: [0,1], principles: { external_trade: 2 } }];
  D.warPts = [];
  for (let i = 0; i < N * N; i++) D.agree[i] = i % 3;
  for (let i = 0; i < graph.n; i++) {
    rail.cap[i] = i % 11 ? 10 : 0;
    rail.legacy[i] = i % 13 === 0 ? 1 : 0;
    rail.w[2 * i] = i % 5 / 4;
    rail.w[2 * i + 1] = 1 - rail.w[2 * i];
  }
  // The original quotes cached sellers against the opening weights.
  rail.sellers.clear();
  const routes = [];
  for (let i = 0; i < graph.n; i++) {
    const src = graph.from[i], dst = graph.to[i], good = goods[i % goods.length];
    const a = owner[src], b = owner[dst];
    if (i % 5 === 0) D.warPts.push({ importer: b, exporter: a, good });
    if (i % 37 === 0) world.trade.exceptions.push({ nation: tables.nations.rows[b].id, good: tables.goods.rows[good].id, kind: 'embargo' });
    routes.push({ nation: b, src, dst, good, legs: [i], modes: [3], dir: [1],
      legMode: [i % 9 === 0 ? 0 : 3], legShare: [i % 8 / 7] });
    routes.push({ nation: a, src: dst, dst: src, good, legs: [i], modes: [i % 3], dir: [-1] });
  }
  for (let s = 0; s < S; s++) {
    const dst = (s + 2) % S, good = goods[s % goods.length];
    routes.push({ nation: owner[dst], src: s, dst, good, legs: [s,-1,dst], modes: [4,5,4], dir: [1,1,1],
      sea: { port: dst, sailWeeks: 5.5, region: null, steam: !!(s % 2) } });
  }
  for (const free of [false, true]) {
    world.trade.freeFreight = free;
    book();
    for (const r of routes) compare(r);
    for (const r of world.trade.routes) if (r.src < 0 || r.dst < 0) compare(r);
  }
  const result = execFileSync('dotnet', ['bin/Release/net8.0/RouteCostChecks.dll', dir, id],
    { cwd, input: cases.join('\n'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  console.log(result.trim());
}
