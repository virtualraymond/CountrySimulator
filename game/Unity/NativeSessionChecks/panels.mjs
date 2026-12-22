// node Unity/NativeSessionChecks/panels.mjs CONTENT [early [earth1836 [usa [8]]]]
// Early compares idle inspections with reports served between simulation stages.
// Use --interface-check when generating simulation content to include fallback research trees.
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

const content = resolve(process.argv[2]);
const parent = join(tmpdir(), process.env.CODEX_THREAD_ID ?? 'ledger-session');
mkdirSync(parent, {recursive:true});
const root = mkdtempSync(join(parent, 'panels-'));
try {
  const mode=process.argv.slice(3);
  if(mode.length && mode[0]!=='early')throw new Error('Expected early [map [nation [weeks]]]');
  execFileSync('dotnet', ['run', '-c', 'Release', '--', root, content, ...(mode.length?mode:['panels'])],
    {cwd:import.meta.dirname, stdio:'inherit', windowsHide:true});
} finally {
  rmSync(root, {recursive:true, force:true});
}
