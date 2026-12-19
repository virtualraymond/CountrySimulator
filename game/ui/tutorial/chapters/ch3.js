// Tutorial chapter 3: Supply chains (TUT ch3). Zanaror is next door (one highlands leg); its start iron mine is
// removed in set-up once the start tables place one (P8-start).
import { on, command, count, ownSum, cell, live, builds, either } from '../runner.js';

export default {
  id: 3, title: 'Supply chains', needs: [], skips: 1,
  steps: [
    // night 3: no iron alert shows in the first weeks of this world, so the iron price's own ledger also ticks the step
    { id: 'why', showMe: '#tb-badges', tick: either(on('why'), on('pin', (p) => p.explainId === 'price:jorosum:iron')),
      card: (c) => `Iron costs ${live(cell(c, 'price', 'jorosum', 'iron'))} in Jorosum and your steelworks is short of it. Run one week (Play, then Pause), then find out why: click the iron price of Jorosum (Markets tab of the state, or the Prices map mode) to pin its ledger, or open Current Situation (the alert medallions at the top) and press Why? on an alert.` },
    { id: 'overlay', tick: on('overlay', (p) => p.id === 'shortages'), card: 'Switch the map to the Shortages map mode.' },
    // night 3: was owed on a 'build' command no screen sends; Market economy: subsidy on the card (as ch1), or two state orders
    { id: 'build', tick: either(command('nudge', (a) => a.kind === 'subsidy' && a.type === 'ironmine'), builds('ironmine', 2)),
      act: [{ label: 'Subsidise iron mines (the treasury covers their losses)', icon: 'coin', cmd: () => ({ kind: 'nudge', args: { kind: 'subsidy', type: 'ironmine', on: true } }) }],
      card: 'Get iron mined: Zanaror next door has the ore. Under Laissez-Faire the state cannot Build mines: your owners do when they pay. Subsidise iron mines with the button below (the treasury covers their losses) so they keep their staff and wages.' },
    { id: 'steel', next: true, tick: (c) => (ownSum(c, 'made', 'steel') ?? 0) >= 5,
      card: (c) => `Wait until Cascoren makes 5 steel a week (now ${live(ownSum(c, 'made', 'steel'), 'qty')}).` },
    { id: 'pin', tick: on('pin', (p) => String(p.explainId).startsWith('buse:')),
      card: 'Pin the use line of the steelworks: its worst input decides how hard it can run.' },
    // night 3, bible s.20: every chapter ends with a Why? trail (Next skips it)
    { id: 'whytrail', next: true, tick: on('why'), card: "Last, the Why? trail again. Press Why? on the steelworks' shortage alert (or any alert) and check the chain now ends at the iron you built for." },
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
