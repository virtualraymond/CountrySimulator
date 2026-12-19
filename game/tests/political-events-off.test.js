// Debug switch: political events off (Raymond, 18 Dec 2026, "turn off all political events in the mean time, we need
// better control"). Off by default in every new game: no strikes, event modifiers, defiant actions or revolutions.
// The command turns them back on, and turning them off again ends what is running.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { eventsOff, EVENTS_OFF_START } from '../core/stages/politics.js';
import { COMMANDS } from '../core/politics/commands.js';
import { eventsHtml } from '../ui/screens/freight.js';

const sources = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];

async function game() {
  const { tables, hash } = await loadTables(sources);
  return createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
}

test('a new game has political events off: no strike or event modifier in the first 40 weeks', async () => {
  const sim = await game(), P = sim.world.politics;
  assert.equal(EVENTS_OFF_START, 1);
  assert.equal(eventsOff(P), true);
  let strikes = 0, mods = 0;
  for (let k = 0; k < 40; k++) { runWeek(sim, {}); strikes += P.strikes.length; mods += P.mods.length; }
  assert.equal(strikes, 0);
  assert.equal(mods, 0);
});

test('turned on, events run; turned off, running strikes end at once', async () => {
  const sim = await game(), w = sim.world, P = w.politics, alerts = [];
  const ctx = { world: w, tables: sim.tables, alert: (a) => alerts.push(a) };
  COMMANDS.debug_political_events(ctx, { kind: 'debug_political_events', args: { off: false } });
  assert.equal(eventsOff(P), false);
  // whether the economy brings a strike within two years is not this test's question: any event card or strike shows events run
  let ran = false;
  for (let k = 0; k < 104 && !ran; k++) { runWeek(sim, {}); ran = P.strikes.length > 0 || (w.events?.cards?.length ?? 0) > 0; }
  assert.ok(ran, 'events run with events on');
  if (!P.strikes.length) P.strikes.push({ state: 0, until: w.week + 10, code: 'L01' });   // a running strike for the switch to end
  COMMANDS.debug_political_events(ctx, { kind: 'debug_political_events', args: { off: true } });
  assert.equal(P.strikes.length, 0);
  assert.equal(P.mods.length, 0);
  const s = P.outMult.length;
  assert.ok(s > 0 && [...P.outMult].every((x) => x > 0), 'no state is left at zero output');
  assert.deepEqual(alerts, []);
});

test('events off: two years open no harvest card and the weather still moves the harvest; on, harvest cards open', async () => {
  const run = async (off) => {
    const sim = await game(), w = sim.world, seen = new Set();
    w.politics.eventsOff = off ? 1 : 0;
    for (let k = 0; k < 104; k++) {
      const out = runWeek(sim, {});
      for (const a of out?.alerts ?? sim.alerts ?? []) if (/^H\d\d$/.test(a.event ?? '')) seen.add(a.event);
      for (const c of w.events.cards) if (/^H\d\d$/.test(c.event)) seen.add(c.event);
    }
    return { seen, moved: [...w.harvest.q].some((q) => q !== 1) };
  };
  const off = await run(true), on = await run(false);
  assert.equal(off.seen.size, 0, `harvest cards with events off: ${[...off.seen]}`);
  assert.ok(off.moved, 'harvest quality still drawn with events off');
  assert.ok(on.seen.size > 0, 'harvest cards with events on');
});

test('Freight screen switch: shows the state, a pending change, and nothing without politics', () => {
  assert.match(eventsHtml(true), /data-events-off checked/);
  assert.match(eventsHtml(true), /events OFF/);
  assert.match(eventsHtml(false), /events on/);
  assert.match(eventsHtml(true, false), /turns on next week/);
  assert.equal(eventsHtml(null), '');
});

test('events off: two years open no event card of any kind but other nations\' diplomatic offers and a debt default', async () => {
  const sim = await game(), w = sim.world, seen = new Set();
  for (let k = 0; k < 104; k++) { runWeek(sim, {}); for (const c of w.events?.cards ?? []) seen.add(c.event); }
  const leaked = [...seen].filter((e) => !/^P5_/.test(e) && e !== 'M09');
  assert.deepEqual(leaked, [], `cards opened with events off: ${leaked}`);
});
