// Losses and Stability marks (P6-paths spec s.7, verdict.md s.3; R10, R13). Steps 2, 3, 5 and the year-end marks of
// runProgress. Money moves only in the debt commission, through bonds.redeemBond (R13).
//
// Receivership: a partial or full default when the nation already has one in the last 520 weeks (k >= 2). The human
// nation on Standard or harder: the game ends ('receivership'). Otherwise (Gentle, AI): a 10-year debt commission that
// redeems 50% of each week's tariff revenue (verdict.md proposal), pro rata to face over the nation's bonds.
// Collapse: the regime falls while treasury < 2 x the mean weekly spending of the last 13 weeks. Human on Standard+:
// game over; otherwise a regime-fall mark (20) and, on a Collapse, two law groups pushed toward the winners (P5 hook).

import { HOOKS } from '../hooks.js';
import * as bonds from '../finance/bonds.js';
import * as people from '../people.js';

export const WINDOW = 520;                 // weeks a counting default stays in the Receivership window
export const COMMISSION_SHARE = 0.5;       // share of tariff revenue the commission takes (D15, P)
export const COMMISSION_WEEKS = 520;
export const COLLAPSE_WEEKS = 2;           // treasury < 2 x weekly spending
export const DANGER_UNREST = 45;           // D14
export const DANGER_WEEKS = 8;
/** Stability marks (s.7.3), points. */
export const MARKS = Object.freeze({ ruinous: 6, famine: 6, turbulent: 3, reschedule: 5, partial: 10, full: 20,
  charter: 5, crushed: 10, regime_fall: 20, state_lost: 8 });
export const RUINOUS_UNEMP = 0.15, FAMINE_SHARE = 0.10, TURBULENT_UNREST = 50;

const nid = (ctx, n) => ctx.tables.nations.rows[n]?.id ?? n;
const counts = (kind) => kind === 'partial' || kind === 'full';

/**
 * receivership(defaults, n, week) -> counting defaults (partial / full) of nation n with week' in (week − 520, week]
 * reach 2. Pure (verdict.md s.3.1 cases A, B, C).
 */
export function receivership(defaults, n, week) {
  let k = 0;
  for (const d of defaults) if (d.nation === n && counts(d.kind) && d.week > week - WINDOW && d.week <= week) k++;
  return k >= 2;
}

/** isCollapse(treasury, spend13) -> treasury < 2 x mean weekly spending (verdict.md s.3.2). Pure. */
export const isCollapse = (treasury, spend13) => treasury < COLLAPSE_WEEKS * spend13;

/** endsGame(world, n) -> n is the human nation and difficulty is Standard or harder (R10). */
const endsGame = (world, n) => people.isHuman(world, n) && world.setup.difficulty >= 1;

/** setOver(ctx, n, kind): the game ends this week (first end only); alert 'game-over'. */
export function setOver(ctx, n, kind) {
  const P = ctx.world.progress;
  if (P.over) return;
  P.over = { week: ctx.world.week, nation: n, kind };
  ctx.alert({ kind: 'game-over', end: kind, nation: nid(ctx, n) });
}

/** mark(ctx, n, kind): a Stability mark (MARKS[kind] points) into progress.marks and markLog; reason 'loss'/'mark'. */
export function mark(ctx, n, kind) {
  const pts = MARKS[kind];
  if (pts === undefined || !(n >= 0)) return;
  const { world } = ctx, P = world.progress;
  if (!P) return;
  P.marks[n] += pts;
  const year = ctx.date?.year ?? world.startYear + Math.floor(world.week / 52);
  P.markLog.push({ nation: n, week: world.week, year, kind, pts });
  ctx.reason({ kind: 'loss', actor: { type: 'nation', id: nid(ctx, n) }, act: 'mark', amount: pts,
    because: [{ factor: kind, value: pts }] });
}

/**
 * scanDefaults(ctx): step 2. Each new credit.defaults entry { nation, week, kind }: mark (5 / 10 / 20); a partial or
 * full one counts k = counting entries of the nation in (w − 520, w] (entries up to this one): k = 1 -> creditors
 * restless (restlessUntil = w + 520, alert); k >= 2 -> Receivership.
 */
export function scanDefaults(ctx) {
  const { world } = ctx, P = world.progress, list = world.credit?.defaults;
  if (!list) return;
  for (let i = P.defSeen; i < list.length; i++) {
    const d = list[i], n = d.nation;
    mark(ctx, n, d.kind);
    if (!counts(d.kind)) continue;
    let k = 0;
    for (let j = 0; j <= i; j++) {
      const e = list[j];
      if (e.nation === n && counts(e.kind) && e.week > d.week - WINDOW && e.week <= d.week) k++;
    }
    const because = [{ factor: 'defaults_10y', value: k }];
    if (k === 1) {
      P.restlessUntil[n] = d.week + WINDOW;
      ctx.alert({ kind: 'creditors-restless', nation: nid(ctx, n), weeksLeft: WINDOW });
      continue;
    }
    ctx.reason({ kind: 'loss', actor: { type: 'nation', id: nid(ctx, n) }, act: 'receivership', amount: k, because });
    if (endsGame(world, n)) { setOver(ctx, n, 'receivership'); continue; }
    P.commissionUntil[n] = Math.max(P.commissionUntil[n], world.week + COMMISSION_WEEKS);
    ctx.alert({ kind: 'receivership', nation: nid(ctx, n), until: P.commissionUntil[n] });
  }
  P.defSeen = list.length;
}

/** startCommission(ctx, n, until, creditor): HOOKS.startCommission (P5-politics, R13): commissionUntil = max(., until). */
export function startCommission(ctx, n, until, creditor) {
  const P = ctx.world.progress;
  if (!P) return;
  P.commissionUntil[n] = Math.max(P.commissionUntil[n], until);
}

/**
 * onRegimeFall(ctx, n, how): HOOKS.onRegimeFall (P5) or the regimeFell feed. Collapse iff treasury < 2 x spend13.
 * Human on Standard+: game over ('collapse'). Otherwise: mark regime_fall (20); a Collapse also pushes two law groups
 * one step toward the winners (HOOKS.pushLaws, P5) and alerts 'collapse'.
 */
export function onRegimeFall(ctx, n, how = 0) {
  const { world } = ctx, P = world.progress;
  if (!P) return;
  const t = world.nations.treasury[n], sp = P.spend13[n];
  const col = isCollapse(t, sp);
  ctx.reason({ kind: 'loss', actor: { type: 'nation', id: nid(ctx, n) }, act: col ? 'collapse' : 'regime_fall', amount: t,
    because: [{ factor: 'treasury_weeks', value: sp > 0 ? t / sp : null }, { factor: 'how', value: how }] });
  if (col && endsGame(world, n)) {
    ctx.alert({ kind: 'collapse', nation: nid(ctx, n) });
    setOver(ctx, n, 'collapse');
    return;
  }
  mark(ctx, n, 'regime_fall');
  if (col) {
    ctx.alert({ kind: 'collapse', nation: nid(ctx, n) });
    HOOKS.pushLaws(ctx, n, 2);
  }
}

/**
 * regimeCheck(ctx): step 3. feed.regimeFell[n] (stand-in until P5 calls the hook) -> onRegimeFall(how), then 0.
 * Alert 'regime-danger' on change of (unrest >= 45 AND treasury < 8 x spend13).
 */
export function regimeCheck(ctx) {
  const { world } = ctx, P = world.progress, F = P.feed, nN = world.dims.nNations;
  for (let n = 0; n < nN; n++) {
    if (F.regimeFell[n]) { F.regimeFell[n] = 0; onRegimeFall(ctx, n, F.regimeHow[n]); }
    const on = F.unrest[n] >= DANGER_UNREST && world.nations.treasury[n] < DANGER_WEEKS * P.spend13[n] ? 1 : 0;
    if (on && !P.danger[n]) ctx.alert({ kind: 'regime-danger', nation: nid(ctx, n), unrest: F.unrest[n] });
    P.danger[n] = on;
  }
}

/** statesLost(ctx): step 3. A state whose owner changed: the old owner gets a state_lost mark (8); then copy. */
export function statesLost(ctx) {
  const { world } = ctx, P = world.progress, nat = world.states.nation;
  for (let s = 0; s < nat.length; s++) {
    if (nat[s] === P.lastOwner[s]) continue;
    if (P.lastOwner[s] >= 0) mark(ctx, P.lastOwner[s], 'state_lost');
    P.lastOwner[s] = nat[s];
  }
}

/**
 * commission(ctx): step 5, while week < commissionUntil[n]. due = 0.5 x nations.tariffWeek[n]; paid = min(due,
 * max(0, treasury), debt), split over n's outstanding bonds pro rata to face, each through bonds.redeemBond (bank
 * holder: REDEEM; owners: pay; foreign: metal back). commissionTariff += tariffWeek, commissionPaid += redeemed.
 * Reason 'loss'/'commission' with the month's sum at month end.
 */
export function commission(ctx) {
  const { world, date } = ctx, P = world.progress, nat = world.nations, nN = world.dims.nNations;
  const tw = nat.tariffWeek, list = world.credit?.bonds;
  for (let n = 0; n < nN; n++) {
    if (!(world.week < P.commissionUntil[n])) continue;
    const tariff = tw?.[n] ?? 0;
    P.commissionTariff[n] += tariff;
    const due = COMMISSION_SHARE * tariff;
    const paid = Math.min(due, Math.max(0, nat.treasury[n]), Math.max(0, nat.debt?.[n] ?? 0));
    let done = 0;
    if (paid > 0 && list) {
      const mine = list.filter((b) => b.issuer === n && b.face > 0);
      let face = 0;
      for (const b of mine) face += b.face;
      if (face > 0) for (const b of mine) done += bonds.redeemBond(ctx, b, paid * b.face / face);
    }
    P.commissionPaid[n] += done;
    P.commissionMonth[n] += done;
    if (date?.monthEnd && P.commissionMonth[n] > 0) {
      ctx.reason({ kind: 'loss', actor: { type: 'nation', id: nid(ctx, n) }, act: 'commission', amount: P.commissionMonth[n],
        because: [{ factor: 'defaults_10y', value: 2 }, { factor: 'share', value: COMMISSION_SHARE }] });
      P.commissionMonth[n] = 0;
    }
  }
}

/** markYear(ctx): week 51. ruinous (mean unemployment > 0.15), famine (max famine share >= 0.10), turbulent (mean unrest >= 50). */
export function markYear(ctx) {
  const { world } = ctx, A = world.progress.yearAcc, nN = world.dims.nNations;
  if (!(A.weeks > 0)) return;
  for (let n = 0; n < nN; n++) {
    if (A.unemp[n] / A.weeks > RUINOUS_UNEMP) mark(ctx, n, 'ruinous');
    if (A.famineMax[n] >= FAMINE_SHARE) mark(ctx, n, 'famine');
    if (A.unrest[n] / A.weeks >= TURBULENT_UNREST) mark(ctx, n, 'turbulent');
  }
}
