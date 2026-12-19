// A building-type link (a good's Applications tiles, Sold by / Bought by rows, right-click) opens your biggest building of that
// type on its page, never the general Buildings panel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { siteOfType } from '../ui/screens/building.js';

const store = {
  static: { stateNation: [0, 0, 1] },
  snap: { arrays: { bLevels: [1, 9, 2, 5, 0, 3] } },
  lists: { buildings: [
    { id: 10, type: 'paper_mill', state: 0 },
    { id: 11, type: 'paper_mill', state: 2 },                 // a foreign one, bigger: not yours
    { id: 12, type: 'textile_mill', state: 0 }, { id: 13, type: 'textile_mill', state: 1 },
    { id: 14, type: 'farm', state: 0, into: 15 }, { id: 15, type: 'farm', state: 1 },   // absorbed record is no building
  ] },
};

test('a type link opens your one building of it', () => {
  assert.equal(siteOfType(store, 0, 'paper_mill'), 10);
  assert.equal(siteOfType(store, 0, 'farm'), 15);
});
test('with several, the biggest one', () => assert.equal(siteOfType(store, 0, 'textile_mill'), 13));
test('none: null (the caller opens Construction)', () => assert.equal(siteOfType(store, 0, 'steel_mill'), null));
