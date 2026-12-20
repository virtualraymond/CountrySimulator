// Default to the first Aurelith month. Optional arguments select the week count and catalog map ID.
// Pass the generated content directory. All writes and the observation hook
// stay in a private copy, including when a shared runtime is being rebuilt.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { runWeek } from '../../core/tick.js';
import { openEnvelope, makeEnvelope } from '../../saves/envelope.js';
import { decodeTyped } from '../../saves/codec.js';

const network=process.argv.includes('--network'), reload=process.argv.includes('--reload');
const map=process.argv[4]??'aurelith';
assert.match(map,/^[a-z0-9_-]+$/);
const weeks=Number(process.argv[3]??4);
assert.ok(Number.isInteger(weeks)&&weeks>=1&&weeks<=52);
const source=resolve(process.argv[2]??resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const parent=join(tmpdir(),process.env.CODEX_THREAD_ID??'ledger-parity');
await mkdir(parent,{recursive:true});
const root=await mkdtemp(join(parent,'campaign-week-'));
const file=name=>join(root,name);
const json=async name=>JSON.parse(await readFile(file(name),'utf8'));
const save=(name,obj)=>writeFile(file(name),JSON.stringify(obj));
console.log('Campaign week scratch',root);
for(const name of ['catalog.json',map+'.runtime.json',map+'.json',map+'.opening.gz','Runtime'])
  await cp(join(source,name),file(name),{recursive:true});

const tables=await json(map+'.runtime.json');
for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const opening=JSON.parse(gunzipSync(await readFile(file(map+'.opening.gz'))));
const entry=(await json('catalog.json')).find(m=>m.id===map);
assert.equal(opening.tablesHash,entry.hash);
assert.equal(opening.week,0);
assert.equal(opening.state.alerts.length,0);
if(network) opening.state.trade.network=true;
// A neutral opening has no selected view. Leave its player, orders and RNG intact.
opening.nation??=tables.nations.rows.find(n=>n.playable!==false && n.id!=='unclaimed').id;
const {nation,gameVersion}=opening;
await save('campaign-opening.json',opening);
const {sim}=openEnvelope(opening,{tables,tablesHash:entry.hash});

// Save all unfiltered records before journal truncation and player filtering.
// These are otherwise transient and do not survive in the envelope.
const worker=file('Runtime/settlement.mjs');
const sourceText=await readFile(worker,'utf8');
const anchor='const {reasons,scratch} = part.value;';
assert.equal(sourceText.split(anchor).length,2,'Expected a unique settlement completion point');
await writeFile(worker,sourceText.replace(anchor,anchor+
  "\n    await writeFile(join(content,'campaign-events.json'),JSON.stringify({reasons,alerts:sim.world.alerts}));"));

const opts={cwd:import.meta.dirname,stdio:'inherit',windowsHide:true};
execFileSync('dotnet',['build','Parity.csproj','-c','Release','-o',file('bin'),
  '-p:IntermediateOutputPath='+file('obj')+'/'],opts);
execFileSync('dotnet',[file('bin/Parity.dll'),root,'campaign-week',String(weeks),...(reload?['reload']:[])],opts);
for(let week=1;week<=weeks;week++) {
  const actual=await json('campaign-native-'+week+'.json');
  const events=await json('events-'+week+'.json');
  const {reasons}=runWeek(sim);
  const alerts=sim.world.alerts.splice(0);
  const expected=makeEnvelope(sim,{nation,gameVersion});
  await save('campaign-browser.json',expected);
  await save('campaign-browser-events.json',{reasons,alerts});

  const errors=[];
  function compare(a,b,path) {
    if(isDeepStrictEqual(a,b)) return;
    if(errors.length>=30) return;
    if(a && b && typeof a==='object' && typeof b==='object') {
      if(a.$ta && a.$ta===b.$ta) {
        const x=decodeTyped(a),y=decodeTyped(b);
        for(let i=0;i<Math.max(x.length,y.length);i++) if(!Object.is(x[i],y[i])) {
          errors.push(path+'['+i+'] '+x[i]+' vs '+y[i]); return;
        }
      }
      if(Array.isArray(a)===Array.isArray(b)) {
        for(const k of new Set([...Object.keys(a),...Object.keys(b)])) {
          if(errors.length>=30) break;
          compare(a[k],b[k],path+'.'+k);
        }
        return;
      }
    }
    errors.push(path+' '+String(a).slice(0,90)+' vs '+String(b).slice(0,90));
  }
  // Compare the JSON wire representation, including typed-array bytes and key presence.
  const browser=await json('campaign-browser.json'), browserEvents=await json('campaign-browser-events.json');
  for(const [label,a,b] of [['save',actual,browser],['reasons',events.reasons,browserEvents.reasons],['alerts',events.alerts,browserEvents.alerts]]) {
    if(isDeepStrictEqual(a,b)) continue;
    const start=errors.length;
    compare(a,b,label);
    if(start===errors.length) errors.push(label+' differs');
  }
  if(errors.length) throw Error('Campaign mismatches (native vs browser)\n'+errors.join('\n'));
  assert.equal(actual.week,week);
  console.log(`${map}${network?' network':''}${reload?' reload':''} week ${week} matched the complete save, ${reasons.length} reasons and ${alerts.length} alerts.`);
}
await rm(root,{recursive:true,force:true});
