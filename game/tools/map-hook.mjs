// Claude Code PostToolUse hook (Write|Edit), set in the Kingdom Simulator project's .claude/settings.local.json.
// When the written file is a code file of this game with no line in the code map (docs/ledger/map/code-*.md),
// exits 2 with a note on stderr, which Claude reads, so the map line is added in the same session. Silent otherwise.
import { relative, isAbsolute } from 'node:path';
import { existsSync } from 'node:fs';
import { checkMap, DEFAULT_MAP_DIR } from './map-check.mjs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const GAME = join(dirname(fileURLToPath(import.meta.url)), '..');
let raw = '';
for await (const chunk of process.stdin) raw += chunk;
let file = '';
try { const j = JSON.parse(raw); file = j.tool_input?.file_path || j.tool_response?.filePath || ''; } catch { process.exit(0); }
if (!file || !isAbsolute(file) || !existsSync(DEFAULT_MAP_DIR)) process.exit(0);
const rel = relative(GAME, file).split('\\').join('/');
if (rel.startsWith('..') || isAbsolute(rel) || !/\.(js|mjs|css|html|py)$/.test(rel)) process.exit(0);
const r = checkMap();
if (r.unlisted.includes(rel)) {
  process.stderr.write(`Code map: ${rel} has no line in docs/ledger/map/ (see CODE.md for the area page). ` +
    `Add one line saying what it does and its main functions, in the Kingdom Simulator folder, in this session.\n`);
  process.exit(2);
}
