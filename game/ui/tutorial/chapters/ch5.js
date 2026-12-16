// Tutorial chapter 5: Roads and rails (TUT ch5; two skips). Best savings is owed (P6/P7): that step shows a lock.
import { on, command, cell, live } from '../runner.js';

export default {
  id: 5, title: 'Roads and rails', needs: [], skips: 2,
  steps: [
    { id: 'freight', tick: on('overlay', (p) => p.id === 'freight'), card: 'Switch the map to the Freight overlay: what each leg costs to cross.' },
    { id: 'savings', owed: 'Best savings (Phase 6-7)', tick: on('open', (p) => p.screen === 'trade' && p.tab === 'savings'), card: 'Open Trade, Best savings.' },
    { id: 'build', owed: 'build command', tick: command('build', (a) => a.type === 'railway'), card: 'Build a railway on the leg into Jorosum.' },
    { id: 'open', owed: 'railway building time', next: true, tick: () => false, card: 'Wait for the railway to open.' },
    { id: 'prices', tick: on('overlay', (p) => p.id === 'prices' && p.good === 'grain'),
      card: (c) => `Back to the Prices overlay for grain: Jorosum pays ${live(cell(c, 'price', 'jorosum', 'grain'))} now.` },
    { id: 'pin', tick: on('crumb', (p) => String(p.last ?? '').startsWith('route')),
      card: 'Pin the grain price of Jorosum and follow its freight line until the breadcrumb ends at the route.' },
  ],
  success: { check: () => true, table: [
    { label: 'Grain price in Jorosum', icon: 'g-grain', unit: 'money', value: (c) => cell(c, 'price', 'jorosum', 'grain') },
  ] },
  learned: ['Freight is part of every imported price.', 'A railway lowers the cost of a leg and so the price at the far end.', 'The route entry shows each part of the freight.'],
};
