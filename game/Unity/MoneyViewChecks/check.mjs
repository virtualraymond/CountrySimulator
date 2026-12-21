import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { encodeValue, decodeValue } from '../../saves/codec.js';
import { explain } from '../../worker/explain/index.js';
import { TAX_IDS, LINE_IDS } from '../../core/fiscal/consts.js';
import '../../core/stages/politics.js';

const dir=process.argv[2];
for(const map of ['aurelith']) {
  const save=JSON.parse(gunzipSync(readFileSync(join(dir,map+'.opening.gz'))));
  const world=decodeValue(save.state);
  const tables=JSON.parse(readFileSync(join(dir,map+'.runtime.json')));
  for(const table of Object.values(tables))table.index=new Map(table.rows.map((r,i)=>[r.id,i]));
  const ids=[];
  for(const {id} of tables.nations.rows.slice(0,3)) {
    for(const kind of ['gdp','bond','debt','conf','phase','health','gold','pool','balance','revenue','outgo','taxrate','spend','works','mint','cashband']) {
      if(kind==='cashband'&&!world.ai)continue;
      if(kind==='taxrate'||kind==='spend'){
        for(const line of kind==='taxrate'?TAX_IDS:LINE_IDS)ids.push(kind+':'+id+':'+line);
      } else ids.push(kind+':'+id);
    }
    ids.push('coming:'+id+':0');
    for(const card of ['fail','bailout','lend','suspend_gold'])ids.push('crisis:'+id+':'+card);
  }
  ids.push('coming:0:0');
  world.sites.push({id:843120,state:0,nation:0,cash:0,purpose:'state',type:'farm'});
  ids.push('project:843120');
  world.banks.capital[0]=-world.banks.deposits[0];
  world.flows.taxWeek[0]=234;
  world.flows.spendWeek[0]=123;
  world.flows.spendWeek[LINE_IDS.indexOf('licences')]=35; // historical spending in a migrated save
  world.flows.treasuryOut[0]=150;
  (world.flows.mintWeek??=new Float64Array(world.dims.nNations))[0]=10;
  world.week=save.week=13;
  const N=world.nations,len=world.dims.nNations*5;
  N.wkQ=new Int32Array(len).fill(-1);N.wkQ[0]=0;
  N.gdpQ=new Float64Array(len);N.gdpQ[0]=100;
  N.pxQ=new Float64Array(len);N.pxQ[0]=1;
  N.outputYear[0]=120;
  const reasons=[
    {kind:'bank',act:'phase',actor:{id:0,type:'bank'},week:12,because:[{factor:'conf',value:40}]},
    {kind:'invest',act:'build',target:{id:'farm',type:'building'},where:{state:tables.states.rows[0].id},week:12,because:[{factor:'expected_return',value:.1}]},
    {kind:'ai',act:'band',actor:{id:tables.nations.rows[0].id,type:'nation'},target:{id:'in',type:'band'},week:12,amount:100}
  ];
  const hist={reasons:({kinds,actor,target})=>reasons.filter(r=>kinds.includes(r.kind)&&(!actor||r.actor?.id===actor.id)&&(!target||r.target?.id===target.id))};
  save.state=encodeValue(world);
  const result=JSON.parse(execFileSync('dotnet',[join(import.meta.dirname,'bin/Release/net8.0/MoneyViewChecks.dll'),dir,map],{
    input:JSON.stringify({save,ids,reasons})+'\n',encoding:'utf8',maxBuffer:8*1024*1024}));
  for(const id of ids) {
    const expected=JSON.parse(JSON.stringify(explain({sim:{world,tables},hist},id))
      .replaceAll('Patent licences bought from another nation (the seller books it as income): paid at once, ahead of the sliders.',
        'This payment was recorded before technology trading ended.')
      .replaceAll('Patent licences','Past patent payments'));
    assert.deepEqual(JSON.parse(JSON.stringify(result[id])),expected,map+' '+id);
  }
  console.log(map,ids.length,'explanations match');
}
