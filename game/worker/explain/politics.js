// Explain entries: politics and diplomacy (P5-politics; specs/P9-screens.md s.5.2 last row: voice, mood, wants,
// campaign, unrest, lawstep, relations, pull). Read-only: numbers from world.politics / world.diplo and exported helpers
// (politics inputs.gather, unrest.targetParts / breadFlags / nationUnrest, campaigns.odds / weeklyCost, groups.stance,
// diplomacy.tradeShare / liveEmbargo). Internal names clout / approval show as Voice / Mood.
//
//   voice:<n>:<g>      Voice share: exact ledger by state (Σ_s weightS[s,g] ÷ Σ_s,g weightS = clout)
//   mood:<n>:<g>       approval −20..+20: exact ledger of its nine parts (politics.parts) + the clamp; the mood word
//   wants:<n>:<g>      the group's top demand and its stances
//   campaign:<n>       progress of the running campaign with its odds (s.6.1)
//   enactsuccess:<n>   Success at the next checkpoint (pass + advance) by supporting group; enactstall:<n> Stall by opposing group
//   unrest:<s|n>       unrest 0..100: target terms Wg + J + B + A + S, law multiplier, gap still closing (s.7)
//   lawstep:<n>:<lg>   the step in force: since, lock, window, every group's stance on it
//   relations:<a>:<b>  −100..+100: target terms (s.10.1) + the gap still closing (1% a week)
//   pull:<a>:<b>       leverage of the Power Bloc a leads over b (generation lines, resistance, advantage)

import { line, info, ledger, idx } from './lines.js';
import { G, NG, NLG, LG_IDS, PARTS, APPROVAL, CLOUT, DIPLO, UNREST, CAMPAIGN, clamp } from '../../core/politics/consts.js';
import { gather } from '../../core/politics/inputs.js';
import { nationUnrest, SRC_R, SRC_L, turmoilLevel } from '../../core/politics/unrest.js';
import { odds, weeklyCost } from '../../core/politics/campaigns.js';
import { stance } from '../../core/politics/groups.js';
import { lawInfo, lawRow, lawGroupOf } from '../../core/politics/laws.js';
import { blocLed, genParts, leverageState, advantage } from '../../core/politics/blocs.js';
import { goodwillOf, tradeShare, liveEmbargo, relTargetOf } from '../../core/politics/diplomacy.js';
import { EXPLAIN as MOVEMENT_EXPLAIN } from './movements.js';

const PART_LABEL = { law: 'Laws in force (their stances)', custom: 'Opposition and legitimacy', tax: 'Taxes', budget: 'Spending against need',
  works: 'Works programme and debt', cond: 'Living conditions (real wages, jobs, grain, profits)', phase: 'The credit cycle',
  memory: 'Remembered favours and grievances', orbit: 'In a Power Bloc',
  turmoil: 'Loyalists against radicals among their people (7.5 × the difference)' };
const PART_ICON = { law: 'scales', custom: 'calendar', tax: 'tax', budget: 'coin', works: 'shovel-rail', cond: 'basket', phase: 'gauge',
  memory: 'scroll', orbit: 'diplomacy', turmoil: 'unrest' };
const MOOD_WORD = { 1: 'Happy', 0: 'Neutral', [-1]: 'Unhappy', [-2]: 'Angry' };

const needPol = (w) => { if (!w.politics) throw new Error('explain: politics (P5) is off in this game'); };
const nationOf = (t, x) => idx(t, 'nations', x);
const nid = (t, n) => t.nations.rows[n].id;
const sid = (t, s) => t.states.rows[s].id;
const sname = (t, s) => t.states.rows[s].name ?? t.states.rows[s].id;   // titles: names (ids stay in links)
const nname = (t, n) => t.nations.rows[n].name ?? t.nations.rows[n].id;
function groupOf(t, x) {
  if (/^\d+$/.test(String(x))) { const g = Number(x); if (g >= 0 && g < NG) return g; }
  const g = G.indexOf(String(x));
  if (g < 0) throw new Error(`explain: unknown interest group "${x}" (${G.join(', ')})`);
  return g;
}
const gName = (t, g) => t.interest_groups?.rows?.find((r) => r.id === G[g])?.name ?? G[g];
const lawName = (info, row) => (row >= 0 ? info.rows[row].name ?? info.ids[row] : '—');

/** voice:n:g -> clout share, ledger by state: weightS[s,g] ÷ Σ over n's states and groups (computeClout, s.5.2). */
function voice(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]), g = groupOf(t, args[1]);
  needPol(w);
  const P = w.politics, nS = w.dims.nStates;
  let tot = 0;
  for (let s = 0; s < nS; s++) if (w.states.nation[s] === n) for (let k = 0; k < NG; k++) tot += P.weightS[s * NG + k];
  const parts = [];
  if (tot > 0) for (let s = 0; s < nS; s++) if (w.states.nation[s] === n && P.weightS[s * NG + g] > 0) parts.push(line(`s_${sid(t, s)}`, `Backers in ${sname(t, s)}`, 'state', P.weightS[s * NG + g] / tot));
  const v = P.clout[n * NG + g];
  const lines = ledger(v, parts, { key: 'other', label: tot > 0 ? 'Set by a scenario' : 'No political weight yet: an even share', icon: 'info' });
  const detail = P.cloutDetail?.[n*NG+g];
  const extra = [info('marginal', `Marginalized below 4%, influential again at 5%. Government and party members stay relevant.`, 'warning', CLOUT.MARGINAL, { unit: 'pct' })];
  if (detail) {
    // Political strength uses thousands of people internally. Show whole strength points.
    const points = (key,label,x) => info(key,label,'scales',x*1000,{unit:'score'});
    const effects = Object.entries(detail.effects).sort((a,b)=>Math.abs(b[1])-Math.abs(a[1]));
    const raw = effects.reduce((v,[,x]) => v+x,detail.wealth+detail.election);
    const members = Object.entries(detail.professions).sort((a,b)=>b[1]-a[1]);
    extra.unshift(
      points('wealth','Strength from wealth',detail.wealth),
      points('election','Last election',detail.election),
      ...effects.map(([name,x])=>points('effect_'+name,name,x)),
      ...Object.entries(detail.bonuses).map(([name,x])=>info('bonus_'+name,name+' modifier','laws',x,{unit:'pct'})),
      points('strength','Group strength',raw*detail.modifier),
      points('national','National strength',tot),
      ...members.map(([p,h])=>info('members_'+p,t.professions.rows[t.professions.index.get(p)]?.name ?? p,'ig',h,{unit:'heads'})),
    );
  }
  return { id, title: `Clout: ${gName(t, g)} in ${nname(t, n)}`, icon: 'ig', unit: 'pct', value: v, sum: true, lines: [...lines, ...extra],
    extraInfo: extra.length, cloutPreview: !!detail,
    hint: 'Group strength divided by national strength. Pin for the full count by profession and state.',
    links: [`mood:${nid(t, n)}:${G[g]}`, `wants:${nid(t, n)}:${G[g]}`] };
}

/** mood:n:g -> approval = clamp(Σ ten parts, −20, 20) (s.5.4); mood +1 at ≥ 4, −1 at ≤ −5, −2 at ≤ −8 with voice ≥ 15%. */
function mood(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]), g = groupOf(t, args[1]);
  needPol(w);
  const P = w.politics, k = n * NG + g, A = P.approval[k];
  const parts = PARTS.map((p, i) => line(p, PART_LABEL[p], PART_ICON[p], P.parts[k * PARTS.length + i]));
  const lines = ledger(A, parts, { key: 'clamp', label: 'Kept within −20..+20 (or set by a scenario)', icon: 'lock' });
  const extra = [info('mood', `Approval: ${MOOD_WORD[P.mood[k]] ?? '?'} (happy ≥ ${APPROVAL.PLEASED}, unhappy ≤ −${-APPROVAL.ANGRY}, angry ≤ −${-APPROVAL.DEFIANT})`, 'ig', null, { word: true })];
  return { id, title: `Approval: ${gName(t, g)} in ${nname(t, n)}`, icon: 'ig', unit: 'qty', value: A, sum: true, lines: [...lines, ...extra],
    extraInfo: extra.length, hint: 'Recomputed at month ends.', links: [`voice:${nid(t, n)}:${G[g]}`, `wants:${nid(t, n)}:${G[g]}`] };
}

/** wants:n:g -> top demand (politics.demand) and the group's stance on each law step in force. */
function wants(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]), g = groupOf(t, args[1]);
  needPol(w);
  const P = w.politics, li = lawInfo(t), k = n * NG + g, row = P.demand[k];
  const lines = [info('demand', `Top demand: ${li ? lawName(li, row) : '—'}${row >= 0 ? ` (since wk ${P.demandSince[k]})` : ''}`, 'scroll', null, { word: true })];
  if (li) for (let lg = 0; lg < NLG; lg++) {
    const r = lawRow(li, lg, P.law[n * NLG + lg]), st = stance(w, t, n, g, r);
    if (st !== 0) lines.push(info(`lg_${LG_IDS[lg]}`, `${lawName(li, r)}: ${st > 0 ? 'for' : 'against'}`, st > 0 ? 'up' : 'down', st, { unit: 'qty' }));
  }
  return { id, title: `Wants: ${gName(t, g)} in ${nname(t, n)}`, icon: 'ig', unit: 'word', value: row >= 0 && li ? lawName(li, row) : null, sum: false,
    lines: lines.slice(0, 12), links: [`mood:${nid(t, n)}:${G[g]}`] };
}

/** campaign:n -> progress 0..1 of the running campaign, its odds (s.6.1) and weekly cost (s.6.2). */
function campaign(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  needPol(w);
  const c = w.politics.campaign[n];
  if (!c) return { id, title: `Enactment: ${nname(t, n)}`, icon: 'scales', unit: 'pct', value: null, sum: false, lines: [], hint: 'No enactment is running.', links: [] };
  const o = odds(w, t, n, c.lg, c.target, c);
  const pin = gather({ world: w, tables: t });
  const what = typeof c.lg === 'string' ? `Budget act: ${c.lg.slice(4)} tax` : (() => { const li = lawInfo(t); return li ? lawName(li, lawRow(li, c.lg, c.target)) : String(c.target); })();
  const lines = [info('support', 'Support −1..+1 (clout × stance change of each group)', 'ig', o.S, { unit: 'ratio' }),
    info('phase', `Phase reached (of ${CAMPAIGN.PHASES}; the last one passes the law)`, 'up', c.phase ?? 0, { unit: 'qty' }),
    info('setbacks', `Setbacks (${CAMPAIGN.SETBACKS} fail the enactment)`, 'down', c.setbacks ?? 0, { unit: 'qty' }),
    info('next', 'Paid weeks to the next checkpoint', 'timer', c.next ?? o.interval, { unit: 'weeks' }),
    ...(o.mSpeed ? [info('speed', `Checkpoints ${PCT(Math.abs(o.mSpeed))} ${o.mSpeed > 0 ? 'faster' : 'slower'} (${(o.mods ?? []).filter((m) => m.speed).map((m) => m.name).join(', ')})`, 'timer', o.interval, { unit: 'weeks' })] : []),
    info('pass', 'At a checkpoint: chance the law passes', 'check', o.pass, { unit: 'pct' }),
    info('adv', 'At a checkpoint: chance it advances a phase', 'up', o.adv, { unit: 'pct' }),
    info('stall', 'At a checkpoint: chance of a setback (opposing clout by mood)', 'down', o.stall, { unit: 'pct' }),
    info('debate', 'At a checkpoint: chance nothing changes', 'scales', o.debate, { unit: 'pct' }),
    info('win', 'Chance the law passes in the end', 'check', o.win, { unit: 'pct' }),
    info('W', 'Expected weeks left', 'timer', o.W, { unit: 'weeks' }),
    info('cost', 'Cost a week (0.6% of weekly output)', 'coin', weeklyCost(w, pin, n), { unit: 'money' }),
    info('unpaid', 'Weeks the treasury could not pay', 'warning', c.unpaid ?? 0, { unit: 'weeks' })];
  return { id, title: `Enactment: ${what}`, icon: 'scales', unit: 'pct', value: c.progress, sum: false, lines,
    hint: 'Odds are recomputed every week from clout and moods; a concession halves one opponent\'s setback weight, patronage removes it.',
    links: typeof c.lg === 'number' ? [`lawstep:${nid(t, n)}:${LG_IDS[c.lg]}`] : [] };
}

const PCT = (x) => `${Math.round(x * 1000) / 10}%`;

/** enactsuccess:n -> Success at the next checkpoint (pass + advance, V3 enactment card): the base and each supporting group's clout × stance × mood. */
function enactsuccess(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  needPol(w);
  const c = w.politics.campaign[n];
  if (!c) return { id, title: 'Success chance', icon: 'check', unit: 'pct', value: null, sum: false, lines: [], hint: 'No enactment is running.', links: [] };
  const o = odds(w, t, n, c.lg, c.target, c), P = w.politics, k = 1 + CAMPAIGN.ADVANCE, scale = o.sup > 1 ? 1 / o.sup : 1;
  const parts = [line('base', 'Base chance', 'scales', k * CAMPAIGN.PASS0)];
  for (let g = 0; g < NG; g++) {
    if (!(o.supG[g] > 0)) continue;
    const md = P.mood[n * NG + g];
    parts.push(line(`g_${G[g]}`, `${gName(t, g)}: clout ${PCT(P.clout[n * NG + g])} × stance${md === 1 ? ' (×1.25 from Happy)' : ''}`, 'ig', k * CAMPAIGN.PASS_S * o.supG[g] * scale, { link: `mood:${nid(t, n)}:${G[g]}` }));
  }
  for (const m of o.movP ?? []) parts.push(line(`mv_${m.id}`, `${m.name}: support ${PCT(m.value)} (it backs this law, Activism over 25%)`, 'people', k * CAMPAIGN.PASS_S * m.value * scale));
  for (const [i, m] of (c.mods ?? []).entries()) if (m.success) parts.push(line(`m_${i}`, `From past checkpoints: ${m.name}`, 'scroll', m.success, {}));
  const lines = ledger(o.pass + o.adv, parts, { key: 'rounding', label: 'Rounding', labelNeg: 'Scaled down to leave room for the stall chance', icon: 'down' });
  return { id, title: 'Success chance', icon: 'check', unit: 'pct', value: o.pass + o.adv, sum: true, lines,
    hint: `From supporting Interest Groups. Of this, ${PCT(o.pass)} passes the law at once and ${PCT(o.adv)} advances it a phase.`,
    links: [`enactstall:${nid(t, n)}`, `campaign:${nid(t, n)}`] };
}

/** enactstall:n -> Stall (setback) chance at the next checkpoint: each opposing group's clout × its mood multiplier (V3 IG_NEUTRAL 0.5 / UNHAPPY 1 / ANGRY 1.5). */
function enactstall(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  needPol(w);
  const c = w.politics.campaign[n];
  if (!c) return { id, title: 'Stall chance', icon: 'warning', unit: 'pct', value: null, sum: false, lines: [], hint: 'No enactment is running.', links: [] };
  const o = odds(w, t, n, c.lg, c.target, c), P = w.politics, parts = [];
  for (let g = 0; g < NG; g++) {
    if (o.pat[g]) { parts.push(line(`p_${G[g]}`, `${gName(t, g)}: silenced by patronage`, 'coin', 0)); continue; }
    if (!(o.stallG[g] > 0)) continue;
    const md = P.mood[n * NG + g];
    parts.push(line(`g_${G[g]}`, `${gName(t, g)}: clout ${PCT(P.clout[n * NG + g])} (×${o.stallM[g]} from ${MOOD_WORD[md] ?? 'Neutral'}${o.conc[g] ? ', ×0.5 conceded' : ''})`, 'ig', o.stallG[g], { link: `mood:${nid(t, n)}:${G[g]}` }));
  }
  for (const m of o.movS ?? []) parts.push(line(`mv_${m.id}`, `${m.name}: support ${PCT(m.value)} (it opposes this law, Activism over 25%)`, 'people', m.value));
  const lines = ledger(o.stall, parts, { key: 'rounding', label: 'Rounding', labelNeg: `Capped at ${PCT(CAMPAIGN.STALL_MAX)}`, icon: 'lock' });
  return { id, title: 'Stall chance', icon: 'warning', unit: 'pct', value: o.stall, sum: true, lines,
    hint: `From opposing Interest Groups by approval; marginalized groups do not count. ${CAMPAIGN.SETBACKS} setbacks fail the enactment; a concession halves one group, patronage silences one.`,
    links: [`enactsuccess:${nid(t, n)}`, `campaign:${nid(t, n)}`] };
}

/** unrest:s -> turmoil = the month's radical gains by source + radicals carried; unrest:n -> heads-weighted national mean. */
function unrest(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables;
  needPol(w);
  const P = w.politics, pin = gather({ world: w, tables: t });
  if (t.nations.index.has(args[0])) {
    const n = t.nations.index.get(args[0]), v = nationUnrest(w, pin, n);
    const lines = [];
    for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === n) lines.push(info(`s_${sid(t, s)}`, sname(t, s), 'state', P.unrest[s], { unit: 'qty', link: `unrest:${sid(t, s)}` }));
    return { id, title: `Radicals in ${nname(t, n)}`, icon: 'unrest', unit: 'qty', value: v, sum: false, lines: lines.slice(0, 12),
      hint: 'Radicals as a share of your people: each state\'s radical share weighted by its people. A state is in turmoil from ' + UNREST.CROSS[0] + '%.', links: [] };
  }
  const s = idx(t, 'states', args[0]);
  const gR = (k) => P.gainR?.[s * SRC_R.length + SRC_R.indexOf(k)] ?? 0, gL = (k) => P.gainL?.[s * SRC_L.length + SRC_L.indexOf(k)] ?? 0;
  const parts = [line('sol_fall', 'Living standard fell', 'coin', gR('sol_fall')), line('below_expected', 'Living standard below what people expect', 'basket', gR('below_expected')),
    line('hunger', 'Hunger (too few fed)', 'grain', gR('hunger')), line('fired', 'People who lost their jobs', 'worker', gR('fired')),
    line('events', 'Events (petitions, bank failures, patronage, …)', 'scroll', gR('events')),
    line('legitimacy','Low legitimacy','crown',gR('legitimacy')),
    line('movements','Political movements','ig',gR('movements')),
    line('moves','Living standard fell after moving','worker',gR('moves')),
    line('revolution','Revolution','unrest',gR('revolution')),
    line('cooled', 'Radicals calmed (living standard rose, good news)', 'coin', gR('cooled')), line('diluted', 'Migration and deaths', 'worker', gR('diluted'))];
  const lines = ledger(P.unrest[s], parts.filter((x) => x.value !== 0), { key: 'carried', label: 'Radicals carried from earlier months', icon: 'timer' });
  const lvl = turmoilLevel(P.unrest[s]);
  const extra = [info('loyal', 'Loyalists in the state', 'ig', P.loyal?.[s] ?? 0, { unit: 'qty' }),
    info('neutral', 'Neither radical nor loyal', 'ig', Math.max(0, 100 - P.unrest[s] - (P.loyal?.[s] ?? 0)), { unit: 'qty' }),
    info('loy_gain', 'Loyalists won this month: living standard rose', 'coin', gL('sol_rise'), { unit: 'qty' }),
    ...[['legitimacy','Government legitimacy'],['movements','Political movements'],['moves','Better living after moving'],['diluted','Migration and deaths']]
      .map(([k,label]) => info('loy_'+k,label+' (loyalists)','crown',gL(k),{unit:'qty'})),
    info('loy_event', 'Loyalists won this month: events', 'scroll', gL('events'), { unit: 'qty' }),
    info('loy_turned', 'Loyalists turned neutral this month (radical push)', 'unrest', gL('turned'), { unit: 'qty' }),
    info('fx_tax', 'Tax take (waste ' + Math.round(100 * (1 - (P.turmoilTax?.[s] ?? 1))) + '%)', 'tax', P.turmoilTax?.[s] ?? 1, { unit: 'pct' }),
    info('fx_build', 'Construction speed', 'shovel-rail', P.buildMult?.[s] ?? 1, { unit: 'pct' }),
    info('fx_pull', 'Pull on migrants', 'migration', P.pullMult?.[s] ?? 1, { unit: 'pct' })];
  return { id, title: `Turmoil in ${sname(t, s)}`, icon: 'unrest', unit: 'qty', value: P.unrest[s], sum: true, lines: [...lines, ...extra],
    extraInfo: extra.length, spark: { field: 'unrest', axis: 'S', index: s },
    hint: `Turmoil is the share of radicals (${['calm', 'from 25: taxes, building and migration suffer', 'from 50: worse; revolution brews', 'from 75: severe; the state may break away'][lvl]}). Strikes at 25 (15 with unhappy Trade Unions).`,
    links: [`jobless:${sid(t, s)}`, `fed:${sid(t, s)}`] };
}

/** lawstep:n:lg -> the step in force with its dates and every group's stance on it (with its voice). */
function lawstep(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, n = nationOf(t, args[0]);
  needPol(w);
  const lg = lawGroupOf(/^\d+$/.test(String(args[1])) ? Number(args[1]) : args[1]);
  if (lg < 0) throw new Error(`explain lawstep: unknown law group "${args[1]}"`);
  const P = w.politics, li = lawInfo(t), k = n * NLG + lg, step = P.law[k], row = li ? lawRow(li, lg, step) : -1;
  const lines = [info('since', 'In force since week', 'calendar', P.since[k], { unit: 'qty' })];
  if (P.window[k] > w.week) lines.push(info('window', 'Window open (enactments take half the time) until week', 'timer', P.window[k], { unit: 'qty' }));
  if (row >= 0) for (let g = 0; g < NG; g++) {
    const st = stance(w, t, n, g, row);
    lines.push(info(`g_${G[g]}`, `${gName(t, g)} (clout ${Math.round(100 * P.clout[n * NG + g])}%): ${st > 0 ? 'for' : st < 0 ? 'against' : 'indifferent'}`,
      st > 0 ? 'up' : st < 0 ? 'down' : 'info', st, { unit: 'qty', link: `mood:${nid(t, n)}:${G[g]}` }));
  }
  return { id, title: `Law in force: ${li ? lawName(li, row) : `${LG_IDS[lg]} step ${step}`}`, icon: 'scales', unit: 'word',
    value: li ? lawName(li, row) : step, sum: false, lines: lines.slice(0, 12), hint: 'Stances −2..+2 feed each group\'s approval (the law part).',
    links: [`campaign:${nid(t, n)}`] };
}

/** relations:a:b -> rel = target (sum of the s.10.1 terms, clamped) + the gap still closing (1% a week). */
function relations(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, a = nationOf(t, args[0]), b = nationOf(t, args[1]);
  if (!w.diplo) throw new Error('explain: diplomacy (P5) is off in this game');
  if (a === b) throw new Error('explain relations: the same nation twice');
  const D = w.diplo, nN = w.dims.nNations, i = a * nN + b, week = w.week;
  const parts = [line('trade', 'Trade between them (12 months)', 'trade',
    Math.min(DIPLO.TRADE_CAP, DIPLO.TRADE_MULT * (tradeShare(w, a, b) + tradeShare(w, b, a)) / 2))];
  parts.push(line('agree', 'Agreement', 'scroll', DIPLO.AGREE[D.agree[i]] ?? 0));
  const al = Math.max(D.ally[i], D.ally[b * nN + a]);
  parts.push(line('ally', 'Guarantee or alliance', 'shield', al === 2 ? DIPLO.ALLIANCE : al === 1 ? DIPLO.GUARANTEE : 0));
  parts.push(line('war', 'Tariff war', 'barred-gate', D.wars.some((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a)) ? DIPLO.WAR : 0));
  parts.push(line('embargo', 'Embargo', 'barred-gate', liveEmbargo(w, a, b) ? DIPLO.EMBARGO : 0));
  parts.push(line('goodwill', 'Improve relations (embassies, kept)', 'diplomacy', goodwillOf(w, a, b)));
  parts.push(line('hegemon', 'Both wary of the leading power', 'crown', D.hegemon >= 0 && a !== D.hegemon && b !== D.hegemon ? DIPLO.HEGEMON : 0));
  parts.push(line('commission', 'Debt commission', 'scroll',
    D.commissions.some((c) => c.until > week && ((c.debtor === a && c.creditor === b) || (c.debtor === b && c.creditor === a))) ? DIPLO.COMMISSION : 0));
  let mem = 0;
  for (const m of D.memory) if ((m.a === a && m.b === b) || (m.a === b && m.b === a)) { const age = week - m.start; if (age < m.fade) mem += m.value * (1 - age / m.fade); }
  parts.push(line('memory', 'Remembered (defaults, forgiveness, war rounds)', 'scroll', mem));
  let raw = 0; for (const p of parts) raw += p.sign * p.value;
  const target = relTargetOf(w, t, a, b);
  parts.push(line('border', 'Shared border, capital controls and the ±100 limit', 'state', target - raw));
  const lines = ledger(D.rel[i], parts.filter((p) => p.value !== 0 || p.key === 'border'), { key: 'gap', label: 'Gap still closing (1% a week, at month ends)', icon: 'timer' });
  const extra = [info('target', 'Where relations are heading (target now)', 'diplomacy', target, { unit: 'qty' }), info('target_month', 'Target set at the last month end', 'calendar', D.relTarget[i], { unit: 'qty' })];
  return { id, title: `Relations: ${nname(t, a)} and ${nname(t, b)}`, icon: 'diplomacy', unit: 'qty', value: D.rel[i], sum: true,
    lines: [...lines, ...extra], extraInfo: extra.length, hint: 'Targets are recomputed at month ends.', links: [`pull:${nid(t, b)}:${nid(t, a)}`, `pull:${nid(t, a)}:${nid(t, b)}`] };
}

/**
 * pull:a:b -> the leverage of the Power Bloc a leads over b (0-1,000): its generation lines (V3 power_bloc_leverage_gain) x the cohesion level, set against
 * b's own resistance and the other blocs, and the advantage over the strongest rival. Value = the leverage now.
 */
function pull(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, a = nationOf(t, args[0]), b = nationOf(t, args[1]);
  if (!w.diplo?.blocs) throw new Error('explain: diplomacy (P5) is off in this game');
  const D = w.diplo, nN = w.dims.nNations, bloc = blocLed(D, a);
  const v = D.leverage[a * nN + b];
  if (!bloc) return { id, title: `Leverage of ${nname(t, a)} over ${nname(t, b)}`, icon: 'diplomacy', unit: 'qty', value: 0, sum: false,
    lines: [info('none', `${nname(t, a)} leads no Power Bloc`, 'crown', null, { word: true })], hint: 'Leverage belongs to the bloc a Trade League leader runs.', links: [`relations:${nid(t, a)}:${nid(t, b)}`] };
  const g = genParts(w, t, bloc, b), st = leverageState(w, t), bi = D.blocs.indexOf(bloc);
  const lines = g ? [info('base', 'Every bloc over every nation', 'diplomacy', g.base, { unit: 'qty' }),
    info('member', `${nname(t, b)} is a member`, 'flag', g.member, { unit: 'qty' }),
    info('dep', `Dependence on ${nname(t, a)} (${Math.round(g.depValue * 10) / 10} of 5: share of its buildings the leader's owners hold + share of its imports bought from it) x 200`, 'trade', g.dep, { unit: 'qty' }),
    info('border', 'Borders the leader', 'map', g.border, { unit: 'qty' }),
    info('agreement', 'Has a trade agreement with the leader', 'scroll', g.agreement, { unit: 'qty' }),
    info('mult', `Cohesion level multiplier (cohesion ${Math.round(bloc.cohesion)})`, 'scales', g.mult, { unit: 'qty' }),
    info('gen', 'Generation', 'trend', g.total, { unit: 'qty' })] : [];
  lines.push(info('res', `${nname(t, b)}'s own resistance (25 + 25 a million people)`, 'people', st.res[b], { unit: 'qty' }),
    info('target', 'Leverage it drifts toward (of 1,000)', 'trend', st.target(bi, b), { unit: 'qty' }),
    info('adv', 'Advantage over the strongest of its own share and other blocs (an invite needs 200)', 'scales', advantage(w, t, a, b, st), { unit: 'qty' }));
  return { id, title: `Leverage of ${nname(t, a)} over ${nname(t, b)}`, icon: 'diplomacy', unit: 'qty', value: v, sum: false, lines,
    hint: 'Leverage drifts 2% of the gap a week toward 1,000 x generation / (own resistance + every bloc\'s generation); set at month ends.',
    links: [`relations:${nid(t, a)}:${nid(t, b)}`] };
}

export const EXPLAIN = { voice, mood, wants, campaign, enactsuccess, enactstall, unrest, lawstep, relations, pull, ...MOVEMENT_EXPLAIN };
