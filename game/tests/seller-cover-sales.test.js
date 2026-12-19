// A seller's normal cover is weeks of its OWN SALES (13-week average, starting at its output or landings), never of what it
// makes or lands (Raymond, 18 Dec 2026; design/markets-trade.md): a flood landed on slow sales reads as many weeks of cover,
// asks less and sells off; a seller selling all it makes keeps its price; a new seller starts at its output.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { shelfPrice, coverOf, etaOf, OUTPUT_WINDOW } from '../core/market/clearing.js';
import { noteSold } from '../core/production.js';
import { HOLDER } from '../core/money.js';
import { TRADE } from '../core/trade/traders.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables: AUR } = await loadTables(SRC);
const mk = () => createSim({ tables: AUR, seed: 'cover', startYear: 1836 });

test('a seller with no sales record starts at its output: in week 1 every ask reads its normal output', () => {
  // the start's stocks by the normal-cover rule: a settled start (startMeta.settledWeeks) loads the run's own sales records
  const meta = AUR.startMeta?.rows?.[0];
  const T = meta ? { ...AUR, startMeta: { ...AUR.startMeta, rows: [{ ...meta, settledWeeks: 0 }] } } : AUR;
  const sim = createSim({ tables: T, seed: 'cover', startYear: 1836 });
  let n = 0, bad = 0;
  const observe = { book(ctx, book) {
    if (book.isService) return;
    for (let j = 0; j < book.nSell; j++) {
      n++;
      if (Math.abs(book.sF[j] - book.sO[j]) > 1e-12 * Math.max(1, book.sO[j])) bad++;
    }
  } };
  runWeek(sim, { observe });
  assert.ok(n > 100, `only ${n} sell entries`);
  assert.equal(bad, 0, `${bad} of ${n} sellers' asks read something other than their output in week 1`);
  // and the averages now exist and move with sales
  const bd = sim.world.buildings.find((b) => Object.keys(b.soldAvg ?? {}).length);
  assert.ok(bd, 'no building recorded its sales');
});

test('a producer selling all it makes keeps its normal sales at its output, so its ask stays the normal price', () => {
  const bd = { outAvg: { grain: 40 } };
  for (let w = 0; w < 52; w++) noteSold(bd, 'grain', 40);   // the first note starts the average at what it sold
  assert.equal(bd.soldAvg.grain, 40);
  const g = AUR.goods.index.get('grain'), cov = coverOf(AUR)[g], eta = etaOf(AUR)[g];
  assert.equal(shelfPrice(10, eta, cov * bd.soldAvg.grain, bd.soldAvg.grain, cov), 10);
  // selling half of it: the average halves within the window and the same shelf asks less
  for (let w = 0; w < 4 * OUTPUT_WINDOW; w++) noteSold(bd, 'grain', 20);
  assert.ok(bd.soldAvg.grain < 21, `${bd.soldAvg.grain}`);
  assert.ok(shelfPrice(10, eta, cov * 40, bd.soldAvg.grain, cov) < 10);
});

test('a flooded trader asks below its landed cost, sells off, and its imports stop', () => {
  const sim = mk(), w = sim.world, nG = w.dims.nGoods, nS = w.dims.nStates;
  for (let i = 0; i < 3; i++) runWeek(sim);
  // a live import route between two states, with the trader's landed shelf there (a route from an overseas region shrinks by a
  // quarter a week instead, markets s.4.3, so it cannot stop within the 8 weeks)
  const tr = w.trade;
  const k = (r) => (r.nation * nS + r.dst) * nG + r.good;
  const r = tr.routes
    .filter((x) => typeof x.dst === 'number' && x.dst >= 0 && typeof x.src === 'number' && x.src >= 0 && x.avg > 0 && x.costUnit > 0 && tr.inAvg[k(x)] > 0 && tr.soldAvg[k(x)] > 0)
    .sort((a, b) => b.avg - a.avg)[0];
  assert.ok(r, 'no live import route');
  const K = k(r), i = r.dst * nG + r.good, inflow = Math.max(tr.inAvg[K], r.avg);
  // flood: 300 weeks of its inflow land on its shelf at once (moved in with the stock ledger, as initTraderStocks does)
  const add = 300 * inflow;
  tr.held[K] += add; w.stocks.qty[i] += add;
  const heldAt = tr.held[K], flow0 = r.flow;
  let sold = 0, minP = Infinity;
  const observe = { book(ctx, book) {
    if (book.isService || book.state !== r.dst || book.item !== r.good) return;
    for (let j = 0; j < book.nSell; j++) if (book.sType[j] === HOLDER.TRADER && book.sId[j] === r.nation) sold += book.sGot[j];
    minP = Math.min(minP, book.pStar);
  } };
  for (let wk = 0; wk < 8; wk++) runWeek(sim, { observe });
  assert.ok(minP < r.costUnit, `the flooded market's price ${minP} never fell below the landed cost ${r.costUnit}`);
  assert.ok(sold > 8 * inflow, `it sold ${sold}, no more than its inflow over 8 weeks (${8 * inflow}): the flood did not sell off`);
  assert.ok(tr.held[K] < heldAt, 'the shelf did not shrink');
  const live = tr.routes.filter((x) => x.nation === r.nation && x.dst === r.dst && x.good === r.good && x.src >= 0);   // overseas routes shrink a quarter a week (above)
  const flowNow = live.reduce((t, x) => t + (x.flow > 0 ? x.flow : 0), 0);
  // a losing route shrinks by a quarter a week (markets s.4.3): after the 8 weeks at most (1 - SHRINK)^8 of its flow is left
  assert.ok(flowNow <= Math.pow(1 - TRADE.SHRINK, 8) * Math.max(flow0, r.avg) + 1e-9, `imports kept coming: flow ${flowNow} (was ${flow0})`);
});
