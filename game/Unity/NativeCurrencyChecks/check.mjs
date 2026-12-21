import {execFileSync} from 'node:child_process';
import {deepStrictEqual} from 'node:assert';
import {fileURLToPath} from 'node:url';
import {loadTables} from '../../data/load.js';
import {createSim} from '../../core/tick.js';
import {dateOf} from '../../core/state.js';
import {makeEnvelope} from '../../saves/envelope.js';
import {decodeValue} from '../../saves/codec.js';
import * as currency from '../../core/finance/currency.js';
import * as central from '../../core/finance/centralbank.js';
import * as bonds from '../../core/finance/bonds.js';

const root=fileURLToPath(new URL('.',import.meta.url));
const exe=process.argv[2]??root+'bin/Release/net8.0/NativeCurrencyChecks.dll';
if(!process.argv[2]) execFileSync('dotnet',['build','-c','Release'],{cwd:root,stdio:'inherit'});
let count=0;
for(const map of ['test5','mid12','aurelith']) {
  const loaded=await loadTables((map==='aurelith'?['data/tables','data/aurelith']:['maps/testmodel','maps/'+map]).map(id=>new URL('../../'+id+'/',import.meta.url)));
  const {tables}=loaded;
  const data=Object.fromEntries(Object.entries(tables).map(([table,t])=>[table,{
    table,rows:t.rows,index:Object.fromEntries(t.index),schemaVersion:t.schemaVersion??1
  }]));
  for(const [action,week] of [['week',0],['week',3],['week',13],['week',7],['ship',0],['borrow',0]]) {
    const sim=createSim({...loaded,seed:'currency-test'}),w=sim.world;
    w.week=week;
    if(week===3) { w.nations.treasury[0]=-100; w.nations.standard[0]=3; }
    if(week===7) { w.nations.treasury[0]=-1e8; w.nations.unpaid[0]=1; }
    if(week===13) { w.banks.gold.fill(0); w.continent.bullion.owed.fill(1); }
    if(map==='mid12' && week===3) {
      w.nations.par[1]*=1.25;
      for(const [bank,bId,principal,arrears] of [[0,2,4,.5],[2,0,0,0],[1,0,2,0]])
        w.credit.loans.push({id:w.credit.nextId++,bank,bId,bType:8,cur:1,kind:'interbank',
          principal,arrears,rate:.05,start:week,weekly:0,missedMonths:0,foreign:true});
      w.credit.bonds.push({id:100,issuer:1,holder:0,holderType:'foreign',face:5,rate:.04,start:week,term:0});
    }
    if(action==='ship') { w.continent.overseas??={purse:Float64Array.from([120,180])}; w.banks.gold.fill(1); w.banks.silver.fill(1); }
    const input=JSON.stringify({save:makeEnvelope(sim,{}),tables:data,action})+'\n';
    const actual=JSON.parse(execFileSync('dotnet',[exe],{input,maxBuffer:128*1024*1024}));
    const reasons=[];
    const ctx={world:w,tables,date:dateOf(week,w.startYear),reason:r=>reasons.push({week,...r}),alert:a=>w.alerts.push({week,...a})};
    if(action==='week') { currency.weekly(ctx); central.weekly(ctx); bonds.weekly(ctx); }
    if(action==='ship') { currency.shipMetal(ctx,0,1,100); currency.shipMetal(ctx,1,-1,120); currency.shipMetal(ctx,-1,0,20); }
    if(action==='borrow') {
      bonds.issue(ctx,0,{face:750,kind:'20y',purpose:'gold'});
      bonds.redeemEarly(ctx,0,10); currency.mintMoney(ctx,0,55,4,0); bonds.defaultOn(ctx,0,'partial');
    }
    deepStrictEqual(actual.reasons,reasons);
    const expected=JSON.parse(JSON.stringify(makeEnvelope(sim,{}))).state;
    for(const k of new Set([...Object.keys(expected),...Object.keys(actual.state)])) {
      try { deepStrictEqual(decodeValue(actual.state[k]),decodeValue(expected[k])); }
      catch(e){ console.error(map,action,week,k); throw e; }
    }
    count++;
  }
}
console.log(count+' native currency and bond worlds matched browser balances, reasons and alerts');
