// Phase 3 package E: currencies, standards, bullion (core/finance/currency.js) against money.md s.1-3 and
// overseas.md s.5-6 worked numbers, on a hand-built two-nation world (finance stubs of other packages untouched).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as cur from '../core/finance/currency.js';
import { createRng } from '../core/rng.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const F = (n, v = 0) => new Float64Array(n).fill(v);
const REGIONS = ['old_realms', 'far_prairies', 'southern_isles', 'jade_coast'];

function setup({ rows = [{ id: 'a', goldMiner: true }, { id: 'b', monetaryStandard: 'Silver' }], year = 1836 } = {}) {
  const nN = rows.length;
  const world = {
    week: (year - 1836) * 52, startYear: 1836, dims: { nNations: nN, nGoods: 0 },
    nations: { par: F(nN, 1), ownersCash: F(nN) },
    banks: {
      gold: F(nN, 150), silver: F(nN), hoard: F(nN), hoardGold: F(nN), hoardSilver: F(nN),
      deposits: F(nN, 1000), foreign: F(nN), foreignBonds: F(nN), conf: F(nN, 60), panic: new Uint8Array(nN),
      loans: F(nN), bondsHeld: F(nN), cbDebt: F(nN), capital: F(nN), lossRing: F(nN * 12),
    },
    central: null, credit: { loans: [], bonds: [] }, buildings: [], flows: { bankOp: F(14 * nN) },
    continent: { overseas: { purse: F(4, 100), normalPurse: F(4, 100) } },
  };
  const tables = {
    nations: { rows, index: new Map(rows.map((r, i) => [r.id, i])) },
    overseas_regions: { rows: REGIONS.map((id) => ({ id })) },
  };
  const reasons = [], alerts = [];
  const ctx = {
    world, tables, date: { year },
    reason: (r) => reasons.push(r), alert: (a) => alerts.push({ week: world.week, ...a }),
  };
  cur.init(world, tables, createRng('p3-currency'));
  return { world, tables, ctx, reasons, alerts };
}

const metalGold = (w) => {
  let t = 0;
  for (let n = 0; n < w.dims.nNations; n++) t += w.banks.gold[n] + w.banks.hoardGold[n];
  for (const p of w.continent.overseas.purse) t += p;
  return t;
};

test('currency.init: standards, metal par, drawn windows, gold stock = Aurelith gold / 0.15 (money s.1, overseas s.5)', () => {
  const { world } = setup();
  assert.deepEqual([...world.nations.standard], [cur.STANDARD.GOLD, cur.STANDARD.SILVER]);
  close(world.nations.metalPar[1], 15.5);                 // par 1 kept: 15.5 silver x 1/15.5 = 1 gold
  close(world.nations.par[1], 1);
  assert.deepEqual([...world.nations.goldMiner], [1, 0]);
  const b = world.continent.bullion, p = b.plan;
  assert.ok(p.rushStart >= 1845 && p.rushStart <= 1852 && p.newFields >= 1890 && p.newFields <= 1898);
  assert.ok(p.islesStart >= 1849 && p.islesStart <= 1856 && p.oldRealmsGold >= 1870 && p.oldRealmsGold <= 1875);
  close(b.goldStock, 300 / 0.15);
  close(b.silverPrice, 1 / 15.5);
  assert.equal(b.era, 0);
  assert.equal(cur.standardOf('monetary_standard.paper_money'), cur.STANDARD.PAPER);
  assert.equal(cur.standardOf('Bimetallic'), cur.STANDARD.BIMETALLIC);
});

test('currency.weekly: timeline 2.2%/yr split 15% mine / 85% overseas, the purses their share of it 45-20-25-10; gold conserved (overseas s.5.3)', () => {
  const { world, ctx } = setup();
  const before = metalGold(world), stock = world.continent.bullion.goldStock;
  const purse0 = Array.from(world.continent.overseas.purse);
  cur.weekly(ctx);
  const week = stock * 0.022 / 52;                        // 2000 x 0.022 / 52 = 0.84615...
  const b = world.continent.bullion;
  close(b.timelineWeek, week);
  close(b.minedWeek, 0.15 * week);                        // goldMiner 1 = Aurelith's whole 15% share
  close(world.banks.gold[0], 150 + 0.15 * week);
  close(b.outputWeek, 0.85 * week);
  const shares = [0.25, 0.45, 0.20, 0.10];                // old_realms, far_prairies, southern_isles, jade_coast
  const k = cur.purseShare(world.continent.overseas, b);     // the purses' share of the overseas stock (19 Dec 2026)
  for (let r = 0; r < 4; r++) close(world.continent.overseas.purse[r] - purse0[r], 0.85 * week * k * shares[r]);
  close(world.flows.metalMade[cur.METAL.GOLD], 0.15 * week + 0.85 * week * k);
  close(metalGold(world) - before, world.flows.metalMade[cur.METAL.GOLD]); // bullion: start + made = end
  close(b.goldStock, stock + week);
});

test('currency.weekly: the Old Realms leave silver over 20 years, silver price 1/26 of the gap, silver par follows (s.6, s.3)', () => {
  const { world, ctx } = setup({ year: 1880 });
  const t0 = world.continent.bullion.plan.oldRealmsGold;
  assert.ok(t0 <= 1880);
  close(cur.leftSilverShare(world, t0 - 1), 0);            // a drift, never a jump: history 1871-93
  close(cur.leftSilverShare(world, t0), 0.6 / 20);
  close(cur.leftSilverShare(world, t0 + 19), 0.6);
  const left = 0.6 * (1880 - t0 + 1) / 20;
  close(cur.leftSilverShare(world, 1880), left);
  const sp0 = 1 / 15.5, target = 1 / (15.5 * (1 + 1.2 * left));
  cur.weekly(ctx);
  const sp1 = sp0 + (target - sp0) / 26;
  close(world.continent.bullion.silverPrice, sp1);
  close(world.nations.par[1], 15.5 * sp1);                // silver nation: metalPar x silver price
  close(world.nations.par[0], 1);                         // gold nation fixed
  // worked example: the Old Realms plus half of Aurelith (0.36 weight) leaving silver -> about 30 : 1
  close(cur.targetRatio(cur.COIN.OLD_REALMS + 0.5 * cur.COIN.AURELITH), 30.008, 1e-4);
});

test('currency.shipMetal: standard metal first, silver at the silver price; short vault paying overseas owes the rest', () => {
  const { world, ctx } = setup();
  const B = world.banks, sp = world.continent.bullion.silverPrice;
  B.silver[1] = 155; B.gold[1] = 5;                       // silver nation: 10 gold value in silver + 5 gold
  const shipped = cur.shipMetal(ctx, 1, 0, 12);
  close(shipped, 12);
  close(B.silver[1], 0); close(B.gold[1], 3);             // silver first (155 x 1/15.5 = 10), then 2 gold
  close(B.silver[0], 155); close(B.gold[0], 152);
  const before = metalGold(world);
  const purses = world.continent.overseas.purse.reduce((a, x) => a + x, 0);
  // gold nation pays overseas 200 gold with 152 in the vault: payAcross has credited the purses 200 as cash
  world.continent.overseas.purse[1] += 200;
  const got = cur.shipMetal(ctx, 0, -1, 200, 1);
  close(got, 152); close(B.gold[0], 0);
  close(world.continent.bullion.owed[0], 48);
  close(B.foreign[0], -48);                               // a liability to the overseas side, own currency (par 1)
  close(world.continent.overseas.purse.reduce((a, x) => a + x, 0), purses + 152);
  close(metalGold(world), before);                        // 152 left the vault, the purses kept 152: no gold made

});

test('currency: gold drain alert past 10% lost in 13 weeks; commands suspend gold, tech and reserve gates (money s.1, s.3)', () => {
  const { world, ctx, alerts } = setup();
  world.nations.goldMiner.fill(0);
  world.banks.gold[0] = 130;                              // lost 20 of 150 since the ring was filled at start
  cur.weekly(ctx);
  assert.equal(alerts.filter((a) => a.kind === 'gold-drain').length, 1);
  cur.weekly(ctx);
  assert.equal(alerts.filter((a) => a.kind === 'gold-drain').length, 1); // on change only

  cur.COMMANDS.setStandard(ctx, { kind: 'setStandard', nation: 'a', args: { standard: 'monetary_standard.paper_money' } });
  assert.equal(alerts.at(-1).code, 'tech');               // Paper money needs T-29 (no techs table: never known)
  cur.COMMANDS.suspendGold(ctx, { kind: 'crisisCard', nation: 'a' });
  assert.equal(world.nations.standard[0], cur.STANDARD.PAPER);
  world.banks.gold[0] = 300;                              // notes 1000: 300 < 1/3 x 1000
  cur.COMMANDS.setStandard(ctx, { kind: 'setStandard', nation: 'a', args: { standard: 'Gold standard' } });
  assert.equal(alerts.at(-1).code, 'reserves');
  world.banks.gold[0] = 340;
  cur.COMMANDS.setStandard(ctx, { kind: 'setStandard', nation: 'a', args: { standard: 'Gold standard' } });
  assert.equal(world.nations.standard[0], cur.STANDARD.GOLD);
  cur.COMMANDS.suspendGold(ctx, { kind: 'crisisCard', nation: 'b' });
  assert.equal(alerts.at(-1).code, 'not_gold');
});
