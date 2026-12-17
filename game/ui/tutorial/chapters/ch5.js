// Tutorial chapter 5: Roads and rails (TUT ch5; two skips). Best savings is owed (P6/P7): that step shows a lock.
import { on, command, cell, live, builds } from '../runner.js';

export default {
  id: 5, title: 'Roads and rails', needs: [], skips: 2,
  steps: [
    { id: 'freight', tick: on('overlay', (p) => p.id === 'freight'), card: 'Switch the map to the Freight map mode: what each leg costs to cross.' },
    { id: 'savings', tick: on('open', (p) => p.screen === 'trade' && p.tab === 'savings'), card: 'Open Trade, Best savings.' },
    { id: 'build', owed: 'railways need Locomotive lines (T-05), not known in this chapter', tick: builds('railway'), card: 'Build a railway on the leg into Jorosum.' },
    { id: 'open', owed: 'railway building time', next: true, tick: () => false, card: 'Wait for the railway to open.' },
    { id: 'prices', tick: on('overlay', (p) => p.id === 'prices' && p.good === 'grain'),
      card: (c) => `Back to the Prices map mode for grain: Jorosum pays ${live(cell(c, 'price', 'jorosum', 'grain'))} now.` },
    { id: 'pin', tick: on('crumb', (p) => String(p.last ?? '').startsWith('route')),
      card: 'Pin the grain price of Jorosum and follow its freight line until the breadcrumb ends at the route.' },
    // night 3, bible s.20: every chapter ends with a Why? trail (Next skips it)
    { id: 'whytrail', next: true, tick: on('why'), card: 'Last, the Why? trail. Press Why? on a price alert and follow it to the freight leg that makes the gap between two states.' },
  ],
  success: { check: () => true, table: [
    { label: 'Grain price in Jorosum', icon: 'g-grain', unit: 'money', value: (c) => cell(c, 'price', 'jorosum', 'grain') },
  ] },
  learned: ['Freight is part of every imported price.', 'A railway lowers the cost of a leg and so the price at the far end.', 'The route entry shows each part of the freight.'],
};
