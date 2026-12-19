import {args,cli,print,git,ref,changed,doc,graph} from './ledger/common.mjs';
import {matches,termsFor} from './context.mjs';

export function intersections(a,b,db) {
  const B=new Set(b), same=a.filter(f=>B.has(f)), related=[];
  for (const f of a) for (const x of [...db.forward.get(f)??[],...db.reverse.get(f)??[]])
    if (B.has(x)) related.push([f,x]);
  return {same,related};
}
export function overview(target,topic) {
  const head=ref('HEAD'), other=ref(target), base=git('merge-base',head,other);
  const edits=changed(), local=changed(base);
  const incoming=git('diff','--name-only','--relative','-z',base,other,'--','.').split('\0').filter(Boolean);
  const claims=doc('STATUS.md').split(/\r?\n/).filter(s=>s.includes('sid:'));
  const terms=topic?termsFor(topic):null;
  const [ahead,behind]=git('rev-list','--left-right','--count',head+'...'+other).split(/\s+/).map(Number);
  const branches=git('worktree','list','--porcelain').split(/\r?\n/).filter(x=>x.startsWith('branch ')).map(x=>x.slice(18));
  return {branch:git('branch','--show-current')||head,head,target,other,base,ahead,behind,edits,local,incoming,branches,
    claims:claims.filter(c=>!terms||matches(c,terms)),...intersections(local,incoming,graph()),
    limitations:'Path overlap and direct static imports only. Check claims, data, tests and target worktree changes before merging.'};
}
cli(import.meta.url,()=>{
  const o=args('coordinate');
  if(o.help) return console.log('coordinate.mjs [status|branches|overlaps TOPIC|compatibility] [--compare REF] [--json]');
  const mode=o.words[0]??'status';
  if(!['status','branches','overlaps','compatibility'].includes(mode)) throw Error('Unknown mode '+mode);
  const r=overview(o.compare||o.target||'v2',o.words.slice(1).join(' '));
  const show=(title,x)=>title+' '+x.length+' '+x.slice(0,o.limit).map(a=>Array.isArray(a)?a.join(' ↔ '):a).join(', ');
  print(o,r,[r.branch+' vs '+r.target+'  ahead '+r.ahead+', behind '+r.behind,
    show('Uncommitted game paths',r.edits),show('Same paths',r.same),show('Direct links',r.related),
    mode==='branches'?r.branches.join('\n'):'',...r.claims,r.limitations]);
});
