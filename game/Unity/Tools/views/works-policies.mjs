import { ensureState } from '../core/fiscal/statebuild.js';
import { FISCAL, N_LINE, LINE } from '../core/fiscal/consts.js';

export function* worksPolicies(ctx,cmd) {
  const {world:w,tables}=ctx,f=w.fiscal,ai=w.ai,a=cmd.args??{};
  const n=tables?.nations?.index.get(cmd.nation);
  // ensureState replaces mis-sized legacy pause arrays. Read the effective
  // value without allocating any fields until the order is accepted.
  const previous=f?.worksPaused && f.worksPaused.length===w.dims?.nNations?f.worksPaused[n]??0:0;
  const packet={kind:cmd.kind,nation:cmd.nation,args:a,on:!!a.on,paused:!!a.paused,level:a.level,pace:a.pace,keep:a.keep,
    fiscal:!!f,invest:!!w.invest,ai:!!ai,autoBudget:!!ai?.autoBudget,autoBuild:!!ai?.autoBuild,
    forced:!!f?.forced?.[n],spending:w.nations?.publicSpending?.[n]??0,previous,treasury:w.nations?.treasury?.[n]??0,
    caps:FISCAL.CAP,paceMax:FISCAL.PACE_MAX,bufferWeeks:FISCAL.BUFFER_WEEKS};
  const r=yield {phase:'worksPolicies',packet};
  if (r.alert) { ctx.alert(r.alert); return; }
  if (r.banPrivate!==undefined) w.invest.banPrivate=r.banPrivate;
  if (r.worksPaused!==undefined || r.worksAutoPause!==undefined) {
    ensureState(w);
    if (r.worksAutoPause!==undefined) f.worksAutoPause[r.n]=r.worksAutoPause;
    if (r.worksPaused!==undefined) f.worksPaused[r.n]=r.worksPaused;
  }
  if (r.works!==undefined) f.works[r.n]=r.works;
  if (r.level!==undefined) f.level[r.n*N_LINE+LINE.WORKS]=r.level;
  for (const key of ['autoBudget','autoBuild']) if (r[key]!==undefined) {
    if (!ai[key]) ai[key]=new Uint8Array(w.dims.nNations);
    ai[key][r.n]=r[key];
  }
  if (r.pace!==undefined) { f.pace[r.n]=r.pace; f.keep[r.n]=r.keep; }
  if (r.reason) ctx.reason(r.reason);
}
