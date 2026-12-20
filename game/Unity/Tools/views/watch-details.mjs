import { odds, cabinetVotes } from '../core/politics/campaigns.js';
import { CAMPAIGN, G } from '../core/politics/consts.js';
import { lawInfo, lawRow } from '../core/politics/laws.js';

// Read the same snapshot fields as watch.js. Keep pins and conditions in the player.
export function watchDetails({ world:w, tables:t }, n) {
  const profits = {};
  for (const b of w.buildings) if (w.states.nation[b.state] === n) profits[b.id] = b.acct?.profit ?? null;
  const statePrices = {};
  const goods=t.goods.rows;
  for (let s=0;s<w.states.nation.length;s++) {
    if (w.states.nation[s]!==n) continue;
    statePrices[t.states.rows[s].id]=Object.fromEntries(goods.map(({id},i)=>[id,w.markets.price[s*goods.length+i]]));
  }
  const result = { statePrices, profits, confidence:w.banks?.conf?.[n] ?? null };
  const c = w.politics?.campaign?.[n];
  if (!c) return result;

  const info = lawInfo(t);
  const step = info && typeof c.lg === 'number' ? info.rows[lawRow(info,c.lg,c.target)] : null;
  const { pass, adv, debate, stall, win, interval } = odds(w,t,n,c.lg,c.target,c);
  const votes = cabinetVotes(w,t,n,c.lg,c.target);
  result.enactment = {
    name:step?.name ?? String(c.lg).slice(4)+' tax', group:step?.group, law:step?.id,
    phase:c.phase ?? 0, phases:CAMPAIGN.PHASES, setbacks:c.setbacks ?? 0, max:CAMPAIGN.SETBACKS,
    pass, adv, debate, stall, win, success:pass+adv, next:c.next ?? interval, interval,
    halted:!!c.stalled, mods:c.mods ?? [],
    open:G.filter((_,i)=>votes[i]<0 && !c.conceded.includes(i) && !c.patron.includes(i)).length
  };
  return result;
}
