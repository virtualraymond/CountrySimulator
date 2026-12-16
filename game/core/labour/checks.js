// Ledger checks of the labour package (added to the scenario tool's ledger "all"):
// 'labour-groups' (specs/P4-labour.md s.10, R18): heads >= 0; group cash >= -1e-9; employed <= workers + 1e-9;
// Σ_q from[s][p][q] = hired_p; plots' cash 0 after settle. (P10: "hired <= openings" is gone: staff is a stock that may
// sit up to 5% above this week's need, s.5.5.)
// 'employment' (specs/P10-employment.md s.12.3): every staff line 0 <= E <= full + 1e-9 (full at this week's hiring);
// Σ stocks of p <= own + donor workers; onPlot >= 0; employed + onPlot <= workers + 1e-9; plot shares sum to 1; after
// settle no private building of age >= 1 held more than its reserve cap + loan service (labour.wk.overCap), every
// dividend split matched its rule (labour.wk.splitErr < 1e-9); bw >= this week's floor - 1e-12; wl in 0..99 (WL_MAX).
// (Owner decision Q2: a dividend may be negative, the owners paying a loss in, so "dividend >= 0" is not checked.)

import { near } from '../ledger.js';
import { labourParams, P10 } from './params.js';
import { linesOf, workers } from './market.js';
import { plotShares } from '../households.js';

const TOL = 1e-9;
const brk = (world, holder, expected, actual, check = 'labour-groups') => ({ check, week: world.week, holder, expected, actual });

export const labourGroupsCheck = {
  id: 'labour-groups',
  begin() { return null; },
  end(world, tables) {
    const out = [];
    const H = world.households, L = world.labour, nS = world.dims.nStates;
    if (!L) return out;
    const nP = H.cash.length / nS;
    const name = (g) => `group:${tables.states.rows[Math.floor(g / nP)]?.id}:${L.profIds[g % nP]}`;
    for (let g = 0; g < H.cash.length; g++) {
      if (!(H.heads[g] >= 0)) { out.push(brk(world, name(g), 'heads >= 0', H.heads[g])); break; }
      if (!(H.cash[g] >= -TOL * Math.max(1, Math.abs(H.cash[g])))) { out.push(brk(world, name(g), 'cash >= 0', H.cash[g])); break; }
      if (L.wp[g % nP] && !(H.employed[g] <= L.supply[g] + TOL * Math.max(1, L.supply[g]))) {
        out.push(brk(world, name(g), `employed <= workers ${L.supply[g]}`, H.employed[g])); break;
      }
      let h = 0;
      const o = g * nP;
      for (let q = 0; q < nP; q++) h += L.from[o + q];
      if (!near(h, L.hired[g], 1e-9)) { out.push(brk(world, name(g), `Σ from = hired ${L.hired[g]}`, h)); break; }
    }
    for (const bd of world.buildings) {
      if (bd.plot && Math.abs(bd.cash) > 1e-9) { out.push(brk(world, `building:${bd.id}`, 'plot cash 0 after settle', bd.cash)); break; }
    }
    return out;
  },
};

export const employmentCheck = {
  id: 'employment',
  begin() { return null; },
  end(world, tables) {
    const out = [];
    const H = world.households, L = world.labour, nS = world.dims.nStates;
    if (!L || !L.p10 || !H.onPlot) return out;
    const LP = labourParams(tables), nP = LP.nP;
    const b = (holder, expected, actual) => out.push(brk(world, holder, expected, actual, 'employment'));
    const D = new Float64Array(nS * nP);
    for (const bd of world.buildings) {
      if (bd.plot || !Array.isArray(bd.emp)) continue;
      const lines = linesOf(tables, LP, bd), cap = bd.capStaff ?? bd.capacity;
      for (let l = 0; l < bd.emp.length; l++) {
        const E = bd.emp[l], full = (lines[l]?.perCap ?? 0) * Math.max(0, cap);
        if (!(E >= -TOL) || !(E <= full + TOL * Math.max(1, full))) { b(`building:${bd.id}`, `0 <= E[${l}] <= full ${full}`, E); return out; }
        if (lines[l]) D[bd.state * nP + lines[l].p] += E;
      }
      if (bd.floorWk != null && !(bd.wage >= bd.floorWk - 1e-12)) { b(`building:${bd.id}`, `bw >= floor ${bd.floorWk}`, bd.wage); return out; }
    }
    for (let s = 0; s < nS; s++) {
      for (let p = 0; p < nP; p++) {
        const g = s * nP + p, gid = `group:${tables.states.rows[s].id}:${LP.ids[p]}`;
        let room = LP.WP[p] || p === LP.co ? workers(world, LP, s, p) : 0;
        for (const q of LP.donors[p]) if (LP.WP[q]) room += workers(world, LP, s, q);
        if (!(D[g] <= room + TOL * Math.max(1, room))) { b(gid, `Σ staff <= own + donor workers ${room}`, D[g]); return out; }
        if (!(H.onPlot[g] >= -TOL)) { b(gid, 'onPlot >= 0', H.onPlot[g]); return out; }
        if (LP.WP[p]) {
          const W = workers(world, LP, s, p), x = H.employed[g] + H.onPlot[g];
          if (!(x <= W + TOL * Math.max(1, W))) { b(gid, `employed + onPlot <= workers ${W}`, x); return out; }
        }
        if (!(H.wl[g] >= 0 && H.wl[g] <= P10.WL_MAX)) { b(gid, 'wl in 0..99', H.wl[g]); return out; }
      }
      if (LP.co >= 0) {
        const sh = plotShares(world, tables, LP, s, L.coOwnS?.[s] ?? 0);
        let t = 0, any = false;
        for (let p = 0; p < nP; p++) { t += sh[p]; if (sh[p] > 0) any = true; }
        if (any && Math.abs(t - 1) > 1e-9) { b(`state:${tables.states.rows[s].id}`, 'plot shares sum to 1', t); return out; }
      }
    }
    if ((L.wk?.overCap ?? 0) > 0) b('buildings', 'cash <= reserve cap + loan service after settle', L.wk.overCap);
    if ((L.wk?.splitErr ?? 0) >= 1e-9) b('buildings', 'dividend split error < 1e-9', L.wk.splitErr);
    return out;
  },
};

export const LABOUR_CHECKS = Object.freeze([labourGroupsCheck, employmentCheck]);
