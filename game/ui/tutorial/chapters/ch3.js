// Tutorial chapter 3: Supply chains (TUT ch3). Zanaror is next door (one highlands leg); its start iron mine is
// removed in set-up once the start tables place one (P8-start).
import { on, command, count, ownSum, cell, live } from '../runner.js';

export default {
  id: 3, title: 'Supply chains', needs: [], skips: 1,
  steps: [
    { id: 'why', showMe: '#alerts', tick: on('why'),
      card: (c) => `Iron costs ${live(cell(c, 'price', 'jorosum', 'iron'))} in Jorosum and your steelworks is short of it. Press Why? on the alert about it.` },
    { id: 'overlay', tick: on('overlay', (p) => p.id === 'shortages'), card: 'Switch the map to the Shortages overlay.' },
    { id: 'build', owed: 'build command', tick: count(command('build', (a) => a.type === 'ironmine'), 2),
      card: 'Build two iron mines; Zanaror next door has the ore.' },
    { id: 'steel', next: true, tick: (c) => (ownSum(c, 'made', 'steel') ?? 0) >= 5,
      card: (c) => `Wait until Cascoren makes 5 steel a week (now ${live(ownSum(c, 'made', 'steel'), 'qty')}).` },
    { id: 'pin', tick: on('pin', (p) => String(p.explainId).startsWith('buse:')),
      card: 'Pin the use line of the steelworks: its worst input decides how hard it can run.' },
  ],
  success: {
    check: (c) => (ownSum(c, 'made', 'steel') ?? 0) >= 5,
    table: [
      { label: 'Iron price in Jorosum', icon: 'g-iron', unit: 'money', value: (c) => cell(c, 'price', 'jorosum', 'iron') },
      { label: 'Steel made in Cascoren a week', icon: 'g-steel', unit: 'qty', value: (c) => ownSum(c, 'made', 'steel') },
    ],
  },
  learned: [
    'A building runs only as hard as its scarcest input allows.',
    'Why? walks back from an alert to the change that caused it.',
    'Feeding a chain from next door costs one leg of freight.',
  ],
};
