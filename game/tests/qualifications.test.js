import { test } from 'node:test';
import assert from 'node:assert/strict';
import { growth, updateQualifications, universityBonuses } from '../core/pop/qualifications.js';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { labourParams } from '../core/labour/params.js';
import { linesOf, match, needs } from '../core/labour/market.js';
import { makeEnvelope, serialiseSave, parseSave, openEnvelope } from '../saves/envelope.js';
import { workforceHtml, workforceModel } from '../ui/screens/workforce.js';

const close = (a,b) => assert.ok(Math.abs(a-b)<1e-8, a+' vs '+b);
test('qualification thresholds, favored professions, wealth caps and legal modifiers', () => {
  for (const [to,base,boosts] of [
    ['operatives',8,{hands:2}], ['bookkeepers',10,{hands:2}],
    ['mechanics',4,{operatives:5,bookkeepers:4}], ['farmers',10,{hands:2,cottagers:2}],
    ['professionals',8,{bookkeepers:5,gentry:5}], ['bureaucrats',12,{bookkeepers:5,clergymen:5}],
    ['clergymen',6,{professionals:5,gentry:5}], ['officers',3,{gentry:5}],
    ['merchants',15,{bookkeepers:5,farmers:4}], ['proprietors',3,{merchants:5,mechanics:5}],
    ['gentry',.225,{bureaucrats:2,officers:3,farmers:5,clergymen:5}],
  ]) {
    close(growth('servants',to,20,.5),base);
    for (const [q,k] of Object.entries(boosts)) close(growth(q,to,20,.5),k*base);
    const serf = {operatives:.4,bookkeepers:1,farmers:4,clergymen:.6};
    close(growth('cottagers',to,20,.5,true),serf[to] ?? 0);
  }
  close(growth('hands','mechanics',40,.2),-2);
  close(growth('hands','operatives',20,.1),0);
  close(growth('hands','farmers',50,0),30);
  close(growth('hands','gentry',14,1),-2);
  close(growth('hands','gentry',25,1),1.55);
  close(growth('hands','merchants',5,1),0);
  close(growth('hands','clergymen',20,.5,false,true),3);
});

test('Machinist vacancies use only qualified Laborers, consume the pool and survive save/load', async () => {
  const {tables,hash} = await loadTables(['tables','aurelith'].map(x=>new URL('../data/'+x+'/',import.meta.url)));
  const sim = createSim({tables,tablesHash:hash,seed:'skills'}), world = sim.world;
  const LP = labourParams(tables), P = LP.nP;
  const campus = {type:'university',state:0,levels:2,staffFill:.5};
  const fixture = {dims:{nStates:2},buildings:[campus]};
  for (const [method,rate] of [['scholastic_education',.1],['philosophy_department',.15],['analytical_philosophy_department',.2]]) {
    campus.method = 'university.'+method;
    assert.deepEqual([...universityBonuses(fixture,tables)],[rate,0]);
  }
  campus.closed = true;
  close(universityBonuses(fixture,tables)[0],0);
  const bd = world.buildings.find(b=>!b.plot && !b.closed && !b.mothballed && b.capacity>0 && linesOf(tables,LP,b).some(x=>x.p===LP.op));
  const s = bd.state, g = s*P+LP.ha, dest = s*P+LP.op, pop = world.pop;
  const l = linesOf(tables,LP,bd).findIndex(x=>x.p===LP.op);
  world.buildings = [bd];
  bd.emp.fill(0);
  world.households.onPlot.fill(0);
  for (let q=0;q<P;q++) pop.n[(s*P+q)*3+1] = 0;
  pop.n[g*3+1] = 100;
  pop.lit[g] = .1;
  updateQualifications(world,tables,LP,0);
  const i = g*P+LP.op;
  close(pop.qualifications[i],0);
  const hire = () => {
    const ctx = {world,tables,scratch:{},reason(){},alert(){}};
    needs(ctx);
    ctx.scratch.emp.req[0][l] = 1;
    match(ctx);
    return ctx.scratch.emp.got[0][l];
  };
  close(hire(),0);
  pop.lit[g] = .5;
  updateQualifications(world,tables,LP,1);
  close(pop.qualifications[i],.48);
  close(hire(),.48*LP.PW[LP.op]);
  close(pop.n[dest*3+1],.48);
  close(pop.qualifications[i],0);
  close(hire(),0);
  const env = parseSave(serialiseSave(makeEnvelope(sim)));
  const loaded = openEnvelope(env,{tables,tablesHash:hash}).sim;
  assert.deepEqual(loaded.world.pop.qualifications,pop.qualifications);
  const ids = LP.ids;
  const model = workforceModel(tables,{arrays:{pHead:new Float64Array(P).fill(1)}},
    {ids:{states:['s'],nations:['n'],professions:ids},stateNation:[0],capital:[0]},0);
  const html = workforceHtml(model,new Set(['mechanics']));
  assert.match(html,/Machinists qualify 5× faster and Clerks 4×/);
  assert.doesNotMatch(html,/26 weeks/);
});
