// From game/, node Unity/ForecastChecks/check.mjs | dotnet run --project Unity/ForecastChecks -c Release
import { readFile } from 'node:fs/promises';
import { loadTables, loadSource } from '../../data/load.js';
import { decodeValue } from '../../saves/codec.js';
import { methodOpen, stepOpen, lawForbidding } from '../../core/research/gates.js';
import { answerDetail } from '../../worker/detail.js';
import { staticOf, buildSnapshot } from '../../worker/snapshot.js';
import { predictCard } from '../../ui/screens/bpage.js';

const root = new URL('../../', import.meta.url);
const source = await readFile(new URL('Unity/Tools/views/buildings.mjs', root), 'utf8');
const linked = source.replaceAll("from '../core/", "from '" + new URL('core/', root).href);
const { methodInputs } = await import('data:text/javascript;base64,' + Buffer.from(linked).toString('base64'));
const sources = ['data/tables/', 'data/aurelith/'].map(p => new URL(p, root));
const { tables } = await loadTables(sources);
const raw = Object.assign({}, ...(await Promise.all(sources.map(loadSource))).map(s => s.raw));
for (const key in raw) raw[key].rows = tables[key].rows;
console.log(JSON.stringify(raw));

const world = decodeValue(JSON.parse(await readFile(new URL('data/tutorial/ch1.json', root), 'utf8'))).state;
const sim = { world, tables, inbox: [] };
const store = { static: staticOf(sim), snap: buildSnapshot(sim) };
const inputs = Object.assign({}, ...tables.nations.rows.map((_, n) => methodInputs(sim, n)));
for (const [key, local] of Object.entries(inputs)) {
  const n = world.states.nation[key];
  local.locked = [...tables.methods.rows.filter(r => !methodOpen(world, tables, n, r.id)),
    ...tables.methodsteps.rows.filter(r => !stepOpen(world, tables, n, r) || lawForbidding(world, tables, n, r) || (r.river && !tables.states.rows[key].river))].map(r => r.id);
}
console.log(JSON.stringify(inputs));
for (const [id, b] of world.buildings.entries()) {
  if (!b.method || b.plot) continue;
  const mc = answerDetail({ sim, me: world.states.nation[b.state] }, { what: 'building', id }).methods;
  if (!mc) continue;
  for (const group of mc.groups) {
    const current = group.cards.find(c => c.current);
    if (!current) continue;
    for (const option of group.cards) {
      const p = predictCard(option, current, store, tables, { stateIdx: b.state }, b.capacity);
      console.log(JSON.stringify({ state: b.state, capacity: b.capacity, current: current.mix, target: option.mix, option: option.id, open: option.open,
        balance: p.balance, made: p.made, used: p.used, jobs: p.jobs }));
    }
  }
}
