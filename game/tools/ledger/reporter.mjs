// Node's test events avoid scraping locale-dependent TAP or sending successful test logs to chat.
import {relative} from 'node:path';
export default async function* report(events) {
  const results=[];
  for await (const {type,data:d} of events) {
    if (type!=='test:pass' && type!=='test:fail') continue;
    const e=d.details?.error, cause=e?.cause??e;
    if (e?.failureType==='subtestsFailed') continue;
    const file=d.file?relative(process.cwd(),d.file).replaceAll('\\','/'):'unknown';
    const state=d.skip?'skipped':d.todo?'todo':e||type==='test:fail'?'failed':'passed';
    const name=d.name.replace(process.cwd(),'').replaceAll('\\','/');
    const error=state==='failed'?[e?.failureType,cause?.code,cause?.message??e?.message??'unknown failure'].filter(Boolean).join(' '):undefined;
    results.push({file,name,state,error});
  }
  yield JSON.stringify(results)+'\n';
}
