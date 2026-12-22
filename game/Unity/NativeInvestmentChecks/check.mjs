import {readFile,writeFile,mkdtemp,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {decodeValue,encodeValue} from '../../saves/codec.js';
import {ownerPlan} from '../../core/finance/buildAudit.js';
import {restoreRng} from '../../core/rng.js';
import {notePoolIn} from '../../core/ai/gaps.js';
// Historical JS ranks projects at the cheapest loan rate before drawing
// variation. Disabling bank room alone leaves that ranking and the funding
// shortfall in place. Adapt only the two policy inputs in a check-local copy.
// Keep the JS candidate scan, RNG, priority, staffing, audit and settlement.
async function poolOracle() {
    const url=new URL('../../core/finance/investment.js',import.meta.url);
    const source=await readFile(url,'utf8');
    const rate='const rate = cheapestRate(ctx, n);';
    assert.equal(source.split(rate).length,2,'expected one candidate rate');
    const quote=source.indexOf('export function privateQuote(');
    const start=source.indexOf('  let equity = Math.min(cost, available), loan = cost - equity;',quote);
    const end=source.indexOf('  c.funding =',start);
    assert.ok(quote>=0 && start>quote && end>start,'reference funding block changed');
    const funding=`
  if (!c.whole && available >= mn * u.cost && available < cost) {
    size = available / u.cost;
    cost = available;
  }
  const equity = Math.min(cost, available), missing = cost > available, loan = 0, lender = null;
`;
    const adapted=(source.slice(0,start)+funding+source.slice(end))
        .replace(rate,'const rate = 0;')
        .replace(/from (['"])(\.\.?\/[^'"]+)\1/g,(_,q,path)=>'from '+JSON.stringify(new URL(path,url).href));
    return import('data:text/javascript;base64,'+Buffer.from(adapted).toString('base64'));
}
const {recordProfits,updatePipeline,compactSites,projectCost,privateQuote,planDays,hostRate}=await poolOracle();
const dir=resolve(process.argv[2]);
const parent=join(tmpdir(),process.env.CODEX_THREAD_ID??'ledger-parity');
await mkdir(parent,{recursive:true});
const scratch=await mkdtemp(join(parent,'invest-'));
const input=join(scratch,'in.json'), output=join(scratch,'out.json');
const project=import.meta.dirname;
execFileSync('dotnet',['build',project,'-c','Release'],{stdio:'inherit'});
try {
 for(const map of ['aurelith']) {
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
        const quotes=structuredClone(offers).map(({budget,c})=>privateQuote(ctx,0,c,budget));
        assert.equal(got[week].quotes[0].why,'owners_cash');
        assert.equal(got[week].quotes[1].size,10/12);
        assert.equal(got[week].quotes[2].equity,12);
        const expected={quotes,invest:world.invest,ring:world.banks.profitRing,sites:world.sites,loans:world.credit.loans,prices};
        for(const [key,x] of Object.entries(expected)) assert.deepStrictEqual(got[week][key],x,map+' '+week+' '+key);
    }
    const rng=restoreRng(opening.rng), reasons=[];
    const ctx={world,tables,date:{monthEnd:true,month:0,year:1836,week:3,weekOfMonth:3},scratch:{},rng,reason:r=>reasons.push({week:world.week,...r})};
    const priorSites=world.sites.length;
    const openingPools=world.nations.ownersCash.slice();
    const labels=[...planDays(ctx)];
    const poolDebits=new Float64Array(world.dims.nNations);
    const started=got[4].sites.slice(priorSites);
    for(const site of started){
        poolDebits[site.owner]+=site.cost/hostRate(world,site.owner,site.nation);
        assert.equal(site.loanId,-1);
        assert.equal(site.credit,0);
        assert.ok(Math.abs(site.cash-site.cost)<=1e-8*Math.max(1,site.cost));
    }
    assert.deepStrictEqual(got[4].loans,got[3].loans);
    assert.deepStrictEqual(got[4].sites.slice(0,priorSites),got[3].sites);
    for(let i=0;i<poolDebits.length;i++)
        assert.ok(Math.abs(openingPools[i]-got[4].owners[i]-poolDebits[i])<=1e-8*Math.max(1,poolDebits[i]),'owner debit '+i);
    assert.deepStrictEqual(got[4].labels,labels);
    const plan=got[4].ownerPlan;
    const key=row=>JSON.stringify([row.state,row.type,row.leg]);
    const reference=ownerPlan(world,0);
    const bySite=new Map(reference.ranking.map(row=>[key(row),row]));
    assert.deepStrictEqual(plan.ranking.map(key).sort(),reference.ranking.map(key).sort());
    assert.deepStrictEqual(plan.excluded,JSON.parse(JSON.stringify(reference.excluded)));
    let previous=Infinity;
    for(const row of plan.ranking){
        const baseline=bySite.get(key(row)), p=row.priority, f=row.funding;
        for(const field of ['cost','T','goods'])assert.deepStrictEqual(row[field],baseline[field],key(row)+' '+field);
        if(row.prior==null && baseline.prior==null){
            assert.equal(row.exp,baseline.exp,key(row)+' earnings forecast');
            if(p)for(const field of ['earnings','output','price','industry','shortage','divisor'])
                assert.equal(p[field],baseline.priority[field],key(row)+' '+field);
        }
        assert.equal(row.hurdle,0);
        assert.equal(row.ret,row.exp/row.cost);
        assert.equal(f.loan,0);
        assert.equal(f.rate,null);
        assert.ok(f.equity<=f.available);
        if(row.selected){
            assert.equal(f.missing,false);
            assert.ok(Math.abs(f.equity-f.size*row.cost)<=1e-8*Math.max(1,f.equity));
        }
        if(p){
            assert.ok(p.variation>=.8*.9925 && p.variation<=1.2*1.0075);
            const score=Math.max(0,1000+p.earnings+p.output+p.price+p.industry)*p.shortage/p.divisor*p.variation;
            assert.equal(p.score,score);
        }
        const score=p?.score??row.ret;
        assert.ok(score<=previous,'out-of-order bid '+key(row));
        previous=row.selected?Infinity:score; // starts reprice the remaining queue
    }
    assert.equal(plan.ranking.filter(row=>row.selected).length,started.filter(site=>site.owner===0).length);
    console.log(map,'pool-only planning checked',plan.ranking.length,'ranked bids and',started.length,'starts');
    if(process.argv.includes('--funding-only'))continue;
    const expected={ownerPlan:JSON.parse(JSON.stringify(ownerPlan(world,0))),labels,rng:rng.getState(),reasons,sites:world.sites,invest:world.invest,loans:world.credit.loans,owners:world.nations.ownersCash};
    for(const [key,x] of Object.entries(expected)) assert.deepStrictEqual(got[4][key],x);
    console.log(map,'4 investment snapshots and',reasons.length,'owner decisions matched');
 }
} finally {await rm(scratch,{recursive:true,force:true});}
