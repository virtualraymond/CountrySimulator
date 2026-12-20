// dotnet build Unity/SaveReaderChecks -c Release
// node Unity/SaveReaderChecks/exports.mjs CONTENT
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {runInterimDay, runWeek} from '../../core/tick.js';
import {openEnvelope, makeEnvelope, serialiseSave, SAVE_VERSION} from '../../saves/envelope.js';
import {createFileStorage} from '../../saves/file-storage.js';
import {manualSlot, saveToSlot, loadFromSlot, exportSave, importSave} from '../../saves/storage.js';
import {compare} from '../NativeChecks/compare.mjs';

const content = resolve(process.argv[2]);
const read = name => readFileSync(join(content, name));
const parent = join(tmpdir(), process.env.CODEX_THREAD_ID ?? 'ledger-session');
mkdirSync(parent, {recursive:true});
const dll = join(import.meta.dirname, 'bin/Release/net8.0/SaveReaderChecks.dll');

async function check(id, root) {
  const write = (name, data) => writeFileSync(join(root, name), data);
  const storage = createFileStorage(root);
  const tables = JSON.parse(read(id+'.runtime.json'));
  for (const table of Object.values(tables)) table.index = new Map(table.rows.map((r,i) => [r.id,i]));
  const opening = JSON.parse(gunzipSync(read(id+'.opening.gz')));
  const {tablesHash, gameVersion} = opening;
  const nation = tables.nations.rows.find(n => n.playable !== false && n.id !== 'unclaimed').id;
  const opts = {tables, tablesHash};
  const {sim} = openEnvelope(opening, opts);
  const order = (paused, seq) => ({kind:'set_works_pause', nation, seq, args:{paused, receiptId:'browser-'+seq}});
  sim.inbox.push(order(true, 0));
  sim.openingCount = sim.inbox.length;
  for (let day = 1; day <= 6; day++) {
    runInterimDay(sim);
    if (day === 1) sim.inbox.push(order(false, 1));
    const save = makeEnvelope(sim, {nation, gameVersion});
    // Browser v2 has one save schema. Older v2 releases lacked fields within that schema.
    if (day === 2 || day === 5) {
      save.tablesHash = day === 2 ? 'older-table-revision' : null;
      delete save.state.flows.treasuryDepositLoss;
      delete save.state.fiscal.landPerWorker;
      delete save.state.trade.soldAvg;
      delete save.state.politics.moodHistory;
    }
    const file = await exportSave(save);
    write('day'+day+'.lonsave', file.bytes);
    if (day !== 1) continue;
    await saveToSlot(storage, manualSlot(1), save, {map:id});
    write('plain.json', serialiseSave(save));
    write('name.txt', file.name);
    for (const [name, data] of Object.entries({
      v1:{fv:1}, future:{...save, saveVersion:SAVE_VERSION+1}, gap:{...save, saveVersion:0}
    })) {
      assert.throws(() => openEnvelope(data, opts));
      write(name+'.json', JSON.stringify(data));
    }
    write('unknown.json', serialiseSave({...save, tablesHash:'unknown', ids:{...save.ids,
      states:save.ids.states.map(s => 'unknown-'+s)}}));
    const other = JSON.parse(read('catalog.json')).find(m => m.id !== id);
    write('conflict.json', serialiseSave({...save, tablesHash:other.hash}));
  }
  execFileSync('dotnet', [dll, content, 'exports', root], {stdio:'inherit', windowsHide:true});
  const metadata = await storage.list();
  for (let day = 1; day <= 6; day++) {
    const src = await importSave(readFileSync(join(root, 'day'+day+'.lonsave')));
    const {sim: replay} = openEnvelope(src, opts);
    async function match(slot, step) {
      const actual = await loadFromSlot(storage, manualSlot(slot));
      const expected = JSON.parse(serialiseSave(makeEnvelope(replay, {nation, gameVersion})));
      const entry = metadata.find(m => m.slot === manualSlot(slot));
      assert.deepEqual(entry.meta.date, expected.date, id+' '+step+' slot date');
      compare(actual, expected, id+' day '+day+' '+step);
    }
    await match(day+1, 'restored');
    runWeek(replay);
    replay.world.alerts.splice(0);
    assert.equal(replay.inbox.at(-1).seq, 1);
    await match(day+7, 'settled');
    if (day === 6) {
      runWeek(replay);
      replay.world.alerts.splice(0);
      assert.ok(!replay.inbox.some(c => c.seq === 1));
      await match(14, 'deferred');
    }
  }
  console.log(id, 'browser slots, gzip and plain exports, six partial weeks, legacy fields and late orders matched');
}

for (const id of ['mid12','aurelith']) {
  const root = mkdtempSync(join(parent, 'save-exports-'));
  try { await check(id, root); }
  finally { rmSync(root, {recursive:true, force:true}); }
}
