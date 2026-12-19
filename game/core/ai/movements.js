// Movements desk (AI): bolster and suppress political movements with Authority (politics/movements.js, authority.js).
// Monthly, through the same commands as the player (movement_suppress / movement_bolster / movement_cancel_action), checked
// with the handlers' own rule first so the AI raises no 'command-rejected'. One new action per run.
//   1. Cancel a suppression that has done its work (Activism < 0.25: AGITATING threshold).
//   2. Suppress the movement with the highest Activism (>= 0.5, obstinate) whose stances oppose the ruling group's wants most.
//   3. Else bolster a quiet movement (Activism < 0.5) that agrees with the ruling group.
// Conflict between a movement and the ruling group: per law group, what the rulers lose if the movement's favourite step is
// enacted x what the movement loses if the rulers' favourite stays (both >= 0, summed). Agreement is the same sum of gains.

import { NLG } from '../politics/consts.js';
import { lawInfo, lawRow } from '../politics/laws.js';
import { stance } from '../politics/groups.js';
import { movementsOf, stanceOf, actionCheck, MOV } from '../politics/movements.js';
import { authorityOf } from '../politics/authority.js';
import { aiReason } from './reasons.js';
import { issue, nid } from './util.js';

/** favourite(tables, f) -> the step of law group lg that maximises f(step) (ties: lower step); null when f is 0 everywhere. */
function favourite(info, lg, f) {
  let best = null, bv = 0;
  for (let st = 0; st < info.nSteps[lg]; st++) { const v = f(st); if (v > bv + 1e-12) { bv = v; best = st; } }
  return best;
}

/** relation(world, tables, n, m, g) -> { conflict, agree }: the movement against interest group g (the ruling group) over every law group. */
export function relation(world, tables, n, m, g) {
  const info = lawInfo(tables);
  let conflict = 0, agree = 0;
  for (let lg = 0; lg < NLG; lg++) {
    const fm = favourite(info, lg, (st) => stanceOf(tables, m.type, lg, st));
    if (fm === null) continue;
    const sg = (st) => stance(world, tables, n, g, lawRow(info, lg, st));
    const fr = favourite(info, lg, (st) => sg(st) + 3) ?? fm;                      // rulers' favourite (stances run -2..+2: shifted to stay positive)
    const rulersLose = Math.max(0, sg(fr) - sg(fm)), moveLose = Math.max(0, stanceOf(tables, m.type, lg, fm) - stanceOf(tables, m.type, lg, fr));
    conflict += rulersLose * moveLose;
    agree += Math.max(0, sg(fm)) * Math.max(0, stanceOf(tables, m.type, lg, fm));
  }
  return { conflict, agree };
}

/** cost(ctx, n) -> work units of a run. */
export const cost = () => 1;

/** run(ctx, n) -> work units used. */
export function run(ctx, n) {
  const { world, tables } = ctx, P = world.politics;
  if (!P?.mov) return 1;
  const ms = movementsOf(world, n), g = P.ruling[n];
  if (!ms.length) return 1;
  const who = { type: 'nation', id: nid(tables, n) };
  const done = ms.find((m) => m.action?.kind === 'suppress' && m.activism < MOV.AGITATING);
  if (done && issue(ctx, n, 'movement_cancel_action', { movement: done.id })) {
    aiReason(ctx, n, 'movements', 'cancel_suppress', { target: { type: 'movement', id: done.typeId }, because: [{ factor: 'activism', value: done.activism }] });
    return 1;
  }
  if (g < 0 || authorityOf(world, tables, n).free < 200) return 1;
  const rel = new Map(ms.map((m) => [m.id, relation(world, tables, n, m, g)]));
  const sup = ms.filter((m) => !m.action && m.activism >= MOV.RADICALS_FROM && rel.get(m.id).conflict > 0 && !actionCheck(world, tables, n, m, 'suppress'))
    .sort((a, b) => b.activism - a.activism || rel.get(b.id).conflict - rel.get(a.id).conflict || a.id - b.id)[0];
  if (sup && issue(ctx, n, 'movement_suppress', { movement: sup.id })) {
    aiReason(ctx, n, 'movements', 'suppress', { target: { type: 'movement', id: sup.typeId }, amount: sup.activism,
      because: [{ factor: 'activism', value: sup.activism }, { factor: 'conflict', value: rel.get(sup.id).conflict }, { factor: 'support', value: sup.support }] });
    return 1;
  }
  const bol = ms.filter((m) => !m.action && m.activism < MOV.RADICALS_FROM && rel.get(m.id).agree > 0 && !actionCheck(world, tables, n, m, 'bolster'))
    .sort((a, b) => rel.get(b.id).agree - rel.get(a.id).agree || a.id - b.id)[0];
  if (bol && issue(ctx, n, 'movement_bolster', { movement: bol.id })) {
    aiReason(ctx, n, 'movements', 'bolster', { target: { type: 'movement', id: bol.typeId }, amount: bol.support,
      because: [{ factor: 'agreement', value: rel.get(bol.id).agree }, { factor: 'support', value: bol.support }] });
  }
  return 1;
}
