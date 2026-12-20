import { customMaps } from '../data/custom-maps.js';
// Game session helpers (P9 U13 + U12): start a new game, save, load and start a tutorial chapter in the running page
// without a reload. The page shell (ui/app.js) publishes { sim, store, ctx, open } as window.__lon; these helpers
// send protocol messages through it (IN.INIT / IN.SAVE / IN.LOAD, worker/protocol.js) and hand the new READY to the
// store, so every mounted screen redraws from the new game. Browser only (uses location and window.__lon).
//
//   currentMap()                         -> map folder of this page (?map=, default DEFAULT_MAP = aurelith)
//   sourcesOf(map)                       -> [tablesUrl, mapUrl] absolute (aurelith: data/tables + data/aurelith)
//   restart({ seed, nation, envelope, map, autosave }) -> Promise<READY>   new game or a save, same page
//   saveNow()                            -> Promise<envelope>   the running game's envelope (IN.SAVE -> SAVED)

import { IN, OUT } from '../worker/protocol.js';
import { loadTables } from '../data/load.js';

/** Maps the game page can start (folders under maps/, plus the Aurelith continent from data/). */
/** Map a page opens when the address names none: the real continent (the hosted preview cannot pass ?map=). */
export const DEFAULT_MAP = 'aurelith';

export const MAPS = Object.freeze([
  { id: 'aurelith', name: 'Aurelith (the continent)', tables: 'data/tables/', map: 'data/aurelith/' },
  ...customMaps.slice().sort((a,b) => Number(b.id === 'earth1836') - Number(a.id === 'earth1836')),
  { id: 'test5', name: 'Test model: 5 states', tables: 'maps/testmodel/', map: 'maps/test5/' },
  { id: 'mid12', name: 'Test model: 12 states', tables: 'maps/testmodel/', map: 'maps/mid12/' },
]);

const lon = () => {
  const g = globalThis.__lon;
  if (!g?.sim) throw new Error('The game is still starting.');
  return g;
};

export function currentMap() {
  const p = new URLSearchParams(globalThis.location?.search ?? '');
  return (p.get('map') || DEFAULT_MAP).replace(/[^a-z0-9_-]/gi, '');
}

let liveMap = null;   // map of the running game when restart() changed it
export const runningMap = () => liveMap ?? currentMap();

export function sourcesOf(mapId) {
  const m = MAPS.find((x) => x.id === mapId);
  const p = new URLSearchParams(globalThis.location?.search ?? '');
  const tables = m?.tables ?? (p.get('tables') || 'maps/testmodel/');
  const map = m?.map ?? `maps/${mapId}/`;
  return [tables, map].map((s) => new URL(s, globalThis.location.href).href);
}

let reqSeq = 1e9;     // save request ids (detail requests count up from 1 in worker/client.js)

/** saveNow() -> Promise<envelope> (the worker builds it between weeks; the game keeps its speed). */
export function saveNow() {
  const { sim } = lon();
  const reqId = ++reqSeq;
  return new Promise((resolve, reject) => {
    const offs = [];
    const done = () => offs.forEach((f) => f());
    offs.push(sim.on(OUT.SAVED, (m) => { if (m.reqId === reqId) { done(); resolve(m.envelope); } }));
    offs.push(sim.on(OUT.ERROR, (m) => { if (m.reqId === reqId || m.where === IN.SAVE) { done(); reject(new Error(m.message)); } }));
    sim.send({ type: IN.SAVE, reqId });
  });
}

/**
 * restart({ seed, nation, envelope, map, autosave }) -> Promise<READY>. Pauses, re-initialises the worker with the
 * map's sources (new game, or the envelope's world), swaps the page's tables when the map changed, and hands the
 * READY message to the store. The caller opens the screen to show next.
 */
export async function restart({ seed = '1', nation = null, envelope = null, map = runningMap(), autosave = true, network = false, checks } = {}) {
  const g = lon(), { sim, store, ctx } = g;
  ctx.setSpeed?.(0);
  const sources = sourcesOf(map);
  const p = new URLSearchParams(globalThis.location?.search ?? '');
  const ready = new Promise((resolve, reject) => {
    const offs = [];
    const done = () => offs.forEach((f) => f());
    offs.push(sim.on(OUT.READY, (m) => { done(); resolve(m); }));
    offs.push(sim.on(OUT.ERROR, (m) => { if (m.where === IN.INIT || m.where === IN.LOAD) { done(); reject(new Error(m.message)); } }));
  });
  if (map !== runningMap()) {
    const { tables } = await loadTables(sources.map((s) => new URL(s)));
    ctx.tables = tables;
  }
  sim.send({ type: IN.INIT, network, seed: String(seed), sources, nation, checks: checks ?? p.get('checks') !== '0',
    autosave, ...(envelope ? { envelope } : {}) });
  const msg = await ready;
  liveMap = map;
  ctx.me = msg.me ?? 0;
  ctx.meId = msg.static?.ids?.nations?.[ctx.me];
  store.ready(msg);
  // 17 Dec 2026 (night): the nation a game is opened on is the player's. Opened without the setup screen the game had no
  // player (world.setup.player -1), so the AI ran this nation too: it queued government projects and undid orders.
  // The same order as the top bar's "take over"; a save that already names a player keeps it.
  claimPlayer(ctx, sim, store);
  return msg;
}

/** claimPlayer(ctx, sim, store): with no player nation set, the nation this game shows becomes the player's (see above). */
export function claimPlayer(ctx, sim, store) {
  const su = store.snap?.cont?.setup;
  if (su && !(su.player >= 0) && ctx.meId != null && ctx.tables?.nations?.rows?.[ctx.me]?.playable !== false)
    sim.command({ kind: 'progress_setup', nation: ctx.meId, args: { player: ctx.meId } });
}
