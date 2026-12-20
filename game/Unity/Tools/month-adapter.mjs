import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Preserve synchronous entry points used by setup and preview code. The
// campaign uses generator variants at the same points in each stage.
export async function monthAdapters(runtime) {
  async function adapt(file,name,imports,edits,params='ctx') {
    const path=join(runtime,'core',file+'.js');
    const src=await readFile(path,'utf8');
    const signature='export function'+(name==='planDays'?'*':'')+' '+name+'('+params+') {';
    const start=src.indexOf(signature), end=src.indexOf('\n}',start);
    if(start<0 || end<start) throw Error('Missing monthly entry '+name);
    let body=src.slice(start,end+2).replace(signature,'export function* desktop'+name[0].toUpperCase()+name.slice(1)+'('+params+') {');
    for(const [before,after] of edits) {
      const updated=body.replace(before,after);
      if(updated===body) throw Error('Missing '+name+' step '+before);
      body=updated;
    }
    await writeFile(path,src+'\n'+imports+'\n'+body+'\n');
  }
  await adapt('finance/investment','candidates',[
    "import {hostCapacity} from '../../views/host-capacity.mjs';",
    "import {siteCapacity} from '../../views/site-capacity.mjs';",
    "import {placementLimits} from '../../views/placement-limits.mjs';",
    "import {rankCandidates} from '../../views/owner-planning.mjs';"
  ].join('\n'),[
    [/const offset = new Int32Array\(nS\);[\s\S]*?(?=const openM = scan\?\.open)/,
      'const {offset,capST,allST,mothST,liveIdx,local,natRing,natCap}=yield* hostCapacity(ctx,h,nT,R,scan);\n  '],
    ['sitesNow(ctx, nT, h, local)','yield* siteCapacity(ctx,nT,h,local)'],
    [/const employ = employNow\(ctx, local\);\s*const used = countLimits\(local.buildings, local.sites\);/,
      'const {employ,used}=yield* placementLimits(ctx,local);'],
    ['out.sort((a, b) => b.perUnit.ret - a.perUnit.ret);','yield* rankCandidates(out);']
  ],'ctx, n, h = n, audit = null, privateRank = false, only = null, scan = null');
  await adapt('finance/investment','planDays',
    "export {foreignOk,methodsOf,ownersRetool,marginWeek};\nimport {reopenLevels} from '../../views/reopen-levels.mjs';\nimport {switchFunding} from '../../views/switch-funding.mjs';\nimport {nativeSwitchCandidates} from '../../views/switch-candidates.mjs';\nimport {quoteOwner} from '../../views/private-quotes.mjs';\nimport {rankOwners} from '../../views/owner-planning.mjs';",[
    ['const cands = candidates(ctx, n, n,','const cands = yield* desktopCandidates(ctx, n, n,'],
    ['for (const c of candidates(ctx, n, h, audit, true, null, scan))','for (const c of yield* desktopCandidates(ctx,n,h,audit,true,null,scan))'],
    ['if (moth) reopen(ctx, n, cands);','if (moth) yield* reopenLevels(ctx,n,cands);'],
    ['const sw = switchCandidates(ctx, n,','const sw = yield* nativeSwitchCandidates(ctx, n,'],
    ['const outcome = fundSwitch(ctx, n, it, {','const outcome = yield* switchFunding(ctx,n,it,cheapestRate,{queue,'],
    [/const rng = ctx\.rng\?\.stream\('private-investment'\)[\s\S]*?queue\.sort\(rank\);/,
     "const rng=ctx.rng?.stream('private-investment');\n    const queue=cands.map(c=>({c,ret:c.perUnit.ret}));\n    for(const change of sw)queue.push({...change,score:Infinity});\n    yield* rankOwners(queue,rng);"],
    ['x.score = (x.c.priority?.score ?? x.ret) * x.variation;',''],
    ['queue.sort(rank);','yield* rankOwners(queue);'],
    ['let skipped = 0;', 'const quotes=new Map(); let skipped=0;'],
    ['if (it.sw) {','if (it.sw) { quotes.clear();'],
    ['privateQuote(ctx, n, c, budget, roomLeft, reserved, banksByHost);',
     'yield* quoteOwner(ctx,n,c,budget,roomLeft,reserved,banksByHost,quotes,queue,promised,peasantsUsed);'],
    ['budget -= equity / k;', 'quotes.clear(); budget -= equity / k;'],
    [/yield '(early investment|investment)';/g,"yield {phase:'day',label:'$1'};"]
  ]);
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
    "import {lawEffects} from '../../views/law-effects.mjs';\nimport {defiance} from '../../views/defiance.mjs';\nimport {methodGates} from '../../views/method-gates.mjs';\nimport {governmentRefresh} from '../../views/government-refresh.mjs';\nimport {politicalEvents} from '../../views/political-events.mjs';\nimport {embassies} from '../../views/embassies.mjs';\nimport {impositions} from '../../views/impositions.mjs';\nimport {diplomaticMonth} from '../../views/diplomatic-month.mjs';\nimport {revolutions} from '../../views/revolutions.mjs';\nimport {politicalMovements} from '../../views/political-movements.mjs';\nimport {blocMonth} from '../../views/bloc-month.mjs';\nimport {campaigns,promises,payPolitics} from '../../views/law-campaigns.mjs';\nimport {groupLeaders} from '../../views/group-leaders.mjs';\nimport {politicalWindows} from '../../views/political-windows.mjs';\nimport {politicalHistory} from '../../views/political-history.mjs';\nimport {demandsNative} from '../../views/demands.mjs';\nimport {politicalEffects} from '../../views/political-effects.mjs';\nimport {approvalNative} from '../../views/approval.mjs';\nimport {cloutNative} from '../../views/clout.mjs';\nimport {rankInputs,applyRanks} from '../../views/power-ranks.mjs';\nimport {breadFlagsNative,unrestNative} from '../../views/bread.mjs';",[
    ['if (!P.lawPM) { for (let n = 0; n < nN; n++) lawMethods(ctx, n); P.lawPM = 1; }','yield* methodGates(ctx);'],
    ['principleMethods(ctx);',''],
    ['for (let n=0;n<nN;n++) refreshGovernment(world,tables,n);','yield* governmentRefresh(ctx);'],
    [/applyFx\(world, P\);/g,'yield* lawEffects(world,P);'],
    ['defiant(ctx, pin, n, g);','yield* defiance(ctx,pin,n,g);'],
    ['diploMonthEnd(ctx, w);','yield* diplomaticMonth(ctx,w,embassies);'],
    ['blocsMonthEnd(ctx, w);','yield* blocMonth(ctx,w);'],
    ['runMovements(ctx, pin);','yield* politicalMovements(ctx,pin);'],
    ['for (let n = 0; n < nN; n++) updateRevolution(ctx, pin, n);','yield* revolutions(ctx);'],
    ['payQueue(ctx, pin, w);','yield* payPolitics(ctx,pin,w);'],
    ['runEvents(ctx, pin, bread);','yield* politicalEvents(ctx,pin,bread);'],
    ['runCampaigns(ctx, pin, w);','yield* campaigns(ctx,pin,w);'],
    ['runImpositions(ctx);','yield* impositions(ctx);'],
    ['checkPromises(world);','yield* promises(world);'],
    ['computeClout(ctx, pin);','yield* cloutNative(ctx,pin);'],
    ['for (let n = 0; n < nN; n++) drawLeaders(ctx, pin, n, true);','yield* groupLeaders(ctx,pin,true);'],
    ['yearly(ctx,pin);','yield* politicalHistory(ctx,pin); yield* groupLeaders(ctx,pin,false);'],
    ['pushRings(ctx, pin, w);','yield* politicalHistory(ctx,pin,w);'],
    ['edges(ctx, pin);','yield* politicalWindows(ctx,pin); const moods=yield* approvalNative(ctx,pin); const demandFor=yield* demandsNative(ctx,pin);'],
    ['computeApproval(ctx, pin, n);',''],
    ['moodOutputs(ctx, pin, n);',''],
    ['topDemands(ctx, people, pin, n);','demandFor(n);'],
    ['for (let n = 0; n < nN; n++) temperament(ctx, n);','yield* politicalEffects(ctx,pin);'],
    ['for (const g of updateMoods(ctx, n))','for (const g of moods(n))'],
    ['const bread = breadFlags(world, tables, pin);','const bread = yield* breadFlagsNative(ctx,pin);'],
    [/for \(let s=0;s<world\.dims\.nStates;s\+\+\) P\.policeRelief\[s\][\s\S]*?P\.stateTaxMult\[s\] \*= P\.turmoilTax\[s\];/,
      'yield* unrestNative(ctx,pin);'],
    ['updateRanks(ctx.world, ctx.tables);',"applyRanks(ctx,yield {phase:'powerRanks',packet:rankInputs(ctx)});"]
  ]);
}
