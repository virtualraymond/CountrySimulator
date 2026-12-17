// Tutorial chapter 6: Laws and Interests (TUT ch6; needs P5). "Policies" is the Laws board; clout is Voice; approval is Mood.
import { on, command, nationVal } from '../runner.js';

// night 3: the Voice cell's ledger id is voice:<me>:<interest index> (laws.js); squires is row 1 of interest_groups.json
const SQUIRES = 1;

export default {
  id: 6, title: 'Laws and Interest Groups', needs: ['p5'], skips: 1,
  steps: [
    { id: 'laws', tick: on('open', (p) => p.screen === 'laws'), card: 'Open the Laws board.' },
    { id: 'tip', tick: on('tip', (p, c) => String(p.explainId).includes('squires') || String(p.explainId) === `voice:${c.me}:${SQUIRES}`), card: "Hover the Landowners' Clout: how much they count when a law is weighed." },
    { id: 'preview', tick: on('preview', (p) => String(p.id ?? p.kind).includes('school')), card: 'Open the Public Schools step of the Education System law to read what it would do.' },
    { id: 'campaign', tick: command('startCampaign'), card: 'Enact it: start the enactment.' },
    { id: 'passed', next: true, tick: (c) => { const l = c.store?.get('law'); if (!l) return false; const k = JSON.stringify(Array.from(l)); c.memo.law0 ??= k; return k !== c.memo.law0; }, card: 'Wait until the law passes (or press Next).' },
    { id: 'pin', tick: on('pin', (p) => String(p.explainId).startsWith('campaign')), card: 'Pin the enactment entry: its chance line adds up its parts.' },
    // night 3, bible s.20: every chapter ends with a Why? trail (Next skips it)
    { id: 'whytrail', next: true, tick: on('why'), card: "Last, the Why? trail. Press Why? on an Interest Group's anger or a state's turmoil and follow it back to the law or the price that moved it." },
  ],
  success: { check: () => true, table: [{ label: 'Treasury', icon: 'treasury', unit: 'money', value: (c) => nationVal(c, 'treasury') }] },
  learned: ['Each Interest Group has Clout and Approval.', 'An enactment has a chance made of named parts.', 'Laws change who gains and who pays.'],
};
