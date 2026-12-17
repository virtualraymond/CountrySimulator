// Music controls: a note button on the left rail (above Settings) opens a small music player.
// Self-contained: finds the rail at run time, so the screens need no changes.
import { createMusic } from './music.js';

const music = createMusic();
globalThis.lonMusic = music;   // for the console and later Settings wiring

const NOTE = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" class="ic"><path fill="currentColor" d="M9 18.2V6.6l11-2.6v11.6a3 3 0 1 1-2-2.8V7.6L11 9.2v9a3 3 0 1 1-2-2.8z"/></svg>';
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const MOOD = { grand: 'Grand', peace: 'Pastoral', quiet: 'Reflective', tension: 'Tension' };

let panel = null;

function mountButton() {
  if (document.getElementById('music-b')) return;
  const gear = document.getElementById('settings');
  if (!gear) return;
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'rail-b'; b.id = 'music-b'; b.title = 'Music'; b.setAttribute('aria-label', 'Music');
  b.innerHTML = `${NOTE}<span class="rail-tip">Music</span>`;
  b.addEventListener('click', (e) => { e.stopPropagation(); togglePanel(); });
  gear.before(b);
  paintButton(music.state());
}

function paintButton(s) {
  const b = document.getElementById('music-b');
  if (b) b.classList.toggle('mu-off', !s.on || s.paused);
}

function togglePanel() {
  if (panel) { panel.remove(); panel = null; return; }
  panel = document.createElement('div');
  panel.id = 'music-panel'; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Music');
  const r = document.getElementById('music-b')?.getBoundingClientRect();
  if (r) { panel.style.left = `${r.right + 12}px`; panel.style.bottom = `${Math.max(8, innerHeight - r.bottom)}px`; }
  document.body.append(panel);
  panel.addEventListener('click', onPanelClick);
  panel.addEventListener('input', (e) => { if (e.target.id === 'mu-vol') music.setVolume(e.target.value / 100); });
  paint(music.state());
}

function onPanelClick(e) {
  e.stopPropagation();
  const t = e.target.closest('[data-mu]');
  if (!t) return;
  const a = t.dataset.mu;
  if (a === 'play') music.toggle();
  else if (a === 'next') music.next();
  else if (a === 'off') music.setOn(!music.state().on);
  else if (a === 'close') togglePanel();
  else if (a === 'piece') music.choose(t.dataset.id);
}

function paint(s) {
  paintButton(s);
  if (!panel) return;
  const playing = s.on && !s.paused && (s.piece || s.loading);
  const vol = panel.querySelector('#mu-vol');
  if (vol && document.activeElement === vol) { refreshTime(s); return; }   // don't redraw under a dragging slider
  panel.innerHTML = `<div class="mu-h">${NOTE}<b>Music</b><button type="button" class="mu-x" data-mu="close" aria-label="Close">×</button></div>
  <div class="mu-now"><span class="mu-t">${s.piece ? s.piece.title : s.loading ? 'Tuning the orchestra…' : s.on ? (s.started ? 'Between pieces…' : 'Starts with your first click') : 'Music is off'}</span>
    <span class="mu-sub">${s.piece ? `${MOOD[s.piece.mood] ?? ''} · <span id="mu-pos">${fmt(s.pos)}</span> / ${fmt(s.length)}` : '&nbsp;'}</span></div>
  <div class="mu-ctl"><button type="button" data-mu="play" title="${playing ? 'Pause' : 'Play'}">${playing ? '❚❚' : '▶'}</button>
    <button type="button" data-mu="next" title="Next piece">▶▶</button>
    <label class="mu-v" title="Volume">Vol <input id="mu-vol" type="range" min="0" max="100" step="1" value="${Math.round(s.vol * 100)}" aria-label="Music volume"></label></div>
  <ol class="mu-list">${s.pieces.map((p) => `<li><button type="button" data-mu="piece" data-id="${p.id}" class="${s.piece?.id === p.id ? 'on' : ''}">${p.title}<i>${MOOD[p.mood] ?? ''}</i></button></li>`).join('')}</ol>
  <div class="mu-f"><button type="button" data-mu="off">${s.on ? 'Turn music off' : 'Turn music on'}</button><span>Original score, performed live</span></div>`;
}

function refreshTime(s) { const el = panel?.querySelector('#mu-pos'); if (el) el.textContent = fmt(s.pos); }

music.subscribe(paint);
setInterval(() => { if (panel) refreshTime(music.state()); }, 500);

// Browsers allow sound only after a gesture: start on the first click or key.
const unlock = () => { music.unlock(); removeEventListener('pointerdown', unlock, true); removeEventListener('keydown', unlock, true); };
addEventListener('pointerdown', unlock, true);
addEventListener('keydown', unlock, true);
document.addEventListener('click', (e) => { if (panel && !panel.contains(e.target) && e.target.id !== 'music-b') togglePanel(); });

new MutationObserver(mountButton).observe(document.body, { childList: true, subtree: true });
mountButton();
