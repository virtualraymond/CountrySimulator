// Famine triage (workflow audit, 17 Dec 2026): for each of the player's starving states, WHY it starves, HOW BIG the gap is in
// units the player acts in, and the ONE order that fixes that cause. Read-only on the world.
//
//   famineTriage(env) -> [{ state, name, hungry, short, fed, share, good, goodName, cause: 'supply'|'afford'|'plots', text,
//                           best: { kind: 'export_ban'|'guarantee'|'build'|'works'|'laws', state, good, type?, size?, label, note? }, also: [best...] }]
//   env = { sim, me }; sorted by hungry (thousands of people) descending; player's states only.
//
// A state is listed when its famine share (people.famine) is >= 5% or its fed share is under 80%.
//   hungry = Σ professions heads × (1 − foodFill)                         (thousands of people)
//   short  = Σ heads × staple per head a week (subsistence basket, groupQ) × (1 − foodFill)   (goods a week)
// Cause, first match wins:
//   supply (A): markets.hhFill[state, staple] < 0.95 (households could not buy what they wanted)
//     best: Ban export if the staple leaves the nation from the state (trade routes, flow > 0, not blocked);
//           else the Freight bottleneck's Build for this state; else Guarantee supply, with Build K as the second option.
//   afford (B): on sale, and the hungry are mostly wage professions
//     best: Ban export (lowers the local price), else the works programme (jobless share over the works line), else Laws.
//   plots (C): the hungry are mostly on their own plots. best: Guarantee supply, then Build K.
// K = ceil(short ÷ one level's output). Built where there is room: the state itself, else the player's state with room that investors rate best.
import { labourParams, stapleGood } from '../core/labour/params.js';
import { groupQ } from '../core/households.js';
import * as people from '../core/people.js';
import { baseOf } from '../core/state.js';
import { recipeOf } from '../core/production.js';
import { orderRoom } from '../core/fiscal/statebuild.js';
import { isRegionEnd } from '../core/trade/traders.js';
import { FISCAL } from '../core/fiscal/consts.js';
import { buildPlan } from './build-plan.js';
import { overlay } from './overlays.js';

export const FILL_ON_SALE = 0.95, FAMINE_SHARE = 0.05, FED_LOW = 0.8;
const pct = (x) => `${Math.round(100 * x)}%`;
const num = (x) => (x >= 100 ? Math.round(x) : Math.round(x * 10) / 10);

/** stapleBuilding(t, g) -> the building type whose default recipe makes the staple (the staple as its first output first). */
function stapleBuilding(t, g) {
  let any = null;
  for (const row of t.buildings?.rows ?? []) {
    const outs = recipeOf(t, { type: row.id }).outputs;
    if (outs[0]?.item.kind === 'good' && outs[0].item.idx === g && outs[0].perCap > 0) return row.id;
    if (!any && outs.some((o) => o.item.kind === 'good' && o.item.idx === g && o.perCap > 0)) any = row.id;
  }
  return any;
}

/** perLevel(w, t, s, type, g) -> the staple one level of `type` makes a week in state s (a building there, else the type's default method). */
function perLevel(w, t, s, type, g) {
  const nG = w.dims.nGoods, mod = w.mods?.output?.[s * nG + g] ?? 1;
  const of = (b) => recipeOf(t, b).outputs.find((o) => o.item.kind === 'good' && o.item.idx === g)?.perCap ?? 0;
  let best = 0;
  for (const b of w.buildings) if (b.state === s && b.type === type && !b.closed) best = Math.max(best, of(b));
  if (!(best > 0)) best = of({ type });
  return best * (mod > 0 ? mod : 1);
}

export function famineTriage(env) {
  const { sim, me } = env, w = sim.world, t = sim.tables;
  if (!Number.isInteger(me) || me < 0 || !w.households?.heads) return [];
  const LP = labourParams(t), g = stapleGood(t, LP), nS = w.dims.nStates, nG = w.dims.nGoods, nP = LP.nP, H = w.households;
  if (g < 0 || !(LP.needs.staple >= 0)) return [];
  const goodRow = t.goods.rows[g], gName = goodRow.name ?? goodRow.id;
  const nid = t.nations.rows[me]?.id;
  const wp = w.labour?.wp, famine = w.pop?.on ? w.pop.famine : null;
  const nameOf = (s) => t.states.rows[s].name ?? t.states.rows[s].id;
  const ctx = { world: w, tables: t };
  const guaranteed = (s) => (w.trade?.overrides ?? []).some((o) => o.kind === 'guarantee' && o.nation === nid && o.state === t.states.rows[s].id && o.good === goodRow.id);
  const routes = w.trade?.routes ?? [];
  const leaves = (s) => {   // staple a week that leaves the nation from s (what an export ban stops)
    let q = 0;
    for (const r of routes) {
      if (r.src !== s || r.good !== g || !(r.flow > 0) || r.blocked) continue;
      if (isRegionEnd(r.dst) || w.states.nation[r.dst] !== me) q += r.flow;
    }
    return q;
  };
  const stapleType = stapleBuilding(t, g), typeRow = stapleType ? t.buildings.rows[t.buildings.index.get(stapleType)] : null;
  const typeName = typeRow?.name ?? stapleType;
  const plans = new Map();
  const planOf = (type) => { if (!plans.has(type)) plans.set(type, buildPlan({ sim, me }, type, { size: 1 })); return plans.get(type); };
  let bn = null;
  const bottleneckOf = (s) => { bn ??= overlay(env, 'bottlenecks'); return (bn.states?.[s]?.needs ?? []).find((n) => n.levels > 0 && n.mine !== false) ?? null; };

  /** buildBest(s, K) -> the Build order: in s if it has room, else the player's state with room (best investor return first). */
  const buildFor = (s, K, type = stapleType, nameOfType = typeName) => {
    if (!type) return null;
    const plan = planOf(type), sid = t.states.rows[s].id;
    const open = plan.states.filter((x) => x.reason == null).map((x) => ({ x, i: t.states.index.get(x.state) }))
      .map((o) => ({ ...o, room: Math.floor(orderRoom(ctx, o.i, type) + 1e-9) })).filter((o) => o.room >= 1);
    if (!open.length) return null;
    const inv = new Map((plan.investors?.states ?? []).map((x) => [x.state, x.ret]));
    const own = open.find((o) => o.i === s);
    const pick = own ?? open.sort((a, b) => (inv.get(b.x.state) ?? -Infinity) - (inv.get(a.x.state) ?? -Infinity) || b.room - a.room)[0];
    const size = Math.max(1, Math.min(K, pick.room));
    const where = nameOf(pick.i);
    return { kind: 'build', state: pick.x.state, good: goodRow.id, type, size,
      label: `Build ${size} ${nameOfType} in ${where}`,
      note: own ? null : `${nameOf(s)} has no room: build in ${where}`, short: size < K ? K - size : 0 };
  };

  const out = [];
  for (let s = 0; s < nS; s++) {
    if (w.states.nation[s] !== me) continue;
    let heads = 0, hungry = 0, short = 0, wageHungry = 0, plotHungry = 0, fam = 0, worst = -1, worstH = 0;
    for (let p = 0; p < nP; p++) {
      const k = s * nP + p, h = H.heads[k];
      if (!(h > 0)) continue;
      heads += h;
      if (famine?.[k]) fam += h;
      const miss = h * (1 - H.foodFill[k]);
      if (!(miss > 0)) continue;
      hungry += miss;
      short += miss * groupQ(w, LP, s, p, 0).q[LP.needs.staple * 4];
      if (wp?.[p]) { wageHungry += miss; if (miss > worstH) { worstH = miss; worst = p; } } else plotHungry += miss;
    }
    if (!(heads > 0)) continue;
    const share = fam / heads, fed = people.fedState(w, s, 1);
    if (!(share >= FAMINE_SHARE || fed < FED_LOW)) continue;
    const fill = w.markets.hhFill[s * nG + g], sid = t.states.rows[s].id, name = nameOf(s);
    const K = Math.max(1, Math.ceil(short / Math.max(1e-9, perLevel(w, t, s, stapleType, g)) - 1e-9));
    const kBuild = () => (stapleType && short > 0 ? buildFor(s, K) : null);
    const ban = (q) => ({ kind: 'export_ban', state: sid, good: goodRow.id, size: q, label: `Ban ${gName} export from ${name} (${num(q)} a week leaves)` });
    const guar = () => (guaranteed(s) ? null : { kind: 'guarantee', state: sid, good: goodRow.id, label: `Guarantee ${gName} supply in ${name}` });
    const out_ = leaves(s);
    let cause, text, cand = [];
    if (fill < FILL_ON_SALE) {
      cause = 'supply'; text = `only ${pct(Math.max(0, fill))} of the ${gName} wanted is on sale`;
      const bo = bottleneckOf(s);
      cand = [out_ >= 0.5 ? ban(out_) : null,
        bo ? { kind: 'build', state: bo.state, good: goodRow.id, type: bo.build, size: bo.levels, label: `Build ${bo.levels} ${bo.buildName} in ${bo.name}`, note: `freight turns ${num(bo.goods)} goods a week away` } : null,
        guar(), kBuild()];
    } else if (wageHungry >= plotHungry && worst >= 0) {
      const pr = t.professions?.rows?.[worst], px = w.markets.price[s * nG + g], base = baseOf(w, t, s, g);
      cause = 'afford';
      text = `${pr?.name ?? pr?.id ?? 'wage earners'} can't afford it (price ${num(base > 0 ? px / base : 1)}× base, real wage ${pct(Math.min(1, H.level[s * nP + worst]))})`;
      const un = (H.jobless?.[s] ?? 0) / Math.max(1e-9, H.labour?.[s] ?? 0);
      const worksOn = !!w.fiscal?.works?.[me];
      cand = [out_ >= 0.5 ? ban(out_) : null,
        un > FISCAL.WORKS_ON && !worksOn ? { kind: 'works', state: sid, good: null, label: 'Start the works programme', note: `${pct(un)} of workers have no job` } : null,
        { kind: 'laws', state: sid, good: null, label: 'Open Laws (wages)' }];
    } else {
      cause = 'plots'; text = 'own plots fell short';
      cand = [guar(), kBuild()];
    }
    cand = cand.filter(Boolean);
    if (!cand.length) cand = [{ kind: 'laws', state: sid, good: null, label: 'Open Laws' }];
    out.push({ state: sid, name, hungry, short, fed, share, good: goodRow.id, goodName: gName, cause, text, best: cand[0], also: cand.slice(1) });
  }
  return out.sort((a, b) => b.hungry - a.hungry);
}
