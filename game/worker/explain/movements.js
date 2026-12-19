// Explain entries and the screen's data for political movements and Authority (core/politics/movements.js, authority.js).
//   movsupport:<n>:<type>   Support: popular share x 0.5 + political strength x 0.5 (the lines add up)
//   movactivism:<n>:<type>  Activism target: law stances, enactments, radical / loyalist supporters, type factors (+ the clamp)
//   authority:<n>           Authority capacity: base + law adds + multiplier; usage by action; free
// movementsView(env) is the detail 'movements' answer the Movements tab reads (the player's own nation).

import { line, info, ledger, idx } from './lines.js';
import { NG, NLG, L, LG_IDS } from '../../core/politics/consts.js';
import { lawInfo } from '../../core/politics/laws.js';
import { movTable, movementsOf, movementById, statusOf, wantedLaws, actionCheck, MOV, PRESS_FACTOR } from '../../core/politics/movements.js';
import { authorityOf, AUTHORITY_COST } from '../../core/politics/authority.js';
import { organising, CW } from '../../core/politics/revolution.js';

const PCT = (x) => `${Math.round(x * 1000) / 10}%`;
const nid = (t, n) => t.nations.rows[n].id;
const igName = (t, g) => t.interest_groups?.rows?.[g]?.name ?? String(g);
const needPol = (w) => { if (!w.politics) throw new Error('explain: politics (P5) is off in this game'); };

/** factorLabel(tables, factor) -> the words of one Activism target line. */
function factorLabel(t, f) {
  const info_ = lawInfo(t), name = (id) => { const i = info_.ids.indexOf(id); return i >= 0 ? info_.rows[i].name : id; };
  if (f.startsWith('law:')) return `Law in force: ${name(f.slice(4))} (stance x ${MOV.ACTIVE_STANCE})`;
  if (f.startsWith('enacting:')) return `Being enacted: ${name(f.slice(9))} (change in stance x ${MOV.ENACTED_STANCE})`;
  if (f.startsWith('enacted:')) return `Enacted in the last year: ${name(f.slice(8))} (change in stance x ${MOV.ENACTED_STANCE})`;
  if (f === 'radical_supporters') return 'Radicals among its supporters';
  if (f === 'loyalist_supporters') return 'Loyalists among its supporters';
  if (f === 'home_affairs') return 'Home Affairs';
  if (f === 'turmoil') return 'National turmoil x 0.5';
  return f;
}
const iconOf = (f) => (f.startsWith('law') || f.startsWith('enact') ? 'scales' : f.includes('radical') ? 'unrest' : f.includes('loyal') ? 'people' : 'info');

function movsupport(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = idx(t, 'nations', args[0]);
  needPol(w);
  const m = movementsOf(w, n).find((x) => x.typeId === args[1]);
  if (!m) return { id, title: 'Support', icon: 'people', unit: 'pct', value: null, sum: false, lines: [], hint: 'No such movement.', links: [] };
  const name = movTable(t).rows[m.type].name;
  const parts = [line('popular', `Popular support: ${PCT(m.popular)} of the people x ${MOV.POPULAR}`, 'people', MOV.POPULAR * m.popular),
    line('strength', `Political strength: ${PCT(m.strength)} of the nation's weight x ${MOV.STRENGTH}`, 'ig', MOV.STRENGTH * m.strength)];
  const lines = ledger(m.support, parts, { key: 'other', label: 'Rounding', icon: 'info' });
  return { id, title: `Support: ${name}`, icon: 'people', unit: 'pct', value: m.support, sum: true, lines,
    hint: `Victoria 3 splits support into popular, military and wealth thirds; there is no army here, so popular and political strength share it. A movement forms at ${PCT(MOV.MIN_CREATE)} and is kept above ${PCT(MOV.MIN_MAINTAIN)}.`,
    links: [`movactivism:${nid(t, n)}:${m.typeId}`] };
}

function movactivism(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = idx(t, 'nations', args[0]);
  needPol(w);
  const m = movementsOf(w, n).find((x) => x.typeId === args[1]);
  if (!m) return { id, title: 'Activism', icon: 'unrest', unit: 'pct', value: null, sum: false, lines: [], hint: 'No such movement.', links: [] };
  const name = movTable(t).rows[m.type].name;
  const parts = (m.targetLines ?? []).map((l, i) => line(`t${i}`, factorLabel(t, l.factor), iconOf(l.factor), l.value));
  const lines = ledger(m.target ?? 0, parts, { key: 'clamp', label: 'Rounding', labelNeg: 'Held between 0% and 100%', icon: 'lock' });
  lines.push(info('now', `Activism now (moves ${PCT(MOV.WEEKLY)} a week towards the target)`, 'timer', m.activism, { unit: 'pct' }));
  return { id, title: `Activism target: ${name}`, icon: 'unrest', unit: 'pct', value: m.target ?? 0, sum: true, lines,
    hint: `From ${PCT(MOV.AGITATING)} it weighs on law enactments; above ${PCT(MOV.RADICALS_FROM)} it radicalises its supporters every month; above ${PCT(MOV.MILITANT)} it can organise a revolution.`,
    links: [`movsupport:${nid(t, n)}:${m.typeId}`] };
}

const AUTH_LABEL = { base: 'Base authority', monarchy: 'Monarchy', presidential_republic: 'Presidential Republic', parliamentary_republic: 'Parliamentary Republic', none: 'No government', distribution_of_power: 'Distribution of Power law', free_speech: 'Free Speech law', economic_system: 'Command Economy (+25%)' };
function authority(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = idx(t, 'nations', args[0]);
  needPol(w);
  const a = authorityOf(w, t, n);
  const parts = a.lines.map((l) => line(l.factor, AUTH_LABEL[l.factor] ?? l.factor, l.factor === 'economic_system' ? 'scales' : 'crown', l.value));
  const lines = ledger(a.capacity, parts, { key: 'other', label: 'Rounding', icon: 'info' });
  for (const u of a.usageLines) {
    const [kind, ty] = u.factor.split(':');
    lines.push(info(`use_${u.factor}`, `${kind === 'bolster' ? 'Bolstering' : 'Suppressing'} the ${movTable(t).rows.find((r) => r.id === ty)?.name ?? ty}`, 'lock', u.value, { unit: 'qty' }));
  }
  lines.push(info('free', 'Free to spend', 'check', a.free, { unit: 'qty' }));
  return { id, title: 'Authority', icon: 'crown', unit: 'qty', value: a.capacity, sum: true, lines,
    hint: `Each bolster or suppress holds ${AUTHORITY_COST} Authority while it lasts. A law that cuts capacity below what is held ends the newest actions.`, links: [] };
}

export const EXPLAIN = { movsupport, movactivism, authority };

const WHY = { authority: (a) => `Needs ${AUTHORITY_COST} Authority free; ${Math.max(0, Math.round(a.free))} is`, free_speech: () => 'Protected Speech: governments may neither bolster nor suppress', busy: () => 'Already being bolstered or suppressed', not_found: () => 'No such movement' };

/** movementsView(env) -> the Movements tab's data for the player's nation. */
export function movementsView(env) {
  const w = env.sim.world, t = env.sim.tables, n = env.me ?? 0, P = w.politics;
  if (!P || !t.movements?.rows?.length) return null;
  const T = movTable(t), a = authorityOf(w, t, n), pressStep = P.law[n * NLG + L.PRESS], R = organising(w, n);
  const names = (list) => list.map((g) => igName(t, g));
  const label = (x) => ({ lg: x.lg, step: x.step, name: x.name, stance: x.stance });
  const list = movementsOf(w, n).map((m) => {
    const row = T.rows[m.type], acts = {};
    for (const kind of ['bolster', 'suppress']) { const c = actionCheck(w, t, n, m, kind); acts[kind] = { ok: !c, why: c ? (WHY[c] ?? (() => c))(a) : null }; }
    acts.cancel = { ok: !actionCheck(w, t, n, m, 'cancel') };
    const wl = wantedLaws(t, m.type, 3);
    return { id: m.id, typeId: m.typeId, name: row.name, status: statusOf(m), action: m.action?.kind ?? null,
      support: m.support, supportPrev: m.prevSupport ?? m.support, popular: m.popular, strength: m.strength,
      activism: m.activism, activismPrev: m.prevActivism ?? m.activism, target: m.target ?? 0, targetPrev: m.prevTarget ?? m.target ?? 0,
      supports: names(m.supports ?? []), influences: names(m.influences ?? []),
      wants: { approve: wl.approve.map(label), disapprove: wl.disapprove.map(label) },
      actions: acts, revolution: R && R.id === m.id ? { progress: R.progress, activism: m.activism } : null,
      explain: { support: `movsupport:${nid(t, n)}:${m.typeId}`, activism: `movactivism:${nid(t, n)}:${m.typeId}` } };
  }).sort((x, y) => y.support - x.support || x.id - y.id);
  return { nation: nid(t, n), authority: { capacity: a.capacity, usage: a.usage, free: a.free, cost: AUTHORITY_COST, explain: `authority:${nid(t, n)}` },
    press: { step: pressStep, factor: PRESS_FACTOR[pressStep] ?? 0, available: (PRESS_FACTOR[pressStep] ?? 0) > 0 },
    marks: [MOV.AGITATING, MOV.RADICALS_FROM, MOV.MILITANT], movements: list, civilWar: { start: CW.MIN_PROGRESSION, checkpointWeeks: CW.CHECK_WEEKS } };
}
