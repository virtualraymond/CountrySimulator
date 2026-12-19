// A building-type link (a good's Applications tiles, Sold by / Bought by rows) opens your one building of that type on its page,
// not the general Buildings panel; with several it stays the Buildings panel unfolded at that type.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { soleSiteOf } from '../ui/screens/building.js';

const store = {
  static: { stateNation: [0, 0, 1] },
  lists: { buildings: [
    { id: 10, type: 'paper_mill', state: 0 },
    { id: 11, type: 'paper_mill', state: 2 },                 // a foreign one: not yours
    { id: 12, type: 'textile_mill', state: 0 }, { id: 13, type: 'textile_mill', state: 1 },
    { id: 14, type: 'farm', state: 0, into: 15 }, { id: 15, type: 'farm', state: 1 },   // absorbed record is no building
  ] },
};

test('one building of the type opens its page', () => {
  assert.equal(soleSiteOf(store, 0, 'paper_mill'), 10);
  assert.equal(soleSiteOf(store, 0, 'farm'), 15);
});
test('several or none keep the Buildings panel', () => {
  assert.equal(soleSiteOf(store, 0, 'textile_mill'), null);
  assert.equal(soleSiteOf(store, 0, 'steel_mill'), null);
});
