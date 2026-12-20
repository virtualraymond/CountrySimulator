import { readFile, writeFile, copyFile } from 'node:fs/promises';
import { join } from 'node:path';

// Package the pure Chrome readers without mounting screen modules or their DOM dependencies.
export async function packageContext(runtime) {
  const ui = new URL('../../ui/',import.meta.url);
  const read = name => readFile(new URL(name+'.js',ui),'utf8');
  const save = (name,text) => writeFile(join(runtime,'ui',name+'.js'),text);
  function part(source,start,end) {
    const i=source.indexOf(start), j=source.indexOf(end,i);
    if(i<0 || j<=i) throw Error('Missing context reader '+start);
    return source.slice(i,j);
  }
  for(const name of ['kit/known','kit/levels','kit/ratios','kit/bcore','screens/country'])
    await copyFile(new URL(name+'.js',ui),join(runtime,'ui',name+'.js'));
  const building=await read('screens/building');
  const model=await read('screens/gmodel');
  const menu=await read('kit/ctxmenu');
  const trade=await read('screens/trade');
  await save('screens/context-sectors',part(building,'export const SECTORS','export const STATUS_FILTERS'));
  await save('screens/bmodel',(await read('screens/bmodel')).replace("from './building.js'","from './context-sectors.js'"));
  await save('kit/context-reader',[
    "import {typeName} from './pricetip.js';",
    "import {knownOf} from './known.js';",
    "import {siteModel} from '../screens/bmodel.js';",
    "import {LEVEL_COOLDOWN_WEEKS,LEVEL_GRACE_WEEKS} from '../../core/trade/consts.js';",
    part(model,'export function usesRows','/** makerType'),
    part(trade,'export const LEVELS =','export const OVERRIDE_WEEKS'),
    part(trade,'export function rateOf','export function lockOf'),
    part(menu,'import { DUTY_GOODS','const CSS =')
  ].join('\n'));
}
