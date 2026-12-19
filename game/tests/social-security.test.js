// The Social Security institution (core/fiscal/socialSecurity.js; design/laws-interest-groups.md Welfare): the tech cap, the start
// level, the size's walk toward the investment level, the level modifiers scale by, relief, wage target and radicals at that level,
// the set command, the Bureaucracy it costs and the budget view whose lines add up. Light: the full start a week, state set by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek, COMMAND_HANDLERS } from '../core/tick.js';
import { SOCSEC, capLines, levelRange, ssState, stepSize, ssLevel, reliefK, reliefLines, reliefJobless, reliefRate, ssView, setSocialSecurity, wageTargetOf } from '../core/fiscal/socialSecurity.js';
import { reliefPerWorker, reliefByProf, reliefNeed, payRelief } from '../core/fiscal/budget.js';
import { Wf } from '../core/fiscal/taxes.js';
import { floorOf, linesOf } from '../core/labour/market.js';
import { labourParams } from '../core/labour/params.js';
import { joblessGroup } from '../core/people.js';
import { LINE, N_LINE } from '../core/fiscal/consts.js';
import { HOOKS } from '../core/hooks.js';
import { bureauOf, levelCost } from '../core/politics/bureaucracy.js';

const G = (p) => new URL(`../${p}`, import.meta.url);
const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const fresh = () => { const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 }); runWeek(sim, {}); return sim; };
const T = tables.techs, techAt = (w, n, id) => n * T.rows.length + T.index.get(id);
const welfareNation = (w) => { for (let n = 0; n < w.dims.nNations; n++) if (w.nations.poorRelief[n] > 0 && w.states.nation.includes(n)) return n; throw new Error('none'); };

test('the cap is the V3 techs known (Democracy 2, Egalitarianism, Social insurance, Feminism 1 each), at least 1, at most 5; 0 under No Social Security', () => {
  const { world: w } = fresh(), n = welfareNation(w);
  for (const [id] of SOCSEC.CAP_TECHS) w.nations.tech[techAt(w, n, id)] = 0;
  assert.equal(capLines(w, tables, n).max, 1);
  w.nations.tech[techAt(w, n, 'S-PT3')] = 1;
  assert.deepEqual(capLines(w, tables, n), { max: 2, lines: [{ factor: 'democracy', id: 'S-PT3', value: 2 }] });
  for (const [id] of SOCSEC.CAP_TECHS) w.nations.tech[techAt(w, n, id)] = 1;
  assert.equal(capLines(w, tables, n).max, 5);
  assert.deepEqual(levelRange(w, tables, n), [1, 5]);
  w.nations.poorRelief[n] = 0;
  assert.deepEqual(levelRange(w, tables, n), [0, 0]);
});

test('start: level 2 (capped by techs) and size = level; No Social Security sets both to 0; a Welfare law lifts the level to 1, the size grows from 0', () => {
  const { world: w } = fresh(), S = w.socsec;
  for (let n = 0; n < w.dims.nNations; n++) {
    const [lo, hi] = levelRange(w, tables, n);
    assert.equal(S.level[n], hi === 0 ? 0 : Math.max(lo, Math.min(hi, SOCSEC.START)));
  }
  const n = welfareNation(w);
  w.nations.poorRelief[n] = 0; ssState(w, tables);
  assert.equal(S.level[n], 0); assert.equal(S.size[n], 0); assert.equal(reliefK(w, n), 0); assert.equal(reliefJobless(w, n), 1);
  w.nations.poorRelief[n] = 1; ssState(w, tables);
  assert.equal(S.level[n], 1); assert.equal(ssLevel(w, n), 0);
  stepSize(w, tables);
  near(S.size[n], SOCSEC.SIZE_WEEK); assert.equal(ssLevel(w, n), 1);   // V3 clamps the modifier level to MIN_INSTITUTION_INVESTMENT
});

test('the size moves 0.0028 a day toward the level, up and down, and stops on it; ssLevel clamps it 1..5', () => {
  const { world: w } = fresh(), n = welfareNation(w), S = ssState(w, tables);
  for (const [id] of SOCSEC.CAP_TECHS) w.nations.tech[techAt(w, n, id)] = 1;
  S.level[n] = 4; S.size[n] = 2;
  stepSize(w, tables); near(S.size[n], 2 + 0.0028 * 7);
  for (let k = 0; k < 200; k++) stepSize(w, tables);
  assert.equal(S.size[n], 4);
  S.level[n] = 3; stepSize(w, tables); near(S.size[n], 4 - 0.0028 * 7);
  S.size[n] = 7; assert.equal(ssLevel(w, n), 5);
  S.size[n] = 0.3; assert.equal(ssLevel(w, n), 1);
});

test('relief = (0.2 + 0.1 under Old Age Pension) x level, its lines add up; wage target 0.1 / 0.15 x level; radicals x (1 - relief / 2)', () => {
  const { world: w } = fresh(), n = welfareNation(w), S = ssState(w, tables), s = w.states.nation.indexOf(n);
  S.size[n] = 3;
  for (const [step, k, wt] of [[1, 0.6, 0], [2, 0.6, 0.3], [3, 0.9, 0.45]]) {
    w.nations.poorRelief[n] = step;
    near(reliefK(w, n), k); near(reliefRate(step, 3), k);
    near(reliefLines(w, n).reduce((t, l) => t + l.value, 0), k);
    near(wageTargetOf(w, n), wt);
    near(reliefJobless(w, n), 1 - k / 2);
  }
  const p = w.labour.wp.findIndex((x) => x);
  w.fiscal.wf[s] = 10;
  near(reliefPerWorker(w, s, p), 9); near(HOOKS.reliefPerWorker(w, s, p), 9);
});

test('welfare payments as Victoria 3: every covered worker, employed or jobless, topped up to the share of the wage; no wage floor', () => {
  const sim = fresh(), { world: w } = sim, n = welfareNation(w), LP = labourParams(tables), nP = LP.nP;
  w.nations.poorRelief[n] = 1; w.socsec.size[n] = 5; w.socsec.level[n] = 5;   // Poor Laws at level 5: share 1.0, no wage target
  const bd = w.buildings.find((b) => w.states.nation[b.state] === n && !b.plot && b.capacity > 0 && b.emp && linesOf(tables, LP, b).some((x, l) => b.emp[l] > 0 && w.labour.wp[x.p]));
  assert.ok(bd, 'a staffed building with wage workers');
  const s = bd.state, k = reliefK(w, n), Tw = k * Wf(w, tables, s), lines = linesOf(tables, LP, bd);
  near(k, 1);
  const r0 = reliefByProf(w, tables, k, 1, s);
  for (let p = 0; p < nP; p++) if (!w.labour.wp[p]) assert.equal(r0[s * nP + p], 0);   // uncovered professions draw nothing
  const ob = lines.map((x) => x), wage0 = bd.wage;
  bd.wage = 0;                                                                    // this building pays nothing: welfare pays its workers all of the share
  const r1 = reliefByProf(w, tables, k, 1, s);
  let want = 0;
  for (let l = 0; l < ob.length; l++) if (bd.emp[l] > 0 && w.labour.wp[ob[l].p]) want += bd.emp[l] * Math.min(Tw, wage0 * ob[l].lad);   // before it topped up Tw - min(Tw, wage), now all of Tw
  near(r1.reduce((a, x) => a + x, 0) - r0.reduce((a, x) => a + x, 0), want, 1e-9);
  bd.wage = wage0;
  let jl = 0;
  for (let p = 0; p < nP; p++) if (w.labour.wp[p]) jl += joblessGroup(w, s, p);
  assert.ok(reliefNeed(w, tables, s) >= Tw * jl - 1e-9, 'the jobless draw the full share');
  // no wage floor: the building floor is the same with no welfare and with welfare at the full wage
  const f1 = floorOf(w, LP, bd, lines);
  w.nations.poorRelief[n] = 0;
  near(floorOf(w, LP, bd, lines), f1);
  w.nations.poorRelief[n] = 1;
  // payRelief moves f x the need from the treasury to each covered profession of the state
  w.fiscal.level[n * N_LINE + LINE.RELIEF] = 1;
  const rel = reliefByProf(w, tables, (m) => reliefK(w, m));
  const cash0 = Float64Array.from(w.households.cash);
  payRelief({ world: w, tables });
  for (let p = 0; p < nP; p++) near(w.households.cash[s * nP + p] - cash0[s * nP + p], rel[s * nP + p], 1e-6);
});

test('set_social_security: whole levels inside the range; the Bureaucracy cost and the budget view add up', () => {
  const sim = fresh(), { world: w } = sim, n = welfareNation(w), S = ssState(w, tables);
  for (const [id] of SOCSEC.CAP_TECHS) w.nations.tech[techAt(w, n, id)] = 0;
  w.nations.tech[techAt(w, n, 'S-PT3')] = 1;                                  // cap 2
  const ctx = { world: w, tables };
  assert.equal(setSocialSecurity(ctx, n, 3), 'range');
  assert.equal(setSocialSecurity(ctx, n, 1.5), 'range');
  assert.equal(setSocialSecurity(ctx, n, 1), null); assert.equal(S.level[n], 1);
  assert.equal(typeof COMMAND_HANDLERS.set_social_security, 'function');
  S.level[n] = 2;
  const v = ssView(w, tables, n), per = levelCost(w, tables, n, 'social_security');
  near(v.costLevel, per); near(v.costNow, 2 * per); assert.equal(v.costNext, null);
  near(v.reliefLines.reduce((t, l) => t + l.value, 0), v.relief);
  assert.equal(v.max, 2); assert.deepEqual(v.capLines.map((l) => l.factor), ['democracy']);
  const b = bureauOf(w, tables, n), line = b.usedLines.find((l) => l.factor === 'social_security');
  assert.ok(line, 'a Bureaucracy line for the institution');
  near(line.value, 2 * per);
  near(b.usedLines.reduce((t, l) => t + l.value, 0), b.used);
});
