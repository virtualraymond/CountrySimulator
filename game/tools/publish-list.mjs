// Plan for updating the Ledger preview artifact (see skill ledger-publish). Not committed.
// node publish-list.mjs --game <copy>/game --listing <list_files output .txt/.json> --requests <server log json> [--out plan.json]
// requests = JSON array of URL paths the game fetched in a browser session (the capture server's /__log).
// Prints counts; writes {final, upload, remove}. Art: keeps only the largest requested size per image (phone, 2x).
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
const a = Object.fromEntries(process.argv.slice(2).reduce((r, v, i, x) => (v.startsWith('--') ? [...r, [v.slice(2), x[i + 1]]] : r), []));
const G = a.game.replace(/\\/g, '/').replace(/\/?$/, '/');
const raw = fs.readFileSync(a.listing, 'utf8');
const cur = new Map(JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)).files.map((f) => [f.path, f.sha256]));
const reqs = JSON.parse(fs.readFileSync(a.requests, 'utf8')).filter((x) => !x.startsWith('404') && !x.startsWith('/ui/audio/samples/') && !x.startsWith('/__log')).map((x) => x.replace(/^\//, '')).filter(Boolean);
// 1. static import closure from the entry points (dynamic imports with fixed strings included)
const seen = new Set(); const q = ['ui/app.js', 'worker/host.js'];
while (q.length) {
  const f = q.pop(); if (seen.has(f) || !fs.existsSync(G + f)) continue; seen.add(f);
  for (const m of fs.readFileSync(G + f, 'utf8').matchAll(/(?:from\s+|import\s*\(\s*|import\s+|new URL\(\s*)['"`](\.[^'"`]+)['"`]/g)) {
    const p = path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1])); if (/\.(js|css|json)$/.test(p)) q.push(p);
  }
}
// 2. everything the browser session requested (screens, data tables, art)
const art = reqs.filter((x) => x.startsWith('art/') && /-\d+\.webp$/.test(x));
const groups = {}; for (const f of art) (groups[f.replace(/-\d+\.webp$/, '')] ??= []).push(f);
const keep = Object.values(groups).map((g) => g.sort((x, y) => +y.match(/-(\d+)\.webp$/)[1] - +x.match(/-(\d+)\.webp$/)[1])[0]);
const fin = new Set([...seen, ...reqs.filter((x) => !x.startsWith('art/') || !/-\d+\.webp$/.test(x)), ...keep, 'index.html']);
const extra = (a.extra ?? '').split(',').filter(Boolean); extra.forEach((f) => fin.add(f));   // lazily loaded screens the capture missed
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(G + f)).digest('hex');
const final = [...fin].filter((f) => fs.existsSync(G + f));
const upload = final.filter((f) => cur.get(f) !== sha(f));
const remove = [...cur.keys()].filter((f) => !fin.has(f));
console.log(`final ${final.length} (limit 512), upload ${upload.length}, remove ${remove.length}`);
if (final.length > 512) console.log('OVER THE 512-FILE LIMIT: drop tutorial/audio/small art first');
fs.writeFileSync(a.out ?? 'plan.json', JSON.stringify({ final, upload, remove }));
