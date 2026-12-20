// Code map check: the area pages in docs/ledger/map/ (Kingdom Simulator folder) are the living index of this code.
// Fails when a code file has no line in any page, or a page names a path that no longer exists.
// A page covers a file by its path or file name in backticks, or covers a whole folder with `folder/*`.
// node tools/map-check.mjs [mapDir]   (default: the workspace map in the user profile; LON_MAP_DIR overrides)
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const GAME = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_MAP_DIR = process.env.LON_MAP_DIR ||
  join(homedir(), 'OneDrive', 'Desktop', 'Kingdom Simulator', 'docs', 'ledger', 'map');
const ROOTS = ['Unity/', 'core/', 'ui/', 'worker/', 'saves/', 'tables/', 'maps/', 'harness/', 'tools/', 'tutorial/', 'data/'];
const CODE = /\.(js|mjs|css|html|py|cs|csproj|asmdef|shader|uss|uxml|tss|ps1)$/;

export function checkMap(mapDir = DEFAULT_MAP_DIR) {
  const pages = readdirSync(mapDir).filter(f => /^code-.*\.md$/.test(f));
  const text = pages.map(f => readFileSync(join(mapDir, f), 'utf8')).join('\n');
  const ticks = [...text.matchAll(/`([^`\s]+)`/g)].map(m => m[1]);
  const named = new Set(ticks);
  const names = new Set(ticks.map(t => basename(t)));
  const folders = ticks.filter(t => t.endsWith('/*')).map(t => t.slice(0, -1));
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: GAME, encoding: 'utf8' })
    .split('\n').filter(f => CODE.test(f) && (f === 'index.html' || ROOTS.some(r => f.startsWith(r))) && existsSync(join(GAME, f)));
  const unlisted = files.filter(f => !named.has(f) && (f.startsWith('Unity/') || !names.has(basename(f))) && !(named.has('Unity/Assets/*.tss') && /^Unity\/Assets\/[^/]+\.tss$/.test(f)) &&
    !folders.some(d =>
    d === 'Unity/*Checks/' ? /^Unity\/[^/]+Checks\//.test(f) : f.startsWith(d)));
  const gone = [...named].filter(t => ROOTS.some(r => t.startsWith(r)) && CODE.test(t) && !/[*<]/.test(t) && !existsSync(join(GAME, t)));
  return { pages, files: files.length, unlisted, gone };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = checkMap(process.argv[2] || DEFAULT_MAP_DIR);
  for (const f of r.unlisted) console.log('no map line: ' + f);
  for (const f of r.gone) console.log('map names a missing file: ' + f);
  console.log(`${r.files} code files, ${r.unlisted.length} unlisted, ${r.gone.length} missing`);
  process.exitCode = r.unlisted.length || r.gone.length ? 1 : 0;
}
