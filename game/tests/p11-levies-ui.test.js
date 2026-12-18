// Stamp duties card (Budget, bible s.9.1) and Your nudges card (Investment, s.9.6) from the `levies` detail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modelOf } from '../ui/screens/money/index.js';
import { stampHtml } from '../ui/screens/money/budget.js';
import { nudgesHtml } from '../ui/screens/money/invest.js';
import { neighbours } from '../ui/screens/money/central.js';

const stat = { ids: { nations: ['a', 'b', 'c', 'x'], states: ['s0', 's1'] } };
const tables = { nations: { rows: [{ id: 'a', capital: 's0' }, { id: 'b', name: 'Bee', capital: 's1' }, { id: 'c', name: 'Cee', capital: 's1' }, { id: 'x', name: 'Nobody', capital: null }] },
  states: { rows: [{ id: 's0', name: 'Zero' }, { id: 's1', name: 'One' }] }, buildings: { rows: [{ id: 'mill', name: 'Mill' }] } };
const model = (levies, arrays = {}) => modelOf({ snap: { week: 10, arrays }, stat, tables, me: 0, cache: new Map([['levies', { data: levies }]]) });
const L = {
  on: true,
  stamp: [{ kind: 'shares', rate: 0.01, max: 0.05, open: false, tech: 'T-31', quarter: false, collected: 0 },
    { kind: 'building', rate: 0.02, max: 0.10, open: true, tech: 'T-36', quarter: false, collected: 1234 }],
  nudges: [{ id: 3, kind: 'subsidy', type: 'mill', state: null, building: null, rate: 0.05, until: null },
    { id: 4, kind: 'invite', type: null, state: 's1', building: null, rate: 0, until: 270 }],
  inviteLeft: { s0: 0, s1: 260 },
};

test('stamp duties: a locked duty shows its tech; an open one a set row sending set_stamp in fractions', () => {
  const h = stampHtml(model(L));
  assert.match(h, /needs T-31/);
  assert.match(h, /data-cmd="set_stamp"/);
  assert.match(h, /&quot;kind&quot;:&quot;building&quot;/);
  assert.match(h, /data-scale="0.01"/);
  assert.match(stampHtml(model({ ...L, stamp: [{ ...L.stamp[1], quarter: true }] })), /class="stp-b" aria-label="raise" data-cmd="set_stamp"/, 'no quarterly lock: the stepper stays after a change');
});

test('nudges: running nudges listed with Stop (not for invitations), state names, invite row with cooldowns', () => {
  const h = nudgesHtml(model(L));
  assert.match(h, /Subsidy/); assert.match(h, /Mill/); assert.match(h, /until stopped/);
  assert.match(h, /&quot;cancel&quot;:3/); assert.ok(!/&quot;cancel&quot;:4/.test(h), 'an invitation cannot be stopped');
  assert.match(h, /One/); assert.match(h, /again in 5 yr/);
  assert.match(h, /data-cmd="nudge"[^>]*&quot;kind&quot;:&quot;invite&quot;/);
  assert.match(nudgesHtml(model({ ...L, nudges: [] })), /No incentives running/);
});

test('neighbours: the largest other economies by output in gold, the pseudo-nation left out', () => {
  const m = model(L, { outputYear: [100, 50, 80, 999], par: [1, 2, 1, 1], phase: [1, 1, 3, 1], conf: [60, 55, 20, 60], panic: [0, 0, 1, 0], bankRate: [0.03, 0.04, 0.05, 0.03] });
  const r = neighbours(m);
  assert.deepEqual(r.map((x) => x.name), ['Bee', 'Cee']);   // 50 x 2 = 100 > 80; Nobody has no capital
  assert.equal(r[1].phase, 'panic'); assert.equal(r[1].panic, true);
});

test('banks: the latest failure per nation reads "Mar 1837", with the deposit cut', async () => {
  const { lastFailures } = await import('../ui/screens/money/banks.js');
  const recs = [{ week: 10, actor: { type: 'bank', id: 1 }, because: [{ factor: 'cut_share', value: 0.18 }] },
    { week: 62, actor: { type: 'bank', id: 1 }, because: [{ factor: 'cut_share', value: 0.05 }] }];
  const m = modelOf({ snap: { week: 70, date: { year: 1837 }, arrays: {} }, stat, tables, me: 0, cache: new Map([['reasons:bankfail', { data: recs }]]) });
  const f = lastFailures(m).get(1);
  assert.equal(f.week, 62); assert.equal(f.when, 'Mar 1837'); assert.equal(f.cut, 0.05);
});

test('debt: crowding out counts this year\'s bonds by holder; only the owners\' pool share crowds out building', async () => {
  const { crowding } = await import('../ui/screens/money/debt.js');
  const c = crowding([{ face: 100, start: 60, holderType: 'owners' }, { face: 50, start: 80, holderType: 'bank' }, { face: 70, start: 10, holderType: 'owners' }], 100);
  assert.equal(c.owners, 100); assert.equal(c.total, 150); assert.equal(c.byHolder.bank, 50);
});

test('invest: boom warning shows when credit overheats or 3+ goods are over-built, not otherwise', async () => {
  const { boomHtml, boomGoods } = await import('../ui/screens/money/invest.js');
  const mk = (coming, phase) => ({ me: 0, ids: { goods: ['a', 'b', 'c', 'd'] }, has: (f) => f === 'nComing', gName: (g) => g,
    v: (f, i) => (f === 'nComing' ? coming[i] : f === 'phase' ? phase : NaN) });
  assert.equal(boomHtml(mk([0, 0, 0, 0], 1)), '');
  assert.equal(boomGoods(mk([0.9, 0, 0.5, 0], 1)).length, 2);
  assert.equal(boomHtml(mk([0.9, 0, 0.5, 0], 1)), '');
  assert.match(boomHtml(mk([0.9, 0.8, 0.5, 0], 1)), /Investment boom\./);
  assert.match(boomHtml(mk([0, 0, 0, 0], 2)), /credit is overheating/);
});

test('state: profession mix bar sizes segments by heads and names the largest three', async () => {
  const { mixBar } = await import('../ui/screens/state.js');
  assert.equal(mixBar([{ p: 0, name: 'A', h: 0 }]), '');
  const h = mixBar([{ p: 0, name: 'Farmers', h: 60 }, { p: 1, name: 'Labourers', h: 30 }, { p: 2, name: 'Clerks', h: 10 }, { p: 3, name: 'X', h: NaN }]);
  assert.match(h, /flex:0\.6000/); assert.match(h, /Farmers 60%.*Labourers 30%.*Clerks 10%/);
});

test('budget: 5-year outlook gives the run-out week inside 5 years, else the cash in 5 years', async () => {
  const { outlook } = await import('../ui/screens/money/budget.js');
  assert.deepEqual(outlook(1000, -10, 0, 1836), { kind: 'runs-out', weeks: 100, when: 'Dec 1837' });
  assert.deepEqual(outlook(1000, 10, 0, 1836), { kind: 'cash', in5: 3600 });
  assert.deepEqual(outlook(100000, -10, 0, 1836), { kind: 'cash', in5: 97400 });
  assert.equal(outlook(NaN, 1, 0, 1836), null);
});

test('verdict: measure standing shares a rank on equal scores and counts the ties', async () => {
  const { measureStanding } = await import('../ui/screens/verdict.js');
  const all = [0, 1, 2, 3].map((n) => ({ n, id: `n${n}`, rank: n + 1, measures: [0, [50, 70, 50, 20][n]] }));
  assert.deepEqual([measureStanding(all, 2, 0).rank, measureStanding(all, 2, 0).tied], [1, 3]);
  const s = measureStanding(all, 2, 1);
  assert.equal(s.rank, 2); assert.equal(s.tied, 1); assert.equal(s.top[0].id, 'n1');
});

test('overseas: region mood is boom at 1.5x the normal purse, bust at half, else steady', async () => {
  const { regionMood } = await import('../ui/screens/overseas.js');
  assert.equal(regionMood(150, 100).word, 'boom'); assert.equal(regionMood(50, 100).word, 'bust');
  assert.equal(regionMood(100, 100).word, 'steady'); assert.equal(regionMood(1, 0), null);
});

test('diplomacy: sway line shows both directions and marks the orbit side', async () => {
  const { swayHtml } = await import('../ui/screens/diplomacy.js');
  const h = swayHtml({ over: { b: 12 }, under: { b: 71 }, orbit: 60 }, 'b');
  assert.match(h, /yours over them <span class="num">12/); assert.match(h, /theirs over you <span class="num tn tn-warn">[^]*?71<\/span>/); assert.match(h, /Power Bloc/);   // the orbit side is crown-marked; the line is in the hover
  assert.equal(swayHtml({ over: {}, under: {} }, 'b'), '');
});

test('debt: spell banner names what ends it; outside a spell the credit-limit room', async () => {
  const { spellHtml } = await import('../ui/screens/money/debt.js');
  const mk = (o) => ({ week: 10, v: (f) => o[f] });
  assert.equal(spellHtml(mk({})), '');
  const h = spellHtml(mk({ spell: 1, spellWeek: 3, creditLimit: 10000, debt: 12000, treasury: -500 }));
  assert.match(h, /default spell for 7 weeks/); assert.match(h, /debt down to/); assert.match(h, /out of overdraft/);
  assert.match(spellHtml(mk({ spell: 0, creditLimit: 10000, debt: 4000 })), /room for/);
});

test('laws: start dialog odds line shows weeks, weekly odds, cost and support; none without politics', async () => {
  const { oddsHtml } = await import('../ui/screens/laws.js');
  assert.match(oddsHtml(null), /not known/);
  const h = oddsHtml({ W: 40.2, p: 0.6, q: 0.1, S: 0.3, cost: 12 });
  assert.match(h, /About <b>43 weeks<\/b>/); assert.match(h, /a week/); assert.match(h, /support 30/); // night 3: rounded up to whole months (10 x 4.33)
});

test('overseas: purse change over the series; null with too few weeks or an empty purse', async () => {
  const { purseChange } = await import('../ui/screens/overseas.js');
  assert.equal(purseChange([NaN, 100, 110]).toFixed(2), '0.10');
  assert.equal(purseChange([100]), null);
  assert.equal(purseChange([0, 5]), null);
});

test('verdict: counterweight lead and share against the bible lines (1.5x the next, 20% of the continent)', async () => {
  const { counterweight, counterweightHtml } = await import('../ui/screens/verdict.js');
  const a = counterweight([10, 10, 10, 10, 10, 10, 10, 10], 0, [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(a.tone, 'pos'); assert.equal(a.lead, 1); assert.equal(a.share, 0.125);
  const b = counterweight([30, 10, 10, 10], 0, [0, 1, 2, 3]);
  assert.equal(b.tone, 'neg'); assert.equal(b.next, 1);
  const c = counterweight([13, 10, 10, 10, 10, 10, 10], 0, [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(c.tone, 'warn');
  assert.equal(counterweight([0, 5], 0, [0, 1]), null);
  assert.match(counterweightHtml(b, 'Rival'), /over the line/);
});

test('verdict: trend against 5 years before the newest scored year, or the oldest held; none with one year', async () => {
  const { verdictTrend, trendChip } = await import('../ui/screens/verdict.js');
  const ys = [1837, 1838, 1839, 1840, 1841, 1842, 1843].map((year, i) => ({ year, m: [10 + i, 0, 0, 0, 0, 0], total: 50 - i }));
  assert.deepEqual(verdictTrend(ys, 0), { d: 5, from: 1838 });
  assert.deepEqual(verdictTrend(ys, -1), { d: -5, from: 1838 });
  assert.deepEqual(verdictTrend(ys.slice(0, 3), 0), { d: 2, from: 1837 });
  assert.equal(verdictTrend(ys.slice(0, 1), 0), null);
  assert.match(trendChip({ d: 5, from: 1838 }), /▲5(\.0)? since 1838/);
});

test('diplomacy: answer score line names the group parts both ways', async () => {
  const { answerHtml } = await import('../ui/screens/diplomacy.js');
  assert.equal(answerHtml(null), '');
  const h = answerHtml({ score: -0.12, parts: [{ id: 'millmasters', v: 0.1 }, { id: 'squires', v: -0.22 }, { id: 'grange', v: 0 }] }, (x) => x.toUpperCase());
  assert.match(h, /refuses/); assert.match(h, /MILLMASTERS want freer trade \(\+0\.10\)/); assert.match(h, /SQUIRES want their tariffs kept \(−0\.22\)/);
  assert.doesNotMatch(h, /GRANGE/);
  assert.match(answerHtml({ score: 0, parts: [] }), /accepts/);
});

test('diplomacy: answer line for a Free trade nation says why it accepts', async () => {
  const { answerHtml } = await import('../ui/screens/diplomacy.js');
  assert.match(answerHtml({ score: 0, freeTrade: true, parts: [] }), /already Free Trade/);
});

test('interests: voice chart waits for two year ends, then draws one line per Interest', async () => {
  const { voiceChartHtml } = await import('../ui/screens/interests.js');
  const igs = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
  assert.match(voiceChartHtml([{ year: 1836, v: [0.5, 0.5] }], igs), /two year ends/);
  const h = voiceChartHtml([{ year: 1836, v: [0.5, 0.5] }, { year: 1837, v: [0.6, 0.4] }], igs);
  assert.equal((h.match(/<polyline/g) ?? []).length, 2); assert.match(h, /1836/); assert.match(h, /1837/);
});

test('central: phase kept from before is called out when lending grows under 5%', async () => {
  const { phaseKeptNote } = await import('../ui/screens/money/central.js');
  assert.match(phaseKeptNote('expansion', -0.15), /kept from before: lending is shrinking/);
  assert.equal(phaseKeptNote('expansion', 0.08), '');
  assert.equal(phaseKeptNote('depression', -0.2), '');
});

test('night 3: oddsHtml warns that a campaign would stall when the treasury cannot pay its weekly cost', async () => {
  const { oddsHtml } = await import('../ui/screens/laws.js');
  const o = { W: 22, p: 0.77, q: 0, S: 0.3, cost: 3.85 };
  assert.match(oddsHtml(o, -6704), /would stall/);
  assert.match(oddsHtml(o, 2), /would stall/);
  assert.doesNotMatch(oddsHtml(o, 100), /would stall/);
  assert.doesNotMatch(oddsHtml(o), /would stall/, 'no treasury known: no warning');
});

test('night 3: openRatioHtml shows openings per jobless worker (bible s.12)', async () => {
  const { openRatioHtml } = await import('../ui/screens/workforce.js');
  assert.equal(openRatioHtml(0, 5), '');
  assert.match(openRatioHtml(12, 5), /2\.4 per unemployed/);
  assert.match(openRatioHtml(12, 5), /tn-warn/);
  assert.match(openRatioHtml(1, 10), /0\.1 per unemployed/);
  assert.match(openRatioHtml(3, 0), /no unemployed/);
});

test('night 3: nationalRates adds age bands and the slum share of city people (bible s.13)', async () => {
  const { nationalRates } = await import('../ui/screens/population.js');
  const n = nationalRates([
    { people: 100, city: 0.5, births: 1, deaths: 1, migIn: 0, migOut: 0, ages: [30, 60, 10], slum: 10 },
    { people: 100, city: 0, births: 1, deaths: 1, migIn: 0, migOut: 0, ages: [40, 50, 10], slum: 0 },
  ]);
  assert.deepEqual(n.ages.map((x) => Math.round(x * 100)), [35, 55, 10]);
  assert.equal(n.slum, 0.2);
  const old = nationalRates([{ people: 100, city: 0.2, births: 1, deaths: 1 }]);
  assert.equal(old.ages, null); assert.equal(old.slum, null);
});

test('night 3: portsHtml lists each own port with sail weeks, steam and Grain freight (bible s.8.1)', async () => {
  const { portsHtml } = await import('../ui/screens/overseas.js');
  const h = portsHtml([{ state: 'a', sailWeeks: 6, steam: false, freight: 0.42 }, { state: 'b', sailWeeks: 9, steam: true, freight: null }], { states: { rows: [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }] } });
  assert.match(h, /Alpha <b>6 wk<\/b>/);
  assert.match(h, /£0\.42/);
  assert.match(h, /Beta <b>9 wk<\/b> steam/);
});

test('night 3: membersOf uses the engine leanings (snapshot lean) and shows drift since the first year (bible s.11)', async () => {
  const { membersOf } = await import('../ui/screens/interests.js');
  const tables = { professions: { rows: [{ id: 'hands', name: 'Hands' }, { id: 'gentry', name: 'Gentry' }] } };
  const statik = { stateNation: [0], ids: { professions: ['hands', 'gentry'] } };
  const lean = new Float64Array(2 * 6); lean[0 * 6 + 0] = 40; lean[1 * 6 + 0] = 0;   // me 0: hands 40% millmasters
  const snap = { arrays: { pHead: Float64Array.from([100, 10]), lean } };
  const ig = { id: 'millmasters', leanings: { hands: 10, gentry: 5 } };
  const first = { year: 1836, v: Array.from({ length: 12 }, (_, i) => (i === 0 ? 30 : 0)) };
  const m = membersOf(tables, snap, statik, 0, ig, [first, { year: 1837, v: [] }]);
  assert.equal(m.length, 1, 'gentry at 0% live lean drops out');
  assert.equal(m[0].lean, 40); assert.equal(m[0].drift, 10); assert.equal(m[0].members, 40);
  const t = membersOf(tables, { arrays: { pHead: Float64Array.from([100, 10]) } }, statik, 0, ig);
  assert.equal(t[0].lean, 10, 'no snapshot lean: the table leanings'); assert.equal(t[0].drift, null);
});

test('night 3: intentionsHtml shows a nation\'s running campaign and queued state works (bible s.15)', async () => {
  const { intentionsHtml } = await import('../ui/screens/diplomacy.js');
  const tables = { states: { rows: [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }] }, buildings: { rows: [{ id: 'railway', name: 'Railway' }] } };
  const h = intentionsHtml({ campaign: { group: 'tariff', law: 'Protectionist 25%', progress: 0.4 }, works: [{ type: 'railway', state: 'a', to: 'b' }] }, tables);
  assert.match(h, /enacts <b>Protectionist 25%<\/b> <small>\(40%\)/);
  assert.match(h, /plans a railway in Alpha to Beta/);
  assert.match(intentionsHtml({ campaign: null, works: [] }, tables), /none announced/);
  assert.equal(intentionsHtml(null, tables), '');
});

test('night 3: holdBackHtml names a strike and a politics output cut', async () => {
  const { holdBackHtml } = await import('../ui/screens/building.js');
  const A = { bStrike: [1], bOutM: [0], bRun: [1] };
  assert.match(holdBackHtml({}, { type: 'textile' }, 's', {}, A, 0), /On strike/);
  const B = { bStrike: [0], bOutM: [0.8], bRun: [1] };
  assert.match(holdBackHtml({}, { type: 'textile' }, 's', {}, B, 0), /cut its output to <b>80%/);
  assert.equal(holdBackHtml({}, { type: 'textile' }, 's', {}, { bStrike: [0], bOutM: [1], bRun: [1] }, 0), '');
});

test('night 3: a scrapped building does not also read "On strike"', async () => {
  const { holdBackHtml } = await import('../ui/screens/building.js');
  const h = holdBackHtml({}, { type: 'textile' }, 's', {}, { bStrike: [1], bOutM: [0], bRun: [1], bClosed: [1], bBuilt: [1] }, 0);
  assert.match(h, /Scrapped/);
  assert.doesNotMatch(h, /On strike/);
});

test('night 3: fedHtml shows the staple needs met per profession with a tone (bible s.12)', async () => {
  const { fedHtml } = await import('../ui/screens/workforce.js');
  assert.match(fedHtml(1), /tn-pos[^>]*>100%/);
  assert.match(fedHtml(0.9), /tn-warn[^>]*>90%/);
  assert.match(fedHtml(0.5), /tn-neg[^>]*>50%/);
  assert.doesNotMatch(fedHtml(undefined), /%/);
});

test('night 3: an event card locks the table options core does not offer (H01 B and C)', async () => {
  const { eventCardHtml } = await import('../ui/screens/cards.js');
  const row = { name: 'Poor outlook', choices: 'A) Wait: nothing now. B) Buy forward: treasury buys grain abroad. C) Release state stocks early: stocks sold now.' };
  const h = eventCardHtml({ id: 7, event: 'H01', offered: ['A'] }, row);
  assert.match(h, /data-choose="A"/);
  assert.doesNotMatch(h, /data-choose="B"/);
  assert.doesNotMatch(h, /data-choose="C"/);
  assert.equal((h.match(/disabled title=/g) ?? []).length, 2);
  // older lists without `offered`: every option stays open
  assert.match(eventCardHtml({ id: 7, event: 'H01' }, row), /data-choose="B"/);
  const { offeredChoices } = await import('../core/events/cards.js');
  await import('../core/events/harvest.js');
  assert.deepEqual(offeredChoices({ world: {}, tables: {} }, { event: 'H01', nation: 0 }), ['A']);
});

test('night 3: a rival\'s event card note names the rival; the player\'s reads "A decision is waiting"', async () => {
  const { alertInfo, names } = await import('../ui/screens/alerts.js');
  const tables = { nations: { rows: [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }] }, events: { rows: [{ id: 'H01', name: 'Poor outlook' }] } };
  const N = names(tables, 'a');
  assert.equal(alertInfo({ kind: 'event-card', event: 'H01', nation: 'a' }, N).text, 'A decision is waiting: Poor outlook');
  assert.equal(alertInfo({ kind: 'event-card', event: 'H01', nation: 'b' }, N).text, 'Beta faces a decision: Poor outlook');
  assert.equal(alertInfo({ kind: 'event-card', event: 'H01', nation: 'b' }, names(tables)).text, 'A decision is waiting: Poor outlook');
});

test('night 3: the famine mark follows core\'s famine state, not a count of weeks the screen was open', async () => {
  const { coreFamine, fedCell } = await import('../ui/screens/population.js');
  const A = { famineS: [0.6, 0, 0], famCntS: [0, 5, 0] };
  assert.deepEqual(coreFamine(A, 0), { weeks: 12, famine: true, share: 0.6 });
  assert.deepEqual(coreFamine(A, 1), { weeks: 5, famine: false, share: 0 });
  assert.equal(coreFamine({}, 0), null);
  assert.match(fedCell(0.37, coreFamine(A, 0)), /famine · 60% of people/);
  assert.match(fedCell(0.7, coreFamine(A, 1)), /famine watch 5\/12/);
  assert.doesNotMatch(fedCell(0.99, coreFamine(A, 2)), /famine/);
});

test('night 3: a tax whose technology is unknown shows a lock, and the deficit advice does not offer it', async () => {
  const { taxControlsHtml, taxLockHtml } = await import('../ui/screens/money/budget.js');
  const { modelOf } = await import('../ui/screens/money/index.js');
  const tables = { techs: { rows: [{ id: 'T-36', name: 'Profit tax' }] } };
  const snap = { arrays: { taxOn: [1, 1, 0, 0, 0], taxRate: [0.5, 0.25, 0, 0.05, 0], taxOpen: [1, 1, 1, 0, 0] } };
  const m = modelOf({ snap, stat: { ids: { nations: ['a'] } }, me: 0, tables });
  const h = taxControlsHtml(m, [1, 0, 0, 0, 0]);
  assert.match(h, /needs Profit tax/);
  assert.doesNotMatch(h, /"tax":"profit","on":true/);
  assert.match(taxLockHtml(m, 'profit'), /needs Profit tax/);
});

test('night 3: deficit advice does not offer "Raise a tax" with every tax at its maximum, nor borrowing in a default spell', async () => {
  const { budgetAdvice, cashBand } = await import('../ui/screens/money/budget.js');
  const { modelOf } = await import('../ui/screens/money/index.js');
  const snap = { week: 5, arrays: { taxOn: [1, 1, 0, 0, 0], taxRate: [1.5, 0.25, 0, 0.05, 0], taxOpen: [1, 1, 1, 0, 0], spell: [1], treasury: [-6700] } };
  const m = modelOf({ snap, stat: { ids: { nations: ['a'] } }, me: 0, tables: {} });
  const taxes = [7.5, 0, 0, 0, 0], spend = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 17];
  const h = JSON.stringify(budgetAdvice(m, { tTax: 7.5, tSpend: 17, cb: cashBand(-6700, 17), taxes, spend }));
  assert.doesNotMatch(h, /Raise a tax/);
  assert.doesNotMatch(h, /Open Debt to issue bonds/);
  assert.match(h, /at the maximum/);
  assert.match(h, /no bonds sell in a default/);
});

test('night 3: the creditors-restless alert names the 10-year window, not a deadline to pay', async () => {
  const { alertInfo } = await import('../ui/screens/alerts.js');
  const info = alertInfo({ kind: 'creditors-restless', nation: 'yorsevholm', weeksLeft: 520 });
  const text = typeof info.text === 'function' ? info.text({ nation: (x) => x, good: (x) => x, state: (x) => x, group: (x) => x, tech: (x) => x }) : String(info.text ?? info.title ?? JSON.stringify(info));
  assert.match(text, /within 10 years means receivership/);
  assert.doesNotMatch(text, /weeks to pay/);
});

test('night 3: Debt tab: start bonds are not crowding out; advice names the interest share; interest-against-tax bars', async () => {
  const { crowding, interestBarsHtml, debtAdvice } = await import('../ui/screens/money/debt.js');
  const { modelOf } = await import('../ui/screens/money/index.js');
  const c = crowding([{ start: 0, face: 8700, holderType: 'owners', purpose: 'start' }, { start: 30, face: 100, holderType: 'bank', purpose: 'deficit' }], 36);
  assert.equal(c.owners, 0); assert.equal(c.total, 100);
  const bars = interestBarsHtml(434, 821, { k: 'neg' });
  assert.match(bars, /db-bf neg" style="width:53%/); assert.match(bars, /width:100%/);
  const m = modelOf({ snap: { arrays: {} }, stat: { ids: { nations: ['a'] } }, me: 0 });
  const h = JSON.stringify(debtAdvice(m, 0.26, { s: 0.53, k: 'neg' }, 0.16));
  assert.match(h, /Interest takes 53% of revenue, though debt is only 0.26/);
});

test('night 3: state-level event cards (strike) name their state with a link; nation cards do not', async () => {
  const { whereHtml, eventCardHtml } = await import('../ui/screens/cards.js');
  const tables = { states: { rows: [{ id: 'elelard', name: 'Elelard' }, { id: 'halsund', name: 'Halsund' }] } };
  const w = whereHtml({ event: 'L01', unit: 1, nation: 0 }, tables, ['elelard', 'halsund']);
  assert.match(w, /data-state="halsund"/); assert.match(w, />Halsund</);
  assert.equal(whereHtml({ event: 'L03', unit: 0, nation: 0 }, tables), '');
  assert.match(eventCardHtml({ id: 1, event: 'L01', unit: 1 }, { name: 'Strike' }, { where: w }), /In <button[^>]*>Halsund/);
});

test('night 3: a strike card shows the state unrest now', async () => {
  const { whereHtml } = await import('../ui/screens/cards.js');
  const w = whereHtml({ event: 'L01', unit: 0 }, { states: { rows: [{ id: 'h', name: 'Halsund' }] } }, ['h'], [41.6]);
  assert.match(w, /turmoil <b class="neg">42<\/b> now/);
});

test('night 3: state overview living standard is head-weighted; jobless share of workers', async () => {
  const { stateLiving, joblessShare } = await import('../ui/screens/state.js');
  const A = { pWl: [0, 0, 40, 80], pHead: [1, 1, 3, 1] };
  assert.equal(stateLiving(A, 1, 2), 50);
  assert.equal(stateLiving({}, 0, 2), undefined);
  assert.ok(Math.abs(joblessShare(0.51, 192) - 0.51 / 192.51) < 1e-12);
  assert.equal(joblessShare(undefined, 3), undefined);
});

test('night 3: building page shows the upkeep supplied (short upkeep wears a running building)', async () => {
  const { upkeepHtml } = await import('../ui/screens/building.js');
  assert.match(upkeepHtml(0.44), /tn-neg/); assert.match(upkeepHtml(0.44), /wears faster/);
  assert.match(upkeepHtml(0.8), /tn-warn/);
  assert.doesNotMatch(upkeepHtml(1), /wears faster/);
});

test('night 3: holdBackHtml blames short upkeep (not idle weeks) for wear on a running building', async () => {
  const { holdBackHtml } = await import('../ui/screens/building.js');
  const A = { bRun: [1], bBuilt: [2], bCap: [1.8], bUpkFill: [0.43], bProfit: [1] };
  const h = holdBackHtml({}, { id: 'x', type: 'timbercamp' }, 's', {}, A, 0);
  assert.match(h, /only <b>43%<\/b> of its upkeep crew is at work/);   // upkeepFill is the upkeep crew (labour/market.js), not goods
  assert.doesNotMatch(h, /idle weeks/);
  const h2 = holdBackHtml({}, { id: 'x', type: 'timbercamp' }, 's', {}, { ...A, bRun: [0], bUpkFill: [1] }, 0);
  assert.match(h2, /idle weeks/);
});

test('night 3: the Why? drawer says an alert in words', async () => {
  const { sayAlerts, trailHtml } = await import('../ui/screens/drawer.js');
  const { names } = await import('../ui/screens/alerts.js');
  const tables = { goods: { rows: [{ id: 'grain', name: 'Grain' }] } };
  const t = sayAlerts({ links: [{ week: 11, icon: 'warning', label: 'Alert: bread-dear', unit: 'word', ref: 'alert:3', alert: { kind: 'bread-dear', good: 'grain', count: 3 } }], also: [], stop: 'event' }, names(tables));
  assert.match(t.links[0].label, /Grain is dear .* in 3 of your states/);
  const h = trailHtml(t, 'alert:3');
  assert.doesNotMatch(h, /bread-dear/); assert.doesNotMatch(h, /<small>alert:3/);
});

test('night 3: Why? trail labels say names, not ids', async () => {
  const { humanize } = await import('../ui/screens/drawer.js');
  const tables = { states: { rows: [{ id: 'kelquinsund', name: 'Kelquinsund' }] }, goods: { rows: [{ id: 'grain', name: 'Grain' }] }, buildings: { rows: [{ id: 'textile', name: 'Cotton mill' }] } };
  assert.equal(humanize('grain price in kelquinsund', tables), 'Grain price in Kelquinsund');
  assert.equal(humanize('kelquinsund:textile: supplied', tables), 'Kelquinsund cotton mill: supplied');
  assert.equal(humanize('Use of kelquinsund:textile', tables), 'Use of Kelquinsund cotton mill');
});

test('night 3: a servants-dismissed alert for 0.00 staff units stays out of the bar', async () => {
  const { groupAlerts } = await import('../ui/screens/alerts.js');
  assert.equal(groupAlerts([{ kind: 'servants-dismissed', state: 'h', amount: 0.003, week: 12 }], { week: 12 }).length, 0);
  assert.equal(groupAlerts([{ kind: 'servants-dismissed', state: 'h', amount: 0.4, week: 12 }], { week: 12 }).length, 1);
});

test('night 3: law steps name the research they need', async () => {
  const { lawModel } = await import('../ui/screens/laws.js');
  const m = lawModel({ laws: { rows: [{ id: 'x', group: 'econ', order: 1, needs: ['S-ST1'] }] }, techs: { rows: [{ id: 'S-ST1', name: 'Political economy' }] } }, null);
  assert.deepEqual(m.groups[0].steps[0].needNames, ['Political economy']);
});

test('night 3: cash cover reads in years when large ("16,605 wks" was shown)', async () => {
  const { spanText, cashBandHtml, cashBand } = await import('../ui/screens/money/budget.js');
  assert.equal(spanText(18), '18 weeks'); assert.equal(spanText(200), '4 years'); assert.equal(spanText(16605, true), '10+ yrs');
  assert.match(cashBandHtml(cashBand(22000, 1.3)), /over 10 years of spending/);
});

test('night 3: a trade route keeps its newest reason after trade fills the main ring', async () => {
  const { createHistory, REASON_RING } = await import('../worker/history.js');
  const h = createHistory({ dims: { nStates: 2, nGoods: 2, nNations: 1 } });
  const rec = (week, from, to, act) => ({ week, kind: 'trade', act, target: { type: 'good', id: 'cloth' }, where: { from, to }, actor: { type: 'trader', id: 'a' } });
  h.push({ week: 1, arrays: {}, reasons: [rec(1, 'x', 'y', 'start')] });
  h.push({ week: 2, arrays: {}, reasons: Array.from({ length: REASON_RING + 5 }, () => rec(2, 'p', 'q', 'raise')) });
  assert.equal(h.reasons({ kinds: ['trade'], target: { type: 'good', id: 'cloth' }, where: { from: 'x', to: 'y' }, limit: 1 })[0]?.act, 'start');
  assert.equal(h.reasons({ kinds: ['trade'], target: { type: 'good', id: 'cloth' }, where: { from: 'x', to: 'z' }, limit: 1 }).length, 0);
});

test('night 3: owners read "dividends"/"rent, no wage" instead of a £0.00 wage', async () => {
  const { ownerProf } = await import('../ui/screens/workforce.js');
  assert.equal(ownerProf({ education: 'by ownership (land)' }), true);
  assert.equal(ownerProf({ education: 'literate' }), false);
});

test('night 3: diplomacy Recent moves folds repeated lines (×N)', async () => {
  const { groupMoves } = await import('../ui/screens/diplomacy.js');
  const t = (text) => ({ text, icon: 'x' });
  const g = groupMoves([{ week: 3, t: t('a') }, { week: 3, t: t('a') }, { week: 3, t: t('b') }, { week: 2, t: t('a') }]);
  assert.deepEqual(g.map((x) => [x.week, x.t.text, x.n]), [[3, 'a', 2], [3, 'b', 1], [2, 'a', 1]]);
});

test('night 3: interest turns red with ▲ only when it grows faster than tax (bible s.9.2)', async () => {
  const { growthOf, interestRace, interestBarsHtml } = await import('../ui/screens/money/debt.js');
  const ramp = (a, b, n = 52) => Array.from({ length: n }, (_, j) => a + (b - a) * j / (n - 1));
  assert.equal(growthOf([ramp(1, 1, 20)]), null, 'under 26 weeks: unknown');
  const fast = interestRace([ramp(10, 20)], [ramp(100, 110), ramp(5, 5)]);
  assert.equal(fast.faster, true);
  assert.match(interestBarsHtml(20, 115, { k: 'info' }, fast), /db-bf neg/);
  const slow = interestRace([ramp(10, 11)], [ramp(100, 130)]);
  assert.equal(slow.faster, false);
  assert.doesNotMatch(interestBarsHtml(20, 115, { k: 'neg' }, slow), /db-bf neg/);
});

test('night 3: the famine alert names the starving profession', async () => {
  const { alertInfo, names } = await import('../ui/screens/alerts.js');
  const tables = { states: { rows: [{ id: 'kq', name: 'Kelquinsund' }] }, professions: { rows: [{ id: 'hands', name: 'Hands' }] } };
  assert.match(alertInfo({ kind: 'famine', state: 'kq', profession: 'hands', fed: 0.03 }, names(tables)).text, /Famine in Kelquinsund: Hands fed 3/);
});

test('night 3: the worn-down alert names the building ("ethay:trade_centre" was raw)', async () => {
  const { alertInfo, names } = await import('../ui/screens/alerts.js');
  const tables = { states: { rows: [{ id: 'ethay', name: 'Ethay' }] }, buildings: { rows: [{ id: 'trade_centre', name: 'Trade centre' }] } };
  assert.match(alertInfo({ kind: 'building-worn', building: 'ethay:trade_centre', capacity: 0.4, built: 1 }, names(tables)).text, /^Trade centre in Ethay has worn down/);
});

test('night 3: ledger lines rounded to whole pounds print as whole pounds ("£6", not "£6.00" for £5.69)', async () => {
  const { displayLines } = await import('../ui/kit/fmt.js');
  const d = displayLines([{ key: 'a', value: 0.30 }, { key: 'b', value: 5.69, sign: -1 }, { key: 'c', value: 12.29, sign: -1 }, { key: 'u', value: 1.71, sign: -1 }], -19.39);
  assert.deepEqual(d.parts.map((p) => p.text), ['£0', '£6', '£12', '£2']);
  assert.equal(d.rounding?.text, '£1');
  const small = displayLines([{ key: 'a', value: 0.31 }, { key: 'b', value: 0.27 }], 0.58);
  assert.deepEqual(small.parts.map((p) => p.text), ['£0.31', '£0.27']);
});

test('night 3: a small gold drain the vaults outlast by 10+ years reads as a trickle, not an alarm', async () => {
  const { currencyAdvice } = await import('../ui/screens/money/currency.js');
  const m = (g, metal) => ({ v: (k) => ({ goldNet: g, metalValue: metal, standard: 1, foreignClaims: 0 })[k] });
  const small = currencyAdvice(m(-12, 38000));
  assert.match(small, /trickling out/);
  assert.match(small, /over 10 years/);
  assert.doesNotMatch(small, /3167 weeks/);
  assert.match(currencyAdvice(m(-500, 38000)), /flowing out/);
});

test('night 3: the top-bar credit tooltip names confidence, phase and bank rate', async () => {
  const { creditTip } = await import('../ui/screens/topbar.js');
  assert.equal(creditTip({ conf: 60.4, phase: 'expansion', panic: 0, strain: 0, bankRate: 0.04 }), 'Credit: confidence 60 of 100, expansion, bank rate 4.0%. Opens Credit and central bank');
  assert.match(creditTip({ conf: 30, phase: 'panic', panic: 1 }), /bank panic/);
});

test('night 3: top-bar head counts carry their unit (k, M)', async () => {
  const { kHeads } = await import('../ui/screens/topbar.js');
  assert.equal(kHeads(1676), '1.68M');
  assert.equal(kHeads(11), '11k');
  assert.equal(kHeads(5.86), '5.9k');
  assert.equal(kHeads(0.4), '400');
});

test('night 3: market rows with no trade at all read "no market"', async () => {
  const { noMarket } = await import('../ui/screens/market.js');
  assert.equal(noMarket({ supply: 0, demand: 0, stock: 0, imports: 0, exports: 0 }), true);
  assert.equal(noMarket({ supply: 0, demand: 0.03, stock: 0, imports: 0, exports: 0 }), false);
  assert.equal(noMarket({ service: true, supply: 0, demand: 0 }), false);
});

test('night 3: Gazette rivals fold alike moves, skip zero factors and the unclaimed land', async () => {
  const { gazetteOf, rivalWhy } = await import('../ui/screens/gazette.js');
  assert.equal(rivalWhy([{ factor: 'premium', value: 0.02 }, { factor: 'premium_debt_level', value: 0 }]), 'risk premium 2.0%');
  const bond = (w, i) => ({ week: w, i, kind: 'bond', act: 'issue', actor: { type: 'nation', id: 'roslunsund' }, amount: 76, because: [] });
  const recs = [bond(1, 0), bond(2, 1), { week: 3, i: 2, kind: 'fiscal', act: 'band', actor: { type: 'nation', id: 'unclaimed' }, because: [] }];
  const g = gazetteOf(recs, { year: 1836, me: 'yorsevholm', meId: 'yorsevholm' });
  const riv = g.sections.find((s) => s.id === 'rivals').items;
  assert.equal(riv.filter((x) => x.nation === 'roslunsund').length <= 1, true);
  assert.equal(riv.some((x) => x.nation === 'unclaimed'), false);
});

test('night 3: event choices drop design notes and read a bare "£" as words', async () => {
  const { parseChoices } = await import('../ui/screens/cards.js');
  const o = parseChoices('A) Garrison: unrest −20, cost £. B) Concessions: state tax −50% for 5 years. C) Let it vote: may defect (existing rule).');
  assert.equal(o[0].text, 'unrest −20, costs the treasury.');
  assert.equal(o[2].text, 'may defect.');
  assert.equal(parseChoices('A) Accept defection (existing rule): relations −30.')[0].label, 'Accept defection');
  assert.equal(parseChoices('B) Fever hospitals: £; deaths halved')[0].text, 'the treasury pays; deaths halved');
});

test('night 3: autosaves list newest first', async () => {
  const { slotRows } = await import('../ui/screens/saves.js');
  const rows = slotRows([{ slot: 'auto-1', meta: { savedAt: 5 } }, { slot: 'auto-3', meta: { savedAt: 9 } }, { slot: 'auto-2', meta: { savedAt: 7 } }]).filter((r) => r.kind === 'auto');
  assert.deepEqual(rows.map((r) => r.n), [3, 2, 1, 4, 5]);
});

test('night 3: workforce national row says "none in" when the state picked has none of the profession', async () => {
  const { pickedNone } = await import('../ui/screens/workforce.js');
  assert.equal(pickedNone({ byState: [{ s: 2, heads: 0 }, { s: 3, heads: 36 }] }, { at: 2 }), true);
  assert.equal(pickedNone({ byState: [{ s: 2, heads: 0 }, { s: 3, heads: 36 }] }, { at: 3 }), false);
  assert.equal(pickedNone({ byState: [] }, { at: 2 }), false);
});

test('night 3: tech nodes show their base cost in research points', async () => {
  const { baseRp, rpShort } = await import('../ui/screens/techtree.js');
  assert.equal(baseRp({ tier: 'I' }), 400);
  assert.equal(rpShort(baseRp({ tier: 'II' })), '900 rp');
  assert.equal(rpShort(12000), '12k rp');
  assert.equal(baseRp({ tier: 'x' }), 0);
});

test('night 3: the good card spells out the goods table need notes', async () => {
  const { needWords } = await import('../ui/screens/goodcard.js');
  assert.equal(needWords('Staple food N1, everyone (weight 1.0)'), 'Staple food, everyone (share weight 1.0)');
  assert.equal(needWords('Small comforts N2 (Ha+, ◐ Co Fa Sv; weight 0.9)'), 'Small comforts (Laborers and up, partly Peasants, Farm Laborers, Servants; share weight 0.9)');
  assert.equal(needWords(null), null);
});

test('night 3: price tooltips open with the band word and the gap to normal', async () => {
  const { priceHeadline } = await import('../ui/kit/tooltip.js');
  const h = priceHeadline({ unit: 'money', value: 1.59, bandBar: { base: 1.6625 } });
  assert.match(h, /px-normal/);
  assert.match(h, /4\.4% below normal \(£1\.66\)|4\.4% below normal \(£1\.67\)/);
  assert.match(priceHeadline({ unit: 'money', value: 2.92, bandBar: { base: 1.67 } }), /px-dear.*75% above normal/);
  assert.equal(priceHeadline({ unit: 'pct', value: 0.5, bandBar: { base: 1 } }), '');
});

test('night 3: head counts held in thousands read as people; no sign on a value that rounds to zero', async () => {
  const { fmtOf, num } = await import('../ui/kit/fmt.js');
  assert.equal(fmtOf('heads')(0.564), '564');
  assert.equal(fmtOf('heads')(1.38), '1.4k');
  assert.equal(fmtOf('heads')(62), '62k');
  assert.equal(num(-0.00004), '0.00');
  assert.equal(num(-0.5), '−0.50');
});

test('night 3: state markets show the band word; routes say the traders’ margin', async () => {
  const { bandOf } = await import('../ui/screens/state.js');
  assert.match(bandOf(1.3, 1.5), /low/);
  assert.match(bandOf(4, 2), /dear/);
  assert.equal(bandOf(null, 2), '');
  const { marginLine } = await import('../ui/screens/trade.js');
  assert.match(marginLine({ margin: 0.4 }, 'Cloth', 'Jorosum', 'Tirholm'), /Cloth goes Jorosum → Tirholm: £0\.40 more after freight and tariff/);
  assert.match(marginLine({ margin: -1.65 }, 'Timber', 'A', 'B'), /tn-neg.*£1\.65 short/);
  assert.equal(marginLine({}, 'x', 'a', 'b'), '');
});

test('night 3: Gazette rivalWhy reads factors by type and accepts an object', async () => {
  const { rivalWhy } = await import('../ui/screens/gazette.js');
  assert.equal(rivalWhy([{ factor: 'phase', value: 1 }, { factor: 'jobless', value: 0.058 }]), 'expansion phase; jobless 5.8%');
  assert.match(rivalWhy([{ factor: 'deficit', value: 1 }, { factor: 'cash', value: 533.4 }]), /^to meet a deficit; cash £533$/);
  assert.equal(rivalWhy([{ factor: 'choice', value: 'A' }]), '');
  assert.match(rivalWhy({ lend_growth: -0.14, conf: 20 }), /lend growth .14%; bank confidence 20/);
  // the investors' build record: returns as % at any size, the profit trend in money a week
  assert.equal(rivalWhy([{ factor: 'expected_return', value: 2 }, { factor: 'hurdle', value: 0.13 }, { factor: 'profit_trend', value: -31.4 }]),
    'expected return 200%; hurdle 13%; profits falling £31 a week');
});

test('night 3: the Gazette keeps only your own Interest groups', async () => {
  const { gazetteOf } = await import('../ui/screens/gazette.js');
  const rec = (nation, i) => ({ week: 55, i, kind: 'politics', act: 'pleased', actor: { type: 'group', id: 'millmasters', nation } });
  const g = gazetteOf([rec('joror', 1), rec('rosrosmark', 2), rec('ranova', 3)], { year: 1837, me: 3, meId: 'ranova' });
  const pol = g.sections.find((s) => s.id === 'politics' || s.title === 'Politics and events');
  assert.equal(pol.items.length, 1);
});

test('night 3: toasts fold three or more alike into one line', async () => {
  const { foldToasts } = await import('../ui/screens/toasts.js');
  const r = (k, t) => ({ key: k, text: t });
  const out = foldToasts([r('trade.route', 'Traders opened a Grain route'), r('trade.route', 'b'), r('trade.route', 'c'), r('bond.issue', 'x'), r('bond.issue', 'y')]);
  assert.deepEqual(out.map((t) => t.text), ['Traders opened a Grain route (and 2 more like it)', 'x', 'y']);
});

test('night 3: drawer links are said in words, not raw explain ids', async () => {
  const { linkLabel } = await import('../ui/screens/drawer.js');
  assert.equal(linkLabel('route:yorsevholm:elelard>old_realms:grain'), 'Trade route: elelard → old realms, grain');
  assert.equal(linkLabel('wage:elelard:hands'), 'Wage: elelard, hands');
  assert.equal(linkLabel('unknown:thing'), 'unknown:thing');
});

test('night 3: oprice explains an overseas price as reference x cycle x depth x purse (bible s.8.1)', async () => {
  const { loadTables, DEFAULT_TABLES_URL } = await import('../data/load.js');
  const { createSim, runWeek } = await import('../core/tick.js');
  const { explain } = await import('../worker/explain/index.js');
  const { tables } = await loadTables([DEFAULT_TABLES_URL, new URL('../data/aurelith/', import.meta.url)]);
  const sim = createSim({ tables, tablesHash: 'h', seed: '1', startYear: 1836 });
  runWeek(sim);
  const e = explain({ sim, me: 0 }, 'oprice:old_realms:grain');
  const v = (k) => e.lines.find((l) => l.key === k).value;
  assert.ok(Math.abs(v('target') - v('ref') * v('cycle') * v('depth') * v('purse')) < 1e-9);
  assert.equal(e.value, v('now'));
  assert.throws(() => explain({ sim, me: 0 }, 'oprice:nowhere:grain'));
});

test('night 3: overseas wages before the first month end are not shown as £0.00 (0%)', async () => {
  const { emigrationHtml } = await import('../ui/screens/overseas.js');
  const h = emigrationHtml({ on: true, states: [], homeMonth: 1.8, regions: [{ region: 'old_realms', name: 'The Old Realms', there: 0, push: 1, sail: 6 }] }, null);
  assert.match(h, /known from the first month end/);
  assert.doesNotMatch(h, /0% of yours/);
});

test('night 3: needs:<state> is the people-weighted living standard, one line per profession (bible s.4)', async () => {
  const { loadTables, DEFAULT_TABLES_URL } = await import('../data/load.js');
  const { createSim, runWeek } = await import('../core/tick.js');
  const { explain } = await import('../worker/explain/index.js');
  const { tables } = await loadTables([DEFAULT_TABLES_URL, new URL('../data/aurelith/', import.meta.url)]);
  const sim = createSim({ tables, tablesHash: 'h', seed: '1', startYear: 1836 });
  runWeek(sim);
  const e = explain({ sim, me: 0 }, 'needs:elelard');
  assert.ok(e.value > 0 && e.value < 100);
  assert.ok(e.lines.length >= 3 && e.lines.every((l) => /^needs:elelard:/.test(l.link)));
  assert.match(explain({ sim, me: 0 }, 'needs:elelard:hands').title, /Laborers/);
});

test('night 3: output:<state> sums building sales by type (bible s.4 Overview)', async () => {
  const { loadTables, DEFAULT_TABLES_URL } = await import('../data/load.js');
  const { createSim, runWeek } = await import('../core/tick.js');
  const { explain } = await import('../worker/explain/index.js');
  const { tables } = await loadTables([DEFAULT_TABLES_URL, new URL('../data/aurelith/', import.meta.url)]);
  const sim = createSim({ tables, tablesHash: 'h', seed: '1', startYear: 1836 });
  runWeek(sim);
  const e = explain({ sim, me: 0 }, 'output:elelard');
  const s = tables.states.rows.findIndex((r) => r.id === 'elelard');
  const want = sim.world.buildings.filter((b) => b.state === s).reduce((a, b) => a + (b.acct?.revenue ?? 0), 0);
  assert.ok(Math.abs(e.value - want) < 1e-9);
  assert.ok(Math.abs(e.lines.reduce((a, l) => a + l.sign * l.value, 0) - want) < 1e-9);
});

test('night 3: State Land tab shows climate, fertility, the harvest and risks (bible s.4)', async () => {
  const { landFactsHtml } = await import('../ui/screens/state.js');
  const h = landFactsHtml({ climate: 'Warm dry', fertility: 1.1, risks: { flood: 2, drought: 0 } }, { year: 1836, q: 0.82, outlook: -1, disaster: 2 });
  assert.match(h, /Warm dry/);
  assert.match(h, /×1\.10/);
  assert.match(h, /Harvest 1836/);
  assert.match(h, /×0\.82/);
  assert.match(h, /poor outlook/);
  assert.match(h, /drought/);
  assert.match(h, /flood: high/);
  assert.match(landFactsHtml({}, { year: -1 }), /first drawn in April/);
});

test('night 3: event choices read as their label, not the letter (log, Diplomacy Recent moves)', async () => {
  const { choiceName, reasonText, reasonNamer } = await import('../ui/kit/reasons.js');
  const tables = { events: { rows: [
    { id: 'H01', name: 'Poor outlook', choices: 'A) Wait: nothing now. B) Buy forward: treasury buys grain. C) Release state stocks early: stocks sold now.' },
    { id: 'M09', name: 'Default', choices: 'A) Forced budget; B) Reschedule; C) Partial default; D) Full default' },
    { id: 'M03', name: 'Panic', choices: 'A) Nothing. B) Lender of last resort (central bank with T-38; solvent banks only): lends.' } ] } };
  assert.equal(choiceName(tables, 'H01:B'), 'Buy forward');
  assert.equal(choiceName(tables, 'M09:A'), 'Forced budget');
  assert.equal(choiceName(tables, 'M09:D'), 'Full default');
  assert.equal(choiceName(tables, 'M03:B'), 'Lender of last resort');
  assert.equal(choiceName(tables, 'H01:Z'), 'Z');
  const t = reasonText({ kind: 'event', act: 'choose', actor: { type: 'nation', id: 'x' }, target: { type: 'event', id: 'H01' }, because: [{ factor: 'choice', value: 'A' }] }, { name: reasonNamer(tables) });
  assert.match(t.text, /chose Wait in "Poor outlook"/);
});

test('night 3: mix:<state> lists what fills each need, shares summing to 1 per need (bible s.12 Needs panel)', async () => {
  const { loadTables, DEFAULT_TABLES_URL } = await import('../data/load.js');
  const { createSim, runWeek } = await import('../core/tick.js');
  const { explain } = await import('../worker/explain/index.js');
  const { tables } = await loadTables([DEFAULT_TABLES_URL, new URL('../data/aurelith/', import.meta.url)]);
  const sim = createSim({ tables, tablesHash: 'h', seed: '1', startYear: 1836 });
  runWeek(sim); runWeek(sim);
  const e = explain({ sim, me: 0 }, 'mix:elelard');
  assert.ok(e.lines.length >= 4);
  const by = new Map();
  for (const l of e.lines) { const n = l.key.split(':')[0]; by.set(n, (by.get(n) ?? 0) + l.value); }
  for (const [, v] of by) assert.ok(v > 0.95 && v <= 1.0000001);
  assert.ok(e.lines.some((l) => /^Staple food: Grain at [\d.]+× normal$/.test(l.label)));
});

test('night 3: the planner names the tech a locked building waits for (not the table word "start")', async () => {
  const { lockNote } = await import('../ui/screens/planner.js');
  const tables = {
    buildings: { rows: [{ id: 'textile', unlock: 'start', unlockTechs: [] }, { id: 'railway', unlockTechs: ['T-05'] }, { id: 'farm', unlockTechs: [] }] },
    methods: { rows: [{ building: 'textile', needs: ['P-27'] }, { building: 'textile', needs: ['P-29'] }, { building: 'farm', needs: [] }, { building: 'farm', needs: ['P-33'] }] },
    techs: { rows: [{ id: 'P-27', name: 'Water-frame spinning' }, { id: 'T-05', name: 'Locomotive lines' }] } };
  assert.match(lockNote(tables, 'textile'), /Water-frame spinning \(P-27\)/);
  assert.match(lockNote(tables, 'railway'), /Needs Locomotive lines \(T-05\)/);
  assert.equal(lockNote(tables, 'farm'), null);
});

test('night 3: tutorial build steps tick on the planner\'s state_build order, size counting', async () => {
  const { builds } = await import('../ui/tutorial/runner.js');
  const t = builds('ironmine', 2), memo = {};
  const ev = (kind, args) => ({ ev: { type: 'command', payload: { kind, args } }, memo });
  assert.equal(t(ev('state_build', { type: 'coalmine', size: 3 })), false);
  assert.equal(t(ev('state_build', { type: 'ironmine', size: 1 })), false);
  assert.equal(t(ev('state_build', { type: 'ironmine', size: 1 })), true);
  const m2 = {};
  assert.equal(builds('ironmine', 2)({ ev: { type: 'command', payload: { kind: 'state_build', args: { type: 'ironmine', size: 2 } } }, memo: m2 }), true);
  assert.equal(builds('coalmine')({ ev: { type: 'pin', payload: {} }, memo: {} }), false);
});

test('night 3: a watched number carries its ledger (price, building profit, treasury, confidence); none when missing', async () => {
  const { readWatch, watchHtml } = await import('../ui/screens/watch.js');
  const env = { me: 0, tables: {}, store: { static: { ids: { states: ['jorosum'], goods: ['grain'], nations: ['cascoren'] } }, lists: { buildings: [] } },
    snap: { arrays: { price: [1.5], treasury: [100], conf: [55] } } };
  assert.equal(readWatch({ kind: 'price', state: 'jorosum', good: 'grain' }, env).explain, 'price:jorosum:grain');
  assert.equal(readWatch({ kind: 'treasury' }, env).explain, 'balance:cascoren');
  assert.equal(readWatch({ kind: 'conf' }, env).explain, 'conf:cascoren');
  assert.equal(readWatch({ kind: 'building', building: 'x:farm' }, env).explain, null);
  const r = readWatch({ kind: 'price', state: 'jorosum', good: 'grain' }, env);
  assert.match(watchHtml([{ w: { kind: 'price' }, r, hit: false, i: 0 }]), /class="wt-v num ex"\s+data-explain="price:jorosum:grain"/);
});

test('night 3: egap explains the Verdict expectation gap as living level less expectation, matching detail losses', async () => {
  const { loadTables, DEFAULT_TABLES_URL } = await import('../data/load.js');
  const { createSim, runWeek } = await import('../core/tick.js');
  const { explain } = await import('../worker/explain/index.js');
  const { tables } = await loadTables([DEFAULT_TABLES_URL, new URL('../data/aurelith/', import.meta.url)]);
  const sim = createSim({ tables, tablesHash: 'h', seed: '1', startYear: 1836 });
  runWeek(sim); runWeek(sim);
  const nid = tables.nations.rows[0].id, p = tables.professions.rows[0].id;
  const e = explain({ sim, me: 0 }, `egap:${nid}:${p}`);
  const v = (k) => { const l = e.lines.find((x) => x.key === k); return l.sign * l.value; };
  assert.ok(Math.abs(e.value - (v('wl') + v('expect') + v('rounding'))) < 1e-9);
  assert.ok(Math.abs(v('rounding')) < 1e-9);
  const { answerDetail } = await import('../worker/detail.js');
  const L = answerDetail({ sim, me: 0 }, { what: 'losses', args: {} });
  const g = L.gap.find((x) => x.prof === p);
  if (g) assert.ok(Math.abs(g.gap - e.value) < 1e-9);
  assert.ok(e.lines.some((l) => String(l.link ?? '').startsWith('needs:')));
});

test('night 3: a Why? ref finds its record past a week of trade records (reasonAt), and the trail carries its factors', async () => {
  const { createHistory } = await import('../worker/history.js');
  const { whyTrail } = await import('../worker/why.js');
  const { trailHtml, sayAlerts } = await import('../ui/screens/drawer.js');
  const h = createHistory({ dims: { nStates: 2, nGoods: 2, nNations: 1 } });
  const trade = (week) => ({ week, kind: 'trade', act: 'raise', target: { type: 'good', id: 'cloth' }, actor: { type: 'trader', id: 'a' } });
  h.push({ week: 3, arrays: {}, reasons: [{ week: 3, kind: 'central', act: 'rate', actor: { type: 'central', id: 'cascoren' }, amount: 0.035, because: [{ factor: 'lend_growth', value: -0.006 }, { factor: 'conf', value: 60 }] }] });
  h.push({ week: 4, arrays: {}, reasons: Array.from({ length: 400 }, () => trade(4)) });
  assert.equal(h.reasonAt(3, 0)?.act, 'rate');
  assert.equal(h.reasonAt(3, 1), null);
  const t = whyTrail({ hist: h }, 'reason:3:0');
  assert.equal(t.stop, 'decision');
  assert.deepEqual(t.because.map((b) => b.factor), ['lend_growth', 'conf']);
  const html = trailHtml(sayAlerts(t, null, null), 'reason:3:0');
  assert.match(html, /bank rate to 3\.5%/);
  assert.match(html, /Taken on/);
  assert.match(html, /lend growth/);
  assert.doesNotMatch(html.replace(/<[^>]*>/g, ' '), /reason:3:0/);   // in a button target only, never as text
});

test('night 3: vital explains the Population rates by state and matches the screen\'s own figures', async () => {
  const { loadTables, DEFAULT_TABLES_URL } = await import('../data/load.js');
  const { createSim, runWeek } = await import('../core/tick.js');
  const { explain } = await import('../worker/explain/index.js');
  const { tables } = await loadTables([DEFAULT_TABLES_URL, new URL('../data/aurelith/', import.meta.url)]);
  const sim = createSim({ tables, tablesHash: 'h', seed: '1', startYear: 1836 });
  for (let i = 0; i < 5; i++) runWeek(sim);
  const nid = tables.nations.rows[0].id;
  for (const m of ['births', 'deaths', 'natural', 'net']) {
    const e = explain({ sim, me: 0 }, `vital:${nid}:${m}`);
    const sum = e.lines.reduce((a, l) => a + l.sign * l.value, 0);
    assert.ok(Math.abs(sum - e.value) < 1e-9, m);
  }
  const b = explain({ sim, me: 0 }, `vital:${nid}:births`).value, d = explain({ sim, me: 0 }, `vital:${nid}:deaths`).value;
  assert.ok(Math.abs(explain({ sim, me: 0 }, `vital:${nid}:natural`).value - (b - d)) < 1e-9);
  assert.throws(() => explain({ sim, me: 0 }, `vital:${nid}:nonsense`));
});

test('night 3: the credit confidence entry says how long since the last Panic (bible s.2)', async () => {
  const { loadTables, DEFAULT_TABLES_URL } = await import('../data/load.js');
  const { createSim, runWeek } = await import('../core/tick.js');
  const { explain } = await import('../worker/explain/index.js');
  const { tables } = await loadTables([DEFAULT_TABLES_URL, new URL('../data/aurelith/', import.meta.url)]);
  const sim = createSim({ tables, tablesHash: 'h', seed: '1', startYear: 1836 });
  for (let i = 0; i < 4; i++) runWeek(sim);
  const nid = tables.nations.rows[0].id;
  const l = () => explain({ sim, me: 0 }, `conf:${nid}`).lines.find((x) => x.key === 'since_panic');
  assert.match(l().label, /No Panic since the game began/);
  sim.world.continent.crisis.panicWeek[0] = sim.world.week - 3;
  assert.equal(l().value, 3);
});

test('night 3: nation jobless splits by profession with named state links; a route opens on its flow (bible s.2, s.6)', async () => {
  const { loadTables, DEFAULT_TABLES_URL } = await import('../data/load.js');
  const { createSim, runWeek } = await import('../core/tick.js');
  const { explain } = await import('../worker/explain/index.js');
  const { tables } = await loadTables([DEFAULT_TABLES_URL, new URL('../data/aurelith/', import.meta.url)]);
  const sim = createSim({ tables, tablesHash: 'h', seed: '1', startYear: 1836 });
  for (let i = 0; i < 4; i++) runWeek(sim);
  const nid = tables.nations.rows[0].id;
  const e = explain({ sim, me: 0 }, `jobless:${nid}`);
  const sumL = e.lines.slice(0, e.lines.length - (e.extraInfo ?? 0)).filter((l) => l.sign !== 0);
  const sum = sumL.reduce((t, l) => t + l.sign * l.value, 0);
  assert.ok(Math.abs(sum - e.value) < 1e-6, `${sum} vs ${e.value}`);
  assert.ok(sumL.some((l) => /^p_/.test(l.key)));
  const ids = new Set(tables.states.rows.map((s) => s.id));
  for (const l of e.lines.filter((x) => /^In /.test(x.label ?? ''))) assert.ok(!ids.has(l.label.slice(3)), l.label);
  const r = sim.world.trade.routes.find((x) => x.flow > 0);
  const re = explain({ sim, me: 0 }, `route:${r.key}`);
  assert.equal(re.unit, 'qty');
  assert.equal(re.value, r.flow);
});

test('night 3: the State screen people and building-profit figures have ledgers that sum (bible s.0.4)', async () => {
  const { loadTables, DEFAULT_TABLES_URL } = await import('../data/load.js');
  const { createSim, runWeek } = await import('../core/tick.js');
  const { explain } = await import('../worker/explain/index.js');
  const { tables } = await loadTables([DEFAULT_TABLES_URL, new URL('../data/aurelith/', import.meta.url)]);
  const sim = createSim({ tables, tablesHash: 'h', seed: '1', startYear: 1836 });
  for (let i = 0; i < 3; i++) runWeek(sim);
  const sid = tables.states.rows[0].id;
  for (const id of [`pop:${sid}`, `sprofit:${sid}`]) {
    const e = explain({ sim, me: 0 }, id);
    const sum = e.lines.reduce((a, l) => a + (l.sign ?? 0) * l.value, 0);
    assert.ok(Math.abs(sum - e.value) < 1e-6, `${id}: ${sum} vs ${e.value}`);
  }
  let heads = 0; const H = sim.world.households, nP = H.heads.length / sim.world.dims.nStates;
  for (let p = 0; p < nP; p++) heads += H.heads[p];
  assert.ok(Math.abs(explain({ sim, me: 0 }, `pop:${sid}`).value - heads) < 1e-6);
});

test('night 3: top-bar people and literacy have nation ledgers that sum (bible s.2)', async () => {
  const { loadTables, DEFAULT_TABLES_URL } = await import('../data/load.js');
  const { createSim, runWeek } = await import('../core/tick.js');
  const { explain } = await import('../worker/explain/index.js');
  const { tables } = await loadTables([DEFAULT_TABLES_URL, new URL('../data/aurelith/', import.meta.url)]);
  const sim = createSim({ tables, tablesHash: 'h', seed: '1', startYear: 1836 });
  for (let i = 0; i < 2; i++) runWeek(sim);
  const nid = tables.nations.rows[0].id;
  let heads = 0; const H = sim.world.households, nS = sim.world.dims.nStates, nP = H.heads.length / nS;
  for (let s = 0; s < nS; s++) if (sim.world.states.nation[s] === 0) for (let p = 0; p < nP; p++) heads += H.heads[s * nP + p];
  const P = explain({ sim, me: 0 }, `pop:${nid}`);
  assert.ok(Math.abs(P.value - heads) < 1e-6);
  for (const e of [P, explain({ sim, me: 0 }, `literacy:${nid}`)]) {
    const sum = e.lines.reduce((a, l) => a + (l.sign ?? 0) * l.value, 0);
    assert.ok(Math.abs(sum - e.value) < 1e-9, e.id);
    assert.ok(e.lines.every((l) => !/^[a-z_]+$/.test(l.label)), 'state names, not ids');
  }
});

test('night 3: the top-bar output a year has a ledger: 13-week average plus the times-52 step (bible s.2, V3WAY s.3)', async () => {
  const { loadTables, DEFAULT_TABLES_URL } = await import('../data/load.js');
  const { createSim, runWeek } = await import('../core/tick.js');
  const { explain } = await import('../worker/explain/index.js');
  const { tables } = await loadTables([DEFAULT_TABLES_URL, new URL('../data/aurelith/', import.meta.url)]);
  const sim = createSim({ tables, tablesHash: 'h', seed: '1', startYear: 1836 });
  for (let i = 0; i < 3; i++) runWeek(sim);
  const nid = tables.nations.rows[0].id;
  const e = explain({ sim, me: 0 }, `gdp:${nid}`);
  assert.equal(e.value, sim.world.nations.outputYear[0]);
  const sumL = e.lines.slice(0, e.lines.length - e.extraInfo);
  assert.ok(Math.abs(sumL.reduce((a, l) => a + l.sign * l.value, 0) - e.value) < 1e-6);
  assert.ok(sumL.some((l) => l.key === 'scale'));
});

test('night 3: the national price level has a ledger that sums and matches the snapshot rule (bible s.6.1)', async () => {
  const { loadTables, DEFAULT_TABLES_URL } = await import('../data/load.js');
  const { createSim, runWeek } = await import('../core/tick.js');
  const { explain } = await import('../worker/explain/index.js');
  const { tables } = await loadTables([DEFAULT_TABLES_URL, new URL('../data/aurelith/', import.meta.url)]);
  const sim = createSim({ tables, tablesHash: 'h', seed: '1', startYear: 1836 });
  for (let i = 0; i < 3; i++) runWeek(sim);
  const nid = tables.nations.rows[0].id;
  const e = explain({ sim, me: 0 }, `plevel:${nid}`);
  assert.ok(Math.abs(e.lines.reduce((a, l) => a + l.sign * l.value, 0) - e.value) < 1e-9);
  assert.equal(e.lines[0].key, 'base');
  assert.ok(e.value > 0.25 && e.value < 1.75);
});

test('night 3: state People tab rates are per 1,000 a year from last month (bible s.4 "per thousand (3 bars)")', async () => {
  const { ratesHtml } = await import('../ui/screens/state.js');
  const A = { pHead: new Float64Array([300, 200]), births: [2], deaths: [3], migIn: [1], migOut: [2] };
  const h = ratesHtml(A, 0, 2, 'x').replace(/<[^>]+>/g, ' ');
  assert.match(h, /Births\s+48\.0‰/);     // 2 x 12 / 500 x 1000
  assert.match(h, /Deaths\s+72\.0‰/);
  assert.match(h, /Net migration\s+−24\.0‰/);
  assert.equal(ratesHtml({ pHead: new Float64Array([0, 0]), births: [1], deaths: [1] }, 0, 2, 'x'), '');
});

test('night 3: alert groups name how many states, not repeat count', async () => {
  const { groupAlerts, barHtml } = await import('../ui/screens/alerts.js');
  const mk = (state, index, fed) => ({ kind: 'famine', state, fed, week: 5, index, info: { sev: 'red', icon: 'grain', text: `Famine in S${state}: fed ${fed}`, levers: [] } });
  const g = groupAlerts([mk(1, 0, 0.1), mk(1, 1, 0.1), mk(2, 2, 0.7), mk(1, 3, 0.05)], { week: 6 });
  assert.equal(g[0].count, 4);
  assert.equal(g[0].states.size, 2);
  const h = barHtml(g);
  assert.match(h, />in 2 states</);
  assert.match(h, /Famine in S1: fed 0.05&#10;|Famine in S1: fed 0.05\n/);
  const one = barHtml(groupAlerts([mk(1, 0, 0.1), mk(1, 1, 0.1)], { week: 6 }));
  assert.match(one, />×2</);
});

test('night 3: paths show the value now; Gazette opens on last year in January', async () => {
  const { nowText } = await import('../ui/screens/paths.js');
  assert.equal(nowText({ kind: 'deposits_share', x: 0.25 }, 0.41), 'now 10%');
  assert.equal(nowText({ kind: 'wage_g', x: 1.6 }, 0.625), 'now 1.00×');
  assert.equal(nowText({ kind: 'law_not', x: 1 }, 0), '');
  const { defaultYear } = await import('../ui/screens/gazette.js');
  assert.equal(defaultYear({ year: 1837, month: 0 }), 1836);
  assert.equal(defaultYear({ year: 1837, month: 1 }), 1837);
  assert.equal(defaultYear({ year: 1836, month: 0 }), 1836);
});

test('night 3: Diplomacy recent moves collapse a run of repeats', async () => {
  const { collapseRepeats } = await import('../ui/screens/diplomacy.js');
  const c = (week, id = 'x', act = 'campaign') => ({ kind: 'politics', act, target: { id }, week });
  const out = collapseRepeats([c(30), c(29), c(28), c(27), c(26), c(25), c(24), c(10), c(29, 'y')]);
  assert.deepEqual(out.map((r) => `${r.target.id}${r.week}`), ['x30', 'x10', 'y29']);
});

test('night 3: Diplomacy recent moves merge the cabinet decision with the applied record', async () => {
  const { collapseRepeats } = await import('../ui/screens/diplomacy.js');
  const out = collapseRepeats([
    { kind: 'law', act: 'campaign', target: { type: 'law', id: 'p' }, week: 29 },
    { kind: 'ai', act: 'campaign', target: { type: 'law', id: 'p' }, week: 28 },
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].kind, 'law');
});

test('night 3: paths START covers every archetype; verdict MOVED_BY covers every measure', async () => {
  const { START, startHtml } = await import('../ui/screens/paths.js');
  const { MOVED_BY, MEASURES } = await import('../ui/screens/verdict.js');
  const { readFileSync } = await import('node:fs');
  const rows = JSON.parse(readFileSync(new URL('../data/tables/archetypes.json', import.meta.url), 'utf8')).rows;
  for (const r of rows) assert.ok(START[r.id], r.id);
  assert.match(startHtml('counting_house_republic'), /Bottleneck:<\/b> No land, food imports/);
  assert.equal(startHtml('nope'), '');
  for (const m of MEASURES) assert.ok(MOVED_BY[m.key]?.open, m.key);
});

test('night 3: verdict history check folds behind More on a Sealed ledger (bible s.22)', async () => {
  const { historyHtml } = await import('../ui/screens/verdict.js');
  const h = { from: 1836, to: 1837, rows: [{ label: 'Population growth', real: '1%', pass: '0.5–1.5%', you: 0.01, cont: 0.01, unit: 'pct', status: 'pass' }] };
  assert.doesNotMatch(historyHtml(h), /<details/);
  assert.match(historyHtml(h, { folded: true }), /<details class="vd-more"><summary>.*More: History check/);
});

test('night 3: every aiReason act in core/ai has a reasons.js template (no raw "ai truce")', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const { reasonText } = await import('../ui/kit/reasons.js');
  const dir = new URL('../core/ai/', import.meta.url);
  const acts = new Set();
  for (const f of readdirSync(dir)) if (f.endsWith('.js')) for (const m of readFileSync(new URL(f, dir), 'utf8').matchAll(/aiReason\(ctx, \w+, '\w+', '(\w+)'/g)) acts.add(m[1]);
  assert.ok(acts.size > 20);
  for (const a of acts) {
    const t = reasonText({ kind: 'ai', act: a, actor: { type: 'nation', id: 'x' }, target: { type: 'nation', id: 'y' }, amount: 0.5 }).text;
    assert.ok(!t.startsWith('ai '), `ai.${a} has no template: ${t}`);
  }
  assert.doesNotMatch(reasonText({ kind: 'diplo', act: 'truce', actor: { type: 'nation', id: 'x' }, target: { type: 'nation', id: 'y' } }).text, /^diplo/);
});

test('night 3: every tutorial chapter ends with a Why? trail step (bible s.20)', async () => {
  for (let n = 1; n <= 9; n++) {
    const ch = (await import(`../ui/tutorial/chapters/ch${n}.js`)).default;
    const last = ch.steps.at(-1);
    assert.ok(['whytrail', 'link'].includes(last.id), `ch${n} ends with ${last.id}`);
  }
});

test('budget: income tax switches on and sets its bands, duties per good, and a changed rate keeps its stepper (no quarterly lock)', async () => {
  const { taxControlsHtml } = await import('../ui/screens/money/budget.js');
  const { modelOf } = await import('../ui/screens/money/index.js');
  const ids = { nations: ['a'], goods: ['grain', 'sugar'] };
  const off = modelOf({ snap: { arrays: { taxOn: [1, 1, 0, 0, 0], taxRate: [0.5, 0.25, 0, 0.05, 0], taxOpen: [1, 1, 1, 1, 1], taxQ: [1, 0, 0, 0, 0] } }, stat: { ids }, me: 0, tables: {} });
  const h0 = taxControlsHtml(off, [1, 0, 0, 0, 0]);
  assert.match(h0, /&quot;tax&quot;:&quot;income&quot;,&quot;on&quot;:true/, 'income tax: a Switch on button in the Budget');
  assert.match(h0, /aria-label="raise" data-cmd="set_tax" data-args="{&quot;tax&quot;:&quot;head&quot;/, 'head tax changed this quarter still steps');
  const on = modelOf({ snap: { arrays: { taxOn: [1, 1, 1, 0, 1], taxRate: [0.5, 0.25, 0, 0.05, 0], taxOpen: [1, 1, 1, 1, 1], taxBand: [0.02, 0.05, 0.1], dutyRate: [0, 0.1] } }, stat: { ids }, me: 0, tables: {} });
  const h1 = taxControlsHtml(on, [1, 0, 0, 0, 0]);
  for (const b of ['lower', 'middle', 'upper']) assert.match(h1, new RegExp(`&quot;band&quot;:&quot;${b}&quot;`), b + ' band stepper');
  assert.match(h1, /data-cmd="set_duty" data-args="{&quot;good&quot;:&quot;sugar&quot;/, 'sugar duty stepper');
});
