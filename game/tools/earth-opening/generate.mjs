import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {history} from './history.mjs';
import {BUILDING_MAP,PROF} from '../methods-spec.js';
import {loadV3,V3_DIR} from '../v3-pms.mjs';
import {loadTables} from '../../data/load.js';
import {partsOf,idOf,gateFailures,defaultsOn,composeRow} from '../../core/pm.js';

const json=f=>JSON.parse(readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const sum=(rows,key)=>rows.reduce((a,b)=>a+b[key],0);
const earth='data/earth1836';
const read=name=>json(join(earth,name+'.json'));
const types=new Map(Object.entries(BUILDING_MAP).map(([k,v])=>[v,k]));
for(const crop of ['rice','millet','wheat','maize'])types.set('building_'+crop+'_farm','farm');

// Largest remainder apportions each source record independently and deterministically.
export function split(total,choices){
  assert(Number.isSafeInteger(total)&&total>=0);
  const den=sum(choices,'weight');
  assert(Number.isSafeInteger(total*den)&&den>0);
  const parts=choices.map(({state,weight})=>({state,amount:Math.floor(total*weight/den),rest:total*weight%den}));
  parts.sort((a,b)=>b.rest-a.rest||a.state.localeCompare(b.state,'en'));
  const left=total-sum(parts,'amount');
  for(let i=0;i<left;i++)parts[i].amount++;
  assert.equal(sum(parts,'amount'),total);
  return parts;
}

export function mapping(csv,known){
  const [head,...lines]=csv.trim().replace(/^\uFEFF/,'').split(/\r?\n/);
  assert.equal(head,'source,state,weight,reason');
  const result=new Map();
  for(const line of lines){
    const [source,state,w,...why]=line.split(',');
    const weight=Number(w);
    assert(known.has(state)&&source&&why.join(',')&&Number.isSafeInteger(weight)&&weight>0,line);
    if(!result.has(source))result.set(source,[]);
    const targets=result.get(source);
    assert(!targets.some(x=>x.state===state),'duplicate '+line);
    targets.push({state,weight,reason:why.join(',')});
  }
  return result;
}

function recipe(tables,v3,record,type){
  const methods=tables.methods.rows.filter(m=>m.building===type);
  const steps=tables.methodsteps.rows.filter(m=>m.building===type);
  const options=[...methods,...steps];
  const fallback=(methods.find(m=>m.start)??methods[0]).id;
  const active=[],seen=new Set(),skipped=[];
  for(const pm of [...record.methods,...record.defaults]){
    const group=v3.buildings[record.type]?.find(g=>v3.groups[g]?.includes(pm))??pm;
    if(seen.has(group)){skipped.push(pm);continue;}
    seen.add(group);
    active.push(pm);
  }
  const matched=active.map(pm=>options.find(m=>m.v3pm===pm)).filter(Boolean);
  const parts=partsOf(tables,matched.find(m=>m.group==='technique')?.id??fallback);
  for(const step of matched)if(step.group!=='technique')parts[step.group]=step.id;
  const gates=gateFailures(tables,parts);
  const method=defaultsOn(tables,gates.length?fallback:idOf(tables,parts));
  const jobs={};
  for(const pm of active)for(const [key,value] of Object.entries(v3.pms[pm]?.emp??{}))jobs[key]=(jobs[key]??0)+value;
  return {active,skipped,method,jobs,gates,unmapped:active.filter(pm=>!matched.some(m=>m.v3pm===pm)),applied:partsOf(tables,method)};
}

export async function generate(csv,out,override,root=V3_DIR){
  const input=history(root),v3=loadV3(root);
  const version=json(join(root,'../../launcher/launcher-settings.json')).version;
  const {tables}=await loadTables([pathToFileURL(resolve('data/tables')),pathToFileURL(resolve(earth))]);
  const states=read('states').rows,nations=read('nations').rows;
  const byId=new Map(states.map(s=>[s.id,s]));
  const crosswalk=mapping(readFileSync(csv,'utf8'),byId);
  const groups=new Map(states.map(s=>[s.id,{people:0,known:{}}]));
  const missing=new Set(),used=new Set(),sites=new Map();
  function allocate(row,n){
    used.add(row.source);
    if(!crosswalk.has(row.source)){missing.add(row.source);return [{state:null,amount:n}];}
    return split(n,crosswalk.get(row.source));
  }
  for(const row of input.pops){
    row.profession=PROF[row.pop_type]??null;
    row.allocations=allocate(row,row.size);
    for(const {state,amount} of row.allocations)if(state){
      const g=groups.get(state);
      g.people+=amount;
      if(row.profession)g.known[row.profession]=(g.known[row.profession]??0)+amount;
    }
  }
  for(const s of states){
    const {people,known}=groups.get(s.id);
    if(!people)continue;
    const residual=people-Object.values(known).reduce((a,b)=>a+b,0);
    for(const k in s.profShares)s.profShares[k]=(s.profShares[k]*residual+(known[k]??0))/people;
    assert(Math.abs(Object.values(s.profShares).reduce((a,b)=>a+b,0)-1)<1e-6,s.id);
    s.hhCash=s.hhCash/s.pop*people/1000;
    s.pop=people/1000;
  }
  for(const n of nations)n.pop=states.filter(s=>s.nation===n.id).reduce((a,s)=>a+Math.round(s.pop*1000),0)/1000;
  let unsupported=0;
  for(const b of input.buildings){
    const type=types.get(b.type);
    b.target=type??null;
    b.allocations=allocate(b,b.levels);
    if(type)b.recipe=recipe(tables,v3,b,type);
    for(const {state,amount} of b.allocations){
      if(!state||!type){unsupported+=amount;continue;}
      if(!amount)continue;
      const id=state+':'+type;
      if(!sites.has(id))sites.set(id,{id,state,type,levels:0,votes:{}});
      const site=sites.get(id),m=b.recipe.method;
      site.levels+=amount;
      site.votes[m]=(site.votes[m]??0)+amount;
    }
  }
  const conflicts=[];
  for(const site of sites.values()){
    const ranked=Object.keys(site.votes).sort((a,b)=>site.votes[b]-site.votes[a]||a.localeCompare(b,'en'));
    if(ranked.length>1)conflicts.push({site:site.id,votes:site.votes});
    site.method=ranked[0];
    delete site.votes;
  }
  assert.equal(sum([...sites.values()],'levels')+unsupported,sum(input.buildings,'levels'));
  const changes=override?json(override):{};
  for(const [id,delta] of Object.entries(changes)){
    const site=sites.get(id);
    assert(site&&Number.isSafeInteger(delta)&&site.levels+delta>=0,id);
    site.levels+=delta;
  }
  const startBuildings=[...sites.values()].filter(s=>s.levels).sort((a,b)=>a.id.localeCompare(b.id,'en'));
  const jobs=[];
  for(const site of startBuildings){
    site.foundingLevels=site.levels;
    site.cash=40*site.levels;
    const method=composeRow(tables,site.method);
    jobs.push({id:site.id,staff:method.staff.map(r=>({...r,qty:r.qty*site.levels}))});
  }
  const empty=[...groups].filter(([,g])=>!g.people).map(([id])=>id);
  const summary={version,states:states.length,nations:nations.length,people:sum(input.pops,'size'),assigned:sum([...groups.values()],'people'),levels:sum(input.buildings,'levels'),unsupported,candidateLevels:sum(startBuildings,'levels'),changes,missing:[...missing],empty,unused:[...crosswalk.keys()].filter(k=>!used.has(k)),splits:[...crosswalk.values()].filter(r=>r.length>1).length,conflicts:conflicts.length};
  const aggregate=(rows,key,field)=>rows.reduce((total,row)=>{
    const id=row[key]??'unspecified';
    total[id]=(total[id]??0)+row[field];
    return total;
  },{});
  summary.conditionalLevels=sum(input.exceptions.filter(e=>e.type),'levels');
  summary.unsupportedByType=aggregate(input.buildings.filter(b=>!b.target),'type','levels');
  summary.sourceProfessions=aggregate(input.pops,'pop_type','size');
  summary.importedProfessionPeople=sum(input.pops.filter(p=>p.profession),'size');
  summary.estimatedProfessionPeople=summary.people-summary.importedProfessionPeople;
  summary.methodGates=input.buildings.filter(b=>b.recipe?.gates.length).length;
  summary.unmatchedMethods=input.buildings.filter(b=>b.recipe?.unmapped.length).length;
  summary.sourceJobsExplicitMethods=input.buildings.reduce((a,b)=>
    a+b.levels*Object.values(b.recipe?.jobs??{}).reduce((x,y)=>x+y,0),0);
  summary.candidateJobThousands=jobs.reduce((a,b)=>a+sum(b.staff,'qty'),0);
  const stateChecks=states.map(s=>({
    state:s.id,nation:s.nation,people:groups.get(s.id).people,
    importedProfessions:groups.get(s.id).known,
    levels:sum(startBuildings.filter(b=>b.state===s.id),'levels'),
    jobThousands:jobs.filter(j=>j.id.startsWith(s.id+':')).reduce((a,j)=>a+sum(j.staff,'qty'),0)
  }));
  const nationChecks=nations.map(n=>({
    nation:n.id,people:Math.round(n.pop*1000),
    levels:sum(stateChecks.filter(s=>s.nation===n.id),'levels')
  }));
  if(!empty.length)assert.equal(sum(nationChecks,'people'),summary.assigned);
  mkdirSync(out);
  const save=(name,data)=>writeFileSync(join(out,name+'.json'),JSON.stringify(data));
  save('summary',summary);
  save('trace',{...input,stateChecks,nationChecks,groups:Object.fromEntries(groups),conflicts,jobs});
  if(empty.length||missing.size)throw Error('Unmapped inputs or empty states. See summary.json.');
  assert.equal(summary.assigned,summary.people);
  assert.equal(states.reduce((a,s)=>a+Math.round(s.pop*1000),0),summary.people);
  for(const [table,rows] of Object.entries({states,nations,startBuildings}))save(table,{...read(table),rows});
  for(const file of ['manifest.json','legs.json'])copyFileSync(join(earth,file),join(out,file));
  return summary;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(await generate(...process.argv.slice(2)));
