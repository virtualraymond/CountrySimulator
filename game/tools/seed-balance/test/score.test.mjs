import test from 'node:test';
import assert from 'node:assert/strict';
import {scoreOpening} from '../score.mjs';
import {propose} from '../search.mjs';

const states = [{id:'north'}, {id:'south'}];
const goods = [{id:'grain', basePrice:2, cover:2}, {id:'silk', basePrice:8, category:'luxury'}];
const row = overrides => ({
  state:0, good:'grain', price:2, offered:100, referenceSupply:100,
  homePosted:100, home:100, homeGot:100, inputPosted:0, inputs:0, inputGot:0,
  ...overrides
});
const score = (rows, original) => scoreOpening(rows, states, goods, original);

test('category limits exclude equality and inputs use industrial even for luxury goods', () => {
  const sample = extra => score([
    row({homeGot:99+extra}),
    row({good:'silk', homeGot:90+extra, inputs:100, inputPosted:100, inputGot:97+extra})
  ]).summary;
  assert.deepEqual(sample(0).failedCategories, ['essential','industrial','luxury']);
  assert.deepEqual(sample(.01).failedCategories, []);
});

test('local losses up to five percent pass when the category passes', () => {
  const sample = homeGot => score([row({homeGot}),
    row({state:1, homePosted:900, home:900, homeGot:900})]).summary;
  assert.equal(sample(95).pass, true);
  assert.equal(sample(94.99).failures, 1);
  assert.equal(sample(94.99).pass, false);
});

test('trade and stock purchases cannot dilute a shortage or change its base valuation', () => {
  const {summary} = score([row({price:80, homeGot:98, trade:1e6, tradeGot:1e6,
    restock:500, refillGot:500})]);
  assert.deepEqual(summary.categories.essential, {wanted:200, missing:4, rate:.02});
  assert.equal(summary.other.tradeGot, 1e6);
  assert.equal(summary.pass, false);
});

test('ineligible orders add no physical shortage and cannot verify an empty run', () => {
  const empty = row({home:0, homeGot:0});
  const {summary} = score([empty]);
  assert.equal(summary.checks, 0);
  assert.equal(summary.failures, 0);
  assert.equal(summary.categories.essential.rate, null);
  assert.equal(summary.pass, false);
  assert.equal(score([empty, row({state:1})]).summary.pass, true);
});

test('a price increase cannot cure shortages by shrinking purchases', () => {
  const original = score([row({homeGot:60})]).cells;
  const result = score([row({price:4, home:60, homeGot:60})], original);
  assert.deepEqual(result.blocked, [original[0].key]);
  assert.equal(result.summary.pass, false);
});

test('disappearing demand still needs original-price supply for the combined basket', () => {
  const inputs = {inputs:100, inputPosted:100, inputGot:100};
  const original = score([row({...inputs, homeGot:50})]).cells;
  const sample = referenceSupply => score([row({...inputs, homePosted:0, home:0,
    homeGot:0, price:8, offered:1000, referenceSupply})], original).summary;
  assert.equal(sample(189).pass, false);
  assert.equal(sample(190).pass, true);
});

function table(rows) {
  return {rows, index:new Map(rows.map((r,i) => [r.id,i]))};
}
const tables = {
  goods:table([...goods, {id:'water', local:true}]), states:table(states),
  buildings:table([{id:'well', start:true}]),
  methods:table([{id:'well.draw', outputs:[{good:'water', qty:5}]}]),
  startBuildings:table([{id:'north:well', levels:2, method:'well.draw'}])
};
const short = [row({homeGot:50}), row({good:'water', homeGot:50})];
const blocked = [JSON.stringify(['north','grain','home'])];

test('repeated proposals stabilize and escalation respects cover without mutating prior edits', () => {
  const initial = propose(short, tables, {});
  assert.deepEqual(initial, [
    {kind:'stock', state:'north', good:'grain', weekly:100, qty:125},
    {kind:'level', state:'north', type:'well', method:'well.draw', qty:12}
  ]);
  assert.deepEqual(propose(short, tables, {}, initial), initial);
  const next = propose(short, tables, {maxWeeks:4}, initial, blocked);
  assert.equal(next[0].qty, 200);
  assert.equal(initial[0].qty, 125);
  assert.deepEqual(propose(short, tables, {maxWeeks:4}, next, blocked), next);
});

test('locked stocks and building levels survive shortages and blocked demand', () => {
  const locked = propose(short, tables, {}).map(e => Object.freeze({...e, qty:3, locked:true}));
  assert.deepEqual(propose(short, tables, {}, locked, blocked), locked);
});

test('optimizer isolates a useful state when one supplier makes the full batch worse',async()=>{
  const {optimize}=await import('../optimizer.mjs');
  const initial={rows:[row({homeGot:50}),row({homeGot:50,state:1})],patch:[],
    score:{summary:{pass:false,excess:2},blocked:[]}};
  const evaluate=patch=>({...initial,patch,score:{summary:{pass:patch.length===1,excess:patch.length===1?0:4},blocked:[]}});
  const result=optimize({initial,tables,profile:{},evaluate,maxRounds:3,maxEvaluations:3});
  assert.equal(result.reason,'passed');
  assert.equal(result.best.patch.length,1);
  const limited=optimize({initial,tables,profile:{},evaluate,maxRounds:3,maxEvaluations:1});
  assert.equal(limited.reason,'evaluation budget');
  assert.equal(limited.best,initial);
});
