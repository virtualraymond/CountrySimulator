import { args,dataset,report } from './diagnostics/io.mjs';
import { violations } from './diagnostics/analysis.mjs';
const o=args('invariants RUN [--all] checks the full captured population. The scenario ledger covers uncaptured cells.');
const d=dataset(o.dataset??o.p[0]), issues=[...d.meta.breaks];
let prev;
for(const f of d.read()){
  issues.push(...violations(f,prev));prev=f;
}
report(o,{ledger:d.meta.pass,profile:d.meta.profile,checks:['scenario ledger','finite totals',...(prev.markets?['orders','stocks from week 2','commitments']:[]),...(prev.groups?['labour']:[])]},issues);
if(issues.length||!d.meta.pass)process.exitCode=1;
