// Rail and dock hover labels (V3): a framed name appears at once beside a left-rail button (above a dock button),
// in place of the browser's slow, plain title tooltip. The label lives on <body> so the scrolling rail cannot clip it.
// Loaded by its own <script> line in index.html; app.js is untouched. Browser only.

import { uiScale } from './scale.js';

const SEL = '#nav button[title], #dock button[title], #nav button[data-navtip], #dock button[data-navtip]';

function init() {
  const box = document.createElement('div');
  box.className = 'navtip';
  box.setAttribute('aria-hidden', 'true');
  box.hidden = true;
  document.body.append(box);
  let cur = null;
  const hide = () => { cur = null; box.hidden = true; };
  const show = (b) => {
    // move the title to data-navtip so the browser's own tooltip does not show on top of ours
    if (b.hasAttribute('title')) { b.dataset.navtip = b.getAttribute('title'); b.removeAttribute('title'); }
    const name = b.dataset.navtip;
    if (!name) return hide();
    cur = b;
    box.textContent = name;
    box.hidden = false;
    const z = uiScale(), r = b.getBoundingClientRect(), w = box.getBoundingClientRect().width, h = box.getBoundingClientRect().height;
    const dock = !!b.closest('#dock');
    let left = dock ? r.left + r.width / 2 - w / 2 : r.right + 12;
    let top = dock ? r.top - h - 8 : r.top + r.height / 2 - h / 2;
    left = Math.max(4, Math.min(window.innerWidth - w - 4, left));
    top = Math.max(4, Math.min(window.innerHeight - h - 4, top));
    box.classList.toggle('up', dock);
    box.style.left = `${left / z}px`;
    box.style.top = `${top / z}px`;
  };
  document.addEventListener('pointerover', (e) => {
    const b = e.target instanceof Element ? e.target.closest(SEL) : null;
    if (b && b !== cur) show(b); else if (!b && cur) hide();
  });
  document.addEventListener('focusin', (e) => { const b = e.target instanceof Element ? e.target.closest(SEL) : null; if (b) show(b); else if (cur) hide(); });
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('scroll', hide, true);
  window.addEventListener('blur', hide);
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
}
