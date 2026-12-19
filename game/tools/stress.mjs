import { spawnSync } from 'node:child_process';
import { args } from './diagnostics/io.mjs';
const o=args('stress [DOMAIN | --all-fixtures] runs existing Node test fixtures, never the scenario CLI.');
const domains={
  pricing:['p1-clearing','price-forecast'],production:['p1-production','method-staff'],
  labour:['audit-labour','invest-reservation'],migration:['p4-pop'],households:['p4-labour','p1-rationing'],
  investment:['invest-sellthrough','audit-investment'],construction:['construction-sector','collapse-construction'],
  trade:['p2-traders-transit','trade-joint-booking'],finance:['p3-banks','p3-centralbank-bonds'],
  government:['p5-budget'],technology:['p6-research','auto-methods'],ownership:['p10-owner-rules','p3-firms'],
  agriculture:['plot-settle','p2-overseas'],ai:['ai-freight','p7-ai']
};
const name=o.p[0]??o.domain, all=o.all||o['all-fixtures'];
if(!all&&!Object.hasOwn(domains,name))throw Error('Choose '+Object.keys(domains).join(', '));
const files=new Set(['diagnostics-analysis',...(all?Object.values(domains).flat():domains[name])]);
const child=spawnSync(process.execPath,['--test','--test-reporter=spec',...[...files].map(x=>'tests/'+x+'.test.js')],
  {cwd:new URL('../',import.meta.url),encoding:'utf8',maxBuffer:16*1024*1024});
if(child.error)throw child.error;
const lines=child.stdout.split(/\r?\n/).filter(l=>!l.startsWith('✔'));
const output=child.status?lines.slice(-60).join('\n'):lines.slice(-10).join('\n');
console.log(o.json?JSON.stringify({files:[...files],status:child.status,output,stderr:child.stderr}):output+child.stderr);
process.exitCode=child.status??1;
