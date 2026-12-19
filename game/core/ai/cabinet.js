// Cabinet desk, P7a part (specs/P7-ai.md s.6 and R9): the crisis window, every week. (1) Crisis card: an AI nation
// in a Panic (banks.panic = 1) with no card played (central.card = 0) plays the cheapest card, or its personality's
// default when that costs at most 10% more (crisisCard { card }); Bullion's lend-then-suspend default plays `lend` and
// suspends gold (suspendGold) only past 30% of its gold lost in the last 13 weeks. (2) Open event cards of the nation
// (the shared store, R9) are answered with their default choice (event_choose) before they fall due; P7b scores them.
// P7b (wave 2): scored card answers (default level, creditor choice) and the yearly Cabinet ((w + 4n) % 52 === 0):
// law campaigns and concessions, pacts. Loans abroad have no command yet (INDEX s.7).

import { BANKING, bankRateOf } from '../finance/banks.js';
import { bondRate, premiumOf } from '../finance/bonds.js';
import { tools } from '../finance/centralbank.js';
import { STANDARD } from '../finance/currency.js';
import { defaultChoice, available } from '../events/cards.js';
import { receivership } from '../progress/losses.js';
import { cardCosts, pickCard, lawRatio, campaignOdds, pactRatio, BAND } from './score.js';
import * as people from '../people.js';
import { G, NG, NLG, L, LG_IDS, CLOUT, CAMPAIGN, DIPLO, AGREE_KIND, EX, LG, GR } from '../politics/consts.js';
import { lawInfo, lawRow, lawOpen, windowOpen, reservesOk } from '../politics/laws.js';
import { odds, stanceGains, outlook } from '../politics/campaigns.js';
import { scoreOptions } from '../politics/enactevents.js';
import { checkPropose, checkEmbassy, embassyCost, goodwillOf } from '../politics/diplomacy.js';
import { TARIFF_LEVELS } from '../trade/tariffs.js';
import { LAW_LEAN, LEAN_VALUE, PUSH_VALUE } from './personality.js';
import { aiReason } from './reasons.js';
import { DEBT_GUARD } from './treasury.js';
import { issue, goldOf, monthNo, nid } from './util.js';

const GOLD_RING = 4;                     // = index.js GOLD_RING (month-end gold ring)

export const SUSPEND_GOLD_LOST = 0.30;   // Bullion suspends gold past 30% of its gold lost in 13 weeks (issue 10)

const openCards = (world, n) => (world.events?.cards ?? []).filter((c) => c.nation === n && c.choice === -1);

/** crisisCost(ctx, n) -> work units: 1 per card option scored in a Panic + 1 per open event card. */
export function crisisCost(ctx, n) {
  const { world } = ctx;
  const panic = world.banks?.panic?.[n] === 1 && world.central && !world.central.card[n] && !world.ai.cardDone[n];
  return (panic ? 3 : 0) + openCards(world, n).length;
}

/** goldLost13(ctx, n) -> 1 - G now / G three month ends ago (ai.goldRing, monthly, 4 slots; 0 when that was 0). */
function goldLost13(ctx, n) {
  const R = ctx.world.ai.goldRing, m = monthNo(ctx.date);
  const G3 = R[n * GOLD_RING + (((m - 3) % GOLD_RING) + GOLD_RING) % GOLD_RING];
  return G3 > 0 ? Math.max(0, 1 - goldOf(ctx.world, n) / G3) : 0;
}

/** crisis(ctx, n, dials) -> work units used. */
export function crisis(ctx, n, d) {
  const { world, tables } = ctx, ai = world.ai, B = world.banks, c = world.central;
  let units = 0;
  if (B && c && B.panic[n] !== 1) ai.cardDone[n] = 0;            // a new Panic gets a new card
  if (B && c && B.panic[n] === 1 && !c.card[n] && !ai.cardDone[n]) {
    units += 3;
    const t = tools(world, tables, n);
    const costs = cardCosts({ D: B.deposits[n], capital: B.capital[n], loss12: B.loss12[n], treasury: world.nations.treasury[n], lolr: t.lolr });
    const allowed = ['fail'];
    if (world.nations.banking[n] >= BANKING.CHARTERED) allowed.push('bailout');
    if (t.lolr) allowed.push('lend');
    const preferred = d.crisis === 'lend_then_suspend' ? 'lend' : d.crisis;
    const card = pickCard(costs, allowed, preferred);
    if (card && issue(ctx, n, 'crisisCard', { card })) {
      ai.cardDone[n] = 1;
      aiReason(ctx, n, 'cabinet', 'card', { target: { type: 'card', id: card }, amount: costs[card], because: [
        { factor: 'cost_fail', value: costs.fail }, { factor: 'cost_bailout', value: allowed.includes('bailout') ? costs.bailout : null },
        { factor: 'cost_lend', value: costs.lend }, { factor: 'hole', value: costs.hole }, { factor: 'default', value: preferred }] });
    }
  }
  // Bullion: suspend gold past 30% of the gold lost in 13 weeks (currency command; not a card for the AI).
  if (d.crisis === 'lend_then_suspend' && B && world.nations.standard?.[n] === STANDARD.GOLD) {
    const lost = goldLost13(ctx, n);
    if (lost > SUSPEND_GOLD_LOST && issue(ctx, n, 'suspendGold', {})) {
      aiReason(ctx, n, 'cabinet', 'card', { target: { type: 'card', id: 'suspend_gold' }, amount: lost, because: [{ factor: 'gold_lost', value: lost }] });
    }
  }
  // Open event cards (R9): the scored choice (P7b: M09 default level, P5_DEFAULT creditor), else the
  // default; issued once (the card is applied at the next cards step).
  for (const card of openCards(world, n)) {
    units += 1;
    const choice = chooseCard(ctx, n, d, card);
    if (choice == null) continue;
    if (issue(ctx, n, 'event_choose', { card: card.id, choice })) {
      aiReason(ctx, n, 'cabinet', 'event', { target: { type: 'event', id: card.event }, amount: card.id, because: [{ factor: 'choice', value: choice }, ...(card.kind === 'enactment' ? enactWhy(ctx, card, choice) : [])] });
    }
  }
  return units;
}

// ---------------------------------------------------------------- P7b: card answers (s.8, tbl-ai 3.2 / 3.6)

export const DEFAULT_DEBT = 0.8;          // default level past 0.8 x output (or the ceiling) ...
export const DEFAULT_WEEKS = 520;         // ... partial before full: full only after a partial default in 10 years
const COMMISSION_ARCH = new Set(['counting_house_republic', 'bullion_state']);

/**
 * chooseCard(ctx, n, d, card) -> choice id. M09 default stage: 'reschedule', unless debt > 0.8 x output or interest / revenue > the ceiling C, with the cash band
 * frozen (cash < 4 weeks and the last issue unsold): 'partial', or 'full' after a partial default in the last 520
 * weeks. P5_DEFAULT (a debtor defaulted on n): Counting-House and Bullion 'C' (debt commission) when open, else 'B'
 * (reschedule); a default that makes Receivership: 'C' for every creditor when open (PROVISIONAL). M07 gold drain: see
 * goldCard. Other events: their default choice.
 */
export function chooseCard(ctx, n, d, card) {
  const { world } = ctx, nat = world.nations;
  const pick = (id) => (available(ctx, card, id) ? id : defaultChoice(ctx, card));
  if (card.kind === 'enactment') return enactChoice(ctx, card, pick);
  if (card.event === 'M07') return goldCard(ctx, n, d, card, pick);
  if (card.event === 'M09') {
    const out = nat.outputYear?.[n] ?? 0, rev = nat.revenueYear?.[n] ?? 0;
    const intYear = world.fiscal?.interestYear?.[n] ?? 0;
    const over = (out > 0 && nat.debt[n] / out > DEFAULT_DEBT) || (rev > 0 && intYear / rev > d.C);
    if (!over || world.ai.band[n] !== BAND.FREEZE) return pick('reschedule');
    const partial = (world.credit?.defaults ?? []).some((x) => x.nation === n && x.kind === 'partial' && world.week - x.week < DEFAULT_WEEKS);
    return pick(partial ? 'full' : 'partial');
  }
  if (card.event === 'P5_DEFAULT') {
    // REVIEW-W2 item 4 (PROVISIONAL, owner to confirm): tbl-ai 3.6 is the creditor's answer to an ordinary default.
    // A default that makes Receivership (2 partial / full defaults of the debtor in 520 weeks, verdict.md s.3.1,
    // politics s.4) means "creditors impose a debt commission": every creditor answers 'C' when P5 lets it, whatever
    // its archetype. P6 losses.scanDefaults starts the commission itself either way (money side); 'C' adds the
    // creditor's record and relations. When 'C' is closed to this creditor (P5 needs: Exchange rules it) the 3.6 rule stands.
    const recv = receivership(world.credit?.defaults ?? [], card.unit?.debtor, card.week ?? world.week);
    const wantC = (recv || COMMISSION_ARCH.has(d.arch)) && available(ctx, card, 'C');
    return pick(wantC ? 'C' : 'B');
  }
  return defaultChoice(ctx, card);
}

/**
 * enactChoice(ctx, card, pick) -> the open option with the best chance that the law passes (outlook after the option's
 * modifiers, phase and setback steps); an option that costs the ruling group approval is skipped while another remains.
 */
export function enactChoice(ctx, card, pick) {
  const sc = scoreOptions(ctx, card, odds, outlook).filter((o) => o.open);
  if (!sc.length) return pick(null);
  const pool = sc.some((o) => !o.loss) ? sc.filter((o) => !o.loss) : sc;
  let best = pool[0];
  for (const o of pool) if (o.win > best.win + 1e-12) best = o;
  return best.id;
}

/** enactWhy(ctx, card, choice) -> reason factors for an AI enactment-card answer (win chance after the option, ruling-group loss). */
export function enactWhy(ctx, card, choice) {
  const o = scoreOptions(ctx, card, odds, outlook).find((x) => x.id === choice);
  return o ? [{ factor: 'win', value: o.win }, { factor: 'ruling_loss', value: o.loss ? 1 : 0 }] : [];
}

/**
 * goldCard(ctx, n, d, card, pick) -> M07 (gold drain) answer. 'A' (rate +2 points) when the nation has the rate tools
 * (the card's default order). Else 'B' (a 10y bond of 0.10 x bank deposits, P6 s.230) only when the AI's own bond
 * rules pass for it: debt after the bond <= DEBT_GUARD x output (treasury.js, s.4.3 debt guard) and
 * (interest a year + face x rate) / revenue <= C (s.4.2 ordinary bonds); otherwise 'C' (suspend gold).
 * Phase 10 AI check (Aurelith all-AI year 1836): the default took 'B' whatever its size; Roslunsund's bond of 5,625
 * (revenue 595 a year) lifted debt / output from 0.16 to 0.92 in one week, which set off the M09 tax crisis, a
 * reschedule and a Panic (confidence 28 -> 10).
 */
export function goldCard(ctx, n, d, card, pick) {
  const { world } = ctx, nat = world.nations;
  if (available(ctx, card, 'A')) return 'A';
  const face = 0.10 * (world.banks?.deposits?.[n] ?? 0);
  const out = nat.outputYear?.[n] ?? 0, rev = nat.revenueYear?.[n] ?? 0;
  const rate = bondRate(bankRateOf(world, n), premiumOf(world, n).total);
  const intYear = world.fiscal?.interestYear?.[n] ?? 0;
  const ok = out > 0 && rev > 0 && (nat.debt[n] + face) / out <= DEBT_GUARD && (intYear + face * rate) / rev <= d.C;
  return pick(ok ? 'B' : 'C');
}

// ---------------------------------------------------------------- P7b: the yearly Cabinet (s.8, tbl-ai 3.1, 3.6)

export const LAW_BAR = 1.2, ODDS_MIN = 0.40, CONCEDE_TO = 0.60, NO_REVERSAL = 520, ANGRY_CLOUT = 0.20, ANGRY_MULT = 1.5;
export const WINDOW_MULT = 1.5, PACT_BAR = 1.2, PLAYER_BUYER = 1.25;

/** yearCost(ctx, n) -> work units: 1 per law option (two per law group) + 1 per possible partner + 1. */
export const yearCost = (ctx) => (ctx.world.politics ? 2 * NLG : 0) + (ctx.world.diplo ? ctx.world.dims.nNations - 1 : 0) + 1;

/** year(ctx, n, d) -> work units used. */
export function year(ctx, n, d) {
  let units = 1;
  if (ctx.world.politics && lawInfo(ctx.tables)) units += laws(ctx, n, d);
  if (ctx.world.diplo) units += pacts(ctx, n, d);
  if (ctx.world.diplo?.embassy) units += embassies(ctx, n);
  return units;
}

/**
 * lawValue(ctx, n, d, lg, step) -> { A, R, od, o } or null when the option is out (gate, lock, no supporter,
 * 10-year no-reversal, a live promise on the group, Planned economy without the Leagues ruling, Gold without reserves
 * or the Exchange, Paper money without the Grange). A = sum_g clout_g x stance gain_g + archetype lean (toward +,
 * away -) + temperament push (the ruling group's top demand); x1.5 when it is the top demand of the strongest Angry
 * group with 20%+ clout; x1.5 in a window. R = lawRatio, od = campaignOdds.
 */
export function lawValue(ctx, n, d, lg, step) {
  const { world, tables } = ctx, P = world.politics, ai = world.ai, info = lawInfo(tables), w = world.week, i = n * NLG + lg;
  const cur = P.law[i], row = lawRow(info, lg, step);
  if (row < 0 || step === cur) return null;
  if (P.lockUntil[i] > w + 1) return null;
  if (ai.lawFrom[i] === step && w - ai.lawAt[i] < NO_REVERSAL) return null;
  if (P.promises.some((pr) => pr.nation === n && pr.lg === lg && pr.step !== step && pr.by > w)) return null;
  if (!lawOpen(ctx, people, n, lg, step).ok) return null;
  const ruling = P.ruling[n], id = info.ids[row];
  if (lg === L.ECONOMIC_SYSTEM && step === 3 && ruling !== LG) return null;
  if (id === 'monetary_standard.gold_standard' && !reservesOk(world, n) && ruling !== EX) return null;
  if (id === 'monetary_standard.paper_money' && ruling !== GR) return null;
  const st = stanceGains(world, tables, n, lg, step);
  let A = 0, sup = false;
  for (let g = 0; g < NG; g++) {
    const c = P.clout[n * NG + g];
    A += c * st[g];
    if (st[g] > 0 && c >= CLOUT.MARGINAL) sup = true;
  }
  if (!sup) return null;
  const lean = LAW_LEAN[d.arch] ?? [];
  if (lean.includes(id)) A += LEAN_VALUE;
  if (lean.includes(info.ids[lawRow(info, lg, cur)])) A -= LEAN_VALUE;
  if (ruling >= 0 && P.demand[n * NG + ruling] === row) A += PUSH_VALUE;
  let angry = -1;
  for (let g = 0; g < NG; g++) {
    const k = n * NG + g;
    if (P.mood[k] < 0 && P.clout[k] >= ANGRY_CLOUT && (angry < 0 || P.clout[k] > P.clout[n * NG + angry])) angry = g;
  }
  if (angry >= 0 && P.demand[n * NG + angry] === row && A > 0) A *= ANGRY_MULT;
  if (windowOpen(P, n, lg, w)) A *= WINDOW_MULT;
  const o = odds(world, tables, n, lg, step);
  return { A, R: lawRatio({ A, H: d.H, Hf: d.Hf, W: o.W, costMult: P.campaignCostMult[n] }), od: campaignOdds(o), o };
}

/** laws(ctx, n, d) -> units. No campaign: start the best one (R >= 1.2, odds >= 0.40, its expected cost payable from cash above the band low). A campaign: concede if it lifts odds past 0.60. */
function laws(ctx, n, d) {
  const { world, tables } = ctx, P = world.politics, ai = world.ai, info = lawInfo(tables), w = world.week;
  const c = P.campaign[n];
  if (c) return concedeStep(ctx, n, c);
  // affordable: the expected campaign cost (0.012 x weekly output x cost mult x W) from cash above the band low
  const spare = world.nations.treasury[n] - ai.bandLo[n], weekCost = CAMPAIGN.COST * P.weekOutput[n] * P.campaignCostMult[n];
  let best = null, units = 0;
  for (let lg = 0; lg < NLG; lg++) {
    const cur = P.law[n * NLG + lg];
    const steps = lg === L.HOUSING ? [...Array(info.nSteps[lg]).keys()].filter((x) => x !== cur) : [cur - 1, cur + 1];
    for (const step of steps) {
      if (step < 0 || step >= info.nSteps[lg]) continue;
      units++;
      const v = lawValue(ctx, n, d, lg, step);
      if (!v || !(v.R >= LAW_BAR) || !(v.od >= ODDS_MIN) || !(spare >= weekCost * v.o.W)) continue;
      if (!best || v.R > best.R) best = { ...v, lg, step };
    }
  }
  if (!best) return units;
  const id = info.ids[lawRow(info, best.lg, best.step)];
  if (issue(ctx, n, 'startCampaign', { lawGroup: LG_IDS[best.lg], step: id })) {
    const i = n * NLG + best.lg;
    ai.lawFrom[i] = P.law[i]; ai.lawAt[i] = w;
    aiReason(ctx, n, 'cabinet', 'campaign', { target: { type: 'law', id }, amount: best.R,
      because: [{ factor: 'value_ratio', value: best.R }, { factor: 'odds', value: best.od }, { factor: 'support', value: best.o.S },
        { factor: 'weeks', value: best.o.W }] });
  }
  return units;
}

/**
 * concedeStep(ctx, n, c) -> units. Running campaign without a concession, odds < 0.40: concede to the largest
 * non-marginal opponent if that lifts odds above 0.60 (tbl-ai 3.1); the promise is to keep the law in force that the
 * group likes best in another law group (kept while the AI does not move it, which lawValue respects).
 */
function concedeStep(ctx, n, c) {
  const { world, tables } = ctx, P = world.politics, info = lawInfo(tables);
  if (typeof c.lg !== 'number' || c.conceded?.length) return 1;
  const o = odds(world, tables, n, c.lg, c.target, c);
  if (!(campaignOdds(o) < ODDS_MIN)) return 1;
  let g = -1;
  for (let k = 0; k < NG; k++) {
    const cl = P.clout[n * NG + k];
    if (o.st[k] < 0 && cl >= CLOUT.MARGINAL && !c.patron?.includes(k) && (g < 0 || cl > P.clout[n * NG + g])) g = k;
  }
  if (g < 0) return 1;
  const o2 = odds(world, tables, n, c.lg, c.target, { ...c, conceded: [g] });
  if (!(campaignOdds(o2) > CONCEDE_TO)) return 2;
  let lg2 = -1, best = 0;
  for (let lg = 0; lg < NLG; lg++) {
    if (lg === c.lg) continue;
    const row = lawRow(info, lg, P.law[n * NLG + lg]);
    const sv = row >= 0 ? info.stance[row * NG + g] : 0;
    if (sv > best) { best = sv; lg2 = lg; }
  }
  if (lg2 < 0) return 2;
  const id = info.ids[lawRow(info, lg2, P.law[n * NLG + lg2])];
  if (issue(ctx, n, 'concede', { group: G[g], lawGroup: LG_IDS[lg2], step: id })) {
    aiReason(ctx, n, 'cabinet', 'concede', { target: { type: 'group', id: G[g] }, amount: campaignOdds(o2),
      because: [{ factor: 'odds_before', value: campaignOdds(o) }, { factor: 'odds_after', value: campaignOdds(o2) }, { factor: 'promise', value: id }] });
  }
  return 2;
}

const bookYear = (world, imp, exp, g) => world.trade?.book?.year?.[(imp * world.dims.nNations + exp) * world.dims.nGoods + g] ?? 0;

/** playerBuyers(world) -> Set of the player's 3 largest buyers (trade book), empty without a player. */
export function playerBuyers(world) {
  const p = world.setup?.player ?? -1, nN = world.dims.nNations, nG = world.dims.nGoods;
  if (!(p >= 0)) return new Set();
  const v = [];
  for (let m = 0; m < nN; m++) {
    if (m === p) continue;
    let t = 0;
    for (let g = 0; g < nG; g++) t += bookYear(world, m, p, g);
    if (t > 0) v.push([m, t]);
  }
  v.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  return new Set(v.slice(0, 3).map((x) => x[0]));
}

/**
 * pactSaving(world, n, m, kind) -> yearly tariff saved (n's money) on actual flows when n and m sign the agreement:
 * sum_g (n's exports to m x m's tariff + n's imports from m x n's tariff) x (factor now - factor after) / par.
 */
export function pactSaving(world, n, m, kind) {
  const D = world.diplo, nN = world.dims.nNations, nG = world.dims.nGoods;
  const now = DIPLO.FACTOR[D.agree[n * nN + m]] ?? 1, after = DIPLO.FACTOR[AGREE_KIND[kind]] ?? now;
  const tl = world.nations.tariffLevel, tN = TARIFF_LEVELS[tl?.[n] ?? 0] ?? 0, tM = TARIFF_LEVELS[tl?.[m] ?? 0] ?? 0;
  let v = 0;
  for (let g = 0; g < nG; g++) v += bookYear(world, m, n, g) * tM + bookYear(world, n, m, g) * tN;
  return v * Math.max(0, now - after) / (world.nations.par?.[n] || 1);
}

/**
 * embassies(ctx, n) -> work units. Improve relations by the player's rules (checkEmbassy). Recall first: while the treasury
 * holds under 2 weeks of the embassies' cost, recall the one with the least goodwill (it would leave n unable to pay).
 * Open: the best partner whose treaty checkPropose refuses only for 'relations' (ratio = pactRatio on the treaty's saving,
 * >= PACT_BAR) gets an embassy when the treasury holds >= 26 weeks of the cost of all embassies with it. No cap on the count.
 */
export function embassies(ctx, n) {
  const { world, tables } = ctx, D = world.diplo, nN = world.dims.nNations, cost = embassyCost(world, n);
  const mine = [];
  for (let m = 0; m < nN; m++) if (m !== n && D.embassy[n * nN + m]) mine.push(m);
  let units = 0;
  while (mine.length && world.nations.treasury[n] < 2 * cost * mine.length) {
    mine.sort((x, y) => goodwillOf(world, n, y) - goodwillOf(world, n, x) || y - x);
    const m = mine.pop();
    if (!issue(ctx, n, 'recallEmbassy', { to: nid(tables, m) })) break;
    aiReason(ctx, n, 'cabinet', 'embassy_recall', { target: { type: 'nation', id: nid(tables, m) }, amount: cost,
      because: [{ factor: 'treasury', value: world.nations.treasury[n] }] });
    units++;
  }
  if (!(cost > 0) || world.nations.treasury[n] < DIPLO.EMBASSY_RESERVE_WEEKS * cost * (mine.length + 1)) return units;
  const rev = world.nations.revenueYear?.[n] ?? 0;
  let best = null;
  for (let m = 0; m < nN; m++) {
    if (m === n || (D.hegemon >= 0 && m === D.hegemon)) continue;
    if (checkPropose(ctx, n, m, 'treaty') !== 'relations' || checkEmbassy(ctx, n, m)) continue;
    const saving = pactSaving(world, n, m, 'treaty'), R = pactRatio({ saving, revenueYear: rev });
    if (R >= PACT_BAR && (!best || R > best.R)) best = { m, R, saving };
  }
  if (best && issue(ctx, n, 'improveRelations', { to: nid(tables, best.m) })) {
    aiReason(ctx, n, 'cabinet', 'embassy', { target: { type: 'nation', id: nid(tables, best.m) }, amount: best.R,
      because: [{ factor: 'tariff_saving', value: best.saving }, { factor: 'ratio', value: best.R }, { factor: 'weekly_cost', value: cost }] });
    units++;
  }
  return units;
}

/**
 * pacts(ctx, n, d) -> units. While n has fewer trade agreements than its appetite (2.1: high 4, medium 2, low 1):
 * score each partner m (never the hegemon: others pact with each other, tbl-ai 3.6) for the deepest kind relations
 * allow (pact 40, treaty 20) that P5 would not refuse (checkPropose); ratio = pactRatio, x1.25 for the player's 3
 * largest buyers on Hard; propose the best at >= 1.2. Answers to proposals stay P5-politics' rule (aiAccepts, at once).
 */
function pacts(ctx, n, d) {
  const { world, tables } = ctx, D = world.diplo, nN = world.dims.nNations;
  let have = 0;
  for (let m = 0; m < nN; m++) if (m !== n && D.agree[n * nN + m] > 0) have++;
  if (have >= d.pacts) return 0;
  const buyers = world.ai.difficulty === 2 ? playerBuyers(world) : new Set();
  const rev = world.nations.revenueYear?.[n] ?? 0;
  let best = null, units = 0;
  for (let m = 0; m < nN; m++) {
    if (m === n || (D.hegemon >= 0 && m === D.hegemon && D.hegemon !== n)) continue;
    const rel = D.rel[n * nN + m];
    const kind = rel >= DIPLO.THRESH.pact ? 'pact' : rel >= DIPLO.THRESH.treaty ? 'treaty' : null;
    if (!kind || checkPropose(ctx, n, m, kind)) continue;
    units++;
    const saving = pactSaving(world, n, m, kind);
    const R = pactRatio({ saving, revenueYear: rev }) * (buyers.has(m) ? PLAYER_BUYER : 1);
    if (R >= PACT_BAR && (!best || R > best.R)) best = { m, kind, R, saving };
  }
  if (best && issue(ctx, n, 'proposeAgreement', { to: nid(tables, best.m), kind: best.kind })) {
    aiReason(ctx, n, 'cabinet', 'pact', { target: { type: 'nation', id: nid(tables, best.m) }, amount: best.R,
      because: [{ factor: 'tariff_saving', value: best.saving }, { factor: 'ratio', value: best.R }, { factor: 'kind', value: best.kind }] });
  }
  return units;
}
