// The Social Security institution (core/fiscal/socialSecurity.js; design/laws-interest-groups.md Welfare): the tech cap, the start
// level, the size's walk toward the investment level, the level modifiers scale by, relief, wage target and radicals at that level,
// the set command, the Bureaucracy it costs and the budget view whose lines add up. Light: the full start a week, state set by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek, COMMAND_HANDLERS } from '../core/tick.js';
import { SOCSEC, capLines, levelRange, ssState, stepSize, ssLevel, reliefK, reliefLines, reliefJobless, reliefRate, ssView, setSocialSecurity, wageTargetOf } from '../core/fiscal/socialSecurity.js';
import { reliefPerWorker } from '../core/fiscal/budget.js';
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
