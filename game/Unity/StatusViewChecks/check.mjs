import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {decodeValue,encodeValue} from '../../saves/codec.js';
import {isStateSite} from '../../core/fiscal/statebuild.js';

const root=resolve(process.argv[2]);
const json=name=>JSON.parse(readFileSync(join(root,name)));
const load=name=>import(pathToFileURL(join(root,'Runtime/views',name+'.mjs')));
const {statusUI}=await load('status-ui');
const {interfaceView}=await load('interface');
execFileSync('dotnet',['build',import.meta.dirname,'-c','Release'],{stdio:'inherit'});
const dll=join(import.meta.dirname,'bin/Release/net8.0/StatusViewChecks.dll');
for (const {id} of json('catalog.json')) {
  const tables=json(id+'.runtime.json');
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const world=decodeValue(JSON.parse(gunzipSync(readFileSync(join(root,id+'.opening.gz')))).state);
  const sim={world,tables};
  for (const changed of id==='test5'?[false,true]:[false]) {
  const fields={};
  if (changed) {
    const count=world.dims.nNations, nS=world.dims.nStates, nG=world.dims.nGoods;
    const history=new Int32Array(count*5).fill(-1);
    history[0]=0; history[5]=0;
    Object.assign(fields,{week:26,
      'nations.wkQ':history,'nations.gdpQ':new Float64Array(count*5).fill(125),
      'nations.pxQ':new Float64Array(count*5).fill(1.25),
      'nations.outputYear':Float64Array.of(210,100),'markets.demand':new Float64Array(nS*nG).fill(1),
      'verdict.standing':Float64Array.of(5.5,4.5),'verdict.rank':Int8Array.of(-126,1),
      'households.fE':new Float64Array(world.households.heads.length).fill(.05),
      'fiscal.worksPaused':Uint8Array.of(1,0),'fiscal.queue':[{nation:0}],
      sites:[{state:0,ownerType:4,purpose:'state',type:'test',crewWeeks:4,workDone:2},{state:0,done:true}]});
    for(const [key,value] of Object.entries(fields)) {
      const path=key.split('.'), name=path.pop();
      path.reduce((obj,k)=>obj[k]??={},world)[name]=value;
    }
  }
  const input=JSON.stringify(encodeValue(fields));
  const results=JSON.parse(execFileSync('dotnet',[dll,root,id],{input,maxBuffer:32*1024*1024}));
  assert.equal(results.length,world.dims.nNations);
  for (let n=0;n<results.length;n++) {
    const outliner={paused:!!world.fiscal?.worksPaused?.[n],projects:(world.sites??[])
      .filter(x=>!x.done&&!x.abandoned&&world.states.nation[x.state]===n)
      .map(x=>({type:x.type,state:tables.states.rows[x.state].name,public:isStateSite(x),work:x.crewWeeks>0?x.workDone/x.crewWeeks:0}))};
    const expected={statusUI:statusUI(sim,n),watch:interfaceView(sim,n,'watch'),outliner};
    assert.deepStrictEqual(results[n],JSON.parse(JSON.stringify(expected)));
  }
  console.log(id,changed?'changed':'opening',results.length,'native status, watch and project lists matched');
}
}
