import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {decodeValue,encodeValue} from '../../saves/codec.js';

const dir=resolve(process.argv[2]);
const {research}=await import(pathToFileURL(join(dir,'Runtime/views/research.mjs')));
const dll=join(import.meta.dirname,'bin/Release/net8.0/ResearchViewChecks.dll');
const scratch=mkdtempSync(join(tmpdir(),'research-view-'));
const file=f=>join(scratch,f);
try {
  for(const id of ['test5','mid12','aurelith','earth','earth1836']) {
    const tables=JSON.parse(readFileSync(join(dir,id+'.runtime.json')));
    for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
    const save=JSON.parse(gunzipSync(readFileSync(join(dir,id+'.opening.gz'))));
    const world=decodeValue(save.state),nation=save.nation=tables.nations.rows[0].id;
    const commands=[];
    if(world.research) {
      const techs=tables.techs.rows.filter(t=>t.tier).map(t=>t.id);
      world.research.queue[0]=tables.techs.index.get(techs[0]);
      world.research.orders.push({nation:0,tech:tables.techs.index.get(techs[2])});
      world.diplo.union[0]=0;
      world.diplo.blocs=[{leader:0,principles:{advanced_research:3}}];
      world.schools.size[0]=2.5;
      commands.push({nation,kind:'setResearchAuto',args:{on:false}},
        {nation,kind:'setAutoMethods',args:{on:true}},
        {nation,kind:'buyLicence',args:{tech:techs[1]}},
        {nation,kind:'researchQueue',args:{ids:techs.slice(2,5)}},
        {nation,kind:'researchQueue',args:{ids:[]},src:'ai'},
        {nation:tables.nations.rows[1].id,kind:'researchQueue',args:{ids:[]}});
    }
    writeFileSync(file('in'),JSON.stringify({...save,state:encodeValue(world)}));
    writeFileSync(file('commands'),JSON.stringify(commands));
    execFileSync('dotnet',[dll,dir,id,file('in'),file('commands'),file('out')]);
    const expected=[save.inbox,[...save.inbox,...commands]].map(inbox=>research({tables,world,inbox},0));
    if (world.research) {
      let learned=0;
      for(let i=0;i<tables.techs.rows.length&&learned<8;i++) if(!world.nations.tech[i]) {
        world.nations.tech[i]=1; learned++;
      }
      expected.push(research({tables,world,inbox:[...save.inbox,...commands]},0));
      assert.equal(expected.at(-1).recent.length,6);
    }
    assert.deepEqual(JSON.parse(readFileSync(file('out'))),expected);
    console.log(id,expected[0]?.techs.length??0,'techs before and after submitted edits');
  }
} finally {rmSync(scratch,{recursive:true,force:true});}
