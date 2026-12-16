// Title screen (P9 U13): Continue (the newest save), New game, Saves, back to the running game, and the tutorial
// chapters (U12, ui/tutorial/runner.js). A chapter whose systems are not built yet shows a lock + "needs <system>"
// (specs/P9-screens.md s.11).

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { chip, lockChip } from '../kit/chips.js';
import { dateText } from '../kit/fmt.js';

export const id = 'title';

let el = null, ctxRef = null, saved = null;

async function newest() {
  try {
    const { createIdbStorage } = await import('../../saves/idb-storage.js');   // screens never import each other
    const a = createIdbStorage();
    let best = null;
    for (const e of await a.list()) if (!best || (e.meta?.savedAt ?? 0) > (best.meta?.savedAt ?? 0)) best = e;
    return best ? { slot: best.slot, meta: best.meta, adapter: a } : null;
  } catch { return null; }
}

async function chapters(ctx) {
  const { chapterList } = await import('../tutorial/runner.js');
  let ai = false;
  try { ai = (await ctx.detail('reasons', null, { kinds: ['ai'], limit: 1 }))?.length > 0; } catch { ai = false; }
  return chapterList(ctx.store?.snap, { ai });
}

async function draw() {
  if (!el || !ctxRef) return;
  const ctx = ctxRef;
  saved = await newest();
  const list = await chapters(ctx).catch(() => []);
  if (!el) return;
  const nation = (nid) => ctx.tables?.nations?.rows?.find((r) => r.id === nid)?.name ?? nid;
  el.querySelector('.tt-body').innerHTML = `
    <p class="tt-a">
      <button type="button" data-tt="continue"${saved ? '' : ' disabled'}>${icon(saved ? 'play' : 'lock')}Continue${saved ? ` <small>${esc(nation(saved.meta.nation))}, ${esc(dateText(saved.meta.date))}</small>` : ' <small>no save yet</small>'}</button>
      <button type="button" data-open="setup">${icon('setup')}New game</button>
      <button type="button" data-open="saves">${icon('save')}Saves</button>
      <button type="button" data-open="map">${icon('map')}Back to the game</button>
    </p>
    <h3>${icon('book')}Tutorial <small>(Union of Cascoren, on the Aurelith map; your own saves are untouched)</small></h3>
    <ol class="tt-ch">${list.map((c) => `<li>${c.missing.length
      ? `${lockChip(`needs ${c.missing.join(', ')}`)} ${esc(c.title)}`
      : `<button type="button" data-tut-start="${c.n}">${icon('book')}${esc(c.title)}</button>`}</li>`).join('')}</ol>
    <p class="tt-msg"></p>`;
}

async function onClick(e) {
  const ctx = ctxRef;
  if (!ctx) return;
  const msg = (h) => { const m = el?.querySelector('.tt-msg'); if (m) m.innerHTML = h; };
  const t = e.target.closest('[data-tut-start]');
  if (t) {
    msg(chip('info', 'Preparing the chapter…', { icon: 'timer' }));
    try { const { startTutorial } = await import('../tutorial/runner.js'); await startTutorial(Number(t.dataset.tutStart)); }
    catch (err) { msg(chip('neg', `Could not start the chapter: ${err.message}`, { icon: 'warning' })); }
    return;
  }
  if (e.target.closest('[data-tt="continue"]') && saved) {
    try {
      const [{ loadFromSlot }, { restart }] = await Promise.all([import('../../saves/storage.js'), import('../session.js')]);
      const env = await loadFromSlot(saved.adapter, saved.slot);
      await restart({ envelope: env, map: saved.meta.map, seed: env.seed });
      await ctx.open('map', {});
    } catch (err) { msg(chip('neg', err.message, { icon: 'warning' })); }
  }
}

export function mount(target, ctx) {
  el = target; ctxRef = ctx;
  el.innerHTML = `<section class="screen title" data-screen="title"><h1>${icon('title', { size: 32 })}Ledger of Nations</h1>`
    + `<p>${icon('map')}Aurelith, 1836 to 1900: an economy to run, and a Verdict at the end.</p><div class="tt-body"></div></section>`;
  el.addEventListener('click', onClick);
  draw();
}

export function update(snap, ctx) { ctxRef = ctx; }

export function unmount() { if (el) { el.removeEventListener('click', onClick); el.innerHTML = ''; } el = null; ctxRef = null; saved = null; }
