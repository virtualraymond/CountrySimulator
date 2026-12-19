import { performance } from 'node:perf_hooks';
import {args,cli,print} from './ledger/common.mjs';
import {index,lookup,summary} from './context.mjs';

// Measure retrieval volume, never claim these character counts are billed tokens.
export const tasks = [
  ['investment','core/finance/investment.js'],['pricing','core/market/clearing.js'],
  ['peasants','core/households.js'],['labour','core/labour/market.js'],['trade','core/trade/'],
  ['construction','core/finance/construction.js'],['government','core/fiscal/'],
  ['technology','core/research/'],['banking','core/finance/banks.js'],['needs','core/households.js']
];
cli(import.meta.url,()=>{
  const o=args('tool-benchmark');
  if(o.help) return console.log('tool-benchmark.mjs [--limit N] [--json]');
  const start=performance.now(), db=index(), setupMs=Math.round(performance.now()-start);
  const measurements=tasks.map(([topic,required])=>{
    const begin=performance.now(), data=lookup(db,topic);
    const volume=x=>summary(data,x).join('\n').length;
    const compact=volume(o), expanded=volume({...o,details:true,depth:'full'});
    return {topic,compact,expanded,required,hit:data.code.slice(0,o.limit).some(f=>f.startsWith(required)),
      ms:Math.round(performance.now()-begin)};
  });
  const unit='Characters returned for default sections versus expanded sections. No token or accuracy estimate.';
  print(o,{unit,setupMs,measurements},[unit,'Index ms '+setupMs,...measurements.map(x=>
    [x.topic,x.compact+'/'+x.expanded,x.hit?'matched':'review '+x.required,x.ms+'ms'].join(' '))]);
});
