import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('isolated sessions, stale changes, queue conflicts, checkpoints and recovery', { skip: process.platform !== 'win32' }, () => {
  execFileSync('python', ['-B', '-I', fileURLToPath(new URL('./guard_cases.py', import.meta.url))], { timeout: 90000 });
});
