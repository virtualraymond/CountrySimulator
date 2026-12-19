import {join,dirname} from 'node:path';
import {args,cli,print,git,map,documents,doc,graph,dependents,changed} from './ledger/common.mjs';

const aliases = [
  ['pricing','price','clearing','price formation','rationing','shortage'],
  ['peasant','peasants','cottagers','subsistence','plots','households'],
  ['investment','investors','private construction','expected profit','forecast','buildAudit','who-buys'],
  ['labour','labor','workers','employment','hiring','wages'],
  ['construction','statebuild','construction sector','building queue','works-queue'],
  ['trade','freight','traders','shipping','routes'],
  ['government','bureaucracy','public buildings','fiscal'],
  ['technology','technologies','research','techs'],
  ['credit','banking','banks','loans','interest'],
  ['needs','household','households','basket','pop needs']
];
export function termsFor(topic) {
  const t=topic.toLowerCase().trim();
  if (!t) throw Error('Expected a topic or relative source path');
  return [...new Set([t,...(aliases.find(g=>g.includes(t))??[])])].map(x=>x.toLowerCase());
}
export const matches = (text,terms)=>terms.some(t=>text.toLowerCase().includes(t));
export function index() {
  const graphData=graph(), lines=[];
  for (const section of ['design','map']) {
    const dir=section==='map'?map:join(dirname(map),'design');
    for (const [name,text] of documents(dir,section==='map'?/^code-.*\.md$/:/\.md$/)) {
      let heading='';
      text.split(/\r?\n/).forEach((line,i)=>{
        if (/^#/.test(line)) heading=line.replace(/^#+\s*/,'');
        if (line.trim()) lines.push({section,source:name+':'+(i+1),heading,line});
      });
    }
  }
  return {...graphData,lines,claims:doc('STATUS.md').split(/\r?\n/).filter(x=>x.includes('sid:'))};
}
export function lookup(db,topic) {
  const terms=termsFor(topic), t=terms[0];
  const rank=s=>{const a=s.toLowerCase();return a.includes(t)?5:matches(a,terms)?1:0;};
  function ranked(items,score) {
    return items.map(x=>[x,score(x)]).filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1]).map(([x])=>x);
  }
  const rows=ranked(db.lines,r=>{
    const hit=rank(r.line);
    if(!hit) return 0;
    const decision=r.section==='design' && !r.source.startsWith('INDEX.md:') && /^[-*] /.test(r.line);
    return (r.section==='design'&&rank(r.line.split('**')[1]??'')===5?15:0)+hit*10+rank(r.heading)+rank(r.source)+(decision?12:0);
  });
  const paths=ranked([...db.contents.keys()], f=>{
    const text=db.contents.get(f);
    const symbols=text.match(/^(?:export\s+(?:async )?(?:function|const|class)|test\()[^\n]{1,120}/gm)??[];
    const mentions=text.toLowerCase().split(t).length-1;
    const named=rows.findIndex(r=>r.section==='map' && r.line.includes(f));
    const direct=f.startsWith('core/') && rank(f)>0 ? 7:0;
    const utility=f.startsWith('tools/') && (f==='tools/context.mjs'||f==='tools/tool-benchmark.mjs') ? -10:0;
    return 100*Number(f===topic)+10*rank(f)+2*rank(symbols.join(' '))+rank(text)+Math.min(8,mentions)+utility+direct+(named<0?0:3);
  });
  const code=paths.filter(f=>!f.startsWith('tools/')&&!f.startsWith('tests/'));
  const roots=db.contents.has(topic)?[topic]:code.slice(0,3);
  const links = rel=>[...new Set(roots.flatMap(f=>rel.get(f)??[]))].sort();
  return {rules:rows.filter(x=>x.section==='design'),references:rows.filter(x=>x.section==='map'),code,
    tests:paths.filter(f=>f.startsWith('tests/')),tools:paths.filter(f=>f.startsWith('tools/')),
    roots,imports:links(db.forward),consumers:links(db.reverse),impactedTests:dependents(db.reverse,roots).filter(f=>f.startsWith('tests/')),
    claims:db.claims.filter(x=>matches(x,terms))};
}
export function briefing(data,limit=3) {
  const take=xs=>[...new Set(xs)].slice(0,limit);
  const commands=data.tools.filter(f=>/^tools\/(inspect|verify|v3-reference|explain|compare|economy-audit|money-audit|supply-chain|convergence|forecast-audit|invariants)\.mjs$/.test(f));
  return {
    rules:take(data.rules.filter(r=>!r.line.startsWith('#'))),
    roots:data.roots,imports:take(data.imports),consumers:take(data.consumers),
    tests:take([...data.tests,...data.impactedTests]),
    diagnostics:take([...commands,'tools/inspect.mjs','tools/v3-reference.mjs','tools/verify.mjs']).map(f=>'node '+f+' --help'),
    claims:data.claims
  };
}
export function summary(data,o) {
  const groups={rules:['rules'],code:['code','references'],tools:['tools'],tests:['tests'],related:['roots','imports','consumers','impactedTests','claims']};
  let keys=Object.keys(groups).filter(k=>o[k]).flatMap(k=>groups[k]);
  if (!keys.length) keys=['rules','code','tests','tools','claims'];
  if (o.all) keys=Object.keys(data);
  return keys.flatMap(k=>{
    const rows=data[k], limit=o.all||o.depth==='full'?rows.length:o.limit;
    const show=x=>typeof x==='string'?x:x.source+' '+(o.details||o.rules||o.all?x.line:x.line.slice(0,115)+(x.line.length>115?'…':''));
    return [k+' ('+rows.length+')',...rows.slice(0,limit).map(show),rows.length>limit?'  +'+(rows.length-limit)+' more (--depth full)':''];
  }).filter(Boolean);
}
cli(import.meta.url,()=>{
  const o=args('context');
  if(o.help) return console.log('context.mjs TOPIC|FILE [--brief --rules --tools --code --tests --related --all --changes --depth full --limit N --details --json]');
  const topic=o.words.join(' '), db=index(), data=lookup(db,topic);
  const branch=git('branch','--show-current')||git('rev-parse','--short','HEAD');
  if(o.brief){
    const brief=briefing(data,o.limit);
    return print(o,{branch,topic,...brief},[branch+' | '+topic,...summary(brief,{...o,all:true}),
      'Top hits only. Check full rules and dynamic readers.']);
  }
  const edits=o.changes?changed():[];
  print(o,{branch,topic,...data,edits},[branch+' | '+topic,...summary(data,o),...edits.map(f=>'changed '+f),
    'Search hits and static imports only. Verify causes and read all relevant rules.']);
});
