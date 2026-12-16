// Harness stand-in stages, used only when a scenario sets "probe". They draw from the seeded
// streams and move goods with full bookkeeping, so seeds give different, checkable traces
// while the real core stages are still empty. Never used by the game.

import { at } from '../../core/state.js';

// "rng-walk": each state makes a random amount of each good, uses a random part of its stock,
// and its price takes a small random step. Ledger-clean: made/used always booked with stocks.
const rngWalkProduce = { id: 'production', cadence: 'weekly', run(ctx) {
  const { world } = ctx; const r = ctx.rng.stream('production');
  const { nStates, nGoods } = world.dims;
  for (let s = 0; s < nStates; s++) for (let g = 0; g < nGoods; g++) {
    const i = at(world, s, g); const q = r.range(0, 10);
    world.flows.made[i] += q; world.stocks.qty[i] += q;
  }
} };
const rngWalkUse = { id: 'households', cadence: 'weekly', run(ctx) {
  const { world } = ctx; const r = ctx.rng.stream('population');
  const { price, lastPrice } = world.markets;
  for (let i = 0; i < world.stocks.qty.length; i++) {
    const q = world.stocks.qty[i] * r.range(0, 0.6);
    world.flows.used[i] += q; world.stocks.qty[i] -= q;
    lastPrice[i] = price[i];
    price[i] = Math.max(0.01, price[i] * (1 + 0.02 * r.normal()));
  }
} };

// A deliberately broken probe for tests: creates goods without booking them.
const leakProduce = { id: 'production', cadence: 'weekly', run(ctx) {
  if (ctx.date.year > ctx.world.startYear) ctx.world.stocks.qty[0] += 1;
} };

export const PROBES = {
  'rng-walk': [rngWalkProduce, rngWalkUse],
  'leak-after-year-1': [leakProduce],
};

/** Replace the matching core stages with a probe's stages (by id); order stays the core's order. */
export function withProbe(stages, probe) {
  if (!probe) return stages;
  const repl = PROBES[probe];
  if (!repl) throw new Error(`unknown probe "${probe}" (known: ${Object.keys(PROBES).join(', ')})`);
  const byId = new Map(repl.map((s) => [s.id, s]));
  return stages.map((s) => byId.get(s.id) ?? s);
}
