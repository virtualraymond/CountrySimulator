// Politics inputs (specs/P5-politics.md s.3.3, R5 / R6 / R7 / R22): gather(ctx) -> pin. People numbers come from the
// people façade (core/people.js; its stub is the s.3.3 stub column), Part A numbers from world.fiscal (0 / 1 when
// absent), P3 numbers from world.banks / central / nations. politics.fix entries (scenario / test) replace computed
// values where they are not NaN.

import { labourParams, expectedWl } from '../labour/params.js';
import { workers } from '../labour/market.js';
import { taxExpectation, pressure } from './loyalty.js';
import * as people from '../people.js';
import { TAX_IDS } from '../research/gates.js';
import { N_LINE } from '../fiscal/consts.js';

/** professions table helpers (cached per tables object). */
const profCache = new WeakMap();
export function profInfo(tables) {
  let c = profCache.get(tables);
  if (c) return c;
  const rows = tables.professions?.rows ?? [];
  const ids = rows.map((r) => r.id);
  const idx = (id) => ids.indexOf(id);
  c = { nP: Math.max(1, rows.length), ids, idx, hands: idx('hands'), farmers: idx('farmers'), cottagers: idx('cottagers'),
    operatives: idx('operatives'), mechanics: idx('mechanics'), merchants: idx('merchants'),
    proprietors: idx('proprietors'), gentry: idx('gentry'), professionals: idx('professionals') };
  profCache.set(tables, c);
  return c;
}

/** fixed(arr, i): the politics.fix value or NaN. */
const fixAt = (fix, key, i) => (fix && fix[key] ? fix[key][i] : NaN);

/**
 * gather(ctx) -> pin. Shapes: S x P arrays index s * nP + p; S arrays; nN arrays.
 *   heads, inc, lit, expected (SoL points), lsr (actual / expected), rw (real-wage index = lsRatio), savings; wFarm, city, jobless, famine,
 *   yeoman, arable, deathRate, bread (-1 computed, 0 / 1 fixed); taxRate nN x 5, stampDuty, spendRatio, worksOn;
 *   weekOutput nN; unrestFix S (NaN = computed).
 */
export function gather(ctx) {
  const { world, tables } = ctx;
  const nS = world.dims.nStates, nN = world.dims.nNations, nG = world.dims.nGoods;
  const P = profInfo(tables), nP = P.nP, fix = world.politics?.fix ?? null;
  const SP = nS * nP, LP = labourParams(tables);
  const pin = {
    nS, nN, nP, heads: new Float64Array(SP), inc: new Float64Array(SP), lit: new Float64Array(SP),
    expected: new Float64Array(SP), lsr: new Float64Array(SP), rw: new Float64Array(SP), savings: new Float64Array(SP),
    wFarm: new Float64Array(nS), city: new Float64Array(nS), jobless: new Float64Array(nS), famine: new Uint8Array(nS),
    yeoman: new Float64Array(nS), arable: new Uint8Array(nS), deathRate: new Float64Array(nS), bread: new Int8Array(nS).fill(-1),
    unrestFix: new Float64Array(nS).fill(NaN),
    taxRate: new Float64Array(nN * 5), stampDuty: new Float64Array(nN), spendRatio: new Float64Array(nN).fill(1),
    worksOn: new Uint8Array(nN), weekOutput: new Float64Array(nN),
  };
  for (let s = 0; s < nS; s++) {
    const tier = pressure(world, world.states.nation[s]);
    for (let p = 0; p < nP; p++) {
      const i = s * nP + p;
      const h = fixAt(fix, 'heads', i), y = fixAt(fix, 'income', i);
      pin.heads[i] = Number.isNaN(h) ? people.heads(world, s, p) : h;
      pin.inc[i] = Number.isNaN(y) ? people.incomeWeek(world, s, p) : y;
      pin.lit[i] = people.literacy(world, s, p);
      const rf = fixAt(fix, 'lsr', i), sol = people.solOf(world,i);
      const count = workers(world,LP,s,p);
      const plots = p === LP.co ? count - (world.labour?.coOwnS?.[s] ?? 0) : world.households.onPlot?.[i] ?? 0;
      const target = expectedWl(LP,p,pin.lit[i],count > 0 ? plots/count : 0) + taxExpectation(tier,LP.strata[p]);
      pin.expected[i] = rf > 0 ? sol/rf : target;
      pin.lsr[i] = Number.isNaN(rf) ? sol/target : rf;
      pin.rw[i] = Number.isNaN(rf) ? people.lsRatio(world,s,p) : rf;
      pin.savings[i] = pin.inc[i] * 4;
    }
    pin.wFarm[s] = P.hands >= 0 ? pin.inc[s * nP + P.hands] : people.incomeWeek(world, s, 0);
    pin.city[s] = people.cityShare(world, tables, s);
    const lf = people.labourForce(world, s);
    const jf = fixAt(fix, 'jobless', s);
    pin.jobless[s] = Number.isNaN(jf) ? (lf > 0 ? people.jobless(world, s) / lf : 0) : jf;
    pin.famine[s] = people.famine(world, s) ? 1 : 0;
    const bf = fixAt(fix, 'bread', s);
    if (!Number.isNaN(bf)) pin.bread[s] = bf ? 1 : 0;
    pin.unrestFix[s] = fixAt(fix, 'unrest', s);
  }
  // Part A (R22): rate x on; consumption = mean of duty over goods with duty > 0; income = upper band; stamp duty 0
  const F = world.fiscal;
  if (F?.rate && F?.on) {
    for (let n = 0; n < nN; n++) {
      for (let t = 0; t < 5; t++) {
        const on = F.on[n * 5 + t] ? 1 : 0;
        let r = F.rate[n * 5 + t];
        if (TAX_IDS[t] === 'duty') {
          let sum = 0, k = 0;
          for (let g = 0; g < nG; g++) { const d = F.duty?.[n * nG + g] ?? 0; if (d > 0) { sum += d; k++; } }
          r = k ? sum / k : 0;
        } else if (TAX_IDS[t] === 'income') r = F.band?.[n * 3 + 2] ?? r;
        pin.taxRate[n * 5 + t] = on * (r || 0);
      }
      if (F.works) pin.worksOn[n] = F.works[n] ? 1 : 0;
      const sw = world.flows.spendWeek, need = F.need;
      if (sw && need) {
        let a = 0, b = 0;
        for (let l = 0; l < 8; l++) { a += sw[n * N_LINE + l]; b += need[n * N_LINE + l]; }
        pin.spendRatio[n] = b > 0 ? a / b : 1;
      }
    }
  }
  // weekly output (P3 report; else this week's made x price)
  const oy = world.nations.outputYear;
  const made = new Float64Array(nN);
  for (let s = 0; s < nS; s++) {
    const n = world.states.nation[s];
    for (let g = 0; g < nG; g++) made[n] += world.flows.made[s * nG + g] * world.markets.price[s * nG + g];
  }
  for (let n = 0; n < nN; n++) pin.weekOutput[n] = oy && oy[n] > 0 ? oy[n] / 52 : made[n];
  return pin;
}

/** nationUnemployment(pin, world, n): heads-weighted jobless share over the nation's states (labour-force proxy: heads). */
export function nationJobless(pin, world, n) {
  let j = 0, h = 0;
  for (let s = 0; s < pin.nS; s++) {
    if (world.states.nation[s] !== n) continue;
    let hs = 0;
    for (let p = 0; p < pin.nP; p++) hs += pin.heads[s * pin.nP + p];
    j += pin.jobless[s] * hs; h += hs;
  }
  return h > 0 ? j / h : 0;
}

/** stateHeads(pin, s) -> Σ_p heads. */
export function stateHeads(pin, s) {
  let h = 0;
  for (let p = 0; p < pin.nP; p++) h += pin.heads[s * pin.nP + p];
  return h;
}
