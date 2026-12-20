import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Share the browser's chapter definitions and pure progression predicates. Its DOM
// renderer and browser persistence never enter the desktop player.
export async function packageTutorial(runtime) {
  const src = new URL('../../ui/tutorial/', import.meta.url);
  const dest = join(runtime,'ui','tutorial');
  await mkdir(dest,{ recursive:true });
  const runner = await readFile(new URL('runner.js',src),'utf8');
  const start = runner.indexOf('import { money, pct, num, DASH, ok }');
  const end = runner.indexOf('/** loadChapter(');
  if (start < 0 || end <= start) throw Error('Check tutorial runner exports');
  await writeFile(join(dest,'runner.js'),runner.slice(start,end));
  await cp(new URL('chapters/',src),join(dest,'chapters'),{recursive:true});
}
