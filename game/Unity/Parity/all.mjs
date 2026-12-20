// Run the desktop parity suite in one batch, without advancing a campaign.
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const scratch = await mkdtemp(join(tmpdir(), (process.env.CODEX_THREAD_ID || 'ledger') + '-unity-'));
const opts = {cwd:import.meta.dirname, stdio:'inherit', windowsHide:true};
try {
  for (const file of ['check.mjs','content.mjs','panels.mjs','production.mjs','../MarketChecks/check.mjs','../ProgressChecks/check.mjs'])
    execFileSync(process.execPath, [file, scratch], opts);
  for (const suite of ['ClockChecks','StorageChecks','EarthChecks'])
    execFileSync('dotnet', ['run','--project','Unity/' + suite,'-c','Release'],{...opts,cwd:resolve(import.meta.dirname,'../..')});
} finally {
  await rm(scratch, {recursive:true,force:true});
}
