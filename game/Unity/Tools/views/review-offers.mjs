import { ports, legGraph, legCapacity } from '../core/trade/legs.js';
import { railNet } from '../core/trade/rail.js';
import { fx } from '../core/politics/principles.js';
import { encodeValue } from '../saves/codec.js';

// The offer network is state-to-state only. Send relay records in worker
// order, alongside the indexed incumbents with live traffic on this slice.
export function* nativeReview(ctx, keepRoute, chunks, byKey, spare, makers, keep) {
  const words = chunks.reduce((total, chunk) => total + chunk.length, 0);
  if (!words) return;
  const { world: w, tables } = ctx, { nNations: N } = w.dims;
  const p = ports(w, tables), nat = w.nations, d = w.diplo, rail = railNet(w, tables);
  const book = { nation: w.states.nation, pe: w.markets.pe, servicePrice: w.services.price,
    steam: p.steam, free: p.free, cap: rail.cap, legacy: rail.legacy, w: rail.w,
    par: nat.par, tariffLevel: nat.tariffLevel, tariffImp: nat.tariffImp, tariffExp: nat.tariffExp,
    union: d?.union, agree: d?.agree, warPts: d?.warPts, exceptions: w.trade.exceptions };
  if (d?.blocs?.length) book.tradeAdv = Float64Array.from({length:N}, (_, n) => fx(w, n, 'tradeAdv'));
  const open = new Uint8Array(legGraph(tables).n);
  for (let i = 0; i < open.length; i++) for (let m = 0; m <= 3; m++)
    if (legCapacity(w, tables, i, m) > 0) open[i] |= 1 << m;
  const sell = new Uint8Array(spare.length);
  for (let i = 0; i < sell.length; i++) sell[i] = spare[i] > 0 || makers[i] ? 1 : 0;
  const old = [];
  let size = words * 2;
  for (const [key, index] of byKey) {
    const r = w.trade.routes[index];
    if (!(r.flow > 0) || r.src < 0 || r.dst < 0 || r.nation !== w.states.nation[r.dst]) continue;
    if (key !== tables.nations.rows[r.nation].id + ':' + tables.states.rows[r.src].id + '>' +
      tables.states.rows[r.dst].id + ':' + tables.goods.rows[r.good].id) continue;
    old.push(r);
    size += 8 + 11 * r.legs.length;
  }
  const bytes = Buffer.allocUnsafe(size);
  let pos = 0;
  const int = v => { pos = bytes.writeInt16LE(v, pos); };
  for (const r of old) {
    int(r.good); int(r.dst); int(r.src); int(r.legs.length);
    for (let i = 0; i < r.legs.length; i++) {
      const mode = r.legMode ? r.legMode[i] ?? 7 : r.modes[i];
      const share = r.legShare && r.legMode && mode !== 0 ? r.legShare[i] : 1;
      int(r.legs[i]);
      bytes[pos++] = r.modes[i] | (mode << 3) | (r.dir[i] > 0 ? 64 : 0) | (share !== 1 ? 128 : 0);
      if (share !== 1) pos = bytes.writeDoubleLE(share, pos);
    }
  }
  for (const a of chunks) for (let i = 0; i < a.length; i++) int(a[i]);
  const result = yield { phase: 'reviewOffers', packet: { keep, old: old.length,
    book: encodeValue(book), overrides: w.trade.overrides, data: bytes.toString('base64', 0, pos),
    open: Buffer.from(open).toString('base64'), sell: Buffer.from(sell).toString('base64'),
    ports: Buffer.from(Uint8Array.from(p.levels, x => x > 0 ? 1 : 0)).toString('base64') } };
  applyWinners(w, keepRoute, result);
}

function applyWinners(w, keepRoute, result) {
  const data = Buffer.from(result.data, 'base64');
  let pos = 0;
  const int = () => { const n = data.readInt16LE(pos); pos += 2; return n; };
  const num = () => { const n = data.readDoubleLE(pos); pos += 8; return n; };
  while (pos < data.length) {
    const good = int(), dst = int(), src = int(), count = int();
    const route = { nation: w.states.nation[dst], src, dst, good, legs: [], modes: [], dir: [], sea: null };
    for (let i = 0; i < count; i++) {
      route.legs.push(int());
      const code = data[pos++];
      route.modes.push(code & 7);
      route.dir.push((code >> 3) - 1);
    }
    const flags = data[pos++];
    const c = { srcPrice: num(), before: num(), after: num(), seaUnits: 0, fx: flags & 1 ? num() : 1,
      tariff: flags & 2 ? num() : 0, subsidy: flags & 4 ? num() : 0, expTariff: flags & 8 ? num() : 0,
      impSub: flags & 16 ? num() : 0, border: flags & 32 ? num() : 0, landed: num(), costUnit: num() };
    c.costN = c.costUnit;
    keepRoute({ route, c });
  }
}
