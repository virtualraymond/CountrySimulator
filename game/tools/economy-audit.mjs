import {args,cli,print} from './ledger/common.mjs';
import {dataset} from './diagnostics/io.mjs';

export function summarize(frames,o={}) {
  const markets=new Map(),labour=new Map(),industries=new Map();
  const match=x=>(!o.state||x.state===o.state)&&(!o.nation||x.nation===o.nation);
  let weeks=0;
  for(const frame of frames) {
    weeks++;
    if(!frame.markets) throw Object.assign(Error('No order books in this profile.'),{unavailable:true});
    for(const m of frame.markets) {
      if(!match(m)||(o.good&&o.good!==m.good)) continue;
      const id=[m.nation,o.state,m.good].filter(Boolean).join('/');
      const x=markets.get(id)??{id,wanted:0,got:0,household:0,householdGot:0,refill:0,rejected:0,trade:0,
        made:0,imports:0,exports:0,shortWeeks:new Set()};
      for(const a of m.buyers) {
        if(a.actor==='trader'){x.trade+=a.eligible;continue;}
        x.wanted+=a.current; x.got+=a.currentGot; x.refill+=a.refill; x.rejected+=a.posted-a.eligible;
        if(a.actor==='household'){x.household+=a.current;x.householdGot+=a.currentGot;}
        if(a.current-a.currentGot>1e-7) x.shortWeeks.add(frame.week);
      }
      x.made+=m.made;x.imports+=m.imports;x.exports+=m.exports;
      markets.set(id,x);
    }
    for(const g of frame.groups??[]) if(match(g)&&g.labourForce) {
      const a=labour.get(g.nation)??{nation:g.nation,workerWeeks:0,idleWeeks:0};
      a.workerWeeks+=g.workers;a.idleWeeks+=g.jobless;labour.set(g.nation,a);
    }
    for(const b of frame.buildings??[]) if(match(b)&&!b.plot) {
      const id=b.nation+'/'+b.type;
      const r=industries.get(id)??{id,profit:0,levelWeeks:0,lossWeeks:0};
      r.profit+=b.acct.profit;r.levelWeeks+=b.levels;
      if(b.acct.profit<0)r.lossWeeks++;
      industries.set(id,r);
    }
  }
  if(!markets.size) throw Error('No market records in this selection');
  const rows=[...markets.values()].map(x=>({...x,shortWeeks:x.shortWeeks.size,
    unmetPerWeek:(x.wanted-x.got)/weeks,fill:x.wanted?x.got/x.wanted:null,
    householdFill:x.household?x.householdGot/x.household:null}));
  rows.sort((a,b)=>(a.fill??1)-(b.fill??1)||b.shortWeeks-a.shortWeeks);
  return {weeks,rows,labour:[...labour.values()].map(x=>({...x,idle:x.workerWeeks?x.idleWeeks/x.workerWeeks:null})),
    industries:[...industries.values()]};
}
cli(import.meta.url,()=>{
  const o=args('economy-audit');
  if(o.help) return console.log('economy-audit.mjs RUN [--nation ID --state ID --good ID --limit N --json]');
  const d=dataset(o.dataset??o.words[0]), result=summarize(d.read(),o);
  const active=result.rows.filter(x=>x.wanted>0), misses=active.filter(x=>x.shortWeeks>0);
  const pct=x=>x===null?'n/a':(100*x).toFixed(1)+'%';
  const scope='Recorded markets only. Domestic transfers can appear on both sides. Labour and profits cover the selected area across goods.';
  print(o,{...result,scope,ledger:d.meta.pass,selection:d.meta.selection,profile:d.meta.profile},[
    d.meta.profile+' '+d.meta.selection+' | '+result.weeks+' weeks, scenario passed '+d.meta.pass,
    misses.length+' of '+active.length+' active markets missed recurring orders. Lowest fill first.',
    ...misses.slice(0,o.limit).map(x=>x.id+' '+pct(x.fill)+' household '+pct(x.householdFill)+' unfilled/week '+
      x.unmetPerWeek.toFixed(1)+' affected weeks '+x.shortWeeks),
    'Wage worker unemployment '+result.labour.map(r=>r.nation+' '+pct(r.idle)).join(', '),
    'Industries with cumulative losses '+result.industries.filter(x=>x.profit<0).length,scope]);
  if(!d.meta.pass)process.exitCode=1;
});
