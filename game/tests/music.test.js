// Game music: the score parses, every bar adds up, notes sit in their instruments' ranges and fit the harmony.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PIECES } from '../ui/audio/pieces.js';
import { compile, parseChords, parseMelody, RANGES, voiceChord, parseChord } from '../ui/audio/score.js';

test('voice leading keeps pads close', () => {
  const a = voiceChord(60, parseChord('I'), 4, 60);
  const b = voiceChord(60, parseChord('IV'), 4, 60, a);
  assert.ok(b.reduce((s, x, i) => s + Math.abs(x - a[i]), 0) <= 6, `${a} -> ${b}`);
});

for (const p of PIECES) {
  test(`${p.id}: sections are well formed`, () => {
    for (const [name, sec] of Object.entries(p.sections)) {
      const ch = parseChords(sec.chords, p.beats, p.mode);
      for (const key of ['melody', 'counter']) {
        if (!sec[key]) continue;
        const ml = parseMelody(sec[key], p.mode);
        assert.equal(ml.bars, ch.bars, `${name}.${key}: ${ml.bars} bars vs ${ch.bars} chord bars`);
        ml.sums.forEach((s, i) => assert.ok(Math.abs(s - p.beats) < 1e-9, `${name}.${key} bar ${i + 1} has ${s} beats`));
      }
      for (const s of ch.spans) assert.ok(s.dur > 0, `${name}: empty chord ${s.chord.name}`);
    }
  });

  test(`${p.id}: melody fits the harmony on downbeats`, () => {
    let fit = 0; let all = 0;
    for (const sec of Object.values(p.sections)) {
      const { spans } = parseChords(sec.chords, p.beats, p.mode);
      for (const n of parseMelody(sec.melody, p.mode).notes) {
        if (n.off == null || n.start % p.beats) continue;
        const s = spans.find((x) => n.start >= x.start && n.start < x.start + x.dur);
        const pcs = s.chord.tones.map((t) => (((s.chord.root + t) % 12) + 12) % 12);
        all++; if (pcs.includes(((n.off % 12) + 12) % 12)) fit++;
      }
    }
    assert.ok(fit / all >= 0.8, `${p.id}: only ${fit}/${all} downbeat notes are chord tones`);
  });

  test(`${p.id}: compiles to a playable score`, () => {
    const { events, length } = compile(p, 7);
    assert.ok(length > 100 && length < 330, `length ${length.toFixed(0)}s`);
    assert.ok(events.length > 100);
    for (const e of events) {
      assert.ok(Number.isFinite(e.t) && Number.isFinite(e.d) && e.d > 0 && e.v > 0 && e.v <= 1, JSON.stringify(e));
      const [lo, hi] = RANGES[e.i] ?? [];
      assert.ok(lo != null, `unknown instrument ${e.i}`);
      assert.ok(e.m >= lo && e.m <= hi, `${e.i} note ${e.m} outside ${lo}-${hi}`);
    }
  });
}
