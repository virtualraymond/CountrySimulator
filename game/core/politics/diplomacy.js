// Diplomacy (specs/P5-politics.md s.10, R13 / R15): relations, agreements, the tariff hook (agreement factor,
// customs-union level, tariff-war points), tariff wars, defaults and debt commissions (relations only; P6-paths pays),
// lendOpen. Power Blocs (V3's Trade League) are in blocs.js; D.union holds each nation's active bloc leader. Bilateral trade comes from world.trade.book (gold value, rolled before politics runs).

import { HOOKS } from '../hooks.js';
import * as people from '../people.js';
import { registerEvent, openCard } from '../events/cards.js';
import { GOLD, lawCap, levelAt, setLevel, fxRate } from '../trade/tariffs.js';
import { G, NG, NLG, L, MILL, SQ, LG, GR, DIPLO, ANSWER, AGREE_KIND, clamp } from './consts.js';
import { lawInfo, lawRow, addMemory } from './laws.js';
import { stance } from './groups.js';
import { writeOff } from '../finance/banks.js';
import { HOLDER } from '../money.js';
import { bookSpend } from '../fiscal/budget.js';
import { LINE } from '../fiscal/consts.js';
import { capitalState } from './campaigns.js';
import { transferState, canTransfer, neighbours, statesOf, onTransfer } from './transfer.js';
import { eventsOff } from '../stages/politics.js';   // runtime use only (import cycle with stages/politics.js is safe)

const nid = (tables, n) => tables.nations.rows[n]?.id ?? n;
const pow = (b, k) => { let r = 1; for (let i = 0; i < k; i++) r *= b; return r; };
const KINDS = ['treaty', 'pact', 'guarantee', 'alliance'];

/** initDiplo(world): world.diplo (s.2). */
export function initDiplo(world, tables) {
  const nN = world.dims.nNations, nn = nN * nN;
  world.diplo = {
    ids: tables.nations.rows.map((r) => r.id),
    rel: new Float64Array(nn), relTarget: new Float64Array(nn), agree: new Uint8Array(nn), pact: new Uint8Array(nn),
    ally: new Uint8Array(nn), union: new Int8Array(nN).fill(-1), tariffMonth: new Float64Array(nN),
    wars: [], warPts: [], memory: [], commissions: [], hegemon: -1,
    blocs: [], leverage: new Float64Array(nn), blocCooldown: new Int32Array(nN).fill(-100000), declined: [],   // Power Blocs (blocs.js): leverage[leader x nN + target], last formation attempt per nation, declined invites
    prevTariff: Int8Array.from(world.nations.tariffLevel ?? new Int8Array(nN)), prevProtect: Array(nN).fill(''),
    defaultsSeen: 0, lendPrev: new Uint8Array(nn).fill(1), strained: new Uint8Array(nn),
    embassy: new Uint8Array(nn), embassyStall: new Uint8Array(nn), embassyFrom: new Int32Array(nn), goodwill: new Float64Array(nn),   // Improve relations: a -> b active (a pays), its first week, goodwill a has earned toward b
  };
}

// ---------------------------------------------------------------- hooks

/** liveEmbargo(world, a, b) -> a live P2 EMBARGO override of a on b or of b on a. */
export function liveEmbargo(world, a, b) {
  const ia = world.diplo.ids[a], ib = world.diplo.ids[b];
  return (world.trade?.overrides ?? []).some((o) => o.kind === 'embargo' && o.until > world.week
    && ((o.nation === ia && o.target === ib) || (o.nation === ib && o.target === ia)));
}

/** lendOpen(world, m, n) -> banks / owners of m may lend to, buy bonds of, invest in n: rel >= -25, no live embargo either way. */
export function lendOpen(world, m, n) {
  const D = world.diplo;
  if (!D || m === n || m < 0 || n < 0) return true;
  const nN = world.dims.nNations;
  if (D.rel[m * nN + n] < DIPLO.LEND_REL) return false;
  return !liveEmbargo(world, m, n);
}

/** agreementFactor(world, importer, exporter): 1 none, 0.7 treaty, 0.4 pact, 0 same Power Bloc (D.union: the leader of an active bloc); GOLD (overseas) 1. */
export function agreementFactor(world, importer, exporter) {
  const D = world.diplo;
  if (!D || exporter === GOLD || exporter < 0 || importer < 0) return 1;
  if (D.union[importer] >= 0 && D.union[importer] === D.union[exporter]) return 0;
  return DIPLO.FACTOR[D.agree[importer * world.dims.nNations + exporter]] ?? 1;
}

/** unionLevel(world, importer, exporter): importer in an active Power Bloc, exporter outside it: the bloc leader's tariff level. */
export function unionLevel(world, importer, exporter) {
  const D = world.diplo, own = world.nations.tariffLevel[importer];
  if (!D || D.union[importer] < 0 || (exporter >= 0 && D.union[exporter] === D.union[importer])) return own;
  return world.nations.tariffLevel[D.union[importer]];
}

/** warPoints(world, importer, exporter, g) -> +0.25 while a warPts record (importer, exporter, g) exists and the importer's
 *  import level on g has not been raised to High Tariffs by the retaliation (the level carries it then). */
export function warPoints(world, importer, exporter, g) {
  const D = world.diplo;
  if (!D || levelAt(world, 'import', importer, g) >= 2) return 0;
  return D.warPts.some((w) => w.importer === importer && w.exporter === exporter && w.good === g) ? DIPLO.PROTECT_POINTS : 0;
}

export const tariffFactor = (world, importer, exporter, g) => ({
  level: unionLevel(world, importer, exporter), factor: agreementFactor(world, importer, exporter), war: warPoints(world, importer, exporter, g) });
export function tariffMonth(world, n, duty) { if (world.diplo) world.diplo.tariffMonth[n] += duty; }

// ---------------------------------------------------------------- agreements (s.10.2)

const tradeKind = (kind) => kind === 'treaty' || kind === 'pact';

function adminTechs(world, tables, n) {
  const T = tables.techs, tech = world.nations.tech;
  if (!T || !tech) return 0;
  let c = 0;
  T.rows.forEach((r, t) => { if (String(r.id).startsWith('S-AD') && tech[n * T.rows.length + t] === 1) c++; });
  return c;
}
const agreeCount = (world, n) => { const nN = world.dims.nNations; let c = 0; for (let m = 0; m < nN; m++) if (m !== n && world.diplo.agree[n * nN + m] > 0) c++; return c; };

/** checkPropose(ctx, a, b, kind) -> null or a reject code (relations, limit, standard, exists). */
export function checkPropose(ctx, a, b, kind) {
  const { world, tables } = ctx, D = world.diplo, nN = world.dims.nNations, i = a * nN + b;
  const lvl = AGREE_KIND[kind];
  if (tradeKind(kind) ? D.agree[i] >= lvl : kind === 'guarantee' ? D.ally[i] >= 1 : D.ally[i] === 2) return 'exists';
  if (D.rel[i] < DIPLO.THRESH[kind]) return 'relations';
  if (tradeKind(kind) && D.agree[i] === 0) {
    for (const n of [a, b]) if (agreeCount(world, n) >= DIPLO.LIMIT + Math.floor(adminTechs(world, tables, n) / 3)) return 'limit';
  }
  return null;
}

/** aiAccepts(ctx, b, a, kind): b answers a's proposal: relations at the kind's bar, then (a trade agreement) answerScore >= 0. */
export function aiAccepts(ctx, b, a, kind) {
  const { world, tables } = ctx, nN = world.dims.nNations;
  if (world.diplo.rel[b * nN + a] < DIPLO.THRESH[kind]) return false;
  if (kind !== 'treaty' && kind !== 'pact') return true;   // guarantees and alliances: the relations bar only
  if (!lawInfo(tables)) return true;
  return answerScore(world, tables, b, a).score >= 0;
}

/** mutualTrade(world, a, b) -> the 12-month goods trade between a and b, both ways (the trade book, as tradeShare reads it). */
export function mutualTrade(world, a, b) {
  const nG = world.dims.nGoods;
  let t = 0;
  for (let g = 0; g < nG; g++) t += bookYear(world, a, b, g) + bookYear(world, b, a, g);
  return t;
}

/** hasPlanned(world, tables, n) -> n has the Planned economy law (law group economic_system). */
export function hasPlanned(world, tables, n) {
  const P = world.politics, info = lawInfo(tables);
  if (!P || !info) return false;
  return info.rows[lawRow(info, L.ECONOMIC_SYSTEM, P.law[n * NLG + L.ECONOMIC_SYSTEM])]?.id === 'economic_system.planned_economy';
}

/**
 * answerScore(world, tables, b, a) -> { give, receive, econ, groups, groupParts[NG], score, freeTrade }: nation b's answer to a's
 * trade agreement (treaty or pact), V3 common/treaty_articles/25_trade_privilege.txt scored as the privilege both ways. give / receive
 * = { base, gdp, trade }. econ: ANSWER.PLANNED when exactly one side has the Planned economy. groups: ANSWER.GROUPS x each group's
 * clout x (its stance on Free trade - its stance on b's tariff law). Accept at score >= 0. Read-only; the Diplomacy card shows the parts.
 */
/** gdpGold(world, n) -> n's yearly output in gold (outputYear is in n's own money; the trade book is in gold). */
export const gdpGold = (world, n) => (world.nations.outputYear?.[n] ?? 0) * fxRate(world, n, GOLD);

export function answerScore(world, tables, b, a) {
  const P = world.politics, info = lawInfo(tables);
  const ga = gdpGold(world, a), gb = gdpGold(world, b);
  const cmp = ANSWER.REL_GDP * (ga - gb) / Math.max(ga, gb, 1e-9);
  const minG = Math.max(ANSWER.GDP_FLOOR, Math.min(ga, gb)), tw = mutualTrade(world, a, b) / 52;
  const side = (K) => ({ base: K.BASE, gdp: clamp(K.CMP * cmp, -K.CMP_MAX, K.CMP_MAX), trade: clamp(K.TRADE * tw / minG, K.TRADE_MIN, K.TRADE_MAX) });
  const give = side(ANSWER.GIVE), receive = side(ANSWER.RECEIVE);
  const econ = hasPlanned(world, tables, a) !== hasPlanned(world, tables, b) ? ANSWER.PLANNED : 0;
  const groupParts = new Array(NG).fill(0);
  let groups = 0, freeTrade = true;
  if (P && info) {
    const free = lawRow(info, L.TARIFF, 0), own = lawRow(info, L.TARIFF, P.law[b * NLG + L.TARIFF]);
    freeTrade = own === free;
    for (let g = 0; g < NG; g++) { groupParts[g] = ANSWER.GROUPS * P.clout[b * NG + g] * (stance(world, tables, b, g, free) - stance(world, tables, b, g, own)); groups += groupParts[g]; }
  }
  const score = give.base + give.gdp + give.trade + receive.base + receive.gdp + receive.trade + econ + groups;
  return { give, receive, econ, groups, groupParts, score, freeTrade };
}

/** sign(ctx, a, b, kind): a proposed, b accepted. */
export function sign(ctx, a, b, kind) {
  const { world, tables } = ctx, D = world.diplo, nN = world.dims.nNations;
  if (tradeKind(kind)) {
    const lvl = AGREE_KIND[kind];
    D.agree[a * nN + b] = D.agree[b * nN + a] = lvl;
    D.pact[a * nN + b] = D.pact[b * nN + a] = 1;
  } else if (kind === 'guarantee') { if (D.ally[a * nN + b] < 1) D.ally[a * nN + b] = 1; }
  else D.ally[a * nN + b] = D.ally[b * nN + a] = 2;
  ctx.alert({ kind: 'agreement', nation: nid(tables, a), with: nid(tables, b), agreement: kind });
  ctx.reason({ kind: 'diplo', actor: { type: 'nation', id: nid(tables, a) }, act: 'sign', target: { type: 'nation', id: nid(tables, b) },
    amount: AGREE_KIND[kind] === 'g' ? 4 : AGREE_KIND[kind] === 'a' ? 5 : AGREE_KIND[kind],
    because: [{ factor: 'relations', value: D.rel[a * nN + b] }, { factor: 'trade_share', value: tradeShare(world, a, b) }] });
}

/** cancelAgreement(ctx, a, b, kind, act = 'cancel'): either side; memory -10 over 104 weeks. */
export function cancelAgreement(ctx, a, b, kind, act = 'cancel') {
  const { world, tables } = ctx, D = world.diplo, nN = world.dims.nNations;
  if (tradeKind(kind)) {
    D.agree[a * nN + b] = D.agree[b * nN + a] = 0;
    D.pact[a * nN + b] = D.pact[b * nN + a] = 0;
  } else if (kind === 'guarantee') { D.ally[a * nN + b] = 0; }
  else D.ally[a * nN + b] = D.ally[b * nN + a] = 0;
  D.memory.push({ a, b, value: DIPLO.CANCEL[0], start: world.week, fade: DIPLO.CANCEL[1], code: act });
  ctx.reason({ kind: 'diplo', actor: { type: 'nation', id: nid(tables, a) }, act, target: { type: 'nation', id: nid(tables, b) },
    amount: 0, because: [{ factor: 'relations', value: D.rel[a * nN + b] }, { factor: 'trade_share', value: tradeShare(world, a, b) }] });
}

registerEvent('P5_AGREE', {
  choices: [
    { id: 'A', needs: (ctx, n, card) => people.isHuman(ctx.world, n) || aiAccepts(ctx, n, card.unit.from, card.unit.kind) },
    { id: 'B' },
  ],
  apply(ctx, card, ch) {
    const { from, kind } = card.unit;
    if (ch === 'A' && !checkPropose(ctx, from, card.nation, kind)) sign(ctx, from, card.nation, kind);
    else ctx.reason({ kind: 'diplo', actor: { type: 'nation', id: nid(ctx.tables, card.nation) }, act: 'refuse',
      target: { type: 'nation', id: nid(ctx.tables, from) }, amount: 0 });
  },
});

// ---------------------------------------------------------------- tariff wars (s.10.4)

registerEvent('T03', {
  choices: [{ id: 'A' }, { id: 'B' }, { id: 'C' }],
  apply(ctx, card, ch) {
    const b = card.nation, a = card.unit.with;
    if (ch === 'B') retaliate(ctx, b, a);
    else if (ch === 'C') {
      const code = checkPropose(ctx, b, a, 'treaty');
      if (!code) answerProposal(ctx, b, a, 'treaty');
    }
  },
});

export const bookYear = (world, imp, exp, g) => world.trade?.book?.year[(imp * world.dims.nNations + exp) * world.dims.nGoods + g] ?? 0;

/** retaliate(ctx, b, a, good?): warPts { importer b, exporter a, good: b's largest import from a }, memory -10 over 104. */
export function retaliate(ctx, b, a, good = -1) {
  const { world, tables } = ctx, D = world.diplo, nG = world.dims.nGoods;
  if (!lawCap(world.nations.tariffLevel[b], 'impT')) return;
  let g = good;
  if (g < 0) { let best = -1; for (let k = 0; k < nG; k++) { const v = bookYear(world, b, a, k); if (v > best) { best = v; g = k; } } }
  if (g < 0) return;
  if (!D.warPts.some((w) => w.importer === b && w.exporter === a && w.good === g)) D.warPts.push({ importer: b, exporter: a, good: g });
  if (levelAt(world, 'import', b, g) < 2) setLevel(world, 'import', b, g, 2);   // the matching good's import level goes to High Tariffs (a locked level keeps the war points)
  D.memory.push({ a, b, value: DIPLO.ROUND[0], start: world.week, fade: DIPLO.ROUND[1], code: 'war_round' });
  const war = D.wars.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
  if (war) { war.rounds += 1; if (war.a === b) war.lastA = world.week; else war.lastB = world.week; }
  ctx.reason({ kind: 'diplo', actor: { type: 'nation', id: nid(tables, b) }, act: 'war_round', target: { type: 'nation', id: nid(tables, a) },
    amount: g, because: [{ factor: 'good', value: tables.goods.rows[g]?.id }] });
}

/** truce(ctx, a, b): removes both sides' warPts and the war. */
export function truce(ctx, a, b) {
  const { world, tables } = ctx, D = world.diplo;
  D.warPts = D.warPts.filter((w) => !((w.importer === a && w.exporter === b) || (w.importer === b && w.exporter === a)));
  D.wars = D.wars.filter((x) => !((x.a === a && x.b === b) || (x.a === b && x.b === a)));
  ctx.reason({ kind: 'diplo', actor: { type: 'nation', id: nid(tables, a) }, act: 'truce', target: { type: 'nation', id: nid(tables, b) }, amount: 0 });
}

function detectWars(ctx) {
  const { world, tables } = ctx, D = world.diplo, nN = world.dims.nNations, nG = world.dims.nGoods;
  for (let a = 0; a < nN; a++) {
    if (decentralized(tables, a)) continue;                       // no diplomacy from unorganised territory (monthEnd)
    const lvl = world.nations.tariffLevel?.[a] ?? 0;
    // "protect" = an import level above Low Tariffs (+1) on the good (per-good levels, markets-trade.md)
    const prot = [];
    for (let g = 0; g < nG; g++) if (levelAt(world, 'import', a, g) > 1) prot.push(tables.goods.rows[g].id);
    prot.sort();
    const before = D.prevProtect[a] ? D.prevProtect[a].split(',') : [];
    let goods = null;
    if (lvl > D.prevTariff[a]) goods = null;
    const added = prot.filter((x) => !before.includes(x)).map((x) => tables.goods.index.get(x)).filter((x) => x !== undefined);
    const raised = lvl > D.prevTariff[a];
    D.prevTariff[a] = lvl; D.prevProtect[a] = prot.join(',');
    if (!raised && !added.length) continue;
    goods = raised ? null : added;
    for (let b = 0; b < nN; b++) {
      if (b === a || decentralized(tables, b) || D.wars.some((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a))) continue;
      let toA = 0, all = 0;
      for (let g = 0; g < nG; g++) {
        const v = bookYear(world, a, b, g);
        if (!goods || goods.includes(g)) toA += v;
        for (let m = 0; m < nN; m++) if (m !== b) all += bookYear(world, m, b, g);
      }
      if (!(all > 0) || toA <= DIPLO.WAR_SHARE * all) continue;
      D.wars.push({ a, b, good: goods?.length === 1 ? goods[0] : -1, since: world.week, rounds: 0, lastMove: world.week, lastA: -999, lastB: -999 });
      for (const n of [a, b]) ctx.alert({ kind: 'tariff-war', nation: nid(tables, n), with: nid(tables, n === a ? b : a) });
      ctx.reason({ kind: 'diplo', actor: { type: 'nation', id: nid(tables, a) }, act: 'war_start', target: { type: 'nation', id: nid(tables, b) },
        amount: toA / all, because: [{ factor: 'trade_share', value: toA / all }] });
      // debug_political_events off: the tariff war runs, but no T03 card (its default, Accept, changes nothing)
      if (people.isHuman(world, b) && !(world.politics && eventsOff(world.politics))) openCard(ctx, { event: 'T03', nation: b, unit: { with: a }, kind: 'situation' });
    }
  }
}

function aiWarMoves(ctx) {
  const { world } = ctx, D = world.diplo, nN = world.dims.nNations, week = world.week;
  for (const w of [...D.wars]) {
    const rel = D.rel[w.a * nN + w.b];
    if (rel >= 0) continue;
    if (!people.isHuman(world, w.b) && week - w.lastB >= DIPLO.WAR_ROUND_WEEKS ) retaliate(ctx, w.b, w.a);
    const hit = D.warPts.some((x) => x.importer === w.b && x.exporter === w.a);
    if (hit && !people.isHuman(world, w.a) && week - w.lastA >= DIPLO.WAR_ROUND_WEEKS ) retaliate(ctx, w.a, w.b);
  }
}

// ---------------------------------------------------------------- proposals (command side)

/** answerProposal(ctx, a, b, kind): b answers a's proposal (human b: a card; AI: at once by the rule). */
export function answerProposal(ctx, a, b, kind) {
  // s.10.3: a human target answers on a card; an AI target answers at once (accept iff aiAccepts; P7 may replace the score)
  if (people.isHuman(ctx.world, b)) { openCard(ctx, { event: 'P5_AGREE', nation: b, unit: { from: a, kind }, kind: 'diplo' }); return; }
  if (aiAccepts(ctx, b, a, kind)) sign(ctx, a, b, kind);
  else ctx.reason({ kind: 'diplo', actor: { type: 'nation', id: nid(ctx.tables, b) }, act: 'refuse',
    target: { type: 'nation', id: nid(ctx.tables, a) }, amount: 0 });
}

// ---------------------------------------------------------------- defaults (s.10.5, R13)

registerEvent('P5_DEFAULT', {
  choices: [
    { id: 'C', needs: (ctx, m) => people.isHuman(ctx.world, m) || ctx.world.politics.ruling[m] === MILL },
    { id: 'B' },
    { id: 'A', needs: (ctx, m) => people.isHuman(ctx.world, m) },
    // Phase 10 (INDEX s.7, politics.md s.6): land for debt. Last in the list, so no default ever picks it (PROVISIONAL:
    // the AI creditor keeps the tbl-ai 3.6 rule, C or B; the AI Cabinet may score D later).
    { id: 'D', needs: (ctx, m, card) => landState(ctx, m, card.unit.debtor) >= 0 },
  ],
  apply(ctx, card, ch) {
    const { world, tables } = ctx, D = world.diplo, m = card.nation, n = card.unit.debtor, week = world.week, P = world.politics;
    if (ch === 'A') {
      D.memory.push({ a: m, b: n, value: DIPLO.FORGIVE[0], start: week, fade: DIPLO.FORGIVE[1], code: 'forgive' });
      addMemory(P, m, MILL, -3, 104, week, 'forgive');
    } else if (ch === 'B') {
      for (const b of world.credit?.bonds ?? []) if (b.issuer === n && b.holderType === 'bank' && b.holder === m) { b.term *= 2; b.rate *= 0.5; }
    } else if (ch === 'D') {
      landForDebt(ctx, m, n);
    } else {
      const until = week + DIPLO.COMMISSION_WEEKS;
      HOOKS.startCommission(ctx, n, until, m);
      D.commissions.push({ debtor: n, creditor: m, until });
      for (const g of [SQ, LG, GR]) addMemory(P, n, g, -2, DIPLO.COMMISSION_WEEKS, week, 'commission');
      ctx.reason({ kind: 'diplo', actor: { type: 'nation', id: nid(tables, m) }, act: 'commission', target: { type: 'nation', id: nid(tables, n) }, amount: until });
    }
  },
});

// ---------------------------------------------------------------- land for debt and claims (Phase 10, INDEX s.7)

export const TERRITORY = Object.freeze({
  DEBT_YEARS: 3,          // the debtor gives land only when its debt exceeds 3 years of tax income (politics.md s.6)
  CLAIM_REL: -25, CLAIM_FADE: 260,   // claim -25 relations, fading over 5 years (politics.md s.6)
  CLAIM_RATIO: 2,         // PROVISIONAL: claimant's power >= 2 x the holder's (output + allies; holder also guarantors)
  CLAIM_COOL: 52,         // one claim a year per nation (PROVISIONAL)
});

/**
 * landState(ctx, m, n) -> the state debtor n gives creditor m for its debt, or -1: n's debt > 3 x its yearly taxes
 * (fiscal.taxYear, 52 x a 13-week average, else revenueYear), and a state of n that borders m (road or rail leg) and may change hands (not the
 * capital, not the last); the one with the fewest people (ties: lower index). PROVISIONAL choice of state.
 */
export function landState(ctx, m, n) {
  const { world, tables } = ctx;
  if (!(n >= 0) || m === n) return -1;
  const tax = world.fiscal?.taxYear ? world.fiscal.taxYear[n] : world.nations.revenueYear?.[n] ?? 0;
  if (!((world.nations.debt?.[n] ?? 0) > TERRITORY.DEBT_YEARS * tax)) return -1;
  let best = -1;
  for (const s of statesOf(world, n)) {
    if (canTransfer(world, tables, s, m) || !neighbours(world, tables, s).includes(m)) continue;
    if (best < 0 || world.households.pop[s] < world.households.pop[best]) best = s;
  }
  return best;
}

/**
 * landForDebt(ctx, m, n): m's bank holdings of n's bonds and its banks' loans to n's treasury are written off
 * (banks.writeOff; bond faces to 0; nations.debt -= faces), then the state moves to m (transferState).
 */
export function landForDebt(ctx, m, n) {
  const { world, tables } = ctx, s = landState(ctx, m, n);
  if (s < 0) return false;
  const cr = world.credit;
  let gone = 0;
  for (const b of cr?.bonds ?? []) {
    if (b.issuer !== n || b.holderType !== 'bank' || b.holder !== m || !(b.face > 0)) continue;
    writeOff(ctx, b, b.face, 'land_for_debt');
    world.nations.debt[n] -= b.face; gone += b.face; b.face = 0;
  }
  if (cr?.bonds) cr.bonds = cr.bonds.filter((b) => b.face > 0);
  for (const ln of cr?.loans ?? []) if (ln.bank === m && ln.bType === 4 && ln.bId === n) gone += writeOff(ctx, ln, ln.principal + ln.arrears, 'land_for_debt');
  ctx.reason({ kind: 'diplo', actor: { type: 'nation', id: nid(tables, m) }, act: 'land_for_debt', target: { type: 'nation', id: nid(tables, n) },
    amount: gone, because: [{ factor: 'state', value: tables.states.rows[s].id }, { factor: 'debt', value: world.nations.debt[n] }] });
  return transferState(ctx, s, m, 'land_for_debt');
}

/** gdpGoldAll(world) -> every nation's yearly output in gold (outputYear is in each nation's own money: sums and comparisons across nations need one money). */
export const gdpGoldAll = (world) => Float64Array.from({ length: world.dims.nNations }, (_, n) => gdpGold(world, n));

/** claimPower(world, n, defending) -> output a year (in gold) + allies' (+ guarantors' when defending). */
export function claimPower(world, n, defending) {
  const D = world.diplo, nN = world.dims.nNations, out = gdpGoldAll(world);
  let p = out[n];
  for (let g = 0; g < nN; g++) {
    if (g === n) continue;
    const al = D.ally[g * nN + n] === 2 || D.ally[n * nN + g] === 2;
    const gu = defending && D.ally[g * nN + n] === 1;
    if (al || gu) p += out[g];
  }
  return p;
}

/** checkClaim(ctx, n, s) -> reject code or null: not_foreign, no_border, transfer refusal, cooldown, pending. */
export function checkClaim(ctx, n, s) {
  const { world, tables } = ctx, D = world.diplo;
  if (!D) return 'politics';
  if (!(s >= 0 && s < world.dims.nStates)) return 'unknown_state';
  if (world.states.nation[s] === n) return 'not_foreign';
  if (!neighbours(world, tables, s).includes(n)) return 'no_border';
  const why = canTransfer(world, tables, s, n);
  if (why) return why;
  D.claims ??= []; D.claimWeek ??= {};
  if (D.claims.some((c) => c.claimant === n)) return 'pending';
  if (D.claimWeek[n] !== undefined && world.week - D.claimWeek[n] < TERRITORY.CLAIM_COOL) return 'cooldown';
  return null;
}

/** addClaim(ctx, n, s): queued; judged at the next month end. */
export function addClaim(ctx, n, s) {
  const D = ctx.world.diplo;
  D.claims ??= []; D.claimWeek ??= {};
  D.claims.push({ claimant: n, state: s, week: ctx.world.week });
  D.claimWeek[n] = ctx.world.week;
}

/**
 * runClaims(ctx): month end. Each claim: relations memory -25 over 260 weeks (claimant, holder); power ratio =
 * claimPower(claimant) / claimPower(holder, defending); ratio >= 2 -> transferState(s, claimant, 'claim'); reason 'claim'
 * either way (amount = the ratio).
 */
function runClaims(ctx) {
  const { world, tables } = ctx, D = world.diplo;
  if (!D.claims?.length) return;
  for (const c of D.claims.splice(0)) {
    const d = world.states.nation[c.state];
    if (d === c.claimant) continue;
    D.memory.push({ a: c.claimant, b: d, value: TERRITORY.CLAIM_REL, start: world.week, fade: TERRITORY.CLAIM_FADE, code: 'claim' });
    const pa = claimPower(world, c.claimant, false), pd = claimPower(world, d, true);
    const ratio = pd > 0 ? pa / pd : (pa > 0 ? Infinity : 0);
    ctx.reason({ kind: 'diplo', actor: { type: 'nation', id: nid(tables, c.claimant) }, act: 'claim', target: { type: 'state', id: tables.states.rows[c.state].id },
      amount: ratio, because: [{ factor: 'power', value: pa }, { factor: 'holder_power', value: pd }, { factor: 'bar', value: TERRITORY.CLAIM_RATIO }] });
    if (ratio >= TERRITORY.CLAIM_RATIO) transferState(ctx, c.state, c.claimant, 'claim');   // else the reason above shows the refusal
  }
}

function newDefaults(ctx) {
  const { world } = ctx, D = world.diplo, list = world.credit?.defaults;
  if (!list) return;
  const nN = world.dims.nNations;
  for (let i = D.defaultsSeen; i < list.length; i++) {
    const n = list[i].nation;
    const creditors = new Set();
    for (const b of world.credit.bonds ?? []) if (b.issuer === n && b.holderType === 'bank' && b.holder !== n) creditors.add(b.holder);
    for (const ln of world.credit.loans ?? []) if (ln.bank !== n && ln.bType === 4 && ln.bId === n) creditors.add(ln.bank);
    for (const m of [...creditors].sort((x, y) => x - y)) {
      if (m < 0 || m >= nN) continue;
      D.memory.push({ a: m, b: n, value: DIPLO.DEFAULT[0], start: world.week, fade: DIPLO.DEFAULT[1], code: 'default' });
      openCard(ctx, { event: 'P5_DEFAULT', nation: m, unit: { debtor: n }, kind: 'diplo' });
    }
  }
  D.defaultsSeen = list.length;
}

// ---------------------------------------------------------------- relations (s.10.1)

const borderCache = new WeakMap();
export function borders(tables, world) {
  let b = borderCache.get(tables);
  if (b) return b;
  const nN = world.dims.nNations;
  b = new Uint8Array(nN * nN);
  for (const r of tables.legs?.rows ?? []) {
    if (!(r.modes ?? []).some((m) => m === 'road' || m === 'rail')) continue;
    const s1 = tables.states.index.get(r.from), s2 = tables.states.index.get(r.to);
    if (s1 === undefined || s2 === undefined) continue;
    const a = world.states.nation[s1], c = world.states.nation[s2];
    if (a >= 0 && c >= 0 && a !== c) b[a * nN + c] = b[c * nN + a] = 1;
  }
  borderCache.set(tables, b);
  return b;
}
onTransfer((world, tables) => borderCache.delete(tables));   // Phase 10: a state changed hands, borders change

/** tradeShare(world, a, b) -> 12-month goods trade between a and b (both ways) ÷ a's total foreign trade. */
export function tradeShare(world, a, b) {
  const nN = world.dims.nNations, nG = world.dims.nGoods;
  let ab = 0, tot = 0;
  for (let m = 0; m < nN; m++) {
    if (m === a) continue;
    let t = 0;
    for (let g = 0; g < nG; g++) t += bookYear(world, a, m, g) + bookYear(world, m, a, g);
    tot += t;
    if (m === b) ab = t;
  }
  return tot > 0 ? ab / tot : 0;
}

// The trade book is fixed during the relations loop. Preserve tradeShare's partner
// and goods order, including trade with nations outside the current pair.
function monthlyShares(world) {
  const { nNations: N, nGoods: G } = world.dims;
  const shares = new Float64Array(N * N);
  const year = world.trade?.book?.year;
  if (!year) return shares;
  // Bilateral trade is symmetric. Fill both cells before normalizing each row in partner order.
  for (let a = 0; a < N; a++) {
    for (let b = a + 1; b < N; b++) {
      const ab = (a * N + b) * G, ba = (b * N + a) * G;
      let t = 0;
      for (let g = 0; g < G; g++) t += (year[ab + g] ?? 0) + (year[ba + g] ?? 0);
      shares[a * N + b] = shares[b * N + a] = t;
    }
    let total = 0;
    for (let b = 0; b < N; b++) total += shares[a * N + b];
    for (let b = 0; b < N; b++) shares[a * N + b] = total > 0 ? shares[a * N + b] / total : 0;
  }
  return shares;
}

function holds(world, holder, issuer) {
  for (const b of world.credit?.bonds ?? []) if (b.issuer === issuer && b.holderType === 'bank' && b.holder === holder && b.face > 0) return true;
  return false;
}

// ---------------------------------------------------------------- improve relations (V3 increase_relations)

/** goodwillOf(world, a, b) -> what Improve relations has earned between a and b (both directions summed; stays after the embassy ends). */
export const goodwillOf = (world, a, b) => {
  const D = world.diplo, nN = world.dims.nNations;
  return D?.goodwill ? D.goodwill[a * nN + b] + D.goodwill[b * nN + a] : 0;
};

/** decentralized(tables, n) -> n is Unorganised territory (no government): no embassies from or to it. */
export const decentralized = (tables, n) => { const r = tables.nations.rows[n]; return !r || r.playable === false || r.id === 'unclaimed'; };

/** embassyCost(world, n) -> what one embassy of n costs a week: EMBASSY_COST x n's weekly output (as a campaign's cost). */
export const embassyCost = (world, n) => DIPLO.EMBASSY_COST * (world.politics?.weekOutput?.[n] ?? 0);

/** tariffWarBetween(D, a, b). */
const tariffWarBetween = (D, a, b) => D.wars.some((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));

/**
 * checkEmbassy(ctx, a, b) -> null or why a may not open an embassy to b: self, decentralized, exists, relations (rel >= 50),
 * goodwill (the 50 cap is reached), war (a tariff war between them), embargo (either side's).
 */
export function checkEmbassy(ctx, a, b) {
  const { world, tables } = ctx, D = world.diplo, nN = world.dims.nNations, i = a * nN + b;
  if (a === b) return 'self';
  if (decentralized(tables, a) || decentralized(tables, b)) return 'decentralized';
  if (D.embassy[i]) return 'exists';
  if (D.rel[i] >= DIPLO.EMBASSY_END_REL) return 'relations';
  if (goodwillOf(world, a, b) >= DIPLO.EMBASSY_MAX) return 'goodwill';
  if (tariffWarBetween(D, a, b)) return 'war';
  if (liveEmbargo(world, a, b)) return 'embargo';
  return null;
}

/** openEmbassy(ctx, a, b) / endEmbassy(ctx, a, b, why): the pact switches. */
export function openEmbassy(ctx, a, b) {
  const { world, tables } = ctx, D = world.diplo, nN = world.dims.nNations, i = a * nN + b;
  D.embassy[i] = 1; D.embassyFrom[i] = world.week;
  ctx.reason({ kind: 'diplo', actor: { type: 'nation', id: nid(tables, a) }, act: 'embassy', target: { type: 'nation', id: nid(tables, b) },
    amount: embassyCost(world, a), because: [{ factor: 'relations', value: D.rel[i] }, { factor: 'goodwill', value: goodwillOf(world, a, b) }] });
}
export function endEmbassy(ctx, a, b, why) {
  const { world, tables } = ctx, D = world.diplo, nN = world.dims.nNations, i = a * nN + b;
  if (!D.embassy[i]) return;
  D.embassy[i] = 0;
  ctx.reason({ kind: 'diplo', actor: { type: 'nation', id: nid(tables, a) }, act: 'embassy_end', target: { type: 'nation', id: nid(tables, b) },
    amount: goodwillOf(world, a, b), because: [{ factor: why, value: 1 }, { factor: 'relations', value: D.rel[i] }] });
  if (people.isHuman(world, a)) ctx.alert({ kind: 'embassy-ended', nation: nid(tables, a), with: nid(tables, b), why });
}

/**
 * runEmbassies(ctx, w): each embassy a -> b, k = min(w, week + 1 - from) weekly steps. A paid week (the treasury holds the
 * cost; paid to the capital's Professionals, booked on LINE.EMBASSIES) earns min(EMBASSY_GAIN, EMBASSY_MAX - goodwill),
 * added to goodwill and straight to relations (both ways, clamped). An unpaid week earns nothing (reason once per stall).
 * Ends (V3 requirement_to_maintain): relations >= 50, a tariff war, an embargo either way, the goodwill cap reached.
 */
export function runEmbassies(ctx, w) {
  const { world, tables } = ctx, D = world.diplo, nN = world.dims.nNations;
  if (!D.embassy) return;
  for (let a = 0; a < nN; a++) for (let b = 0; b < nN; b++) {
    const i = a * nN + b;
    if (!D.embassy[i]) continue;
    const j = b * nN + a, cost = embassyCost(world, a), cap = capitalState(world, tables, a);
    const k = Math.max(0, Math.min(w, world.week + 1 - D.embassyFrom[i]));
    let why = decentralized(tables, a) || decentralized(tables, b) ? 'decentralized' : '';
    for (let s = 0; s < k && !why; s++) {
      if (D.rel[i] >= DIPLO.EMBASSY_END_REL) { why = 'amicable'; break; }
      if (world.nations.treasury[a] >= cost) {
        if (cost > 0 && cap >= 0) {
          const paid = people.hhPayIn(world, HOLDER.TREASURY, a, cap, cost, { prof: 'professionals' });
          if (world.fiscal) bookSpend(world, a, LINE.EMBASSIES, paid);
        }
        D.embassyStall[i] = 0;
        const gain = Math.min(DIPLO.EMBASSY_GAIN, DIPLO.EMBASSY_MAX - goodwillOf(world, a, b));
        if (gain > 0) {
          D.goodwill[i] += gain;
          D.rel[i] = D.rel[j] = clamp(D.rel[i] + gain, -100, 100);
        }
        if (goodwillOf(world, a, b) >= DIPLO.EMBASSY_MAX - 1e-9) why = 'goodwill';
        else if (D.rel[i] >= DIPLO.EMBASSY_END_REL) why = 'amicable';
      } else if (!D.embassyStall[i]) {
        D.embassyStall[i] = 1;
        ctx.reason({ kind: 'diplo', actor: { type: 'nation', id: nid(tables, a) }, act: 'embassy_stall', target: { type: 'nation', id: nid(tables, b) }, amount: cost });
      }
    }
    if (!why && tariffWarBetween(D, a, b)) why = 'war';
    if (!why && liveEmbargo(world, a, b)) why = 'embargo';
    if (why) { D.embassyStall[i] = 0; endEmbassy(ctx, a, b, why); }
  }
}

/** relTargetOf(world, tables, a, b) -> Σ of the s.10.1 terms, clamped. */
export function relTargetOf(world, tables, a, b, shares = null) {
  const D = world.diplo, nN = world.dims.nNations, i = a * nN + b, week = world.week;
  const trade = shares ? shares[i] + shares[b * nN + a] : tradeShare(world, a, b) + tradeShare(world, b, a);
  let t = Math.min(DIPLO.TRADE_CAP, DIPLO.TRADE_MULT * trade / 2);
  t += DIPLO.AGREE[D.agree[i]] ?? 0;
  const al = Math.max(D.ally[i], D.ally[b * nN + a]);
  t += al === 2 ? DIPLO.ALLIANCE : al === 1 ? DIPLO.GUARANTEE : 0;
  if (borders(tables, world)[i]) t += DIPLO.BORDER;
  if (D.wars.some((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a))) t += DIPLO.WAR;
  if (liveEmbargo(world, a, b)) t += DIPLO.EMBARGO;
  if (D.hegemon >= 0 && a !== D.hegemon && b !== D.hegemon) t += DIPLO.HEGEMON;
  t += goodwillOf(world, a, b);
  const ctl = world.banks?.controls;
  if (ctl && ((ctl[a] && holds(world, b, a)) || (ctl[b] && holds(world, a, b)))) t += DIPLO.CONTROLS;
  if (D.commissions.some((c) => c.until > week && ((c.debtor === a && c.creditor === b) || (c.debtor === b && c.creditor === a)))) t += DIPLO.COMMISSION;
  for (const m of D.memory) {
    if (!((m.a === a && m.b === b) || (m.a === b && m.b === a))) continue;
    const age = week - m.start;
    if (age < m.fade) t += m.value * (1 - age / m.fade);
  }
  return clamp(t, -100, 100);
}

/**
 * monthEnd(ctx, w): hegemon; relation targets and step (1 - 0.99^w); agreement lapse; tariff wars and AI moves;
 * defaults; commissions expire; lendOpen flips; tariffMonth zeroed (s.3.2 step 2).
 */
export function monthEnd(ctx, w) {
  const { world, tables } = ctx, D = world.diplo, nN = world.dims.nNations, week = world.week;
  // hegemon: every nation's output in gold (outputYear is in its own money; the pound and the franc are not the same unit)
  const out = gdpGoldAll(world);
  // Unorganised territory has no economy or politics (V3 common/country_types decentralized: has_economy = no, has_politics = no)
  // and no diplomatic action may come from or go to it (every common/diplomatic_actions selectable / potential:
  // NOT = { is_country_type = decentralized }): it is never the hegemon, never leads or joins a Power Bloc, never fights a tariff war
  const real = (n) => !decentralized(tables, n);
  let top = -1, total = 0;
  for (let n = 0; n < nN; n++) if (real(n)) { total += out[n]; if (top < 0 || out[n] > out[top]) top = n; }
  if (top < 0) top = 0;
  let second = 0;
  for (let n = 0; n < nN; n++) if (real(n) && n !== top && out[n] > second) second = out[n];
  D.hegemon = nN > 1 && out[top] > 0 && (out[top] > DIPLO.HEGEMON_NEXT * second || out[top] > DIPLO.HEGEMON_SHARE * total) ? top : -1;
  // Improve relations: embassies pay and earn goodwill before the targets are read
  runEmbassies(ctx, w);
  // relations
  const shares = monthlyShares(world);
  const f = 1 - pow(DIPLO.STEP, w);
  for (let a = 0; a < nN; a++) for (let b = a + 1; b < nN; b++) {
    const T = relTargetOf(world, tables, a, b, shares);
    D.relTarget[a * nN + b] = D.relTarget[b * nN + a] = T;
    const r = clamp(D.rel[a * nN + b] + (T - D.rel[a * nN + b]) * f, -100, 100);
    D.rel[a * nN + b] = D.rel[b * nN + a] = r;
  }
  // lapse
  for (let a = 0; a < nN; a++) for (let b = 0; b < nN; b++) {
    if (a === b) continue;
    const i = a * nN + b, kinds = [];
    if (a < b && D.agree[i] > 0) kinds.push(KINDS[D.agree[i] - 1]);
    if (D.ally[i] === 1) kinds.push('guarantee');
    if (a < b && D.ally[i] === 2) kinds.push('alliance');
    for (const kind of kinds) {
      const low = D.rel[i] < DIPLO.THRESH[kind] - DIPLO.LAPSE;
      if (!low) { D.strained[i] = 0; continue; }
      if (people.isHuman(world, a) || people.isHuman(world, b)) {
        if (!D.strained[i]) ctx.alert({ kind: 'agreement-strained', nation: nid(tables, a), with: nid(tables, b), agreement: kind });
        D.strained[i] = 1;
      } else cancelAgreement(ctx, a, b, kind, 'lapse');
    }
  }
  detectWars(ctx);
  aiWarMoves(ctx);
  newDefaults(ctx);
  runClaims(ctx);
  D.commissions = D.commissions.filter((c) => c.until > week);
  D.memory = D.memory.filter((m) => week - m.start < m.fade);
  // lendOpen flips
  for (let m = 0; m < nN; m++) for (let n = 0; n < nN; n++) {
    if (m === n) continue;
    const o = lendOpen(world, m, n) ? 1 : 0, i = m * nN + n;
    if (o !== D.lendPrev[i]) {
      D.lendPrev[i] = o;
      ctx.reason({ kind: 'diplo', actor: { type: 'nation', id: nid(tables, m) }, act: o ? 'lend_open' : 'lend_closed',
        target: { type: 'nation', id: nid(tables, n) }, amount: D.rel[i], because: [{ factor: 'relations', value: D.rel[i] }] });
    }
  }
  D.tariffMonth.fill(0);
}

export { KINDS, G };
