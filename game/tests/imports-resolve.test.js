// Every relative import in the game's own code names a file that exists. A wrong path (a helper moved between ui/kit and
// ui/screens) stops the whole UI loading in the browser, while node tests that never import that module stay green.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

test('every relative import in ui/, core/ and worker/ resolves to a file', () => {
  const bad = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (p.endsWith('.js')) for (const m of fs.readFileSync(p, 'utf8').matchAll(/(?:from|import)\s*\(?\s*'(\.{1,2}\/[^']+)'/g)) if (!fs.existsSync(path.resolve(d, m[1]))) bad.push(`${path.relative(root, p)} -> ${m[1]}`);
  } };
  for (const d of ['ui', 'core', 'worker']) walk(path.join(root, d));
  assert.deepEqual(bad, []);
});
