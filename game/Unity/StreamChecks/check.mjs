import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { restoreRng } from '../../core/rng.js';

const names = ['events', 'finance', 'population', '新🌍', ''];
const state = words => '{"seed":"🌍 test","streams":{"events":' + words + '}}';
const valid = [
  '{"seed":"","streams":{}}',
  state('[0,0,0,0]'),
  state('[1.0,2e0,4294967295,4294967295]'),
  '{"seed":"1","streams":{"unused":[12,4,33,21],"新🌍":[0,12,39,91]}}',
];
const invalid = ['[1,2,3]', '[1,2,3,4,5]', 'null', '{}',
  ...['-1','4294967296','1.1','true','null','"1"','99999999999999999999999'].map(n => '[1,2,3,' + n + ']'),
].map(state);
invalid.push('{}','{"seed":1,"streams":{}}','{"seed":"1","streams":[]}');
function bits(x) {
  const buffer = Buffer.alloc(8);
  buffer.writeDoubleBE(x);
  return buffer.toString('hex');
}
const expected = valid.map(json => {
  let rng = restoreRng(JSON.parse(json));
  const snapshot = rng.getState(), draws = [];
  for (let i = 0; i < 256; i++) {
    if (i === 127) rng = restoreRng(JSON.parse(JSON.stringify(rng.getState())));
    const r = rng.stream(names[i % names.length]);
    draws.push(r.nextU32(), r.pick([4, 1, 9]), r.chance(0.27), bits(r.normal()), bits(r.range(-235, 12)));
  }
  return [snapshot, draws, rng.getState()];
});
const cwd = import.meta.dirname;
execFileSync('dotnet', ['build', '-c', 'Release'], {cwd, stdio:'inherit'});
const actual = JSON.parse(execFileSync('dotnet', ['bin/Release/net8.0/StreamChecks.dll'],
  {cwd, input:JSON.stringify({valid, invalid, names})}));
assert.deepEqual(actual, expected);
console.log('Matched 5120 draws, 4 isolated forks, 4 reloads and ' + invalid.length + ' invalid states.');
