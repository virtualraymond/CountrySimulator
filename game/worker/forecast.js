// Forecast alerts for the player's nation (bible Screens s.17 "Forecast alerts with a timer"): read-only on the world
// and the history rings, run by the host after each week's snapshot. Each forecast is edge-triggered: raised once
// when its condition becomes true, re-armed when it is false again (so the bar is not refilled every week).
//
//   createForecast() -> { next(sim, hist, me) -> [alert] }
//
// Kinds (the alerts bar words them, ui/screens/alerts.js):
//   shortage-forecast { state, good, weeks }   price rose every week for 4 weeks and is on course for the ceiling
//                                               (1.75 x base) in 2-8 weeks; one per state and good per 13 weeks
//   debt-nearing      { nation, debt_output }   debt past 0.65 x yearly output (tax crisis at 0.8)
//   service-nearing   { nation, service_share } debt service past 30% of revenue (default at 40%)
//   bread-dear        { nation, count, good }   the staple at 1.4 x base or more in 2+ of your states
//   rent-squeeze      { nation, count, ratio }  lodging at 1.2 x its 5-year memory (rentAvg) or more in 2+ of your
//                                               states (1 if you hold 2 or fewer); 1.2 is where rent control caps.
//                                               OFF unless createForecast({ rent: true }): rentAvg is seeded from the
//                                               week-1 floored lodging price, so today it would fire in every game
//                                               (LEDGER-HANDOFF, 17 Dec; a decision for Raymond)
//   overheat-nearing  { nation, growth }        bank lending up 11-15% on the year and still rising last month
//                                               (banks.js phaseOf: Overheating past 15%)

import { CEILING } from '../core/market/shortage.js';
import { BOND } from '../core/finance/bonds.js';
import { stapleGood } from '../core/ai/util.js';
import { listServices } from '../core/state.js';

export const FORECAST = Object.freeze({ OVERHEAT_WARN: 0.11, OVERHEAT: 0.15, HORIZON: 8, SOONEST: 2, TREND_WEEKS: 5, COOLDOWN: 13, DEBT_WARN: 0.65, SERVICE_WARN: 0.30, BREAD_DEAR: 1.4, BREAD_STATES: 2, RENT_SQUEEZE: 1.2, MAX_SHORT: 3 });

export function createForecast({ rent: rentOn = false } = {}) {
  let curWeek = 0;   // stamped on each alert (the bar keeps alerts by their week, like core's ctx.alert)
  const on = new Set(), last = new Map();   // last: shortage key -> week raised (cooldown)
  const edge = (key, cond, out, alert) => {
    if (cond && !on.has(key)) { on.add(key); out.push({ week: curWeek, ...alert }); } else if (!cond) on.delete(key);
  };
  return {
    next(sim, hist, me) {
      const w = sim.world, t = sim.tables, out = [];
      curWeek = w.week;
      if (!(me >= 0)) return out;
      const nG = w.dims.nGoods, nS = w.dims.nStates, m = w.markets, own = [];
      for (let s = 0; s < nS; s++) if (w.states.nation[s] === me) own.push(s);
      const nid = t.nations.rows[me]?.id ?? me;
      const baseOf = (i, g) => (m.base ? m.base[i] : (t.goods.rows[g].basePrice ?? 1));

      // shortage at the ceiling in N weeks (own states; the soonest MAX_SHORT)
      const cand = [];
      for (const s of own) for (let g = 0; g < nG; g++) {
        const i = s * nG + g, p = m.price[i], b = baseOf(i, g), ceil = CEILING * b;
        if (!(b > 0) || p >= ceil || p < 1.1 * b) { edge(`short:${i}`, false, out); continue; }
        let slope = 0;
        try {
          const v = hist.series({ field: 'price', index: i, weeks: FORECAST.TREND_WEEKS }).values[0].filter((x) => x != null);
          const steady = v.length >= FORECAST.TREND_WEEKS && v.every((x, k) => k === 0 || x > v[k - 1]);
          if (steady) slope = (v[v.length - 1] - v[0]) / (v.length - 1);
        } catch { slope = 0; }
        const weeks = slope > 0 ? (ceil - p) / slope : Infinity;
        if (weeks >= FORECAST.SOONEST && weeks <= FORECAST.HORIZON && !(w.week - (last.get(i) ?? -1e9) < FORECAST.COOLDOWN)) cand.push({ i, s, g, weeks });
        else edge(`short:${i}`, false, out);
      }
      cand.sort((a, b) => a.weeks - b.weeks);
      cand.forEach((c, k) => { if (k < FORECAST.MAX_SHORT && !on.has(`short:${c.i}`)) last.set(c.i, w.week); });
      cand.forEach((c, k) => edge(`short:${c.i}`, k < FORECAST.MAX_SHORT, out,
        { kind: 'shortage-forecast', state: t.states.rows[c.s].id, good: t.goods.rows[c.g].id, weeks: Math.max(1, Math.ceil(c.weeks - 1e-9)),
          maker: t.methods?.rows?.find((r) => r.outputs?.some((o) => o.good === t.goods.rows[c.g].id))?.building ?? null }));   // the building type that makes it: the card's Build button

      // debt nearing the tax-crisis line, debt service nearing the default line
      const nat = w.nations;
      if (nat?.debt && nat.outputYear) {
        const debt = nat.debt[me], outY = nat.outputYear[me], r = outY > 0 ? debt / outY : 0;
        edge('debt', r >= FORECAST.DEBT_WARN && r < BOND.CRISIS, out, { kind: 'debt-nearing', nation: nid, debt_output: r });
        const rev = nat.revenueYear?.[me] ?? 0, svc = nat.serviceYear?.[me] ?? 0, sh = rev > 0 ? svc / rev : 0;
        edge('service', debt > 0 && sh >= FORECAST.SERVICE_WARN && sh <= BOND.DEFAULT_SERVICE, out, { kind: 'service-nearing', nation: nid, service_share: sh });
      }

      // bread dear in N states
      const st = stapleGood(t, w);
      if (st >= 0) {
        let n = 0;
        for (const s of own) { const i = s * nG + st, b = baseOf(i, st); if (b > 0 && m.price[i] >= FORECAST.BREAD_DEAR * b) n++; }
        edge('bread', n >= FORECAST.BREAD_STATES, out, { kind: 'bread-dear', nation: nid, count: n, good: t.goods.rows[st].id });
      }
      // rent squeeze: lodging dear against its own memory (pop city.js rentAvg)
      const P = w.pop, svc = listServices(t), kL = svc.findIndex((r) => r.id === 'lodging');
      if (rentOn && P?.on && P.rentAvg && kL >= 0 && w.services?.price) {
        let n = 0, top = 0;
        for (const s of own) {
          const avg = P.rentAvg[s], p = w.services.price[s * svc.length + kL];
          if (avg > 0 && p > 0) { const r = p / avg; if (r >= FORECAST.RENT_SQUEEZE) n++; if (r > top) top = r; }
        }
        edge('rent', n >= Math.min(2, Math.max(1, own.length - 1)), out, { kind: 'rent-squeeze', nation: nid, count: n, ratio: top });
      }
      // credit Overheating forming: the 13-month lending ring banks.js keeps (phase test: growth over 12 months > 15%)
      const B = w.banks;
      if (B?.loansRing && B.phase) {
        const r = B.loansRing.subarray(me * 13, me * 13 + 13);
        const growth = r[0] > 1 ? r[12] / r[0] - 1 : 0;
        const rising = r[12] > r[11];
        const near = !B.panic[me] && B.phase[me] !== 2 && growth >= FORECAST.OVERHEAT_WARN && growth <= FORECAST.OVERHEAT && rising;
        edge('overheat', near, out, { kind: 'overheat-nearing', nation: nid, growth });
      }
      return out;
    },
  };
}
