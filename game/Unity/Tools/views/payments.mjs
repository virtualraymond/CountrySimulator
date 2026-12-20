import { HOOKS, INCOME } from '../core/hooks.js';
import { labourParams } from '../core/labour/params.js';
import { payToGroup, scratchOf } from '../core/labour/market.js';
import { recipeOf, stopped } from '../core/production.js';
import { HOLDER, pay } from '../core/money.js';

// Stage 2g. Send filled staff lines and nonzero donor shares only. The player
// needs cash for potential servant employers, including their wages this week.
export function paymentInputs({ world: w, tables, scratch }) {
  const lp = labourParams(tables), { nP, sv, ha, co, generic } = lp;
  const { buildings, labour: l, households: h, dims: { nStates: nS } } = w;
  const emp = scratch.emp;
  const e = emp?.nB === buildings.length && emp.J.length === h.cash.length ? emp : null;
  let lines = 0;
  for (const b of buildings) lines += b.emp?.length ?? 0;
  const buf = Buffer.allocUnsafe(nP * 8 + nS * (24 + nP * (27 + nP * 10)) + buildings.length * 19 + lines * 10);
  let p = 0;
  for (const lad of lp.LADDER) p = buf.writeDoubleLE(lad, p);
  for (let s = 0; s < nS; s++) {
    if (sv >= 0) {
      p = buf.writeDoubleLE(l.wage[s * nP + sv], p);
      p = buf.writeDoubleLE(e?.svNeed[s] ?? 0, p);
      p = buf.writeDoubleLE(e?.svGot[s] ?? 0, p);
    }
    for (let j = 0; j < nP; j++) {
      const g = s * nP + j;
      if (sv >= 0) {
        const want = h.svcWant[g];
        buf[p++] = want > 0 ? 1 : 0;
        if (want > 0) {
          p = buf.writeDoubleLE(want, p);
          p = buf.writeDoubleLE(h.cash[g], p);
        }
      }
      const start = p;
      p += 2;
      let count = 0;
      if (l.hired[g] > 0) {
        for (let q = 0; q < nP; q++) {
          const from = l.from[g * nP + q];
          if (!(from > 0)) continue;
          if (!count) p = buf.writeDoubleLE(l.hired[g], p);
          p = buf.writeUInt16LE(q, p);
          p = buf.writeDoubleLE(from, p);
          count++;
        }
      }
      buf.writeUInt16LE(count, start);
    }
  }
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (b.plot || b.mothballed || b.closed || !(b.capacity > 0) || stopped(w, i)) continue;
    const staff = recipeOf(tables, b).staff;
    const start = p;
    p = buf.writeInt32LE(i, p);
    p = buf.writeInt32LE(b.state, p);
    p = buf.writeDoubleLE(b.wage, p);
    buf[p++] = co >= 0 && b.ownerGroup === co ? 1 : 0;
    p += 2;
    let count = 0;
    for (let k = 0; k < staff.length; k++) {
      if (!(b.emp[k] > 0)) continue;
      p = buf.writeInt16LE(staff[k].prof, p);
      p = buf.writeDoubleLE(b.emp[k], p);
      count++;
    }
    if (count) buf.writeUInt16LE(count, start + 17);
    else p = start;
  }
  return { nP, nS, sv, ha, co, generic, data: buf.toString('base64', 0, p) };
}

// Replay transfers in order using the same money and tax hooks as other stages.
export function applyPayments(ctx, result) {
  const { world: w, tables } = ctx, { nP, sv } = labourParams(tables);
  const { households: h, labour: l } = w, { svcPaid } = scratchOf(ctx);
  const buf = Buffer.from(result.data, 'base64');
  let p = 0;
  const integer = () => { const x = buf.readInt32LE(p); p += 4; return x; };
  const number = () => { const x = buf.readDoubleLE(p); p += 8; return x; };
  for (let i = integer(); i > 0; i--) {
    const b = integer(), bd = w.buildings[b], total = number();
    for (let j = integer(); j > 0; j--) {
      const q = buf.readUInt16LE(p); p += 2;
      payToGroup(w, HOLDER.BUILDING, b, bd.state, q, number());
    }
    bd.acct.wages += total;
    HOOKS.noteIncome(w, INCOME.LOWER, bd.state, total);
  }
  h.svcHired.fill(0);
  svcPaid.fill(0);
  while (p < buf.length) {
    const ge = integer(), s = Math.floor(ge / nP), gsv = s * nP + sv;
    const flags = buf.readUInt8(p++), hired = number();
    if (flags & 1) {
      const cut = number();
      h.employed[gsv] -= cut;
      l.hired[gsv] -= cut;
      l.from[gsv * nP + sv] -= cut;
      h.jobless[s] += cut;
    }
    h.svcHired[ge] = hired;
    if (flags & 2) {
      const amount = number();
      pay(w, HOLDER.HOUSEHOLDS, ge, HOLDER.HOUSEHOLDS, gsv, amount);
      h.incomeAcc[gsv] += amount;
      svcPaid[ge] = amount;
      HOOKS.noteIncome(w, INCOME.LOWER, s, amount);
    }
  }
}
