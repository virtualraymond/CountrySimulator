import { baseGauge, vsBase } from '../ui/kit/pricetip.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { marketModel, marketSummary, marketHtml, keep } from '../ui/screens/market.js';
import { goodFacts, goodCardHtml } from '../ui/screens/goodcard.js';

test('price gauge spans 25% to 175% and rounding cannot trigger a false shortage', () => {
  for (const [price, pos] of [[25,0],[100,50],[175,100]]) {
    assert.ok(baseGauge(price,100).includes(`<b style="left:${pos}.0%"`));
  }
  assert.match(vsBase(174.9,100), /&lt;\+75%/);
  assert.doesNotMatch(vsBase(175,100), /&lt;/);
});

function example(price) {
  const tables = { goods: { rows: [{ id:'grain', name:'Grain', basePrice:10 }] } };
  const store = {
    static: { ids:{ goods:['grain'], states:['A','B','C'] }, stateNation:[0,0,1], capital:[0] },
    snap: { arrays:{ goodsLocalBase:[10,20,10], price:[14,price,17.5], band:[1,0,1],
      supply:[3,2,0], demand:[4,2,2], fill:[.75,1,0] } },
  };
  const model = marketModel(store,tables,0);
  const row = model.categories[0].rows[0];
  const facts = goodFacts(store,tables,0,'grain');
  const card = goodCardHtml({ row, model, tables, facts });
  return {model,row,facts,card};
}

test('policy rationing and unmet orders below the local ceiling do not imply shortage', () => {
  const {model,row,card} = example(34.999);
  assert.equal(row.unfilled,1);
  assert.equal(row.band,0);
  assert.equal(keep(row,'short'),false);
  assert.equal(marketSummary(model).short,0);
  assert.match(card,/No local price has reached/);
});

test('noncapital shortage at exactly +75% opens local prices and counts the good once', () => {
  const {model,row,facts,card} = example(35);
  assert.equal(row.shortStates,1);
  assert.equal(keep(row,'short'),true);
  assert.equal(marketSummary(model).short,1);
  assert.deepEqual(facts.states.map(s => s.band),[0,1]);
  assert.match(marketHtml(model,'short'),/local shortage/);
  assert.match(card,/Multiple shortages apply this cut only once/);
});
