import {nativeParameters,orderedValue} from '../Tools/native-data.mjs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {decodeValue,encodeValue} from '../../saves/codec.js';
import {nextSwitchWeek,reopen,switchCandidates,upgradeOnUnlock} from '../../core/finance/investment.js';
import {privatize,isInfra} from '../../core/fiscal/statebuild.js';

const dir=resolve(process.argv[2]),cwd=import.meta.dirname;
const map=resolve(dir,'aurelith');
const tables=JSON.parse(readFileSync(map+'.runtime.json'));
for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const save=JSON.parse(gunzipSync(readFileSync(map+'.opening.gz')));
const w=decodeValue(save.state);
save.week=w.week=19;
const buildings=w.buildings.filter(b=>w.states.nation[b.state]===0&&!b.plot&&!b.closed&&b.capacity>0&&!isInfra(tables,b.type));
for(const [i,b] of buildings.entries()){
  b.ownerNation=0;b.ownerType=3;
  if(i<4){
    b.ownerType=4;b.saleNation=0;b.revE=100-i;b.costE=5;
    b.levels=3;b.loanIds=i===0?[983221]:[];b.shares=[];
  }
  if(i===4){b.moth=.1;b.hold=false}
  if(i%5===0)b.methodWeek=16;
  if(i%9===0)b.playerMethod=true;
}
w.nations.ownersCash[0]=1e9;w.nations.econ[0]=1;
w.nations.tech.fill(1);
w.lawFx.privateInvest[0]=1;w.lawFx.privatize[0]=0;
save.state=encodeValue(w);
execFileSync('dotnet',['build','-c','Release'],{cwd,stdio:'inherit'});
const received=JSON.parse(execFileSync('dotnet',['bin/Release/net8.0/NativeSwitchChecks.dll',map+'.runtime.json',map+'.json',save.tablesHash],
    {cwd,input:JSON.stringify(nativeParameters(tables),orderedValue)+'\n'+JSON.stringify(save)+'\n',encoding:'utf8',maxBuffer:64*1024*1024}));
const reasons=[];
const ctx={world:w,tables,scratch:{},reason(rec){reasons.push({week:w.week,...rec})}};
const locks=w.buildings.map(nextSwitchWeek);
assert.deepEqual(received.locks,locks);
privatize(ctx,0);
assert.deepEqual(received.pool,w.nations.ownersCash[0]);
assert.deepEqual(received.treasury,w.nations.treasury[0]);
const switches=switchCandidates(ctx,0,0);
assert.deepEqual(received.switches,switches.map(x=>({...x,ret:'Infinity',alt:{id:x.alt.id}})));
if(switches.length)upgradeOnUnlock(ctx,0,switches[0].b,[switches[0].alt.id]);
reopen(ctx,0,[]);
assert.deepEqual(received.reasons,reasons);
const actual=decodeValue(received.buildings);
for(const [i,b] of w.buildings.entries())assert.deepEqual(actual[i],b,'building '+i);
console.log(locks.length,'locks',switches.length,'switch candidates',reasons.length,'ordered reasons and ownership matched');
