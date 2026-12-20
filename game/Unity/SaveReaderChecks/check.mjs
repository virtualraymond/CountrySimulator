import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {makeEnvelope,openEnvelope} from '../../saves/envelope.js';
import {createWorld} from '../../core/state.js';
import {createSim,runWeek} from '../../core/tick.js';
import {encodeTyped} from '../../saves/codec.js';

const root=process.argv[2];
const read=name=>readFileSync(join(root,name));
const dll=join(import.meta.dirname,'bin/Release/net8.0/SaveReaderChecks.dll');
for (const {id,saveShape,hash} of JSON.parse(read('catalog.json'))) {
  if (process.argv.length>3 && !process.argv.slice(3).includes(id)) continue;
  const opening=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const options={tables,tablesHash:hash};
  const cases={opening};
  if(id==='test5' || id==='aurelith') {
    const {sim}=openEnvelope(opening,options);
    runWeek(sim);
    cases.week=makeEnvelope(sim,{gameVersion:opening.gameVersion});
    const legacy=cases.legacy=structuredClone(cases.week);
    legacy.tablesHash='older';
    delete legacy.state.flows.treasuryDepositLoss;
    delete legacy.state.fiscal.landPerWorker;

    delete legacy.state.trade.soldAvg;
    delete legacy.state.politics.moodHistory;
    delete legacy.state.nations.tariffImp;
    legacy.state.labour.p10=2;
    legacy.state.trade.cash=encodeTyped(new Float64Array(legacy.ids.nations.length).fill(5));
    if(legacy.needSlots?.length) legacy.needSlots.reverse();
    const old=cases.old=makeEnvelope(createSim({tables,tablesHash:hash,seed:'1',finance:false,fiscal:false}));
    const moved=cases.reordered=structuredClone(old);
    moved.ids.goods.reverse();
    const raw=createSim({tables,tablesHash:hash,seed:'1',finance:false,fiscal:false});
    raw.world=createWorld(tables);
    const movedBase=cases.movedBase=makeEnvelope(raw);
    movedBase.ids.goods.reverse();
    const gov=cases.government=structuredClone(opening);
    delete gov.state.politics.rulers;
    const membership=cases.membership=structuredClone(opening);
    delete membership.state.politics.memberShares;
    const seeded=cases.seeded=makeEnvelope(createSim({tables,tablesHash:hash,seed:'seed + imported ≥ 20 chars!'}));
    delete seeded.state.continent.bullion;
    delete seeded.state.pop.hungry;
    const staff=cases.staff=structuredClone(opening);
    delete staff.state.labour.p10;
    const damaged=cases.damaged=structuredClone(opening);
    damaged.state.markets.price=encodeTyped(new Float64Array(1));
    const incompatible=cases.incompatible=structuredClone(opening);
    incompatible.ids.goods.reverse();
    const missing=cases.missing=structuredClone(opening);
    delete missing.state.stocks.qty;
  }
  const output=execFileSync('dotnet',[dll,root],{
    input:[{id,hash,saveShape},...Object.values(cases)].map(x=>JSON.stringify(x)).join('\n')+'\n',
    encoding:'utf8',maxBuffer:512*1024*1024
  }).trim().split(/\r?\n/).map(x=>JSON.parse(x));
  for(const [name,input] of Object.entries(cases)) {
    const reply=output.shift();
    let result;
    try { result=openEnvelope(input,options); }
    catch(e) { assert.ok(reply.error,id+' '+name+' expected rejection '+e.message); continue; }
    assert.ok(reply.save,id+' '+name+' '+reply.error);
    const expected=JSON.parse(JSON.stringify(makeEnvelope(result.sim,{gameVersion:input.gameVersion,nation:input.nation})));
    for(const section of Object.keys(expected.state)) {
      const a=reply.save.state[section], b=expected.state[section];
      if(!isDeepStrictEqual(a,b)) {
        const keys=Object.keys(b??{}).filter(key=>!isDeepStrictEqual(a?.[key],b[key]));
        throw Error(id+' '+name+' mismatch '+section+' '+keys.slice(0,10));
      }
    }
    assert.deepStrictEqual(reply.save,expected);
    assert.deepStrictEqual(reply.notes,result.notes);
  }
  console.log(id,Object.keys(cases).join(' '));
}
