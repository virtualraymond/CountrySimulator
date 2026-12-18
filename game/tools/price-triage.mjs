// Price-triage recorder: logs who posts every buy and sell order per market, plus buildings, routes, politics and
// transit, for a run of N weeks. Output: JSONL (see the header of each record type below). Read-only observer.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { HOLDER } from '../core/money.js';
import { CONSTRUCTION } from '../core/finance/construction.js';
import { isRegionEnd, regionOf } from '../core/trade/traders.js';
import { at } from '../core/state.js';
import { PRICE } from '../core/market/clearing.js';

const r4 = (x) => (typeof x === 'number' && Number.isFinite(x) ? Number(x.toPrecision(4)) : x);
const add = (o, k, v) => { if (v !== 0) o[k] = (o[k] ?? 0) + v; };
const rnd = (o) => { for (const k of Object.keys(o)) { o[k] = r4(o[k]); if (o[k] === 0) delete o[k]; } return o; };
const here = new URL('../', import.meta.url);

/** runTriage({ weeks, freeFreight, banPrivate, eventsOff, out, seed }) -> { out, weeks, lines, seconds } */
export async function runTriage({ weeks = 52, freeFreight = false, banPrivate = false, eventsOff = true, out = null, seed = '1' } = {}) {
  const t0 = Date.now();
  const { tables, hash } = await loadTables([new URL('data/tables/', here), new URL('data/aurelith/', here)]);
  const sim = createSim({ tables, tablesHash: hash, seed, startYear: 1836 });
  const w = sim.world;
  if (freeFreight) w.trade.freeFreight = true;
  if (banPrivate) w.invest.banPrivate = 1;
  w.politics.eventsOff = eventsOff ? 1 : 0;
  const stateIds = tables.states.rows.map((r) => r.id), goodIds = tables.goods.rows.map((r) => r.id);
  const endId = (x) => (isRegionEnd(x) ? `R${regionOf(x)}` : stateIds[x]);
  if (!out) {
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    out = fileURLToPath(new URL(`../logs/triage/run-${ts}.jsonl`, here));
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const fd = fs.openSync(out, 'w');
  let lines = 0;
  const put = (o) => { fs.writeSync(fd, JSON.stringify(o) + '\n'); lines++; };
  put({ t: 'meta', weeks, seed, switches: { freeFreight, banPrivate, eventsOff }, states: stateIds, goods: goodIds });

  let wk = 0, mkts = [], blds = new Map();
  const bld = (b) => {
    let e = blds.get(b);
    if (!e) { e = { made: {}, sold: {}, in: {} }; blds.set(b, e); }
    return e;
  };
  const observe = {
    book(ctx, book) {
      if (book.isService) return;
      const s = book.state, g = book.item, gid = goodIds[g], i = at(w, s, g);
      const sells = {}, buys = {}, got = {};
      for (let k = 0; k < book.nSell; k++) {
        const ty = book.sType[k], q = book.sQty[k];
        const c = ty === HOLDER.BUILDING ? 'bld' : ty === HOLDER.TRADER ? 'trd' : ty === HOLDER.OVERSEAS ? 'ovs' : 'other';
        add(sells, c, q);
        if (ty === HOLDER.BUILDING) { const e = bld(book.sId[k]); add(e.made, gid, q); add(e.sold, gid, book.sGot[k]); e.s = s; }
      }
      for (let k = 0; k < book.nBuy; k++) {
        const ty = book.bType[k], q = book.bQty[k], got1 = book.bGot[k], tag = book.bTag[k];
        let c;
        if (ty === HOLDER.BUILDING) {
          if (tag === -1) c = 'upk'; else if (tag === -2) c = 'cart';
          else c = ctx.world.buildings[book.bId[k]]?.type === CONSTRUCTION ? 'sector' : 'in';
          const e = bld(book.bId[k]); e.s = s;
          const prev = e.in[gid] ?? [0, 0, 0];
          e.in[gid] = [prev[0] + q, prev[1] + got1, Math.max(prev[2], book.bBid[k])];
        } else c = ty === HOLDER.HOUSEHOLDS ? 'hh' : ty === HOLDER.OWNERS ? 'own' : ty === HOLDER.TREASURY ? 'store'
          : ty === HOLDER.TRADER ? 'trd' : ty === HOLDER.SITE ? 'site' : ty === HOLDER.OVERSEAS ? 'ovs' : 'other';
        add(buys, c, q); add(got, c, got1);
      }
      if (!book.nSell && !book.nBuy) return;
      const p0 = w.markets.price[i], base = w.markets.base ? w.markets.base[i] : (tables.goods.rows[g].basePrice ?? 1);
      mkts.push({ t: 'mkt', w: wk, s: stateIds[s], g: gid, i, p0: r4(p0), base: r4(base),
        buy: r4(book.buyTotal), sell: r4(book.sellTotal), rat: p0 >= base * PRICE.CEIL && book.buyTotal > book.sellTotal,
        sells: rnd(sells), buys: rnd(buys), got: rnd(got) });
    },
  };

  for (let n = 0; n < weeks; n++) {
    wk = w.week; mkts = []; blds = new Map();
    runWeek(sim, { observe });
    for (const m of mkts) {
      const { i, ...rest } = m;
      put({ t: 'mkt', w: rest.w, s: rest.s, g: rest.g, p: r4(w.markets.price[i]), p0: rest.p0, base: rest.base,
        band: w.markets.band[i], buy: rest.buy, sell: rest.sell, rat: rest.rat, sells: rest.sells, buys: rest.buys, got: rest.got });
    }
    for (const [b, e] of blds) {
      const bd = w.buildings[b];
      if (!bd) continue;
      const inn = {};
      for (const g of Object.keys(e.in)) inn[g] = e.in[g].map(r4);
      put({ t: 'bld', w: wk, b, id: bd.id, type: bd.type, s: stateIds[bd.state ?? e.s], m: bd.method ?? null, run: r4(bd.run),
        cap: r4(bd.capacity), made: rnd(e.made), sold: rnd(e.sold), in: inn, cash: r4(bd.cash) });
    }
    for (const r of w.trade.routes) {
      if (!(r.flow > 0) && !r.kept) continue;
      put({ t: 'route', w: wk, key: r.key, n: tables.nations.rows[r.nation ?? r.n]?.id ?? r.key.split(':')[0], src: endId(r.src), dst: endId(r.dst),
        g: goodIds[r.good], flow: r4(r.flow), target: r4(r.target), arrived: r4(r.arrived ?? 0), kept: !!r.kept, margin: r4(r.margin) });
    }
    const P = w.politics;
    put({ t: 'pol', w: wk, strikes: (P.strikes ?? []).filter((x) => x.until > w.week).map((x) => stateIds[x.state]), mods: (P.mods ?? []).length });
    const { nStates, nGoods } = w.dims, tr = w.stocks.inTransit;
    for (let s = 0; s < nStates; s++) for (let g = 0; g < nGoods; g++) {
      const q = tr[at(w, s, g)];
      if (q > 0) put({ t: 'tr', w: wk, s: stateIds[s], g: goodIds[g], q: r4(q) });
    }
  }
  fs.closeSync(fd);
  return { out, weeks, lines, seconds: Number(((Date.now() - t0) / 1000).toFixed(1)) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const a = process.argv.slice(2), val = (k) => { const j = a.indexOf(k); return j >= 0 ? a[j + 1] : undefined; };
  const res = await runTriage({
    weeks: Number(val('--weeks') ?? 52), freeFreight: a.includes('--free-freight'), banPrivate: a.includes('--ban-private'),
    eventsOff: (val('--events') ?? 'off') !== 'on', out: val('--out') ? path.resolve(val('--out')) : null,
  });
  console.log(`${res.out} weeks=${res.weeks} lines=${res.lines} seconds=${res.seconds}`);
}
