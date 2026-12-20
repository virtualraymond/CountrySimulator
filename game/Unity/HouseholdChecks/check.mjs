import './packages.mjs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,mkdirSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openEnvelope,makeEnvelope} from '../../saves/envelope.js';
import {decodeValue} from '../../saves/codec.js';
import {setBudgets,postBuys,postServiceBuys,noteBuy,afterMarket,planServants} from '../../core/households.js';
const root=process.argv[2];
const parent=join(tmpdir(),process.env.CODEX_THREAD_ID??'households');
mkdirSync(parent,{recursive:true});
const dir=mkdtempSync(join(parent,'households-'));
const input=join(dir,'save.json'), output=join(dir,'result.json');
try {
  for (const map of process.argv.length>3 ? process.argv.slice(3) : ['test5','mid12','aurelith','earth','earth1836']) {
    const tables=JSON.parse(readFileSync(join(root,map+'.runtime.json')));
    for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
    const opening=JSON.parse(gunzipSync(readFileSync(join(root,map+'.opening.gz'))));
    opening.nation??=tables.nations.rows.find(n=>n.playable!==false && n.id!=='unclaimed').id;
    const {sim}=openEnvelope(opening,{tables,tablesHash:opening.tablesHash});
    const {world}=sim;
    const orders=[],reasons=[];
    const ctx={world,tables,scratch:{},date:{monthEnd:true},reason:r=>reasons.push(r)};
    for (let i=0;i<world.households.cash.length;i++) {
      world.households.cash[i]+=100;
      world.households.incomeAcc[i]=10+i%11;
    }
    writeFileSync(input,JSON.stringify(makeEnvelope(sim,{nation:opening.nation,gameVersion:opening.gameVersion})));
    setBudgets(ctx);
    for (const service of [false,true]) {
      const width=service ? world.services.pe.length/world.dims.nStates : world.dims.nGoods;
      for(let s=0;s<world.dims.nStates;s++) for(let k=0;k<width;k++) {
        const book={addBuyAt(type,id,qty,bid,cls){
          orders.push([id,k,qty,bid,cls]);
          noteBuy(ctx,id,k,qty,qty*.6,qty*.2);
        }};
        (service?postServiceBuys:postBuys)(ctx,book,s,k);
      }
    }
    afterMarket(ctx);
    planServants(ctx);
    execFileSync('dotnet',[join(import.meta.dirname,'bin/Release/net8.0/Check.dll'),root,map,input,output],{stdio:'inherit'});
    const actual=decodeValue(JSON.parse(readFileSync(output)));
    const expected={households:world.households,labour:world.labour,dutyBase:world.flows.dutyBase,orders,reasons};
    for (const key of Object.keys(expected)) {
      for (const field of Object.keys(expected[key])) {
        const a=actual[key][field], b=expected[key][field];
        if (ArrayBuffer.isView(b)) {
          assert.equal(a.constructor,b.constructor);
          assert.equal(a.length,b.length);
          for (let i=0;i<b.length;i++) if(a[i]!==b[i]) assert.equal(a[i],b[i],map+' '+key+'.'+field+'['+i+'] '+a[i]+' vs '+b[i]);
        } else assert.deepEqual(a,b,map+' '+key+'.'+field);
      }
    }
    assert.equal(actual.orders.length,orders.length);
    assert.deepEqual(actual.reasons,reasons);
    console.log(map,orders.length,'orders',reasons.length,'reasons');
  }
} finally {rmSync(dir,{recursive:true,force:true});}
