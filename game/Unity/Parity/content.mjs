import { createSim } from '../../core/tick.js';
import { makeEnvelope } from '../../saves/envelope.js';
import { GAME_VERSION } from '../../worker/host.js';
import { isDeepStrictEqual } from 'node:util';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { deepStrictEqual } from 'node:assert';
import { join, resolve } from 'node:path';
import { parseSave, checkEnvelope } from '../../saves/envelope.js';

const dir = resolve(process.argv[2]);
const selection = process.argv[3]?.match(/^--map=(americas|earth1836|aurelith)$/)?.[1];
if (process.argv.length > 4 || (process.argv[3] && !selection))
  throw Error('Expected content directory and optional --map=americas, --map=earth1836 or --map=aurelith');
const flags = selection ? ['--campaign-preview', '--seed-map=' + selection] : [];
const opts = { cwd: import.meta.dirname, stdio: 'inherit' };
execFileSync(process.execPath, ['../Tools/content.mjs', dir, '--simulation-only', '--interface-check', ...flags], opts);
execFileSync('dotnet', ['run', '-c', 'Release', '--', dir], opts);
if (!selection) for (let i = 1; i <= 9; i++) {
  const file = join(dir, 'ch' + i + '.json');
  const source = parseSave(await readFile(file, 'utf8'));
  const result = parseSave(await readFile(file + '.roundtrip', 'utf8'));
  checkEnvelope(result);
  deepStrictEqual(result, source);
  console.log('Chapter', i, 'matched');
}
import { MAPS } from '../Tools/campaigns.mjs';
import { DIFFS, playable, setupCommand } from '../../ui/screens/setup.js';
import { loadTables } from '../../data/load.js';

for (const map of MAPS) {
  if (selection && map.id !== selection) continue;
  const { tables: t, hash } = await loadTables([map.tables, map.map].map(p => new URL('../../' + p, import.meta.url)));
  const expected = playable(t.nations.rows).map(r => {
    const nation = r.id;
    const states = t.states.rows.filter(s => s.nation === nation || s.owner === nation ||
      s.nation === t.nations.index.get(nation)).map(s => s.id);
    const levels = new Map();
    if (t.states.rows[0].rings) {
      for (const b of t.startBuildings.rows) {
        if (t.states.rows[t.states.index.get(b.state)].nation !== nation) continue;
        levels.set(b.type, (levels.get(b.type) ?? 0) + b.levels);
      }
    }
    const industries = [...levels].sort((a,b) => b[1] - a[1]).slice(0,6)
      .map(([id, count]) => (t.buildings.rows[t.buildings.index.get(id)]?.name ?? id) + ' × ' + count);
    return { nation, states, commands: DIFFS.map(d => setupCommand(d.id, nation)), industries };
  });
  deepStrictEqual(JSON.parse(await readFile(join(dir, map.id + '.setup'), 'utf8')), expected);
  const nation = expected[0].nation;
  const sim = createSim({tables:t, tablesHash:hash, seed:'Port_42', network:map.id === 'earth1836' || map.id === 'americas'});
  sim.inbox.push({...setupCommand('hard', nation), seq:0});
  const reference = JSON.parse(JSON.stringify(makeEnvelope(sim, {nation, gameVersion:GAME_VERSION})));
  const campaign = parseSave(await readFile(join(dir, map.id + '.newgame'), 'utf8'));
  checkEnvelope(campaign);
  function compare(a, b, path) {
    if (isDeepStrictEqual(a,b)) return;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object')
      throw Error(path + ' differs ' + String(a).slice(0,40) + ' vs ' + String(b).slice(0,40));
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) compare(a[key], b[key], path + '.' + key);
    throw Error(path + ' shape differs');
  }
  compare(reference,parseSave(await readFile(join(dir,map.id+'.initial'),'utf8')),map.id+' initial');
  if (selection) {
    // A fresh native session applies opening orders and consumes random draws.
    // Compare that checkpoint to its reload, keeping the JS comparison pre-setup.
    const restored = parseSave(await readFile(join(dir,map.id+'.reloaded'),'utf8'));
    checkEnvelope(restored);
    for (const save of [campaign, restored]) {
      deepStrictEqual(save.nation, nation);
      deepStrictEqual(save.tablesHash, hash);
      deepStrictEqual(save.state.trade.network, reference.state.trade.network);
    }
    for (const field of ['week','startYear']) deepStrictEqual(restored.state[field], campaign.state[field]);
    deepStrictEqual(restored.rng, campaign.rng);
  } else compare(reference, campaign, map.id+' checkpoint');
  console.log(map.id, expected.length, 'playable nations and full opening matched');
}
