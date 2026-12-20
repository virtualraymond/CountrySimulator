import { spawnSync } from 'node:child_process';
import { createRng, restoreRng } from '../../core/rng.js';
import { dateOf } from '../../core/state.js';
import * as math from '../../core/dmath.js';

const expected = [];
function emit(n) {
  const buf = Buffer.alloc(8);
  buf.writeDoubleBE(n);
  expected.push(Number.isNaN(n) ? 'NaN' : buf.toString('hex'));
}

for (let i = 0; i < 65 * 52; i++) {
  const d = dateOf(i);
  expected.push([d.year, d.month, d.weekOfYear, d.weekOfMonth, +d.monthEnd].join('/'));
}
for (const x of [Number.MIN_VALUE, Number.MAX_VALUE, 2 ** -64, 2 ** 64,
  -745.1332191019412, -694, -693, 0, 693, 694, 709.782712893384]) {
  emit(math.log(x));
  emit(math.exp(x));
}
for (const seed of ['1', '1836', 'ë🌍']) {
  let rng = createRng(seed);
  for (let i = 0; i < 1024; i++) {
    if (i === 512) rng = restoreRng(rng.getState());
    const stream = rng.stream(i % 2 === 0 ? 'events' : 'ai');
    expected.push(String(stream.nextU32()));
    emit(stream.normal());
    const x = stream.range(-746, 710);
    emit(math.log(Math.abs(x)));
    emit(math.exp(x));
    emit(math.cos(x));
    emit(math.sin(x));
    emit(math.pow(x, i % 129 - 64));
    emit(math.pow(Math.abs(x), 0.3));
  }
}

function dotnet(...args) {
  const result = spawnSync('dotnet', args, { cwd: import.meta.dirname, encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stdout + result.stderr);
  return result.stdout;
}
dotnet('build', '-c', 'Release');
const actual = dotnet('bin/Release/net8.0/Parity.dll').trim().split(/\r?\n/);
if (actual.length !== expected.length) throw new Error('Unexpected C# result count ' + actual.length);
for (const [index, value] of expected.entries()) {
  if (actual[index] !== value) throw new Error('Mismatch at ' + index + ' JS ' + value + ' C# ' + actual[index]);
}
console.log('Matched ' + actual.length + ' reference results.');
