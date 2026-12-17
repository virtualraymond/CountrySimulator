// Saves (P9 U13, s.8 "Saves"; ARCHITECTURE s.9). 20 manual slots + 5 rolling autosaves (the worker writes those every
// 13 weeks, worker/host.js) in IndexedDB (saves/idb-storage.js, gzip: saves/storage.js). Save asks the worker for the
// envelope (IN.SAVE); Load and Import re-initialise the worker from it (ui/session.js). A v1 save or a newer save is
// refused with the ARCHITECTURE s.9 message. Sealed ledger: loading and importing are locked during the game.

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { chip, lockChip } from '../kit/chips.js';
import { table } from '../kit/table.js';
import { dateText, DASH } from '../kit/fmt.js';

/** slotWords('manual-20') -> 'Slot 20'; 'auto-3' -> 'Autosave 3' (the dialogs showed the storage id). Pure. */
export const slotWords = (slot) => { const m = /^(manual|auto)-(\d+)$/.exec(String(slot)); return m ? `${m[1] === 'auto' ? 'Autosave' : 'Slot'} ${m[2]}` : `Slot ${slot}`; };
import { openDialog } from '../kit/dialog.js';
import { MANUAL_SLOTS, AUTO_SLOTS, manualSlot, autoSlot, packSave, metaOf, loadFromSlot, exportSave, importSave } from '../../saves/storage.js';
import { runningMap, saveNow, restart } from '../session.js';

export const id = 'saves';
export const SEALED = 3;   // world.setup.difficulty of a Sealed ledger game (P6 DIFFICULTY)

/** slotRows(entries) -> 20 manual + 5 auto rows { slot, kind, meta|null } in slot order (pure; tests). */
export function slotRows(entries = []) {
  const by = new Map(entries.map((e) => [e.slot, e.meta]));
  const rows = [];
  for (let n = 1; n <= MANUAL_SLOTS; n++) { const s = manualSlot(n); rows.push({ slot: s, kind: 'manual', n, meta: by.get(s) ?? null }); }
  // night 3: autosaves roll, so slot order jumbled the dates; list them newest first (empty ones last)
  const autos = [];
  for (let n = 1; n <= AUTO_SLOTS; n++) { const s = autoSlot(n); autos.push({ slot: s, kind: 'auto', n, meta: by.get(s) ?? null }); }
  autos.sort((a, b) => (b.meta?.savedAt ?? -1) - (a.meta?.savedAt ?? -1) || a.n - b.n);
  return rows.concat(autos);
}

/** latest(entries) -> the newest entry's slot (the title screen's Continue), or null. */
export function latest(entries = []) {
  let best = null;
  for (const e of entries) if (!best || (e.meta?.savedAt ?? 0) > (best.meta?.savedAt ?? 0)) best = e;
  return best?.slot ?? null;
}

/** refusal(err) -> the player's message for a save that cannot be opened (SaveError text, ARCH s.9). */
export const refusal = (err) => String(err?.message ?? err ?? 'This save cannot be opened.');

/** openSaveFile(input) -> envelope (header checked: v1 / newer / damaged refused). Same as import. */
export const openSaveFile = (input) => importSave(input);

let adapterP = null;
const storage = () => (adapterP ??= import('../../saves/idb-storage.js').then((m) => m.createIdbStorage()));

let el = null, ctxRef = null, entries = [], busy = false;

const sealedNow = () => (ctxRef?.store?.snap?.cont?.setup?.difficulty ?? -1) === SEALED;
const nationName = (nid) => ctxRef?.tables?.nations?.rows?.find((r) => r.id === nid)?.name ?? nid ?? DASH;

function say(html) { const m = el?.querySelector('.sv-msg'); if (m) m.innerHTML = html; }

async function refresh() {
  try { entries = await (await storage()).list(); } catch (e) { entries = []; say(chip('warn', `Saves are not available here: ${e.message}`, { icon: 'warning' })); }
  draw();
}

function draw() {
  if (!el) return;
  const sealed = sealedNow();
  const rows = slotRows(entries).map((r) => {
    const m = r.meta;
    const who = r.kind === 'auto' ? `${icon('timer')}Autosave ${r.n}` : `${icon('save')}Slot ${r.n}`;
    return { key: r.slot, sv: { slot: (r.kind === 'auto' ? 1000 : 0) + r.n, date: m ? Number(m.date) || null : null, saved: m ? (Number(m.savedAt) || null) : null }, cells: {
      slot: who,
      game: m ? `${icon('flag')}${esc(nationName(m.nation))} <small>${icon('map')}${esc(m.map ?? '?')}</small>` : `<span class="na">${icon('info')}empty</span>`,
      date: m ? `${icon('calendar')}${esc(dateText(m.date))}` : '',
      saved: m ? `${icon('timer')}${esc(new Date(m.savedAt).toLocaleString())}` : '',
      act: `${r.kind === 'manual' ? `<button type="button" data-sv="save" data-slot="${r.slot}">${icon('save')}Save here</button>` : ''}`
        + (m ? ` <button type="button" data-sv="load" data-slot="${r.slot}"${sealed ? ' disabled' : ''}>${icon(sealed ? 'lock' : 'play')}Load</button>`
          + ` <button type="button" data-sv="export" data-slot="${r.slot}">${icon('scroll')}Export</button>`
          + ` <button type="button" data-sv="delete" data-slot="${r.slot}">${icon('cross')}Delete</button>` : ''),
    } };
  });
  el.querySelector('.sv-body').innerHTML =
    (sealed ? `<p>${lockChip('Sealed ledger')} Loading and importing are locked in a Sealed ledger game; saving goes on.</p>` : '')
    + `<p><label>${icon('scroll')}Import a save file (.lonsave): <input type="file" accept=".lonsave,.json,.gz,application/gzip,application/json" data-sv="import"${sealed ? ' disabled' : ''}></label></p>`
    + table({ sortId: 'saves', cols: [{ key: 'slot', sort: true, label: 'Slot', icon: 'save' }, { key: 'game', sort: true, label: 'Game', icon: 'flag' }, { key: 'date', sort: true, label: 'Game date', icon: 'calendar' },
      { key: 'saved', sort: true, label: 'Saved at', icon: 'timer' }, { key: 'act', label: 'Actions', icon: 'menu' }], rows, caption: `${MANUAL_SLOTS} slots and ${AUTO_SLOTS} rolling autosaves (every 13 weeks)` });
}

async function startFrom(envelope, map) {
  await restart({ envelope, map: map ?? runningMap(), seed: envelope.seed });
  await ctxRef?.open('map', {});
}

function confirm(title, body, label, kind, ic) {
  return new Promise((res) => openDialog({ title, icon: ic, body: `<p>${esc(body)}</p>`, onClose: () => res(false),
    actions: [{ label, icon: ic, kind, onClick: () => { res(true); } }, { label: 'Cancel', icon: 'close' }] }));
}

async function onClick(e) {
  const b = e.target.closest('button[data-sv]');
  if (!b || busy || !ctxRef) return;
  const slot = b.dataset.slot, what = b.dataset.sv;
  const meta = entries.find((x) => x.slot === slot)?.meta ?? null;
  busy = true;
  try {
    if (what === 'save') {
      if (meta && !(await confirm('Overwrite this save?', `${slotWords(slot)} holds ${nationName(meta.nation)}, ${dateText(meta.date)}. Saving replaces it.`, 'Overwrite', 'warn', 'warning'))) return;
      say(chip('info', 'Saving…', { icon: 'timer' }));
      const env = await saveNow();
      const bytes = await packSave(env);
      await (await storage()).write(slot, bytes, { ...metaOf(env, slot, { bytes: bytes.length }), map: runningMap() });
      say(chip('pos', `Saved in ${slot}`, { icon: 'check' }));
      await refresh();
    } else if (what === 'load') {
      // night 3: loading replaced the running game with no word; the weeks since its last save are lost
      const cur = ctxRef.store?.snap?.date;
      if (cur && cur.week > 0 && !(await confirm('Load this save?', `${slotWords(slot)}: ${nationName(meta?.nation)}, ${dateText(meta?.date)}. The game you are playing (${dateText(cur)}) closes; anything since its last save is lost.`, 'Load', 'warn', 'warning'))) return;
      say(chip('info', 'Loading…', { icon: 'timer' }));
      const env = await loadFromSlot(await storage(), slot);
      await startFrom(env, meta?.map);
    } else if (what === 'export') {
      const env = await loadFromSlot(await storage(), slot);
      const f = await exportSave(env);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([f.bytes], { type: f.mime }));
      a.download = f.name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      say(chip('pos', `Exported ${f.name}`, { icon: 'check' }));
    } else if (what === 'delete') {
      if (!(await confirm('Delete this save?', `${slotWords(slot)} (${nationName(meta?.nation)}, ${dateText(meta?.date)}) will be deleted for good; it cannot be undone.`, 'Delete', 'neg', 'cross'))) return;
      await (await storage()).remove(slot);
      say(chip('info', `Deleted ${slot}`, { icon: 'info' }));
      await refresh();
    }
  } catch (err) {
    say(chip('neg', refusal(err), { icon: 'warning' }));
  } finally {
    busy = false;
  }
}

async function onChange(e) {
  const inp = e.target.closest('input[data-sv="import"]');
  if (!inp || !inp.files?.[0] || !ctxRef) return;
  try {
    say(chip('info', 'Opening the file…', { icon: 'timer' }));
    const env = await openSaveFile(inp.files[0]);
    await startFrom(env, null);
  } catch (err) {
    say(chip('neg', refusal(err), { icon: 'warning' }));
  }
}

export function mount(target, ctx) {
  el = target; ctxRef = ctx;
  el.innerHTML = `<section class="screen saves" data-screen="saves"><h2>${icon('save', { size: 20 })}Saves</h2><p class="sv-msg"></p><div class="sv-body"></div>`
    // night 3: the Saves panel is narrow (about 600 px at 1280) and the table ran 390 px past it; cells and buttons wrap
    + `<style>.saves .sv-body{overflow-x:auto}.saves .sv-body td{white-space:normal}.saves .sv-body td button{margin:2px 2px 2px 0}</style></section>`;
  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  draw();
  refresh();
}

let lastSealed = null;
export function update(snap, ctx) {
  ctxRef = ctx;
  const s = sealedNow();
  if (s !== lastSealed) { lastSealed = s; draw(); }
}

export function unmount() {
  if (el) { el.removeEventListener('click', onClick); el.removeEventListener('change', onChange); el.innerHTML = ''; }
  el = null; ctxRef = null; lastSealed = null;
}
