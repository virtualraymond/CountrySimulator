// Ledger check 'labour-groups' (specs/P4-labour.md s.10, R18; added to the scenario tool's ledger "all"):
// heads >= 0; group cash >= -1e-9; employed <= workers + 1e-9; Σ_q from[s][p][q] = hired_p <= openings_p; plots'
// cash 0 after settle. (Goods: plots use addHeld / takeHeld, so 'goods' and 'stock-owners' cover them.)

import { near } from '../ledger.js';

const TOL = 1e-9;
const brk = (world, holder, expected, actual) => ({ check: 'labour-groups', week: world.week, holder, expected, actual });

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
      const open = L.openUp[g] + L.openProd[g];
      if (!(L.hired[g] <= open + TOL * Math.max(1, open))) { out.push(brk(world, name(g), `hired <= openings ${open}`, L.hired[g])); break; }
    }
    for (const bd of world.buildings) {
      if (bd.plot && Math.abs(bd.cash) > 1e-9) { out.push(brk(world, `building:${bd.id}`, 'plot cash 0 after settle', bd.cash)); break; }
    }
    return out;
  },
};

export const LABOUR_CHECKS = Object.freeze([labourGroupsCheck]);
