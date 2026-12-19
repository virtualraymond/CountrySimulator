// Shortage = the state's price is at the 1.75 x base ceiling and buyers were still rationed by law (markets.band === 1, set
// by clearing.bandOf), as Victoria 3 (price maxed, GOODS_SHORTAGE_PENALTY_THRESHOLD). Rationing below the ceiling is not one.
// CEILING stays as the number screens use to draw a price band (the 1.75 x base ceiling, the top of the Victoria 3 price range).
export const CEILING = 1.75;

/** isShortage(band) -> the market's band says it was rationed at the ceiling this week. */
export const isShortage = (band) => band === 1;

export function goodShortage(world, tables, s, g) {
  return isShortage(world.markets.band[s * world.dims.nGoods + g]);
}
