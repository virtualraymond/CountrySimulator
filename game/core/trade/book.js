// Bilateral trade book (specs/INDEX.md R15; written in wave 0, owned by P5-politics afterwards).
// One record of goods trade between nations, in gold value: importer x exporter x good. Fed by traders.dispatch at
// the border (where the tariff is charged; every cross-border dispatch between two nations, tariff or not), rolled
// at each month end by the politics slot (tick.js) before research and politics read it.
//
// world.trade.book (saved):
//   month  F64 nN x nN x nG   this month so far: [(importer x nN + exporter) x nG + g]
//   ring   F64 12 x nN x nN x nG   the last 12 closed months, slot = calendar month (0..11)
//   year   F64 nN x nN x nG   sum of ring (the last 12 closed months)
// Overseas regions are not nations: trade with them is not booked here.

/** initBook(world): world.trade.book with zero arrays (called by createWorld after initTrade). */
export function initBook(world) {
  const nN = world.dims.nNations, nG = world.dims.nGoods, cells = nN * nN * nG;
  world.trade ??= {};
  world.trade.book = { month: new Float64Array(cells), ring: new Float64Array(12 * cells), year: new Float64Array(cells) };
}

/** bookIndex(world, importer, exporter, g) -> index into book.month / book.year. */
export const bookIndex = (world, importer, exporter, g) =>
  (importer * world.dims.nNations + exporter) * world.dims.nGoods + g;

/** noteTrade(world, importer, exporter, g, gold): a dispatch of gold value `gold` of good g from exporter to importer. */
export function noteTrade(world, importer, exporter, g, gold) {
  const b = world.trade?.book;
  if (!b || !(gold > 0) || importer < 0 || exporter < 0 || importer === exporter) return;
  b.month[bookIndex(world, importer, exporter, g)] += gold;
}

// Daily preparation has no visible effect. Closed months cannot change
// until roll. The open month can still receive day-seven dispatches.
// A restored book has no scratch data and uses the original full roll.
const pending = new WeakMap();

export function prepareRoll(world, month, day) {
  const b = world.trade?.book;
  if (!b || b.month.length === 0) return;
  const cells = b.month.length;
  if (day === 0) pending.set(b, { month, day: 0, open: new Float64Array(cells), year: new Float64Array(cells) });
  const p = pending.get(b);
  if (!p || p.day !== day || p.month !== month) return;
  const from = Math.floor(day * cells / 6), end = Math.floor((day + 1) * cells / 6);
  p.open.set(b.month.subarray(from, end), from);
  for (let m = 0; m < 12; m++) {
    const row = m === month ? p.open : b.ring;
    const offset = m === month ? 0 : m * cells;
    for (let i = from; i < end; i++) p.year[i] += row[offset + i];
  }
  p.day++;
}

/** roll(world, month): month end. ring[month] = this month; year = sum of the ring; month zeroed. */
export function roll(world, month) {
  const b = world.trade?.book;
  if (!b) return;
  const cells = b.month.length, ring = b.ring, y = b.year;
  ring.set(b.month, month * cells);
  const p = pending.get(b);
  pending.delete(b);
  if (p?.month === month && p.day === 6) {
    y.set(p.year);
    // Recompute changed cells in month order. Adding a delta here
    // would round differently from the original twelve additions.
    for (let i = 0; i < cells; i++) if (b.month[i] !== p.open[i]) {
      let total = 0;
      for (let m = 0; m < 12; m++) total += ring[m * cells + i];
      y[i] = total;
    }
  } else {
    y.fill(0);
    for (let m = 0; m < 12; m++) addRow(y, ring, m * cells, cells);
  }
  b.month.fill(0);
}
/** addRow(y, ring, o, n): y[i] += ring[o + i]. P10 speed-cold: a function per ring month (12 calls a month end), so the
 *  engine optimises it at once instead of running roll's loop cold at each month end; the same sums in the same order. */
function addRow(y, ring, o, n) {
  for (let i = 0; i < n; i++) y[i] += ring[o + i];
}

/** tradeYear(world, a, b) -> gold value of goods trade between nations a and b over the last 12 closed months (both ways). */
export function tradeYear(world, a, b) {
  const bk = world.trade?.book;
  if (!bk) return 0;
  const nG = world.dims.nGoods;
  let t = 0;
  for (let g = 0; g < nG; g++) t += bk.year[bookIndex(world, a, b, g)] + bk.year[bookIndex(world, b, a, g)];
  return t;
}
