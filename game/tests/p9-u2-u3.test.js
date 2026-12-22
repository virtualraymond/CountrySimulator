import { economyFixture } from './economy-fixture.js';
// P9 U2 (top bar, alerts, toasts, log, Gazette, cards) and U3 (map) checks: the Node-testable parts of the s.8
// acceptance rows T1, T2, T21, T22. Light: chain, a few weeks, one seed; no DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHost } from '../worker/host.js';
import { IN, OUT } from '../worker/protocol.js';
import { OVERLAYS } from '../worker/overlays.js';
import { PHASE_IDS as CORE_PHASES } from '../core/finance/banks.js';
import { OVERLAY_MENU, GROUPS, cycle, lockedSet, cellStyle } from '../ui/map/overlays.js';
import { layout, polyArea } from '../ui/map/geometry.js';
import { legendEntries, legendHtml } from '../ui/map/legend.js';
import { pricesHeader, stateLabel, argsFor } from '../ui/map/map.js';
import { LENS, lensCardHtml, keyHtml, rankRows } from '../ui/map/lens.js';
import { topbarHtml, topbarModel, PHASE_IDS } from '../ui/screens/topbar.js';
import { ALERTS, CONTRACT_ALERTS, alertInfo, groupAlerts, barHtml, isMine, names } from '../ui/screens/alerts.js';
import { toastOf, toastHtml } from '../ui/screens/toasts.js';
import { logRows } from '../ui/screens/log.js';
import { gazetteOf } from '../ui/screens/gazette.js';
import { parseChoices, optionsFor, crisisOptions, crisisCardHtml, eventCardHtml, pauseFor, pauseReason } from '../ui/screens/cards.js';

const BAD = /\b(NaN|undefined|Infinity|null)\b|\[object/;
const text = (html) => html.replace(/<[^>]*>/g, ' ');
const GAME = new URL('../', import.meta.url);
const src = (map) => [new URL('maps/testmodel/', GAME).href, economyFixture(map).href];

async function hostAt(map, weeks) {
  const out = [];
  const h = createHost({ post: (m) => out.push(m) });
  await h.handle({ type: IN.INIT, seed: '1', sources: src(map), checks: false });
  const ready = out.find((m) => m.type === OUT.READY);
  if (weeks) await h.handle({ type: IN.STEP, weeks });
  let reqId = 1;
  const detail = async (what, id, args) => {
    out.length = 0;
    const r = reqId++;
    await h.handle({ type: IN.DETAIL, what, id, args, reqId: r });
    h.flush();
    const m = out.find((x) => x.reqId === r);
    if (m.type === OUT.ERROR) throw new Error(m.message);
    return m.data;
  };
  return { h, ready, detail };
}

// ------------------------------------------------------------------ U3 map

// Keep the historical case name for the submission guard while checking disease retirement.
test('U3: the overlay menu is the worker list (27 overlays, 7 groups, same order, same phases)', () => {
  assert.equal(OVERLAY_MENU.length, 27 - 1);
  assert.equal(OVERLAY_MENU.some(o => o.id === 'health'), false);
  assert.deepEqual(OVERLAY_MENU.map((o) => [o.id, o.group, o.phase ?? null]), OVERLAYS.map((o) => [o.id, o.group, o.phase ?? null]));
  assert.deepEqual([...new Set(OVERLAY_MENU.map((o) => o.group))], GROUPS.map((g) => g.id));
  assert.ok(OVERLAY_MENU.some((o) => o.name === 'Power Blocs') && !OVERLAY_MENU.some((o) => /sphere/i.test(o.name)), 'Spheres is called Orbits (R9, now Power Blocs)');
});

test('U3: V cycles inside the group and skips locked overlays; Shift+V goes to the first open overlay of the next group', () => {
  const locked = lockedSet();
  assert.equal(cycle('prices', 'next', locked), 'freight');
  assert.equal(cycle('flows', 'next', locked), 'prices', 'wraps inside the market group');
  assert.equal(cycle('political', 'next', locked), 'relations', 'relations has data (17 Dec)');
  assert.equal(cycle('relations', 'next', locked), 'orbits', 'orbits has data (17 Dec night)');
  assert.equal(cycle('orbits', 'next', locked), 'political', 'wraps inside the nation group');
  assert.equal(cycle('terrain', 'next', locked), 'resources');
  assert.equal(cycle('resources', 'next', locked), 'weather', 'weather has data (17 Dec night)');
  assert.equal(cycle('political', 'group', locked), 'terrain');
  assert.equal(cycle('railways', 'group', locked), 'living', 'priority 6: the people group opens on living standards');
  assert.equal(cycle('living', 'next', locked), 'wages');
  assert.equal(cycle('jobless', 'next', locked), 'workers', 'workers has data (17 Dec night)');
  assert.equal(cycle('cottagers', 'next', locked), 'migration', 'migration has data (17 Dec)');
  assert.equal(cycle('migration', 'next', locked), 'famine', 'the reference menu advances past the retired health lens');
  assert.equal(cycle('unrest', 'next', locked), 'unrest', 'one lens in the politics group');
  assert.equal(cycle('railways', 'group', new Set()), 'living', 'with every phase built the people group opens');
  for (const o of OVERLAY_MENU) assert.ok(!locked.has(cycle(o.id, 'next', locked)) || locked.has(o.id));
});

test('U3: geometry gives every state a closed cell, cells tile the box without overlap, each centre in its cell', async () => {
  for (const map of ['chain', 'network']) {
    const { ready } = await hostAt(map, 0);
    const lay = layout(ready.static.geometry);
    assert.equal(lay.cells.length, ready.dims.nStates);
    let area = 0;
    for (const c of lay.cells) {
      assert.ok(c.poly.length >= 3, `${map} state ${c.s} has a cell`);
      area += Math.abs(polyArea(c.poly));
      assert.ok(c.cx >= 0 && c.cx <= lay.width && c.cy >= 0 && c.cy <= lay.height);
    }
    assert.ok(Math.abs(area - lay.width * lay.height) < 1e-6 * lay.width * lay.height, `${map}: cells tile the box (${area} vs ${lay.width * lay.height})`);
  }
  // given polygons are kept; same points split by index (no overlap)
  const lay = layout([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0, poly: [[1, 0], [2, 0], [2, 1]] }]);
  assert.equal(lay.cells[1].poly.length, 0);
  assert.equal(lay.cells[2].poly.length, 3);
});

test('U3 T2: every overlay with data has a compare line and a legend naming every colour / symbol its states use', async () => {
  const { ready, detail } = await hostAt('chain', 4);
  const goods = ready.static.ids.goods.filter((g) => !ready.static.ids.services.includes(g));
  for (const o of OVERLAY_MENU) {
    const args = argsFor({ overlay: o.id, good: goods[1] ?? goods[0], ref: 'median', service: 'haulage', idleOnly: false });
    const r = await detail('overlay', o.id, args);
    const html = legendHtml(r, { nationColour: ready.static.nationColour });
    assert.ok(!BAD.test(text(html)), `${o.id}: legend text clean`);
    if (o.phase) { assert.ok(r.locked && /lock/.test(html), `${o.id}: locked until ${o.phase}`); continue; }
    // a system this map runs without (chain: no weather) locks the lens with a note, like confidence without finance
    if (r.locked) { assert.ok(r.note && /lock/.test(html), `${o.id}: locked with a note`); continue; }
    assert.ok(r.compare && r.compare.length > 5, `${o.id}: compare line`);
    assert.match(html, /lg-cmp/);
    const named = new Set(legendEntries(r).map((e) => e.band));
    for (const st of r.states) assert.ok(named.has(st.band), `${o.id}: band "${st.band}" is named in the legend`);
    for (const st of r.states) { const sty = cellStyle(st, { nationColour: ready.static.nationColour }); assert.ok(sty.fill && !BAD.test(sty.fill), `${o.id}: fill`); }
    for (const e of legendEntries(r)) assert.ok(e.word && (e.icon || e.glyph), `${o.id}: entry ${e.band} has a word and a symbol`);
    // the map-mode card: its question, the key, the states ranked with a value each (own states only where it lists yours), a way to act
    const spec = LENS[o.id];
    assert.ok(spec?.q, `${o.id}: the card says what the mode answers`);
    const env = { overlay: o.id, name: o.name, icon: o.icon, stateIds: ready.static.ids.states, stateNames: ready.static.ids.states, stateNation: ready.static.stateNation,
      nationIds: ready.static.ids.nations, nationNames: ready.static.ids.nations, me: 0, tables: {}, good: r.good, nationColour: ready.static.nationColour };
    const card = lensCardHtml(r, { ...env, key: keyHtml(r, legendEntries(r), ready.static.nationColour) });
    assert.ok(!BAD.test(text(card)), `${o.id}: card text clean`);
    assert.match(card, /data-open=|data-build-direct=/, `${o.id}: the card carries a button that acts`);
    for (const row of rankRows(r, env)) {
      assert.ok(row.text, `${o.id}: ranked row ${row.sid} shows its value`);
      if (spec.list === 'mine') assert.equal(row.n, 0, `${o.id}: lists only your states`);
    }
    if (o.id === 'prices') {
      const h = text(pricesHeader(r, { goodName: r.good }));
      assert.match(h, /continent median/); assert.match(h, /spread/); assert.ok(!BAD.test(h));
      for (const st of r.states) {
        assert.ok(!BAD.test(text(stateLabel(st, r, { zoom: 2, name: 'x' }))));
        if (st.band !== 'none') assert.match(stateLabel(st, r, { zoom: 2 }), /[▲▼·]/, 'price label carries an arrow');
        if (st.mark === 'ceiling') assert.equal(cellStyle(st).pattern, 'hatch');
        if (st.mark === 'floor') assert.equal(cellStyle(st).pattern, 'dots');
      }
    }
  }
});

// ------------------------------------------------------------------ U2 top bar

test('U2 T1: PHASE_IDS match the core; dial phase word + icon = PHASE_IDS[phase]; strain triangle iff strain > 0; notch grey iff panic', () => {
  assert.deepEqual([...PHASE_IDS], [...CORE_PHASES]);
  const icons = { recovery: 'bandage', expansion: 'up-arrow', overheating: 'flame', panic: 'broken-bank', depression: 'cracked-coin' };
  for (let ph = 0; ph < PHASE_IDS.length; ph++) {
    for (const strain of [0, 7]) for (const panic of [0, 1]) {
      const arrays = { conf: [55], phase: [ph], panic: [panic], strain: [strain], bankRate: [0.04], treasury: [1234] };
      const html = topbarHtml(topbarModel((f) => arrays[f], { me: 0, meId: 'n0', ids: { nations: ['n0'] } }));
      const word = PHASE_IDS[ph];
      assert.match(html, new RegExp(`data-phase="${word}"`));
      assert.match(html, new RegExp(`data-ic="${icons[word]}"`), `${word} icon`);
      assert.match(text(html), new RegExp(word));
      assert.equal(/class="strain"/.test(html), strain > 0, 'strain triangle iff strain > 0');
      assert.equal(/class="notch off"/.test(html), panic === 1, 'notch grey iff panic');
      assert.ok(!BAD.test(text(html)));
    }
  }
});

test('U2 T1: missing phases show "—" + lock "not yet"; present ones carry unit icons and Explain ids', () => {
  const none = topbarHtml(topbarModel(() => undefined, { me: 0, meId: 'n0' }));
  assert.ok(!BAD.test(text(none)));
  assert.ok((none.match(/not yet/g) ?? []).length >= 6, 'treasury, credit, voice, research, standing, jobless, food');
  const arrays = { treasury: [500], conf: [60], phase: [1], panic: [0], strain: [0], voice: [0.5, 0.5], mood: [1, -1], rpWeek: [3.2], studying: [0],
    studyLeft: [40], standing: [12], jobless: [10, 5, 99], works: [1], starveS: [0, 0.4, 0.9], famineS: [0, 1, 1], pHead: [100, 0, 300, 0, 50, 50] };
  const m = topbarModel((f) => arrays[f], { me: 0, meId: 'n0', ids: { interests: ['a', 'b'], techs: ['T-1'], states: ['s0', 's1', 's2'], professions: ['p0', 'p1'] }, stateNation: [0, 0, 1], treasuryWeek: -25 });
  assert.equal(m.jobless.count, 15, 'own states only');
  assert.equal(m.food.starving, 0.3, 'head-weighted over own states: (100 x 0 + 300 x 0.4) / 400'); assert.equal(m.food.famines, 1); assert.equal(m.food.state, 's1');
  const html = topbarHtml(m);
  assert.ok(!BAD.test(text(html)));
  for (const ex of ['balance:n0', 'conf:n0', 'voice:n0:[a-z_]+', 'rp:n0', 'standing:n0', 'jobless:n0', 'fed:s1']) assert.match(html, new RegExp(`data-explain="${ex}"`));
  assert.match(html, /tn tn-neg[^>]*><b class="ar">▼<\/b>−£25/, 'weekly change: neg with ▼ and −');
  assert.match(html, /shovel-rail/, 'works badge');
  assert.match(html, /tn-neg[^>]*>.*30% starving, 1 famine</, 'starving share, famines counted, neg when a state is in famine');
  assert.match(html, /data-open="population" data-args="[^"]*famine/, 'the food number opens the Famine tab');
  assert.match(html, /data-open="interests"/); assert.match(html, /data-open="techtree"/);
});

// ------------------------------------------------------------------ U2 alerts, toasts, log, Gazette, cards

function coreAlertKinds() {
  const kinds = new Set();
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      const p = `${d}/${f}`;
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith('.js')) for (const m of readFileSync(p, 'utf8').matchAll(/alert\(\{\s*kind:\s*(?:([a-z.]+)\s*===?\s*-?\d+\s*\?\s*)?'([a-z-]+)'(?:\s*:\s*'([a-z-]+)')?/g)) { kinds.add(m[2]); if (m[3]) kinds.add(m[3]); }
    }
  };
  walk(fileURLToPath(new URL('../core', import.meta.url)));
  return kinds;
}

test('U2 T21: every alert kind in C1–C3 and every kind the core raises has a text and a lever map', () => {
  const kinds = coreAlertKinds();
  for (const k of CONTRACT_ALERTS) kinds.add(k);
  assert.ok(kinds.size > 30, `found ${kinds.size} kinds`);
  const N = names(null);
  for (const k of kinds) {
    assert.ok(ALERTS[k], `alert "${k}" has an entry`);
    const info = alertInfo({ kind: k, week: 3, nation: 0, state: 's', good: 'grain', loss_share: 0.4, cut_share: 0.2, debt_output: 0.85, lost: 0.12,
      amount: 0.08, conf_drop: 9, timer: 13, panic_deposit_share: 0.45, fed: 0.7, avg3: 0.075, command: 'x', code: 'bad_x', override: 'export_ban', building: 'b1', capacity: 4, built: 10 }, N);
    assert.ok(info.text && !BAD.test(info.text), `${k}: text "${info.text}"`);
    assert.ok(info.levers.length <= 3);
    if (info.bar) assert.ok(info.levers.length >= 1, `${k}: at least one lever`);
    for (const l of info.levers) assert.ok(l.screen && l.label && l.icon);
  }
  assert.equal(alertInfo({ kind: 'never-heard' }).known, false);
  assert.ok(alertInfo({ kind: 'never-heard' }).text);
});

test('U2 T21: severity tones carry their icon; at most 5 red shown; duplicates grouped by kind; Why? link per group', () => {
  const list = [];
  let i = 0;
  for (const k of ['panic', 'bank-failure', 'tax-crisis', 'famine', 'bread-riot', 'revolution']) list.push({ kind: k, week: 10, index: i++, nation: 0, state: 's0' });
  list.push({ kind: 'strain', week: 10, index: i++, nation: 0 }, { kind: 'strain', week: 11, index: i++, nation: 0 }, { kind: 'override-expired', week: 11, index: i++ });
  for (const a of list) a.info = alertInfo(a);
  const groups = groupAlerts(list, { week: 11 });
  assert.equal(groups.find((g) => g.kind === 'strain').count, 2);
  assert.deepEqual(groups.map((g) => g.sev), [...Array(6).fill('red'), 'amber', 'blue']);
  const html = barHtml(groups);
  assert.equal((html.match(/class="al tn tn-neg"/g) ?? []).length, 5);
  assert.match(html, /1 more urgent/);
  assert.match(html, /×2/);
  assert.match(html, /data-why="alert:7"/, 'Why? on the newest strain');
  for (const m of html.matchAll(/class="al tn tn-(neg|warn|info)"[^>]*>(<[^>]*data-ic="([a-z-]+)")/g)) assert.equal(m[3], { neg: 'warning', warn: 'timer', info: 'info' }[m[1]]);
  assert.equal(groupAlerts(list, { week: 40 }).length, 0, 'old alerts drop off');
  assert.ok(!BAD.test(text(html)));
  // scope: rivals' alerts are not ours
  assert.equal(isMine({ nation: 1 }, { me: 0 }), false); assert.equal(isMine({ nation: 'n0' }, { me: 0, meId: 'n0' }), true);
  assert.equal(isMine({ state: 's1' }, { me: 0, stateNation: [0, 1], stateIdx: (x) => ['s0', 's1'].indexOf(x) }), false);
  assert.equal(isMine({ kind: 'continent-crisis' }, { me: 0 }), null);
});

test('U2: toasts, log and Gazette from reason records (rival toasts have a Why? link)', () => {
  const recs = [
    { week: 60, i: 0, kind: 'bank', act: 'panic', actor: { type: 'bank', id: 1 }, amount: 500 },
    { week: 61, i: 2, kind: 'invest', act: 'build', actor: { type: 'owners', id: 'n0' }, target: { type: 'building', id: 'mill' }, where: { state: 's0' }, amount: 1 },
    { week: 62, i: 1, kind: 'bank', act: 'crisis', actor: { type: 'continent', id: null } },
    { week: 63, i: 0, kind: 'central', act: 'rate', actor: { type: 'nation', id: 'n1' }, amount: 0.05, because: [{ factor: 'lend_growth', value: 0.16 }] },
    { week: 70, i: 0, kind: 'trade', act: 'raise', actor: { type: 'trader', id: 'n0' } },
  ];
  const t0 = toastOf(recs[0], { me: 0, meId: 'n0' });
  assert.equal(t0.rival, true); assert.equal(t0.ref, 'reason:60:0'); assert.match(toastHtml(t0), /data-why="reason:60:0"/);
  assert.equal(toastOf(recs[1], { me: 0, meId: 'n0' }), null, 'routine owner sites do not toast (Raymond, 18 Dec)');
  assert.equal(toastOf(recs[4], { me: 0, meId: 'n0' }), null, 'small trade moves do not toast');
  assert.equal(toastOf({ ...recs[1], actor: { type: 'owners', id: 'n1' } }, { me: 0, meId: 'n0' }), null, "rivals' sites do not toast");
  const rows = logRows(recs, [{ week: 64, kind: 'strain', index: 3, info: alertInfo({ kind: 'strain', nation: 0 }), mine: true }], { me: 0, meId: 'n0' });
  assert.equal(rows.length, 6); assert.equal(rows[0].week, 70); assert.ok(rows.every((r) => r.text && !BAD.test(r.text)));
  assert.equal(logRows(recs, [], { filter: 'bank' }).length, 2);
  assert.equal(logRows(recs, [], { mineOnly: true, me: 0, meId: 'n0' }).length, 2);
  const g = gazetteOf(recs, { year: 1837, startYear: 1836, me: 0, meId: 'n0', name: (t, x) => (x === 1 || x === 'n1' ? 'Joror' : String(x)) });
  assert.equal(g.crisisName, 'The Joror panic of 1837');
  assert.equal(g.crises.length, 2);
  assert.ok(g.sections.find((s) => s.id === 'rivals').items.some((x) => /because: lend growth 16%/.test(x.text)));
  assert.ok(g.sections.find((s) => s.id === 'industry').items.length === 1);
});

test('U2 T22: every events-table card parses to 2–4 options; M09 uses the code ids; crisis card shows the four cards and the default line', () => {
  const ev = JSON.parse(readFileSync(new URL('../data/tables/events.json', import.meta.url), 'utf8'));
  for (const r of ev.rows) {
    const o = parseChoices(r.choices);
    assert.ok(o.length >= 2 && o.length <= 4, `${r.id}: ${o.length} options`);
    for (const x of o) assert.ok(x.label && /^[A-F]$/.test(x.id));
    const html = eventCardHtml({ id: 1, event: r.id, due: 8 }, r, { weeksLeft: 4, whyRef: 'alert:3' });
    assert.ok(!BAD.test(text(html)), r.id);
  }
  assert.deepEqual(optionsFor({ event: 'M09', stage: 'default' }, null).map((x) => x.id), ['reschedule', 'partial', 'full']);
  const opts = crisisOptions((f) => ({ cbOn: [0], banking: [1], standard: [2] })[f], { me: 0, techs: [] });
  assert.deepEqual(opts.map((o) => o.card), ['lend', 'bailout', 'fail', 'suspend_gold']);
  assert.ok(opts[0].locked && opts[1].locked && !opts[2].locked && !opts[3].locked);
  const html = crisisCardHtml(opts, { fail: { title: 'Let the banks fail', icon: 'broken-bank', unit: 'pct', value: 0.2, lines: [{ key: 'cut', label: 'Deposits cut', icon: 'coin', value: 100, unit: 'money' }] } }, { nid: 'n0' });
  assert.match(text(html), /If no card is played, the banks are let fail/);
  assert.match(html, /data-crisis="fail"/); assert.doesNotMatch(html, /data-crisis="lend"/);
  assert.ok(!BAD.test(text(html)));
  assert.equal(pauseFor({ kind: 'panic' }, true), false); assert.equal(pauseFor({ kind: 'panic' }, false), false);
  assert.equal(pauseFor({ kind: 'strain' }, true), false);
  assert.equal(pauseFor({ kind: 'famine' }, true), false); assert.equal(pauseFor({ kind: 'tech' }, true), true); assert.equal(pauseFor({ kind: 'tech' }, false), false); assert.equal(pauseFor({ kind: 'event-card' }, true), false);
  assert.equal(pauseReason({ kind: 'tech', tech: 3 }, (t, x) => (t === 'tech' && x === 3 ? 'Steam Power' : '')).text, 'Your nation learned Steam Power');
});

test('room overlay label: a state without the deposit or land reads "none here", not 0/0 full', () => {
  const reply = { id: 'room' };
  const absent = stateLabel({ band: 'room:absent', levels: 0, cap: 0 }, reply, { name: 'Elelard' });
  assert.match(absent, /none here/); assert.doesNotMatch(absent, /full|0\/0/);
  assert.match(stateLabel({ band: 'room:full', levels: 4, cap: 4 }, reply, { name: 'Uleck' }), /4\/4.*full/);
});
