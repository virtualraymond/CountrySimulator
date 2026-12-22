// node Unity/NativeSessionChecks/queue.mjs CONTENT [--source CampaignDesk.cs] [--session CampaignSession.cs] [--measure] [--build-only]
// Compile the selected desk members against the real session. CSV goes to stdout.
import {execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {parseArgs} from 'node:util';

const {values,positionals}=parseArgs({allowPositionals:true,options:{
  source:{type:'string'},session:{type:'string'},measure:{type:'boolean'},'build-only':{type:'boolean'}
}});
if(positionals.length!==1)throw new Error('Expected CONTENT');
const content=resolve(positionals[0]);
const here=import.meta.dirname;
const source=resolve(values.source??join(here,'../Assets/Player/CampaignDesk.cs'));
const session=resolve(values.session??join(here,'../Assets/Player/CampaignSession.cs'));
const read=file=>readFileSync(file,'utf8');

// Preserve offsets while hiding comments, character literals and string contents.
function mask(text){
  const out=text.split('');
  let i=0;
  function skip(){
    if(text[i]!=='\n' && text[i]!=='\r')out[i]=' ';
    i++;
  }
  function literal(){
    const start=i;
    const prefix=text.slice(i,i+3).match(/^(?:\$@|@\$|@|\$)?["']/)?.[0];
    if(!prefix)return false;
    const quote=prefix.at(-1),verbatim=prefix.includes('@'),interpolated=prefix.includes('$');
    for(let n=0;n<prefix.length;n++)skip();
    while(i<text.length){
      if(!verbatim && text[i]==='\\'){skip();if(i<text.length)skip();continue;}
      if(text[i]===quote){
        skip();
        if(verbatim && text[i]===quote){skip();continue;}
        return true;
      }
      if(interpolated && text[i]==='{'){
        skip();
        if(text[i]==='{'){skip();continue;}
        let depth=1;
        while(i<text.length && depth){
          if(comment() || literal())continue;
          if(text[i]==='{')depth++;
          if(text[i]==='}')depth--;
          skip();
        }
        continue;
      }
      skip();
    }
    throw new Error('Unclosed literal at '+start);
  }
  function comment(){
    if(text.startsWith('//',i)){
      while(i<text.length && text[i]!=='\n')skip();
      return true;
    }
    if(text.startsWith('/*',i)){
      const end=text.indexOf('*/',i+2);
      if(end<0)throw new Error('Unclosed comment');
      while(i<end+2)skip();
      return true;
    }
    return false;
  }
  while(i<text.length){
    if(comment() || literal())continue;
    i++;
  }
  return out.join('');
}

function members(text){
  const clean=mask(text);
  const declaration=/\bclass\s+CampaignScreen\b/.exec(clean);
  if(!declaration)throw new Error('Missing CampaignScreen');
  const first=clean.indexOf('{',declaration.index);
  const result=new Map();
  let start=first+1,depth=0,paren=0,bracket=0;
  function record(end){
    const header=clean.slice(start,end).trim();
    const head=header.split(/=>|[={;]/,1)[0].trim();
    const name=head.match(/\bclass\s+(\w+)|\bstruct\s+(\w+)|\b(\w+)\s*\(|\b(\w+)$/);
    if(name){
      const key=name.slice(1).find(Boolean);
      const offset=start+clean.slice(start,end).search(/\S/);
      const body=text.slice(offset,end);
      if(!result.has(key))result.set(key,[]);
      result.get(key).push(body);
    }
    start=end;
  }
  for(let i=start;i<clean.length;i++){
    const c=clean[i];
    if(c==='{'){depth++;continue;}
    if(c==='}'){
      if(!depth)break;
      depth--;
      if(!depth && !paren && !bracket){
        const header=clean.slice(start,clean.indexOf('{',start));
        // Initializers and expression-bodied switch members end in a semicolon.
        if(!/=/.test(header.replace(/\([^()]*\)/g,'')))record(i+1);
      }
      continue;
    }
    if(depth)continue;
    if(c==='(')paren++;
    if(c===')')paren--;
    if(c==='[')bracket++;
    if(c===']')bracket--;
    if(c===';' && !paren && !bracket)record(i+1);
  }
  return result;
}

const desk=members(read(source));
const sibling=resolve(dirname(source),'../Interface/CampaignFrame.cs');
const frame=members(read(existsSync(sibling)?sibling:join(here,'../Assets/Interface/CampaignFrame.cs')));
const parts=[];
function take(collection,name,optional=false){
  const matches=collection.get(name)??[];
  if(!matches.length && optional)return false;
  if(matches.length!==1)throw new Error(`Expected one ${name}, found ${matches.length}`);
  parts.push(matches[0]);
  return true;
}
for(const name of ['CancelNavigation','Defer','QueueAction','Ready','PendingEarlyReport',
  'EarlyOrdersMatch','ClearEarlyRequest','TryShowEarlyReport','Update','Step','StoredReports','Mount',
  'HeldOrders','PreparedMenus','PrepareReport','ReadReport'])
  take(desk,name);
const modern=take(desk,'EarlyReports',true);
const eligible=take(desk,'EarlyReport',true);
take(desk,'actionsWaiting',true);
const mapping=take(desk,'ReportSource',true);
take(desk,'PanelSource',true);
const go=desk.get('Go')??frame.get('Go');
if(go?.length===1 && (!/\bEarlyReport\s*\(/.test(go[0]) || eligible) &&
    (!/\bReportSource\s*\(/.test(go[0]) || mapping)){
  parts.push(go[0]);
}else{
  // An exported old desk may have only the current frame beside it.
  parts.push(`void Go(string route){
    bool early=stepping && automaticStep && (route=="markets" || route=="budget" && lastBudgetTab!=3);
    if(!early && route!="desk" && Defer(()=>Go(route),route=="markets"?"market-panel":route))return;
    Open(route);
  }`);
}
if(!mapping)parts.push(`string ReportSource(string name,string state)=>
  name=="trade" && state==null?"trade-summary":
  name=="budget" && state==null && lastBudgetTab!=3?"budget-overview":PanelSource(name,state);`);
if(!eligible)parts.push('static bool EarlyReport(string source)=>source is "budget-overview" or "market-panel";');
if(modern!==eligible)throw new Error('Incomplete EarlyReports implementation');

const parent=join(tmpdir(),process.env.CODEX_THREAD_ID??'ledger-session');
mkdirSync(parent,{recursive:true});
const root=mkdtempSync(join(parent,'desk-'));
const obj=join(root,'obj'),bin=join(root,'bin');
mkdirSync(obj);
const generated=join(obj,'Navigation.g.cs');
const options={cwd:here,windowsHide:true,stdio:'inherit'};
try{
  writeFileSync(generated,`using System;
using System.Linq;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using Ledger.Player;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
partial class NavigationDesk {
${parts.join('\n')}
}
`);
  execFileSync('dotnet',['build','NativeSessionChecks.csproj','-c','Release','-o',bin,
    '-p:IntermediateOutputPath='+obj+'/', '-p:QueueSource='+generated,
    '-p:SessionSource='+session,'-p:SlotsOnly=false'],
    {...options,stdio:values.measure?['inherit',2,2]:'inherit'});
  if(!values['build-only'])execFileSync('dotnet',[join(bin,'NativeSessionChecks.dll'),root,content,'queue',
    ...(values.measure?['--measure']:[])],options);
}finally{
  rmSync(root,{recursive:true,force:true});
}
