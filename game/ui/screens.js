// Screen registry (P9 s.1, s.8). The router (ui/app.js) imports screens from here; each module has the fixed
// interface { id, mount(el, ctx), update(snap, ctx), unmount() }. Until a package builds its screen the file is a
// stub (ui/stub.js) that says "not yet" with a lock chip; the owner replaces the stub file, never this list.
//
// slot: 'main' (one at a time, the router), or a fixed shell slot mounted once at boot (topbar, alerts, toasts, drawer).
// panel (main screens, UI rework step 1, docs/ledger/UI-REWORK.md s.1): 'side' = one thing, a 440-px panel left of the map with the
//   map still live and clickable (building, good, state, construction); 'full' = a table or board over the whole window.
//   'wide' = a table beside the map (up to 900 px, docked like side; the map stays visible and clickable to its right).
// map (optional, side and wide panels): the map mode the panel sets while it is open, { overlay, good?, ref?, prof? } or (args) => that or null.
//   Only modes the map already has can be named (ui/map/overlays.js). The player's own mode returns when the panel closes.

export const SCREENS = Object.freeze([
  // fixed slots (U2, U11)
  { id: 'topbar', slot: 'topbar', icon: 'menu', name: 'Top bar', pkg: 'U2', load: () => import('./screens/topbar.js') },
  { id: 'conbar', slot: 'conbar', icon: 'crane', name: 'Construction strip', pkg: 'U2', load: () => import('./screens/conbar.js') },
  { id: 'watch', slot: 'watch', icon: 'pin', name: 'Outliner', pkg: 'U2', load: () => import('./screens/watch.js') },
  { id: 'olmarket', slot: 'olmarket', icon: 'market', name: 'Outliner: Markets', pkg: 'U2', load: () => import('./screens/olmarket.js') },
  { id: 'olgoods', slot: 'olgoods', icon: 'crate', name: 'Outliner: Goods', pkg: 'U2', load: () => import('./screens/olgoods.js') },
  { id: 'oligs', slot: 'oligs', icon: 'interests', name: 'Outliner: Interest Groups', pkg: 'U2', load: () => import('./screens/oligs.js') },
  { id: 'alerts', slot: 'alerts', icon: 'alert', name: 'Alerts', pkg: 'U2', load: () => import('./screens/alerts.js') },
  { id: 'toasts', slot: 'toasts', icon: 'alert', name: 'Toasts', pkg: 'U2', load: () => import('./screens/toasts.js') },
  { id: 'cards', slot: 'cards', icon: 'cards', name: 'Event cards', pkg: 'U2', load: () => import('./screens/cards.js') },
  { id: 'drawer', slot: 'drawer', icon: 'why', name: 'Explain', pkg: 'U11', load: () => import('./screens/drawer.js') },
  // main screens, in nav order (group = nav heading)
  { id: 'map', slot: 'main', group: 'Economy', icon: 'map', name: 'Map', pkg: 'U3', load: () => import('./map/map.js') },
  { id: 'state', slot: 'main', panel: 'side', map: (a) => ((a.tab === 'prices' || a.tab === 'markets') && a.good ? { overlay: 'prices', good: a.good } : { overlay: 'political' }), group: 'Economy', icon: 'state', name: 'State', pkg: 'U4', load: () => import('./screens/state.js') },
  { id: 'building', slot: 'main', panel: 'side', map: (a, store) => { const t = a.type ?? (a.building != null ? store?.lists?.buildings?.find((b) => b.id === a.building)?.type ?? store?.lists?.buildings?.[a.building]?.type : null); return t && t !== 'plots' ? { overlay: 'room', type: t } : null; }, group: 'Economy', icon: 'building', name: 'Buildings', pkg: 'U4', load: () => import('./screens/building.js') },
  { id: 'registry', slot: 'main', panel: 'full', group: 'Economy', icon: 'building', name: 'Building Registry', pkg: 'U4', nav: false, load: () => import('./screens/registry.js') },
  { id: 'planner', slot: 'main', panel: 'side', map: (a) => (a.type ? { overlay: 'room', type: a.type } : null), group: 'Economy', icon: 'crane', name: 'Construction', pkg: 'U4', nav: false, load: () => import('./screens/planner.js') },
  { id: 'works', slot: 'main', panel: 'side', group: 'Economy', icon: 'timer', name: 'Construction queue', pkg: 'U4', nav: false, load: () => import('./screens/works.js') },
  { id: 'good', slot: 'main', panel: 'side', map: (a) => (a.good ? { overlay: 'prices', good: a.good, ref: 'capital' } : null), group: 'Economy', icon: 'market', name: 'Good', pkg: 'U5', nav: false, rail: 'market', load: () => import('./screens/good.js') },
  { id: 'market', slot: 'main', panel: 'side', map: { overlay: 'shortages' }, group: 'Economy', icon: 'market', name: 'Market', pkg: 'U5', load: () => import('./screens/market.js') },
  { id: 'trade', slot: 'main', panel: 'side', map: { overlay: 'flows' }, group: 'Economy', icon: 'trade', name: 'Trade', pkg: 'U6', load: () => import('./screens/trade.js') },
  { id: 'freight', slot: 'main', panel: 'side', map: { overlay: 'bottlenecks' }, group: 'Economy', icon: 'wagon', name: 'Freight', pkg: 'U6', load: () => import('./screens/freight.js') },
  { id: 'overseas', slot: 'main', panel: 'side', map: { overlay: 'freight' }, group: 'Economy', icon: 'overseas', name: 'Overseas', pkg: 'U6', load: () => import('./screens/overseas.js') },
  { id: 'money', slot: 'main', panel: 'side', map: { overlay: 'output' }, group: 'Economy', icon: 'money', name: 'Budget', pkg: 'U7', load: () => import('./screens/money/index.js') },
  { id: 'workforce', slot: 'main', panel: 'side', map: { overlay: 'jobless' }, group: 'People', icon: 'worker', name: 'Workforce', pkg: 'U9', load: () => import('./screens/workforce.js') },
  { id: 'population', slot: 'main', panel: 'side', map: { overlay: 'living' }, group: 'People', icon: 'people', name: 'Population', pkg: 'U9', load: () => import('./screens/population.js') },
  { id: 'radicals', slot: 'main', panel: 'side', map: { overlay: 'unrest' }, group: 'People', icon: 'unrest', name: 'Radicals and Loyalists', pkg: 'U9', load: () => import('./screens/radicals.js') },   // V3 radicals / loyalists; turmoil is a state status (kit/turmoil.js)
  { id: 'laws', slot: 'main', panel: 'full', group: 'Politics', icon: 'laws', name: 'Politics', pkg: 'U8', load: () => import('./screens/politics.js').then((m) => m.view('laws')) },   // Politics: Overview · Government · Laws · Steps (V3)
  { id: 'interests', slot: 'main', panel: 'full', group: 'Politics', icon: 'interests', name: 'Politics', pkg: 'U8', nav: false, rail: 'laws', load: () => import('./screens/politics.js').then((m) => m.view('government')) },   // the Politics screen's Government tab
  { id: 'diplomacy', slot: 'main', panel: 'side', map: { overlay: 'relations' }, group: 'Politics', icon: 'diplomacy', name: 'Diplomacy', pkg: 'U8', load: () => import('./screens/diplomacy.js') },
  { id: 'techtree', slot: 'main', panel: 'full', group: 'Progress', icon: 'tech', name: 'Technology', pkg: 'U10', load: () => import('./screens/techtree.js') },
  { id: 'verdict', slot: 'main', panel: 'wide', group: 'Progress', icon: 'verdict', name: 'Verdict', pkg: 'U13', load: () => import('./screens/verdict.js') },
  { id: 'paths', slot: 'main', panel: 'side', group: 'Progress', icon: 'paths', name: 'Paths', pkg: 'U13', load: () => import('./screens/paths.js') },
  { id: 'why', slot: 'main', panel: 'side', group: 'Ledger', icon: 'why', name: 'Why?', pkg: 'U11', load: () => import('./screens/why.js') },
  { id: 'log', slot: 'main', panel: 'side', group: 'Ledger', icon: 'log', name: 'Log', pkg: 'U2', load: () => import('./screens/log.js') },
  { id: 'gazette', slot: 'main', panel: 'side', group: 'Ledger', icon: 'gazette', name: 'Gazette', pkg: 'U2', load: () => import('./screens/gazette.js') },
  { id: 'saves', slot: 'main', panel: 'full', group: 'Game', icon: 'save', name: 'Saves', pkg: 'U13', load: () => import('./screens/saves.js') },
  { id: 'setup', slot: 'main', panel: 'full', group: 'Game', icon: 'setup', name: 'New game', pkg: 'U13', load: () => import('./screens/setup.js') },
  { id: 'title', slot: 'main', panel: 'full', group: 'Game', icon: 'title', name: 'Title', pkg: 'U13', nav: false, load: () => import('./screens/title.js') },
]);

export const screenById = (id) => SCREENS.find((s) => s.id === id) ?? null;

/** panelKind(def) -> 'side' | 'wide' | 'full' (main screens; anything undeclared is full). */
export const panelKind = (def) => (def?.panel === 'side' ? 'side' : def?.panel === 'wide' ? 'wide' : 'full');

/** mapModeOf(def, args) -> the map mode a side panel asks for, or null. */
export function mapModeOf(def, args = {}, store = null) {
  const m = typeof def?.map === 'function' ? def.map(args ?? {}, store) : def?.map;
  return m && m.overlay ? m : null;
}
