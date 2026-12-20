// Exercise each packaged view and compare its saved state with an unopened campaign.
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { join, resolve } from 'node:path';
import { equal, ok } from 'node:assert/strict';
import { createHash } from 'node:crypto';

const dir = resolve(process.argv[2]);
const panels = ['markets','budget','buildings','laws','research','construction','events','trade',
  'population','verdict','alerts','history','diplomacy','debt','workforce'];
const key = {budget:'fiscal',population:'households'};
for (const {id:map} of JSON.parse(await readFile(join(dir,'catalog.json')))) {
  const tables = JSON.parse(await readFile(join(dir,map+'.runtime.json')));
  const nation = tables.nations.rows[0].id;
  const verify = `import {eventHandler} from './core/events/cards.js';
    await import('./settlement.mjs');
    for(const id of ${JSON.stringify(tables.enact_events?.rows.map(row=>row.id)??[])})
      if(!eventHandler(id))throw Error('Missing campaign event '+id);`;
  const file = join(dir,map+'.panels.json');
  async function capture(names) {
    await writeFile(file,gunzipSync(await readFile(join(dir,map+'.opening.gz'))));
    const requests = [{action:'start',fresh:true,map,nation},
      ...names.map(panel=>({action:'inspect',panel,day:0})),{action:'save',day:0}];
    const result = execFileSync(process.execPath,['--input-type=module','-e',verify,'settlement.mjs',file],{
      cwd:join(dir,'Runtime'),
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
