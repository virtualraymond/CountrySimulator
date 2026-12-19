import {args,cli,print} from './ledger/common.mjs';
import {dataset} from './diagnostics/io.mjs';

export function reconcile(ledger,nation) {
  if(!ledger?.nations?.length||!ledger.gold) throw Object.assign(Error('Observation lacks the finance ledger.'),{unavailable:true});
  const delta=(x,expected)=>{
    const residual=x.end-expected,relative=Math.abs(residual)/Math.max(1,Math.abs(x.end));
    if(!Number.isFinite(relative)) throw Error('Incomplete balance '+(x.id??'gold'));
    return {...x,expected,residual,relative,ok:relative<=1e-6};
  };
  const rows=ledger.nations.filter(x=>!nation||x.id===nation).map(x=>
    delta(x,x.start+x.created-x.destroyed+x.crossIn-x.crossOut+x.injected+x.subsist));
  if(!rows.length) throw Error('Unknown nation '+nation);
  const g=ledger.gold, gold=delta(g,g.start+g.made+g.injected+g.purses);
  return {rows,gold,ok:ledger.ok===true&&gold.ok&&rows.every(x=>x.ok)};
}
cli(import.meta.url,()=>{
  const o=args('money-audit');
  if(o.help) return console.log('money-audit.mjs RUN [--nation ID --json] reconciles the full observed year.');
  const d=dataset(o.dataset??o.words[0]);
  const result=reconcile(d.meta.ledger,o.nation);
  result.ok&&=d.meta.pass===true;
  const fmt=x=>Number(x.toPrecision(7));
  print(o,result,['Whole run, local currency per country. Gold covers the world.',
    ...result.rows.map(r=>r.id+' start '+fmt(r.start)+' created '+fmt(r.created)+' subsistence '+fmt(r.subsist)+
      ' destroyed '+fmt(r.destroyed)+' net cross-border '+fmt(r.crossIn-r.crossOut)+' injected '+fmt(r.injected)+
      ' end '+fmt(r.end)+' residual '+fmt(r.residual)),
    'Gold residual '+fmt(result.gold.residual),result.ok?'Reconciled':'Check ledger and scenario failures']);
  if(!result.ok) process.exitCode=1;
});
