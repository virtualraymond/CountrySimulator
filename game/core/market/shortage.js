// Shortage = every shelf of the state's good was empty and buyers still wanted more, so the book was rationed by law
// (markets.band === 1, set by clearing.updatePrice). Not a price level: prices have no ceiling any more.
// CEILING stays as the number screens use to draw a price band (the old 1.75 x base mark), nothing in the market reads it.
export const CEILING = 1.75;

/** isShortage(band) -> the market's band says it was rationed this week. */
export const isShortage = (band) => band === 1;

export function goodShortage(world, tables, s, g) {
  return isShortage(world.markets.band[s * world.dims.nGoods + g]);
}
