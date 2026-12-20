import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { deepStrictEqual } from 'node:assert';
import { join, resolve } from 'node:path';
import { parseSave, checkEnvelope } from '../../saves/envelope.js';

const dir = resolve(process.argv[2]);
const opts = { cwd: import.meta.dirname, stdio: 'inherit' };
execFileSync(process.execPath, ['../Tools/content.mjs', dir], opts);
execFileSync('dotnet', ['run', '-c', 'Release', '--', dir], opts);
for (let i = 1; i <= 9; i++) {
  const file = join(dir, 'ch' + i + '.json');
  const source = parseSave(await readFile(file, 'utf8'));
  const result = parseSave(await readFile(file + '.roundtrip', 'utf8'));
  checkEnvelope(result);
  deepStrictEqual(result, source);
  console.log('Chapter', i, 'matched');
}
