import { yieldOf } from '../core/production.js';
import { wageWeek } from '../core/labour/market.js';

// Local books and weekly pay only. The native player builds and prices each mix.
export function methodInputs({ world: w, tables: t }, n) {
  const m = w.markets, service = w.services?.price, inputs = {};
  const nG = w.dims.nGoods, nK = service?.length / w.dims.nStates || 0;
  for (let s = 0; s < w.dims.nStates; s++) {
    if (w.states.nation[s] !== n) continue;
    const local = (a, count = nG) => a && Array.from(a.slice(s * count, (s + 1) * count));
    inputs[s] = {
      price: local(m.price), basis: local(m.base), sales: local(m.sellOrd ?? m.supply),
      demand: local(m.demand), services: local(service, nK) ?? [], yield: yieldOf(w, t, s),
      wages: (t.professions?.rows ?? []).map((_, p) => wageWeek(w, t, s, p)),
      workers: wageWeek(w, t, s, -1)
    };
  }
  return inputs;
}
