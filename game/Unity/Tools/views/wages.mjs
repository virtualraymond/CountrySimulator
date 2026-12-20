import { labourParams } from '../core/labour/params.js';
import { recipeOf } from '../core/production.js';
import { HOLDER } from '../core/money.js';

// Called after payWages. Unlike payments, the prevailing wage includes striking
// employers. Keep the original building and recipe order for the weighted sums.
export function wageInputs({ world: w, tables, scratch }) {
  const lp = labourParams(tables), { nP, sv, svCap, ha, co, generic } = lp;
  const nS = w.dims.nStates, h = w.households, l = w.labour;
  const pop = w.pop?.on && w.pop.n?.length === 3 * h.heads.length ? w.pop.n : null;
  const ages = !pop && h.startAges;
  const emp = scratch.emp;
  const need = emp?.nB === w.buildings.length && emp.J.length === h.cash.length ? emp.svNeed : null;
  // Three parameter doubles, professions, up to nine doubles per state,
  // then private employers (15-byte header and ten bytes per occupied line).
  let buf = Buffer.allocUnsafe(24 + nP * 9 + nS * 72 + w.buildings.length * 36), p = 0;
  if (sv >= 0) {
    p = buf.writeDoubleLE(lp.PW[sv], p);
    p = buf.writeDoubleLE(lp.PART[sv], p);
    p = buf.writeDoubleLE(lp.HPS, p);
  }
  for (let i = 0; i < nP; i++) {
    buf[p++] = lp.WP[i];
    p = buf.writeDoubleLE(lp.LADDER[i], p);
  }
  if (sv >= 0) for (let s = 0; s < nS; s++) {
    const g = s * nP + sv;
    p = buf.writeDoubleLE(l.wage[g], p);
    p = buf.writeDoubleLE(l.wageMonth[g], p);
    p = buf.writeDoubleLE(l.noted[g], p);
    p = buf.writeDoubleLE(need?.[s] ?? 0, p);
    if (svCap >= 0) p = buf.writeDoubleLE(l.wage[s * nP + svCap], p);
    if (pop) p = buf.writeDoubleLE(pop[3 * g + 1], p);
    else {
      p = buf.writeDoubleLE(h.heads[g], p);
      if (ages) for (let a = 0; a < 3; a++) p = buf.writeDoubleLE(ages[3 * g + a], p);
    }
  }
  for (const b of w.buildings) {
    if (b.plot || b.mothballed || b.closed || !(b.capacity > 0) || b.ownerType === HOLDER.TREASURY) continue;
    if (tables.buildings?.rows[tables.buildings.index.get(b.type)]?.public === true) continue;
    const staff = recipeOf(tables, b).staff;
    const end = p + 15 + staff.length * 10;
    if (end > buf.length) {
      const bigger = Buffer.allocUnsafe(Math.max(end, buf.length * 2));
      buf.copy(bigger, 0, 0, p);
      buf = bigger;
    }
    const head = p;
    p = buf.writeInt32LE(b.state, p);
    p = buf.writeDoubleLE(b.wage, p);
    buf[p++] = co >= 0 && b.ownerGroup === co ? 1 : 0;
    p += 2;
    let count = 0;
    for (let i = 0; i < staff.length; i++) {
      if (!(b.emp[i] > 0)) continue;
      p = buf.writeInt16LE(staff[i].prof, p);
      p = buf.writeDoubleLE(b.emp[i], p);
      count++;
    }
    if (count) buf.writeUInt16LE(count, head + 13);
    else p = head;
  }
  return { nS, nP, sv, svCap, ha, co, generic, population: pop ? 1 : ages ? 2 : 0,
    data: buf.toString('base64', 0, p) };
}

// Install private means first. Each reason observes this state's new servant
// wage, its old noted wage and all later states' previous servant wages.
export function applyWages(ctx, result) {
  const { world: w, tables } = ctx, l = w.labour, lp = labourParams(tables);
  const buf = Buffer.from(result.data, 'base64');
  let p = 0;
  const count = buf.readInt32LE(p); p += 4;
  for (let i = 0; i < count; i++) {
    const g = buf.readInt32LE(p); p += 4;
    l.wage[g] = buf.readDoubleLE(p); p += 8;
  }
  if (lp.sv >= 0) for (let s = 0; s < w.dims.nStates; s++) {
    const g = s * lp.nP + lp.sv;
    const wage = buf.readDoubleLE(p); p += 8;
    l.wage[g] = wage;
    const change = buf.readInt8(p++);
    if (!change) continue;
    const openings = buf.readDoubleLE(p); p += 8;
    const jobseekers = buf.readDoubleLE(p); p += 8;
    ctx.reason({ kind: 'wage', actor: { type: 'state', id: tables.states.rows[s].id },
      act: change > 0 ? 'rise' : 'fall', target: { type: 'profession', id: lp.ids[lp.sv] },
      amount: wage, because: [{ factor: 'openings', value: openings }, { factor: 'jobseekers', value: jobseekers }] });
    l.noted[g] = wage;
  }
  if (p !== buf.length) throw Error('Wage result size mismatch');
}
