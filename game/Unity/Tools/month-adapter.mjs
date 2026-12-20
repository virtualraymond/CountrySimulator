import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Preserve synchronous entry points used by setup and preview code. The
// campaign uses generator variants at the same points in each stage.
export async function monthAdapters(runtime) {
  async function adapt(file,name,imports,edits) {
    const path=join(runtime,'core',file+'.js');
    const src=await readFile(path,'utf8');
    const signature='export function '+name+'(ctx) {';
    const start=src.indexOf(signature), end=src.indexOf('\n}',start);
    if(start<0 || end<start) throw Error('Missing monthly entry '+name);
    let body=src.slice(start,end+2).replace(signature,'export function* desktop'+name[0].toUpperCase()+name.slice(1)+'(ctx) {');
    for(const [before,after] of edits) {
      const updated=body.replace(before,after);
      if(updated===body) throw Error('Missing '+name+' step '+before);
      body=updated;
    }
    await writeFile(path,src+'\n'+imports+'\n'+body+'\n');
  }
  await adapt('research/research','monthly',
    "import {researchCosts} from '../../views/research-costs.mjs';\nimport {experience} from '../../views/experience.mjs';\nimport {monthlySources} from '../../views/innovation.mjs';\nimport {beginPoints as beginDesktopPoints,spendPoints} from '../../views/research-points.mjs';\nimport {licences} from '../../views/licences.mjs';",[
    ['const before = snapshotCosts(world, tables, date.year);','const before = yield* researchCosts(ctx);'],
    ['snapshotCosts(world, tables, date.year, before);','yield* researchCosts(ctx,before);'],
    ['const credit = beginPoints(world, date);','const credit = yield* beginDesktopPoints(ctx);'],
    [/processOrders\(ctx\);[^\n]*\n\s*payRoyalties\(ctx, w\);/,'yield* licences(ctx,w,learn);'],
    ['for (let n = 0; n < nN; n++) spend(ctx, n, credit);','yield* spendPoints(ctx,credit);'],
    [/refreshLiteracy\(world, tables\);[^\n]*\n\s*computeSources\(world, tables\);\s*updateExperience\(world, tables\);/,
      'yield* experience(ctx,()=>monthlySources(ctx));']
  ]);
  await adapt('stages/research','runResearch',
    "import {desktopMonthly} from '../research/research.js';",[
    [/monthly\(ctx\);/g,'yield* desktopMonthly(ctx);']
  ]);
  await adapt('stages/politics','runPolitics',
    "import {approvalNative} from '../../views/approval.mjs';\nimport {cloutNative} from '../../views/clout.mjs';\nimport {rankInputs,applyRanks} from '../../views/power-ranks.mjs';\nimport {breadFlagsNative,unrestNative} from '../../views/bread.mjs';",[
    ['computeClout(ctx, pin);','yield* cloutNative(ctx,pin);'],
    ['edges(ctx, pin);','edges(ctx, pin); const moods=yield* approvalNative(ctx,pin);'],
    ['computeApproval(ctx, pin, n);',''],
    ['for (const g of updateMoods(ctx, n))','for (const g of moods(n))'],
    ['const bread = breadFlags(world, tables, pin);','const bread = yield* breadFlagsNative(ctx,pin);'],
    [/for \(let s=0;s<world\.dims\.nStates;s\+\+\) P\.policeRelief\[s\][\s\S]*?P\.stateTaxMult\[s\] \*= P\.turmoilTax\[s\];/,
      'yield* unrestNative(ctx,pin);'],
    ['updateRanks(ctx.world, ctx.tables);',"applyRanks(ctx,yield {phase:'powerRanks',packet:rankInputs(ctx)});"]
  ]);
}
