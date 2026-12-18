// Tutorial chapter 2: Resources and mines (TUT ch2). Garranova–Jorosum is one hills leg (map.md), not 4 hops.
import { on, command, cell, ownSum, live, builds, either } from '../runner.js';

export default {
  id: 2, title: 'Resources and mines', needs: [], skips: 1,
  steps: [
    { id: 'select', tick: on('select', (p) => p.type === 'state' && p.id === 'garranova'),
      card: 'Click Garranova on the map. It has coal in the ground and lies one hills leg from Jorosum.' },
    { id: 'buildings', tick: on('open', (p) => p.screen === 'state' && p.tab === 'buildings'),
      card: 'Open the Buildings tab of the state view.' },
    // night 3: was owed on a 'build' command no screen sends. Cascoren's Market economy reserves mines for private
    // owners (the state order is refused 'law'), so as in ch1 the card offers the subsidy; a state order ticks under a
    // Mixed or Planned economy.
    { id: 'build', tick: either(command('nudge', (a) => a.kind === 'subsidy' && a.type === 'coalmine'), builds('coalmine')),
      act: [{ label: 'Subsidise coal mines (the treasury covers their losses)', icon: 'coin', cmd: () => ({ kind: 'nudge', args: { kind: 'subsidy', type: 'coalmine', on: true } }) }],
      card: 'Get a coal mine dug in Garranova. Under Laissez-Faire the state cannot Build mines: your owners build them when they pay, and the Coal mine page shows what Garranova\'s coal would return them. Subsidise coal mines with the button below (the treasury covers their losses) so they keep their staff and wages.' },
    { id: 'pin', tick: on('pin', (p) => p.explainId === 'price:garranova:coal'),
      card: (c) => `Pin the coal price of Garranova (${live(cell(c, 'price', 'garranova', 'coal'))}). When Garranova sells coal away, the ledger reads in its exporting form: the price buyers elsewhere pay, less the haulage.` },
    { id: 'back', tick: on('back'), card: 'Use the back arrow in the drawer to return to the entry before.' },
    // night 3, bible s.20: every chapter ends with a Why? trail (Next skips it)
    { id: 'whytrail', next: true, tick: on('why'), card: 'Last, the Why? trail. Press Why? on an alert about a shortage or a price and follow it back to the mine, the harvest or the decision behind it.' },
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
