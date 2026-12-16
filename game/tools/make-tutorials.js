// Tutorial worlds (specs/P9-screens.md s.11, package U12). Each chapter's prepared world is a scenario-format file
// tutorial/ch<N>.scenario.json (Aurelith, nation cascoren). This tool runs the scenario tool's start block (the same
// change-block code as `node tools/scenario.js`, through a registered afterStart plug-in), stops before week 0 runs,
// and writes the world as a save envelope data/tutorial/ch<N>.json. The tutorial runner starts it with init {envelope}.
//
//   node tools/make-tutorials.js            all chapters
//   node tools/make-tutorials.js 1 3        some chapters
//
// makeTutorial(n) -> { envelope, notes } (Node tests use it without writing files).

import { writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { loadScenarioFile, runScenarioSpec, GAME_DIR } from './scenario.js';
import { registerScenarioKeys } from './scenario-keys/registry.js';
import { makeEnvelope, serialiseSave } from '../saves/envelope.js';

export const CHAPTERS = Object.freeze([1, 2, 3, 4, 5, 6, 7, 8, 9]);
export const TUTORIAL_DIR = new URL('tutorial/', GAME_DIR);
export const OUT_DIR = new URL('data/tutorial/', GAME_DIR);
export const TUTORIAL_GAME_VERSION = '2.0.0-tutorial';

class Captured extends Error {
  constructor(envelope, notes) { super('captured'); this.envelope = envelope; this.notes = notes; }
}

let capture = null;   // { nation } while makeTutorial runs; the plug-in is idle otherwise
registerScenarioKeys('U12-make-tutorials', {
  afterStart(run) {
    if (!capture) return;
    const env = makeEnvelope(run.sim, { gameVersion: TUTORIAL_GAME_VERSION, nation: capture.nation });
    throw new Captured(env, [...run.notes]);
  },
});

/** makeTutorial(n) -> { envelope, notes, spec }: the chapter's world after its start block, at week 0. */
export async function makeTutorial(n) {
  const spec = await loadScenarioFile(fileURLToPath(new URL(`ch${n}.scenario.json`, TUTORIAL_DIR)));
  capture = { nation: spec.nation ?? 'cascoren' };
  try {
    await runScenarioSpec(spec);
  } catch (e) {
    if (e instanceof Captured) return { envelope: e.envelope, notes: e.notes, spec };
    throw e;
  } finally {
    capture = null;
  }
  throw new Error(`chapter ${n}: the start block never finished`);
}

async function main() {
  const want = process.argv.slice(2).map(Number).filter((n) => CHAPTERS.includes(n));
  await mkdir(OUT_DIR, { recursive: true });
  for (const n of want.length ? want : CHAPTERS) {
    const t0 = performance.now();
    const { envelope, notes } = await makeTutorial(n);
    const text = serialiseSave(envelope);
    await writeFile(new URL(`ch${n}.json`, OUT_DIR), text);
    console.log(`ch${n}: week ${envelope.week}, nation ${envelope.nation}, ${(text.length / 1e6).toFixed(2)} MB, ${(performance.now() - t0).toFixed(0)} ms${notes.length ? `; notes: ${notes.join(' | ')}` : ''}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((e) => { console.error(`make-tutorials: ${e.message}`); process.exitCode = 2; });
}
