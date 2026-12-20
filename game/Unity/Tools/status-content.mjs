import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Keep only the read model and shared formatters. UI Toolkit draws the controls.
export async function packageStatus(runtime) {
  const ui = new URL('../../ui/',import.meta.url);
  for (const source of ['kit/fmt.js','kit/own.js','screens/weekbal.js'])
    await copyFile(new URL(source,ui),join(runtime,'views',source.split('/').pop()));
  const src = await readFile(new URL('screens/topbar.js',ui),'utf8');
  const start = src.indexOf('const at = (a, i)');
  const end = src.indexOf('/** art(',start);
  if (start < 0 || end <= start) throw Error('Cannot locate the top bar reader');
  const imports = [
    "import { PHASE_IDS } from '../core/finance/banks.js';",
    "import { ownStatesOf } from './own.js';",
    "import { weekFigures,weekBalance } from './weekbal.js';",
    "import { ok } from './fmt.js';"
  ];
  await writeFile(join(runtime,'views/status-model.js'),[...imports,src.slice(start,end)].join('\n'));
}
