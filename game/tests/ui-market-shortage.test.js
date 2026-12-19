import { baseGauge, vsBase } from '../ui/kit/pricetip.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { marketModel, marketSummary, marketHtml, keep } from '../ui/screens/market.js';
import * as market from '../ui/screens/market.js';
import { goodFacts, goodCardHtml } from '../ui/screens/goodcard.js';

test('price gauge keeps its 25% to 175% drawing scale; a price near +75% is not marked as a shortage', () => {
  for (const [price, pos] of [[25,0],[100,50],[175,100]]) {
    assert.ok(baseGauge(price,100).includes(`<b style="left:${pos}.0%"`));
  }
  // 18 Dec 2026: no price ceiling any more, so vsBase never marks a near-ceiling price with '<'.
  assert.doesNotMatch(vsBase(174.9,100), /&lt;/);
  assert.match(vsBase(174.9,100), /\+75%/);
  assert.doesNotMatch(vsBase(175,100), /&lt;/);
});

function example(price, band = [0,0,1]) {
  const tables = { goods: { rows: [{ id:'grain', name:'Grain', basePrice:10 }] } };
  const store = {
    static: { ids:{ goods:['grain'], states:['A','B','C'] }, stateNation:[0,0,1], capital:[0] },
    snap: { arrays:{ goodsLocalBase:[10,20,10], price:[14,price,17.5], band,
      supply:[3,2,0], demand:[4,2,2], fill:[.75,1,0] } },
  };
  const model = marketModel(store,tables,0);
  const row = model.categories[0].rows[0];
  const facts = goodFacts(store,tables,0,'grain');
  const card = goodCardHtml({ row, model, tables, facts });
  return {model,row,facts,card};
}

// 18 Dec 2026: shortage = the book was rationed (band 1), not a price level; unmet orders at band 0 are no shortage.
test('unmet orders that were not rationed (band 0) do not imply shortage, whatever the price', () => {
  const {model,row,card} = example(40);
  assert.equal(row.unfilled,1);
  assert.equal(row.band,0);
  assert.equal(marketSummary(model).short,0);
  assert.match(card,/No state was rationed/);
});

test('noncapital shortage (band 1) is counted once; the national table shows no price flags', () => {
  const {model,row,facts,card} = example(20, [0,1,1]);
  assert.equal(row.shortStates,1);
  assert.equal(marketSummary(model).short,1);
  assert.deepEqual(facts.states.map(s => s.band),[0,1]);
  assert.doesNotMatch(marketHtml(model,'all'),/local shortage|at ceiling/);
  assert.match(card,/Multiple shortages apply this cut only once/);
});

// 19 Dec 2026: a row marked short shows the price where it is short (+75%), not the capital's calmer price.
test('a good short only outside the capital shows that state\'s ceiling price in its row', () => {
  const {model,row} = example(35, [0,1,1]);
  assert.equal(row.shortAt.name !== undefined, true); assert.equal(row.shortAt.price, 35);
  const html = marketHtml(model,'short');
  assert.match(html, /\+?75%/); assert.match(html, /Short in [^:]*: the price there is at its \+75% ceiling/);
  const calm = example(35, [1,0,1]).row; assert.equal(calm.shortAt, null, 'capital short: the capital price already is the ceiling');
});

// 18 Dec 2026: the head plate's "goods short" and the rows' warning mark are one rule (price at the ceiling in a state, 19 Dec 2026); priced-out orders carry no mark.
test('goods short counts exactly the rows marked short, and its tile filters the list to them', () => {
  const { summaryHtml } = market;
  const calm = example(40);   // unfilled orders, nothing rationed: priced out
  const calmHtml = marketHtml(calm.model, 'all');
  assert.match(calmHtml, /mk-po/); assert.match(calmHtml, /Not short: the price is below its ceiling/);
  assert.doesNotMatch(calmHtml, /label="short"|aria-label="short"/);
  assert.doesNotMatch(summaryHtml(calm.model, marketSummary(calm.model)), /data-filter="short"/, 'nothing short: the tile is no button');
  const tight = example(20, [0, 1, 1]);
  assert.equal(keep(tight.row, 'short'), true); assert.equal(keep(calm.row, 'short'), false);
  assert.match(marketHtml(tight.model, 'short'), /data-key="grain"/);
  assert.doesNotMatch(marketHtml(calm.model, 'short'), /data-key="grain"/);
  assert.match(marketHtml(tight.model, 'all'), /Short in a state of yours: the price is at its \+75% ceiling/);
  assert.match(summaryHtml(tight.model, marketSummary(tight.model)), /data-filter="short"/);
});

test('before the first week the head plate says so instead of dashes; columns carry a week unit', () => {
  const { summaryHtml } = market;
  const { model } = example(20);
  const html = summaryHtml(model, { ...marketSummary(model), sold: 0 });
  assert.equal((html.match(/after week 1/g) ?? []).length, 2, 'GDP and Balance');
  assert.match(marketHtml(model, 'all'), /Sell \/wk/);
});
