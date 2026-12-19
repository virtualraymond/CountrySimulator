import {test} from 'node:test';
import assert from 'node:assert/strict';
import {NG,NLG,L} from '../core/politics/consts.js';
import {allocatePolitics,legitimacyBreakdown,legitimacyLevel} from '../core/politics/elections.js';

function fixture() {
  const P = {law:new Uint8Array(NLG),clout:new Float64Array(NG)};
  allocatePolitics(P,1);
  P.clout.set([.4,.4,.2]);
  P.votes.set([.25,.55,.2]);
  P.headGroup=[0];
  P.governance=[1];
  return P;
}
test('identical clout distinguishes the crown from an opposition cabinet',()=>{
  const P=fixture();
  assert.equal(legitimacyBreakdown(P,0,1).score,98);
  assert.equal(legitimacyBreakdown(P,0,2).score,48);
  assert.equal(legitimacyBreakdown(P,0,3).parts.size,-20);
});
test('parliamentary universal suffrage gives three places and weights votes at 130',()=>{
  const P=fixture();
  P.governance[0]=3;
  P.law[L.FRANCHISE]=2;
  const b=legitimacyBreakdown(P,0,7);
  assert.equal(b.parts.votes,130);
  assert.equal(b.parts.size,0);
  assert.equal(b.score,100);
});
test('all five levels change at their inclusive lower bound',()=>{
  assert.deepEqual([0,24,25,49,50,74,75,89,90,100].map(x=>legitimacyLevel(x).threshold),[0,0,25,25,50,50,75,75,90,90]);
});
import {loadTables} from '../data/load.js';
import {createSim} from '../core/tick.js';
import {alternatives,confidenceLoss,electedHead,initializeConfidence,refreshGovernment,reform} from '../core/politics/elections.js';
import {campaignOpen,lawInfo} from '../core/politics/laws.js';
import {newCampaign,runCampaigns} from '../core/politics/campaigns.js';
import {makeEnvelope,openEnvelope,serialiseSave,parseSave} from '../saves/envelope.js';
import {buildSnapshot} from '../worker/snapshot.js';
import {interestModel,coalitionHtml} from '../ui/screens/interests.js';
import {canCampaign,lawModel} from '../ui/screens/laws.js';
import {ensureMov,movTable,stanceOf} from '../core/politics/movements.js';

const {tables}=await loadTables(['tables','aurelith'].map(d=>new URL('../data/'+d+'/',import.meta.url)));
const simOf=()=>createSim({tables,seed:'opening-laws',tablesHash:'gov',startYear:1836});

test('one worst difference per law group, diminished within a party',()=>{
  const P=fixture();
  P.ideology=[[[{name:'A',values:[-2,2,1],weight:2},{name:'B',values:[1,-1,0],weight:2}]]];
  assert.equal(legitimacyBreakdown(P,0,7).parts.incoherence,-32);
  P.party[0]=P.party[1]=0;
  const b=legitimacyBreakdown(P,0,3);
  assert.equal(b.parts.incoherence,-16);
  assert.equal(b.parts.size,0);
  assert.equal(b.conflicts[0].law,'A');
});
test('winning party selects its strongest group even when another individual has more votes',()=>{
  const P=fixture();
  P.votes.set([.32,.4,.28]); P.party.set([2,1,2]);
  assert.equal(electedHead(P,0),0);
  P.law[L.FRANCHISE]=2; P.votes[0]=.5;
  assert.equal(legitimacyBreakdown(P,0,1).parts.votes,55);
});
test('confidence on franchise activation, elected administration, relief expiry and recovery',()=>{
  const sim=simOf(), {world}=sim, P=world.politics;
  world.week=10;
  const n=world.states.nation[0];
  P.law[n*NLG+L.FRANCHISE]=1;
  P.law[n*NLG+L.BUREAUCRACY]=3;
  initializeConfidence({...sim,scratch:{politicsPin:{nS:1,nP:1,heads:[30],city:[.125],lit:[.25]}}},n);
  assert.equal(P.confidence[n],.275);
  const initial=confidenceLoss(P,n);
  world.week+=1040;
  refreshGovernment(world,tables,n,false);
  assert.ok(initial<confidenceLoss(P,n));
  assert.ok(Math.abs(confidenceLoss(P,n)-.58)<1e-9);
  P.confidence[n]=1;
  assert.equal(confidenceLoss(P,n),0);
});
test('all nine opening governments reconcile with the worker and a real coalition reform',()=>{
  const sim=simOf(), P=sim.world.politics;
  for (let n=0;n<9;n++) {
    const snap=buildSnapshot(sim,{me:n}), model=interestModel(tables,snap,n);
    assert.match(coalitionHtml(model),/Legitimacy breakdown/);
    assert.equal(legitimacyBreakdown(model.parliament,n).score,P.legitimacy[n]);
    const candidate=alternatives(model.parliament,n,0).find(x=>x.mask!==P.cabinet[n]);
    assert.ok(candidate);
    const old=P.headGroup[n];
    assert.ok(reform(sim,n,candidate.mask));
    assert.equal(P.legitimacy[n],candidate.points);
    if (P.governance[n]!==3) assert.equal(P.headGroup[n],old);
  }
});
test('blocked legislation costs nothing and resumes with an active supporting movement',()=>{
  const sim=simOf(), {world}=sim, P=world.politics, n=0, info=lawInfo(tables);
  P.legitimacy[n]=24;
  const types=movTable(tables).rows;
  let pair;
  for (const [i] of info.rows.entries()) {
    const lg=info.lgOf[i], step=info.stepOf[i], cur=P.law[lg];
    const type=types.findIndex((_,t)=>stanceOf(tables,t,lg,step)>stanceOf(tables,t,lg,cur));
    if (type>=0 && campaignOpen(sim,null,n,lg,step).code==='movement_required') { pair={type,lg,step}; break; }
  }
  assert.ok(pair);
  const {type,lg,step}=pair;
  const c=newCampaign(world,n,lg,step);
  world.week+=4;
  runCampaigns(sim,{},4);
  assert.equal(c.spent,0);
  assert.equal(c.paidWeeks,0);
  const snap=buildSnapshot(sim,{me:n});
  assert.equal(snap.campaign[n].movementRequired,true);
  P.campaign[n]=null;
  assert.equal(canCampaign(lawModel(tables,buildSnapshot(sim,{me:n}),n).groups[lg],step),false);
  ensureMov(world).list.push({nation:n,type,typeId:types[type].id,support:.25,activism:.5});
  assert.ok(campaignOpen(sim,null,n,lg,step).ok);
  P.mov.list.length=0;
  P.legitimacy[n]=25;
  assert.ok(campaignOpen(sim,null,n,lg,step).ok);
});
test('saved ruler and confidence survive reload, legacy cabinet reconstructs once',()=>{
  const sim=simOf(), P=sim.world.politics;
  P.confidence[0]=.7;
  const load=()=>openEnvelope(parseSave(serialiseSave(makeEnvelope(sim))),{tables}).sim.world.politics;
  const restored=load();
  assert.deepEqual(restored.rulers,P.rulers);
  assert.equal(restored.confidence[0],.7);
  delete P.rulers; delete P.confidence; delete P.ideology; delete P.memberShares;
  const legacy=load();
  assert.ok(legacy.memberShares.some(x=>x>0));
  assert.equal(legacy.rulers[0].group,P.headGroup[0]);
  assert.equal(legacy.legitimacy[0],legitimacyBreakdown(legacy,0).score);
});
import {updateGovernment} from '../core/politics/elections.js';
import {COMMANDS} from '../core/politics/commands.js';

test('confirmation and insurrection apply to the same proposed coalition',()=>{
  const sim=simOf(), {world}=sim, P=world.politics, n=4;
  const errors=[], ctx={...sim,alert:a=>errors.push(a.code)}, mask=1;
  const cmd={nation:tables.nations.rows[n].id,kind:'reform_government',args:{mask}};
  P.clout[n*NG]=.06;
  const before=P.cabinet[n];
  COMMANDS.reform_government(ctx,cmd);
  assert.equal(P.cabinet[n],before);
  assert.equal(errors.pop(),'confirm_illegitimate');
  P.insurrection[n]=mask;
  cmd.args.confirmed=true;
  COMMANDS.reform_government(ctx,cmd);
  assert.equal(errors.pop(),'invalid_coalition');
  assert.ok(!alternatives(P,n,0).some(x=>x.mask & mask));
  P.insurrection[n]=0;
  COMMANDS.reform_government(ctx,cmd);
  assert.equal(P.cabinet[n],mask);
});
test('AI recovers outside an election, respects the human cabinet and keeps the crown',()=>{
  const sim=simOf(), {world}=sim, P=world.politics, n=4, crown=P.headGroup[n];
  P.cabinet[n]=1; P.ruling[n]=0;
  world.week=131; world.setup={...world.setup,player:n};
  updateGovernment(sim,n,false);
  assert.equal(P.cabinet[n],1);
  assert.ok(P.legitimacy[n]<25);
  world.setup.player=0;
  updateGovernment(sim,n,false);
  assert.ok(P.legitimacy[n]>=50);
  assert.equal(P.headGroup[n],crown);
});
test('fulfilled law bonus decays over five Ledger years without drifting',()=>{
  const {world}=simOf(), P=world.politics;
  P.impositionUntil[0]=260;
  for (const [week,expected] of [[0,10],[130,5],[260,0],[300,0]]) {
    world.week=week;
    refreshGovernment(world,tables,0,false);
    assert.equal(legitimacyBreakdown(P,0).parts.imposition,expected);
  }
});
import {odds} from '../core/politics/campaigns.js';
test('only cabinet groups can cast law votes or stall a proposal',()=>{
  const sim=simOf(), {world}=sim, P=world.politics, n=4;
  const lg=L.TARIFF;
  P.law[n*NLG+lg]=0;
  P.cabinet[n]=2;
  P.rank.fill(1); P.clout.fill(1/NG);
  const before=odds(world,tables,n,lg,1);
  assert.ok(before.supG[1]>0);
  assert.equal(before.stallG[0],0);
  assert.equal(before.st[0],0);
  P.cabinet[n]=1;
  const after=odds(world,tables,n,lg,1);
  assert.equal(after.supG[1],0);
  assert.ok(after.stallG[0]>0);
  assert.ok(after.pass<before.pass);
});
import {cabinetColumns,interestsHtml} from '../ui/screens/interests.js';
import {supportOf} from '../ui/screens/laws.js';
test('reform previews move the whole party without changing actual votes or the active cabinet',()=>{
  const sim=simOf(), P=sim.world.politics, n=4, k=n*NG;
  P.party[k]=P.party[k+2]=0;
  P.cabinet[n]=2;
  const snap=buildSnapshot(sim,{me:n});
  const model=interestModel(tables,snap,n);
  const html=interestsHtml(model,n);
  assert.match(html,/What changes with legitimacy/);
  assert.match(html,/Laws without government support/);
  assert.match(html,/Opposition groups have no law vote/);
  const draft=cabinetColumns(model,7);
  assert.deepEqual(new Set(draft.gov.map(c=>c.id)),new Set(model.cards.slice(0,3).map(c=>c.id)));
  const laws=lawModel(tables,snap,n);
  const tariff=laws.groups[L.TARIFF], step=tariff.steps.find(x=>x.votes);
  const sp=supportOf(step,tables.interest_groups.rows,laws.voice);
  assert.equal(sp.for+sp.against+sp.indiff,P.clout[k+1]);
  assert.equal(P.cabinet[n],2);
});
import {politicsOverview} from '../ui/screens/politics.js';
import {staticOf} from '../worker/snapshot.js';
import {legitimacyScore} from '../core/politics/elections.js';

test('July 1869 Government tooltip totals 108 before the cap (displayed inputs only)',()=>{
  const score=legitimacyScore({timed:20+1,head:30,clout:.525*120,incoherence:-(1+3+1+1)});
  assert.deepEqual(score,{total:108,score:100});
  assert.equal(legitimacyLevel(score.score).name,'Righteous');
});

test('Overview and Government explain the same five bands and local political membership',()=>{
  const sim=simOf(), {world}=sim, P=world.politics, n=4;
  P.cabinet[n]=3;
  P.rad.fill(.2);
  P.loy.fill(.1);
  refreshGovernment(world,tables,n,false);
  const snap=buildSnapshot(sim,{me:n}), st=staticOf(sim);
  const members=snap.government.allegiance.filter(x=>x.people>0);
  assert.ok(members.length>1);
  for (const x of members) {
    assert.ok(Math.abs(x.rad/x.people-.2)<1e-6);
    assert.ok(Math.abs(x.loy/x.people-.1)<1e-6);
  }
  const overview=politicsOverview(tables,snap,st,n);
  assert.match(overview,/Autocracy does not hold elections/);
  assert.match(overview,/Political Movements/);
  const b=legitimacyBreakdown(P,n);
  assert.ok(b.conflicts.length);
  for (const html of [overview,interestsHtml(interestModel(tables,snap,n,st),n)]) {
    assert.equal(html.match(/data-band=/g).length,5);
    assert.ok(html.includes('Why your score is '+b.score));
    assert.ok(html.includes(b.conflicts[0].group));
    assert.match(html,/Ideological incompatibility/);
    assert.match(html,/10% from Monarchy/);
    assert.match(html,/50% from Autocracy/);
  }
});
