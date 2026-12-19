// Distribution of Power, party membership and government. See laws-interest-groups.md.
// Weeks are measured from the franchise change, not from January of an election year.
import { G, NG, NLG, L, MILL, SQ, DV, LG, GR, REF, PB, AF } from './consts.js';
import { TAX_LEGITIMACY } from './loyalty.js';
import { knows } from '../research/gates.js';
import { gather } from './inputs.js';
import { isHuman } from '../people.js';
import { addUnrest } from './unrest.js';

export const PARTIES = ['Conservative', 'Liberal', 'Agrarian', 'Free Trade', 'Religious', 'Military',
  'Socialist', 'Radical', 'Communist', 'Fascist', 'Anarchist', 'Revolutionary'];
const bit = g => 1 << g;
const franchise = (P,n) => P.law[n*NLG+L.FRANCHISE];
export function politicalRank(previous, share) {
  if (share >= .20 || (previous === 2 && share >= .18)) return 2;
  return share >= (previous ? .04 : .05) ? 1 : 0;
}
export function relevant(P,k) {
  const n = Math.floor(k/NG), g = k%NG;
  return !!(P.cabinet?.[n] & bit(g)) || P.ruling?.[n] === g || P.party?.[k] >= 0 ||
    politicalRank(P.rank?.[k], P.clout[k]) > 0;
}
export function allocatePolitics(P,nations) {
  const groups = nations*NG;
  P.rank = new Uint8Array(groups);
  P.cabinet = new Uint8Array(nations);
  P.party = new Int8Array(groups).fill(-1);
  P.momentum = new Float64Array(groups);
  P.votes = new Float64Array(groups);
  P.elected = new Float64Array(groups);
  P.supporters = new Float64Array(groups);
  P.election = new Int32Array(nations).fill(-1);
  P.freeReform = new Int32Array(nations).fill(-1);
  P.campaigning = new Uint8Array(nations);
  P.legitimacy = new Uint8Array(nations);
}

// The local leader types and laws stand in for V3's ideology, character and country triggers.
// A movement's recorded influence proxies the missing leader ideology. Ledger's
// stock-exchange and fascist-movement unlocks stand in for their V3 technologies.
const required = [null,'S-PT1',null,'T-31',null,null,'S-PT8','S-PT4','S-PT8','S-PT12','S-PT9',null];
const affinity = { royalist_absolutist:0, royalist_constitutional:0, liberal:1, land_reform:2,
  corporatist:4, socialist:6, radical:7, communist:8, fascist:9, anarchist:10, nihilist:10 };
export function affiliation(ctx,n,g) {
  const P = ctx.world.politics;
  const law = l => P.law[n*NLG+l], reformer = P.leader[n*NG+g] === 1;
  const scores = new Float64Array(PARTIES.length);
  if (g === SQ) scores[0] = 10;
  if (g === DV) { scores[0] = 5; scores[4] = law(L.EDUCATION) === 1 ? 10 : 3; }
  if (g === MILL) { scores[1] = 5; scores[3] = reformer || law(L.TARIFF) !== 0 ? 8 : 3; }
  if (g === PB) { scores[0] = 5; scores[1] = reformer ? 6 : 2; }
  if (g === LG) { scores[1] = 3; scores[6] = law(L.COMBINATION) || reformer ? 10 : 0; }
  if (g === GR) scores[2] = 10;
  if (g === AF) { scores[0] = 4; scores[5] = reformer ? 3 : 6; }
  if (g === REF) { scores[1] = 10; scores[7] = reformer && franchise(P,n) === 1 ? 12 : 0; }
  for (const m of P.mov?.list ?? []) {
    if (m.nation !== n || !m.influences.includes(g)) continue;
    const party = affinity[m.typeId];
    if (party != null) scores[party] += 10*m.igSupport[g]+10*m.activism;
    if (m.revProgress >= 1) scores[11] = 10000;
  }
  let best = -1;
  for (let id=0;id<required.length;id++) {
    if (scores[id] < (P.party[n*NG+g] === id ? .5 : 1)) continue;
    if (required[id] && !knows(ctx.world,ctx.tables,n,required[id])) continue;
    if (best < 0 || scores[id] > scores[best]) best = id;
  }
  return best;
}

export function blocMask(P,n,g) {
  const id = P.party[n*NG+g];
  let mask = bit(g);
  if (id >= 0) for (let i=0;i<NG;i++) if (P.party[n*NG+i] === id) mask |= bit(i);
  return mask;
}

// Governance principles, Distribution of Power and 00_code_static_modifiers.
import { stance } from './groups.js';
import { lawInfo } from './laws.js';
import { lawOpen as researched } from '../research/gates.js';
import { LEADER_NAMES } from './consts.js';
import { pressure, legitimacyGain } from './loyalty.js';

export function initHead(P,tables) {
  const rows = tables.nations.rows;
  P.governance = Uint8Array.from(rows, r => ({monarchy:1,presidential_republic:2,parliamentary_republic:3,none:4}[r.governance] ?? 1));
  P.headGroup ??= Int8Array.from(P.ruling);
  P.insurrection ??= new Uint8Array(rows.length);
  P.rulers ??= Array(rows.length).fill(null);
  P.confidence ??= new Float64Array(rows.length).fill(1);
  P.confidenceRelief ??= new Float64Array(rows.length);
  P.reliefEnd ??= new Int32Array(rows.length);
  P.reliefNow ??= new Float64Array(rows.length);
  P.impositionUntil ??= new Int32Array(rows.length);
  P.ideology ??= Array(rows.length).fill(null);
  P.impositionBonus ??= new Float64Array(rows.length);
}

export function appoint(world,n,group) {
  const P=world.politics, old=P.rulers[n];
  P.headGroup[n]=group;
  P.rulers[n]={serial:(old?.serial ?? 0)+1,group,since:world.week,
    ideology:LEADER_NAMES[group]?.[P.leader[n*NG+group]] ?? LEADER_NAMES[group]?.[0]};
}

// A party's vote is the sum of its members' votes. Its strongest IG supplies the whip.
function strongest(P,n,mask) {
  let best=-1;
  for (let g=0;g<NG;g++) if (mask & bit(g))
    if (best<0 || P.clout[n*NG+g]>P.clout[n*NG+best]) best=g;
  return best;
}
export function electedHead(P,n) {
  let best=-1, high=0;
  for (let g=0;g<NG;g++) {
    const mask=blocMask(P,n,g);
    let sum=0;
    for (let j=0;j<NG;j++) if (mask & bit(j)) sum+=P.votes[n*NG+j];
    if (sum>high) { best=strongest(P,n,mask); high=sum; }
  }
  return best;
}

// 1.15.3 initialize_electoral_confidence and ideology_values. The default
// is 1 before the on_activate effect. City share is Aurelith's urbanisation.
export function initializeConfidence(ctx,n) {
  const {world}=ctx, P=world.politics;
  if (!P.confidence) return;
  let value=1;
  if (world.week>0 && franchise(P,n)) {
    const pin=ctx.scratch?.politicsPin ?? gather(ctx);
    let heads=0, city=0, lit=0;
    for (let s=0;s<pin.nS;s++) if (world.states.nation[s]===n)
      for (let p=0;p<pin.nP;p++) {
        const i=s*pin.nP+p, h=pin.heads[i];
        heads+=h; city+=pin.city[s]*h; lit+=pin.lit[i]*h;
      }
    const factor=x=>Math.min(1,Math.max(.05,x));
    if (heads) value=Math.min(1,factor(city/heads/.25)*factor(lit/heads/.5)*
      (P.law[n*NLG+L.BUREAUCRACY]===3 ? 1.1 : 1));
  }
  P.confidence[n]=value;
  P.confidenceRelief[n]=P.reliefNow[n]=value<.8 ? 1-value : 0;
  P.reliefEnd[n]=world.week+1040;
}
export function confidenceLoss(P,n) {
  const fr=franchise(P,n);
  return fr ? (1-(P.confidence?.[n] ?? 1))*Math.max(0,(fr===1 ? .8 : 1)-(P.reliefNow?.[n] ?? 0)) : 0;
}

// common/law_groups ideological_opinion_impact. Ledger-only law groups
// use unit weight, pending matched evidence for their closest equivalents.
const impact={economic_system:2,franchise:2,tariff:1,church_and_state:1,land_reform:1,
  press:.5,working_hours:.5,combination:.5,poor_relief:.25,immigration:.25,education:.25,
  health_system:.25,bureaucracy:.25};

// Cache researched positions once per nation for all 255 candidate cabinets.
// Government wiki: widest stance gap per group. Use the installed 1.15.3
// INCOHERENCE_FACTOR (2.5) on Ledger's -2..2 scale. The older wiki's five
// points per step still needs a matched game tooltip to establish the units.
export function refreshGovernment(world,tables,n,positions=true) {
  const P=world.politics;
  if (!P?.cabinet || !P.cabinet[n]) return;
  if (!P.rulers) initHead(P,tables);
  P.insurrection[n]=0;
  for (const card of world.events?.cards ?? []) if (card.event==='L11' && card.nation===n)
    for (const g of card.unit?.rebels ?? []) P.insurrection[n]|=bit(g);
  if (!P.rulers[n]) appoint(world,n,P.headGroup[n]>=0 ? P.headGroup[n] : P.ruling[n]);
  if (P.taxPressure) P.taxPressure[n]=pressure(world,n);
  P.reliefNow[n]=P.confidenceRelief[n]*Math.max(0,P.reliefEnd[n]-world.week)/1040;
  P.impositionBonus[n]=10*Math.max(0,P.impositionUntil[n]-world.week)/260;
  if (positions || !P.ideology[n]) {
    const info=lawInfo(tables);
    P.ideology[n]=info?.rowOf.map(rows=>rows.filter(i=>researched(world,tables,n,info.ids[i])).map(i=>({
      weight:impact[info.rows[i].group] ?? 1, group:info.rows[i].groupName ?? info.rows[i].group, name:info.rows[i].name ?? info.ids[i],
      values:Array.from({length:NG},(_,g)=>stance(world,tables,n,g,i))
    }))).filter(rows=>rows.length) ?? [];
  }
  P.legitimacy[n]=legitimacy(P,n,P.cabinet[n]);
}

export function legitimacyScore(parts) {
  const total=Object.values(parts).reduce((a,b)=>a+b,0);
  return {total,score:Math.max(0,Math.min(100,Math.round(total)))};
}

const levels=[
  [0,'Illegitimate',-3,0,.5,0],[25,'Unacceptable',-2,-.25,.25,0],
  [50,'Contested',-1,0,0,0],[75,'Legitimate',0,0,0,.25],[90,'Righteous',0,.25,0,.33]
].map(([threshold,name,opposition,speed,radicals,loyalists])=>({threshold,name,opposition,speed,radicals,loyalists}));
export function legitimacyLevel(points) {
  return levels.findLast(x=>points>=x.threshold);
}

export function legitimacyBreakdown(P,n,mask=P.cabinet[n]) {
  const fr=franchise(P,n), kind=P.governance?.[n] ?? 0;
  const members=[], entities=[];
  let power=0, votes=0, seen=0;
  for (let g=0;g<NG;g++) if (mask & bit(g)) {
    const k=n*NG+g, bloc=blocMask(P,n,g);
    power+=P.clout[k]; votes+=P.votes[k];
    members.push([g,strongest(P,n,bloc)]);
    if (!(seen & bit(g))) { entities.push(bloc); seen|=bloc; }
  }
  const allowed=1+(fr ? 1 : 0)+(kind===3 ? 1 : 0);
  const head=kind===3 ? strongest(P,n,mask) : P.headGroup?.[n] ?? -1;
  const bonus=(fr===0 ? 30 : 0)+(kind===1 ? 20 : kind===2 ? 10 : 0);
  const modifiers={power:[.5,.2,0][fr],government:[0,.1,.2,0,0][kind] ?? 0};
  const conflicts=[], mult=1+modifiers.power+modifiers.government;
  if (members.length>1) for (const rows of P.ideology?.[n] ?? []) {
    let worst=0, law;
    for (const row of rows) {
      let high=-Infinity, low=Infinity;
      for (const [g,whip] of members) {
        const value=(row.values[g]+row.values[whip])/2;
        high=Math.max(high,value); low=Math.min(low,value);
      }
      const clash=(high-low)*row.weight;
      if (clash>worst) { worst=clash; law=row; }
    }
    if (worst) conflicts.push({law:law.name,group:law.group,points:worst*2.5*mult,weight:law.weight,mult,
      positions:members.map(([g,w])=>[g,(law.values[g]+law.values[w])/2])});
  }
  const cloutWeight=[120,75,25][fr];
  const parts={
    clout:power*cloutWeight,
    votes:votes*([0,65,110][fr]+(kind===2 ? 10 : kind===3 ? 20 : 0)),
    size:Math.min(0,20*(allowed-entities.length)),
    head:head>=0 && (mask & bit(head)) ? bonus : 0,
    taxes:TAX_LEGITIMACY[P.taxPressure?.[n]] ?? 0,
    confidence:-50*confidenceLoss(P,n),
    imposition:P.impositionBonus?.[n] ?? 0,
    incoherence:conflicts.reduce((sum,x)=>sum-x.points,0),
  };
  const {total,score}=legitimacyScore(parts);
  return {parts,total,score,cloutWeight,level:legitimacyLevel(score),gain:legitimacyGain(score),
    modifiers,
    next:levels.find(x=>x.threshold>score),conflicts,entities,allowed,power,votes,head,bonus};
}
export function legitimacyParts(P,n,mask) { return legitimacyBreakdown(P,n,mask).parts; }
export function legitimacy(P,n,mask) { return legitimacyBreakdown(P,n,mask).score; }

export function reform(ctx,n,mask) {
  const {world} = ctx, P = world.politics, old = P.cabinet[n];
  if (!Number.isInteger(mask) || mask <= 0 || mask >= bit(NG) || old === mask) return false;
  let leader = -1;
  for (let g=0;g<NG;g++) if (mask & bit(g)) {
    const group = blocMask(P,n,g);
    if ((mask & ~old & P.insurrection?.[n]) || (mask & group) !== group || !relevant(P,n*NG+g)) return false;
    if (leader < 0 || P.clout[n*NG+g] > P.clout[n*NG+leader]) leader = g;
  }
  let exposure=0;
  if (old && (old & ~mask) && world.week >= P.freeReform[n] ) {
    for (let g=0;g<NG;g++) if ((old & ~mask) & bit(g)) exposure+=P.supporters[n*NG+g]*.25;
    const np = P.lean.length/P.clout.length;
    for (let s=0;s<world.dims.nStates;s++) if (world.states.nation[s] === n) {
      const affected = new Float64Array(np);
      for (let p=0;p<np;p++) {
        let removed = 0;
        for (let g=0;g<NG;g++) if ((old & ~mask) & bit(g)) removed += P.memberShares?.[(s*np+p)*NG+g] ?? P.lean[(n*np+p)*NG+g]/100;
        affected[p] = removed;
      }
      addUnrest(P,s,25,affected);
    }
  }
  if (P.governance?.[n]===3 && P.headGroup[n]!==leader) appoint(world,n,leader);
  P.freeReform[n] = -1;
  P.cabinet[n] = mask; P.ruling[n] = leader; P.rulingSince[n] = world.week;
  P.legitimacy[n] = legitimacy(P,n,mask);
  ctx.reason?.({kind:'politics',actor:{type:'nation',id:ctx.tables.nations.rows[n].id},act:'reform_government',
    target:{type:'group',id:G[leader]},amount:mask,because:[{factor:'legitimacy',value:P.legitimacy[n]},{factor:'population_exposed',value:exposure},
      {factor:'incoherence',value:legitimacyParts(P,n,mask).incoherence}]});
  return true;
}

export function alternatives(P,n,week) {
  const options=[];
  for (let mask=1;mask<bit(NG);mask++) {
    if (mask & ~P.cabinet[n] & P.insurrection?.[n]) continue;
    let ok=true, removed=0;
    for (let g=0;g<NG && ok;g++) {
      if (mask & bit(g)) ok=relevant(P,n*NG+g) && (mask & blocMask(P,n,g))===blocMask(P,n,g);
      else if (P.cabinet[n] & bit(g)) removed+=P.supporters[n*NG+g];
    }
    if (ok) options.push({mask,points:legitimacy(P,n,mask),cost:week<P.freeReform[n] ? 0 : removed*.25});
  }
  return options.sort((a,b)=>b.points-a.points || a.cost-b.cost || a.mask-b.mask);
}

// 00_ai: five top candidates plus incumbent. Use support for the active
// bill as Ledger's policy preference and account for the population displaced.
function chooseGovernment(ctx,n) {
  const {world,tables}=ctx, P=world.politics, current=P.cabinet[n];
  const campaign=P.campaign[n], info=lawInfo(tables);
  const lg=campaign?.lg, row=info?.rowOf[lg]?.[campaign?.target];
  const choices=alternatives(P,n,world.week);
  let best=current, high=-1;
  for (const x of [...choices.slice(0,5),choices.find(c=>c.mask===current)]) {
    if (!x) continue;
    let pro=0, anti=0;
    if (row!=null) for (let g=0;g<NG;g++) if (x.mask & bit(g)) {
      const direction=stance(world,tables,n,g,row)-stance(world,tables,n,g,info.rowOf[lg][P.law[n*NLG+lg]]);
      if (direction>0) pro+=P.clout[n*NG+g];
      if (direction<0) anti+=P.clout[n*NG+g];
    }
    const value=x.points*(x.points<25 ? .1 : x.points>=50 ? 1.5 : 1)*
      (x.mask===current ? 1.25 : 1)*(1+pro)/(1+10*anti)*(1-x.cost);
    if (value>high || (value===high && x.mask===current)) { best=x.mask; high=value; }
  }
  if (best!==current) reform(ctx,n,best);
}

// Called once per month, before the new clout shares are normalized. Election strength
// remains fixed in absolute units through the term, even as wealth and employment change.
export function electionStep(ctx,n,ballots) {
  const {world} = ctx, P = world.politics, week = world.week, start = n*NG, end = start+NG;
  if (!franchise(P,n)) {
    if (P.confidence) P.confidence[n]=1;
    P.party.fill(-1,start,end); P.momentum.fill(0,start,end); P.elected.fill(0,start,end); P.votes.fill(0,start,end);
    P.election[n] = P.freeReform[n] = -1; P.campaigning[n] = 0;
    return false;
  }
  if (P.election[n] < 0) P.election[n] = week+26;
  for (let k=start;k<end;k++) if (!P.rank[k] && P.supporters[k] < .02 && !(P.cabinet[n] & bit(k-start))) {
    P.party[k] = -1; P.momentum[k] = 0;
  }
  const due = P.election[n];
  if (!P.campaigning[n] && week >= due-26) {
    const rolls = new Map();
    P.campaigning[n] = 1;
    for (let g=0;g<NG;g++) {
      const k = start+g, prev = P.party[k], id = affiliation(ctx,n,g);
      const eligible = P.rank[k] || (P.cabinet[n] & bit(g)) || P.supporters[k] >= (prev === id ? .02 : .03);
      P.party[k] = eligible ? id : -1;
      if (P.party[k] < 0) { P.momentum[k] = 0; continue; }
      if (!rolls.has(id)) rolls.set(id,.5+ctx.rng.stream('politics').next());
      P.momentum[k] = rolls.get(id);
    }
    for (let g=0;g<NG;g++) if (P.cabinet[n] & bit(g)) P.cabinet[n] |= blocMask(P,n,g);
  }
  if (week < due) return false;
  // Momentum redistributes a fixed electorate. Retain each group's contribution
  // separately so moving a whole party into office counts its votes only once.
  let total = 0, available = 0;
  for (let k=start;k<end;k++) {
    if (P.party[k] >= 0) available += ballots[k];
    total += P.elected[k] = ballots[k]*P.momentum[k];
  }
  for (let k=start;k<end;k++) {
    P.votes[k] = total ? P.elected[k]/total : 0;
    P.elected[k] = P.votes[k]*available;
  }
  P.campaigning[n] = 0; P.freeReform[n] = week+26; P.election[n] = due+208;
  return true;
}

export function updateGovernment(ctx,n,elected) {
  const {world} = ctx, P = world.politics;
  let lead = 0;
  for (let g=0;g<NG;g++) {
    const k = n*NG+g;
    P.rank[k] = politicalRank(P.rank[k],P.clout[k]);
    if (P.clout[k] > P.clout[n*NG+lead]) lead = g;
  }
  if (!P.cabinet[n]) {
    if (P.ruling[n] < 0) P.ruling[n] = lead;
    P.cabinet[n] = blocMask(P,n,P.ruling[n]);
  }
  if (!P.rulers) initHead(P,ctx.tables);
  const kind=P.governance[n], incumbent=P.rulers[n];
  if (!incumbent) appoint(world,n,P.headGroup[n]<0 ? P.ruling[n] : P.headGroup[n]);
  if (elected && kind===2) {
    const winner=electedHead(P,n);
    if (winner>=0 && (winner!==P.headGroup[n] || P.rulers[n].ideology!==LEADER_NAMES[winner][P.leader[n*NG+winner]])) appoint(world,n,winner);
  }
  if (kind===3 && P.headGroup[n]!==strongest(P,n,P.cabinet[n])) appoint(world,n,strongest(P,n,P.cabinet[n]));
  refreshGovernment(world,ctx.tables,n);
  if (ctx.rng && !isHuman(world,n) && (elected ||
      (P.legitimacy[n]<50 && world.week-P.rulingSince[n]>=130 && world.week>=(P.nextReview?.[n] ?? 0)))) {
    P.nextReview ??= new Int32Array(P.cabinet.length);
    P.nextReview[n]=world.week+130;
    chooseGovernment(ctx,n);
  }
}
