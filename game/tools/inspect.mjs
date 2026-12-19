import { args,report } from './diagnostics/io.mjs';
import { snapshot,summarize,units,changes } from './diagnostics/snapshot.mjs';

const o=args('inspect SAVE|RUN [SAVE|RUN] --report '+Object.keys(units).join('|')+
  ' [--nation ID] [--state ID] [--building TYPE | --population PROFESSION] [--from WEEK --to WEEK]. --compact with --metric shows one column for a single snapshot. One RUN with both weeks compares within the run. Defaults to last recorded week.');
try {
  if(o.p.length<1||o.p.length>2)throw Error('Supply one or two snapshots');
  o.report??=o.building?'ownership':'radicals';
  const [first,second]=o.p;
  const a=await snapshot(first,o.from),left=summarize(a,o);
  const metric=o.metric??({radicals:'radicals',employment:'employed',wages:'wage',needs:o.population?'foodFill':'spending',
    ownership:'levels',taxes:'head',construction:'sites'})[o.report];
  const unit=o.population&&o.report==='needs'?'head-weighted staple fill fraction, heads in thousands':
    o.building&&o.report==='wages'?'base weekly wage per farmhand-equivalent staff unit':units[o.report];
  const info={report:o.report,unit,metric,start:a.info};
  let rows=left;
  if(second||o.to!=null){
    const b=await snapshot(second??first,o.to);
    for(const key of ['tables','selection','profile','scenario'])
      if(a.info[key]!==b.info[key])throw Error('Incompatible '+key);
    if(!a.info.tables||!b.info.tables)throw Error('Missing table identity');
    info.end=b.info;
    info.order='Absolute change in '+metric+'. Missing evidence is null.';
    rows=changes(left,summarize(b,o),metric);
  }else rows.sort((x,y)=>y[metric]-x[metric]);
  if(!rows.length)throw Error('No matching evidence for '+o.report);
  if(!rows.some(r=>Object.hasOwn(r.delta??r,metric))||metric==='nation')throw Error('Unavailable metric '+metric);
  if(o.compact&&!o.json&&!info.end){
    const keys=o.metric?['nation',metric]:[...new Set(rows.flatMap(Object.keys))];
    console.log('week '+a.info.week+' '+(metric==='radicalShare'&&o.metric?'fraction':unit)+' | '+Math.min(o.limit,rows.length)+'/'+rows.length+' | '+(a.info.axesSource??a.info.selection));
    console.log(keys.join(' '));
    for(const r of rows.slice(0,o.limit))console.log(keys.map(k=>r[k]??'-').join(' '));
  }else report(o,info,rows);
}catch(e){console.error(e.message);process.exitCode=2}
