import { args,report } from './diagnostics/io.mjs';
import { search } from './diagnostics/references.mjs';
const o=args('v3-reference investment|migration|hiring|shortage|pricing|needs|KEY [KEY ...] [--root path/to/game/common]');
const query=o.p.length>1?o.p:o.p[0];
if(!query)throw Error('Supply a topic or definition');
const root=o.root??process.env.V3_COMMON??'C:/Program Files (x86)/Steam/steamapps/common/Victoria 3/game/common';
const {filesScanned,hits}=search(root,query,o.limit);
if(o.compact&&!o.json){
  console.log(root+' | literal evidence only | '+Math.min(o.limit,hits.length)+'/'+hits.length);
  for(const h of hits.slice(0,o.limit)){
    console.log(h.file+':'+h.line+' '+h.kind+' '+h.path+' ['+h.block+']');
    const lines=h.source.split('\n');
    const show=lines.filter(s=>!(/^\d+ (icon|background_texture)\s*=/.test(s)&&!s.startsWith(h.line+' ')));
    console.log(show.join('\n'));
    for(const c of h.conditions??[])if(!h.source.includes(c))console.log(c);
  }
}else report(o,{root,filesScanned,query,evidence:'Literal assignments and references only. Verify scope and conditions at source. Engine behaviour, overrides and active mods unknown.'},hits);
if(!hits.length)process.exitCode=1;
