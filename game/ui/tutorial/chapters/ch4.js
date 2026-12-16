// Tutorial chapter 4: Methods and professions (TUT ch4; needs P4 wages).
import { on, command, weeks, cell } from '../runner.js';

export default {
  id: 4, title: 'Methods and professions', needs: ['p4'], skips: 1,
  steps: [
    { id: 'picker', tick: on('open', (p) => p.screen === 'building'), card: 'Open a building page to see its Method cards.' },
    { id: 'method', owed: 'setMethod command', tick: command('setMethod'), card: 'Pick the Method that pays best at local prices.' },
    { id: 'workforce', tick: on('open', (p) => p.screen === 'workforce'), card: 'Open the Workforce screen: every profession, its jobs and its wage.' },
    { id: 'school', next: true, tick: command('build', (a) => a.type === 'trade_school'), card: 'Build a trade school, or press Next.' },
    { id: 'wait', tick: weeks(6), card: 'Let six weeks pass.' },
    { id: 'pin', tick: on('pin', (p) => p.explainId === 'wage:jorosum:mechanics'), card: 'Pin the wage of mechanics in Jorosum.' },
  ],
  success: { check: () => true, table: [
    { label: 'Steel price in Jorosum', icon: 'g-steel', unit: 'money', value: (c) => cell(c, 'price', 'jorosum', 'steel') },
  ] },
  learned: ['A Method changes what a building uses and whom it hires.', 'Skilled professions need schooling before they can be hired.', 'Wages follow the openings left unfilled.'],
};
