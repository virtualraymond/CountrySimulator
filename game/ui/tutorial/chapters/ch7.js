// Tutorial chapter 7: Trade and tariffs (TUT ch7; needs rival plans, P7). The tariff is levied on the border value
// (source + freight before the border, C2 landedCost), so the card's numbers are live.
import { on, command, cell, live, either } from '../runner.js';

export default {
  id: 7, title: 'Trade and tariffs', needs: ['p7'], skips: 1,
  steps: [
    // night 3: no fabric alert shows in the first weeks of this world, so the fabric price's own ledger also ticks the step
    { id: 'why', tick: either(on('why'), on('pin', (p) => p.explainId === 'price:jorosum:fabric')), card: (c) => `Fabric sells for ${live(cell(c, 'price', 'jorosum', 'fabric'))} in Jorosum and your mills are losing ground. Run one week (Play, then Pause), then find out why: click the fabric price of Jorosum (Markets tab of the state) to pin its ledger, or press Why? on an alert in Needs your attention.` },
    { id: 'link', tick: on('whyLink'), card: "Follow the trail to the rival's decision that started it." },
    { id: 'flows', tick: on('overlay', (p) => p.id === 'flows' && p.good === 'fabric'), card: 'Show the Flows map mode for fabric.' },
    { id: 'protect', tick: command('setTariffLevel', (a) => a.good === 'fabric' && a.dir === 'import' && a.level >= 2), card: 'In Trade, open Tariffs and raise fabric imports to High Tariffs. Each step shows its rate under your Trade Policy law when you point at it.' },
    { id: 'wait', next: true, tick: () => false, card: 'Press Next when you have read the step titles.' },
    { id: 'pin', tick: on('pin', (p) => p.explainId === 'price:jorosum:fabric'), card: 'Pin the fabric price of Jorosum: the tariff is now one of its lines.' },
    // night 3, bible s.20: every chapter ends with a Why? trail (Next skips it)
    { id: 'whytrail', next: true, tick: on('why'), card: "Last, the Why? trail again. Press Why? on the tariff-war alert or a fabric price alert and follow it to the rival's decision and your answer to it." },
  ],
  success: { check: () => true, table: [{ label: 'Fabric price in Jorosum', icon: 'g-fabric', unit: 'money', value: (c) => cell(c, 'price', 'jorosum', 'fabric') }] },
  learned: ['Rivals act for reasons you can read.', 'A tariff is charged on the value at the border, freight included.', 'Protection raises the home price.'],
};
