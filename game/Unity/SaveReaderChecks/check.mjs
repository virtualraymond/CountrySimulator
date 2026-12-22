import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {makeEnvelope,openEnvelope} from '../../saves/envelope.js';
import {createWorld} from '../../core/state.js';
import {createSim,runWeek} from '../../core/tick.js';
import {decodeTyped,encodeTyped} from '../../saves/codec.js';

const root=process.argv[2];
const read=name=>readFileSync(join(root,name));
const dll=join(import.meta.dirname,'bin/Release/net8.0/SaveReaderChecks.dll');
const focused=process.argv.slice(3).includes('--retired-disease');
const catalog=JSON.parse(read('catalog.json'));
if(focused) assert.ok(catalog.some(entry=>entry.id==='aurelith'),'Aurelith required for --retired-disease');
for (const {id,saveShape,hash} of catalog) {
  function roundTrip(inputs) {
    const replies=execFileSync('dotnet',[dll,root],{
      input:[{id,hash,saveShape},...inputs].map(x=>JSON.stringify(x)).join('\n')+'\n',
      encoding:'utf8',maxBuffer:512*1024*1024
    }).trim().split(/\r?\n/).map(x=>JSON.parse(x));
    assert.equal(replies.length,inputs.length);
    return replies;
  }
  if (focused ? id!=='aurelith' : process.argv.length>3 && !process.argv.slice(3).includes(id)) continue;
  const opening=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const options={tables,tablesHash:hash};
  const cases={opening};
  if(id==='aurelith') {
    const {sim}=openEnvelope(opening,options);
    runWeek(sim);
    cases.week=makeEnvelope(sim,{gameVersion:opening.gameVersion});
    const interim=cases.interim=structuredClone(cases.week);
    interim.state.dayOfWeek=4;
    interim.state.institutionDays=4;
    interim.inbox=[{kind:'tax',seq:2},{kind:'build',seq:3}];
    interim.openingCount=1;
    const retired=cases.retiredDisease=structuredClone(interim);
    retired.inbox.unshift({kind:'quarantine',seq:1});
    retired.inbox.push({kind:'quarantine',seq:4});
    retired.openingCount=2;
    const {pop,nations,alerts,flows}=retired.state;
    pop.cholera=encodeTyped(new Int16Array(retired.ids.states.length).fill(2));
    pop.switch.epidemics=true;
    nations.quarantine=encodeTyped(new Uint8Array(retired.ids.nations.length).fill(1));
    alerts.push({kind:'cholera'},{kind:'disease-pressure'});
    for(const [section,key] of [[pop,'month'],[pop,'year'],[pop,'lastYear'],[flows,'pop']]) {
      const values=decodeTyped(section[key]);
      values[2]=123;
      section[key]=encodeTyped(values);
    }
    if(focused) {
      // Give each flow a distinct nonzero value so shifting migration into the old death slot fails.
      const columns=[['pop','month',9],['pop','year',8],['pop','lastYear',8],['flows','pop',8]];
      for(const [section,key,stride] of columns) {
        for(const input of [interim,retired]) {
          const values=decodeTyped(input.state[section][key]);
          assert.ok(values.length>=stride && values.length%stride===0);
          for(let i=0;i<values.length;i+=stride) {
            values[i+2]=input===retired ? 123 : 0;
            for(let j=3;j<=7;j++) values[i+j]=i+j;
          }
          input.state[section][key]=encodeTyped(values);
        }
      }
      const [clean,migrated]=roundTrip([interim,retired]);
      assert.ok(clean.save,clean.error);
      assert.ok(migrated.save,migrated.error);
      assert.deepStrictEqual(migrated.save,clean.save);
      assert.deepStrictEqual(migrated.save.inbox,interim.inbox);
      assert.equal(migrated.save.openingCount,1);
      for(const [section,key] of columns)
        assert.deepStrictEqual(decodeTyped(migrated.save.state[section][key]),
          decodeTyped(interim.state[section][key]),section+'.'+key);
      const [reopened]=roundTrip([migrated.save]);
      assert.ok(reopened.save,reopened.error);
      assert.deepStrictEqual(reopened.save,migrated.save);
      console.log(id,'interim retiredDisease reimport');
      continue;
    }
    if(opening.ids.goods.length===64) {
      const expanded=cases.expanded=structuredClone(opening);
      expanded.ids.goods.length=expanded.state.dims.nGoods=56;
      for (const [section,key,width] of [['markets','price',1],['stocks','qty',1],['continent','overseas',52]]) {
        const parent=width===1?expanded.state[section]:expanded.state[section][key];
        const field=width===1?key:'shipped';
        if(!parent?.[field]) continue;
        const values=decodeTyped(parent[field]);
        const reduced=new values.constructor(values.length/64*56);
        for(let i=0;i<values.length/(64*width);i++)
          reduced.set(values.subarray(i*64*width,(i*64+56)*width),i*56*width);
        parent[field]=encodeTyped(reduced);
      }
    }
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
  const output=roundTrip(Object.values(cases));
  let cleanInterim;
  for(const [name,input] of Object.entries(cases)) {
    const reply=output.shift();
    let result;
    try { result=openEnvelope(input,options); }
    catch(e) {
      assert.ok(['reordered','damaged','incompatible','missing'].includes(name),id+' unexpected rejection '+name+' '+e.message);
      assert.equal(reply.error,e.message,id+' '+name);
      continue;
    }
    assert.ok(reply.save,id+' '+name+' '+reply.error);
    if(name==='interim') cleanInterim=reply.save;
    if(name==='retiredDisease') assert.deepStrictEqual(reply.save,cleanInterim);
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
