import { readFileSync, writeFileSync, mkdirSync, realpathSync } from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { tmpdir } from 'node:os';
import { gzipSync, gunzipSync } from 'node:zlib';
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';

export const schema = 2;
export const digest = data => createHash('sha256').update(data).digest('hex');
export function optionsFor(name) {
  const filters='nation state good building week';
  const accepted={
    inspect:'nation state population building report from to metric',
    observe:'profile scenario seed good state nation building',
    compare:filters+' metric',convergence:filters+' dataset metric target tolerance',
    explain:filters+' dataset','forecast-audit':filters+' dataset window',
    invariants:'dataset',stress:'domain','v3-reference':'root'
  }[name];
  if(accepted==null)throw Error('Unknown command '+name);
  const options = {};
  for (const key of ['help','full','json',...(['inspect','v3-reference'].includes(name)?['compact']:[]),...(name==='stress'?['all','all-fixtures']:name==='invariants'?['all']:[])]) options[key]={type:'boolean'};
  for (const key of (accepted+' limit').split(' ')) options[key]={type:'string'};
  return options;
}
export function args(usage, argv = process.argv.slice(2)) {
  const options=optionsFor(usage.split(' ')[0]);
  const {values:v,positionals:p}=parseArgs({args:argv, options, allowPositionals:true});
  if (v.help) {
    console.log(usage+'\nOptions: '+Object.keys(options).map(k=>'--'+k).join(' '));
    process.exit(0);
  }
  if (v.week && !/^\d+(-\d+)?$/.test(v.week)) throw Error('Use --week N or N-M');
  const [lo,hi=lo]=v.week?.split('-').map(Number) ?? [1,Infinity];
  const limit=Number(v.limit??10);
  if (!(hi>=lo && lo>0 && Number.isSafeInteger(limit) && limit>0)) throw Error('Invalid week or limit');
  return {...v,p,lo,hi,limit:v.full?Infinity:limit};
}
export function report(o, summary, rows=[]) {
  console.log(JSON.stringify({ ...summary, totalRows:rows.length, omitted:Math.max(0,rows.length-o.limit),rows:rows.slice(0,o.limit) },null,o.json?0:2));
}
export function outputPath(name) {
  if (!/^[\w-]+$/.test(name??'')) throw Error('Supply a fresh run name (letters, digits, _ or -)');
  const id=(process.env.CODEX_THREAD_ID??String(process.pid)).replace(/[^\w-]/g,'');
  const parent=join(tmpdir(),'lon-'+id);
  mkdirSync(parent,{recursive:true});
  const rel=relative(realpathSync(tmpdir()),realpathSync(parent));
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw Error('Unsafe output path');
  const dir=join(parent,name);
  mkdirSync(dir);
  return dir;
}
export function writeWeek(dir, frame) {
  const bytes=gzipSync(JSON.stringify(frame,(_,v)=>{
    if (ArrayBuffer.isView(v)) return Array.from(v);
    if (v instanceof Map) return [...v];
    if (v===Infinity && ['room','free','limit','ret'].includes(_)) return 'unbounded';
    if (typeof v==='number'&&!Number.isFinite(v)) throw Error('Nonfinite observation at '+_);
    return v;
  }),{level:1});
  writeFileSync(join(dir,frame.week+'.json.gz'),bytes,{flag:'wx'});
  return digest(bytes);
}
export function dataset(path) {
  if (!path) throw Error('Pass a completed observation directory');
  const dir=resolve(path), meta=JSON.parse(readFileSync(join(dir,'index.json'),'utf8'));
  if (meta.schema!==schema || !meta.weeks?.length || meta.weeks.length!==meta.duration) throw Error('Incomplete or incompatible observation');
  return {meta,*read(o={}) {
    if ((o.lo??1)>meta.duration || (Number.isFinite(o.hi)&&o.hi>meta.duration)) throw Error('Week outside observation');
    for (let i=1;i<=meta.duration;i++) {
      if (i<(o.lo??1)||i>(o.hi??Infinity)) continue;
      const bytes=readFileSync(join(dir,i+'.json.gz'));
      if (digest(bytes)!==meta.weeks[i-1]) throw Error('Damaged observation week '+i);
      const frame=JSON.parse(gunzipSync(bytes));
      if (frame.week!==i) throw Error('Wrong week');
      yield frame;
    }
  }};
}
export const match=(x,o)=> (!o.state||x.state===o.state)&&(!o.nation||x.nation===o.nation);
export function compatible(a,b) {
  const mismatch=['schema','runtime','scenario','start','tables','duration','profile','selection'].filter(k=>a[k]!==b[k]);
  if (mismatch.length) throw Error('Incomparable datasets: '+mismatch.join(', '));
}
export const close=(a,b)=>Math.abs(a-b)<=1e-7*Math.max(1,Math.abs(a),Math.abs(b));
export const sum=(xs,k)=>xs.reduce((s,x)=>s+x[k],0);
export const pct=(got,want)=>want>0?100*got/want:null;
