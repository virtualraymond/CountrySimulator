// Screen registry (P9 s.1, s.8). The router (ui/app.js) imports screens from here; each module has the fixed
// interface { id, mount(el, ctx), update(snap, ctx), unmount() }. Until a package builds its screen the file is a
// stub (ui/stub.js) that says "not yet" with a lock chip; the owner replaces the stub file, never this list.
//
// slot: 'main' (one at a time, the router), or a fixed shell slot mounted once at boot (topbar, alerts, toasts, drawer).

export const SCREENS = Object.freeze([
  // fixed slots (U2, U11)
  { id: 'topbar', slot: 'topbar', icon: 'menu', name: 'Top bar', pkg: 'U2', load: () => import('./screens/topbar.js') },
  { id: 'watch', slot: 'watch', icon: 'pin', name: 'Outliner', pkg: 'U2', load: () => import('./screens/watch.js') },
  { id: 'alerts', slot: 'alerts', icon: 'alert', name: 'Alerts', pkg: 'U2', load: () => import('./screens/alerts.js') },
  { id: 'toasts', slot: 'toasts', icon: 'alert', name: 'Toasts', pkg: 'U2', load: () => import('./screens/toasts.js') },
  { id: 'cards', slot: 'cards', icon: 'cards', name: 'Event cards', pkg: 'U2', load: () => import('./screens/cards.js') },
  { id: 'drawer', slot: 'drawer', icon: 'why', name: 'Explain', pkg: 'U11', load: () => import('./screens/drawer.js') },
  // main screens, in nav order (group = nav heading)
  { id: 'map', slot: 'main', group: 'World', icon: 'map', name: 'Map', pkg: 'U3', load: () => import('./map/map.js') },
  { id: 'state', slot: 'main', group: 'World', icon: 'state', name: 'State', pkg: 'U4', load: () => import('./screens/state.js') },
  { id: 'building', slot: 'main', group: 'World', icon: 'building', name: 'Buildings', pkg: 'U4', load: () => import('./screens/building.js') },
  { id: 'planner', slot: 'main', group: 'World', icon: 'building', name: 'Construction', pkg: 'U4', nav: false, load: () => import('./screens/planner.js') },
  { id: 'market', slot: 'main', group: 'Economy', icon: 'market', name: 'Market', pkg: 'U5', load: () => import('./screens/market.js') },
  { id: 'trade', slot: 'main', group: 'Economy', icon: 'trade', name: 'Trade', pkg: 'U6', load: () => import('./screens/trade.js') },
  { id: 'overseas', slot: 'main', group: 'Economy', icon: 'overseas', name: 'Overseas', pkg: 'U6', load: () => import('./screens/overseas.js') },
  { id: 'money', slot: 'main', group: 'Economy', icon: 'money', name: 'Money', pkg: 'U7', load: () => import('./screens/money/index.js') },
  { id: 'workforce', slot: 'main', group: 'People', icon: 'worker', name: 'Workforce', pkg: 'U9', load: () => import('./screens/workforce.js') },
  { id: 'population', slot: 'main', group: 'People', icon: 'people', name: 'Population', pkg: 'U9', load: () => import('./screens/population.js') },
  { id: 'laws', slot: 'main', group: 'Politics', icon: 'laws', name: 'Laws', pkg: 'U8', load: () => import('./screens/laws.js') },
  { id: 'interests', slot: 'main', group: 'Politics', icon: 'interests', name: 'Interest Groups', pkg: 'U8', load: () => import('./screens/interests.js') },
  { id: 'diplomacy', slot: 'main', group: 'Politics', icon: 'diplomacy', name: 'Diplomacy', pkg: 'U8', load: () => import('./screens/diplomacy.js') },
  { id: 'techtree', slot: 'main', group: 'Progress', icon: 'tech', name: 'Technology', pkg: 'U10', load: () => import('./screens/techtree.js') },
  { id: 'verdict', slot: 'main', group: 'Progress', icon: 'verdict', name: 'Verdict', pkg: 'U13', load: () => import('./screens/verdict.js') },
  { id: 'paths', slot: 'main', group: 'Progress', icon: 'paths', name: 'Paths', pkg: 'U13', load: () => import('./screens/paths.js') },
  { id: 'why', slot: 'main', group: 'Ledger', icon: 'why', name: 'Why?', pkg: 'U11', nav: false, load: () => import('./screens/why.js') },
  { id: 'log', slot: 'main', group: 'Ledger', icon: 'log', name: 'Log', pkg: 'U2', load: () => import('./screens/log.js') },
  { id: 'gazette', slot: 'main', group: 'Ledger', icon: 'gazette', name: 'Gazette', pkg: 'U2', load: () => import('./screens/gazette.js') },
  { id: 'saves', slot: 'main', group: 'Game', icon: 'save', name: 'Saves', pkg: 'U13', load: () => import('./screens/saves.js') },
  { id: 'setup', slot: 'main', group: 'Game', icon: 'setup', name: 'New game', pkg: 'U13', load: () => import('./screens/setup.js') },
  { id: 'title', slot: 'main', group: 'Game', icon: 'title', name: 'Title', pkg: 'U13', nav: false, load: () => import('./screens/title.js') },
]);

export const screenById = (id) => SCREENS.find((s) => s.id === id) ?? null;
