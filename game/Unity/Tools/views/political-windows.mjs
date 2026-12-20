import { L, NLG, LAW } from '../core/politics/consts.js';
import { profInfo } from '../core/politics/inputs.js';

const groups=[L.BANKING,L.MONETARY_STANDARD,L.POOR_RELIEF,L.LAND_REFORM];

export function* politicalWindows({world:w,tables},pin) {
  const p=w.politics, count=w.dims.nNations;
  const crisis=w.continent?.crisis?.lastWeek;
  const professions=profInfo(tables);
  const bytes=Buffer.allocUnsafe(23*count+4*pin.nS);
  let pos=0;
  for (let n=0;n<count;n++) {
    for (const group of groups) pos=bytes.writeInt32LE(p.window[n*NLG+group],pos);
    bytes[pos++]=p.prevPanic[n];
    bytes[pos++]=p.prevPhase[n];
    bytes[pos++]=p.prevCard[n];
    bytes[pos++]=w.banks?.panic?.[n]??0;
    bytes[pos++]=w.banks?.phase?.[n]??0;
    bytes[pos++]=w.central?.card?.[n]??0;
    bytes[pos++]=p.law[n*NLG+L.COMBINATION];
  }
  for (let s=0;s<pin.nS;s++) if (pin.famine[s]) pos=bytes.writeInt32LE(w.states.nation[s],pos);
  const result=yield {phase:'politicalWindows',packet:{
    count,week:w.week,duration:LAW.WINDOW_WEEKS,crisis,previous:p.prevCrisisWeek,
    panic:!!w.banks?.panic,phase:!!w.banks?.phase,card:!!w.central?.card,
    league:[professions.hands,professions.operatives,professions.mechanics],
    data:bytes.subarray(0,pos).toString('base64')
  }};
  if ('crisis' in result) p.prevCrisisWeek=result.crisis;
  for (const [n,i,until] of result.windows) p.window[n*NLG+groups[i]]=until;
  for (const [n,phase] of result.ended) {
    p.endedPhase[n]=phase;
    p.phaseEnd[n]=w.week;
  }
  if (w.banks?.panic) p.prevPanic.set(w.banks.panic);
  if (w.banks?.phase) p.prevPhase.set(w.banks.phase);
  if (w.central?.card) p.prevCard.set(w.central.card);
  for (const mod of result.mods) p.orgMods.push(mod);
  for (const memory of result.memory) p.memory.push(memory);
}
