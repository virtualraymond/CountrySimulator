// Exercise each packaged view and compare its saved state with an unopened campaign.
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { equal, ok } from 'node:assert/strict';
import { createHash } from 'node:crypto';

const dir = resolve(process.argv[2]);
const panels = ['markets','budget','buildings','laws','research','construction','events','trade',
  'population','verdict','alerts','history','diplomacy','debt','workforce'];
const key = {budget:'fiscal',population:'households'};
for (const {id:map} of JSON.parse(await readFile(join(dir,'catalog.json')))) {
  const nation = JSON.parse(await readFile(join(dir,map+'.runtime.json'))).nations.rows[0].id;
  const file = join(dir,map+'.panels.json');
  async function capture(names) {
    const requests = [{action:'start',fresh:true,map,nation,seed:'1',version:'test',inbox:[]},
      ...names.map(panel=>({action:'inspect',panel,day:0})),{action:'save',day:0}];
    const result = execFileSync(process.execPath,[join(dir,'Runtime','settlement.mjs'),file],{
      input: requests.map(x=>JSON.stringify(x)).join('\n')+'\n',encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024
    }).trim().split('\n').map(x=>JSON.parse(x));
    equal(result.length,requests.length);
    for (const row of result) equal(row.error,undefined,map+' '+row.error);
    equal(result.at(-1).saved,true);
    names.forEach((name,i)=>{
      const response = result[i+1];
      equal(response.nation,nation);
      ok(Object.hasOwn(response,key[name] ?? name),map+' '+name+' missing');
      if (name==='markets') {
        const {weekly,price,band} = response.markets;
        equal(weekly.length,price.length);
        equal(band.length,price.length);
        weekly.forEach((s,i)=>equal(s[0],Math.fround(price[i])));
      }
      if (name==='debt') equal(typeof response.debt,'object');
    });
    return createHash('sha256').update(await readFile(file)).digest('hex');
  }
  equal(await capture([]),await capture(panels),map+' inspection changed the campaign');
  console.log(map,panels.length,'panels left the saved opening unchanged');
}
