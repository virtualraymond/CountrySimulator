// Read saved scores only. Asking for a panel must never close a year or score a campaign.
import { dateOf } from '../core/state.js';
import { archetypeId, GOALS, FORK_FROM, FORK_TO, goalPoints } from '../core/progress/paths.js';
import { WEIGHTS, EARLY_CAP } from '../core/progress/verdict.js';
import { answerDetail } from '../worker/detail.js';
import { DIPLO } from '../core/politics/consts.js';
import { fxRate, GOLD } from '../core/trade/tariffs.js';
import { reasonNamer, reasonText } from '../ui/kit/reasons.js';
import { rivalWhy } from '../ui/screens/gazette.js';

// Desktop equivalents of the two history queries in ui/screens/verdict.js.
// Retain snapshots of existing scores, never call the year-end scorer.
const histories=new WeakMap();
const causes=new Set(['bank.crisis','bank.panic','bond.default','bond.partial_default',
  'bond.reschedule','bond.default_spell','event.revolution','event.regime_fall']);
export function recordVerdict(sim,reasons=[]){
  const w=sim.world,v=w.verdict;
  const h=histories.get(sim)??{years:new Map(),events:[]};
  const month=!histories.has(sim)||dateOf(w.week-1,w.startYear).monthEnd;
  if(month&&w.week>=52&&v?.weight){
    h.years.set(dateOf(w.week,w.startYear).year,
      [v.total,...Object.keys(WEIGHTS).map(k=>v[k])].map(values=>values.slice()));
    if(h.years.size>64)h.years.delete(h.years.keys().next().value);
  }
  reasons.forEach((x,i)=>{
    // Drawer references use the complete week's list before filtering.
    if(['bank','bond','event'].includes(x.kind))h.events.push({...x,i:x.i??i});
  });
  if(h.events.length>400)h.events.splice(0,h.events.length-400);
  histories.set(sim,h);
}

function context(sim,n){
  const {world:w,tables:t}=sim,id=t.nations.rows[n].id;
  const h=histories.get(sim);
  function trend(index){
    const series=Array.from(h?.years??[],([year,values])=>({year,v:values[index][n]})).filter(x=>Number.isFinite(x.v));
    if(series.length<2)return null;
    const last=series.at(-1),first=series.find(x=>x.year>=last.year-5);
    return first===last?null:{from:first.year,d:last.v-first.v};
  }
  const name=reasonNamer(t);
  const priority=x=>x.kind==='bank'&&x.act==='crisis'?0:x.actor?.id===id?1:2;
  const events=(h?.events??[]).slice().reverse().filter(x=>causes.has(x.kind+'.'+x.act)&&priority(x)<2)
    .sort((a,b)=>priority(a)-priority(b)||b.week-a.week).slice(0,5).map(x=>{
      const {icon,text}=reasonText(x,{name});
      return {week:x.week,year:dateOf(x.week,w.startYear).year,icon,text,ref:`reason:${x.week}:${x.i}`,why:rivalWhy(x.because)};
    });
  // As in the browser, compare in gold and count every nation in the continental total.
  const outputs=t.nations.rows.map((_,i)=>(w.nations.outputYear?.[i]??0)*fxRate(w,i,GOLD));
  let counterweight=null;
  if(outputs[n]>0){
    let total=0,second=0,next=null;
    outputs.forEach((x,i)=>{
      if(x>0)total+=x;
      if(i!==n&&x>second){second=x;next=t.nations.rows[i].id;}
    });
    const lead=second>0?outputs[n]/second:Infinity,share=outputs[n]/total;
    const line=DIPLO.HEGEMON_NEXT,limit=DIPLO.HEGEMON_SHARE;
    const tone=lead>line||share>limit?'neg':lead>.8*line||share>.8*limit?'warn':'pos';
    counterweight={lead:Number.isFinite(lead)?lead:null,share,next,tone,line,limit,bonus:DIPLO.HEGEMON};
  }
  return {events,counterweight,trends:Array.from({length:7},(_,i)=>trend(i))};
}

export function verdict(sim, n) {
  const { world: w, tables } = sim;
  const p = w.progress, v = w.verdict;
  const year = dateOf(w.week, w.startYear).year;
  const scored = !!v?.weight && (w.week >= 52 || !!p?.over);
  const arch = p ? archetypeId(w, tables, n) : null;
  const fork = p?.fork?.[n] ?? -1;
  const pending = (sim.inbox ?? []).find(c => c.kind === 'choose_path' && c.nation === tables.nations.rows[n].id);
  const open = !!GOALS[arch] && fork < 0 && !pending && !p?.over && year >= FORK_FROM && year <= FORK_TO;
  const active = fork === 1 ? 1 : 0;
  // A new B choice is not reflected in the previous December's goal array.
  const goalsCurrent = scored && w.week >= 52 &&
    (active === 0 || p.forkWeek[n] < w.week - w.week % 52 || !!p.over);
  const paths = (GOALS[arch] ?? []).map((set, j) => set.map((g, i) => {
    const progress = j === active && goalsCurrent ? v.goal[n * 3 + i] : null;
    return { ...g, progress, points: progress == null ? null : goalPoints(progress) };
  }));
  const rows = [];
  if (scored) tables.nations.rows.forEach((nation, i) => {
    // The v1 save uses Int8Array. Recover Earth ranks 128–130 without changing the save.
    const rank = v.rank[i] < 0 && v.rank instanceof Int8Array ? v.rank[i] + 256 : v.rank[i];
    if (rank > 0 || i === n) rows.push({ id: nation.id, rank, grade: v.grade[i], total: v.total[i],
      standing: v.standing[i], scores: Object.keys(WEIGHTS).map(k => v[k][i]) });
  });
  rows.sort((a,b) => a.rank - b.rank);
  const mine = rows.find(row => row.id === tables.nations.rows[n].id);
  const ranked = rows.filter(row => row.rank > 0);
  const measures = Object.entries(WEIGHTS).map(([key, weight], j) => {
    if (!mine) return {key, weight};
    const score = mine.scores[j];
    const list = ranked.map(row => row.scores[j]).sort((a,b) => a-b);
    return {key, weight, score, median:list[Math.floor(list.length/2)] ?? null,
      rank: mine.rank ? 1 + list.filter(x => Math.round(x) > Math.round(score)).length : null,
      tied: mine.rank ? list.filter(x => Math.round(x) === Math.round(score)).length - 1 : 0 };
  });
  return { ...context(sim,n), pathsRunning:p?.archetype!=null, present:!!v?.weight, year, scored, arch, fork, active, open, pending: pending?.args?.set ?? null,
    from: FORK_FROM, to: FORK_TO, paths, rows, measures, ranked: ranked.length,
    over: p?.over?.kind ?? null, earlyCap: EARLY_CAP, endLine: v?.endLine ?? '',
    marks: p?.marks?.[n] ?? 0, goalPts: scored ? v.goalPts[n] : null,
    workPts: scored ? v.workPts[n] : null, risk: answerDetail({sim,me:n}, {what:'losses'}) };
}
