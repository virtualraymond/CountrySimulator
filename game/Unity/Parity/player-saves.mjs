// node Unity/Parity/player-saves.mjs CONTENT CAPTURE [--earth] [--restore]
// --earth checks the fullscreen USA Earth 1836 run. Default remains Aurelith.
// --restore also requires the player's LedgerResumed.json after its day-six reload.
import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {createSim, runInterimDay, runWeek} from '../../core/tick.js';
import {saveSnapshot, openEnvelope, checkEnvelope} from '../../saves/envelope.js';
import {encodeTyped} from '../../saves/codec.js';
import {setupCommand} from '../../ui/screens/setup.js';
import {GAME_VERSION} from '../../worker/host.js';

const {positionals, values} = parseArgs({allowPositionals:true, options:{
  earth:{type:'boolean'}, restore:{type:'boolean'}, phase:{type:'string'}
}});
const [content, directory, map = values.earth ? 'earth1836' : 'aurelith'] = positionals;
assert.ok(directory && positionals.length <= 3, 'Expected CONTENT CAPTURE [map]');
assert.ok(map === 'earth1836' || (!values.earth && map === 'aurelith'), 'Expected earth1836 or aurelith');
const root = resolve(content), output = resolve(directory);

// The fresh browser world and the migration reader's fresh defaults are large.
// Exit each child before starting the next so live campaigns never overlap.
if (!values.phase) {
  for (const phase of ['forward','replay'])
    execFileSync(process.execPath, [...process.execArgv, ...process.argv.slice(1), '--phase='+phase],
      {stdio:'inherit', windowsHide:true});
} else {
  assert.ok(['forward','replay'].includes(values.phase));
  run(values.phase);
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

function run(phase) {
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
  runWeek(sim);
  sim.world.alerts.splice(0);
  check('Weekly', sim);
  if (phase === 'replay' && values.restore) check('Resumed', sim);
}
