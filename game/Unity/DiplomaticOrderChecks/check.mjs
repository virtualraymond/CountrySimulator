import '../../core/stages/politics.js';
import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
import { execFileSync,spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { COMMANDS } from '../../core/politics/commands.js';
import { DIPLO } from '../../core/politics/consts.js';
import { initDiplo } from '../../core/politics/diplomacy.js';
import { initCards } from '../../core/events/cards.js';

const source=readFileSync(new URL('../Tools/views/diplomatic-orders.mjs',import.meta.url),'utf8')
  .replaceAll("from '../core/","from '"+new URL('../../core/',import.meta.url).href);
const {diplomaticOrders}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const cwd=import.meta.dirname;
const dir=resolve(process.argv[2]??resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
let count=0,success=0;
const refusals=new Set(),effects=new Set(),accepted=new Set();
for (const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const w=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  const proc=spawn('dotnet',['bin/Release/net8.0/DiplomaticOrderChecks.dll',dir,id],{cwd,stdio:['pipe','pipe','inherit']});
  const closed=once(proc,'close'),reader=createInterface({input:proc.stdout})[Symbol.asyncIterator]();
  const N=w.dims.nNations,G=w.dims.nGoods;
  const [a,b]=tables.nations.rows.map((r,i)=>i).filter(i=>tables.nations.rows[i].playable!==false);
  const nation=tables.nations.rows[a].id,to=tables.nations.rows[b].id,i=a*N+b,j=b*N+a;
  const unclaimed=tables.nations.rows.find(r=>r.playable===false || r.id==='unclaimed');
  async function test(kind,args,opts={}) {
    const cmd={kind,args,nation:opts.nation??nation};
    const {rel=25,back=rel,agree=0,ally=0,reverse=0,goodwill=0,player=-1,week=75,level=1}=opts;
    function context() {
      const world={...w,week,setup:{...w.setup,player},politics:opts.noPolitics?null:w.politics,nations:{...w.nations},events:{}};
      for(const key of ['tariffLevel','tariffImp','tariffImpWk','tech'])
        if(w.nations[key]) world.nations[key]=w.nations[key].slice();
      world.nations.tariffLevel[a]=level;
      world.nations.tech?.fill(opts.known?1:0);
      world.nations.tariffImp.fill(1);
      world.nations.tariffImpWk.fill(opts.lock?week-5:-1000000);
      initDiplo(world,tables);
      initCards(world);
      const d=world.diplo,events=[];
      d.rel[i]=rel;d.rel[j]=back;d.agree[i]=d.agree[j]=agree;
      d.ally[i]=ally;d.ally[j]=reverse;
      d.goodwill[i]=goodwill*.75;d.goodwill[j]=goodwill*.25;
      if(opts.embassy)d.embassy[i]=1;
      if(opts.limit!=null) for(let k=0;k<N;k++) if(k!==a&&k!==b)d.agree[opts.limit*N+k]=1;
      if(opts.war) d.wars.push({a:b,b:a,rounds:1});
      d.wars.push({a:2,b:3,rounds:1});
      d.warPts=[{importer:a,exporter:b,good:1},{importer:b,exporter:a,good:2},{importer:b,exporter:3,good:1}];
      const year={[i*G+1]:12,[i*G+2]:12,[j*G+2]:45};
      world.trade={book:{year},overrides:opts.embargo?[{nation:to,target:nation,kind:'embargo',until:week+opts.embargo}]:[]};
      const record=event=>events.push({event,agreements:[d.agree[i],d.agree[j],d.ally[i],d.ally[j]],
        embassy:d.embassy[i],cards:world.events.cards.length,memory:d.memory.length,wars:d.wars.length,round:d.wars[0]?.rounds});
      return {world,tables,events,alert:record,reason:record};
    }
    const actual=context(),expected=context();
    COMMANDS[kind](expected,cmd);
    const driver=diplomaticOrders(actual,cmd),first=driver.next();
    assert.equal(first.value.phase,'diplomaticOrders');
    proc.stdin.write(JSON.stringify(first.value.packet)+'\n');
    const line=await reader.next();
    assert(!line.done);
    assert.ok(driver.next(JSON.parse(line.value)).done);
    assert.deepStrictEqual(actual.events,expected.events);
    for (const key of ['nations','diplo','events','trade']) assert.deepStrictEqual(actual.world[key],expected.world[key]);
    if(expected.events[0]?.event.code) refusals.add(expected.events[0].event.code);
    else {success++;accepted.add(kind);}
    for(const {event} of expected.events) if(event.act) effects.add(event.act);
    count++;
  }
  try {
    for(const kind of ['proposeAgreement','improveRelations','recallEmbassy','cancelAgreement','retaliate','truce']) {
      await test(kind,{to,with:to},{nation:1});
      await test(kind,{to,with:to},{noPolitics:true});
      await test(kind,undefined);
      await test(kind,{to:nation,with:nation});
    }
    for(const kind of ['treaty','pact','guarantee','alliance','bad']) {
      const rel=DIPLO.THRESH[kind]??90;
      for(const options of [{},{player:b},{rel:rel-.01},{back:-99},{ally:2},{ally:1},{agree:1},
        {agree:2},{limit:a},{limit:b},{limit:b,known:true}]) await test('proposeAgreement',{kind,to},{rel,...options});
      for(const options of [{},{agree:1},{agree:2},{ally:2},{ally:1},{reverse:1},{reverse:1,ally:1}])
        await test('cancelAgreement',{kind,to},options);
    }
    for(const options of [{},{embassy:true},{rel:50},{rel:49.99},{goodwill:50},{war:true},{embargo:1},{embargo:-1}])
      await test('improveRelations',{to},options);
    if(unclaimed) await test('improveRelations',{to:unclaimed.id});
    for(const options of [{},{embassy:true},{embassy:true,player:a,goodwill:17}]) await test('recallEmbassy',{to},options);
    for(const options of [{},{war:true},{war:true,rel:-40.1},{war:true,rel:-40},{war:true,player:b,rel:-100}])
      await test('truce',{with:to},options);
    for(const good of [null,'bad',tables.goods.rows[1].id,tables.goods.rows[2].id])
      for(const options of [{},{war:true},{war:true,level:0},{war:true,lock:true}]) await test('retaliate',{with:to,good},options);
  } finally {
    proc.stdin.end();
    await closed;
  }
}
assert.equal(accepted.size,6);
assert.ok(effects.has('war_round') && effects.has('sign') && effects.has('refuse'));
console.log({count,success,refusals:[...refusals],effects:[...effects]});
