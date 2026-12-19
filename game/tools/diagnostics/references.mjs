import { readdirSync,readFileSync } from 'node:fs';
import { join } from 'node:path';

// Keep repeated assignments and their ancestry. No evaluation of scripted
// triggers, modifiers, variables or executable engine code.
export function* definitions(text) {
  const path=[];
  let pending;
  for(const [n,line] of text.split(/\r?\n/).entries()){
    const parts=line.match(/"(?:\\.|[^"\\])*"|#.*|[{}=]|[^\s{}="#]+/g)??[];
    const comment=parts.at(-1)?.startsWith('#')?parts.pop().slice(1).trim():undefined;
    if(pending&&parts.length){
      const value=parts.shift();
      yield {...pending,value};
      if(value==='{')path.push(pending.key);
      pending=null;
    }
    for(let j=0;j<parts.length;j++){
      const key=parts[j];
      if(key==='}'){path.pop();continue}
      if(key==='{'){path.push('?');continue}
      if(parts[j+1]!=='=')continue;
      if(!parts[j+2]){pending={line:n+1,path:[...path,key].join('/'),key,comment};break}
      const value=parts[j+2];
      yield {line:n+1,path:[...path,key].join('/'),key,value,comment};
      if(value==='{')path.push(key);
      j+=2;
    }
  }
}
const topics={
  investment:/investment|private_construction|production_building|autonomous_construction/i,
  hiring:/hiring|employment|qualifications|hire_/i,
  shortage:/shortage|input_goods_penalty/i,
  pricing:/price|market_access/i,migration:/migration|migrant/i,
  needs:/supply_share|popneed|buy_package/i
};
function* files(dir,prefix=''){
  for(const x of readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
    if(x.isSymbolicLink())continue;
    const p=prefix+x.name;
    if(x.isDirectory())yield* files(join(dir,x.name),p+'/');
    else if(x.isFile()&&p.endsWith('.txt'))yield p;
  }
}
// Identify literal occurrences separately from scope hits. Keep source ranges
// for nested triggers, including conditions following a matching assignment.
function evidence(text,queries) {
  const tokens=[...text.matchAll(/"(?:\\.|[^"\\])*"|#.*|[{}=]|[^\s{}="#]+/g)].filter(m=>m[0][0]!=='#');
  const stack=[], blocks=[], refs=[];
  let line=1,last=0;
  for(const [i,m] of tokens.entries()){
    line+=text.slice(last,m.index).split('\n').length-1;last=m.index;
    const word=m[0];
    if(word==='{'){
      const key=tokens[i-1]?.[0]==='='?tokens[i-2]?.[0]:'?';
      const block={key,line,end:line,parent:stack.at(-1)};
      stack.push(block);blocks.push(block);
    }else if(word==='}') {
      const b=stack.pop();if(b)b.end=line;
    }else if(tokens[i+1]?.[0]!=='='&&queries.includes(word.replace(/^"|"$/g,'').toLowerCase())){
      refs.push({line,path:stack.map(x=>x.key).join('/'),value:word});
    }
  }
  return {blocks,refs,lines:text.split(/\r?\n/)};
}
function cite(hit,{blocks,lines},full) {
  const chain=blocks.filter(b=>b.line<=hit.line&&b.end>=hit.line&&
    (hit.path.split('/').includes(b.key)||b.key==='?'));
  const parent=(hit.value==='{'&&blocks.find(b=>b.key===hit.key&&(b.line===hit.line||b.line===hit.line+1)))||chain.at(-1);
  const range=b=>b.line+'-'+b.end;
  const excerpt=b=>lines.slice(b.line-1,b.end).map((s,i)=>(b.line+i)+' '+s.trim()).join('\n');
  const conditions=blocks.filter(b=>(parent&&(b.parent===parent||chain.includes(b)||chain.includes(b.parent)&&b.parent?.key==='if'))&&
    /^(limit|trigger|potential|possible|allow|is_visible|is_possible|can_enact|condition|if|else_if|when)$/i.test(b.key));
  const source=parent?excerpt(parent):hit.line+' '+lines[hit.line-1].trim();
  hit.block=parent?range(parent):String(hit.line);
  hit.source=full||source.length<=420?source:hit.line+' '+lines[hit.line-1].trim()+' ...';
  if(conditions.length)hit.conditions=conditions.map(b=>{
    const s=excerpt(b);
    return !full&&s.length>240?range(b)+' '+s.slice(0,220)+' ...':s;
  });
}
export function search(root,query,limit=10){
  const qs=[...new Set([query].flat().map(q=>q.trim().toLowerCase()))];
  if(qs.some(q=>!q))throw Error('Empty search term');
  const groups=qs.map(q=>({q,topic:Object.hasOwn(topics,q)?topics[q]:null,rows:[]}));
  let count=0;
  for(const file of files(root)){
    count++;
    const text=readFileSync(join(root,file),'utf8'), lower=text.toLowerCase();
    const active=groups.filter(({topic,q})=>topic?topic.test(text):lower.includes(q.split('/').at(-1)));
    if(!active.length)continue;
    const literals=active.filter(a=>!a.q.includes('/')&&!a.topic);
    const refs=literals.length?evidence(text,literals.map(a=>a.q)).refs:[];
    for(const {q,rows} of active)for(const r of refs)if(r.value.replace(/^"|"$/g,'').toLowerCase()===q)
      rows.push({file,term:q,rank:1,kind:'reference',...r});
    for(const def of definitions(text)){
      const key=def.key.toLowerCase(), scope=def.path.toLowerCase();
      for(const {q,topic,rows} of active){
        if(topic?!topic.test(def.key):!scope.includes(q)&&!def.value.toLowerCase().includes(q))continue;
        if(!topic&&def.value.replace(/^"|"$/g,'').toLowerCase()===q&&key!==q)continue;
        const rank=scope===q?-1:key===q?0:key.includes(q)||topic?2:3;
        rows.push({file,term:q,rank,kind:rank===3?'context':'definition',...def});
      }
    }
  }
  // Interleave terms so common identifiers cannot bury a second query.
  const hits=[];
  const priority=h=>/^(defines|laws|production_methods|technologies|pop_types)\//.test(h.file)?0:
    /^(ai_|achievements|history)/.test(h.file)?2:1;
  for(const g of groups)g.rows.sort((a,b)=>a.rank-b.rank||priority(a)-priority(b));
  for(const {rows} of groups){
    const ref=rows.findIndex(r=>r.kind==='reference');
    if(ref>1)rows.splice(1,0,...rows.splice(ref,1));
  }
  for(let i=0;groups.some(g=>g.rows[i]);i++)for(const g of groups)if(g.rows[i])hits.push(g.rows[i]);
  const cache=new Map();
  for(const h of hits.slice(0,limit)){
    if(!cache.has(h.file))cache.set(h.file,evidence(readFileSync(join(root,h.file),'utf8'),qs));
    cite(h,cache.get(h.file),limit===Infinity);
  }
  return {filesScanned:count,hits};
}
