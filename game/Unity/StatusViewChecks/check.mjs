import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {decodeValue,encodeValue} from '../../saves/codec.js';


const root=resolve(process.argv[2]);
const json=name=>JSON.parse(readFileSync(join(root,name)));
const load=name=>import(pathToFileURL(join(root,'Runtime/views',name+'.mjs')));
const {statusUI}=await load('status-ui');
const {hudDetails}=await load('hud-details');
const {recordWork}=await load('construction');
const {interfaceView}=await load('interface');
execFileSync('dotnet',['build',import.meta.dirname,'-c','Release'],{stdio:'inherit'});
const dll=join(import.meta.dirname,'bin/Release/net8.0/StatusViewChecks.dll');
for (const {id} of json('catalog.json')) {
  if(process.argv.length>3 && !process.argv.slice(3).includes(id)) continue;
  const tables=json(id+'.runtime.json');
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const world=decodeValue(JSON.parse(gunzipSync(readFileSync(join(root,id+'.opening.gz')))).state);
  const sim={world,tables};
  for (const changed of ['test5','aurelith'].includes(id)?[false,true]:[false]) {
  const fields={};
  if (changed && id==='aurelith') {
    fields['politics.campaign']=world.politics.campaign.map((c,n)=>n>0?c:{lg:0,target:1,phase:1,setbacks:0,conceded:[],patron:[],stalled:0,next:null,mods:[]});
    world.politics.campaign=fields['politics.campaign'];
  } else if (changed) {
    const count=world.dims.nNations, nS=world.dims.nStates, nG=world.dims.nGoods;
    const history=new Int32Array(count*5).fill(-1);
    history[0]=0; history[5]=0;
    Object.assign(fields,{week:26,
      'nations.wkQ':history,'nations.gdpQ':new Float64Array(count*5).fill(125),
      'nations.pxQ':new Float64Array(count*5).fill(1.25),
      'nations.outputYear':Float64Array.of(210,100),'markets.demand':new Float64Array(nS*nG).fill(1),
      'verdict.standing':Float64Array.of(5.5,4.5),'verdict.rank':Int8Array.of(-126,1),
      'households.fE':new Float64Array(world.households.heads.length).fill(.05),
      'fiscal.worksPaused':Uint8Array.of(1,0),'fiscal.queue':[],
      sites:[]});
    for(const [key,value] of Object.entries(fields)) {
      const path=key.split('.'), name=path.pop();
      path.reduce((obj,k)=>obj[k]??={},world)[name]=value;
    }
  }
  const input=JSON.stringify(encodeValue(fields));
  const results=JSON.parse(execFileSync('dotnet',[dll,root,id],{input,maxBuffer:32*1024*1024}));
  assert.equal(results.length,world.dims.nNations);
  recordWork(sim);
  for (let n=0;n<results.length;n++) {
    const outliner=hudDetails(sim,n);
    const routes=Object.fromEntries(['watch','olmarket','olgoods'].map(route=>[route,interfaceView(sim,n,route+'|')]));
    const expected={statusUI:statusUI(sim,n),watch:interfaceView(sim,n,'watch'),outliner,routes};
    assert.deepStrictEqual(results[n],JSON.parse(JSON.stringify(expected)));
  }
  console.log(id,changed?'changed':'opening',results.length,'native status, watch and project lists matched');
}
}
