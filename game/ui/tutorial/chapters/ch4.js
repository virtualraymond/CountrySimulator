// Tutorial chapter 4: Methods and professions (TUT ch4; needs P4 wages).
import { on, command, weeks, cell, builds } from '../runner.js';

export default {
  id: 4, title: 'Production Methods and professions', needs: ['p4'], skips: 1,
  steps: [
    { id: 'picker', tick: on('open', (p) => p.screen === 'building'), card: 'Open a building page to see its Production Method cards.' },
    { id: 'method', owed: 'switching production methods of privately owned buildings (owners choose; you switch state-owned ones or under a Command Economy)', tick: command('set_method'), card: 'Pick the Production Method that pays best at local prices.' },
    { id: 'workforce', tick: on('open', (p) => p.screen === 'workforce'), card: 'Open the Workforce screen: every profession, its jobs and its wage.' },
    { id: 'school', next: true, tick: builds('trade_school'), card: 'A trade school halves the engineer apprenticeship (26 to 13 weeks), but it needs Mechanics\' institutes (S-ED3), not known yet here: press Next. Once known, open Construction and Build the school there.' },   // night 3: was the unsent 'build' kind
    { id: 'wait', tick: weeks(6), card: 'Let six weeks pass.' },
    { id: 'pin', tick: on('pin', (p) => p.explainId === 'wage:jorosum:mechanics'), card: 'Pin the wage of engineers in Jorosum.' },
    // night 3, bible s.20: every chapter ends with a Why? trail (Next skips it)
    { id: 'whytrail', next: true, tick: on('why'), card: 'Last, the Why? trail. Press Why? on a wage or unemployed alert and follow it back: a production method, a school or a shortage of hands is usually at the end of it.' },
  ],
  success: { check: () => true, table: [
    { label: 'Steel price in Jorosum', icon: 'g-steel', unit: 'money', value: (c) => cell(c, 'price', 'jorosum', 'steel') },
  ] },
  learned: ['A Production Method changes what a building uses and whom it hires.', 'Skilled professions need schooling before they can be hired.', 'Wages follow the vacancies left unfilled.'],
};
