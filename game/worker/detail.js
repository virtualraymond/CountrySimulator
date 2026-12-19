// Detail requests (P9 U1; specs/P9-screens.md s.4). Read-only on the world; every reply is plain JSON (no typed
// arrays, no live world objects).
//
//   answerDetail(env, { what, id, args }) -> data
//     env = { sim, hist, me }   (hist: worker/history.js; me: the player's nation index)

import { buildPlan } from './build-plan.js';
import { famineTriage } from './famine.js';
import { worksQueue } from './works-queue.js';
import { depeasant, hiresOf, methodExtras } from './depeasant.js';
import { DETAIL_KINDS } from './protocol.js';
import { explain, PREVIEWS } from './explain/index.js';
import { overlay } from './overlays.js';
import { whyTrail } from './why.js';
import { problems } from './why-problems.js';
import { switchesOf } from './snapshot.js';
import { HOLDER } from '../core/money.js';
import { quoteTrade } from '../core/trade/traders.js';
import { MODE_IDS, MODE, legGraph, legCost, legCapacity, freightUnitsAt, goodFreight } from '../core/trade/legs.js';
import { serviceIndex, nServicesOf } from '../core/services.js';
import { RAIL_SERVICE } from '../core/trade/rail.js';
import { TRADE_CENTRE, tradeView, isFixedType } from '../core/trade/centre.js';
import { recipeOf, recipeById, yieldOf, RETOOL_SHARE, MIN_THROUGHPUT, INPUT_WEEKS } from '../core/production.js';
import { coverOf, etaOf, shelfPrice } from '../core/market/clearing.js';
import { neverStored } from '../core/market/stocks.js';
import { mixLock, stepOpen } from '../core/research/gates.js';
import { groupsOf, groupName, replacePart, idOf, partsOf, stepsOf, techId, gateFailures, hasRiver, reachParts, ownGateText } from '../core/pm.js';
import { wageWeek, linesOf, joblessOf } from '../core/labour/market.js';
import { labourParams, KEEP, DEP } from '../core/labour/params.js';
import { ECON, listServices, dateOf, baseOf, mothCap, openCap } from '../core/state.js';
import { levelOf } from '../core/finance/firms.js';
import { RETOOL_WEEKS, METHOD_LOCK_WEEKS } from '../core/commands/index.js';
import { TARIFF_LEVELS, LEVEL_FRACTION } from '../core/trade/tariffs.js';
import { FISCAL, LINE, N_LINE, LINE_IDS } from '../core/fiscal/consts.js';
import { duesOf } from '../core/fiscal/taxes.js';
import { landReformOf, DUES_CAP } from '../core/labour/landReform.js';
import { BOND } from '../core/finance/bonds.js';
import { reliefByProf, reliefCovered } from '../core/fiscal/budget.js';
import { joblessIn, solOf } from '../core/people.js';
import { lawInfo, lawGroupOf, stepOfId } from '../core/politics/laws.js';
import { ownerShares as natShares, basePrice as natBase, NATIONALIZE } from '../core/fiscal/nationalize.js';
import { sharesView } from '../core/finance/shares.js';
import { odds as campaignOddsOf, weeklyCost as campaignCostOf, stanceGains as campaignGainsOf } from '../core/politics/campaigns.js';
import { gather as politicsGather } from '../core/politics/inputs.js';
import { COL, NCOL_FLOW } from '../core/pop/params.js';
import { WINDOW as LOSS_WINDOW, COLLAPSE_WEEKS, DANGER_UNREST } from '../core/progress/losses.js';
import { goodsMask } from '../core/progress/verdict.js';
import { licencePrice, ROYALTY, ROYALTY_W } from '../core/research/licences.js';
import { researchable } from '../core/research/research.js';
import { meta as popMeta } from '../core/pop/state.js';
import { regionProspects, pushOf, sailWeeks, yearOf } from '../core/pop/abroad.js';
import { LAW, MIRROR, LG_IDS, DIPLO, G as IG_IDS_C, NLG, L, WAGE_TARGET } from '../core/politics/consts.js';
import { seaRoute } from '../core/trade/overseas.js';
import { blocsView } from './blocview.js';
import { claimPower, gdpGoldAll, TERRITORY, answerScore, checkEmbassy, embassyCost, goodwillOf, checkPropose } from '../core/politics/diplomacy.js';
import { neighbours as stateNeighbours, canTransfer } from '../core/politics/transfer.js';
import { schoolView } from '../core/progress/schools.js';
import { healthView } from '../core/progress/health.js';
import { WORKPLACE, workplaceLevel, workplaceView } from '../core/politics/workplace.js';
import { ssView, ssLevel, reliefRate } from '../core/fiscal/socialSecurity.js';
import { securityView } from '../core/politics/security.js';
import { officeOutput, govBureaucracy } from '../core/progress/public.js';
import { bureauOf, levelCost } from '../core/politics/bureaucracy.js';
import { STAMP, LEVY, NUDGE, CARRIERS, stampOpen, fullSubsidyOf, subsidisedOf } from '../core/fiscal/levies.js';
import { quarterOf } from '../core/fiscal/taxes.js';
import { ordersRows } from './orders.js';
import { movementsView } from './explain/movements.js';

/** plain(x) -> a JSON-safe deep copy (typed arrays -> arrays, Maps -> objects, non-finite -> null). */
export function plain(x) {
  return JSON.parse(JSON.stringify(x, (k, v) => {
    if (ArrayBuffer.isView(v)) return Array.from(v);
    if (v instanceof Map) return Object.fromEntries(v);
    if (v instanceof Set) return [...v];
    if (typeof v === 'number' && !Number.isFinite(v)) return null;
    return v;
  }));
}

const stateIdx = (t, x) => {
  if (/^\d+$/.test(String(x))) return Number(x);
  const i = t.states.index.get(x);
  if (i == null) throw new Error(`detail: unknown state "${x}"`);
  return i;
};
const buildingIdx = (w, x) => {
  if (/^\d+$/.test(String(x))) { const i = Number(x); if (!w.buildings[i]) throw new Error(`detail: no building ${i}`); return i; }
  const i = w.buildings.findIndex((b) => b.id === x);
  if (i < 0) throw new Error(`detail: unknown building "${x}"`);
  return i;
};

/**
 * stockViewOf(tables, bd) -> what the building's stocks mean for the player (design/markets-trade.md "Prices and stocks"):
 *   inputs:  [{ good, service, stock, need, weeks, normal, fill }] (normal: the weeks a building keeps, INPUT_WEEKS) - goods slots: units in the input stock, this week's need at its
 *            run, weeks on hand, the share of the need in stock (the input factor reads the lowest); service slots: the delivered share
 *   outputs: [{ good, held, normal, weeks, cover, ask }] - unsold units on the shelf, normal weekly output, weeks of it held,
 *            the good's normal cover, and the ask as a share of the normal price (the shelf-price formula)
 *   factor:  the input factor (MIN_THROUGHPUT + the rest x the lowest fill), floor: MIN_THROUGHPUT
 */
export function stockViewOf(tables, bd) {
  if (bd.plot) return null;
  const r = recipeOf(tables, bd), never = neverStored(tables), cover = coverOf(tables), eta = etaOf(tables);
  const running = (bd.capacity ?? 0) * (bd.run > 0 ? bd.run : 1), svcs = listServices(tables);
  const inputs = [], outputs = [];
  r.inputs.forEach((x, k) => {
    if (!(x.perCap > 0)) return;
    if (x.item.kind !== 'good') { inputs.push({ good: svcs[x.item.idx]?.id, service: true, fill: bd.inFill?.[k] ?? 1 }); return; }
    const id = tables.goods.rows[x.item.idx].id, stock = bd.inStock?.[id] ?? 0, need = x.perCap * running;
    inputs.push({ good: id, service: !!never[x.item.idx], stock, need, weeks: need > 0 ? stock / need : null, normal: INPUT_WEEKS, fill: need > 0 ? Math.min(1, stock / need) : 1 });
  });
  for (const o of r.outputs) {
    if (o.item.kind !== 'good' || never[o.item.idx]) continue;
    const g = o.item.idx, id = tables.goods.rows[g].id, held = bd.held?.[id] ?? 0, F = bd.outAvg?.[id] ?? 0;
    outputs.push({ good: id, held, normal: F, weeks: F > 0 ? held / F : null, cover: cover[g], ask: F > 0 ? shelfPrice(1, eta[g], held, F, cover[g]) : null });
  }
  return { inputs, outputs, factor: bd.inFactor ?? 1, floor: MIN_THROUGHPUT };
}

function building(env, id) {
  const { sim } = env, w = sim.world, t = sim.tables, b = buildingIdx(w, id), bd = w.buildings[b];
  const rec = plain(bd);
  rec.index = b;
  if (bd.type === 'government_offices') rec.admin = plain(bd.admin ?? officeOutput(w,t,b));
  rec.heldByGood = t.goods.rows.map((r) => bd.held?.[r.id] ?? 0);   // goods order
  rec.loans = (w.credit?.loans ?? []).filter((L) => L.bType === HOLDER.BUILDING && L.bId === b)
    .map((L) => ({ id: L.id, bank: L.bank, kind: L.kind, principal: L.principal, arrears: L.arrears, rate: L.rate, weekly: L.weekly,
      missedMonths: L.missedMonths ?? 0, foreign: L.foreign ? 1 : 0, lv: L.lv ?? 0 }));
  rec.owners = { nation: bd.ownerNation ?? w.states.nation[bd.state], type: bd.ownerType ?? 'owners' };
  rec.shares = sharesView(w, bd);   // Raymond, 18 Dec 2026: one building per type per state, owned in shares (the owners entry above is the largest holder)
  rec.methods = methodCards(env, b);
  if (rec.methods) for (const g of rec.methods.groups) methodExtras(env, bd, g.cards);
  rec.hires = hiresOf(env, bd);
  rec.levels = levelsOf(env, bd);
  rec.nudges = nudgesOf(env, bd);
  rec.staffShort = staffShortOf(env, bd);
  rec.workforce = workforceOf(env, bd);
  rec.stockView = stockViewOf(t, bd);
  if (bd.type === TRADE_CENTRE) rec.trade = tradeView(w, t, bd.state);   // the state's trade view (markets-trade.md)
  return rec;
}

/**
 * workforceOf(env, bd) -> the building page's Workforce tab (UI rework step 4): per profession the building employs, staff against need
 * (thousands of workers), the going wage a week, the group's standard of living, and the goods that profession spent most on last week.
 */
function workforceOf(env, bd) {
  const w = env.sim.world, t = env.sim.tables, LP = labourParams(t), P = t.professions?.rows ?? [], nG = w.dims.nGoods, s = bd.state;
  if (bd.plot) return [];
  const lines = linesOf(t, LP, bd), cap = Math.max(0, bd.capacity), ru = bd.run ?? 0, on = !bd.closed && !bd.mothballed;
  const by = new Map();
  lines.forEach((l, k) => {
    const o = by.get(l.p) ?? { p: l.p, full: 0, employed: 0, need: 0 }, f = l.perCap * cap;
    o.full += f; o.employed += bd.emp?.[k] ?? 0; o.need += !on ? 0 : f * Math.max(ru, KEEP);
    by.set(l.p, o);
  });
  const H = env.hhBuy, n = w.states.nation[s];
  return [...by.values()].map((o) => {
    const spend = [];
    if (H && H.nP === (LP.nP ?? H.nP)) {
      for (let g = 0; g < nG; g++) { const v = H.val[(n * H.nP + o.p) * nG + g]; if (v > 0) spend.push({ good: t.goods.rows[g].id, value: v }); }
      spend.sort((a, b) => b.value - a.value);
    }
    return { prof: P[o.p]?.id ?? String(o.p), name: P[o.p]?.name ?? String(o.p), employed: o.employed, need: o.need, full: o.full,
      wage: wageWeek(w, t, s, o.p), sol: solOf(w, s * (LP.nP ?? P.length) + o.p), spend: spend.slice(0, 3) };
  });
}

/**
 * nudgesOf(env, bd) -> priority 4: whether this building is subsidised (its own order, else its type in the nation's full-subsidy list; `paid` = last week's payment) and the return guarantee on this building that
 * the owning nation runs (world.fiscal.nudges, core/fiscal/levies.js), with the limits, so the building page can offer
 * or cancel them. private: only private buildings take a guarantee or a subsidy payment.
 */
function nudgesOf(env, bd) {
  const w = env.sim.world, n = w.states.nation[bd.state], all = (w.fiscal?.nudges ?? []).filter((x) => x.nation === n);
  const gua = all.find((x) => x.kind === 'guarantee' && x.building === bd.id) ?? null;
  return { nation: n, private: (bd.ownerType ?? HOLDER.OWNERS) === HOLDER.OWNERS && !bd.plot,
    subsidy: { on: subsidisedOf(w, n, bd), typeOn: fullSubsidyOf(w, n).includes(bd.type), carrier: CARRIERS.includes(bd.type), paid: bd.subsidyWeek ?? 0,
      eligible: !bd.plot && !bd.closed && bd.type !== 'construction' }, guarantee: gua && { id: gua.id, until: gua.until },
    rateMax: NUDGE.RATE_MAX,
    guaranteeReturn: NUDGE.GUARANTEE_RETURN, guaranteeYears: NUDGE.GUARANTEE_WEEKS / 52, book: bd.book ?? 0, week: w.week };
}

/**
 * levelsOf(env, bd) -> the building page's Levels block: open and idle (mothballed) capacity, one level's size, the
 * player's hold, and canChange (follows commands.set_idle: state-owned or Planned economy, in the player's nation).
 */
function levelsOf(env, bd) {
  const w = env.sim.world, t = env.sim.tables, n = w.states.nation[bd.state];
  if (bd.plot) return null;
  const row = t.buildings?.rows[t.buildings.index.get(bd.type)];
  const stateOwned = row?.public === true || bd.ownerType === HOLDER.TREASURY;
  // V3WAY s.5: levels = whole levels built; staffing = capacity x staffFill / levels (share of the built levels' jobs filled)
  const levels = bd.levels ?? Math.max(1, Math.ceil((bd.built ?? bd.capacity ?? 0) - 1e-6));
  return { open: openCap(bd), idle: mothCap(bd), level: levelOf(t, bd), levels, staffing: Math.min(1, Math.max(0, (bd.capacity > 0 ? bd.capacity : 0) * (bd.staffFill ?? 1) / levels)), hold: bd.hold === true, closed: !!bd.closed,
    canChange: n === env.me && !isFixedType(bd.type) && (stateOwned || w.nations.econ?.[n] === ECON.PLANNED), fixed: isFixedType(bd.type), nation: n };
}

/**
 * methodCards(env, b) -> { canSwitch, why, lockWeeks, retool, retoolWeeks, retoolShare, cards[], groups[] } | null (no methods).
 * groups = [{ group, label, cards }] one per method group the type has (technique always; power, labour, secondary where
 * the methodsteps table gives the type options; TECH-REWORK s.2). A card is an option of its group: its figures are the
 * building's EFFECTIVE recipe with that option in the group and the other groups as they are now; `id` is what set_method
 * takes (a technique id or a step id), `mix` the resulting method id, `lock` { code: 'tech' | 'gate', text } when not
 * choosable ("needs Steam engine here"). `cards` = the technique group's cards (as before the rework).
 * Priority 4 (screens bible s.5): each method of the building's type with its weekly inputs, outputs and staff at the
 * building's capacity, and its profit a week at today's local prices and going wages (run 1, before taxes and
 * interest; the same yield for every method). staffDelta per profession is the change against the current method
 * (negative = workers replaced). canSwitch follows commands.set_method (any building of the player's nation).
 */
function methodCards(env, b) {
  const { sim } = env, w = sim.world, t = sim.tables, bd = w.buildings[b], M = t.methods;
  if (!M || bd.plot) return null;
  const rows = M.rows.map((r, k) => [r, k]).filter(([r]) => r.building === bd.type).sort((a, c) => a[0].order - c[0].order);
  if (rows.length < 1) return null;
  const s = bd.state, n = w.states.nation[s], nG = w.dims.nGoods, cap = bd.capacity;
  const P = t.professions;
  const price = (it) => (it.kind === 'good' ? w.markets.price[s * nG + it.idx] : (w.services?.price?.[s * (w.services.price.length / w.dims.nStates) + it.idx] ?? 0));
  const svc = listServices(t);
  const goodId = (it) => (it.kind === 'good' ? t.goods.rows[it.idx].id : `service:${svc[it.idx]?.id ?? it.idx}`);
  const yieldF = (r) => (r.yieldApplies ? yieldOf(w, t, s) : 1);
  const staffBy = (r) => { const o = {}; for (const x of r.staff) { const id = x.prof >= 0 ? P.rows[x.prof].id : 'workers'; o[id] = (o[id] ?? 0) + x.perCap * cap; } return o; };
  const cur = recipeOf(t, bd), curStaff = staffBy(cur);
  const curParts = partsOf(t, bd.method);
  const optionsOf = (g) => (g === 'technique' ? rows.map(([r]) => r) : stepsOf(t, bd.type, g));
  const cardOf = (row, group) => {
    let parts = replacePart(t, bd.method, row.id);
    let lock = parts ? mixLock(w, t, n, idOf(t, parts), bd.state) : null;
    // a gate only (the option is known, another group sits too low): the card offers the mix that reaches it with the lowest
    // open step of that group, so one Switch sets both ("Frame saw mill" + "Steam engine"); the gate rule itself is unchanged
    let send = null, with_ = [];
    if (lock?.code === 'gate') {
      const r = reachParts(t, parts, group, (row) => stepOpen(w, t, n, row) && (!row.river || hasRiver(t, bd.state)));
      if (!mixLock(w, t, n, idOf(t, r.parts), bd.state)) { parts = r.parts; lock = null; send = idOf(t, r.parts); with_ = r.with; }
      else if (r.blocked?.group === group) lock = { ...lock, text: ownGateText(t, r.blocked) };   // lowering a group a part in use needs
    }
    // a card behind a gate shows the figures of the mix that reaches it (the step it names added): what choosing it really costs
    for (let i = 0; parts && i < 6; i++) {
      const bad = gateFailures(t, parts);
      if (!bad.length) break;
      for (const f of bad) { const up = stepsOf(t, bd.type, f.group).find((r) => r.step >= f.min); if (up) parts = { ...parts, [f.group]: up.id }; }
    }
    const mix = parts ? idOf(t, parts) : row.id;
    const r = recipeById(t, mix) ?? recipeOf(t, { type: bd.type, method: row.id }), y = yieldF(r);
    const outputs = r.outputs.map((o) => ({ good: goodId(o.item), qty: o.perCap * cap * y, value: o.perCap * cap * y * price(o.item) }));
    const inputs = r.inputs.map((x) => ({ good: goodId(x.item), qty: x.perCap * cap, cost: x.perCap * cap * price(x.item) }));
    const staff = staffBy(r);
    let wages = 0;
    for (const x of r.staff) wages += x.perCap * cap * wageWeek(w, t, s, x.prof);
    const revenue = outputs.reduce((a, o) => a + o.value, 0), inCost = inputs.reduce((a, x) => a + x.cost, 0);
    const staffDelta = {};
    for (const id of new Set([...Object.keys(staff), ...Object.keys(curStaff)])) {
      const d = (staff[id] ?? 0) - (curStaff[id] ?? 0);
      if (Math.abs(d) > 1e-9) staffDelta[id] = d;
    }
    const current = group === 'technique' ? curParts?.technique === row.id : (curParts?.[group] ?? null) === row.id;
    return { ...(bd.type === 'government_offices' ? { bureaucracy: govBureaucracy(t,{method:mix}) } : {}),
      id: row.id, name: row.name, group, step: row.step ?? row.order, mix, order: row.order, current: current || (!curParts && bd.method === row.id), open: !lock, lock,
      send, with: with_, needs: row.needs ?? [], needsText: row.needsText ?? '', wStar: row.wStar ?? null, inputs, outputs, staff, staffDelta,
      revenue, inputCost: inCost, wages, profit: revenue - inCost - wages };
  };
  const groups = [];
  for (const g of groupsOf(t, bd.type)) {
    const opts = optionsOf(g);
    if (!opts.length || (g !== 'technique' && opts.length < 2)) continue;
    groups.push({ group: g, label: groupName(t, bd.type, g), cards: opts.map((o) => cardOf(o, g)) });
  }
  const cards = groups[0].cards;
  const row = t.buildings?.rows[t.buildings.index.get(bd.type)];
  const stateOwned = row?.public === true || bd.ownerType === HOLDER.TREASURY;
  const planned = w.nations.econ?.[n] === ECON.PLANNED;
  const lockLeft = 0;   // the player may switch any time; the 8-week lock binds AI owners only (Raymond 17 Dec 2026)
  // a switch ordered and waiting for its equipment: the building runs its old method until the bill is all delivered
  const sw = switchesOf(w).get(b) ?? null, toParts = sw ? partsOf(t, sw.to) : null;
  if (toParts) for (const g of groups) for (const c of g.cards) c.switchTo = !c.current && (g.group === 'technique' ? toParts.technique : toParts[g.group] ?? null) === c.id;
  return { nation: n, canSwitch: n === env.me,   // any own building (Raymond 17 Dec 2026); private ones are paid by their owners
     stateOwned, planned, lockLeft, switching: sw ? { to: sw.to, got: sw.got } : null,
    retool: bd.retool ?? 0, retoolWeeks: RETOOL_WEEKS, retoolShare: RETOOL_SHARE, cards, groups };
}

/**
 * hhbuy(env, { good?, prof?, nation? }) -> priority 5: who among the nation's households bought what last week
 * (env.hhBuy, worker/host.js summariseHouseholds). good: per profession qty, value and share of the households'
 * total, plus the nation's whole demand for the good (markets.demand summed over its states); prof: the goods that
 * profession spent most on. null data before the first week.
 */
/**
 * lawPreview(env, { group, step, nation? }) -> { group, step, now, lines: [{ icon, tone, text, value, unit, note }] }.
 * Interaction review priority 8 (screens bible s.10 "step preview with economic effects"): what the step would touch in
 * the nation's economy now, read from this week's numbers and the law's own constants, for the groups where that is
 * plain arithmetic: tariff (duty at last week's imports), poor relief (cost at this week's jobless), economic system
 * (Planned: what nationalising every private level would cost). Other groups: no lines (the law's effects text stands). Same imports / jobless assumed:
 * the lines say "before people react".
 */
/** lawPreviewMore(env, w, t, n, lg, now, step, mine, out): the treasury lines of the groups beyond tariff, relief and Planned. */
function lawPreviewMore(env, w, t, n, lg, now, step, mine, out) {
  const id = LG_IDS[lg], F = w.fiscal, N = w.nations;
  const wkOut = w.politics?.weekOutput?.[n] ?? (N.outputYear?.[n] ?? 0) / 52;
  if (id === 'land_reform') {
    // dues and rent the Landowners draw, at this week's plot product and prices
    const ids = ['serfdom', 'tenant_farmers', 'commercialized_agriculture', 'homesteading'];
    const e = w.labour?.emancWeek?.[n] ?? -1, redeeming = (now === 0 && step > 0) || (e >= 0 && w.week - e < DEP.REDEEM_WEEKS);
    const d1 = Math.min(DUES_CAP, (DEP.DUES[ids[step]] ?? 0) + (redeeming ? DEP.REDEEM : 0));
    const dues = duesOf(w);
    let D0 = 0, D1 = 0, known = true;
    for (const s of mine) {
      const d0 = landReformOf(w, t, s).dues;
      if (!(dues[s] > 0)) continue;
      if (!(d0 > 0)) { known = false; continue; }
      const x1 = dues[s] * d1 / d0;
      D0 += dues[s]; D1 += x1;
    }
    if (D0 > 0 && known) {
      out.lines.push({ icon: 'coin', tone: D1 < D0 ? 'warn' : 'info', text: `Dues and rent to the Landowners: ${Math.round(d1 * 100)}% of the plot product${redeeming && d1 > 0 ? ' (with the 20-year redemption)' : ''}`, value: D1, was: D0, unit: 'money_week', note: 'at this week\u2019s plot product and grain price, before people react' });
    } else if (d1 > 0 && !(D0 > 0)) {
      out.lines.push({ icon: 'coin', tone: 'info', text: `Peasants would owe ${Math.round(d1 * 100)}% of the plot product to the Landowners`, unit: null });
    }
  } else if (id === 'press') {
    const up = LAW.PRESS_UPKEEP * wkOut, u0 = now <= 1 ? up : 0, u1 = step <= 1 ? up : 0;   // censors: Outlawed Dissent, Censorship
    if (u0 !== u1) out.lines.push({ icon: 'treasury', tone: u1 > u0 ? 'neg' : 'pos', text: 'Censors\u2019 upkeep', value: u1, was: u0, unit: 'money_week', note: 'paid to Professionals, outside the budget lines', delta: u0 - u1 });
  } else if (id === 'monetary_standard') {
    const prem = (k) => (k === 2 ? BOND.GOLD : k === 3 ? BOND.PAPER : 0), dp = prem(step) - prem(now), debt = N.debt?.[n] ?? 0;
    if (dp !== 0) out.lines.push({ icon: 'treasury', tone: dp > 0 ? 'neg' : 'pos', text: `Bond premium ${dp > 0 ? '+' : '\u2212'}${Math.abs(dp * 100).toFixed(1)} points on new bonds`, value: debt * dp / 52, unit: debt > 0 ? 'money_week' : null, note: debt > 0 ? 'on today\u2019s debt once it is all refinanced' : 'you have no debt now', delta: debt > 0 ? -debt * dp / 52 : undefined });
  } else if (id === 'public_spending' && F) {
    const cap1 = FISCAL.CAP[step], cut = [];
    for (let l = 0; l <= LINE.RELIEF; l++) if (F.level[n * N_LINE + l] > cap1 + 1e-9) cut.push(LINE_IDS[l]);
    out.lines.push(cut.length ? { icon: 'treasury', tone: 'warn', text: `${cut.length} budget line${cut.length > 1 ? 's' : ''} above ${Math.round(cap1 * 100)}% would be cut to it (${cut.join(', ').replace(/_/g, ' ')})`, unit: null }
      : { icon: 'treasury', tone: 'info', text: `Budget lines may run up to ${Math.round(cap1 * 100)}% of need`, unit: null });
  }
}

/** lawMethodLines: production-method steps the target law forbids (V3 disallowing_laws) that n's buildings run now, and
 *  the law wage floor before and after (WAGE_TARGET: Labor Rights and Welfare). */
function lawMethodLines(w, t, n, lg, now, step, mine, out) {
  const row = (k) => t.laws.rows.find((r) => r.group === LG_IDS[lg] && r.order === k + 1);
  const to = row(step)?.id, from = row(now)?.id;
  if (to && t.methodsteps?.rows?.some((r) => r.forbiddenBy?.length)) {
    let k = 0, lv = 0, rev = 0, freed = 0;
    const steps = new Map(), names = new Set();
    for (const r of t.methodsteps.rows) if (r.forbiddenBy?.length) steps.set(r.id, r);
    for (const bd of w.buildings) {
      if (bd.closed || w.states.nation[bd.state] !== n) continue;
      const p = partsOf(t, bd.method);
      if (!p) continue;
      for (const g of groupsOf(t, p.type)) {
        const r = p[g] ? steps.get(p[g]) : null;
        if (!r) continue;
        if (r.forbiddenBy.includes(to)) { k++; lv += bd.levels ?? Math.max(1, Math.ceil((bd.built ?? bd.capacity ?? 0) - 1e-6)); rev += Math.max(0, bd.revE ?? 0); names.add(r.name ?? r.id); }
        else if (from && r.forbiddenBy.includes(from)) freed++;
      }
    }
    if (k > 0) out.lines.push({ icon: 'building', tone: 'warn', text: `${k} building${k > 1 ? 's' : ''} (${lv < 10 ? lv.toFixed(1) : Math.round(lv)} levels) running ${[...names].join(', ')} switch back at once`, value: rev, unit: 'money_week', note: 'their sales a week now, before the switch' });
    else {
      const allowed = [...steps.values()].filter((r) => from && r.forbiddenBy.includes(from) && !r.forbiddenBy.includes(to));
      if (allowed.length) out.lines.push({ icon: 'building', tone: 'info', text: `Owners may take up ${[...new Set(allowed.map((r) => r.name ?? r.id))].join(', ')} again`, unit: null });
    }
  }
  if (LG_IDS[lg] === 'working_hours' || LG_IDS[lg] === 'poor_relief') {
    const P = w.politics, h = P.law[n * NLG + L.WORKING_HOURS], rl = P.law[n * NLG + L.POOR_RELIEF];
    const sl = (rr) => (rr > 0 ? Math.max(1, ssLevel(w, n)) : 0);   // Social Security level after the change: today's, at least 1 when a Welfare law brings it
    const wl = (hh) => (hh > 0 ? Math.max(1, workplaceLevel(w, n)) : 0);   // Workplace Safety level after the change: today's, at least 1 when a Labor Rights law brings it
    const f = (hh, rr) => { const x = wl(hh) * (WORKPLACE.MIN_WAGE[hh] ?? 0) + sl(rr) * (WAGE_TARGET.RELIEF[rr] ?? 0); return x > 0 ? 1 + x : 0; };
    const f0 = f(h, rl), f1 = LG_IDS[lg] === 'working_hours' ? f(step, rl) : f(h, step);
    if (f0 !== f1) {
      let b = 0;
      for (const s of mine) b += w.households?.basicCost?.[s] ?? 0;
      b = mine.length ? b / mine.length : 0;
      out.lines.push({ icon: 'coin', tone: f1 > f0 ? 'warn' : 'info', text: f1 > 0 ? `Wage floor: ${f1.toFixed(1)}\u00d7 the Basic basket in every works (Servants and Cottagers not covered)` : 'No wage floor', value: f1 * b, was: f0 * b, unit: 'money_week', note: 'a worker a week, at this week\u2019s basket (average of your states)' });
    }
  }
}

function lawPreview(env, { group, step, nation } = {}) {
  const w = env.sim.world, t = env.sim.tables;
  const n = nation == null ? env.me : (typeof nation === 'number' ? nation : t.nations.index.get(nation));
  const lg = typeof group === 'number' ? group : LG_IDS.indexOf(group);
  const field = MIRROR[lg], N = w.nations;
  const now = field && N[field] ? N[field][n] : null;
  const out = { group: LG_IDS[lg] ?? group, step, now, lines: [] };
  if (!(n >= 0) || lg < 0 || step == null || step === now) return out;
  const nS = w.dims.nStates, mine = [];
  for (let s = 0; s < nS; s++) if (w.states.nation[s] === n) mine.push(s);
  if (LG_IDS[lg] === 'tariff') {
    // the law sets caps; goods sit at Low Tariffs (a quarter of the cap) unless changed: the headline compares steps there
    const r0 = (TARIFF_LEVELS[now] ?? 0) * LEVEL_FRACTION[1], r1 = (TARIFF_LEVELS[step] ?? 0) * LEVEL_FRACTION[1], duty0 = N.tariffWeek?.[n] ?? 0;
    let base = r0 > 0 ? duty0 / r0 : null, note = 'at last week\u2019s imports, before traders react';
    if (base == null) {   // free trade now: the bilateral book (gold, nation-to-nation; overseas regions are not booked)
      const b = w.trade?.book, nN = w.dims.nNations, nG = w.dims.nGoods;
      if (b?.year && N.par?.[n] > 0) {
        let gold = 0;
        for (let x = 0; x < nN; x++) for (let g = 0; g < nG; g++) { const i = (n * nN + x) * nG + g; gold += (b.year[i] ?? 0) + (b.month?.[i] ?? 0); }
        const weeks = Math.max(1, Math.min(52, w.week));
        base = gold / weeks / N.par[n];
        note = 'at this year\u2019s average imports from other nations, before traders react';
      }
    }
    if (base != null) {
      out.lines.push({ icon: 'tax', tone: r1 > r0 ? 'pos' : 'neg', text: `Customs duty: ${Math.round(r1 * 100)}% instead of ${Math.round(r0 * 100)}%`, value: base * r1, was: base * r0, unit: 'money_week', note, delta: base * (r1 - r0) });
      out.lines.push({ icon: 'trade', tone: r1 > r0 ? 'warn' : 'info', text: r1 > r0 ? 'Imports cost more at the border: dearer foreign goods, more room for your own makers' : 'Imports get cheaper at the border: cheaper foreign goods, more competition for your makers', unit: null });
    }
  } else if (LG_IDS[lg] === 'poor_relief') {
    const lvNow = ssLevel(w, n), k0 = reliefRate(now, lvNow), k1 = reliefRate(step, step > 0 ? Math.max(1, lvNow) : 0);   // at today's Social Security level (1 when it starts)
    // each step is priced with its own coverage and share: the jobless and every low paid worker topped up to k x Wf
    const r0 = reliefByProf(w, t, k0, now), r1 = reliefByProf(w, t, k1, step), nP = w.labour.wp.length;
    let b0 = 0, b1 = 0, jl = 0;
    for (const s of mine) {
      for (let p = 0; p < nP; p++) { b0 += r0[s * nP + p]; b1 += r1[s * nP + p]; }
      jl += joblessIn(w, s, (p) => reliefCovered(w, step, p));
    }
    out.lines.push({ icon: 'treasury', tone: b1 > b0 ? 'neg' : 'pos', text: `Welfare bill this week: the jobless (about ${jl >= 1 ? `${jl < 10 ? jl.toFixed(1) : Math.round(jl)}k` : Math.round(jl * 1000)} people covered) and workers paid under the share`, value: b1, was: b0, unit: 'money_week', note: 'at this week\u2019s unemployed and wages, before people react', delta: -(b1 - b0) });
  } else if (LG_IDS[lg] === 'economic_system' && step === ECON.PLANNED) {
    // V3: Command Economy halves the nationalisation price and allows it without compensation; its AI nationalises, the player chooses
    let total = 0, count = 0, levels = 0;
    for (const b of w.buildings) {
      const S = natShares(w, t, b, n); if (!S.length) continue;
      const lv = S.reduce((a, s) => a + s.lv, 0);
      total += natBase(w, t, b) * (1 + NATIONALIZE.COST_MULT[ECON.PLANNED]) * lv; levels += lv; count++;
    }
    out.lines.push({ icon: 'treasury', tone: 'neg', text: `Nationalise ${levels} private levels in ${count} buildings: this much with compensation, nothing without`, value: total, unit: 'money', note: 'each building\u2019s Owners panel; the AI takes 5 levels a building a month' });
  }
  lawPreviewMore(env, w, t, n, lg, now, step, mine, out);
  lawMethodLines(w, t, n, lg, now, step, mine, out);
  // V3 law tooltip: the net a week of the treasury lines, the enactment (same odds as the Enact dialog) and approval
  const ds = out.lines.filter((x) => typeof x.delta === 'number' && Number.isFinite(x.delta));
  out.net = ds.length ? ds.reduce((a, x) => a + x.delta, 0) : null;
  if (n === (env.me ?? 0)) {
    const o = campaignOdds(env, { lawGroup: LG_IDS[lg], step });
    if (o) { out.enact = { W: o.W, pass: o.pass, adv: o.adv, stall: o.stall, debate: o.debate, win: o.win, interval: o.interval, cost: o.cost }; out.approval = o.gains; }
  }
  return out;
}

/**
 * staffShortOf(env, bd) -> [{ prof, need, employed, short, joblessHere, nearest: { state, jobless } | null }]: per
 * profession, the staff the building wants this week (the staffNumbers rule: lines at max(run, KEEP)) against those it has, for professions short by more than 5%; the jobless of that profession in
 * its state and the own state with the most of them (priority 5 / bible s.11 "Short of 400 Mechanics").
 */
function staffShortOf(env, bd) {
  const w = env.sim.world, t = env.sim.tables;
  if (bd.plot || bd.mothballed || bd.closed || !(bd.capacity > 0) || !Array.isArray(bd.emp)) return [];
  const LP = labourParams(t), lines = linesOf(t, LP, bd), ru = bd.run ?? 0, by = new Map();
  lines.forEach((x, l) => {
    const f = x.perCap * bd.capacity, need = f * Math.max(ru, KEEP);
    const o = by.get(x.p) ?? { need: 0, employed: 0 };
    o.need += need; o.employed += bd.emp[l] ?? 0; by.set(x.p, o);
  });
  const n = w.states.nation[bd.state], out = [];
  for (const [p, o] of by) {
    if (!(o.need > 0) || o.employed >= o.need * 0.95) continue;
    let best = null;
    for (let s = 0; s < w.dims.nStates; s++) {
      if (w.states.nation[s] !== n || s === bd.state) continue;
      const j = joblessOf(w, LP, s, p);
      if (j > 0.05 && (!best || j > best.jobless)) best = { state: t.states.rows[s].id, jobless: j };
    }
    out.push({ prof: t.professions.rows[p]?.id ?? p, need: o.need, employed: o.employed, short: o.need - o.employed,
      joblessHere: joblessOf(w, LP, bd.state, p), nearest: best });
  }
  return out.sort((a, c) => c.short - a.short);
}

/**
 * foodsec(env) -> { week, bought, harvest }: what the Food Security tab needs beyond the snapshot. bought[stateId][goodId] = what the households
 * of the state bought last week (env.hhBuy.qtyS; of the staple need's goods only); harvest = { regime, blight, states: { stateId: { disaster, q } } }
 * from world.harvest (core/events/harvest.js): the continent's wet / dry run, the blighted crop, each state's disaster and yield multiplier.
 */
function foodsec(env) {
  const w = env.sim.world, t = env.sim.tables, H = env.hhBuy, nG = w.dims.nGoods, nS = w.dims.nStates;
  const need = (t.needs?.rows ?? []).find((r) => r.id === 'staple_food');
  const gs = (need?.goods ?? []).map((x) => t.goods.index.get(x.good)).filter((g) => g != null);
  const bought = {};
  for (let s = 0; s < nS; s++) {
    const o = {};
    if (H?.qtyS) for (const g of gs) if (H.qtyS[s * nG + g] > 0) o[t.goods.rows[g].id] = H.qtyS[s * nG + g];
    bought[t.states.rows[s].id] = o;
  }
  const hv = w.harvest, states = {};
  if (hv?.on) {
    const D = ['none', 'flood', 'drought', 'frost'];
    for (let s = 0; s < nS; s++) states[t.states.rows[s].id] = { disaster: D[hv.disaster[s]] ?? 'none', q: hv.q[s], dMult: hv.dMult[s] };
  }
  return { week: H?.week ?? null, bought, harvest: { on: hv?.on ? 1 : 0, regime: ['normal', 'wet', 'dry'][hv?.regime ?? 0], blight: hv && hv.blightGood >= 0 ? t.goods.rows[hv.blightGood].id : null, states } };
}

function hhbuy(env, { good, prof, nation } = {}) {
  const H = env.hhBuy, w = env.sim.world, t = env.sim.tables;
  const n = nation == null ? env.me : (typeof nation === 'number' ? nation : t.nations.index.get(nation));
  if (!H || !(n >= 0)) return { week: null, rows: [] };
  const { nP, nG } = H, P = t.professions?.rows ?? [];
  if (good != null) {
    const g = typeof good === 'number' ? good : t.goods.index.get(good);
    if (g == null) throw new Error(`detail: unknown good "${good}"`);
    let tq = 0, tv = 0, demand = 0;
    const rows = [];
    for (let p = 0; p < nP; p++) {
      const i = (n * nP + p) * nG + g, q = H.qty[i], v = H.val[i];
      tq += q; tv += v;
      if (q > 0) rows.push({ prof: P[p]?.id ?? String(p), qty: q, value: v });
    }
    for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === n) demand += w.markets.demand[s * nG + g];
    rows.sort((a, b) => b.qty - a.qty);
    for (const r of rows) r.share = tq > 0 ? r.qty / tq : 0;
    return { week: H.week, good: t.goods.rows[g].id, nation: n, qty: tq, value: tv, demand, rows };
  }
  const p = typeof prof === 'number' ? prof : P.findIndex((r) => r.id === prof);
  if (!(p >= 0)) throw new Error(`detail: unknown profession "${prof}"`);
  let tv = 0;
  const rows = [];
  for (let g = 0; g < nG; g++) {
    const i = (n * nP + p) * nG + g;
    tv += H.val[i];
    if (H.qty[i] > 0) rows.push({ good: t.goods.rows[g].id, qty: H.qty[i], value: H.val[i] });
  }
  rows.sort((a, b) => b.value - a.value);
  for (const r of rows) r.share = tv > 0 ? r.value / tv : 0;
  return { week: H.week, prof: P[p].id, nation: n, value: tv, rows, employers: employersOf(env, n, p), needs: needsOf(env, n, p) };
}

/**
 * needsOf(env, n, p) -> [{ need, name, fill, goods: [{ good, share }] }]: for each goods need of the needs table
 * (lodging and services apart), last week's units got ÷ units the households planned to buy (scratch.hh.qG) over the
 * need's goods, and each good's share of what was got. Priority 5 (screens bible s.12 Needs panel). Skips needs
 * nobody planned to buy.
 */
function needsOf(env, n, p) {
  const H = env.hhBuy, t = env.sim.tables, N = t.needs?.rows ?? [];
  if (!H?.want) return [];
  const { nP, nG } = H, out = [];
  for (const row of N) {
    let got = 0, want = 0;
    const goods = [];
    for (const x of row.goods ?? []) {
      const g = t.goods.index.get(x.good);
      if (g == null) continue;
      const i = (n * nP + p) * nG + g;
      got += H.qty[i]; want += H.want[i];
      if (H.qty[i] > 0) goods.push({ good: x.good, qty: H.qty[i] });
    }
    if (!(want > 0)) continue;
    goods.sort((a, b) => b.qty - a.qty);
    for (const x of goods) x.share = got > 0 ? x.qty / got : 0;
    // bible s.12 "switches with reason": every good of the need with its price ÷ normal in nation n (mean of its states)
    const w = env.sim.world, nG2 = w.dims.nGoods, own = [];
    for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === n) own.push(s);
    const prices = (row.goods ?? []).map((x) => {
      const g = t.goods.index.get(x.good); if (g == null || !own.length) return null;
      let r = 0, k = 0;
      for (const s of own) { const b = baseOf(w, t, s, g); if (b > 0) { r += w.markets.price[s * nG2 + g] / b; k++; } }
      return k ? { good: x.good, ratio: r / k, share: goods.find((y) => y.good === x.good)?.share ?? 0 } : null;
    }).filter(Boolean);
    out.push({ need: row.id, name: row.name, fill: Math.min(1, got / want), goods, prices });
  }
  return out;
}

/**
 * employersOf(env, n, p) -> [{ type, employed, full, sites }] by building type: staff units of profession p employed now
 * (building.emp per staff line) and needed at full capacity, in nation n's buildings (family plots apart), largest
 * first. Priority 5: Workforce "Works in".
 */
function employersOf(env, n, p) {
  const w = env.sim.world, t = env.sim.tables, LP = labourParams(t), by = new Map();
  for (const bd of w.buildings) {
    if (bd.plot || w.states.nation[bd.state] !== n || !Array.isArray(bd.emp)) continue;
    const lines = linesOf(t, LP, bd);
    let e = 0, f = 0;
    for (let l = 0; l < lines.length; l++) if (lines[l].p === p) { e += bd.emp[l] ?? 0; f += lines[l].perCap * Math.max(0, bd.capacity); }
    if (!(f > 0)) continue;
    const r = by.get(bd.type) ?? { type: bd.type, employed: 0, full: 0, sites: 0 };
    r.employed += e; r.full += f; r.sites += 1;
    by.set(bd.type, r);
  }
  return [...by.values()].sort((a, b) => b.employed - a.employed || b.full - a.full);
}

function state(env, id) {
  const { sim } = env, w = sim.world, t = sim.tables, s = stateIdx(t, id), nG = w.dims.nGoods, m = w.markets;
  const buildings = [];
  w.buildings.forEach((b, i) => { if (b.state === s) buildings.push({ index: i, id: b.id, type: b.type, method: b.method, technique: techId(t, b.method), capacity: b.capacity,
    built: b.built, run: b.run, profit: b.acct.profit, closed: b.closed ? 1 : 0, mothballed: b.mothballed ? 1 : 0 }); });
  const sites = (w.sites ?? []).filter((x) => x.state === s && !x.done && !x.abandoned)
    .map((x) => ({ id: x.id, type: x.type, size: x.size, frac: x.crewWeeks > 0 ? x.workDone / x.crewWeeks : 1, weeks: x.weeks, stall: x.stall, retool: x.retool ? 1 : 0 }));
  // night 3: a state project queued for State works money (fiscal.queue) showed nowhere on the state ('Nothing being built')
  const queued = (w.fiscal?.queue ?? []).map((q, k) => ({ q, k })).filter(({ q }) => q.state === s)
    .map(({ q, k }) => ({ id: `q${k}`, type: q.type, size: q.size, place: k + 1, week: q.week }));
  const goods = [];
  for (let g = 0; g < nG; g++) {
    const i = s * nG + g;
    goods.push({ good: t.goods.rows[g].id, value: m.price[i] * (m.demand[i] + m.supply[i]), made: w.flows.made[i], demand: m.demand[i], band: m.band[i] });
  }
  // night 3: before the first market week every value is 0 and the alphabetical tie-break listed appliances, arms, motorcars
  const top = goods.filter((x) => x.value > 0).sort((a, b) => b.value - a.value || a.good.localeCompare(b.good)).slice(0, 5);
  // night 3: bible s.4 Land tab "harvest ×": this year's harvest multiplier, the April outlook and any disaster
  const Hv = w.harvest?.on ? w.harvest : null;
  const harvest = Hv ? { year: Hv.year, q: Hv.q[s], outlook: Hv.outlook[s], disaster: Hv.disaster[s], regime: Hv.regime } : null;
  return { index: s, id: t.states.rows[s].id, nation: w.states.nation[s], buildings, sites, queued, topGoods: top, harvest,
    short: goods.filter((x) => x.band > 0).map((x) => x.good), glut: goods.filter((x) => x.band < 0).map((x) => x.good),
    // bible s.4 Workforce tab "this month's moves": the latest noted profession moves here (core/pop/professions.js notes
    // a rule when its monthly movers change by POP.NOTE_MOVE or more, so this is the moves that changed, not all of them)
    moves: (env.hist?.reasons({ actor: { type: 'state', id: t.states.rows[s].id }, kinds: ['profession'], limit: 6 }) ?? [])
      .map((r) => ({ week: r.week, act: r.act, to: r.target?.id, from: r.because?.find((b) => b.factor === 'from')?.value, amount: r.amount })) };
}

function route(env, key) {
  const { sim } = env, w = sim.world;
  const r = (w.trade?.routes ?? []).find((x) => String(x.key) === String(key));
  if (!r) throw new Error(`detail: no route "${key}"`);
  const out = plain(r);
  out.modeIds = Array.from(r.modes ?? [], (m) => MODE_IDS[m] ?? '?');
  return out;
}

function tech(env, id) {
  const { sim } = env, w = sim.world, t = sim.tables;
  const i = t.techs?.index?.get(id);
  if (i == null) return { id, known: [], row: null, cost: null, note: 'This map has no tech table.' };
  const nT = t.techs.rows.length, known = [];
  for (let n = 0; n < w.dims.nNations; n++) if (w.nations.tech?.[n * nT + i]) known.push(t.nations.rows[n].id);
  const R = w.research;
  const cost = R?.cost ? Array.from({ length: w.dims.nNations }, (_, n) => R.cost[n * nT + i] ?? null) : null;
  // bible s.14 "buy or sell a licence": sellers = nations that know it, allow patents and have not refused to sell
  const me = env.me, mine = me >= 0 && w.nations.tech?.[me * nT + i] === 1;
  const sellers = known.filter((nid) => { const m = t.nations.index.get(nid); return m !== me && (w.nations.patents?.[m] ?? 1) !== 0 && R?.sells?.[m] !== 0; });
  const licence = R && me >= 0 && !mine ? { price: licencePrice(t, i) / (w.nations.par?.[me] || 1), royalty: ROYALTY, royaltyYears: ROYALTY_W / 52, sellers,
    open: researchable(w, t, me, i), treasury: w.nations.treasury[me], pending: (R.orders ?? []).some((o) => o.nation === me && o.tech === i) } : null;
  return { id, row: plain(t.techs.rows[i]), known, cost, economy: techEconomy(env, id), licence };
}

/**
 * techEconomy(env, tid) -> [{ method, name, building, sites, better, gain, canSwitch }] (priority 8: research linked to
 * economic consequences): for each method this tech opens, the player's buildings of that type, how many would earn more
 * on it at this week's local prices and wages (methodCards, the building page's own cards) and the summed weekly gain of
 * those. canSwitch = how many of them the player may switch (state-owned, or every one under a Planned economy).
 */
function techEconomy(env, tid) {
  const { sim } = env, w = sim.world, t = sim.tables, M = t.methods;
  if (!M || !(env.me >= 0)) return [];
  const out = [];
  M.rows.forEach((row) => {
    if (!(row.needs ?? []).includes(tid)) return;
    let sites = 0, better = 0, gain = 0, can = 0;
    w.buildings.forEach((bd, b) => {
      if (bd.type !== row.building || bd.closed || bd.plot || w.states.nation[bd.state] !== env.me) return;
      const mc = methodCards(env, b);
      const c = mc?.cards.find((x) => x.id === row.id), cur = mc?.cards.find((x) => x.current);
      if (!c || !cur || c.current) return;
      sites++;
      const d = c.profit - cur.profit;
      if (d > 0) { better++; gain += d; if (mc.canSwitch) can++; }
    });
    const nT = t.techs?.rows?.length ?? 0;
    const also = (row.needs ?? []).filter((x) => x !== tid && !w.nations.tech?.[env.me * nT + (t.techs.index.get(x) ?? -1)]);
    out.push({ method: row.id, name: row.name, building: row.building, sites, better, gain, canSwitch: can, alsoNeeds: also });
  });
  return out;
}

function preview(env, args) {
  const kind = args?.kind;
  if (kind === 'crisis') return explain(env, `crisis:${args.args?.nation}:${args.args?.card}`);
  const fn = PREVIEWS[kind];
  if (!fn) return { title: kind, icon: 'lock', lines: [], pending: true, hint: `Not yet: no preview for "${kind}".` };
  return fn(env, args.args ?? {});
}

/**
 * agreements(env) -> bible Screens s.7 Agreements panel and the tariff-war risk line, for the player's nation:
 *   list  [{ nation, kind: treaty|pact|null, cut (tariff cut share), ally: guarantee|alliance|null, rel }]
 *   wars  [{ with, good, since, rounds, rel }]
 *   risk  [{ nation, share, good }]: partners selling more than DIPLO.WAR_SHARE of their exports (trade book, this
 *         year) to you, so a tariff rise or protection would start a tariff war (core/politics/diplomacy.js detectWars)
 */
/**
 * campaignOdds(env, { lawGroup, step }) -> { W, p, q, S, cost } for a campaign the player has not started (bible s.10
 * "Campaign panel: odds %, weeks, cost a week"; night 3: the start dialog said they are worked out only once it starts).
 * The same odds() the campaign uses at its start (no concessions or patrons yet); read-only. null without politics.
 */
function campaignOdds(env, { lawGroup, step }) {
  const w = env.sim.world, t = env.sim.tables, me = env.me ?? 0;
  if (!w.politics) return null;
  const lg = lawGroupOf(lawGroup ?? step), st = lg >= 0 ? stepOfId(lawInfo(t), lg, step) : -1;
  if (lg < 0 || st < 0) return null;
  const o = campaignOddsOf(w, t, me, lg, st, null);
  let cost = null;
  try { cost = campaignCostOf(w, politicsGather({ world: w, tables: t }), me); } catch { /* inputs not ready */ }
  // night 3: each Interest's stance gain (target minus current), the value the running campaign panel lists, so the start dialog's dots agree
  const gains = {};
  try { const sg = campaignGainsOf(w, t, me, lg, st); IG_IDS_C.forEach((id, g) => { gains[id] = sg[g]; }); } catch { /* stances not ready */ }
  return { W: o.W, S: o.S, pass: o.pass, adv: o.adv, stall: o.stall, debate: o.debate, win: o.win, interval: o.interval, cost, gains };
}

function agreements(env) {
  const w = env.sim.world, t = env.sim.tables, me = env.me ?? 0, nN = w.dims.nNations, nG = w.dims.nGoods, D = w.diplo;
  if (!D) return { list: [], wars: [], risk: [] };
  const nidOf = (n) => t.nations.rows[n]?.id ?? n;
  const book = (imp, exp, g) => w.trade?.book?.year?.[(imp * nN + exp) * nG + g] ?? 0;
  const KIND = [null, 'treaty', 'pact'];
  const list = [];
  for (let b = 0; b < nN; b++) {
    if (b === me) continue;
    const i = me * nN + b, lvl = D.agree[i], al = D.ally[i];
    if (lvl || al) list.push({ nation: nidOf(b), kind: KIND[lvl] ?? null, cut: lvl ? 1 - (DIPLO.FACTOR[lvl] ?? 1) : 0, ally: al === 2 ? 'alliance' : al === 1 ? 'guarantee' : null, rel: D.rel[i] });
  }
  const wars = D.wars.filter((x) => x.a === me || x.b === me).map((x) => {
    const o = x.a === me ? x.b : x.a;
    return { with: nidOf(o), good: x.good >= 0 ? t.goods.rows[x.good].id : null, since: x.since, rounds: x.rounds, rel: D.rel[me * nN + o] };
  });
  const risk = [];
  for (let b = 0; b < nN; b++) {
    if (b === me || D.wars.some((x) => (x.a === me && x.b === b) || (x.a === b && x.b === me))) continue;
    const row = t.nations.rows[b];
    if (row && row.capital == null && row.archetype == null) continue;   // unorganised territory: no government to retaliate
    let toMe = 0, all = 0, top = -1, topV = 0;
    for (let g = 0; g < nG; g++) {
      const v = book(me, b, g); toMe += v;
      if (v > topV) { topV = v; top = g; }
      for (let m = 0; m < nN; m++) if (m !== b) all += book(m, b, g);
    }
    if (all > 0 && toMe / all > DIPLO.WAR_SHARE) risk.push({ nation: nidOf(b), share: toMe / all, good: top >= 0 ? t.goods.rows[top].id : null });
  }
  risk.sort((a, b) => b.share - a.share);
  // hegemon (diplomacy.js monthEnd: output > 1.5 x the next or > 20% of the continent; others' relations +10 with each other)
  const out = gdpGoldAll(w);   // in gold, as diplomacy.monthEnd compares them
  let top = 0, total = 0, second = 0;
  for (let n = 0; n < nN; n++) { total += out[n] ?? 0; if ((out[n] ?? 0) > (out[top] ?? 0)) top = n; }
  for (let n = 0; n < nN; n++) if (n !== top && (out[n] ?? 0) > second) second = out[n];
  const hegemon = { nation: D.hegemon >= 0 ? nidOf(D.hegemon) : null, leader: nidOf(top), share: total > 0 ? out[top] / total : 0,
    ratio: second > 0 ? out[top] / second : null, next: DIPLO.HEGEMON_NEXT, shareLine: DIPLO.HEGEMON_SHARE, bonus: DIPLO.HEGEMON };
  // Power Blocs (V3 Trade League): the player's bloc, every bloc, leverage over each nation, invite and join-request scores
  const blocs = D.blocs ? blocsView(w, t, me) : null;
  // bible s.15 "each answer's score": how each nation would answer a trade agreement from the player (the named parts add up to the score)
  const igIds = (t.interest_groups?.rows ?? []).map((r) => r.id);
  const answers = Array.from({ length: nN }, (_, n) => {
    if (n === me) return null;
    const s = answerScore(w, t, n, me);
    return { score: s.score, freeTrade: s.freeTrade, give: s.give, receive: s.receive, econ: s.econ, groups: s.groups, parts: s.groupParts.map((v, g) => ({ id: igIds[g] ?? String(g), v })) };
  });
  // night 3 (bible s.15 Intentions): each nation's public plans: its running law campaign (lg, step, progress) and the
  // head of its State works queue (announced public works). Private investment plans stay hidden (open point 21).
  const info = lawInfo(t), Pol = w.politics, Q = w.fiscal?.queue ?? [];
  const intents = t.nations.rows.map((r, n) => {
    const c = Pol?.campaign?.[n];
    const row = c && info ? info.rowOf[c.lg]?.[c.target] : undefined;
    const campaign = c ? { group: LG_IDS[c.lg], law: row != null ? info.rows[row].name ?? info.rows[row].id : null, progress: c.progress } : null;
    const works = Q.filter((q) => q.nation === n).slice(0, 3).map((q) => ({ type: q.type, state: t.states.rows[q.state]?.id ?? null, to: Number.isInteger(q.end) ? t.states.rows[q.end]?.id ?? null : null }));
    // state construction already under way (a started project leaves the queue): TREASURY sites of purpose 'state'
    const building = (w.sites ?? []).filter((x) => x.owner === n && !x.done && !x.abandoned && x.ownerType === HOLDER.TREASURY && x.purpose === 'state')
      .slice(0, 3).map((x) => ({ type: x.type, state: t.states.rows[x.state]?.id ?? null }));
    return { campaign, works, building };
  });
  // Improve relations: the weekly cost, what an embassy earns, and for each nation whether yours is open, the goodwill it has
  // earned (both ways) and why a new one is refused (checkEmbassy code) -> the nation card's button
  const embassy = { cost: embassyCost(w, me), gain: DIPLO.EMBASSY_GAIN, max: DIPLO.EMBASSY_MAX, end: DIPLO.EMBASSY_END_REL, to: {} };
  for (let b = 0; b < nN; b++) {
    if (b === me) continue;
    const on = D.embassy?.[me * nN + b] === 1;
    embassy.to[nidOf(b)] = { on, goodwill: goodwillOf(w, me, b), stalled: on && D.embassyStall?.[me * nN + b] === 1, blocked: on ? null : checkEmbassy({ world: w, tables: t }, me, b) };
  }
  // country panel: why each agreement cannot be proposed to each nation right now (checkPropose code, null = open)
  const proposals = {};
  for (let b = 0; b < nN; b++) { if (b === me) continue; proposals[nidOf(b)] = {}; for (const k of Object.keys(DIPLO.THRESH)) proposals[nidOf(b)][k] = checkPropose({ world: w, tables: t }, me, b, k); }
  return { list, wars, risk: risk.slice(0, 6), warShare: DIPLO.WAR_SHARE, hegemon, blocs, answers, thresh: DIPLO.THRESH, intents, embassy, proposals };
}

/**
 * savings(env) -> bible Screens s.7 "Best savings": the road legs inside your territory (both ends yours, rail allowed,
 * no track yet) where a railway would save most freight, £ a year = Σ over live routes on the leg of flow a week x
 * (road cost per unit - rail cost per unit) x 52. Rail cost = rail freight units (legs.js freightUnitsAt, the leg's
 * length and rail terrain) x the railfreight price at the leg's first end. An estimate at today's flows and prices:
 * new track also draws new traffic, and a railway's own costs are not taken off.
 *   [{ leg, from, to, perYear, goods: [good ids, largest first], routes }]  (top 5)
 */
/**
 * emigration(env) -> bible Screens s.8.2: your states' leavers, arrivals and returns (this year so far and last year,
 * pop.year / pop.lastYear COL.EMIG / IMMIG / RET), and per overseas region what a hand earns there (abroad.js
 * regionProspects, gold a month) against your hands' going wage, its push factor, and the shortest sail from your ports.
 */
function emigration(env) {
  const w = env.sim.world, t = env.sim.tables, me = env.me ?? 0, nS = w.dims.nStates, P = w.pop;
  if (!P?.on) return { on: false };
  const M = popMeta(t), y = yearOf(dateOf(w.week, w.startYear)), own = [], par = w.nations.par?.[me] || 1;
  for (let s = 0; s < nS; s++) if (w.states.nation[s] === me) own.push(s);
  const flows = (arr, s) => ({ out: arr[s * NCOL_FLOW + COL.EMIG], in: arr[s * NCOL_FLOW + COL.IMMIG], back: arr[s * NCOL_FLOW + COL.RET] });
  const states = own.map((s) => ({ state: t.states.rows[s].id, year: flows(P.year, s), last: flows(P.lastYear, s) }))
    .filter((r) => r.year.out + r.year.in + r.year.back + r.last.out + r.last.in + r.last.back > 0);
  const hands = M.ha >= 0 ? M.ids[M.ha] : null;
  let wsum = 0, k = 0;
  const hp = hands ? labourParams(t).ids.indexOf(hands) : -1;   // wageWeek takes the labour profession index
  if (hp >= 0) for (const s of own) { const v = wageWeek(w, t, s, hp); if (v > 0) { wsum += v; k++; } }
  const homeMonth = k ? (wsum / k) * 52 / 12 : null;
  const regions = M.regions.map((r, i) => {
    let sail = -1;
    for (const s of own) { const x = sailWeeks(w, t, s, i, false); if (x >= 0 && (sail < 0 || x < sail)) sail = x; }
    // regionProspects is gold a month; wages are local money (gold = local x par): shown in local money
    return { region: r.id, name: r.row.name ?? r.id, there: regionProspects(w, t, i, M.ha, y) / par, push: pushOf(w, t, i, y), sail };
  });
  return { on: true, states, hands, homeMonth, regions, handWageRef: P.ref?.handWage ?? null };
}

/**
 * losses(env) -> bible s.19.1 loss warnings and expectation gap for the player's nation:
 *  receivership: counting defaults (partial / full) in the last 520 weeks (2 = Receivership; losses.js receivership);
 *  collapse: treasury ÷ mean weekly spending of 13 weeks against 2 (Collapse if the regime falls below it) and unrest
 *  against 45 (regime danger); gap: per profession, heads-weighted living level wl against an employed worker's
 *  expected level wlE over own states (households.js), worst first.
 */
/**
 * historyCheck(env) -> { years, from, to, rows: [{ id, label, real, pass, you, cont, status: 'ok' | 'off' | 'pending' | 'none', note }] }
 * Bible "History targets" (pass ranges for Aurelith), measured from the Verdict's saved year slots (verdict.years),
 * the host's yearly farm-share and price-spread memory, and today's tech table. Before 1900 a target that is judged
 * at the end shows its pace ("pending") rather than a pass / fail.
 */
/**
 * overseasPrices(env, { good }) -> [{ region, name, side: 'buys' | 'sells', price, ref }] (bible s.6.2: overseas
 * reference prices on the good card). Prices in the player's money (gold ÷ par); regions that do not trade it are left out.
 */
function overseasPrices(env, args = {}) {
  const { sim } = env, w = sim.world, t = sim.tables, O = w.continent?.overseas;
  const g = t.goods.index.get(args.good), nG = t.goods.rows.length;
  if (!O || g == null) return [];
  const par = env.me >= 0 ? (w.nations.par?.[env.me] || 1) : 1;
  return (t.overseas_regions?.rows ?? []).map((r, k) => {
    const i = k * nG + g;
    if (!O.side[i]) return null;
    return { region: r.id, name: r.name ?? r.id, side: O.side[i] > 0 ? 'buys' : 'sells', price: O.price[i] / par, ref: O.ref[i] / par };
  }).filter(Boolean);
}

/**
 * overseasMarket(env) -> { regions: [{ id, purse, normalPurse, appetite, goods: [{ good, side, price, normal, share, glut }] }] }
 * (the Overseas screen's "Market there", bible s.7/s.6.2): money in the player's money (gold ÷ par); appetite = what
 * Aurelith shipped to the region over 52 weeks ÷ its normal yearly buying (over 1: its buying price sags, depthFactor);
 * share = that ratio per good (bought from it for goods it sells); status = the engine's STATUS of its last price move.
 */
function overseasMarket(env) {
  const { sim } = env, w = sim.world, t = sim.tables, O = w.continent?.overseas;
  if (!O) return { regions: [] };
  const nG = t.goods.rows.length, RING = 52, par = env.me >= 0 ? (w.nations.par?.[env.me] || 1) : 1;
  const sum = (ring, i) => { let s = 0; for (let k = 0; k < RING; k++) s += ring[i * RING + k]; return s; };
  const regions = (t.overseas_regions?.rows ?? []).map((r, k) => {
    let sh = 0, nm = 0;
    const goods = [];
    for (let g = 0; g < nG; g++) {
      const i = k * nG + g, side = O.side[i];
      if (!side) continue;
      const moved = sum(side > 0 ? O.shipped : O.bought, i), share = O.normal[i] > 0 ? moved / O.normal[i] : null;
      if (side > 0) { sh += moved; nm += O.normal[i]; }
      goods.push({ good: t.goods.rows[g].id, side: side > 0 ? 'buys' : 'sells', price: O.price[i] / par, normal: O.ref[i] / par, share,
        status: ['normal', 'glut', 'thin', 'barter'][O.status?.[i] ?? 0] ?? 'normal' });   // core STATUS: why its buying price is off normal
    }
    return { id: r.id, purse: O.purse[k] / par, normalPurse: (O.normalPurse?.[k] ?? 0) / par, appetite: nm > 0 ? sh / nm : null, goods, ports: portsTo(k) };
  });
  return { regions };
  // night 3 (bible s.8.1 "sea time and freight from each of your ports"): every own state with a sea route to region k,
  // its sail weeks, steam or sail, and the freight of one unit of Grain there (coast + sea units x the port's shipping
  // price, the traders' seaUnitsOf rule), in the player's money (the port is the player's, so its price already is)
  function portsTo(k) {
    if (!(env.me >= 0)) return [];
    const kShip = serviceIndex(t, 'shipping'), nK = nServicesOf(w), gF = goodFreight(t), gi = t.goods.index.get('grain');
    const out = [];
    for (let s = 0; s < w.dims.nStates; s++) {
      if (w.states.nation[s] !== env.me) continue;
      const sr = seaRoute(w, t, s, k);
      if (!sr) continue;
      let freight = null;
      if (kShip >= 0 && gi != null) {
        const u = freightUnitsAt(gF.bulk[gi], gF.cls[gi], MODE.COAST, 1, 1, 1, true, sr.steam, 0) + freightUnitsAt(gF.bulk[gi], gF.cls[gi], MODE.SEA, 1, 1, 1, true, sr.steam, sr.sailWeeks);
        freight = u * w.services.price[s * nK + kShip];
      }
      out.push({ state: t.states.rows[s].id, sailWeeks: sr.sailWeeks, steam: sr.steam, freight });
    }
    return out.sort((a, b) => a.sailWeeks - b.sailWeeks || (a.freight ?? Infinity) - (b.freight ?? Infinity));
  }
}

/**
 * claims(env, { holder }) -> { power, bar, coolLeft, pending, states: [{ state, name, holder, holderPower, ratio, code }] }
 * (Diplomacy "Claim a state", politics.md s.6 / diplomacy.js press_claim): the holder's states that border the player,
 * with the power ratio a claim is judged on at month end (>= bar takes the state) and the press_claim refusal code
 * (null = may be pressed): diplomacy.checkClaim's order, re-done here because that one fills D.claims / D.claimWeek defaults.
 */
function claims(env, args) {
  const { sim } = env, w = sim.world, t = sim.tables, me = env.me, D = w.diplo;
  if (!D || !(me >= 0)) return { power: null, states: [] };
  const h = typeof args.holder === 'number' ? args.holder : t.nations.index.get(args.holder);
  const power = claimPower(w, me, false), cw = D.claimWeek?.[me];
  const busy = (D.claims ?? []).some((c) => c.claimant === me) ? 'pending' : cw !== undefined && w.week - cw < TERRITORY.CLAIM_COOL ? 'cooldown' : null;
  const states = [];
  for (let s = 0; s < w.dims.nStates; s++) {
    const hs = w.states.nation[s];
    if (hs === me || (h >= 0 && hs !== h)) continue;
    if (!stateNeighbours(w, t, s).includes(me)) continue;
    const hp = claimPower(w, hs, true);
    states.push({ state: t.states.rows[s].id, name: t.states.rows[s].name ?? t.states.rows[s].id, holder: t.nations.rows[hs].id,
      holderPower: hp, ratio: hp > 0 ? power / hp : null, code: canTransfer(w, t, s, me) ?? busy });
  }
  return { power, bar: TERRITORY.CLAIM_RATIO, rel: TERRITORY.CLAIM_REL, coolLeft: cw === undefined ? 0 : Math.max(0, TERRITORY.CLAIM_COOL - (w.week - cw)),
    pending: (D.claims ?? []).filter((c) => c.claimant === me).map((c) => t.states.rows[c.state].id), states };
}

/**
 * debtsWith(env, { other }) -> { theyOwe, weOwe, bondsHeld, bondsOwed, loansHeld, loansOwed } in the player's money
 * (Diplomacy nation card "loans owed and held", bible screens s.15): bonds one treasury issued that the other's banks
 * hold, and foreign bank loans (cur = the borrower's currency) from one nation's banks into the other.
 */
/**
 * levies(env) -> the player's stamp duties and investment nudges (bible s.9.1 stamp duty, s.9.6 nudges). Read-only:
 * fields levies.ensureLevies would create are read with their defaults (STAMP.START, empty lists).
 *   { on, stamp: [{ kind, rate, max, open, tech, quarter (changed this quarter), collected }], licenceTotal, subsidyTotal,
 *     nudges: [{ id, kind, type, state, building, rate, until }], limits: { rateMax, subsidyTypes, licences } }
 */
function levies(env) {
  const { sim, me } = env, w = sim.world, t = sim.tables, F = w.fiscal;
  if (!F) return { on: false, stamp: [], nudges: [] };
  const q = quarterOf(w);
  const stamp = STAMP.IDS.map((kind, k) => ({ kind, rate: F.stamp ? F.stamp[me * STAMP.N + k] : STAMP.START[k], max: STAMP.MAX[k],
    open: stampOpen(w, t, me, k), tech: STAMP.TECH[k], quarter: F.stampQ ? F.stampQ[me * STAMP.N + k] === q : false,
    collected: F.levyTotal ? F.levyTotal[me * LEVY.N + k] : 0 }));
  const nudges = (F.nudges ?? []).filter((x) => x.nation === me).map((x) => ({ id: x.id, kind: x.kind, type: x.type,
    state: x.state >= 0 ? t.states.rows[x.state].id : null, building: x.building, rate: x.rate, until: x.until >= 1e8 ? null : x.until }));
  // the Subsidies line's breakdown: every building of a subsidised type, and what the treasury paid it this week
  // (core/fiscal/levies.js runFullSubsidies sets bd.subsidyWeek)
  const subTypes = fullSubsidyOf(w, me), subsidised = [];
  for (const bd of w.buildings) {
    if (!bd.subsidised || w.states.nation[bd.state] !== me) continue;
    const ty = t.buildings.rows[t.buildings.index.get(bd.type)];
    subsidised.push({ id: bd.id, type: bd.type, typeName: ty?.name ?? bd.type, state: t.states.rows[bd.state]?.id,
      stateName: t.states.rows[bd.state]?.name ?? '', level: levelOf(t, bd), paid: bd.subsidyWeek ?? 0 });
  }
  const subTypeRows = subTypes.map((type) => ({ type, typeName: t.buildings.rows[t.buildings.index.get(type)]?.name ?? type }));
  return { on: true, stamp, licenceTotal: F.levyTotal ? F.levyTotal[me * LEVY.N + LEVY.LICENCE] : 0, subsidyTotal: F.subsidyTotal?.[me] ?? 0,
    subsidyTypes: subTypeRows, subsidised, nudges, limits: { rateMax: NUDGE.RATE_MAX, licences: NUDGE.LICENCES } };
}

function debtsWith(env, args) {
  const { sim } = env, w = sim.world, t = sim.tables, me = env.me, C = w.credit;
  const o = typeof args.other === 'number' ? args.other : t.nations.index.get(args.other);
  const out = { bondsHeld: 0, bondsOwed: 0, loansHeld: 0, loansOwed: 0 };
  if (!C || !(me >= 0) || !(o >= 0) || o === me) return { ...out, theyOwe: 0, weOwe: 0 };
  const par = w.nations.par, toMe = (x, c) => (par ? x * (par[c] || 1) / (par[me] || 1) : x);
  for (const b of C.bonds ?? []) {
    if (b.holderType !== 'bank' || !(b.face > 0)) continue;
    if (b.issuer === o && b.holder === me) out.bondsHeld += toMe(b.face, o);
    else if (b.issuer === me && b.holder === o) out.bondsOwed += toMe(b.face, me);
  }
  for (const ln of C.loans ?? []) {
    if (!ln.foreign || !(ln.principal > 0)) continue;
    if (ln.bank === me && ln.cur === o) out.loansHeld += toMe(ln.principal, o);
    else if (ln.bank === o && ln.cur === me) out.loansOwed += toMe(ln.principal, me);
  }
  return { ...out, theyOwe: out.bondsHeld + out.loansHeld, weOwe: out.bondsOwed + out.loansOwed };
}

function historyCheck(env) {
  const { sim, hist, me } = env, w = sim.world, t = sim.tables, V = w.verdict;
  const nN = w.dims.nNations, nG = w.dims.nGoods;
  const real = (n) => t.nations.rows[n]?.playable !== false && w.states.nation.some((x) => x === n);
  const ns = Array.from({ length: nN }, (_, n) => n).filter(real);
  const ys = [];
  for (let y = 0; V && y < V.years; y++) if (V.rec[y]) ys.push(y);
  const rows = [], add = (r) => rows.push({ you: null, cont: null, status: 'none', note: '', ...r });
  const span = ys.length ? ys.at(-1) - ys[0] : 0, done = ys.length && w.startYear + ys.at(-1) >= 1900;
  const toEnd = (x, per) => (span > 0 ? Math.pow(x, 64 / span) : null);
  const judge = (ok) => (done ? (ok ? 'ok' : 'off') : 'pending');
  if (ys.length >= 2) {
    const y0 = ys[0], y1 = ys.at(-1), P = (y, n) => V.pop[y * nN + n];
    const g = (n) => (P(y0, n) > 0 ? P(y1, n) / P(y0, n) : null);
    const c0 = ns.reduce((a, n) => a + P(y0, n), 0), c1 = ns.reduce((a, n) => a + P(y1, n), 0);
    const cg = c0 > 0 ? c1 / c0 : null, pace = cg != null ? toEnd(cg) : null;
    add({ id: 'pop', label: 'Population growth', real: 'Europe about 1.6×', pass: 'Continent 1.5–2.5× by 1900; frontier up to 4×', unit: 'x',
      you: g(me), cont: cg, pace, status: done ? (cg >= 1.5 && cg <= 2.5 ? 'ok' : 'off') : pace != null && (pace < 1.2 || pace > 3) ? 'off' : 'pending',
      note: done ? '' : `so far, ${w.startYear + y0}–${w.startYear + y1}; at this pace ${pace != null ? pace.toFixed(1) : '—'}× by 1900` });
    let uw = 0, us = 0, um = 0, k = 0;
    for (const y of ys) { for (const n of ns) { const p = V.pop[y * nN + n]; uw += p; us += p * V.unemp[y * nN + n]; } um += V.unemp[y * nN + me]; k++; }
    const cu = uw > 0 ? us / uw : null;
    add({ id: 'unemp', label: 'Unemployment', real: '2–10% in normal years', pass: 'Average 3–10%', unit: 'pct', you: k ? um / k : null, cont: cu,
      status: cu == null ? 'none' : cu >= 0.03 && cu <= 0.10 ? 'ok' : 'off', note: 'mean of the recorded years' });
  } else add({ id: 'pop', label: 'Population growth', real: 'Europe about 1.6×', pass: 'Continent 1.5–2.5× by 1900', note: 'needs two recorded years' });
  // crises: continent-wide panics (bank 'crisis' records) so far
  const crises = (hist?.reasons({ kinds: ['bank'], acts: ['crisis'], limit: 200 }) ?? []).length;
  const yrs = Math.max(1, w.week / 52);
  add({ id: 'crises', label: 'Continent-wide panics', real: '8 (1837 … 1893)', pass: '5–8, 6–12 years apart', unit: 'n', cont: crises,
    status: done ? (crises >= 5 && crises <= 8 ? 'ok' : 'off') : crises > 8 ? 'off' : 'pending', note: done ? '' : `so far in ${Math.floor(yrs)} year${Math.floor(yrs) === 1 ? '' : 's'}` });
  // long price fall: continent median prices, basket of the first recorded year's goods made
  if (ys.length >= 2) {
    const mask = goodsMask(t), q = new Float64Array(nG);
    for (const n of ns) for (let g = 0; g < nG; g++) if (mask[g]) q[g] += V.made[(ys[0] * nN + n) * nG + g];
    const idx = ys.map((y) => { let a = 0, b = 0; for (let g = 0; g < nG; g++) if (q[g] > 0) { a += q[g] * V.pmed[y * nG + g]; b += q[g] * V.pmed[ys[0] * nG + g]; } return b > 0 ? a / b : null; });
    let drop = 0;
    for (let i = 0; i < ys.length; i++) for (let j = i + 1; j < ys.length; j++) if (ys[j] - ys[i] >= 15 && idx[i] > 0 && idx[j] != null) drop = Math.max(drop, 1 - idx[j] / idx[i]);
    add({ id: 'pricefall', label: 'Long price fall', real: '30–40% (1873–1896)', pass: '20–40% over 15+ years', unit: 'pct', cont: span >= 15 ? drop : null,
      status: span >= 15 ? judge(drop >= 0.2 && drop <= 0.4) : 'pending', note: span >= 15 ? `price level now ${((idx.at(-1) ?? 1) * 100).toFixed(0)} (first year 100)` : `needs 15 years (price level now ${((idx.at(-1) ?? 1) * 100).toFixed(0)}, first year 100)` });
  }
  add({ id: 'freight', label: 'Freight fall', real: 'rail −80–90%', pass: 'railway states −75–90%', note: 'not measured yet (no yearly freight record)' });
  const sp = hist?.yearSpread?.(t.goods.index?.get('grain') ?? 0) ?? [];
  if (sp.length) {
    const gap = (x) => (x.min > 0 ? x.max / x.min - 1 : null), a = gap(sp[0]), b = gap(sp.at(-1));
    add({ id: 'gaps', label: 'Grain price gaps', real: '50% → under 20%', pass: 'over 50% → under 20% by 1900', unit: 'pct', cont: b,
      status: judge(b != null && b < 0.2), note: `${sp[0].year}: ${a != null ? (a * 100).toFixed(0) : '—'}% · ${sp.at(-1).year}: ${b != null ? (b * 100).toFixed(0) : '—'}% (dearest ÷ cheapest state, kept since this game was opened)` });
  }
  const farm = ns.map((n) => { const s = hist?.yearFarm?.(n) ?? []; return { n, v: s.length ? s.at(-1).v : null }; }).filter((x) => x.v != null);
  if (farm.length) {
    const lo = Math.min(...farm.map((x) => x.v)), hi = Math.max(...farm.map((x) => x.v)), mine = farm.find((x) => x.n === me)?.v ?? null;
    add({ id: 'land', label: 'Leaving the land', real: 'Britain 25% → 9%', pass: 'Leaders below 30%; laggards above 60%', unit: 'pct', you: mine,
      cont: lo, hi, status: judge(lo < 0.3 && hi > 0.6), note: `farm-worker share: lowest ${(lo * 100).toFixed(0)}%, highest ${(hi * 100).toFixed(0)}%` });
  }
  add({ id: 'wages', label: 'Standard of Living', real: "leaders' real wages ×2 from 1850", pass: 'Leaders +60% to +120%; laggards near flat', note: 'scored as the Verdict\u2019s Welfare measure' });
  if (ys.length) {
    const y = ys.at(-1), iph = ns.map((n) => (V.pop[y * nN + n] > 0 ? V.inc[y * nN + n] / V.pop[y * nN + n] : null)).filter((x) => x > 0);
    const d = iph.length >= 2 ? Math.max(...iph) / Math.min(...iph) : null;
    add({ id: 'div', label: 'Divergence', real: 'richest ÷ poorest 3–4×', pass: '2.5–5×', unit: 'x', cont: d, status: d == null ? 'none' : judge(d >= 2.5 && d <= 5),
      note: `income per head, ${w.startYear + y}` });
  }
  const T = w.nations?.tech, nT = t.techs?.rows?.length ?? 0;
  if (T && nT) {
    const sh = ns.map((n) => { let k = 0; for (let i = 0; i < nT; i++) if (T[n * nT + i]) k++; return { n, v: k / nT }; });
    const hi = Math.max(...sh.map((x) => x.v)), lo = Math.min(...sh.map((x) => x.v));
    add({ id: 'tech', label: 'Technology', real: 'no one had everything', pass: 'Leaders 80–90%; laggards 40–60%', unit: 'pct', you: sh.find((x) => x.n === me)?.v ?? null,
      cont: hi, lo, status: done ? (hi >= 0.8 && hi <= 0.9 && lo >= 0.4 && lo <= 0.6 ? 'ok' : 'off') : hi >= 0.999 ? 'off' : 'pending',
      note: `share of the tree: leader ${(hi * 100).toFixed(0)}%, laggard ${(lo * 100).toFixed(0)}%` });
  }
  return { years: ys.length, from: ys.length ? w.startYear + ys[0] : null, to: ys.length ? w.startYear + ys.at(-1) : null, done: !!done, rows };
}

function losses(env) {
  const w = env.sim.world, t = env.sim.tables, me = env.me ?? 0, P = w.progress, week = w.week;
  const defs = (w.credit?.defaults ?? []).filter((d) => d.nation === me && (d.kind === 'partial' || d.kind === 'full') && d.week > week - LOSS_WINDOW && d.week <= week);
  const last = defs.reduce((a, d) => Math.max(a, d.week), -1);
  const sp = P?.spend13?.[me] ?? 0, tr = w.nations.treasury?.[me] ?? 0;
  const H = w.households, LP = labourParams(t), nP = LP.nP, nS = w.dims.nStates, gap = [];
  if (H?.wl && H?.wlE && H?.heads) for (let p = 0; p < nP; p++) {
    let h = 0, a = 0, e = 0;
    for (let s = 0; s < nS; s++) if (w.states.nation[s] === me) { const g = s * nP + p, x = H.heads[g] || 0; h += x; a += x * solOf(w, g); e += x * (H.wlE[g] || 0); }   // V3WAY s.4: standard of living, not the spending level
    if (h > 0.001 && e > 0) gap.push({ prof: LP.ids[p], heads: h, wl: a / h, expect: e / h, gap: a / h - e / h });
  }
  gap.sort((x, y) => x.gap - y.gap);
  let unrest = null;
  { const un = w.politics?.unrest; if (un && H?.heads) { let h = 0, u = 0; for (let s = 0; s < nS; s++) if (w.states.nation[s] === me) { let x = 0; for (let p = 0; p < nP; p++) x += H.heads[s * nP + p] || 0; h += x; u += x * (un[s] || 0); } unrest = h > 0 ? u / h : null; } }
  return { defaults: defs.length, lastDefault: last >= 0 ? last : null, windowWeeks: LOSS_WINDOW, until: last >= 0 ? last + LOSS_WINDOW : null, untilYear: last >= 0 ? dateOf(last + LOSS_WINDOW, w.startYear).year : null, lastYear: last >= 0 ? dateOf(last, w.startYear).year : null,
    treasuryWeeks: sp > 0 ? tr / sp : null, collapseWeeks: COLLAPSE_WEEKS, unrest, dangerUnrest: DANGER_UNREST,
    commissionUntil: P?.commissionUntil?.[me] > week ? P.commissionUntil[me] : null, gap };
}

/**
 * tradeDesk(env, { goods }) -> the Trade screen's quotes (core/trade/traders.js quoteTrade) for the player's nation, with ids
 * in place of indices: per good id, the best import route from each partner and the best export route to each, priced as
 * the traders price them. Ends are state ids or overseas region ids (region: true); money is per unit in the player's money.
 */
function tradeDesk(env, args = {}) {
  const w = env.sim.world, t = env.sim.tables, me = env.me ?? 0;
  const gIdx = (args.goods ?? []).map((id) => t.goods.index.get(id)).filter((g) => g != null).slice(0, 40);
  const end = (x) => (x < 0 ? t.overseas_regions?.rows?.[-1 - x]?.id ?? w.continent?.overseas?.ids?.[-1 - x] ?? null : t.states.rows[x].id);
  const nat = (q) => (q.region >= 0 ? null : t.nations.rows[q.partner]?.id ?? null);
  const side = (x, key) => ({ at: t.states.rows[x.at].id, [key]: x[key], quotes: x.quotes.map((q) => ({ src: end(q.src), dst: end(q.dst), region: q.region >= 0,
    partner: nat(q), parts: q.parts, landed: q.landed, buyer: q.buyer, pay: q.pay, block: q.block, flow: q.flow, waiting: q.waiting,
    dear: q.dear.state >= 0 ? { state: t.states.rows[q.dear.state].id, mine: w.states.nation[q.dear.state] === me, mode: MODE_IDS[q.dear.mode] } : null })) });
  return quoteTrade({ world: w, tables: t }, me, gIdx).map((x) => ({ good: t.goods.rows[x.good].id, imp: side(x.imp, 'need'), exp: side(x.exp, 'spare') }));
}

function savings(env) {
  const w = env.sim.world, t = env.sim.tables, me = env.me ?? 0, G = legGraph(t), { bulk, cls } = goodFreight(t);
  const own = (s) => s >= 0 && w.states.nation[s] === me;
  const k = serviceIndex(t, RAIL_SERVICE), nSv = w.services ? nServicesOf(w) : 0;
  if (k < 0 || !nSv) return [];
  const byLeg = new Map();
  for (const r of w.trade?.routes ?? []) {
    const q = r.flow ?? 0;
    if (!(q > 0) || !r.legs) continue;
    const lm = r.legMode ?? r.modes ?? [];
    r.legs.forEach((l, i) => {
      if (!(l >= 0) || lm[i] !== MODE.ROAD) return;
      const a = G.from[l], b = G.to[l];
      if (!own(a) || !own(b) || Number.isNaN(G.rail[l]) || G.rail[l] == null) return;
      if (legCapacity(w, t, l, MODE.RAIL) > 0) return;
      const road = legCost(w, t, l, MODE.ROAD, a, bulk[r.good], cls[r.good]);
      const railP = w.services.price[a * nSv + k];
      const rail = freightUnitsAt(bulk[r.good], cls[r.good], MODE.RAIL, G.length[l], G.road[l], G.rail[l], true, false, 0) * railP;
      if (!(road > rail) || !Number.isFinite(road)) return;
      const e = byLeg.get(l) ?? { leg: l, from: t.states.rows[a].id, to: t.states.rows[b].id, perYear: 0, goods: new Map(), routes: 0 };
      const v = q * (road - rail) * 52;
      e.perYear += v; e.routes++;
      e.goods.set(r.good, (e.goods.get(r.good) ?? 0) + v);
      byLeg.set(l, e);
    });
  }
  return [...byLeg.values()].sort((x, y) => y.perYear - x.perYear).slice(0, 5)
    .map((e) => ({ ...e, goods: [...e.goods].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([g]) => t.goods.rows[g].id) }));
}

function reasons(env, args = {}) {
  const t = env.sim.tables;
  const norm = (x) => (x == null ? undefined : typeof x === 'object' ? x : { id: t.nations.index.get(x) ?? x });
  return plain(env.hist?.reasons({ ...args, actor: norm(args.actor), target: norm(args.target) }) ?? []);
}

/** answerDetail(env, msg) -> plain data for the `detail` reply (throws on a bad request). */
export function answerDetail(env, { what, id, args } = {}) {
  if (!DETAIL_KINDS.includes(what)) throw new Error(`detail: unknown kind "${what}" (known: ${DETAIL_KINDS.join(', ')})`);
  switch (what) {
    case 'explain': return plain(explain(env, id));
    case 'why': return plain(whyTrail(env, id ?? args?.ref));
    case 'series': return args?.yearLean != null ? env.hist.yearLean(args.yearLean, (env.sim.tables.professions?.rows?.length ?? 0) * (env.sim.tables.interest_groups?.rows?.length ?? 0)) : args?.yearFarm != null ? env.hist.yearFarm(args.yearFarm) : args?.yearVerdict != null ? env.hist.yearVerdict(args.yearVerdict) : args?.yearVoice != null ? env.hist.yearVoice(args.yearVoice) : plain(env.hist.series(args ?? {}));
    case 'overlay': return plain(overlay(env, id, args ?? {}));
    case 'building': return building(env, id);
    case 'depeasant': return plain(depeasant(env));
    case 'famine': return plain(famineTriage(env));
    case 'foodsec': return plain(foodsec(env));
    case 'problems': return plain(problems(env));
    case 'hhbuy': return hhbuy(env, args ?? {});
    case 'orders': { const t = env.sim.tables, k = listServices(t).findIndex(r => r.id === args?.good);
      const g = k >= 0 ? ~k : typeof args?.good === 'number' ? args.good : t.goods.index.get(args?.good);
      if (g == null) throw new Error(`detail: unknown good "${args?.good}"`);
      return plain(ordersRows(env.sim.world, t, env.orders, g, env.me)); }
    case 'lawpreview': return lawPreview(env, args ?? {});
    case 'agreements': return agreements(env);
    case 'savings': return savings(env);
    case 'tradeDesk': return tradeDesk(env, args ?? {});
    case 'emigration': return emigration(env);
    case 'losses': return losses(env);
    case 'historyCheck': return historyCheck(env);
    case 'overseasPrices': return overseasPrices(env, args ?? {});
    case 'overseas': return overseasMarket(env);
    case 'claims': return claims(env, args ?? {});
    case 'debtsWith': return debtsWith(env, args ?? {});
    case 'levies': return levies(env);
    case 'schools': return plain(schoolView(env.sim.world, env.sim.tables, env.me));   // the Schools institution (core/progress/schools.js)
    case 'health': return plain(healthView(env.sim.world, env.sim.tables, env.me));   // the Health System institution (core/progress/health.js)
    case 'workplace': return plain(workplaceView(env.sim.world, env.sim.tables, env.me));   // the Workplace Safety institution (core/politics/workplace.js)
    case 'socialSecurity': return plain(ssView(env.sim.world, env.sim.tables, env.me));   // the Social Security institution (core/fiscal/socialSecurity.js)
    case 'police':
    case 'home_affairs': {
      const { world, tables } = env.sim;
      return plain({ ...securityView(world,tables,env.me,what), cost: levelCost(world,tables,env.me,what) });
    }
    case 'bureaucracy': return plain(bureauOf(env.sim.world, env.sim.tables, env.me));   // Bureaucracy: produced, used, effects (core/politics/bureaucracy.js)
    case 'campaignOdds': return campaignOdds(env, args ?? {});
    case 'movements': return plain(movementsView(env));      // Movements tab: movements, Authority, actions (explain/movements.js)
    case 'buildPlan': return plain(buildPlan(env, id, args ?? {}));
    case 'worksQueue': return plain(worksQueue(env.sim, env.me, env.hist, args?.returns));
    case 'state': return state(env, id);
    case 'route': return route(env, id);
    case 'preview': return plain(preview(env, args ?? { kind: id }));
    case 'tech': return tech(env, id);
    case 'reasons': return reasons(env, args ?? {});
    default: throw new Error(`detail: "${what}" not answered`);
  }
}
