// node Unity/Parity/player-saves.mjs CONTENT CAPTURE [--earth] [--restore] [--months=2 [--through=3] [--follow]]
// --earth checks the fullscreen USA Earth 1836 run. Default remains Aurelith.
// --months checks each settlement and its reasons and alerts from January.
// --through=N stops after the first N settlements. Omit for the entire period.
// --follow runs once alongside Unity in a fresh CAPTURE directory. Unity writes
// LedgerWeekN.done after closing both JSON files for settlement N. Week 1 also
// covers the opening and daily captures. A separate --restore file must be ready.
// Replay always stops after the first settlement, including on a longer run.
// --restore also requires the player's LedgerResumed.json after its day-six reload.
import {readFileSync, statSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {join, resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {createSim, runInterimDay, runWeek} from '../../core/tick.js';
import {MONTH_WEEKS} from '../../core/state.js';
import {saveSnapshot, openEnvelope, checkEnvelope} from '../../saves/envelope.js';
import {encodeTyped} from '../../saves/codec.js';
import {setupCommand} from '../../ui/screens/setup.js';
import {GAME_VERSION} from '../../worker/host.js';

const {positionals, values} = parseArgs({allowPositionals:true, options:{
  earth:{type:'boolean'}, restore:{type:'boolean'}, months:{type:'string'},
  through:{type:'string'}, follow:{type:'boolean'}, phase:{type:'string'}
}});
const [content, directory, map = values.earth ? 'earth1836' : 'aurelith'] = positionals;
assert.ok(directory && positionals.length <= 3, 'Expected CONTENT CAPTURE [map]');
assert.ok(map === 'earth1836' || (!values.earth && map === 'aurelith'), 'Expected earth1836 or aurelith');
const root = resolve(content), output = resolve(directory);
const months = values.months === undefined ? 0 : Number(values.months);
if (values.months !== undefined)
  assert.ok(Number.isInteger(months) && months >= 1 && months <= MONTH_WEEKS.length, 'Expected --months=1 through 12');
const weeks = months ? MONTH_WEEKS.slice(0,months).reduce((sum,n)=>sum+n,0) : 1;

if (values.through !== undefined || values.follow) assert.ok(months, '--through and --follow require --months');
const through = values.through === undefined ? weeks : Number(values.through);
assert.ok(Number.isInteger(through) && through >= 1 && through <= weeks, 'Expected --through=1 through '+weeks);

// The fresh browser world and the migration reader's fresh defaults are large.
// Exit each child before starting the next so live campaigns never overlap.
if (!values.phase) {
  for (const phase of ['forward','replay'])
    execFileSync(process.execPath, [...process.execArgv, ...process.argv.slice(1), '--phase='+phase],
      {stdio:'inherit', windowsHide:true});
} else {
  assert.ok(['forward','replay'].includes(values.phase));
  if (values.follow) await waitForWeek(1); // Avoid loading Earth before the first capture.
  await run(values.phase);
}

async function waitForWeek(week) {
  const marker = join(output,'LedgerWeek'+week+'.done');
  const deadline = performance.now() + 45*60*1000;
  let waiting = false;
  while (true) {
    const ready = statSync(marker,{throwIfNoEntry:false});
    if (ready) {
      assert.ok(ready.isFile(), 'Expected a file at '+marker);
      return;
    }
    if (!waiting) console.log('Waiting for completed player capture', marker);
    waiting = true;
    if (performance.now() >= deadline) throw Error('Timed out after 45 minutes waiting for '+marker);
    await sleep(5000);
  }
}

function read(file) {
  const text = readFileSync(file,'utf8');
  return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
}

// Compare saveSnapshot directly, encoding one typed column at a time. Plain
// JSON drops undefined properties and writes either signed zero as 0. Typed
// data must match the browser's encoding, including every bit and sparse page.
function compare(actual, expected, path) {
  if (actual === expected) return;
  if (ArrayBuffer.isView(expected)) return compare(actual, encodeTyped(expected), path);
  if (Array.isArray(expected) && Array.isArray(actual)) {
    assert.equal(actual.length, expected.length, path+'.length');
    for (let i=0; i<expected.length; i++) compare(actual[i], i in expected ? expected[i] : null, path+'['+i+']');
    return;
  }
  if (expected && typeof expected === 'object' && !Array.isArray(expected) &&
      actual && typeof actual === 'object' && !Array.isArray(actual)) {
    for (const key of Object.keys(expected)) {
      if (expected[key] === undefined) continue;
      if (!Object.hasOwn(actual,key)) throw Error(path+'.'+key+' missing from player save');
      compare(actual[key], expected[key], path+'.'+key);
    }
    for (const key of Object.keys(actual))
      if (!Object.hasOwn(expected,key) || expected[key] === undefined) throw Error(path+'.'+key+' extra in player save');
    return;
  }
  function show(v) {
    if (Array.isArray(v)) return 'array length '+v.length;
    if (v && typeof v === 'object') return 'object';
    return String(v).slice(0,80);
  }
  if (typeof actual === 'string' && typeof expected === 'string') {
    let i = 0;
    while (i < actual.length && actual[i] === expected[i]) i++;
    throw Error(path+' differs at character '+i+': player '+actual.slice(i,i+32)+' browser '+expected.slice(i,i+32));
  }
  throw Error(path+': player '+show(actual)+' browser '+show(expected));
}

async function run(phase) {
  const tablesHash = read(join(root,'catalog.json')).find(m=>m.id===map).hash;
  const tables = read(join(root,map+'.runtime.json'));
  for (const t of Object.values(tables)) t.index = new Map(t.rows.map((row,i)=>[row.id,i]));
  function capture(name) {
    const save = read(join(output,'Ledger'+name+'.json'));
    checkEnvelope(save);
    assert.equal(save.tablesHash, tablesHash, name+' map hash');
    if (map === 'earth1836') assert.equal(save.nation, 'usa', name+' nation');
    return save;
  }
  let nation;
  function check(name, sim, actual = capture(name)) {
    compare(actual, saveSnapshot(sim, {nation, gameVersion:GAME_VERSION}), name);
    console.log(map, nation, phase, name, 'matched browser save including all arrays, pending commands and random streams');
  }
  // Keep the player save local to each comparison. In particular do not hold
  // the opening or daily JSON while settling the weekly simulation.
  function start() {
    const opening = capture('Opening');
    const {seed} = opening;
    nation = opening.nation;
    const network = !!opening.state.trade.network;
    const difficulty = opening.inbox[0].args.difficulty;
    console.log(map, nation, 'seed', seed, 'network', network, 'difficulty', difficulty);
    const sim = createSim({tables, tablesHash, seed, network});
    sim.inbox.push({...setupCommand(difficulty,nation),seq:0});
    check('Opening', sim, opening);
    return sim;
  }
  function resume() {
    const daily = capture('Daily');
    nation = daily.nation;
    assert.equal(daily.state.dayOfWeek, 6);
    return openEnvelope(daily, {tables, tablesHash}).sim;
  }
  const sim = phase === 'forward' ? start() : resume();
  if (phase === 'forward') {
    sim.openingCount = sim.inbox.length;
    for (let day=0; day<6; day++) runInterimDay(sim);
    check('Daily', sim);
  }
  // Discard scratch and the event capture before parsing the much larger save.
  // Only the one live browser simulation carries over from week to week.
  function settle(week) {
    const {reasons} = runWeek(sim);
    const alerts = sim.world.alerts.splice(0);
    assert.equal(sim.world.week,week,phase+' settlement');
    if (months) {
      const events = read(join(output,'LedgerEvents'+week+'.json'));
      compare(events, {reasons,alerts}, phase+'.week'+week+'.events');
    }
    return [reasons.length,alerts.length];
  }
  const last = phase === 'forward' ? through : 1;
  for (let week=1; week<=last; week++) {
    if (values.follow && week > 1) await waitForWeek(week);
    const [reasons,alerts] = settle(week);
    check(week===1 ? 'Weekly' : 'Week'+week, sim);
    if (months) console.log(map, nation, phase, 'week', week, 'matched', reasons, 'reasons and', alerts, 'alerts');
  }
  if (phase === 'replay' && values.restore) check('Resumed', sim);
}
