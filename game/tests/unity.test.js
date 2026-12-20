import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {selectTests} from '../tools/verify.mjs';
import assert from 'node:assert/strict';

test('Unity changes select native smoke tests', () => {
  const file = 'tests/unity.test.js';
  const db = {contents:new Map([[file,'']]), reverse:new Map()};
  assert.deepEqual(selectTests({changed:true,words:[]},db,['Unity/Assets/Player/DailyPlayback.cs']),[file]);
});

for (const project of ['ClockChecks','EarthChecks']) {
  test('Unity '+project, () => {
    execFileSync(process.execPath,['tools/verify.mjs','--native',project],{
      cwd:new URL('../',import.meta.url), timeout:180000, stdio:['ignore','inherit','inherit']
    });
  });
}
