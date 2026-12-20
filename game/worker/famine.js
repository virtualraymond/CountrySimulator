// Famine triage (17 Dec 2026, rebuilt to docs/ledger/FAMINE-CAUSES.md): for each of the player's starving states, WHY it starves,
// HOW BIG the gap is in units the player acts in, and two or three ranked orders (cost, time to work, side effect). Read-only on the world.
//
//   famineTriage(env) -> [{ state, name, hungry, short, need, got, plot, out, priceX, fed, fedThen, share, good, goodName,
//                           cause: 'lag'|'afford'|'outbid'|'stores'|'granary'|'supply'|'plots', code, text, notes: [string], best, also: [lever] }]
//   lever = { kind, label, state, good, cmd: { kind, args } | null, cost, time, side, note?, type?, size? }
//     cmd is the command the UI sends (ctx.send(cmd)), so a test can send the same one through the host.
//   env = { sim, me, hhBuy?, hist?, roomOf?(state index, type) -> levels (tests: the test rows have no level limit) }; sorted by hungry (thousands of people) descending; player's states only.
//
// A state is listed when it is in famine (people.famine: 35% of its people starving and 15% severely, Victoria 3's definition; docs: design/population-migration.md),
// or 5% or more of its people starve (households.fE under 40%), or its fed share is under 80%. `share` = people starving, `severe` = severely, `famine` = the state flag.
//   hungry = Σ professions heads × (1 − foodFill)                         (thousands of people)
//   short  = env.hhBuy.stapleShort[s] = Σ groups max(0, max(stapleQ+eatG, stapleNeed) − (stapleGot+eatG))   (goods a week, the core's own)
//            (without hhBuy, e.g. a test that did not run a week: Σ heads × staple per head × (1 − foodFill))
// Cause, in this order (first match wins; field names are the world's own):
//   P afford   stapleOrd < 80% of stapleNeed while what was ordered was mostly filled (stapleGot ≥ 90% of stapleQ), and the price is
//              not both dear (≥ 1.5× base) and short of supply (that is P2: supply, below).   -> works programme, cut the head tax
//   B2 stores  households got < 95% of the staple (markets.hhFill) and the player's store order (nations.storeOrders) is ≥ a quarter of the gap -> store order to 0
//   B3 granary hhFill < 95% and the state's own store (stocks.store) holds ≥ a quarter of the gap -> release order (qtyWeek < 0) of the gap a week
//   B1 outbid  hhFill < 95%, the price at the ceiling (markets.band) and the market's fill (markets.fill) ≥ 10 points above hhFill -> Laws / Guarantee
//   A supply   hhFill < 95% (else the hungry are on plots: C), split by the first that holds:
//     A2  routes (trade.routes) out of the state with flow: to another nation or a region (Ban export), to a state of the player (close the leg,
//         a last resort), or a Guarantee on another state pulling it (cancel it)           when the flow is ≥ a quarter of the gap
//     A3b freight: an incoming route with a leg fill under 90% (the bottlenecks overlay's Build)
//     A3c trade cash: trade.noCash of the nation, with staple routes in                      (no lever)
//     A3d blocked incoming route (embargo / export ban / closed leg)                         (cancel the player's own override)
//     A3e incoming routes ramping (flow under 80% of target)                                 (wait)
//     A1  the staple farms: harvest cut (mods.output), closed or idle levels, understaffed (staffFill), input shortage (inFill),
//         else too few levels (A1a)
//   C plots    the shortage is in plot groups (non-wage), whose own plot feeds them less than they eat
// K = ceil(short ÷ one level's output). Built where there is room: the state itself, else the player's state with room that investors rate best.
import { labourParams, stapleGood } from '../core/labour/params.js';
import { groupQ } from '../core/households.js';
import * as people from '../core/people.js';
import { baseOf, ECON, openCap, mothCap } from '../core/state.js';
import { recipeOf, stapleBuilding } from '../core/production.js';
import { orderRoom } from '../core/fiscal/statebuild.js';
import { heldPrice } from '../core/finance/firms.js';
import { HOLDER } from '../core/money.js';
import { fullSubsidyOf } from '../core/fiscal/levies.js';
import { isRegionEnd } from '../core/trade/traders.js';
import { FISCAL, TAX } from '../core/fiscal/consts.js';
import { buildPlan } from './build-plan.js';
import { overlay } from './overlays.js';
import { starvation } from '../core/pop/starve.js';

export const FILL_ON_SALE = 0.95, LIST_SHARE = 0.05, FED_LOW = 0.8, SIGNIF = 0.25;
export const FREIGHT_FULL = 0.9;   // a freight leg under 90% filled turns cargo away (A3; the Why? walk uses the same cut-off)
const pct = (x) => `${Math.round(100 * x)}%`;
const num = (x) => (x >= 100 ? Math.round(x) : Math.round(x * 10) / 10);
const ECON_WORD = { [ECON.TRADITIONAL]: 'Traditional order', [ECON.MARKET]: 'Market economy', [ECON.MIXED]: 'Mixed economy', [ECON.PLANNED]: 'Planned economy' };


/** perLevel(w, t, s, type, g) -> the good one level of `type` makes a week in state s (a building there, else the type's default method). */
function perLevel(w, t, s, type, g) {
  const nG = w.dims.nGoods, mod = w.mods?.output?.[s * nG + g] ?? 1;
  const of = (b) => recipeOf(t, b).outputs.find((o) => o.item.kind === 'good' && o.item.idx === g)?.perCap ?? 0;
  let best = 0;
  for (const b of w.buildings) if (b.state === s && b.type === type && !b.closed) best = Math.max(best, of(b));
  if (!(best > 0)) best = of({ type });
  return best * (mod > 0 ? mod : 1);
}

export function famineTriage(env) {
  const { sim, me } = env, w = sim.world, t = sim.tables;
  if (!Number.isInteger(me) || me < 0 || !w.households?.heads) return [];
  const LP = labourParams(t), g = stapleGood(t, LP), nS = w.dims.nStates, nG = w.dims.nGoods, nP = LP.nP, H = w.households;
  if (g < 0 || !(LP.needs.staple >= 0)) return [];
  const goodRow = t.goods.rows[g], gName = goodRow.name ?? goodRow.id;
  const nid = t.nations.rows[me]?.id, F = w.fiscal;
  const wp = w.labour?.wp;
  const hh = env.hhBuy?.stapleShort?.length === nS ? env.hhBuy : null;
  const nameOf = (s) => t.states.rows[s].name ?? t.states.rows[s].id;
  const profName = (p) => t.professions?.rows?.[p]?.name ?? t.professions?.rows?.[p]?.id ?? 'households';
  const ctx = { world: w, tables: t };
  const routes = w.trade?.routes ?? [], overrides = w.trade?.overrides ?? [];
  const stapleType = stapleBuilding(t, g), typeRow = stapleType ? t.buildings.rows[t.buildings.index.get(stapleType)] : null;
  const typeName = typeRow?.name ?? stapleType;
  const plans = new Map();
  const planOf = (type) => { if (!plans.has(type)) plans.set(type, buildPlan({ sim, me }, type, { size: 1 })); return plans.get(type); };
  let bn = null;
  const bnStates = () => { bn ??= overlay(env, 'bottlenecks'); return bn.states ?? []; };
  const stapleOut = (b) => (b.plot ? null : recipeOf(t, b).outputs.find((o) => o.item.kind === 'good' && o.item.idx === g && o.perCap > 0) ?? null);

  // ---- levers (every one is an order the UI already sends; cmd is exactly what it sends)
  const lever = (kind, label, cmd, x = {}) => ({ kind, label, cmd, state: x.state ?? null, good: x.good ?? goodRow.id, cost: x.cost ?? 'free', time: x.time ?? 'next week', side: x.side ?? '', note: x.note ?? null,
    ...(x.type ? { type: x.type } : {}), ...(x.size ? { size: x.size } : {}) });
  const override = (args) => ({ kind: 'override', args });
  const cancelIdx = (pred) => overrides.findIndex((o) => o.nation === nid && pred(o));

  /** buildFor(s, K, type) -> a Build lever: in s if it has room, else the player's state with room (best investor return first); null when none. */
  const buildFor = (s, K, type = stapleType, nameOfType = typeName, why = null) => {
    if (!type) return null;
    const plan = planOf(type);
    const open = plan.states.filter((x) => x.reason == null).map((x) => ({ x, i: t.states.index.get(x.state) }))
      .map((o) => ({ ...o, room: Math.floor((env.roomOf ? env.roomOf(o.i, type) : orderRoom(ctx, o.i, type)) + 1e-9) })).filter((o) => o.room >= 1);
    if (!open.length) return null;
    const inv = new Map((plan.investors?.states ?? []).map((x) => [x.state, x.ret]));
    const own = open.find((o) => o.i === s);
    const pick = own ?? open.sort((a, b) => (inv.get(b.x.state) ?? -Infinity) - (inv.get(a.x.state) ?? -Infinity) || b.room - a.room)[0];
    const size = Math.max(1, Math.min(K, pick.room)), where = nameOf(pick.i);
    const q = pick.x;
    return lever('build', `Build ${size} ${nameOfType} in ${where}`, { kind: 'state_build', args: { type, state: q.state, size } },
      { state: q.state, type, size, cost: `£${Math.round((q.cost ?? 0) * size).toLocaleString('en-GB')} from the Government Construction budget`, time: `about ${q.weeks ?? '?'} weeks to build`,
        side: 'the new levels need workers and inputs, and run costs a week', note: [own ? null : `${nameOf(s)} has no room: build in ${where}`, why, size < K ? `${K - size} more levels would be needed` : null].filter(Boolean).join('; ') || null });
  };
  const guarLever = (s, sid, why = null) => (overrides.some((o) => o.kind === 'guarantee' && o.nation === nid && o.state === sid && o.good === goodRow.id) ? null
    : lever('guarantee', `Guarantee ${gName} supply in ${nameOf(s)}`, override({ kind: 'guarantee', state: sid, good: goodRow.id, weeks: 26 }),
      { state: sid, cost: 'the treasury pays the gap between the cost of landed grain and the price here (Food guarantee line)', time: 'a few weeks: the route steps up a quarter a week',
        side: `draws ${gName} from your other states that have a surplus, so it can starve them`, note: why }));
  const worksLever = (s, sid, jobless) => (F?.works?.[me] || !(jobless > FISCAL.WORKS_ON) ? null
    : lever('works', 'Start the works programme', { kind: 'set_works', args: { on: true } }, { state: sid, good: null, cost: 'wages for the jobless come from the Works line of the budget', time: 'up to a month: the programme is switched at month end',
      side: `the treasury pays ${pct(jobless)} of workers' wages`, note: `${pct(jobless)} of workers have no job` }));
  const taxLever = (sid) => {
    const i = me * 5 + TAX.HEAD, rate = F?.rate?.[i] ?? 0;
    if (!F || !F.on?.[i] || !(rate > 0)) return null;
    const to = Math.round(rate * 50) / 100;   // halve it
    return lever('tax', `Halve the head tax (${rate} to ${to})`, { kind: 'set_tax', args: { tax: 'head', rate: to } }, { state: sid, good: null, cost: 'treasury revenue falls by half the head tax', time: 'next week (one change a quarter)',
      side: 'the head tax is paid by every family in the nation: the state budget loses it', note: 'a nation-wide tax: every state gains and the treasury loses' });
  };
  const lawsLever = (sid, label) => lever('laws', label, null, { state: sid, good: null, cost: '-', time: 'months: a law change needs a campaign', side: 'changes who gets the staple in every state of the nation' });

  const hist = (s) => {   // fed four weeks ago, from the worker's history ring
    try {
      const r = env.hist?.series({ field: 'fed', index: s, weeks: 5 })?.values?.[0];
      return r && r.length >= 5 && Number.isFinite(r[0]) ? r[0] : null;
    } catch { return null; }
  };

  const out = [];
  for (let s = 0; s < nS; s++) {
    if (w.states.nation[s] !== me) continue;
    let heads = 0, hungry = 0, fam = 0, short0 = 0, need0 = 0, wageShort = 0, plotShort = 0, worst = -1, worstS = 0, plotNeed = 0, sev = 0;
    for (let p = 0; p < nP; p++) {
      const k = s * nP + p, h = H.heads[k];
      if (!(h > 0)) continue;
      heads += h;
      const lv = H.fE ? starvation(H.fE[k]).level : 0;   // V3 food security of the group
      if (lv >= 1) fam += h;
      if (lv >= 2) sev += h;
      const miss = h * (1 - H.foodFill[k]), group = groupQ(w, LP, s, p, 0);
      const q = LP.needs.packages ? LP.needs.packages[LP.needs.nN + LP.needs.staple] * group.dc : group.q[LP.needs.staple * 4];
      need0 += h * q;
      if (!wp?.[p]) plotNeed += h * q;
      const sh = hh ? hh.stapleShortG[k] : miss * q;
      if (miss > 0) hungry += miss;
      if (!(sh > 0)) continue;
      short0 += sh;
      if (wp?.[p]) wageShort += sh; else plotShort += sh;
      if (sh > worstS) { worstS = sh; worst = p; }
    }
    if (!(heads > 0)) continue;
    const share = fam / heads, severe = sev / heads, inFam = people.famine(w, s) > 0, fed = people.fedState(w, s, 1);
    if (!(inFam || share >= LIST_SHARE || fed < FED_LOW)) continue;
    const sid = t.states.rows[s].id, name = nameOf(s), i = s * nG + g;
    const short = hh ? hh.stapleShort[s] : short0, need = hh ? hh.stapleNeed[s] : need0;
    const price = w.markets.lastPrice?.[i] ?? w.markets.price[i], base = baseOf(w, t, s, g), pr = base > 0 ? price / base : 1;
    const hhFill = w.markets.hhFill[i], mFill = w.markets.fill[i], atCeil = w.markets.band?.[i] === 1;
    const K = Math.max(1, Math.ceil(short / Math.max(1e-9, perLevel(w, t, s, stapleType, g)) - 1e-9));
    const jobless = (H.jobless?.[s] ?? 0) / Math.max(1e-9, H.labour?.[s] ?? 0);
    const shipped = routes.reduce((a, r) => (r.src === s && r.good === g && r.flow > 0 && !r.blocked ? a + r.flow : a), 0);   // breakdown fields for the Famine tab
    const base_ = { state: sid, name, hungry, short, need, got: Math.max(0, need - short), plot: hh ? hh.plotEat[s] : 0, out: shipped, priceX: pr, fed, fedThen: hist(s), share, severe, famine: inFam, good: goodRow.id, goodName: gName, notes: [] };
    const fin = (cause, code, text, cand, notes = []) => {
      const c = cand.filter(Boolean);
      out.push({ ...base_, cause, code, text, notes, best: c[0] ?? null, also: c.slice(1, 3) });
    };

    // ---- P: can't afford (the households ordered well under their need and got what they ordered)
    const ord = hh ? hh.stapleOrd[s] : null, got = hh ? hh.stapleGot[s] : 0, eat = hh ? hh.plotEat[s] : 0;
    const dearAndShort = pr >= 1.5 && w.markets.supply[i] < w.markets.demand[i] * 0.98;
    if (hh && need > 0 && ord < 0.8 * need && got >= 0.9 * Math.max(1e-9, ord - eat) && !dearAndShort) {
      const who = worst >= 0 ? profName(worst) : 'wage earners';
      const afford = need > 0 ? Math.max(0, ord) / need : 0;
      fin('afford', 'P', `${who}' money covers ${pct(afford)} of their ${gName} (price ${num(pr)}× base); ${num(short)} ${gName} a week short`,
        [worksLever(s, sid, jobless), taxLever(sid), buildFor(s, K, stapleType, typeName, 'more employers: build where workers are idle')],
        ['more jobs raise the money; the price is not too high on its own: it is the purse']);
      continue;
    }
    const wantFill = hhFill < FILL_ON_SALE;
    // ---- B2: the crown's own store order takes it first
    const so = (w.nations.storeOrders ?? []).find((o) => o.nation === nid && o.state === sid && o.good === goodRow.id);
    if (wantFill && so && so.qtyWeek >= SIGNIF * Math.max(1, short)) {
      fin('stores', 'B2', `your stores take ${num(so.qtyWeek)} ${gName} a week here; households get ${pct(hhFill)} of what they ordered`,
        [lever('store', `Stop the ${gName} store order in ${name} (${num(so.qtyWeek)} a week)`, { kind: 'set_store_order', args: { state: sid, good: goodRow.id, qtyWeek: 0 } },
          { state: sid, side: 'the crown stores stop filling: a bad harvest later is not cushioned' }), guarLever(s, sid)]);
      continue;
    }
    // ---- B3: the state's own store holds the staple (a granary): open it (stores.postSells sells it on the market)
    const held = w.stocks.store?.[i] ?? 0, open = (so?.qtyWeek ?? 0) < 0;
    if (wantFill && !open && held >= SIGNIF * Math.max(1, short)) {
      const rel = Math.min(held, Math.max(1, short));
      fin('granary', 'B3', `your stores hold ${num(held)} ${gName} here while households get ${pct(hhFill)} of what they ordered`,
        [lever('store', `Open the granary in ${name}: release ${num(rel)} ${gName} a week`, { kind: 'set_store_order', args: { state: sid, good: goodRow.id, qtyWeek: -rel } },
          { state: sid, side: `the store empties in about ${num(Math.ceil(held / rel))} weeks: a later bad harvest is not cushioned`, note: 'sold at the going price; the treasury gets the money' }), guarLever(s, sid)]);
      continue;
    }
    // ---- B1: outbid at the ceiling
    if (wantFill && atCeil && mFill - hhFill >= 0.1) {
      const law = ECON_WORD[w.nations.econ?.[me]] ?? 'the economic system', planned = w.nations.econ?.[me] === ECON.PLANNED;
      fin('outbid', 'B1', `${law} rations ${gName} at the price ceiling: households got ${pct(hhFill)} of their order while buyers overall got ${pct(mFill)}`,
        [planned ? null : lawsLever(sid, 'Open Laws (economic system)'), guarLever(s, sid)],
        ['a plan order (Planned economy) is not available yet', 'mothballing a works that uses the staple is on the building page, not offered here']);
      continue;
    }
    // ---- A: supply short
    if (wantFill || !(plotShort >= 0.5 * short)) {
      // A2: shipped out
      let foreign = 0, own = 0, pulled = 0, fTo = null, oTo = null, gTo = null, oRoute = null, gDst = -1;
      for (const r of routes) {
        if (r.src !== s || r.good !== g || !(r.flow > 0) || r.blocked) continue;
        if (isRegionEnd(r.dst) || w.states.nation[r.dst] !== me) { foreign += r.flow; fTo ??= isRegionEnd(r.dst) ? 'an overseas region' : (t.nations.rows[w.states.nation[r.dst]]?.name ?? nameOf(r.dst)); }
        else if (r.guaranteed >= 0) { pulled += r.flow; if (!gTo || r.flow > 0) { gTo ??= nameOf(r.dst); gDst = r.dst; } }
        else { own += r.flow; if (!oRoute || r.flow > oRoute.flow) { oRoute = r; oTo = nameOf(r.dst); } }
      }
      const big = Math.max(foreign, pulled, own);
      if (big >= Math.max(1, SIGNIF * short)) {
        const q1 = (x) => num(x);
        if (foreign === big) {
          fin('supply', 'A2', `${q1(foreign)} ${gName} a week leaves ${name} for ${fTo}; ${num(short)} a week short`,
            [lever('export_ban', `Ban ${gName} export from ${name} (${q1(foreign)} a week leaves)`, override({ kind: 'export_ban', state: sid, good: goodRow.id, weeks: 26 }),
              { state: sid, size: foreign, cost: 'free', time: 'next week', side: `${gName} farm income in ${name} falls` }), guarLever(s, sid), buildFor(s, K)]);
        } else if (pulled === big) {
          const dsid = t.states.rows[gDst].id, ix = cancelIdx((o) => o.kind === 'guarantee' && o.state === dsid && o.good === goodRow.id);
          fin('supply', 'A2', `your Guarantee on ${gTo} takes ${q1(pulled)} ${gName} a week out of ${name}; ${num(short)} a week short`,
            [ix >= 0 ? lever('cancel', `Cancel the ${gName} Guarantee on ${gTo}`, override({ cancel: ix }), { state: dsid, side: `${gTo} loses the extra supply the Guarantee brought` }) : null, buildFor(s, K)]);
        } else {
          const leg = oRoute.legs?.length ? t.legs?.rows?.[oRoute.legs[0]]?.id : null;
          fin('supply', 'A2', `${q1(own)} ${gName} a week goes from ${name} to your state ${oTo}; ${num(short)} a week short. Usually leave it: ${oTo} would starve instead`,
            [buildFor(s, K), lever('close_leg', `Close the leg to ${oTo} (last resort)`, leg ? override({ kind: 'close_leg', leg, weeks: 26 }) : null,
              { state: sid, side: `${oTo} loses this ${gName} and may starve instead`, note: leg ? null : 'no leg found' }), guarLever(s, sid)].filter((x) => x && (x.kind !== 'close_leg' || x.cmd)));
        }
        continue;
      }
      // A3: incoming routes
      const into = routes.filter((r) => r.dst === s && r.good === g && r.nation === me);
      const freightLow = into.filter((r) => r.flow > 0 && Math.min(...(r.fill ?? [1])) < FREIGHT_FULL);
      if (freightLow.length) {
        const srcs = new Set([s, ...freightLow.map((r) => r.src).filter((x) => x >= 0)]);
        const need_ = [...srcs].map((x) => bnStates()[x]?.needs?.find((n) => n.levels > 0 && n.mine !== false && n.goods >= 0.5)).find(Boolean);
        const turned = freightLow.reduce((a, r) => a + r.flow * (1 - Math.min(...r.fill)) / Math.max(0.05, Math.min(...r.fill)), 0);
        const lv = need_ ? lever('build', `Build ${need_.levels} ${need_.buildName} in ${need_.name}`, { kind: 'state_build', args: { type: need_.build, state: need_.state, size: need_.levels } },
          { state: need_.state, type: need_.build, size: need_.levels, cost: 'Government Construction budget', time: 'months to build', side: 'the carriers need workers; the leg stays crowded until it opens', note: `freight turns ${num(need_.goods)} goods a week away` }) : null;
        fin('supply', 'A3b', `freight is full: about ${num(need_ ? need_.goods : turned)} goods a week are turned away on the way to ${name}; ${num(short)} ${gName} a week short`,
          [lv, guarLever(s, sid), buildFor(s, K)], need_ ? [] : ['the freight levels needed are already being built or have no room']);
        continue;
      }
      if (into.length && w.trade?.noCash?.[me]) {
        fin('supply', 'A3c', `imports are cut for lack of trade cash; ${num(short)} ${gName} a week short`, [buildFor(s, K)], ['no trade-cash lever exists yet']);
        continue;
      }
      const blocked = into.filter((r) => r.blocked);
      if (blocked.length) {
        const codes = [...new Set(blocked.map((r) => r.blocked))].join(', ');
        const ix = cancelIdx((o) => o.kind === 'embargo' || o.kind === 'close_leg');
        fin('supply', 'A3d', `${gName} routes to ${name} are blocked (${codes}); ${num(short)} a week short`,
          [ix >= 0 ? lever('cancel', 'Cancel your own embargo or closed leg', override({ cancel: ix }), { state: sid, side: 'relations with the other nation, and traffic on that leg, resume' }) : null, buildFor(s, K)],
          ix >= 0 ? [] : ['the block is the other nation\'s: tariffs or diplomacy (Trade, Diplomacy) can lift it']);
        continue;
      }
      const ramp = into.filter((r) => r.target > 0 && r.flow < 0.8 * r.target);
      const rampGap = ramp.reduce((a, r) => a + (r.target - r.flow), 0);
      if (ramp.length && rampGap >= Math.max(1, SIGNIF * short)) {
        const weeks = Math.ceil(Math.log(1 - Math.min(0.99, 0.9)) / Math.log(0.75));
        fin('supply', 'A3e', `imports are still rising: ${num(into.reduce((a, r) => a + r.flow, 0))} ${gName} a week arrive, ${num(into.reduce((a, r) => a + r.target, 0))} wanted; full in about ${weeks} weeks`,
          [buildFor(s, K), guarLever(s, sid)], ['wait: the routes step up a quarter a week']);
        continue;
      }
      // A1: the farms
      const farms = w.buildings.filter((b) => b.state === s && !b.plot && stapleOut(b));
      const tot = farms.reduce((a, b) => a + (b.capacity > 0 ? b.capacity : 0), 0);
      const openC = farms.reduce((a, b) => a + (b.closed ? 0 : openCap(b)), 0);
      const lost = farms.reduce((a, b) => a + (b.closed ? (b.capacity > 0 ? b.capacity : 0) : mothCap(b)), 0);
      const staff = openC > 0 ? farms.reduce((a, b) => a + (b.closed ? 0 : openCap(b) * (b.staffFill ?? 1)), 0) / openC : 1;
      const inputs = openC > 0 ? farms.reduce((a, b) => a + (b.closed ? 0 : openCap(b) * Math.min(1, b.inFactor ?? 1)), 0) / openC : 1;
      const mod = w.mods?.output?.[i] ?? 1;
      const made = farms.reduce((a, b) => a + (b.acct?.made ?? 0), 0) || w.markets.supply[i];
      const loss = { e: 1 - mod, d: tot > 0 ? lost / tot : 0, b: 1 - staff, c: 1 - inputs };
      const top = Object.entries(loss).sort((a, b) => b[1] - a[1])[0];
      const lvl = Math.max(1, Math.round(tot));
      if (top[1] >= 0.15 && farms.length) {
        const [code, x] = top;
        if (code === 'e') {
          fin('supply', 'A1e', `the ${gName} harvest here is cut ${pct(x)}; ${num(short)} a week short. It ends by itself`, [guarLever(s, sid, 'bridges the cut harvest')], ['granary release is not available yet']);
        } else if (code === 'd') {
          const held = farms.find((b) => b.bankHeld && !b.closed), hp = held ? heldPrice(w, t, w.buildings.indexOf(held)).price : 0;
          const idle = farms.find((b) => mothCap(b) > 0 && !b.closed && (b.ownerType === HOLDER.TREASURY || (typeRow?.public === true)));
          fin('supply', 'A1d', `${Math.round(lost)} of ${lvl} ${typeName} levels here stand closed or idle${held ? '; one is held by the bank' : ''}; ${num(short)} ${gName} a week short`,
            [held ? lever('buy_held', `Buy the bank-held ${typeName} (£${Math.round(hp).toLocaleString('en-GB')})`, { kind: 'buy_held', args: { building: held.id } },
              { state: sid, cost: `£${Math.round(hp).toLocaleString('en-GB')} from the treasury`, side: 'the treasury owns the farm: its losses are yours' }) : null,
              idle ? lever('open', `Reopen the idle ${typeName} levels`, { kind: 'set_idle', args: { building: idle.id, op: 'open' } }, { state: sid, side: 'they need workers again' }) : null,
              guarLever(s, sid), buildFor(s, K)], held || idle ? [] : ['the owners idled or scrapped them: they reopen on their own when farming pays']);
        } else if (code === 'b') {
          const sub = stapleType && !fullSubsidyOf(w, me).includes(stapleType);
          fin('supply', 'A1b', `${typeName} here is ${pct(staff)} staffed (${lvl} levels); ${num(short)} ${gName} a week short`,
            [sub ? lever('subsidy', `Subsidise ${typeName} in full`, { kind: 'nudge', args: { kind: 'subsidy', type: stapleType, on: true } },
              { state: sid, cost: 'the treasury covers every farm\'s losses each week (Subsidies line)', time: 'next week', side: 'the Subsidies line grows while it runs; it applies to every state' }) : null,
              guarLever(s, sid), buildFor(s, K)]);
        } else {
          const rc = farms[0] ? recipeOf(t, farms[0]) : null;
          const miss = (rc?.inputs ?? []).map((inp, ix) => ({ inp, f: Math.min(...farms.map((b) => b.inFill?.[ix] ?? 1)) })).filter((x) => x.f < 0.9 && x.inp.item.kind === 'good').sort((a, b) => a.f - b.f)[0];
          const mg = miss ? miss.inp.item.idx : -1, mname = mg >= 0 ? (t.goods.rows[mg].name ?? t.goods.rows[mg].id) : 'an input';
          const mt = mg >= 0 ? stapleBuilding(t, mg) : null;
          fin('supply', 'A1c', `the farms here run on ${pct(inputs)} of their inputs: short of ${mname}; ${num(short)} ${gName} a week short`,
            [mt ? buildFor(s, 1, mt, t.buildings.rows[t.buildings.index.get(mt)]?.name ?? mt, `to make the ${mname}`) : null, guarLever(s, sid)], ['importing the input is not a button: set a Guarantee on it from the state page']);
        }
        continue;
      }
      // A1a: too few levels
      const bl = buildFor(s, K);
      fin('supply', 'A1a', farms.length ? `${lvl} ${typeName} level${lvl === 1 ? '' : 's'} here make ${num(made)} ${gName} a week; people need ${num(need)}` : `${name} has no ${typeName}; people need ${num(need)} ${gName} a week`,
        [bl, guarLever(s, sid, 'bridges the months until the new levels work')], bl ? [] : ['no state of yours has room for more farm levels']);
      continue;
    }
    // ---- C: own plots
    const eaten = hh ? hh.plotEat[s] : 0;
    fin('plots', 'C', `own plots feed families ${num(eaten)} of the ${num(plotNeed)} ${gName} a week they eat; ${num(short)} a week short`,
      [guarLever(s, sid), buildFor(s, K)], ['lower land dues (the land law) leave more of the plot to the family']);
  }
  return out.sort((a, b) => b.hungry - a.hungry);
}
