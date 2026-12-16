// Stub screen (U0): what a screen shows until its package replaces the file. Fixed screen interface (P9 s.1).
//   export const { id, mount, update, unmount } = stubScreen('market', 'Market', 'U5', 'market');

import { esc } from './kit/html.js';
import { icon } from './kit/icons.js';
import { lockChip } from './kit/chips.js';

export function stubScreen(id, name, pkg, ic = 'info', { slot = 'main' } = {}) {
  let el = null;
  return {
    id,
    mount(target) {
      el = target;
      if (slot !== 'main') { el.innerHTML = ''; return; }   // fixed slots stay empty until built
      el.innerHTML = `<section class="stub" data-screen="${esc(id)}"><h2>${icon(ic, { size: 20 })}${esc(name)}</h2>`
        + `<p>${lockChip('not yet')} This screen is built by package ${esc(pkg)} (specs/P9-screens.md s.8).</p></section>`;
    },
    update() {},
    unmount() { if (el) el.innerHTML = ''; el = null; },
  };
}
