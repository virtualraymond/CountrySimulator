import { ports } from '../core/trade/legs.js';
import { railNet } from '../core/trade/rail.js';
import { bidPrice } from '../core/trade/overseas.js';
import { fx } from '../core/politics/principles.js';
import { encodeValue } from '../saves/codec.js';

// Search has already priced the kept destinations in its slice. After allocation
// only routes whose actual mode or capacity share changed need another quote.
export function* reprice(ctx, routes, inventory, changed = null) {
  const selected = [];
  for (let k = 0; k < routes.length; k++) {
    const r = routes[k];
    if (changed ? r.legMode && changed[k] : !(r.kept && inventory?.inSlice(r.dst))) selected.push(r);
  }
  if (!selected.length) return;
  const result = yield { phase: 'reprice', packet: priceInputs(ctx, selected) };
  install(selected, result);
}

function priceInputs({ world: w, tables }, routes) {
  const { nNations: N, nGoods: G } = w.dims;
  const p = ports(w, tables), nat = w.nations, d = w.diplo, ocean = w.continent?.overseas;
  const book = { nation: w.states.nation, servicePrice: w.services.price, steam: p.steam, free: p.free,
    par: nat.par, tariffLevel: nat.tariffLevel, tariffImp: nat.tariffImp, tariffExp: nat.tariffExp,
    union: d?.union, agree: d?.agree, warPts: d?.warPts, exceptions: w.trade.exceptions };
  if (d?.blocs?.length) book.tradeAdv = Float64Array.from({length:N}, (_, n) => fx(w, n, 'tradeAdv'));
  let size = routes.length * 37, rail = false, imports = false;
  for (const r of routes) {
    size += r.legs.length * 11;
    if (r.src < 0) imports = true;
    if (!p.free && !rail && (r.legMode ?? r.modes).includes(3)) rail = true;
  }
  if (rail) {
    const { cap, legacy, w: weights } = railNet(w, tables);
    Object.assign(book, { cap, legacy, w: weights });
  }
  if (imports && ocean) Object.assign(book, { side: ocean.side, ask: ocean.price });

  // A route header holds its endpoints, good and the two local price cells.
  // Each step is a signed leg index and one byte of modes and direction.
  // Only partial allocations carry a floating-point share.
  const bytes = Buffer.allocUnsafe(size);
  let i = 0;
  for (const r of routes) {
    i = bytes.writeInt16LE(r.nation, i);
    i = bytes.writeInt16LE(r.src, i);
    i = bytes.writeInt16LE(r.dst, i);
    i = bytes.writeUInt16LE(r.good, i);
    if (r.src >= 0) i = bytes.writeDoubleLE(w.markets.pe[r.src * G + r.good], i);
    const dst = r.dst >= 0 ? w.markets.pe[r.dst * G + r.good] : bidPrice(w, -1 - r.dst, r.good);
    i = bytes.writeDoubleLE(dst, i);
    i = bytes.writeUInt16LE(r.legs.length, i);
    i = bytes.writeInt16LE(r.sea?.port ?? -1, i);
    if (r.sea) {
      i = bytes.writeDoubleLE(r.sea.sailWeeks, i);
      bytes[i++] = r.sea.steam ? 1 : 0;
    }
    for (let j = 0; j < r.legs.length; j++) {
      const mode = r.legMode ? r.legMode[j] ?? 7 : r.modes[j];
      const share = r.legShare && r.legMode && mode !== 0 ? r.legShare[j] : 1;
      i = bytes.writeInt16LE(r.legs[j], i);
      bytes[i++] = r.modes[j] | (mode << 3) | (r.dir[j] > 0 ? 64 : 0) | (share !== 1 ? 128 : 0);
      if (share !== 1) i = bytes.writeDoubleLE(share, i);
    }
  }
  return { book: encodeValue(book), data: bytes.toString('base64', 0, i) };
}

function install(routes, result) {
  const bytes = Buffer.from(result.data, 'base64');
  let i = 0;
  const num = () => { const value = bytes.readDoubleLE(i); i += 8; return value; };
  for (const r of routes) {
    const flags = bytes[i++];
    r.landed = num();
    r.costUnit = num();
    r.costN = flags & 1 ? num() : r.costUnit;
    r.border = flags & 2 ? num() : 0;
    r.srcPrice = num();
    r.tariff = flags & 4 ? num() : 0;
    r.subsidy = flags & 8 ? num() : 0;
    r.expTariff = flags & 16 ? num() : undefined;
    r.impSub = flags & 32 ? num() : undefined;
    r.seaUnits = flags & 64 ? num() : 0;
    r.freightUnit = num();
    r.margin = num();
  }
  if (i !== bytes.length) throw Error('Route quote size mismatch');
}
