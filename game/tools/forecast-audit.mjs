import { args,dataset,report } from './diagnostics/io.mjs';
import { forecasts,errors } from './diagnostics/returns.mjs';
const o=args('forecast-audit RUN [--window 4|13|26|52]. Per-level balance after opening, weekly. --nation filters by investor.');
const d=dataset(o.dataset??o.p[0]),window=Number(o.window??13);
const rows=forecasts(d.read(o),window,o);
const statuses=Object.fromEntries(Object.entries(Object.groupBy(rows,x=>x.status)).map(([k,v])=>[k,v.length]));
const comparable=rows.filter(x=>!x.shared&&!x.resized&&!x.methodChanged);
report(o,{ledger:d.meta.pass,window,statuses,scope:'Original balance minus observed weekly profit per level. Shared profits cannot identify marginal returns. Incomplete rows have cumulative amounts. Delay uses commitment week.',
  standalone:errors(comparable),sharedDiscrepancy:errors(rows.filter(x=>x.shared)),byType:Object.fromEntries(Object.entries(Object.groupBy(comparable,x=>x.type)).map(([k,v])=>[k,errors(v)]))},
  rows.sort((a,b)=>Math.abs(b.gap??0)-Math.abs(a.gap??0)));
