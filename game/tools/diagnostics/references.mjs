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
export function search(root,query){
  const hits=[],q=query.toLowerCase();
  const topic=Object.hasOwn(topics,q)?topics[q]:null;
  let count=0;
  for(const file of files(root)){
    count++;
    const text=readFileSync(join(root,file),'utf8');
    if(topic?!topic.test(text):!text.toLowerCase().includes(q))continue;
    for(const def of definitions(text)){
      const key=def.key.toLowerCase(), scope=def.path.toLowerCase();
      if(topic?!topic.test(def.key):!scope.includes(q)&&!def.value.toLowerCase().includes(q))continue;
      const rank=(key===q?0:key.includes(q)?1:2)+(file.startsWith('defines/')?0:3);
      hits.push({file,rank,...def});
    }
  }
  return {filesScanned:count,hits:hits.sort((a,b)=>a.rank-b.rank)};
}
