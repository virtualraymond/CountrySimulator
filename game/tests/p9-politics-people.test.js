// P9 U8 + U9 screen checks (specs/P9-screens.md s.8 T14 Laws, T15 Interests, T16 Workforce, T17 Population, T19
// Diplomacy): the Node-testable parts (pure builders; no DOM). Uses the test-model tables.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as laws from '../ui/screens/laws.js';
import { topbarModel } from '../ui/screens/topbar.js';
import { radicalsModel } from '../ui/screens/radicals.js';
import * as interests from '../ui/screens/interests.js';
import * as diplomacy from '../ui/screens/diplomacy.js';
import * as workforce from '../ui/screens/workforce.js';
import * as population from '../ui/screens/population.js';
import { PHASE_IDS } from '../core/finance/banks.js';
import { PAIR_RE } from '../ui/kit/tone.js';

const T = (n) => JSON.parse(readFileSync(new URL(`../maps/testmodel/${n}.json`, import.meta.url), 'utf8'));
const tables = { laws: T('laws'), interest_groups: T('interest_groups'), professions: T('professions'), goods: T('goods') };
const BAD = /\b(NaN|undefined|Infinity|null)\b|\[object/;
const IG = tables.interest_groups.rows.map((r) => r.id);
const PROF = tables.professions.rows.map((r) => r.id);

/** Every coloured toned element (tn-pos/neg/warn/info/fame) carries an icon or a sign/word (R5), checked on the string. */
function pairsOk(html) {
  const re = /<(span|p|button|div)[^>]*class="[^"]*\btn-(pos|neg|warn|info|fame)\b[^"]*"[^>]*>/g;
  let m, bad = 0;
  while ((m = re.exec(html))) {
    const rest = html.slice(m.index + m[0].length, m.index + m[0].length + 400);
    const inner = rest.slice(0, rest.indexOf(`</${m[1]}>`) + 1 || 400);
    if (!/class="ic|<svg|<img/.test(inner) && !PAIR_RE.test(inner.replace(/<[^>]+>/g, ''))) bad++;
  }
  return bad;
}

// two nations (a: states 0,1,2; b: 3,4), as chain
const statik = { ids: { states: ['s0', 's1', 's2', 's3', 's4'], nations: ['a', 'b'], professions: PROF, interests: IG },
  stateNation: [0, 0, 0, 1, 1], capital: [1, 3] };
const nS = 5, nP = PROF.length;

test('Government, top bar and Radicals agree despite older state percentages', () => {
  const pHead = new Float64Array(nS * nP), radG = pHead.slice(), loyG = pHead.slice();
  pHead[0] = 20000; pHead[nP + 1] = 40000; pHead[3 * nP] = 100000;
  radG[nP + 1] = 0.45; loyG[0] = 0.006; loyG[3 * nP] = 1;
  const arrays = { pHead, radG, loyG, unrest: [50, 50, 50], loyal: [0.2, 0.2, 0.2] };
  const m = interests.interestModel(tables, { arrays }, 0, statik);
  const bar = topbarModel(k => arrays[k], statik).people;
  const detail = radicalsModel(tables, { arrays }, statik, 0);
  assert.equal(m.rad, 18000); assert.equal(m.loy, 120);
  assert.equal(m.rad, detail.rad); assert.equal(m.loy, detail.loy);
  assert.equal(m.rad / m.people, bar.rad); assert.equal(m.loy / m.people, bar.loy);
  const html = interests.interestsHtml(m);
  assert.match(html, /18.0M · 30%/); assert.match(html, /120K · 0.2%/i);
  assert.equal(html.match(/data-open="radicals"/g)?.length, 2);
  delete arrays.loyG;
  assert.equal(interests.turmoilOf({ arrays }, statik, 0).loy, 120);
  delete arrays.loyal;
  assert.equal(interests.turmoilOf({ arrays }, statik, 0).loy, null);
});

test('T15b Government tab: ruling group leads the Government pane, groups against you sit in Opposition, radicals and loyalists counted', () => {
  const voice = Float64Array.from([0.081, 0.26, 0.003, 0.42, 0.169, 0.067, 0.2, 0.2, 0.2, 0.2, 0.1, 0.1]);
  const mood = Int8Array.from([1, -1, -1, -2, 0, 1, 0, 0, 0, 0, 0, 0]);
  const pHead = new Float64Array(nS * nP).fill(10);
  const unrest = Float64Array.from([50, 0, 0, 90, 90]), loyal = Float64Array.from([0, 50, 0, 0, 0]);
  const m = interests.interestModel(tables, { arrays: { voice, mood, ruling: Int8Array.from([3, 0]), pHead, unrest, loyal, law: new Int8Array(32) } }, 0, statik);
  const sp = interests.splitGov(m);
  assert.equal(sp.lead.id, m.cards[3].id);   // the ruling group leads even while angry
  assert.ok(sp.gov.every((c, i) => i === 0 || c.mood >= 0));
  assert.ok(sp.opp.every((c) => c.mood < 0 && !c.marginal));
  assert.equal(m.rad, 10 * nP * 0.5); assert.equal(m.loy, 10 * nP * 0.5);   // own states only
  const html = interests.interestsHtml(m, 0, { gov: { name: 'Testland' } });
  const [govP, oppP] = html.split('ig-oppp');
  assert.match(govP, /Leads the government/); assert.match(govP, /Led by/);
  assert.match(oppP, /Parliament/); assert.ok(sp.opp.length > 0);
  for (const c of sp.opp) assert.ok(oppP.includes(`data-ig="${c.id}"`), c.id);
  assert.match(govP, /data-open="laws" data-args="\{&quot;lg&quot;:\d+\}"/);   // each wanted law opens its law group
  assert.doesNotMatch(html, BAD);
});

// Keep the historical test ID. The current totals include security laws and technologies.
test('T14 Laws: 19 rows, stance marks icon + ▲/▼/·, step in force lit, direct enactment and research locks, Joint-stock and Taxation pointers', () => {
  const none = laws.lawModel(tables, { arrays: {} }, 0);
  assert.equal(none.groups.length, 21);
  assert.equal(none.hasLaw, false);
  const h0 = laws.lawsHtml(none, tables);
  assert.doesNotMatch(h0, BAD);
  assert.match(h0, /not yet/);
  assert.doesNotMatch(h0, /class="lw-go"/, 'no campaign buttons without laws in force');
  const law = new Uint8Array(2 * 21); law[21 + 1] = 2;     // nation b: protectionist; nation a all step 0
  law[15] = 0;
  const m = laws.lawModel(tables, { arrays: { law } }, 0);
  assert.ok(m.hasLaw);
  assert.equal(m.groups[1].id, 'tariff'); assert.equal(m.groups[1].cur, 0);
  const html = laws.lawsHtml(m, tables);
  assert.equal((html.match(/<tr data-lg=/g) ?? []).length, 21);
  assert.equal((html.match(/>in force<\/span>/g) ?? []).length, 21);
  // Every step shows one stance per interest group.
  assert.equal((html.match(/class="lw-dot /g) ?? []).length, 76 * 8);   // 76 law steps (4 of them Health System, 8 Bureaucracy and Church and State) x 8 interest groups
  assert.deepEqual([2, 1, 0, -1, -2].map((v) => laws.stanceMark(v).sign), ['▲▲', '▲', '·', '▼', '▼▼']);
  assert.equal(laws.stanceMark(2).kind, 'pos'); assert.equal(laws.stanceMark(-1).kind, 'neg'); assert.equal(laws.stanceMark(0).kind, 'neutral');
  const nBtn = m.groups.reduce((t, g) => t + g.steps.length - 1, 0);
  assert.equal((html.match(/class="lw-go"/g) ?? []).length, nBtn-1);
  assert.match(html,/Right of Assembly or Protected Speech/);
  assert.equal(laws.canCampaign(m.groups[20],3),false);
  const free = law.slice(); free[10]=2;
  assert.equal(laws.canCampaign(laws.lawModel(tables,{arrays:{law:free}},0).groups[20],3),true);
  assert.equal(laws.canCampaign({ id: 'tariff', cur: 0 }, 2), true);
  assert.match(laws.groupHtml(m, tables, 1), /Protectionism.*?data-step="2"/s);
  const lawLock = new Int32Array(tables.laws.rows.length);
  lawLock[tables.laws.rows.findIndex((r) => r.id === 'tariff.moderate_10')] = 104;
  const retry = laws.lawModel(tables, { arrays: { law, lawLock } });
  assert.equal(laws.canCampaign(retry.groups[1], 1), false);
  assert.equal(laws.canCampaign(retry.groups[1], 2), true);
  assert.match(laws.groupHtml(retry, tables, 1), /locked 104 wk/);
  const research = { ...tables, techs: { rows: [{ id: 'S-ST1', name: 'Stock Exchange' }] } };
  const tech = new Uint8Array(research.techs.rows.length);
  const available = () => laws.canCampaign(laws.lawModel(research, { arrays: { law, tech } }).groups[0], 2);
  assert.equal(available(), false);
  tech.fill(1);
  assert.equal(available(), true);
  assert.equal(laws.canCampaign({ id: 'housing', cur: 0 }, 3), true);
  assert.match(html, /Joint-stock companies[\s\S]*data-open="techtree"/);
  assert.match(html, /Taxation[\s\S]*data-open="techtree"/);
  assert.equal(pairsOk(html), 0);
  assert.doesNotMatch(html, BAD);
  // a campaign record when the snapshot carries one
  const c = laws.lawModel(tables, { arrays: { law }, campaign: [{ lg: 1, target: 1, progress: 1 / 3, phase: 1, setbacks: 2, checks: 3, next: 5, interval: 14,
    last: 'stall', pass: 0.1, adv: 0.2, stall: 0.3, debate: 0.4, win: 0.4, W: 30, stalled: 1 }, null] }, 0);
  const hc = laws.lawsHtml(c, tables);
  assert.match(hc, /Mercantilism/); assert.match(hc, /<b>40%<\/b><small>to pass/); assert.match(hc, /1 of 3: the law passes/); assert.match(hc, /2 of 3: 3 setbacks fail it — one more fails it/);
  assert.match(hc, /in <b>5<\/b> paid weeks \(every 14\)/); assert.match(hc, /setback <b>30%/); assert.match(hc, /halted: the treasury cannot pay/); assert.match(hc, /locks Mercantilism for 2 years/);
  assert.equal(pairsOk(hc), 0);
});

test('T15 Interests: 8 cards in table colours; marginal (< 5% voice) dimmed with the word; mood words', () => {
  const none = interests.interestModel(tables, { arrays: {} }, 0);
  const h0 = interests.interestsHtml(none, 0);
  assert.equal((h0.match(/class="ig-card/g) ?? []).length, 8);
  assert.doesNotMatch(h0, BAD); assert.match(h0, /not yet/);
  const voice = Float64Array.from([0.081, 0.2, 0.003, 0.32, 0.169, 0.067, 0.06, 0.05, 0.05, 0.2, 0.2, 0.2, 0.1, 0.1, 0.1, 0.05, 0.05, 0]);
  const mood = Int8Array.from([1, 0, -1, -2, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const m = interests.interestModel(tables, { arrays: { voice, mood } }, 0);
  assert.deepEqual(m.cards.map((c) => c.marginal), [false, false, true, false, false, false, false, false]);
  const html = interests.interestsHtml(m, 0);
  assert.equal((html.match(/class="ig-card marginal"/g) ?? []).length, 1);
  assert.match(html, /data-ig="devout"[^>]*>[\s\S]*?Marginalized: cannot enact/);
  for (const r of tables.interest_groups.rows) assert.ok(html.includes(`--ig-${r.id}`), r.id);
  assert.deepEqual([-2, -1, 0, 1].map((v) => interests.moodOf(v).word), ['Angry', 'Unhappy', 'Neutral', 'Happy']);
  assert.equal(interests.moodOf(undefined), null);
  assert.match(html, /Happy: private investment and bank confidence rise/);
  assert.equal(pairsOk(html), 0);
  assert.doesNotMatch(html, BAD);
});

test('T19 Diplomacy: relations words and signs, matrix, nation card with the plans lock and recent moves', () => {
  assert.deepEqual(PHASE_IDS, diplomacy.PHASE_IDS, 'static mirror of PHASE_IDS');
  assert.deepEqual([-41, -40, -11, -10, 29, 30, 59, 60, 100].map((v) => diplomacy.relBand(v).word),
    ['Hostile', 'Cool', 'Cool', 'Neutral', 'Neutral', 'Cordial', 'Cordial', 'Friendly', 'Friendly']);
  assert.equal(diplomacy.relSigned(-15.4), '−15'); assert.equal(diplomacy.relSigned(0.2), '±0'); assert.equal(diplomacy.relSigned(31), '+31');
  const ids = ['a', 'b', 'c'], names = ['Alpha', 'Beta', 'Gamma'];
  const rel = Float64Array.from([0, -45, 12, -45, 0, 70, 12, 70, 0]);
  const mx = diplomacy.relListHtml(ids, names, rel, 1);   // a nation's relations with the others, compact (the old matrix row)
  assert.match(mx, /Hostile: relations −45/); assert.match(mx, /Friendly: relations \+70/); assert.match(mx, /−45/);
  assert.doesNotMatch(diplomacy.relListHtml(ids, names, undefined, 0), BAD);
  const card = diplomacy.nationCardHtml({ ids, names, me: 0, m: 1, rel, phase: Int8Array.from([1, 3, 0]), conf: [50, 20, 60],
    moves: [{ week: 12, kind: 'trade', act: 'route', target: { type: 'good', id: 'grain' } }, { week: 10, kind: 'zzz', act: 'odd' }], ctxName: (t, x) => String(x) });
  assert.match(card, /Private plans: hidden/); assert.match(card, /Trade Agreement partners only/);   // night 3: public plans show as Intentions
  assert.match(card, /class="ic"[^>]*aria-label="locked"|aria-label="locked"/);
  assert.match(card, /panic/); assert.match(card, /wk 12/); assert.match(card, /zzz odd/);
  assert.equal((card.match(/class="dp-prop/g) ?? []).length, 4);
  for (const l of ['Treaty', 'Trade Agreement', 'Guarantee', 'Alliance', 'Embargo', 'Claim a state']) assert.match(card, new RegExp(l), `${l} button stays in the unfolded nation card`);
  // night 3: at relations −45 every proposal is below its line (20 to 60): locked with the reason, not sent to be rejected
  assert.equal((card.match(/class="dp-prop dp-low"[^>]* disabled/g) ?? []).length, 4);
  assert.match(card, /relations −?-?45: needs 20 or more/);
  assert.equal(pairsOk(card), 0);
  assert.doesNotMatch(card, BAD);
  const noRel = diplomacy.nationCardHtml({ ids, names, me: 0, m: 2, rel: undefined, phase: undefined, conf: undefined, moves: null });
  assert.doesNotMatch(noRel, BAD); assert.match(noRel, /disabled/);
});

test('T16b Workforce: every old action still renders (map chips, state picker, laws, peasant pool tab)', () => {
  const pHead = new Float64Array(nS * nP).fill(1);
  const m = workforce.workforceModel(tables, { arrays: { pHead } }, statik, 0);
  const html = workforce.workforceHtml(m, new Set(['hands']));
  for (const ov of ['wages', 'jobless', 'living']) assert.match(html, new RegExp('overlay&quot;:&quot;' + ov), ov);
  assert.match(html, /data-s="/); assert.match(html, /data-open="laws"/);
  assert.match(html, /data-wf-tab="pool"/); assert.match(html, /By state/);
  const d = { nation: { peasants: 5, P0: 4, income: 3, wage: 6, threshold: 4, channel: [] }, states: [{ name: 'Aldia', peasants: 2, P0: 1, income: 3, wage: 6, threshold: 4, channels: [] }] };
  const pool = workforce.workforceHtml(m, new Set(), null, new Map(), null, null, d, { tab: 'pool', poolOpen: new Set(['Aldia']) });
  assert.match(pool, /Aldia/); assert.match(pool, /Leave at/); assert.match(pool, /tn tn-warn/); assert.doesNotMatch(pool, /tn-neg/);
});

test('T16 Workforce: one row per profession in table order, national sums of own states, Cottagers and Servants extra lines; wrong-axis arrays shown as not yet', () => {
  const none = workforce.workforceModel(tables, { arrays: {} }, statik, 0);
  const h0 = workforce.workforceHtml(none);
  assert.doesNotMatch(h0, BAD); assert.match(h0, /not yet/);
  const pHead = new Float64Array(nS * nP).fill(1), pWage = new Float64Array(nS * nP);
  for (let s = 0; s < nS; s++) for (let p = 0; p < nP; p++) pWage[s * nP + p] = 10 * s + p;
  const pJobless = new Float64Array(nS);   // wrong axis (S, not SP): must not be read as SP
  const m = workforce.workforceModel(tables, { arrays: { pHead, pWage, pJobless } }, statik, 0);
  assert.deepEqual(m.rows.map((r) => r.id), PROF);
  assert.equal(m.rows[0].heads, 3, 'sum over the 3 own states');
  assert.equal(m.at, 1, 'capital by default');
  assert.equal(m.rows[2].wage, 12);
  assert.equal(m.rows[0].jobless, undefined);
  const html = workforce.workforceHtml(m);
  assert.equal((html.match(/<div class="wf-r" data-prof=/g) ?? []).length, PROF.length);
  const order = [...html.matchAll(/<div class="wf-r" data-prof="([a-z_]+)"/g)].map((x) => x[1]);
  assert.deepEqual(order, PROF);
  assert.match(html, /data-prof="cottagers"[\s\S]*?title="[^"]*Peasants work one plot of subsistence farming per state[^"]*keeps unsold grain in stock/);   // batch 3: the note is a hover, not a row
  assert.match(html, /data-prof="servants"[\s\S]*?title="[^"]*Servants work for/);
  assert.doesNotMatch(html, /wf-extra|rule of/);
  assert.doesNotMatch(html, BAD);
  assert.equal(workforce.workforceModel(tables, { arrays: { pWage } }, statik, 0, 2).at, 2);
  assert.equal(workforce.workforceModel(tables, { arrays: { pWage } }, statik, 0, 3).at, 1, 'a foreign state falls back to the capital');
});

test('T17 Population: famine = the core flag (35% starving and 15% severely) ⇒ neg + warning; some starving ⇒ warn + warning', () => {
  const fed = Float64Array.from([0.5, 1, 0.59, 0.5, 0.5]);
  const F = { famineS: Float64Array.from([1, 0, 0, 0, 0]), starveS: Float64Array.from([0.5, 0.2, 0, 0, 0]), severeS: Float64Array.from([0.2, 0, 0, 0, 0]) };
  assert.deepEqual([0, 1, 2].map((s) => population.coreFamine(F, s).famine), [true, false, false]);
  const fedCell = population.fedCell(0.3, population.coreFamine(F, 0), 'fed:s0');
  assert.match(fedCell, /tn-neg/); assert.match(fedCell, /aria-label="warning"/); assert.match(fedCell, /famine/);
  const watchCell = population.fedCell(0.7, population.coreFamine(F, 1), 'fed:s1');
  assert.match(watchCell, /tn-warn/); assert.match(watchCell, /aria-label="warning"/); assert.match(watchCell, /20% starving/);
  assert.doesNotMatch(population.fedCell(0.99, population.coreFamine(F, 2)), /famine|starving/);
  const pHead = new Float64Array(nS * nP).fill(2);
  const snap = { arrays: { ...F, fed, pHead, unrest: Float64Array.from([70, 40, 5, 0, 0]), disease: Int16Array.from([0, 3, 0, 0, 0]) } };
  const m = population.populationModel({ ...tables, states: { rows: [] } }, snap, statik, 0);
  assert.equal(m.rows.length, 3);
  assert.equal(m.rows[0].people, 2 * nP);
  const html = population.populationScreenHtml(m, { tab: 'states', open: new Set(m.rows.map((r) => r.id)) }) + population.populationHtml(m);
  assert.match(html, /class="tn tn-neg" title="famine/);
  assert.match(html, /cholera/);
  assert.equal(pairsOk(html), 0);
  assert.doesNotMatch(html, BAD);
  const empty = population.populationHtml(population.populationModel(tables, { arrays: {} }, statik, 0));
  assert.doesNotMatch(empty, BAD);
  assert.match(empty, /not yet/);
});
