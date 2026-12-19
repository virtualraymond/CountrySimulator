// Law-enactment events (Victoria 3 fires one random event at each checkpoint that advances, debates or stalls).
// Data: table enact_events, data/tables/enact_events.json (hand-authored, rows = events; schema in the spec: id, v3, group, when, needs, title, desc, because,
// options[{ text, effects }]). This file loads and validates it, draws an event after a checkpoint, evaluates the
// conditions (with role binding A / B), opens the card and applies the chosen option.
//
// World data (all plain, saved with world.politics): campaign.mods [{ name, success, speed, ev }] (gone when the campaign
// ends), campaign.fired [event ids already fired in this enactment], P.enactFired [{ nation, ev, week }] (the 260-week
// per-nation cooldown), P.orgMult [{ nation, group, mult, until, code }] (group organisation x (1 + sum mult); groups.js).

import { HOLDER } from '../money.js';
import * as people from '../people.js';
import { bookSpend } from '../fiscal/budget.js';
import { LINE } from '../fiscal/consts.js';
import { gather, profInfo, nationJobless } from './inputs.js';
import { registerEvent, openCard } from '../events/cards.js';
import { G, NG, NLG, LG_IDS, CAMPAIGN, CLOUT } from './consts.js';
import { lawInfo, lawRow, addMemory, addUnrest, natLiteracy } from './laws.js';
import { stance } from './groups.js';
import { eventsOff } from '../stages/politics.js';
import { stanceGains, weeklyCost, capitalState, failCampaign } from './campaigns.js';

export const COOLDOWN_WEEKS = 260;                       // V3 normal_modifier_time

const RESULTS = ['advance', 'debate', 'stall'];
const MOODS = { happy: 1, neutral: 0, unhappy: -1, angry: -2 };
const STATS = ['literacy', 'turmoil', 'jobless', 'peasants', 'cities'];
const GROUP_KEYS = ['stance', 'group', 'as', 'mood', 'moodAtMost', 'moodAtLeast', 'ruling', 'cloutAtLeast'];
const WHO_WORDS = ['A', 'B', 'all', 'supporters', 'opponents'];
const PLACEHOLDERS = ['A', 'B', 'law', 'current', 'nation'];

let EVENTS = [];                                         // validated events, in file order
const BY_ID = new Map();

/** enactEvents() -> the loaded events (read-only). */
export const enactEvents = () => EVENTS;

// ---------------------------------------------------------------- validation

const fail = (id, msg) => { throw new Error(`enactevents: ${id}: ${msg}`); };
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);

function checkKeys(id, o, allowed, what) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) fail(id, `unknown ${what} key "${k}"`);
}

function lawIdOk(tables, lawId) { return tables.laws?.index?.has(lawId); }

function validCond(id, cd, tables, top, roles) {
  if (!isObj(cd)) fail(id, 'condition is not an object');
  const keys = Object.keys(cd);
  if ('not' in cd) { checkKeys(id, cd, ['not'], 'condition'); return validCond(id, cd.not, tables, false, roles); }
  if ('any' in cd) {
    checkKeys(id, cd, ['any'], 'condition');
    if (!Array.isArray(cd.any) || !cd.any.length) fail(id, '"any" needs a non-empty list');
    for (const x of cd.any) validCond(id, x, tables, top, roles);
    return;
  }
  if ('stance' in cd || 'group' in cd) {
    checkKeys(id, cd, GROUP_KEYS, 'condition');
    if ('stance' in cd && !['support', 'oppose', 'neutral'].includes(cd.stance)) fail(id, `bad stance "${cd.stance}"`);
    if (!('stance' in cd) && !('group' in cd)) fail(id, 'group condition needs stance or group');
    if ('group' in cd && !G.includes(cd.group)) fail(id, `unknown group "${cd.group}"`);
    if (!('group' in cd) && !('as' in cd) && !top) fail(id, 'nested stance condition needs "as" or "group"');
    for (const k of ['mood', 'moodAtMost', 'moodAtLeast']) if (k in cd && !(cd[k] in MOODS)) fail(id, `bad ${k} "${cd[k]}"`);
    if ('ruling' in cd && typeof cd.ruling !== 'boolean') fail(id, 'ruling must be true or false');
    if ('cloutAtLeast' in cd && !(typeof cd.cloutAtLeast === 'number' && cd.cloutAtLeast >= 0 && cd.cloutAtLeast <= 1)) fail(id, 'bad cloutAtLeast');
    if ('as' in cd) {
      if (!['A', 'B'].includes(cd.as)) fail(id, `bad role "${cd.as}"`);
      if (!top) fail(id, 'a role may only be bound by a top-level condition');
      roles.add(cd.as);
    }
    return;
  }
  const kinds = ['enacting', 'has', 'direction', 'phaseAtLeast', 'setbacksAtLeast', 'stat'].filter((k) => k in cd);
  if (kinds.length !== 1) fail(id, `unknown condition ${JSON.stringify(keys)}`);
  const k = kinds[0];
  if (k === 'enacting' || k === 'has') {
    checkKeys(id, cd, [k], 'condition');
    if (!Array.isArray(cd[k]) || !cd[k].length) fail(id, `"${k}" needs a non-empty list`);
    for (const l of cd[k]) if (!lawIdOk(tables, l)) fail(id, `unknown law step "${l}"`);
  } else if (k === 'direction') {
    checkKeys(id, cd, [k], 'condition');
    if (!['up', 'down'].includes(cd.direction)) fail(id, `bad direction "${cd.direction}"`);
  } else if (k === 'phaseAtLeast' || k === 'setbacksAtLeast') {
    checkKeys(id, cd, [k], 'condition');
    if (!Number.isInteger(cd[k]) || cd[k] < 0) fail(id, `bad ${k}`);
  } else {
    checkKeys(id, cd, ['stat', 'atLeast', 'atMost'], 'condition');
    if (!STATS.includes(cd.stat)) fail(id, `unknown stat "${cd.stat}"`);
    if (!('atLeast' in cd) && !('atMost' in cd)) fail(id, 'stat needs atLeast or atMost');
    for (const x of ['atLeast', 'atMost']) if (x in cd && typeof cd[x] !== 'number') fail(id, `bad ${x}`);
  }
}

function checkText(id, s, what, roles) {
  if (typeof s !== 'string' || !s.trim()) fail(id, `${what} is empty`);
  for (const m of s.matchAll(/\{([^}]*)\}/g)) {
    const k = /^(A|B):[^|{}]+\|[^|{}]+$/.test(m[1]) ? m[1][0] : m[1];     // {A:opposes|oppose}: the verb form for A's name
    if (!PLACEHOLDERS.includes(k)) fail(id, `bad placeholder {${m[1]}} in ${what}`);
    if ((k === 'A' || k === 'B') && !roles.has(k)) fail(id, `{${m[1]}} in ${what} but no condition binds role ${k}`);
  }
  if (/[{}]/.test(s.replace(/\{[^}]*\}/g, ''))) fail(id, `stray brace in ${what}`);
}

function validEffect(id, ef, roles) {
  if (!isObj(ef) || Object.keys(ef).length !== 1) fail(id, 'an effect has exactly one key');
  const [k] = Object.keys(ef), v = ef[k];
  const who = (x) => {
    if (typeof x !== 'string') fail(id, `bad "who" in ${k}`);
    if (!WHO_WORDS.includes(x) && !G.includes(x)) fail(id, `unknown group "${x}" in ${k}`);
    if ((x === 'A' || x === 'B') && !roles.has(x)) fail(id, `${k} targets role ${x}, which no condition binds`);
  };
  const num = (x, n) => { if (typeof x !== 'number' || !Number.isFinite(x)) fail(id, `${k}.${n} must be a number`); };
  const weeks = (x) => { if (!Number.isInteger(x) || x <= 0) fail(id, `${k}.weeks must be a positive whole number`); };
  switch (k) {
    case 'enact':
      if (!isObj(v)) fail(id, 'enact is not an object');
      checkKeys(id, v, ['name', 'success', 'speed'], 'enact');
      if (typeof v.name !== 'string' || !v.name.trim()) fail(id, 'enact needs a name');
      if (!('success' in v) && !('speed' in v)) fail(id, 'enact needs success or speed');
      for (const x of ['success', 'speed']) if (x in v) num(v[x], x);
      break;
    case 'phase': case 'setback':
      if (!Number.isInteger(v) || v === 0) fail(id, `${k} must be a non-zero whole number`);
      break;
    case 'approval':
      if (!isObj(v)) fail(id, 'approval is not an object');
      checkKeys(id, v, ['who', 'value', 'weeks'], k); who(v.who); num(v.value, 'value'); weeks(v.weeks);
      break;
    case 'org':
      if (!isObj(v)) fail(id, 'org is not an object');
      checkKeys(id, v, ['who', 'mult', 'weeks'], k); who(v.who); num(v.mult, 'mult'); weeks(v.weeks);
      break;
    case 'turmoil':
      num(v, 'value'); if (!v) fail(id, 'turmoil must not be 0');
      break;
    case 'pay':
      if (!isObj(v)) fail(id, 'pay is not an object');
      checkKeys(id, v, ['who', 'k'], k); who(v.who); num(v.k, 'k'); if (!(v.k > 0)) fail(id, 'pay.k must be positive');
      break;
    default: fail(id, `unknown effect "${k}"`);
  }
}

/** validateEvents(data, tables) -> the events (frozen), or throws an Error naming the event id. */
export function validateEvents(data, tables) {
  if (!isObj(data) || !Array.isArray(data.events)) throw new Error('enactevents: file needs an "events" list');
  const seen = new Set();
  for (const ev of data.events) {
    const id = isObj(ev) && typeof ev.id === 'string' ? ev.id : '(no id)';
    if (!isObj(ev)) fail(id, 'event is not an object');
    checkKeys(id, ev, ['id', 'v3', 'group', 'when', 'needs', 'title', 'desc', 'because', 'options'], 'event');
    if (!/^EE_[a-z0-9_]+$/.test(id)) fail(id, 'id must be EE_ plus a snake_case slug');
    if (seen.has(id)) fail(id, 'duplicate id');
    seen.add(id);
    if (typeof ev.v3 !== 'string' || !ev.v3) fail(id, 'v3 source missing');
    if (ev.group !== 'any' && !LG_IDS.includes(ev.group)) fail(id, `unknown law group "${ev.group}"`);
    if (!isObj(ev.when)) fail(id, 'when missing');
    checkKeys(id, ev.when, RESULTS, 'when');
    let tot = 0;
    for (const r of RESULTS) {
      const x = ev.when[r] ?? 0;
      if (typeof x !== 'number' || !(x >= 0) || !Number.isFinite(x)) fail(id, `bad weight when.${r}`);
      tot += x;
    }
    if (!(tot > 0)) fail(id, 'no result has a weight above 0');
    if (!Array.isArray(ev.needs)) fail(id, 'needs must be a list (may be empty)');
    const roles = new Set();
    for (const cd of ev.needs) validCond(id, cd, tables, true, roles);
    if (roles.has('B') && !roles.has('A')) fail(id, 'role B without role A');
    checkText(id, ev.title, 'title', roles); checkText(id, ev.desc, 'desc', roles); checkText(id, ev.because, 'because', roles);
    if (!Array.isArray(ev.options) || !ev.options.length) fail(id, 'needs at least one option');
    if (ev.options.length > 6) fail(id, 'at most 6 options');
    for (const o of ev.options) {
      if (!isObj(o)) fail(id, 'option is not an object');
      checkKeys(id, o, ['text', 'effects'], 'option');
      checkText(id, o.text, 'option text', roles);
      if (!Array.isArray(o.effects)) fail(id, 'option.effects must be a list');
      for (const ef of o.effects) validEffect(id, ef, roles);
    }
  }
  return data.events;
}

// ---------------------------------------------------------------- loading and card registration

const letter = (i) => String.fromCharCode(65 + i);

/**
 * setEnactEvents(data, tables) -> count: validate and install the events, and register their card handlers (one per
 * event id, found again after a load). Throws on a bad entry (message names the event id); then nothing is installed.
 */
export function setEnactEvents(data, tables) {
  const evs = validateEvents(data, tables);
  EVENTS = evs;
  BY_ID.clear();
  for (const ev of evs) {
    BY_ID.set(ev.id, ev);
    registerEvent(ev.id, {
      choices: ev.options.map((o, i) => ({ id: letter(i), needs: (ctx, n, card) => optionOpen(ctx, ev, o, card) })),
      apply: (ctx, card, choiceId) => {
        const o = ev.options[choiceId.charCodeAt(0) - 65];
        if (o) applyOption(ctx, ev, o, card);
      },
      stale: (ctx, card) => !sameCampaign(ctx.world.politics.campaign[card.nation], card.unit),
    });
  }
  return evs.length;
}

/**
 * ensureEnactEvents(tables) -> count: install the enact_events table of these tables once (createSim calls it, so the
 * game, scenarios and tests all run the same events). Tables without the table keep what setEnactEvents installed.
 * Throws on a bad row (message names the event id).
 */
let installedFor = null;
export function ensureEnactEvents(tables) {
  if (!tables?.enact_events || installedFor === tables) return EVENTS.length;
  const n = setEnactEvents({ events: tables.enact_events.rows }, tables);
  installedFor = tables;
  return n;
}

// ---------------------------------------------------------------- evaluation

const nameOf = (tables, g) => tables.interest_groups?.rows?.[g]?.name ?? G[g];

function envOf(ctx, n, c, pin) {
  const { world, tables } = ctx, info = lawInfo(tables);
  const rowT = lawRow(info, c.lg, c.target), rowC = lawRow(info, c.lg, world.politics.law[n * NLG + c.lg]);
  return { world, tables, P: world.politics, n, c, pin: pin ?? gather({ world, tables }), info, rowT, rowC };
}

function groupOk(env, g, cd) {
  const { world, tables, P, n, rowT } = env, k = n * NG + g;
  if ('stance' in cd) {
    const s = stance(world, tables, n, g, rowT);
    if (cd.stance === 'support' ? !(s > 0) : cd.stance === 'oppose' ? !(s < 0) : s !== 0) return false;
    if (!('group' in cd) && P.clout[k] < CLOUT.MARGINAL) return false;
  }
  if ('mood' in cd && P.mood[k] !== MOODS[cd.mood]) return false;
  if ('moodAtMost' in cd && !(P.mood[k] <= MOODS[cd.moodAtMost])) return false;
  if ('moodAtLeast' in cd && !(P.mood[k] >= MOODS[cd.moodAtLeast])) return false;
  if ('ruling' in cd && (P.ruling[n] === g) !== cd.ruling) return false;
  if ('cloutAtLeast' in cd && !(P.clout[k] >= cd.cloutAtLeast)) return false;
  return true;
}

function candidates(env, cd) {
  const out = [];
  if ('group' in cd) { const g = G.indexOf(cd.group); if (groupOk(env, g, cd)) out.push(g); }
  else for (let g = 0; g < NG; g++) if (groupOk(env, g, cd)) out.push(g);
  const { P, n } = env;
  return out.sort((a, b) => P.clout[n * NG + b] - P.clout[n * NG + a] || a - b);
}

function statOf(env, stat) {
  const { world, tables, P, n, pin } = env, nS = world.dims.nStates, PI = profInfo(tables), nP = PI.nP;
  if (stat === 'literacy') return natLiteracy(world, tables, people, n);
  if (stat === 'jobless') return nationJobless(pin, world, n);
  let u = 0, h = 0, pe = 0, ci = 0;
  for (let s = 0; s < nS; s++) {
    if (world.states.nation[s] !== n) continue;
    u = Math.max(u, P.unrest?.[s] ?? 0);
    let hs = 0;
    for (let p = 0; p < nP; p++) {
      const x = pin.heads[s * nP + p]; hs += x;
      if (p === PI.cottagers || p === PI.farmhands) pe += x;
    }
    h += hs; ci += hs * (pin.city[s] ?? 0);
  }
  if (stat === 'turmoil') return u;
  if (stat === 'peasants') return h > 0 ? pe / h : 0;
  return h > 0 ? ci / h : 0;                                                  // cities
}

function plain(env, cd, roles) {
  const { world, P, n, c, info, rowT, rowC } = env;
  if ('not' in cd) return !holds(env, cd.not);
  if ('enacting' in cd) return cd.enacting.includes(info.ids[rowT]);
  if ('has' in cd) return cd.has.includes(info.ids[rowC]);
  if ('direction' in cd) { const up = info.rows[rowT].order > info.rows[rowC].order; return cd.direction === 'up' ? up : !up; }
  if ('phaseAtLeast' in cd) return (c.phase ?? 0) >= cd.phaseAtLeast;
  if ('setbacksAtLeast' in cd) return (c.setbacks ?? 0) >= cd.setbacksAtLeast;
  if ('stat' in cd) {
    const x = statOf(env, cd.stat);
    return (!('atLeast' in cd) || x >= cd.atLeast) && (!('atMost' in cd) || x <= cd.atMost);
  }
  void world; void P; void n; void roles;
  return false;
}

/** holds(env, cond) -> bool for a nested condition (no role binding leaks out). */
function holds(env, cd) {
  if ('stance' in cd || 'group' in cd) return candidates(env, cd).length > 0;
  if ('any' in cd) return cd.any.some((x) => holds(env, x));
  return plain(env, cd);
}

function solve(env, needs, i, roles) {
  if (i === needs.length) return roles;
  const cd = needs[i];
  if ('any' in cd) {                                              // the first branch that holds binds its roles
    for (const b of cd.any) { const r = solve(env, [b, ...needs.slice(i + 1)], 0, roles); if (r) return r; }
    return null;
  }
  if ('stance' in cd || 'group' in cd) {
    const bound = Object.values(roles);
    for (const g of candidates(env, cd)) {
      if (cd.as) {
        if (cd.as in roles ? roles[cd.as] !== g : bound.includes(g)) continue;
      }
      const r = solve(env, needs, i + 1, cd.as ? { ...roles, [cd.as]: g } : roles);
      if (r) return r;
    }
    return null;
  }
  return plain(env, cd, roles) ? solve(env, needs, i + 1, roles) : null;
}

/** bindRoles(env, ev) -> { A?, B? } group indices when every need holds, else null. */
export const bindRoles = (env, ev) => solve(env, ev.needs, 0, {});

// ---------------------------------------------------------------- the draw

const sameCampaign = (c, u) => !!c && !!u && c.lg === u.lg && c.target === u.target && c.start === u.start;

/** eligible(ctx, n, c, result, pin) -> [{ ev, roles, w }] events that may fire now (cooldown, group, needs, weight). */
export function eligible(ctx, n, c, result, pin) {
  const { world } = ctx, P = world.politics, out = [];
  if (typeof c.lg !== 'number' || !EVENTS.length) return out;
  P.enactFired = (P.enactFired ?? []).filter((f) => world.week - f.week < COOLDOWN_WEEKS);
  const env = envOf(ctx, n, c, pin);
  for (const ev of EVENTS) {
    const w = ev.when[result] ?? 0;
    if (!(w > 0)) continue;
    if (ev.group !== 'any' && ev.group !== LG_IDS[c.lg]) continue;
    if (c.fired?.includes(ev.id)) continue;
    if (P.enactFired.some((f) => f.nation === n && f.ev === ev.id)) continue;
    const roles = bindRoles(env, ev);
    if (roles) out.push({ ev, roles, w });
  }
  return out;
}

/**
 * drawEnactEvent(ctx, pin, n, c, result, r) -> card | null: after an advance / debate / stall checkpoint pick one
 * eligible event by its weight (r = the politics stream) and open its card (kind 'enactment': outside the yearly cap).
 */
export function drawEnactEvent(ctx, pin, n, c, result, r) {
  if (eventsOff(ctx.world.politics)) return null;            // the political events switch covers these too
  const list = eligible(ctx, n, c, result, pin);
  if (!list.length) return null;
  let tot = 0;
  for (const e of list) tot += e.w;
  let x = r.next() * tot, pick = list[list.length - 1];
  for (const e of list) { if (x < e.w) { pick = e; break; } x -= e.w; }
  const { world } = ctx, P = world.politics;
  (c.fired ??= []).push(pick.ev.id);
  P.enactFired.push({ nation: n, ev: pick.ev.id, week: world.week });
  const unit = { ev: pick.ev.id, roles: { ...pick.roles }, lg: c.lg, target: c.target, start: c.start, result };
  return openCard(ctx, { event: pick.ev.id, nation: n, unit, kind: 'enactment' });
}

// ---------------------------------------------------------------- text

const lawName = (info, row) => info.rows[row]?.name ?? info.ids[row];

const SINGULAR = new Set(['exchange']);                  // group names taking a singular verb ("The Exchange opposes")

/**
 * resolveText(ctx, card, s): {A} {B} group names ("the Exchange" inside a sentence; {A}'s -> "Landowners'" after an s),
 * {A:opposes|oppose} the verb form that agrees with A's name, {law} {current} step names, {nation}.
 */
function resolveText(ctx, card, s) {
  const { world, tables } = ctx, u = card.unit, n = card.nation, info = lawInfo(tables);
  return s.replace(/\{(\w+)(?::([^|}]*)\|([^}]*))?\}('s)?/g, (all, k, one, many, poss, at, str) => {
    if (k === 'A' || k === 'B') {
      const g = u.roles?.[k];
      if (g == null) return '';
      if (one != null) return (SINGULAR.has(G[g]) ? one : many) + (poss ?? '');
      let name = nameOf(tables, g);
      const before = str.slice(0, at);
      if (/^The /.test(name) && /\b(the|a|an)( \w+){0,2} $/i.test(before)) name = name.slice(4);          // "the ruling Exchange"
      else if (/^The /.test(name) && !/(^|[.!?:]\s*|["\u201c]\s*)$/.test(before)) name = 'the' + name.slice(3);
      return poss ? (/s$/.test(name) ? `${name}'` : `${name}'s`) : name;
    }
    if (poss) return resolveText(ctx, card, `{${k}}`) + poss;
    if (k === 'law') return lawName(info, lawRow(info, u.lg, u.target));
    if (k === 'current') return lawName(info, lawRow(info, u.lg, world.politics.law[n * NLG + u.lg]));
    return tables.nations.rows[n]?.name ?? tables.nations.rows[n]?.id ?? '';
  });
}

// ---------------------------------------------------------------- effects

/** whoGroups(ctx, n, c, roles, who) -> group indices an effect's `who` names. */
function whoGroups(ctx, n, c, roles, who) {
  if (who === 'A' || who === 'B') return roles?.[who] != null ? [roles[who]] : [];
  if (who === 'all') return G.map((_, g) => g);
  if (G.includes(who)) return [G.indexOf(who)];
  const { world, tables } = ctx, P = world.politics, st = stanceGains(world, tables, n, c.lg, c.target), out = [];
  for (let g = 0; g < NG; g++) {
    if (P.clout[n * NG + g] < CLOUT.MARGINAL) continue;
    if (who === 'supporters' ? st[g] > 0 : st[g] < 0) out.push(g);
  }
  return out;
}

const payTotal = (ctx, n, pin, effects) => {
  let k = 0;
  for (const ef of effects) if (ef.pay) k += ef.pay.k * (ef.pay.who === 'all' ? NG : 1);
  return k * weeklyCost(ctx.world, pin, n);
};

function optionOpen(ctx, ev, o, card) {
  if (!o.effects.some((e) => e.pay)) return true;
  const { world } = ctx, n = card.nation, c = world.politics.campaign[n];
  if (!sameCampaign(c, card.unit)) return false;
  let k = 0;
  for (const ef of o.effects) if (ef.pay) k += ef.pay.k * whoGroups(ctx, n, c, card.unit.roles, ef.pay.who).length;
  return world.nations.treasury[n] >= k * weeklyCost(world, gather({ world, tables: ctx.tables }), n);
}

/** payGroup(ctx, pin, n, g, amount): the treasury pays amount to group g's households (by lean x heads), through the ledgered hhPayIn. */
function payGroup(ctx, pin, n, g, amount) {
  const { world, tables } = ctx, P = world.politics, PI = profInfo(tables), nP = PI.nP, cap = capitalState(world, tables, n);
  if (!(amount > 0) || cap < 0) return;
  const wt = new Float64Array(nP);
  let tot = 0;
  for (let s = 0; s < world.dims.nStates; s++) {
    if (world.states.nation[s] !== n) continue;
    for (let p = 0; p < nP; p++) wt[p] += pin.heads[s * nP + p] * (P.lean[(n * nP + p) * NG + g] ?? 0) / 100;
  }
  for (let p = 0; p < nP; p++) tot += wt[p];
  let paid = 0;
  if (tot > 0) {
    for (let p = 0; p < nP; p++) if (wt[p] > 0) paid += people.hhPayIn(world, HOLDER.TREASURY, n, cap, amount * wt[p] / tot, { prof: PI.ids[p] });
  } else paid = people.hhPayIn(world, HOLDER.TREASURY, n, cap, amount, 'heads');
  if (world.fiscal) bookSpend(world, n, LINE.POLITICS, paid);
}

function setPhase(c, phase) {
  c.phase = Math.min(CAMPAIGN.PHASES, Math.max(0, phase));
  c.progress = c.phase >= CAMPAIGN.PHASES ? 1 : c.phase / CAMPAIGN.PHASES;
}

/** applyEffects(ctx, n, c, unit, effects, code): carry out an option's effects on the running enactment c. */
export function applyEffects(ctx, n, c, unit, effects, code = 'enact') {
  const { world, tables } = ctx, P = world.politics, week = world.week;
  const alive = () => P.campaign[n] === c;
  let pin = null;
  for (const ef of effects) {
    if (!alive()) return;
    if (ef.enact) {
      const m = { name: ef.enact.name, success: ef.enact.success ?? 0, speed: ef.enact.speed ?? 0, ev: code };
      const i = (c.mods ??= []).findIndex((x) => x.name === m.name);
      if (i >= 0) c.mods[i] = m; else c.mods.push(m);
    } else if (ef.approval) {
      for (const g of whoGroups(ctx, n, c, unit.roles, ef.approval.who)) addMemory(P, n, g, ef.approval.value, ef.approval.weeks, week, code);
    } else if (ef.org) {
      for (const g of whoGroups(ctx, n, c, unit.roles, ef.org.who)) (P.orgMult ??= []).push({ nation: n, group: g, mult: ef.org.mult, until: week + ef.org.weeks, code });
    } else if (ef.turmoil != null) {
      for (let s = 0; s < world.dims.nStates; s++) if (world.states.nation[s] === n) addUnrest(P, s, ef.turmoil);
    } else if (ef.pay) {
      pin ??= gather({ world, tables });
      const each = ef.pay.k * weeklyCost(world, pin, n);
      for (const g of whoGroups(ctx, n, c, unit.roles, ef.pay.who)) payGroup(ctx, pin, n, g, Math.min(each, world.nations.treasury[n]));
    }
  }
  for (const ef of effects) {                                     // the structural effects last (a setback may end the enactment)
    if (!alive()) return;
    if (ef.phase) setPhase(c, (c.phase ?? 0) + ef.phase);
  }
  for (const ef of effects) {
    if (!alive()) return;
    if (ef.setback) {
      c.setbacks = Math.max(0, (c.setbacks ?? 0) + ef.setback);
      if (c.setbacks >= CAMPAIGN.SETBACKS) failCampaign(ctx, n, c, 'setbacks');
    }
  }
}

function applyOption(ctx, ev, o, card) {
  const n = card.nation, c = ctx.world.politics.campaign[n];
  if (!sameCampaign(c, card.unit)) return;
  applyEffects(ctx, n, c, card.unit, o.effects, ev.id);
}

// ---------------------------------------------------------------- card view (snapshot / UI) and AI

const pct = (x) => `${Math.round(Math.abs(x) * 1000) / 10}%`;
const sgn = (x) => (x < 0 ? '−' : '+');
const span = (w) => (w >= 104 ? `${Math.round(w / 52 * 10) / 10 | 0 === w / 52 ? w / 52 : Math.round(w / 52 * 10) / 10} years` : w >= 52 ? '1 year' : `${w} weeks`);

function whoText(ctx, card, who) {
  if (who === 'A' || who === 'B') return nameOf(ctx.tables, card.unit.roles?.[who]);
  if (G.includes(who)) return nameOf(ctx.tables, G.indexOf(who));
  return who === 'all' ? 'Every group' : who === 'supporters' ? 'Supporting groups' : 'Opposing groups';
}

/** effectLines(ctx, card, effects, pin) -> [{ text, tone: 'pos' | 'neg' | 'neutral' }] one per effect, names resolved. */
export function effectLines(ctx, card, effects, pin) {
  const out = [];
  for (const ef of effects) {
    if (ef.enact) {
      const { success: s = 0, speed: v = 0 } = ef.enact;
      if (s) out.push({ text: `Success ${sgn(s)}${pct(s)}`, tone: s > 0 ? 'pos' : 'neg' });
      if (v) out.push({ text: `Checkpoints ${pct(v)} ${v > 0 ? 'faster' : 'slower'}`, tone: v > 0 ? 'pos' : 'neg' });
    } else if (ef.phase) out.push({ text: `${sgn(ef.phase)}${Math.abs(ef.phase)} phase`, tone: ef.phase > 0 ? 'pos' : 'neg' });
    else if (ef.setback) out.push({ text: `${sgn(ef.setback)}${Math.abs(ef.setback)} setback`, tone: ef.setback > 0 ? 'neg' : 'pos' });
    else if (ef.approval) {
      const a = ef.approval;
      out.push({ text: `${whoText(ctx, card, a.who)} approval ${sgn(a.value)}${Math.abs(a.value)} for ${span(a.weeks)}`, tone: a.value > 0 ? 'pos' : 'neg' });
    } else if (ef.org) {
      const a = ef.org;
      out.push({ text: `${whoText(ctx, card, a.who)} organisation ${sgn(a.mult)}${pct(a.mult)} for ${span(a.weeks)}`, tone: 'neutral' });
    } else if (ef.turmoil != null) out.push({ text: `Turmoil ${sgn(ef.turmoil)}${Math.abs(ef.turmoil)}`, tone: ef.turmoil > 0 ? 'neg' : 'pos' });
    else if (ef.pay) {
      let cost = '';
      try { cost = ` (£${Math.round(ef.pay.k * weeklyCost(ctx.world, pin ?? gather({ world: ctx.world, tables: ctx.tables }), card.nation))})`; } catch { /* inputs not ready */ }
      out.push({ text: `Treasury pays ${whoText(ctx, card, ef.pay.who)} ${ef.pay.k} weeks of enactment cost${cost}`, tone: 'neutral' });
    }
  }
  return out;
}

/** enactView(ctx, card) -> { title, desc, because, options: [{ id, text, lines, open }] } (plain data for the card UI) or null. */
export function enactView(ctx, card) {
  const ev = BY_ID.get(card.event);
  if (!ev || !card.unit) return null;
  const pin = gather({ world: ctx.world, tables: ctx.tables });
  return { title: resolveText(ctx, card, ev.title), desc: resolveText(ctx, card, ev.desc), because: resolveText(ctx, card, ev.because),
    options: ev.options.map((o, i) => ({ id: letter(i), text: resolveText(ctx, card, o.text), lines: effectLines(ctx, card, o.effects, pin),
      open: optionOpen(ctx, ev, o, card) })) };
}

/**
 * scoreOptions(ctx, card, odds, outlook) -> [{ id, win, loss, open }]: the chance the law passes after each option
 * (its mods and phase / setback steps applied to the running enactment), and whether it costs the ruling group approval.
 * odds / outlook are passed in (campaigns.js is already imported here, the AI file imports both).
 */
export function scoreOptions(ctx, card, oddsFn, outlookFn) {
  const { world, tables } = ctx, ev = BY_ID.get(card.event), n = card.nation, P = world.politics, c = P.campaign[n];
  if (!ev || !sameCampaign(c, card.unit)) return [];
  return ev.options.map((o, i) => {
    const mods = [...(c.mods ?? [])];
    let dp = 0, ds = 0, loss = false;
    for (const ef of o.effects) {
      if (ef.enact) { const k = mods.findIndex((x) => x.name === ef.enact.name); const m = { name: ef.enact.name, success: ef.enact.success ?? 0, speed: ef.enact.speed ?? 0 }; if (k >= 0) mods[k] = m; else mods.push(m); }
      else if (ef.phase) dp += ef.phase;
      else if (ef.setback) ds += ef.setback;
      else if (ef.approval && ef.approval.value < 0 && P.ruling[n] >= 0 && whoGroups(ctx, n, c, card.unit.roles, ef.approval.who).includes(P.ruling[n])) loss = true;
    }
    const ph = Math.max(0, (c.phase ?? 0) + dp), sb = Math.max(0, (c.setbacks ?? 0) + ds);
    const od = oddsFn(world, tables, n, c.lg, c.target, { ...c, mods });
    const win = ph >= CAMPAIGN.PHASES ? 1 : sb >= CAMPAIGN.SETBACKS ? 0 : outlookFn(od.pass, od.adv, od.stall, ph, sb).win;
    return { id: letter(i), win, loss, open: optionOpen(ctx, ev, o, card) };
  });
}
