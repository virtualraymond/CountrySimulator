// Land Reform, plot side (DEPEASANTING s.5). The law group land_reform has four steps; this module turns a nation's step
// into the numbers the plots use: dues (a share of the plot product, sold as grain at the state price, the proceeds to
// the aristocrat group, Gentry), the Serfdom quota on leaving the land, and whether Homesteading opens spare land.
// The law group itself (steps, politics, enclosure) belongs to the politics package; until a world has the group's
// mirror (nations.landReform, step 0 serfdom .. 3 homesteading) the nation row's `laws` id is read, and the old group
// land_tenure falls back: bonded_tenancy -> serfdom, estates_enclosure and common_land -> tenant_farmers,
// settlers_grants -> homesteading.

import { DEP } from './params.js';

/** Rent or dues plus redemption never exceed this share of the plot product (DEPEASANTING s.5, Emancipation). */
export const DUES_CAP = 0.25;

export const STEP_IDS = Object.freeze(['serfdom', 'tenant_farmers', 'commercialized_agriculture', 'homesteading']);
const LEGACY_ID = Object.freeze({ bonded_tenancy: 0, estates_enclosure: 1, common_land: 1, settlers_grants: 3 });

/** V3 01_land_reform.txt restricts peasant migration, separately from hiring off a plot.
 * Interstate moves inside a nation are internal. Foreign and overseas moves are mass migration. */
export function canMigrate(world, tables, n, peasant, international) {
  if (!peasant) return true;
  return stepOf(world, tables, n) >= (international ? 1 : 2);
}

/** stepOf(world, tables, n) -> land reform step index 0..3 of nation n, or 2 (no dues) when no law says. */
export function stepOf(world, tables, n) {
  const nat = world.nations, P = world.politics;
  if (P && nat.landReform && nat.landReform.length > n) return nat.landReform[n];
  const laws = tables.nations?.rows?.[n]?.laws;
  const id = laws?.land_reform ?? laws?.land_tenure;
  if (typeof id === 'string') {
    const short = id.includes('.') ? id.slice(id.indexOf('.') + 1) : id;
    const k = STEP_IDS.indexOf(short);
    if (k >= 0) return k;
    if (short in LEGACY_ID) return LEGACY_ID[short];
  }
  return 2;
}

/**
 * landReformOf(world, tables, s) -> { step, dues, quotaWeek } for state s's nation.
 *   step: 'serfdom' | 'tenant_farmers' | 'commercialized_agriculture' | 'homesteading'
 *   dues: share of the plot product owed now = the step's dues + the redemption share for 20 years after leaving Serfdom
 *   quotaWeek: the share of a state's peasant workers that may leave the land a week (Serfdom 0.2%, otherwise 1)
 */
export function landReformOf(world, tables, s) {
  const n = world.states.nation[s], k = stepOf(world, tables, n), step = STEP_IDS[k] ?? STEP_IDS[2];
  let dues = DEP.DUES[step];
  const L = world.labour, e = L?.emancWeek?.[n] ?? -1;
  if (e >= 0 && world.week - e < DEP.REDEEM_WEEKS) dues = Math.min(DUES_CAP, dues + DEP.REDEEM);
  return { step, dues, quotaWeek: k === 0 ? DEP.QUOTA : 1 };
}

/**
 * trackLandReform(world, tables): once a week (labour needs): remembers each nation's step; leaving Serfdom stamps the
 * emancipation week (labour.emancWeek[n]), from which the redemption dues run 20 years. No money moves.
 */
export function trackLandReform(world, tables) {
  const L = world.labour, nN = world.dims.nNations;
  if (!L.emancWeek || L.emancWeek.length !== nN) L.emancWeek = new Int32Array(nN).fill(-1);
  if (!L.lrPrev || L.lrPrev.length !== nN) { L.lrPrev = new Int8Array(nN); for (let n = 0; n < nN; n++) L.lrPrev[n] = stepOf(world, tables, n); }
  for (let n = 0; n < nN; n++) {
    const k = stepOf(world, tables, n);
    if (L.lrPrev[n] === 0 && k !== 0) L.emancWeek[n] = world.week;
    L.lrPrev[n] = k;
  }
}
