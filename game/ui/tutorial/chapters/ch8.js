// Tutorial chapter 8: Money and credit (TUT ch8; two skips). Six tabs; the bond rate line follows riskPremium's parts
// (live), not the TUT example. lendGrowth is owed by P3 (lock + Next until it is stored).
import { on, command, nationVal, live } from '../runner.js';

export default {
  id: 8, title: 'Money and credit', needs: [], skips: 2,
  steps: [
    { id: 'budget', tick: on('open', (p) => p.screen === 'money' && (p.tab ?? 'budget') === 'budget'), card: 'Open Money; it has six tabs. Start at the Budget.' },
    { id: 'bond', tick: command('issue_bond'), card: (c) => `Issue a bond. Your debt is ${live(nationVal(c, 'debt'))} now.` },
    { id: 'dial', tick: on('tip', (p) => String(p.explainId).startsWith('conf:')), card: 'Hover the credit dial: how sure the banks are.' },
    { id: 'rate', tick: command('setBankRate', (a) => a.rate >= 0.05), card: (c) => `Raise the bank rate to 5% or more (now ${live(nationVal(c, 'bankRate'), 'pct')}).` },
    { id: 'limit', next: true, tick: command('setLendingLimit'), card: 'Raise the lending limit, or press Next.' },
    { id: 'cool', next: true, tick: (c) => { const g = nationVal(c, 'lendGrowth'); return g !== undefined && g < 0.12; },
      card: (c) => (nationVal(c, 'lendGrowth') === undefined ? 'Lending growth is not stored yet (owed): press Next.' : `Wait until lending grows less than 12% a year (now ${live(nationVal(c, 'lendGrowth'), 'pct')}).`) },
    { id: 'pin', tick: on('pin', (p) => p.explainId === 'bond:cascoren'), card: 'Pin the bond rate of Cascoren: bank rate plus the named parts of the premium.' },
    { id: 'crumb', tick: on('crumb', (p) => p.length >= 2), card: 'Follow one of its links.' },
    // night 3, bible s.20: every chapter ends with a Why? trail (Next skips it)
    { id: 'whytrail', next: true, tick: on('why'), card: 'Last, the Why? trail. Press Why? on the treasury or credit alert and follow it back to the bond, the bank rate or the deficit behind it.' },
  ],
  success: { check: () => true, table: [
    { label: 'Bank rate', icon: 'bank', unit: 'pct', value: (c) => nationVal(c, 'bankRate') },
    { label: 'Debt', icon: 'treasury', unit: 'money', value: (c) => nationVal(c, 'debt') },
  ] },
  learned: ['A bond costs the bank rate plus a premium with named parts.', 'The bank rate cools lending.', 'Debt against yearly output decides how dear bonds get.'],
};
