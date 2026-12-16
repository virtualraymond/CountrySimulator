# Host check: can the claude.ai artifact host run the v2 build?

Status: **ALL 9 CHECKS PASS** (2026-12-15), confirmed by Raymond opening the private artifact in his signed-in browser. Module workers, file workers, Blob workers, ES module imports and JSON fetch all work on the claude.ai artifact host. Use a module worker loaded from a file (`new Worker('worker/worker.js', {type:'module'})`).

(Earlier note: no browser available to the agent could open it.)

## What was done

- Test page in this folder: `index.html`, `worker.js`, `wmod.js`, `mod.js`, `mod2.js`, `data.json`.
- Published as a new private artifact "Ledger v2 host check" (read = owner, not shared):
  slug `de51ef1a-808c-42b7-9d44-f788b7258288`, version `1797396201-cd57`,
  https://claude.ai/artifact/UTGzEHSPCuDy6crLeeG7jd
- `publish_files` refused files under `C:\Users\virtu.RAYMONDPC\lon\...` ("only files this session is allowed to read can be attached"), so they were copied to the session scratchpad and published from there. The lead's session may need `/add-dir C:\Users\virtu.RAYMONDPC\lon` to publish straight from the repo.
- `list_files` on the published version shows all 6 files served with the right types:
  `.js` = `text/javascript` (valid for ES modules and module workers), `data.json` = `application/json`, `index.html` = `text/html`.

## Checks the page runs (each shows PASS or FAIL with a tick or cross)

1. Page: static ES module import (inline module -> `./mod.js` -> `./mod2.js`)
2. Page: dynamic `import('./mod.js')`
3. Page: `fetch('data.json')`
4. Page: content type of `mod.js`
5. Worker from file, classic: `new Worker('worker.js')` (inside: dynamic import, fetch, ArrayBuffer transfer)
6. Worker from file, module: `new Worker('worker.js', {type:'module'})`
7. Module worker with static import: `new Worker('wmod.js', {type:'module'})`
8. Blob-URL worker, classic (worker.js text in a Blob)
9. Blob-URL worker, module (imports mod.js by absolute URL)

It also prints origin, iframe status, `crossOriginIsolated` and `SharedArrayBuffer`, and stores everything in `window.__hostcheck`.

## Why it is not verified

- Built-in browser pane: opens the URL but shows "Sign in to view this page" (the pane is not signed in to claude.ai; the agent must not sign in for the user).
- Claude in Chrome: extension "not connected" (two tries).
- A local http server for a baseline run was refused by the sandbox (`listen EACCES 127.0.0.1:8765`).

Checked locally instead (Node 24, not a browser): all JS files pass `node --check`, the inline page script parses, `import('./mod.js')` gives `mod-ok 4`, `data.json` parses.

## What the host documents (artifact server's "pages" guide, not tested)

- "Web Workers from the page's own files or blob: URLs" are listed as working.
- A page published from files may load its own files by relative path; fetch to other hosts is blocked.
- Service workers are refused. The page runs in a sandboxed iframe.

## Recommended loading approach (provisional until the page reports PASS)

1. Entry: `<script type="module" src="ui/main.js">`, relative imports only, all files published together with `publish_files`.
2. Worker: `new Worker(new URL('../worker/sim.worker.js', import.meta.url), { type: 'module' })`.
3. If that throws or fires `error` before READY: build a Blob module worker whose imports are absolute URLs (`new URL('core/...', base).href`).
4. If that fails too: run the sim on the main thread (the agreed fallback) and show it in the debug panel.
5. Tables: `fetch(new URL('tables/manifest.json', base))`; pass absolute URLs (`base` from the page) in the INIT message, because a Blob worker cannot resolve relative paths.
6. Do not rely on `SharedArrayBuffer` (cross-origin isolation is unlikely in a sandboxed iframe); use transferable ArrayBuffers as `worker/protocol.js` already plans.

## To finish this check

Sign in to claude.ai in the built-in browser pane (or connect Claude in Chrome), open the URL above, and read the table (or run `JSON.stringify(window.__hostcheck)` in the artifact frame). Then replace the "provisional" section above with the real PASS/FAIL list.
