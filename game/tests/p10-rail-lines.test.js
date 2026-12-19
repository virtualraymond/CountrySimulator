// P10 rail lines (specs/P10-rail-lines.md): track levels owned on legs, capacity from the owning railways, sellers,
// builders value only traffic the lines cannot carry.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables, DEFAULT_TABLES_URL } from '../data/load.js';
import { createWorld } from '../core/state.js';
import * as legs from '../core/trade/legs.js';
import * as rail from '../core/trade/rail.js';
import { candidates, init as initInvest } from '../core/finance/investment.js';
import * as stateBuild from '../core/fiscal/statebuild.js';

const AURELITH = new URL('../data/aurelith/', import.meta.url);
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const full = async () => {
  const { tables } = await loadTables([DEFAULT_TABLES_URL, AURELITH]);
  return { tables, world: createWorld(tables) };
};
// the frozen start's railways may be decayed or mothballed (warm-up of 16 Dec 2026: 0.17 levels, mothballed): the
// mechanics tests below set every railway to one open level, as the hand-made start had
const openRails = (world) => {
  for (const bd of world.buildings) if (bd.type === 'railway') { bd.capacity = 1; bd.built = 1; bd.mothballed = false; bd.moth = 0; }
  return world;
};
const legOf = (tables, a, b) => tables.legs.index.get(`${a}-${b}`) ?? tables.legs.index.get(`${b}-${a}`);
const ctxOf = (world, tables) => ({ world, tables, reason() {}, scratch: {} });

test('start: each 1836 line is owned by the end with a railway; capacity = output / (T x 0.125) (s.3, s.7)', async () => {
  const { tables, world } = await full();
  const G = legs.legGraph(tables), N = rail.railNet(world, tables), s = (id) => tables.states.index.get(id);
  assert.ok(rail.linesOn(world, tables));
  for (const [a, b] of [['elelard', 'halsund'], ['wentaveck', 'ethay']]) {
    const l = legOf(tables, a, b), lv = world.legs.railLevels[l];
    assert.equal(world.legs.railOwn[2 * l] + world.legs.railOwn[2 * l + 1], lv);
    const owner = world.legs.railOwn[2 * l] > 0 ? G.from[l] : G.to[l];
    assert.ok(owner === s('elelard') || owner === s('ethay'));
    close(N.cap[l], N.out[owner] / (N.size[l] * legs.MODE_FACTOR.rail));   // only line of its owner: T = size x lv
    assert.equal(N.legacy[l], 0);
  }
  // one new level, rolling stock to match: capacity per level = bulkPerLevel on every terrain
  assert.ok(rail.bulkPerLevel(tables) > 0);
});

test('a state that lays a second line shares its rolling stock by track (levels x size)', async () => {
  const { tables, world } = await full();
  const el = tables.states.index.get('elelard'), N0 = rail.railNet(world, tables);
  const l1 = legOf(tables, 'elelard', 'halsund');
  const other = rail.legsAt(world, tables, el).find((x) => x.leg !== l1);
  assert.ok(other, 'elelard has a second leg that takes rail');
  rail.addLevels(world, tables, other.leg, other.end, 1);
  const N = rail.railNet(world, tables);
  // the state's freight output is spent in full: sum of cap x size x 0.125 = output, split by track
  close((N.cap[l1] * N.size[l1] + N.cap[other.leg] * N.size[other.leg]) * legs.MODE_FACTOR.rail, N0.out[el]);
  const T = N.size[l1] * world.legs.railLevels[l1] + other.size;
  close(N.cap[other.leg], N.out[el] / (T * legs.MODE_FACTOR.rail));
  assert.equal(N.levels[other.leg], 1);
});

test('both ends own levels: both railways sell, weights by capacity; legacy leg sells at its start', async () => {
  const { tables, world } = await full();
  openRails(world);
  const G = legs.legGraph(tables), l = legOf(tables, 'elelard', 'halsund');
  const fromS = G.from[l], toS = G.to[l];
  const own0 = world.legs.railOwn[2 * l];
  const ownerEnd = own0 > 0 ? 0 : 1;
  // no railway at the other end: levels it lays carry nothing (no rolling stock)
  rail.addLevels(world, tables, l, 1 - ownerEnd, 1);
  const N = rail.railNet(world, tables);
  assert.equal(N.w[2 * l + ownerEnd], 1);
  const sl = rail.sellers(world, tables, l, toS);
  assert.equal(sl.length, 1);
  assert.equal(sl[0][0], ownerEnd === 0 ? fromS : toS);
  // legacy: a map level with no owner
  const lg = rail.legsAt(world, tables, fromS).find((x) => x.leg !== l && world.legs.railLevels[x.leg] === 0);
  if (lg) {
    world.legs.railLevels[lg.leg] = 2;
    const N2 = rail.railNet(world, tables);
    assert.equal(N2.legacy[lg.leg], 1);
    assert.equal(N2.cap[lg.leg], 2000);
    assert.deepEqual(rail.sellers(world, tables, lg.leg, 7), [[7, 1]]);
  }
});

test('builders: no gap, no railway candidate; a gap gives a leg candidate capped at the gap; finished site lays track', async () => {
  const { tables, world } = await full();
  if (!world.invest) initInvest(world, tables);
  const ctx = ctxOf(world, tables);
  const n = world.states.nation[tables.states.index.get('elelard')];
  const T05 = tables.techs.index.get('T-05');   // railways need T-05 Locomotive lines
  world.nations.tech ??= new Uint8Array(world.dims.nNations * tables.techs.rows.length);
  world.nations.tech[n * tables.techs.rows.length + T05] = 1;
  const railC = () => candidates(ctx, n).filter((c) => c.type === 'railway');
  assert.equal(railC().length, 0, 'no traffic: no railway is worth building');
  const s = tables.states.index.get('elelard'), x = rail.legsAt(world, tables, s).find((y) => world.legs.railLevels[y.leg] === 0);
  const b1 = rail.bulkPerLevel(tables);
  world.legs.want[x.leg] = 2.5 * b1;
  assert.ok(railC().every((c) => c.leg === x.leg));   // either end of the leg may build it (decision 4)
  const cs = railC().filter((c) => c.state === s);
  assert.equal(cs.length, 1);
  assert.equal(cs[0].leg, x.leg);
  close(cs[0].maxSize, x.size * 2.5);
  // fill of a new level is full here: expected profit per unit = 52 x margin x confK, so it carries the margin's sign
  // (at the 1836 start engines sell above base in most states, so a new line may not pay yet)
  assert.ok(Number.isFinite(cs[0].perUnit.exp) && cs[0].perUnit.rev > 0);
  assert.equal(Math.sign(cs[0].perUnit.exp), Math.sign(cs[0].perUnit.bal));
  // a finished site of 2 levels on the leg
  rail.finishSite(world, tables, { type: 'railway', leg: x.leg, end: x.end, size: 2 * x.size });
  close(world.legs.railOwn[2 * x.leg + x.end], 2);
  // state build: a railway names a leg at the state, or the leg with the most unmet traffic
  const code = stateBuild.check(ctx, n, { state: 'elelard', type: 'railway', leg: 'no-such-leg' });
  assert.ok(code === 'bad_leg' || code === 'locked', code);   // locked until the railway tech
});

test('allocateCapacity: rail requests in bulk-units; traffic average follows road and rail orders', async () => {
  const { tables, world } = await full();
  openRails(world);
  const l = legOf(tables, 'elelard', 'halsund'), G = legs.legGraph(tables);
  const bulk = legs.goodFreight(tables).bulk;
  const g = bulk.indexOf(Math.max(...bulk));
  const cap = rail.railCap(world, tables, l);
  const order = 2 * cap / bulk[g];
  const route = { good: g, order, legs: Int32Array.of(l), modes: Int8Array.of(legs.MODE.RAIL), dir: Int8Array.of(1), src: G.from[l], dst: G.to[l] };
  world.legs.want.fill(0);
  legs.allocateCapacity(world, tables, [route]);
  close(world.legs.want[l], rail.WANT_EMA * order * bulk[g]);
  close(world.legs.railBulk[l], cap);
  close(route.legShare[0], 0.5);
  close(world.legs.used[l * legs.MODE_IDS.length + legs.MODE.RAIL], cap);
});

test('allocateCapacity: goods still waiting for freight count against the leg, as freight is bought for them (19 Dec 2026)', async () => {
  const { tables, world } = await full();
  openRails(world);
  const l = legOf(tables, 'elelard', 'halsund'), G = legs.legGraph(tables);
  const bulk = legs.goodFreight(tables).bulk;
  const g = bulk.indexOf(Math.max(...bulk));
  const cap = rail.railCap(world, tables, l);
  // this week's order is a tenth of the leg, the goods waiting from earlier weeks the rest of twice the leg
  const order = 0.2 * cap / bulk[g], waiting = 1.8 * cap / bulk[g];
  const route = { good: g, order, waiting, legs: Int32Array.of(l), modes: Int8Array.of(legs.MODE.RAIL), dir: Int8Array.of(1), src: G.from[l], dst: G.to[l] };
  world.legs.want.fill(0);
  legs.allocateCapacity(world, tables, [route]);
  close(route.legShare[0], 0.5);   // was 1: the order alone fit, and the waiting goods bought rail freight that was not there
  close(world.legs.railBulk[l], cap);
  close(world.legs.want[l], rail.WANT_EMA * (order + waiting) * bulk[g]);   // the traffic investors see includes them
});

test('a government railway order starts one site per stretch of the line; together they lay the order (buildings-construction.md)', async () => {
  const { tables } = await loadTables([DEFAULT_TABLES_URL, AURELITH]);
  const { createSim } = await import('../core/tick.js');
  const world = createSim({ tables, tablesHash: 'h', seed: '1', startYear: 1836 }).world;
  const ctx = ctxOf(world, tables);
  const s = tables.states.index.get('elelard'), n = world.states.nation[s];
  const T05 = tables.techs.index.get('T-05');
  world.nations.tech ??= new Uint8Array(world.dims.nNations * tables.techs.rows.length);
  world.nations.tech[n * tables.techs.rows.length + T05] = 1;
  const x = rail.legsAt(world, tables, s).filter((y) => y.size >= 1.5).sort((a, b) => b.size - a.size)[0];
  assert.ok(x, 'a leg of size 1.5 or more at the state');
  const F = stateBuild.ensureState(world);
  F.queue.length = 0;
  F.queue.push({ nation: n, state: s, type: 'railway', size: 1, week: world.week, priority: 0, leg: x.leg, end: x.end });
  const before = world.sites?.length ?? 0;
  stateBuild.startQueued(ctx, n);
  const made = (world.sites ?? []).slice(before).filter((y) => y.leg === x.leg);
  const size = rail.legSize(world, tables, x.leg);
  assert.equal(made.length, Math.max(1, Math.round(size)), 'one site per stretch');
  close(made.reduce((a, y) => a + y.size, 0), size);
  const own0 = world.legs.railOwn[2 * x.leg + x.end];
  for (const y of made) rail.finishSite(world, tables, y);
  close(world.legs.railOwn[2 * x.leg + x.end] - own0, 1);
});
