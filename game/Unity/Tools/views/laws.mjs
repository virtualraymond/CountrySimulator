// Projected only while the Laws screen is open. Use the same gates and odds as startCampaign.
import { society } from './society-ui.mjs';
import { lawEffects, effectCount } from './laweffects.js';
import { seatsOf } from './seats.js';
import { LAW_COLUMNS } from './law-columns.js';
import { answerDetail } from '../worker/detail.js';
import { legitimacyLevel, legitimacyBreakdown, blocMask } from '../core/politics/elections.js';
import * as people from '../core/people.js';
import { G, NLG, L, CAMPAIGN, IMPOSE } from '../core/politics/consts.js';
import { lawInfo, lawRow, retryWeek, campaignOpen, movementRequired } from '../core/politics/laws.js';
import { odds, weeklyCost, stanceGains } from '../core/politics/campaigns.js';
import { stance } from '../core/politics/groups.js';
import { gather } from '../core/politics/inputs.js';
import { imposeOf, interference, canEnact } from '../core/politics/imposition.js';
import { knows } from '../core/research/gates.js';

export function laws(sim, n) {
  const { world: w, tables: t } = sim, p = w.politics, info = lawInfo(t);
  if (!p || !info) return null;
  const ctx = { world: w, tables: t }, campaign = p.campaign[n], foreign = interference(w, n);
  const cost = weeklyCost(w, gather(ctx), n);
  const name = (table, id) => table?.rows[table.index.get(id)]?.name ?? id;
  const law = (lg, step) => info.rows[lawRow(info, lg, step)];
  const current = lg => p.law[n * NLG + lg];
  const groupName = g => name(t.interest_groups, G[g]);
  function outlook(lg, step, active = null) {
    const { pass, adv, stall, debate, win, S, W, interval, st } = odds(w, t, n, lg, step, active);
    return { pass, adv, stall, debate, win, S, weeks: W, interval,
      support: G.flatMap((_, g) => st[g] > 0 ? [groupName(g)] : []),
      opposition: G.flatMap((_, g) => st[g] < 0 ? [groupName(g)] : []) };
  }
  function blockers(lg, step, row) {
    const reasons = [];
    if (campaign) reasons.push('Finish or abandon the current enactment first.');
    if (foreign === 'start') reasons.push('Respond to the foreign demand before proposing another law.');
    const wait = retryWeek(w, t, n, lg, step) - w.week;
    if (wait > 0) reasons.push('Retry in ' + wait + ' weeks.');
    const gate = campaignOpen(ctx, people, n, lg, step);
    if (!gate.ok) {
      const needs = (row.needs ?? []).filter(id => t.techs?.index.has(id) && !knows(w,t,n,id));
      if (needs.length) reasons.push('Research ' + needs.map(id => name(t.techs,id)).join(', ') + '.');
      if (lg === L.INTERNAL_SECURITY && step === 3 && w.nations.press[n] < 2)
        reasons.push('Adopt Right of Assembly or Protected Speech.');
      else if (gate.code === 'movement_required')
        reasons.push('Below 25 legitimacy, an active movement must support this law.');
      else if (gate.code === 'bloc_schools') reasons.push('Your Trade League requires schools.');
      else if (!needs.length) reasons.push('This law is currently unavailable.');
    }
    return reasons;
  }
  const groups = info.rowOf.flatMap((rows, lg) => {
    if (!rows.length) return [];
    const now = current(lg), first = info.rows[rows[0]];
    const steps = rows.map((i, k) => {
      const row = info.rows[i], active = k === now;
      const running = campaign?.lg === lg && campaign.target === k;
      const effects=lawEffects(row);
      const votes=active ? null : stanceGains(w,t,n,lg,k);
      const sides=G.flatMap((id,g)=>p.cabinet[n]&(1<<g)
        ? [{id,stance:votes?.[g]??row.stances?.[id]??0,voice:p.clout[n*G.length+g]}] : [])
        .sort((a,b)=>b.voice-a.voice||Math.abs(b.stance)-Math.abs(a.stance));
      return { id: row.id, name: row.name, active, running, effects, stances:row.stances??{}, votes:votes?Array.from(votes):null,
        needsTech:(row.needs??[]).some(id=>t.techs?.index.has(id)&&!knows(w,t,n,id))||(lg===L.INTERNAL_SECURITY&&k===3&&w.nations.press[n]<2),
        effectCount:effectCount(effects), sides,
        blocked: active || running ? [] : blockers(lg, k, row),
        forecast: active || running ? null : outlook(lg, k) };
    });
    return [{ id: first.group, name: first.groupName ?? first.group, current: law(lg,now)?.name, steps }];
  });
  const government=society(sim,n,'interests').society;
  if(government){
    for(const [g,group] of government.groups.entries()){
      group.bloc=blocMask(p,n,g);
      group.rank=p.rank?.[n*G.length+g];
      group.moodCode=p.mood[n*G.length+g];
      group.story=t.interest_groups.rows[t.interest_groups.index.get(group.id)]?.story;
      group.blocked=!!(group.bloc & ~p.cabinet[n] & p.insurrection?.[n]);
      group.momentum=p.momentum?.[n*G.length+g];
    }
    for(const option of [government.current,...government.options]){
      const {level,total,head,power,votes,allowed,bonus,gain,next,conflicts,entities}=legitimacyBreakdown(p,n,option.mask);
      option.detail={level,total,head,power,votes,allowed,bonus,gain,next,conflicts,entities};
    }
  }
  const seats=seatsOf((government?.groups??[]).map(g=>({...g,voice:g.clout})));
  const allegiance=society(sim,n,'radicals').society;
  // Match Chrome membersOf: share is the profession’s lean, heads are thousands.
  if(government&&allegiance?.professions){
    for(const [g,group] of government.groups.entries()){
      const row=t.interest_groups.rows[t.interest_groups.index.get(group.id)];
      group.members=allegiance.professions.flatMap(({id,name,people})=>{
        const i=t.professions.index.get(id);
        const lean=p.lean?.[(n*t.professions.rows.length+i)*G.length+g]??row.leanings?.[id];
        return lean>.05?[{id,name,lean,people:people*lean/100}]:[];
      }).sort((a,b)=>b.people-a.people||b.lean-a.lean);
    }
  }
  // Institution readers may initialise their own storage. Keep that work off the live world.
  const copy={...w};
  for(const key of ['schools','health','workplace','socsec','security'])copy[key]=structuredClone(w[key]);
  const detail=(what,args)=>answerDetail({sim:{...sim,world:copy},me:n},{what,args});
  for(const group of groups) for(const [step,row] of group.steps.entries()) {
    if(!row.active) row.preview=detail("lawpreview",{group:group.id,step});
  }
  const services=Object.fromEntries(['bureaucracy','police','home_affairs','schools','health','workplace','socialSecurity']
    .map(key=>[key,detail(key)]));
  const result = { cost, legitimacy:p.legitimacy?.[n], groups, columns:LAW_COLUMNS, seats, government, allegiance,
    services, movements:detail('movements'), ruler:p.rulers?.[n], head:p.headGroup?.[n],
    governance:p.governance?.[n], franchise:current(L.FRANCHISE), campaigning:p.campaigning?.[n],
    confidence:p.confidence?.[n], levels:[0,25,50,75,90].map(legitimacyLevel) };
  if (campaign) {
    const c = campaign, proposal = typeof c.lg === 'number' ? law(c.lg, c.target)?.name : c.lg.slice(4) + ' tax';
    const forecast = outlook(c.lg, c.target, c);
    const opponents = [];
    const { st } = odds(w,t,n,c.lg,c.target,c);
    for (let g = 0; g < G.length; g++) {
      if (!(st[g] < 0)) continue;
      let promise = null, best = 0;
      // The largest stance improvement outside the law being debated, in table order.
      for (let lg = 0; lg < NLG; lg++) {
        if (lg === c.lg || !info.rowOf[lg].length) continue;
        const base = stance(w, t, n, g, lawRow(info,lg,current(lg)));
        for (const row of info.rowOf[lg]) {
          const gain = stance(w,t,n,g,row) - base;
          if (gain > best) { best = gain; promise = info.ids[row]; }
        }
      }
      opponents.push({ id:G[g], name:groupName(g), promise, patron:c.patron.includes(g),
        conceded:c.conceded.includes(g) });
    }
    result.campaign = { name:proposal, forecast, opponents, canCancel:foreign !== 'cancel',
      phase:c.phase ?? 0, phases:CAMPAIGN.PHASES, setbacks:c.setbacks ?? 0, limit:CAMPAIGN.SETBACKS,
      checks:c.checks ?? 0, next:c.next ?? forecast.interval, last:c.last, spent:c.spent ?? 0,
      stalled:!!c.stalled, cooldown:CAMPAIGN.COOLDOWN,
      needsMovement:!c.imposed && movementRequired(w,t,n,c.lg,c.target), modifiers:c.mods ?? [],
      conceded:!!c.conceded.length, promiseWeeks:CAMPAIGN.PROMISE_WEEKS,
      patronCost:CAMPAIGN.PATRON_MULT * CAMPAIGN.COST * p.weekOutput[n] * p.campaignCostMult[n],
      reform:CAMPAIGN.PATRON_REF, reformWeeks:CAMPAIGN.PATRON_WEEKS,
      unrest:current(L.PRESS) === 2 ? CAMPAIGN.PATRON_UNREST : 0 };
  }
  const x = imposeOf(w,n);
  if (x?.stage === 'open') {
    result.demand = { from:t.nations.rows[x.leader].name, law:law(x.lg,x.step).name,
      block:canEnact(ctx,x), bonus:IMPOSE.SUCCESS, done:IMPOSE.DONE_REL,
      relations:IMPOSE.LATER_REL, cohesion:IMPOSE.LATER_COH, enacted:!!x.enacted };
  }
  return result;
}
