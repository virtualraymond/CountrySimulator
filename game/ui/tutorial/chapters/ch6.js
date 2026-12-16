// Tutorial chapter 6: Laws and Interests (TUT ch6; needs P5). "Policies" is the Laws board; clout is Voice; approval is Mood.
import { on, command, nationVal } from '../runner.js';

export default {
  id: 6, title: 'Laws and Interests', needs: ['p5'], skips: 1,
  steps: [
    { id: 'laws', tick: on('open', (p) => p.screen === 'laws'), card: 'Open the Laws board.' },
    { id: 'tip', tick: on('tip', (p) => String(p.explainId).includes('squires')), card: "Hover the Squires' Voice: how much they count when a law is weighed." },
    { id: 'preview', tick: on('preview', (p) => String(p.id ?? p.kind).includes('school')), card: 'Preview the board schools step of the Education law.' },
    { id: 'campaign', tick: command('startCampaign'), card: 'Start a campaign for it.' },
    { id: 'passed', next: true, tick: (c) => { const l = c.store?.get('law'); if (!l) return false; const k = JSON.stringify(Array.from(l)); c.memo.law0 ??= k; return k !== c.memo.law0; }, card: 'Wait until the law passes (or press Next).' },
    { id: 'pin', tick: on('pin', (p) => String(p.explainId).startsWith('campaign')), card: 'Pin the campaign entry: its chance line adds up its parts.' },
  ],
  success: { check: () => true, table: [{ label: 'Treasury', icon: 'treasury', unit: 'money', value: (c) => nationVal(c, 'treasury') }] },
  learned: ['Each Interest has a Voice and a Mood.', 'A campaign has a chance made of named parts.', 'Laws change who gains and who pays.'],
};
