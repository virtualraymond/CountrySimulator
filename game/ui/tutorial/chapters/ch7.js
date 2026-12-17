// Tutorial chapter 7: Trade and tariffs (TUT ch7; needs rival plans, P7). The tariff is levied on the border value
// (source + freight before the border, C2 landedCost), so the card's numbers are live.
import { on, command, cell, live, either } from '../runner.js';

export default {
  id: 7, title: 'Trade and tariffs', needs: ['p7'], skips: 1,
  steps: [
    // night 3: no cloth alert shows in the first weeks of this world, so the cloth price's own ledger also ticks the step
    { id: 'why', tick: either(on('why'), on('pin', (p) => p.explainId === 'price:jorosum:cloth')), card: (c) => `Cloth sells for ${live(cell(c, 'price', 'jorosum', 'cloth'))} in Jorosum and your mills are losing ground. Run one week (Play, then Pause), then find out why: click the cloth price of Jorosum (Markets tab of the state) to pin its ledger, or press Why? on an alert in Needs your attention.` },
    { id: 'link', tick: on('whyLink'), card: "Follow the trail to the rival's decision that started it." },
    { id: 'flows', tick: on('overlay', (p) => p.id === 'flows' && p.good === 'cloth'), card: 'Show the Flows map mode for cloth.' },
    { id: 'protect', tick: command('tariffException', (a) => a.good === 'cloth' && a.kind === 'protect'), card: 'In Trade, add a protect exception for cloth. The preview shows the duty on the border value.' },
    { id: 'wait', next: true, tick: () => false, card: 'Press Next when you have read the preview.' },
    { id: 'pin', tick: on('pin', (p) => p.explainId === 'price:jorosum:cloth'), card: 'Pin the cloth price of Jorosum: the tariff is now one of its lines.' },
    // night 3, bible s.20: every chapter ends with a Why? trail (Next skips it)
    { id: 'whytrail', next: true, tick: on('why'), card: "Last, the Why? trail again. Press Why? on the tariff-war alert or a cloth price alert and follow it to the rival's decision and your answer to it." },
  ],
  success: { check: () => true, table: [{ label: 'Cloth price in Jorosum', icon: 'g-cloth', unit: 'money', value: (c) => cell(c, 'price', 'jorosum', 'cloth') }] },
  learned: ['Rivals act for reasons you can read.', 'A tariff is charged on the value at the border, freight included.', 'Protection raises the home price.'],
};
