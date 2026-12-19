// Tutorial chapter 1: Feed your people (specs/P9-screens.md s.11; TUT ch1). Live numbers; the ledger's old
// "£0.04 rounding" is shown as its real lines: freight, traders' margin and the gap left over. Before the first week
// has run no trade route is priced, so the price ledger is the start price alone (worker/explain/prices.js); the cards
// say to run a week first. A 'rounding' line can still appear: that is display rounding only (kit, P9 s.5.1 T-K2).
import { on, command, count, either, cell, ownSum, live } from '../runner.js';

const ID = 'price:jorosum:grain';
export default {
  id: 1, title: 'Feed your people', needs: [], skips: 1,
  steps: [
    { id: 'overlay', showMe: '#nav [data-open="map"]', tick: on('overlay', (p) => p.id === 'prices' && p.good === 'grain'),
      card: (c) => `Bread is expensive in Jorosum: grain costs ${live(cell(c, 'price', 'jorosum', 'grain'))} a unit there. Open the Map, pick the Prices map mode and choose grain to see where it is cheap and where it is dear.` },
    { id: 'tip', tick: on('tip', (p) => p.explainId === ID),
      card: 'Run one week (Play, then Pause), then hover the grain price of Jorosum. The tooltip is its ledger: every line that makes up the price.' },
    { id: 'pin', tick: on('pin', (p) => p.explainId === ID),
      card: "Click the price to pin its ledger in the Explain drawer. Look for the freight, the traders' margin and the gap left over: each is a named line of its own." },
    // Phase 10: the player's build command is state_build (P5 works queue), but Cascoren's Market economy lets the state
    // build only infrastructure and public buildings (statebuild.lawAllows), so a farm is refused ('law'). Farms are
    // built by private owners; the step offers the market tool, a farm subsidy (nudge, levies.js), on the card itself
    // (no screen issues nudge or state_build yet). Under a Mixed or Planned economy two state_build farms also tick.
    { id: 'build', tick: either(command('nudge', (a) => a.kind === 'subsidy' && a.type === 'farm'), count(command('state_build', (a) => a.type === 'farm'), 2)),
      act: [{ label: 'Subsidise farms (the treasury covers their losses)', icon: 'coin', cmd: () => ({ kind: 'nudge', args: { kind: 'subsidy', type: 'farm', on: true } }) }],
      card: 'Feed Jorosum from home. Under Laissez-Faire the state can Build only railways, ports, canals and public buildings, so farms are built by your owners when farming pays. To get more of them, Subsidise farms with the button below: the treasury covers every farm\'s losses, so farms keep their staff and wages. (Under a more state-run economic system you can Build farms yourself in Construction.)' },
    { id: 'crumb', tick: on('crumb', (p) => p.length >= 2),
      card: 'In the drawer, follow the freight link from the price to its route: the breadcrumb shows where you came from.' },
    // night 3, bible s.20: every chapter ends with a Why? trail (Next skips it)
    { id: 'whytrail', next: true, tick: on('why'), card: "Last, the Why? trail. Press Why? on any alert (or on Jorosum's turmoil from the map) and read the chain back to what started it: every crisis walks back in five steps or fewer." },
  ],
  success: {
    check: () => true,
    table: [
      { label: 'Grain price in Jorosum', icon: 'g-grain', unit: 'money', value: (c) => cell(c, 'price', 'jorosum', 'grain') },
      { label: 'Grain made in Cascoren a week', icon: 'g-grain', unit: 'qty', value: (c) => ownSum(c, 'made', 'grain') },
    ],
  },
  learned: [
    'The Prices map mode compares every state with the median price of the good.',
    'A price tooltip is a ledger whose lines add up to the price exactly.',
    "Imported goods carry freight, the traders' margin and any gap above the landed cost.",
  ],
};
