// Projected only while the Laws screen is open. Use the same gates and odds as startCampaign.
import * as people from '../core/people.js';
import { G, NLG, L, CAMPAIGN, IMPOSE } from '../core/politics/consts.js';
import { lawInfo, lawRow, retryWeek, campaignOpen, movementRequired } from '../core/politics/laws.js';
import { odds, weeklyCost } from '../core/politics/campaigns.js';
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
    const { pass, adv, stall, debate, win, W, interval, st } = odds(w, t, n, lg, step, active);
    return { pass, adv, stall, debate, win, weeks: W, interval,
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
      return { id: row.id, name: row.name, active, running,
        blocked: active || running ? [] : blockers(lg, k, row),
        forecast: active || running ? null : outlook(lg, k) };
    });
    return [{ id: first.group, name: first.groupName ?? first.group, current: law(lg,now)?.name, steps }];
  });
  const result = { cost, legitimacy: p.legitimacy?.[n], groups };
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
