import {readFile,writeFile,mkdtemp,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {decodeValue,encodeValue} from '../../saves/codec.js';
import {recordProfits,updatePipeline,compactSites,projectCost,privateQuote,planDays} from '../../core/finance/investment.js';
import {ownerPlan} from '../../core/finance/buildAudit.js';
import {restoreRng} from '../../core/rng.js';
import {notePoolIn} from '../../core/ai/gaps.js';
const dir=resolve(process.argv[2]);
const parent=join(tmpdir(),process.env.CODEX_THREAD_ID??'ledger-parity');
await mkdir(parent,{recursive:true});
const scratch=await mkdtemp(join(parent,'invest-'));
const input=join(scratch,'in.json'), output=join(scratch,'out.json');
const project=import.meta.dirname;
execFileSync('dotnet',['build',project,'-c','Release'],{stdio:'inherit'});
try {
 for(const map of ['test5','mid12','aurelith']) {
    const tables=JSON.parse(await readFile(join(dir,map+'.runtime.json')));
    for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
    const opening=JSON.parse(gunzipSync(await readFile(join(dir,map+'.opening.gz'))));
    opening.nation=tables.nations.rows[0].id;
    const world=decodeValue(opening.state);
    world.setup??={}; world.setup.player=0;
    const base=world.sites.length;
    for(const cash of [0,0,1e-8]) world.sites.push({id:world.sites.length,state:0,cash,done:true});
    world.credit.loans.push({bType:6,bId:base+1});
    world.flows.payoutBase[0]=10;
    for(const b of world.buildings) if(b.acct) Object.assign(b.acct,{profit:1.75,revenue:4,madeVal:6});
    opening.state=encodeValue(world);
    const offers=[.1,10,10000000].map((budget,i)=>({budget,c:{state:0,whole:i===2,scale:100,perUnit:{cost:12,exp:4,T:2},place:{own:{exp:3,ring:true},staff:{prof:0,free:85,perCap:2}}}}));
    await writeFile(input,JSON.stringify({...opening,offers}));
    execFileSync('dotnet',[join(project,'bin/Release/net8.0/NativeInvestmentChecks.dll'),dir,map,input,output],{stdio:'inherit'});
    const got=decodeValue(JSON.parse(await readFile(output),(_,v)=>v==='Infinity'?Infinity:v));
    for(let week=0;week<4;week++) {
        world.week=week;
        const ctx={world,tables,date:{monthEnd:week===3},scratch:{}};
        recordProfits(ctx); notePoolIn(world); updatePipeline(ctx); compactSites(ctx);
        const prices=tables.buildings.rows.map(r=>projectCost(ctx,r.id,0,1));
        const quotes=structuredClone(offers).map(({budget,c})=>privateQuote(ctx,0,c,budget)); const expected={quotes,invest:world.invest,ring:world.banks.profitRing,sites:world.sites,loans:world.credit.loans,prices};
        for(const [key,x] of Object.entries(expected)) assert.deepStrictEqual(got[week][key],x,map+' '+week+' '+key);
    }
    const rng=restoreRng(opening.rng), reasons=[];
    const ctx={world,tables,date:{monthEnd:true,month:0,year:1836,week:3,weekOfMonth:3},scratch:{},rng,reason:r=>reasons.push({week:world.week,...r})};
    const labels=[...planDays(ctx)];
    const expected={ownerPlan:JSON.parse(JSON.stringify(ownerPlan(world,0))),labels,rng:rng.getState(),reasons,sites:world.sites,invest:world.invest,loans:world.credit.loans,owners:world.nations.ownersCash};
    for(const [key,x] of Object.entries(expected)) assert.deepStrictEqual(got[4][key],x);
    console.log(map,'4 investment snapshots and',reasons.length,'owner decisions matched');
 }
} finally {await rm(scratch,{recursive:true,force:true});}
