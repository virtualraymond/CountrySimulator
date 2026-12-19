// Tiny static dev server for the v2 game folder (no dependencies).
//   node tools/serve.js [port]      default port 8790, serves lon/v2/game on http://127.0.0.1:<port>/
// POST /log: the play log (worker/playlog.js, docs/ledger/LOGS.md). Body { session, files: { meta|nations|states|events|builds: [line] } };
// each file's lines are appended to lon/v2/logs/<session>/<file>.jsonl (outside the served folder). A file stops growing at
// LOG_FILE_MAX bytes (one 'capped' line is written); a body over LOG_BODY_MAX is refused.
import { createServer } from 'node:http';
import { readFile, stat, mkdir, appendFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, sep, extname, join } from 'node:path';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = Number(process.argv[2] || process.env.PORT || 8790);
export const LOG_ROOT = resolve(ROOT, '..', 'logs');
export const LOG_FILES = Object.freeze(['meta', 'nations', 'states', 'events', 'builds']);
export const LOG_FILE_MAX = 200 * 1024 * 1024;   // a 64-year game writes about 60 MB of state lines
export const LOG_BODY_MAX = 8 * 1024 * 1024;

const readBody = (req) => new Promise((ok, bad) => {
  const parts = []; let n = 0;
  req.on('data', (c) => { n += c.length; if (n > LOG_BODY_MAX) { bad(new Error('too large')); req.destroy(); } else parts.push(c); });
  req.on('end', () => ok(Buffer.concat(parts).toString('utf8')));
  req.on('error', bad);
});

/** writeLog(batch, root) -> lines written. Appends each file's lines (strings, one JSON value each) as JSON Lines. */
export async function writeLog(batch, root = LOG_ROOT) {
  const session = String(batch?.session ?? '');
  if (!/^[\w.-]{1,100}$/.test(session)) throw new Error('bad session');
  const dir = join(root, session);
  await mkdir(dir, { recursive: true });
  let written = 0;
  const files = { ...batch.files };
  if (Array.isArray(files.events)) {
    const build = line => typeof line === 'string' && line.startsWith('{"t":"build",');
    const builds = files.events.filter(build);
    if (builds.length) {
      files.events = files.events.filter(line => !build(line));
      files.builds = builds;
    }
  }
  for (const [name, lines] of Object.entries(files)) {
    if (!LOG_FILES.includes(name) || !Array.isArray(lines) || !lines.length) continue;
    // Separate years keep decision records within the existing per-file limit.
    const year = name === 'builds' && typeof lines[0] === 'string' && /"date":"(\d{4})-/.exec(lines[0])?.[1];
    const file = join(dir, name + (year ? '-' + year : '') + '.jsonl');
    const size = (await stat(file).catch(() => null))?.size ?? 0;
    if (size >= LOG_FILE_MAX) continue;
    let text = lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l)).replace(/[\r\n]+/g, ' ')).join('\n') + '\n';
    if (size + text.length >= LOG_FILE_MAX) text += JSON.stringify({ t: 'capped', bytes: LOG_FILE_MAX }) + '\n';
    await appendFile(file, text, 'utf8');
    written += lines.length;
  }
  return written;
}
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.md': 'text/plain; charset=utf-8',
};

const server = createServer(async (req, res) => {
  if (req.method === 'POST' && new URL(req.url, 'http://x').pathname === '/log') {
    try {
      const n = await writeLog(JSON.parse(await readBody(req)));
      res.writeHead(204).end();
      console.log(`204 POST /log (${n} lines)`);
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'text/plain' }).end(String(e.message));
      console.log(`400 POST /log ${e.message}`);
    }
    return;
  }
  try {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = resolve(join(ROOT, path));
    if (file !== ROOT && !file.startsWith(ROOT + sep)) { res.writeHead(403).end('forbidden'); return; }
    const st = await stat(file).catch(() => null);
    if (st && st.isDirectory()) file = join(file, 'index.html');
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found');
  }
  console.log(`${res.statusCode} ${req.method} ${req.url}`);
});

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) server.listen(PORT, '127.0.0.1', () => console.log(`Ledger of Nations v2 dev server: http://127.0.0.1:${PORT}/  (root ${ROOT})`));
