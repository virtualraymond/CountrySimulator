// Generated tables (data/tables/methods.json, methodsteps.json, techs.json) change only through their generator: a hand edit makes
// `--check` of the generator exit 1 (CLAUDE.md; BACKLOG Tooling).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { V3_DIR } from '../tools/v3-pms.mjs';

const run = (tool) => spawnSync(process.execPath, [fileURLToPath(new URL(`../tools/${tool}`, import.meta.url)), '--check'], { encoding: 'utf8', maxBuffer: 64 << 20 });

test('methods.json and methodsteps.json equal what tools/methods-gen.js builds', { skip: !existsSync(V3_DIR) && 'needs the Victoria 3 game files (Steam folder)' }, () => {
  const r = run('methods-gen.js');
  assert.equal(r.status, 0, r.stderr || 'methods-gen --check failed');
});

test('techs.json equals what tools/techs-grants.js derives', () => {
  const r = run('techs-grants.js');
  assert.equal(r.status, 0, r.stderr || 'techs-grants --check failed');
});
