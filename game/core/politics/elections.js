// Distribution of Power, party membership and government. See laws-interest-groups.md.
// Weeks are measured from the franchise change, not from January of an election year.
import { G, NG, NLG, L, MILL, SQ, DV, LG, GR, REF, PB, AF } from './consts.js';
import { TAX_LEGITIMACY } from './loyalty.js';
import { knows } from '../research/gates.js';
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

// V3 governance principles and distribution of power. Ledger has no separate
// ruler character. Keep the founding ruler's affiliation across cabinet
// changes. Presidential elections and regime changes replace the incumbent.
export function initHead(P,tables) {
  const rows = tables.nations.rows;
  P.governance = Uint8Array.from(rows, r => ({monarchy:1,presidential_republic:2,parliamentary_republic:3,none:4}[r.governance] ?? 1));
  P.headGroup ??= Int8Array.from(P.ruling);
}

export function legitimacyParts(P,n,mask) {
  const fr = franchise(P,n);
  let power = 0, votes = 0, count = 0, seen = 0;
  for (let g=0;g<NG;g++) if (mask & bit(g)) {
    const k = n*NG+g;
    power += P.clout[k]; votes += P.votes[k];
    if (!(seen & bit(g))) { count++; seen |= blocMask(P,n,g); }
  }
  const kind = P.governance?.[n] ?? 0;
  const head = P.headGroup?.[n] ?? -1;
  const bonus = (fr === 0 ? 30 : 0) + (kind === 1 ? 20 : kind === 2 ? 10 : 0);
  return {
    clout: power*[120,75,25][fr],
    votes: votes*([0,65,110][fr]+(kind === 2 ? 10 : kind === 3 ? 20 : 0)),
    size: -20*Math.max(0,count-(fr ? 2 : 1)-(kind === 3 ? 1 : 0)),
    head: head >= 0 && (mask & bit(head)) ? bonus : 0,
    taxes: TAX_LEGITIMACY[P.taxPressure?.[n]] ?? 0,
  };
}

export function legitimacy(P,n,mask) {
  const total = Object.values(legitimacyParts(P,n,mask)).reduce((a,b)=>a+b,0);
  return Math.max(0,Math.min(100,Math.round(total)));
}

export function reform(ctx,n,mask) {
  const {world} = ctx, P = world.politics, old = P.cabinet[n];
  if (!Number.isInteger(mask) || mask <= 0 || mask >= bit(NG) || old === mask) return false;
  let leader = -1;
  for (let g=0;g<NG;g++) if (mask & bit(g)) {
    const group = blocMask(P,n,g);
    if ((mask & group) !== group || !relevant(P,n*NG+g)) return false;
    if (leader < 0 || P.clout[n*NG+g] > P.clout[n*NG+leader]) leader = g;
  }
  if (old && (old & ~mask) && world.week >= P.freeReform[n] ) {
    const np = P.lean.length/P.clout.length;
    for (let s=0;s<world.dims.nStates;s++) if (world.states.nation[s] === n) {
      const affected = new Float64Array(np);
      for (let p=0;p<np;p++) {
        let removed = 0;
        for (let g=0;g<NG;g++) if ((old & ~mask) & bit(g)) removed += P.lean[(n*np+p)*NG+g];
        affected[p] = removed/100;
      }
      addUnrest(P,s,25,affected);
    }
  }
  P.freeReform[n] = -1;
  P.cabinet[n] = mask; P.ruling[n] = leader; P.rulingSince[n] = world.week;
  P.legitimacy[n] = legitimacy(P,n,mask);
  ctx.reason?.({kind:'politics',actor:{type:'nation',id:ctx.tables.nations.rows[n].id},act:'reform_government',
    target:{type:'group',id:G[leader]},amount:mask,because:[{factor:'legitimacy',value:P.legitimacy[n]}]});
  return true;
}

function chooseGovernment(ctx,n) {
  const P = ctx.world.politics;
  let best = P.cabinet[n], score = legitimacy(P,n,best);
  for (let mask=1;mask<bit(NG);mask++) {
    let ok = true;
    for (let g=0;g<NG && ok;g++) if (mask & bit(g))
      ok = relevant(P,n*NG+g) && (mask & blocMask(P,n,g)) === blocMask(P,n,g);
    if (!ok) continue;
    const result = legitimacy(P,n,mask);
    if (result > score) { score = result; best = mask; }
  }
  if (best !== P.cabinet[n]) reform(ctx,n,best);
}

// Called once per month, before the new clout shares are normalized. Election strength
// remains fixed in absolute units through the term, even as wealth and employment change.
export function electionStep(ctx,n,ballots) {
  const {world} = ctx, P = world.politics, week = world.week, start = n*NG, end = start+NG;
  if (!franchise(P,n)) {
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
  if (!P.headGroup) initHead(P,ctx.tables);
  if (P.headGroup[n] < 0) P.headGroup[n]=P.ruling[n];
  if (elected && P.governance[n] === 2) {
    let winner=0;
    for (let g=1;g<NG;g++) if (P.votes[n*NG+g]>P.votes[n*NG+winner]) winner=g;
    if (P.votes[n*NG+winner]>0) P.headGroup[n]=winner;
  }
  if (elected && !isHuman(world,n)) chooseGovernment(ctx,n);
  P.legitimacy[n] = legitimacy(P,n,P.cabinet[n]);
}
