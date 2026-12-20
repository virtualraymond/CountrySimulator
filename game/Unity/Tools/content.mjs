// Build the player content from the same ordered, migrated rows the browser uses.
import { mkdir, writeFile, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DIFFS } from '../../ui/screens/setup.js';
import { FORK_NAMES, START } from '../../ui/screens/paths.js';
import { MAPS } from '../../ui/session.js';
import { loadSource, loadTables } from '../../data/load.js';
import { canonicalJson, hashText } from '../../core/hash.js';

const target = process.argv[2] ?? fileURLToPath(new URL('../Assets/StreamingAssets/Ledger/', import.meta.url));
await mkdir(target, { recursive: true });
const catalog = [];
for (const {id, name, tables, map} of MAPS) {
  const sources = [tables, map].map(path => new URL('../../' + path, import.meta.url));
  const loaded = await loadTables(sources);
  const raw = Object.assign({}, ...(await Promise.all(sources.map(loadSource))).map(s => s.raw));
  for (const key in raw) raw[key].rows = loaded.tables[key].rows;
  const body = canonicalJson(raw);
  if (hashText(body) !== loaded.hash) throw Error('Table hash mismatch for ' + id);
  await writeFile(join(target, id + '.json'), body);
  catalog.push({id, name, hash: loaded.hash});
  console.log(id, loaded.hash, loaded.tables.nations.rows.length, loaded.tables.states.rows.length);
}
for (let i = 1; i <= 9; i++) {
  const file = 'ch' + i + '.json';
  await copyFile(new URL('../../data/tutorial/' + file, import.meta.url), join(target, file));
}
await writeFile(join(target, 'catalog.json'), JSON.stringify(catalog));
await writeFile(join(target, 'setup.json'), JSON.stringify({ difficulties: DIFFS, forks: FORK_NAMES, starts: START }));
