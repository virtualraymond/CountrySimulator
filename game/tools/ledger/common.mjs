import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { parseArgs } from 'node:util';

export const game = fileURLToPath(new URL('../../', import.meta.url));
export const map = resolve(process.env.LON_MAP_DIR || join(homedir(),'OneDrive/Desktop/Kingdom Simulator/docs/ledger/map'));
export const workspace = resolve(map, '../../..');
export const read = path => readFileSync(path, 'utf8');
export const source = file => read(join(game,file));
export const doc = file => read(join(workspace,file));
export const main = url => !!process.argv[1] && resolve(process.argv[1]) === fileURLToPath(url);
export const commands = {
  'context':[['rules','tools','code','tests','related','all','changes'],['depth']],
  'coordinate':[['status','overlap','merge-readiness'],['compare','target']],
  'coverage':[['changed'],['base']],
  'verify':[['changed','full','data','generated','failures'],['screen','topic','baseline','results']],
  'tool-benchmark':[],
  'economy-audit':[['summary'],['dataset','nation','state','good']],
  'money-audit':[[],['nation','dataset']],
  'supply-chain':[[],['good','nation','state']]
};
export function optionsFor(command) {
  const [flags=[],strings=[]]=commands[command];
  const options = {};
  for (const f of ['json','details','help',...flags]) options[f]={type:'boolean'};
  for (const s of ['limit',...strings]) options[s]={type:'string'};
  return options;
}
export function args(command) {
  const {values,positionals} = parseArgs({options:optionsFor(command),allowPositionals:true});
  const limit = Number(values.limit ?? (values.details ? 25 : 5));
  if (!Number.isInteger(limit) || limit<1 || limit>1000) throw Error('Use --limit 1..1000');
  return {...values,limit,words:positionals};
}
export function cli(url, fn) {
  if (main(url)) Promise.resolve().then(fn).catch(e=>{console.error(e.message);process.exitCode=e.code==='ENOENT'||e.unavailable?3:2;});
}
export function git(...args) {
  return execFileSync('git',args,{cwd:game,encoding:'utf8',maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe']}).trimEnd();
}
export const files = () => git('ls-files','--cached','--others','--exclude-standard','-z').split('\0').filter(f=>f && existsSync(join(game,f)));
export function ref(name) {
  return git('rev-parse','--verify','--end-of-options',name+'^{commit}');
}
export function changed(base) {
  const tracked = git('diff','--name-only','-z','--relative',base || 'HEAD','--','.').split('\0');
  return [...new Set([...tracked,...git('ls-files','--others','--exclude-standard','-z').split('\0')].filter(Boolean))];
}
export function documents(dir, pattern) {
  return readdirSync(dir).filter(f=>pattern.test(f)).sort().map(f=>[f,read(join(dir,f))]);
}
export function imports(file, text) {
  const hits = text.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)['"](\.[^'"]+)['"]/g);
  return [...new Set([...hits].map(m=>posix.normalize(posix.join(posix.dirname(file),m[1]))))];
}
export function graph(names=files()) {
  const forward=new Map(), reverse=new Map(), contents=new Map();
  for (const f of names.filter(f=>/\.[cm]?js$/.test(f))) {
    const text=source(f), list=imports(f,text);
    contents.set(f,text);
    forward.set(f,list);
    for (const x of list) {
      if (!reverse.has(x)) reverse.set(x,[]);
      reverse.get(x).push(f);
    }
  }
  return {forward,reverse,contents};
}
export function dependents(reverse,roots) {
  const seen=new Set(roots);
  for (const f of seen) for (const x of reverse.get(f)??[]) seen.add(x);
  return [...seen].sort();
}
export function print(o,data,lines) {
  console.log(o.json ? JSON.stringify(data) : lines.filter(Boolean).join('\n'));
}
