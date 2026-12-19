// Politics screen (Victoria 3 layout): one screen with tabs Overview · Government · Laws · Interest Groups.
// Government is the Interest Groups screen; the other tabs are the Laws screen's own tabs (its tab strip and
// title are hidden here). Both modules keep their own state; this file only switches between them.
// Opened as 'laws' (Laws tab) or 'interests' (Government tab); see ui/screens.js.
import * as laws from './laws.js';
import * as interests from './interests.js';
import { institutions } from './money/index.js';
import * as movements from './movements.js';

export const POL_TABS = Object.freeze([['overview', 'Overview'], ['government', 'Government'], ['laws', 'Laws'], ['institutions', 'Institutions'], ['board', 'Interest Groups'], ['movements', 'Movements']]);
const modOf = (tab) => (tab === 'institutions' ? institutions : tab === 'government' ? interests : tab === 'movements' ? movements : laws);

/** startTab(defaultTab, args) -> the tab a visit opens on, from the link's args. Pure. */
export function startTab(defaultTab, args = {}) {
  if (args.ig) return 'government';
  if (Number.isInteger(args.lg) || typeof args.group === 'string') return 'laws';
  if (POL_TABS.some(([k]) => k === args.tab)) return args.tab;
  return defaultTab;
}

export function tabsHtml(tab) {
  return `<nav class="pol-tabs" role="tablist">${POL_TABS.map(([k, n]) => `<button type="button" role="tab" class="pol-tab${k === tab ? ' on' : ''}" data-pol-tab="${k}" aria-selected="${k === tab}">${n}</button>`).join('')}</nav>`;
}

const CSS = '.scr-pol .pol-tabs{flex-wrap:wrap}.scr-pol .pol-tab{min-width:max-content}.scr-pol .lw-tabs,.scr-pol .lw-h2{display:none}';

/** view(defaultTab) -> a screen module (mount, update, unmount, captureVisit, restoreVisit). */
export function view(defaultTab) {
  let el = null, body = null, ctxRef = null, tab = defaultTab, onClick = null;

  function show(next, args = {}, announce = true) {
    const prev = modOf(tab);
    if (body.firstChild) { try { prev.unmount(); } catch (e) { console.error(e); } }
    tab = next;
    el.querySelector('.pol-tabs').outerHTML = tabsHtml(tab);
    const m = modOf(tab);
    m.mount(body, { ...ctxRef, args: m === laws ? { ...args, tab: args.tab && args.tab !== 'government' ? args.tab : tab } : args });
    if (ctxRef?.store?.snap) m.update(ctxRef.store.snap, ctxRef);
    if (announce) ctxRef?.bus?.emit?.('open', { screen: tab === 'government' ? 'interests' : 'laws', tab });
  }

  return {
    id: defaultTab === 'government' ? 'interests' : 'laws',   // the registry id it is opened as (screens.js: laws, interests)
    mount(target, ctx) {
      el = target; ctxRef = ctx;
      laws.ensureStyle('css-politics', laws.POLITICS_CSS);
      laws.ensureStyle('css-pol', CSS);
      el.innerHTML = `<section class="scr-pol">${tabsHtml(tab)}<div class="pol-body"></div></section>`;
      body = el.querySelector('.pol-body');
      onClick = (e) => {
        const t = e.target.closest('[data-pol-tab]');
        if (t) { if (t.dataset.polTab !== tab) show(t.dataset.polTab); return; }
        const lt = modOf(tab) === laws ? laws.captureVisit().tab : tab;   // a link inside Laws may switch its tab (e.g. opening a law group)
        if (lt !== tab) { tab = lt; el.querySelector('.pol-tabs').outerHTML = tabsHtml(tab); }
      };
      el.firstElementChild.addEventListener('click', onClick);
      show(startTab(defaultTab, ctx?.args ?? {}), ctx?.args ?? {}, false);
    },
    update(snap, ctx) { if (!el) return; ctxRef = ctx; modOf(tab).update(snap, ctx); },
    unmount() {
      if (!el) return;
      try { modOf(tab).unmount(); } catch (e) { console.error(e); }
      el.firstElementChild?.removeEventListener('click', onClick);
      el.innerHTML = ''; el = null; body = null; ctxRef = null; onClick = null; tab = defaultTab;
    },
    captureVisit() { return { tab, sub: modOf(tab).captureVisit?.() }; },
    restoreVisit(v) {
      if (!v || !el) return;
      if (v.tab && v.tab !== tab) show(v.tab);
      modOf(tab).restoreVisit?.(v.sub);
      if (ctxRef?.store?.snap) modOf(tab).update(ctxRef.store.snap, ctxRef);
    },
  };
}
