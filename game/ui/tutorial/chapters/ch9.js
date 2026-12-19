// Tutorial chapter 9: Weathering a panic (TUT ch9; two skips). One banking sector per nation: "Cascoren's banks".
// The card is chosen during the Panic (one card per Panic; with none, the banks are let fail).
import { on, command, either, weeks, nationVal, PHASE_NO, live } from '../runner.js';

export default {
  id: 9, title: 'Weathering a panic', needs: ['p4', 'p5'], skips: 2,
  steps: [
    { id: 'why', tick: on('why'), card: (c) => `Confidence in Cascoren's banks is ${live(nationVal(c, 'conf'), 'qty')} of 100. Run one week (Play, then Pause) and press Why? on an alert in Current Situation (the alert medallions at the top). A strain alert joins them once confidence falls 5 points in a quarter.` },   // night 3: no strain alert exists in the first weeks (banks.js: a 5-point drop against 3 month ends ago)
    { id: 'panic', next: true, tick: (c) => nationVal(c, 'phase') === PHASE_NO.panic,
      card: 'When the panic comes the game pauses. Wait for it (or press Next).' },
    { id: 'card', tick: command('crisisCard'), card: "Choose a crisis card for Cascoren's banks. With no card, they are let fail." },
    { id: 'works', next: true, tick: command('set_works'), card: 'Start public works for the unemployed, or press Next.' },
    { id: 'recover', tick: either((c) => nationVal(c, 'phase') === PHASE_NO.recovery, weeks(26)), card: 'Wait for recovery, at most 26 weeks.' },
    { id: 'link', tick: on('whyLink'), card: 'Open Why? on the confidence and follow it to your own crisis-card decision.' },
  ],
  success: { check: (c) => nationVal(c, 'phase') !== PHASE_NO.panic, table: [
    { label: 'Bank confidence', icon: 'bank', unit: 'qty', value: (c) => nationVal(c, 'conf') },
    { label: 'Treasury', icon: 'treasury', unit: 'money', value: (c) => nationVal(c, 'treasury') },
  ] },
  learned: ['Panics start when losses eat bank capital.', 'A crisis card is one choice per Panic.', 'The works programme is for jobs in a slump; the bank tools are for the banks.'],
};
