// A policy cap below the natural ceiling can ration orders without triggering the input penalty.
export const CEILING = 1.75;
export const isShortage = (price, base) => base > 0 && price >= CEILING * base;

export function goodShortage(world, tables, s, g) {
  const i = s * world.dims.nGoods + g;
  return isShortage(world.markets.price[i], world.markets.base?.[i] ?? tables.goods.rows[g].basePrice ?? 1);
}
