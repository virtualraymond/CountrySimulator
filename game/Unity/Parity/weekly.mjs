// Keep the minimal browser clock regression. Its lawless fixture has no
// politics, so exercise the native campaign with the full Aurelith rules.
import { createSim, runInterimDay, runWeek } from '../../core/tick.js';
import { makeEnvelope, openEnvelope } from '../../saves/envelope.js';
import { loadTables } from '../../data/load.js';
import { GAME_VERSION } from '../../worker/host.js';
import { MAPS } from '../../ui/session.js';
import { compare } from '../NativeChecks/compare.mjs';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';

const opts = { cwd: import.meta.dirname, stdio: 'inherit', windowsHide: true };
execFileSync(process.execPath, ['--test', '--test-name-pattern',
  '^(browser clock:|midweek saves resume|save each partial month-end day)', '../../tests/worker-shell.test.js'], opts);

const dir = resolve(process.argv[2]);
const map = MAPS.find(m => m.id === 'aurelith');
const { tables, hash: tablesHash } = await loadTables([map.tables, map.map].map(path => new URL('../../' + path, import.meta.url)));
const nation = tables.nations.rows[0].id;
const snapshot = sim => JSON.stringify(makeEnvelope(sim, { nation, gameVersion: GAME_VERSION }));
function settle(sim) {
  runWeek(sim);
  sim.world.alerts.splice(0);
}
async function check(root, network) {
  const sim = createSim({ tables, tablesHash, seed: '7', network });
  const mode = network ? 'Network' : 'Standard';
  await writeFile(join(root, 'initial.json'), snapshot(sim));
  execFileSync('dotnet', ['run', '-c', 'Release', '--', root, 'weekly'], opts);
  async function match(name, expected) {
    compare(JSON.parse(await readFile(join(root, name + '.json'))), JSON.parse(snapshot(expected)), mode + ' ' + name);
  }
  for (let week = 0; week < 13; week++) {
    if (week === 3) {
      const { sim: probe } = openEnvelope(JSON.parse(snapshot(sim)), { tables, tablesHash });
      const order = (on, seq) => ({ kind: 'debug_free_freight', nation, args: { on, receiptId: 'desktop-' + seq }, seq });
      probe.inbox.push(order(true, 0));
      probe.openingCount = probe.inbox.length;
      for (let d = 0; d < 6; d++) {
        runInterimDay(probe);
        if (d === 0) probe.inbox.push(order(false, 1));
        await match('interim-' + d, probe);
      }
      settle(probe);
      await match('settled', probe);
      for (let day = 1; day <= 6; day++) await match('resume-' + day, probe);
      settle(probe);
      await match('deferred', probe);
    }
    settle(sim);
    await match('week-' + week, sim);
  }
  console.log(mode, 'Aurelith matched 13 weekly saves, six month-end saves and resumes, opening and deferred orders');
}
for (const network of [false, true]) {
  const root = await mkdtemp(join(dir, 'clock-'));
  try { await check(root, network); }
  finally { await rm(root, { recursive: true, force: true }); }
}
