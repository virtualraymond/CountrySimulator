import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Keep only the read model and shared formatters. UI Toolkit draws the controls.
export async function packageStatus(runtime) {
  const ui = new URL('../../ui/',import.meta.url);
  for (const source of ['kit/fmt.js','kit/own.js','screens/weekbal.js'])
    await copyFile(new URL(source,ui),join(runtime,'views',source.split('/').pop()));
  // Share the Chrome readers only. UI Toolkit draws the controls.
  const population = await readFile(new URL('screens/population.js',ui),'utf8');
  const food = await readFile(new URL('screens/foodsec.js',ui),'utf8');
  const names = await readFile(new URL('kit/pricetip.js',ui),'utf8');
  function part(source,first,last) {
    const start=source.indexOf(first), end=source.indexOf(last,start);
    if(start<0||end<=start)throw Error('Cannot locate '+first);
    return source.slice(start,end);
  }
  const charts = await readFile(new URL('kit/treemap.js',ui),'utf8');
  const models=[
    "import { ok } from './fmt.js';",
    part(charts,'export const TM_COLORS','export function treemap(items'),
    "import { stapleGood, labourParams } from '../core/labour/params.js';",
    "import { ownStatesOf } from './own.js';",
    "import { POP } from '../core/pop/params.js';",
    "import { HARVEST } from '../core/events/harvest.js';",
    ...names.split('\n').filter(line=>/^(const rowOf|export const (goodName|stateName)) =/.test(line)),
    part(population,'export function coreFamine','/** fedCell'),
    part(population,'function stateLiving','/** growthHtml'),
    part(population,'export const STRATA','const pctOr'),
    part(population,'export function nationLiving','const box ='),
    part(food,'export const FOOD_NEED','const nav ='),
    part(food,'export function stapleGoods','export const foodSecBadge')
  ];
  await writeFile(join(runtime,'views/population-model.js'),models.join('\n'));
  const effects=await readFile(new URL('kit/laweffects.js',ui),'utf8');
  await writeFile(join(runtime,'views/laweffects.js'),effects.replaceAll('../../core/','../core/'));
  const interests=await readFile(new URL('screens/interests.js',ui),'utf8');
  await writeFile(join(runtime,'views/seats.js'),part(interests,'export function seatsOf','/** parliamentSvg('));
  const laws=await readFile(new URL('screens/laws.js',ui),'utf8');
  await writeFile(join(runtime,'views/law-columns.js'),part(laws,'export const LAW_COLUMNS','/** glyph('));
  const budget=await readFile(new URL('screens/money/budget.js',ui),'utf8');
  const states=await readFile(new URL('screens/money/states.js',ui),'utf8');
  const investment=await readFile(new URL('screens/money/invest.js',ui),'utf8');
  await writeFile(join(runtime,'views/budget-model.js'),[
    "import { pct as fmtPct } from './fmt.js';",
    part(budget,'export const TAX_SLOTS','/** Obligation lines'),
    part(budget,'export function outlook(','function outlookHtml'),
    part(budget,'export function lineEffect','export function spendControlsHtml'),
    part(states,'export const COLLECT','/** officeBtn'),
    part(investment,'export const HOLD_WORDS','/**\n * returnsHtml')
  ].join('\n'));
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
