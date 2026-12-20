import { kHeads, qtyText, fmtOf, money } from '../ui/kit/fmt.js';
import { alertInfo, names, recoveryText, TITLES, rowKey, leverTitle } from '../ui/screens/alerts.js';
import { famineTriage } from '../worker/famine.js';

// Format copies only. Standing emergencies are not new history records.
const recovery = new WeakMap();
export function presentAlerts(sim,n,v) {
  const N = names(sim.tables,v.nation);
  function decorate(a) {
    const info = alertInfo(a,N);
    return {...a,info:{...info,key:rowKey(a),title:TITLES[a.kind]?.replace(/[{}]/g,'')}};
  }
  v.alerts = v.alerts.map(decorate);
  const w = sim.world;
  if (!w.pop?.famState?.some((flag,i)=>flag && w.states.nation[i]===n)) return;
  const memo = recovery.get(sim) ?? new Map();
  recovery.set(sim,memo);
  const week = w.week;
  for (const old of memo.keys()) if (old < week-4) memo.delete(old);
  const current = new Map();
  memo.set(week,current);
  const action = b => b && {...b,tip:leverTitle(b)};
  v.standingFamine = famineTriage({sim,me:n}).filter(x=>x.famine).map(x=>{
    current.set(x.state,x.fed);
    const fedThen = memo.get(week-4)?.get(x.state) ?? x.fedThen;
    return decorate({kind:'famine',state:x.state,week,starving:x.share,severe:x.severe,
      triage:{...x,summary:kHeads(x.hungry)+' hungry'+(x.short>=.5?', '+qtyText(x.short)+' '+x.goodName+' a week short':''),recovery:recoveryText({...x,fedThen}),best:action(x.best),also:x.also?.slice(0,2).map(action)}});
  });
}

import { readFileSync } from 'node:fs';
import { offeredChoices, eventHandler } from '../core/events/cards.js';
import { enactView } from '../core/politics/enactevents.js';
import { blocCardView } from '../worker/blocview.js';
import { EVENTS } from '../core/politics/consts.js';
import { weeklyCost } from '../core/politics/campaigns.js';
import { gather } from '../core/politics/inputs.js';
import { tools, GATE } from '../core/finance/centralbank.js';
import { BANKING, STANDARD } from '../core/finance/consts.js';
import { EXPLAIN } from '../worker/explain/money.js';

const copy = JSON.parse(readFileSync(new URL('../events.json', import.meta.url), 'utf8'));
const notices = new WeakMap();
const lookup = (table, id) => table?.rows[table.index.get(id)];
const title = (t, event) => lookup(t.events, event)?.name ?? copy.CARD_TITLES[event] ?? event;
const options = card => {
  const special = copy.CODE_CHOICES[card.event];
  return special?.[card.stage] ?? special?.default ?? copy.rows[card.event] ?? [];
};

// Keep notices out of saved economic state. The event handler can auto-resolve a
// card, so the reply displayed here must come from settlement, not the order.
export function recordEvents(sim,n,reasons) {
  const nation = sim.tables.nations.rows[n].id;
  const history = notices.get(sim) ?? [];
  for (const [index,r] of (reasons ?? []).entries()) {
    if (r.kind !== 'event' || !['choose','default','auto'].includes(r.act) ||
        ![n,nation].includes(r.actor?.id)) continue;
    const event = r.target?.id, choice = r.because?.find(b => b.factor === 'choice')?.value;
    const label = options({event}).find(o => o.id === choice)?.label ?? choice;
    history.push({nation, ref:`reason:${r.week}:${r.i ?? index}`, event:title(sim.tables,event), week:r.week, choice:label, act:r.act});
  }
  notices.set(sim,history.slice(-3));
}

function ownCards(sim,n) {
  const {world, tables, inbox} = sim;
  const nation = tables.nations.rows[n].id;
  const cards = [];
  for (const card of world.events?.cards ?? []) {
    if (card.nation !== n || eventHandler(card.event)?.stale?.({world,tables},card)) continue;
    const queued = inbox.findLast(c => c.kind === 'event_choose' && c.nation === nation &&
      (c.args.card != null ? card.id === c.args.card : card.event === c.args.event));
    cards.push({card, chosen:queued?.args.choice ?? (card.choice === -1 ? null : card.choice),
      remaining:card.due == null ? null : Math.max(0,card.due - world.week)});
  }
  return cards;
}

export function eventStatus(sim,n) {
  const {world:w,tables:t} = sim, nation = t.nations.rows[n].id;
  const waiting = ownCards(sim,n).filter(entry => entry.chosen == null);
  const deadlines = waiting.map(entry => entry.remaining).filter(Number.isFinite);
  // Only a newly learned technology pauses the browser clock. Alerts may
  // persist in the save beyond this week, including across a reload.
  let pause = false, tech = null;
  for (let i = w.alerts.length - 1; i >= 0; i--) {
    const a = w.alerts[i];
    if (a.week < w.week-1) break;
    if (a.kind === 'tech' && (a.nation === nation || a.nation === n)) {
      pause = true;
      tech = lookup(t.techs,a.tech)?.name ?? a.tech;
      break;
    }
  }
  const crisis = w.banks?.panic?.[n] === 1 && w.central?.card?.[n] === 0 &&
    !sim.inbox.some(c => c.kind === 'crisisCard' && c.nation === nation);
  return {pending:waiting.length, due:deadlines.length ? Math.min(...deadlines) : null, crisis, pause, tech};
}

function crisisOptions(sim,n) {
  const {world:w,tables:t} = sim, nation = t.nations.rows[n].id;
  const blocked = {
    lend:tools(w,t,n).lolr ? null : w.nations.banking[n] !== BANKING.CENTRAL ? 'Requires a central bank.' :
      'Research ' + (lookup(t.techs,GATE.LOLR)?.name ?? GATE.LOLR) + '.',
    bailout:w.nations.banking[n] < BANKING.CHARTERED ? 'Requires chartered banks.' : null,
    fail:null,
    suspend_gold:w.nations.standard[n] === STANDARD.GOLD ? null :
      w.nations.standard[n] === STANDARD.PAPER ? 'Already on paper money.' : 'Requires the gold standard.',
  };
  return Object.entries(blocked).map(([id,lock]) => {
    const quote = EXPLAIN.crisis({sim,me:n},[nation,id],'crisis:'+nation+':'+id);
    const label = {lend:'Lend as last resort',bailout:'Bail the banks out',fail:'Let the banks fail',suspend_gold:'Suspend gold payments'};
    return {id,lock,title:label[id],total:fmtOf(quote.unit)(quote.value),lines:quote.lines.map(({label,value,unit})=>({
      label,text:value == null ? '' : fmtOf(unit ?? quote.unit)(value)
    }))};
  });
}

export function events(sim,n) {
  const {world:w,tables:t} = sim, ctx = {world:w,tables:t}, nation = t.nations.rows[n].id;
  const status = eventStatus(sim,n);
  const cards = ownCards(sim,n).map(({card,chosen,remaining}) => {
    const row = lookup(t.events,card.event);
    const enact = card.kind === 'enactment' ? enactView(ctx,card) : null;
    const offered = offeredChoices(ctx,card) ?? [];
    const where = copy.STATE_UNIT.includes(card.event) && Number.isInteger(card.unit) ? t.states.rows[card.unit] : null;
    const bloc = card.event.startsWith('BLOC_') ? blocCardView(w,t,card) : null;
    const labels = enact?.options.map(o => ({id:o.id,label:o.text,chips:o.lines.map(l=>l.text),chipTones:o.lines.map(l=>l.tone)}))
      ?? options(card);
    const choices = [...labels];
    for (const id of offered) if (!labels.some(o => o.id === id)) choices.push({id,label:id});
    const replies = choices.map(({id,label,text,chips,chipTones,tone}) => ({
      id,label,text,chips,chipTones,tone,open:offered.includes(id),default:id === offered[0],
      cost:card.event === 'L10' && id === 'A' ? EVENTS.GARRISON_WEEKS * weeklyCost(w,gather(ctx),n) : null,
    }));
    for (const r of replies) if (r.cost > 0 && r.chips?.includes('£ cost'))
      r.chips = r.chips.map(c=>c === '£ cost' ? '−'+money(r.cost) : c);
    return {id:card.id, title:enact?.title ?? title(t,card.event), remaining, chosen, replies,
      description:enact?.desc, because:enact?.because ?? row?.trigger, enactment:!!enact,
      stateId:where?.id,state:where?.name, turmoil:where ? w.politics?.unrest?.[card.unit] : null,
      bloc:bloc ? {...bloc,from:lookup(t.nations,bloc.from)?.name ?? bloc.from} : null};
  });
  return {...status,cards,options:status.crisis ? crisisOptions(sim,n) : [],
    crisisQueued:sim.inbox.some(c=>c.kind === 'crisisCard' && c.nation === nation),
    notices:(notices.get(sim) ?? []).filter(r=>r.nation === nation)};
}
