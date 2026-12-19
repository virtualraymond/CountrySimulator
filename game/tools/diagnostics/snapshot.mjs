import { readFileSync,statSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { parseSave,checkEnvelope } from '../../saves/envelope.js';
import { decodeValue } from '../../saves/codec.js';
import { loadTables } from '../../data/load.js';
import { labourParams } from '../../core/labour/params.js';
import { levelsOfBuilding } from '../../core/finance/shares.js';
import { HOLDER } from '../../core/money.js';
import { TAX_IDS } from '../../core/fiscal/consts.js';
import { dataset,match } from './io.mjs';

export async function snapshot(path,week) {
  if(statSync(path).isDirectory()){
    const d=dataset(path),m=d.meta;
    if(!m.pass)throw Error('Failed observation');
    const n=Number(week??m.duration);
    if(!Number.isSafeInteger(n)||n<1)throw Error('Invalid observation week');
    const frame=d.read({lo:n,hi:n}).next().value;
    return {frame,axes:m.axes,info:{week:n,profile:m.profile,selection:m.selection,tables:m.tables,scenario:m.scenario}};
  }
  if(week!=null)throw Error('Week selectors require an observation directory');
  const raw=readFileSync(path);
  const e=parseSave((raw[0]===31&&raw[1]===139?gunzipSync(raw):raw).toString('utf8'));
  checkEnvelope(e);
  const w=decodeValue(e.state),h=w.households;
  const {tables,hash}=await loadTables([new URL('../../data/tables/',import.meta.url),new URL('../../data/aurelith/',import.meta.url)]);
  const lp=labourParams(tables);
  const axes={...e.ids,professions:tables.professions.rows.map(x=>x.id),needs:lp.needs.list.map(x=>x.id)};
  const states=axes.states.map((state,s)=>({state,nation:axes.nations[w.states.nation[s]]}));
  if(h.heads.length!==states.length*axes.professions.length||states.some(x=>!x.nation))throw Error('Incompatible save axes');
  const groups=states.flatMap((x,s)=>axes.professions.map((profession,p)=>{
    const i=s*axes.professions.length+p;
    return {...x,profession,heads:h.heads[i],employed:h.employed[i],plot:h.onPlot?.[i],
      radicals:w.politics?.rad?.[i]*h.heads[i],loyalists:w.politics?.loy?.[i]*h.heads[i]};
  }));
  const buildings=w.buildings.filter(b=>!b.closed&&b.into==null).map(b=>{
    const levels=levelsOfBuilding(b);
    const shares=b.shares?.length>1?b.shares:[{type:b.ownerType??HOLDER.OWNERS,
      id:b.ownerNation??w.states.nation[b.state],heldBy:b.bankHeld?b.heldBy:undefined,lv:levels}];
    return {...b,...states[b.state],levels,shares};
  });
  const sites=w.sites.filter(x=>!x.done&&!x.abandoned).map(x=>({...x,...states[x.state]}));
  const frame={groups,buildings,sites,fiscal:w.fiscal,needSpend:h.needSpend,households:h,labourState:w.labour};
  return {frame,axes,info:{week:e.week,date:e.date,profile:'save',tables:e.tablesHash,
    axesSource:hash===e.tablesHash?'matching tables':'local profession/need order assumed (tables differ)'}};
}

export const units={
  radicals:'thousand people',employment:'staff units',wages:'weekly wage per staff unit',
  needs:'weekly spending',ownership:'levels by holder',taxes:'configured rates in game units',construction:'active sites'
};
const total=xs=>xs.reduce((a,b)=>a+b,0);
export function summarize({frame:f,axes:a},o) {
  const kind=o.report;
  if(!Object.hasOwn(units,kind))throw Error('Unknown report '+kind);
  const building=kind==='ownership'||kind==='construction'||o.building&&['employment','wages'].includes(kind);
  if(o.building&&!building||o.population&&(building||kind==='taxes')||kind==='taxes'&&o.state)
    throw Error('Filter incompatible with '+kind);
  const rows=new Map();
  function add(nation,values){
    if(!nation||!Object.values(values).every(Number.isFinite))throw Error('Missing or invalid '+kind+' evidence');
    const r=rows.get(nation)??{nation};
    for(const [k,v] of Object.entries(values))r[k]=(r[k]??0)+v;
    rows.set(nation,r);
  }
  if(kind==='taxes'){
    const rates=f.fiscal?.rate;
    if(rates?.length!==a.nations.length*TAX_IDS.length)throw Error('Tax rates unavailable');
    a.nations.forEach((nation,i)=>{
      if(match({nation},o))add(nation,Object.fromEntries(TAX_IDS.map((id,j)=>[id,rates[i*TAX_IDS.length+j]])));
    });
  }else if(building){
    const source=kind==='construction'?f.sites:f.buildings;
    if(!source)throw Error('Building or site data unavailable');
    for(const b of source)if(match(b,o)&&(!o.building||o.building===b.type)){
      if(kind==='construction')add(b.nation,{sites:1,workDone:b.workDone,crewWeeks:b.crewWeeks});
      else if(kind==='ownership'){
        if(b.plot)continue;
        if(!b.shares?.length||total(b.shares.map(s=>s.lv))!==b.levels)throw Error('Incomplete ownership');
        for(const s of b.shares){
          const holder=s.heldBy!=null?'bank':s.type===HOLDER.TREASURY?'treasury':s.type===HOLDER.OWNERS?'private':'other';
          add(b.nation,{levels:s.lv,[holder+'/'+a.nations[s.heldBy??s.id]]:s.lv});
        }
      }else{
        const employed=total(b.emp);
        add(b.nation,kind==='employment'?{employed}:{weighted:b.wage*employed,employed});
      }
    }
  }else{
    const seen=new Set();
    for(const g of f.groups??[])if(match(g,o)&&(!o.population||g.profession===o.population)){
      const s=a.states.indexOf(g.state),p=a.professions.indexOf(g.profession);
      if(s<0||p<0)throw Error('Unknown group axis');
      const i=s*a.professions.length+p;
      if(kind==='radicals')add(g.nation,{heads:g.heads,radicals:g.radicals,loyalists:g.loyalists});
      if(kind==='employment')add(g.nation,{employed:g.employed,plot:g.plot});
      if(kind==='wages')add(g.nation,{weighted:f.labourState?.wage?.[i]*g.employed,employed:g.employed});
      if(kind==='needs'&&o.population)add(g.nation,{heads:g.heads,fed:g.heads*f.households?.foodFill?.[i]});
      if(kind==='needs'&&!o.population&&!seen.has(s)){
        seen.add(s);
        if(f.needSpend?.length!==a.states.length*a.needs.length)throw Error('Need spending unavailable');
        const values=a.needs.map((k,j)=>[k,f.needSpend[s*a.needs.length+j]]);
        add(g.nation,{spending:total(values.map(x=>x[1])),...Object.fromEntries(values)});
      }
    }
  }
  for(const r of rows.values()){
    if(kind==='wages')r.wage=r.employed?r.weighted/r.employed:null;
    if(kind==='needs'&&o.population)r.foodFill=r.heads?r.fed/r.heads:null;
    if(kind==='radicals')r.radicalShare=r.heads?r.radicals/r.heads:null;
  }
  return [...rows.values()];
}

export function changes(left,right,metric){
  const index=xs=>new Map(xs.map(r=>[r.nation,r]));
  const a=index(left),b=index(right),out=[];
  for(const nation of new Set([...a.keys(),...b.keys()])){
    const before=a.get(nation),after=b.get(nation);
    const delta={};
    for(const k of new Set([...Object.keys(before??{}),...Object.keys(after??{})])){
      if(k==='nation')continue;
      // A missing holder in a complete share ledger owns zero levels.
      const zero=before?.levels!=null&&after?.levels!=null&&k.includes('/')?0:null;
      const x=before?.[k]??zero,y=after?.[k]??zero;
      delta[k]=Number.isFinite(x)&&Number.isFinite(y)?y-x:null;
    }
    out.push({nation,before,after,delta});
  }
  const score=r=>r.delta[metric]==null?-1:Math.abs(r.delta[metric]);
  return out.sort((x,y)=>score(y)-score(x));
}
