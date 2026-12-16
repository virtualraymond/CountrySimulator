// Tutorial chapter 2: Resources and mines (TUT ch2). Garranova–Jorosum is one hills leg (map.md), not 4 hops.
import { on, command, cell, ownSum, live } from '../runner.js';

export default {
  id: 2, title: 'Resources and mines', needs: [], skips: 1,
  steps: [
    { id: 'select', tick: on('select', (p) => p.type === 'state' && p.id === 'garranova'),
      card: 'Click Garranova on the map. It has coal in the ground and lies one hills leg from Jorosum.' },
    { id: 'buildings', tick: on('open', (p) => p.screen === 'state' && p.tab === 'buildings'),
      card: 'Open the Buildings tab of the state view.' },
    { id: 'build', owed: 'build command', tick: command('build', (a) => a.type === 'coalmine'),
      card: 'Build a coal mine in Garranova.' },
    { id: 'pin', tick: on('pin', (p) => p.explainId === 'price:garranova:coal'),
      card: (c) => `Pin the coal price of Garranova (${live(cell(c, 'price', 'garranova', 'coal'))}). When Garranova sells coal away, the ledger reads in its exporting form: the price buyers elsewhere pay, less the haulage.` },
    { id: 'back', tick: on('back'), card: 'Use the back arrow in the drawer to return to the entry before.' },
  ],
  success: {
    check: () => true,
    table: [
      { label: 'Coal price in Garranova', icon: 'g-coal', unit: 'money', value: (c) => cell(c, 'price', 'garranova', 'coal') },
      { label: 'Coal made in Cascoren a week', icon: 'g-coal', unit: 'qty', value: (c) => ownSum(c, 'made', 'coal') },
    ],
  },
  learned: [
    'States differ in what lies in the ground; mines go where the resource is.',
    'The gap between two states is set by the haulage price along the leg between them.',
    'The drawer keeps a breadcrumb; the back arrow returns to the entry before.',
  ],
};
