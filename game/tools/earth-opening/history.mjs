import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {V3_DIR} from '../v3-pms.mjs';

// Pair lists retain repeated owners, pop groups and buildings.
function parse(file) {
  const tokens=readFileSync(file,'utf8').replace(/#.*$/gm,'').match(/"[^"]*"|[{}]|\??=|[^\s{}=?]+/g);
  let i=0;
  function value(){
    const t=tokens[i++];
    if(t!=='{')return t.replaceAll('"','');
    const rows=[];
    while(tokens[i]!=='}'){
      const k=value();
      if(['=','?='].includes(tokens[i])){i++; rows.push([k,value()]);}
      else rows.push(['',k]);
    }
    i++;
    return rows;
  }
  tokens.unshift('{'); tokens.push('}');
  const result=value();
  if(i!==tokens.length)throw Error(file);
  return result;
}
const all=(rows,key)=>rows.filter(([k])=>k===key).map(([,v])=>v);
const one=(rows,key)=>all(rows,key)[0];
function levels(rows){
  return rows.reduce((n,[k,v])=>n+(Array.isArray(v)?levels(v):['level','levels'].includes(k)?Number(v):0),0);
}
export function history(root=V3_DIR){
  const pops=[],buildings=[],defaults={},exceptions=[];
  for(const part of ['production_methods','pops','buildings']){
    const dir=join(root,'history',part);
    for(const file of readdirSync(dir).filter(f=>f.endsWith('.txt')).sort()){
      for(const [header,regions] of parse(join(dir,file))){
        if(header!==part.toUpperCase())throw Error(file+header);
        function excluded(rows,scope){
          for(const [k,v] of rows){
            if(k==='create_building')exceptions.push({file,scope,type:one(v,'building'),levels:levels(v)});
            else if(k==='create_pop')exceptions.push({file,scope,size:Number(one(v,'size'))});
            else if(Array.isArray(v))excluded(v,scope+'/'+k);
            else exceptions.push({file,scope,action:k,value:v});
          }
        }
        for(const [region,owners] of regions){
          if(!region.startsWith(part==='production_methods'?'c:':'s:')){excluded([[region,owners]],region);continue;}
          if(part==='production_methods'){
            for(const method of all(owners,'activate_production_method')){
              (defaults[region.slice(2)+'/'+one(method,'building_type')]??=[]).push(one(method,'production_method'));
            }
            continue;
          }
          for(const [owner,entries] of owners){
            if(!owner.startsWith('region_state:')){excluded([[owner,entries]],region);continue;} const source=region.slice(2)+'/'+owner.split(':')[1];
            for(const [action,row] of entries){
              if(action==='create_pop')pops.push({file,source,...Object.fromEntries(row),size:Number(one(row,'size'))});
              else if(action==='create_building'){
                const type=one(row,'building');
                buildings.push({file,source,type,levels:levels(row),methods:all(row,'activate_production_methods').flatMap(r=>all(r,'')),defaults:defaults[source.split('/')[1]+'/'+type]??[],fields:row.map(([k])=>k)});
              } else excluded([[action,row]],source);
            }
          }
        }
      }
    }
  }
  return {pops,buildings,defaults,exceptions};
}
