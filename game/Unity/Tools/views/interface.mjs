import { society } from './society-ui.mjs';
import { transport, recordOverseas } from './transport-ui.mjs';
import * as sites from './industry-ui.mjs';
import { band as priceBand, fmtOf } from '../ui/kit/fmt.js';
import { entryLines } from '../ui/kit/tooltip.js';
import { industry, recordIndustry } from './industry-ui.mjs';
import { explain } from '../worker/explain/index.js';
import { reasonNamer, reasonText } from '../ui/kit/reasons.js';
import { gazetteOf, rivalWhy, SECTIONS, FACTOR_WORDS } from '../ui/screens/gazette.js';
import { linkLabel, humanize } from '../ui/screens/drawer-labels.js';
import { logRows, kindWord } from '../ui/screens/log.js';
import { createHistory } from '../worker/history.js';
import { whyTrail } from '../worker/why.js';
import { problems } from '../worker/why-problems.js';
import { dateOf, listServices } from '../core/state.js';
import { fedState } from '../core/people.js';
import { stapleGood, labourParams } from '../core/labour/params.js';

// Match Chrome's reason indices and per-kind retention. Only copy the
// weekly series used by cause chains and drawer trend lines. buildSnapshot would drain alerts.
const journals = new WeakMap();
export function recordJournal(sim, reasons, hhBuy) {
  recordOverseas(sim);
  recordIndustry(sim);
  const w=sim.world, t=sim.tables;
  const book=journals.get(sim) ?? {hist:createHistory({dims:w.dims,nServices:listServices(t).length}),notes:new Map(),known:new Set(),next:0};
  const {price,supply,demand,hhFill}=w.markets, g=stapleGood(t,labourParams(t));
  const fed=Float64Array.from(w.states.nation,(_,s)=>fedState(w,s,g>=0 && hhFill ? hhFill[s*w.dims.nGoods+g] : 1));
  // Same source fields and state grouping as worker/snapshot.js.
  const sOutput=new Float64Array(w.dims.nStates);
  for(const b of w.buildings) sOutput[b.state]+=(b.acct?.revenue??0)-(b.acct?.inputs??0);
  const {treasury,debt,outputYear}=w.nations;
  book.hist.push({week:w.week,reasons,arrays:{
    price,supply,demand,shippedIn:w.flows?.shippedIn,fed,treasury,debt,outputYear,sOutput,
    sPrice:w.services?.price,unrest:w.politics?.unrest,jobless:w.households?.jobless,
    conf:w.banks?.conf,rpWeek:w.research?.rate,standing:w.verdict?.standing??w.progress?.standing
  }});
  book.hhBuy=hhBuy;
  journals.set(sim,book);
}

// Notes are drained separately by the campaign desk, including forecasts.
export function recordNotes(sim, alerts) {
  const book=journals.get(sim);
  for (let i=0;i<alerts.length;i++) {
    const index=book.next++;
    book.notes.set(index,{...alerts[i],index});
    book.notes.delete(index-500);
    alerts[i]={...alerts[i],journalIndex:index};
  }
}

export function tradeRecords(sim,query={}) {
  return journals.get(sim)?.hist.reasons({limit:200,...query})??[];
}

function bandText(entry) {
  const b=entry.bandBar;
  if(!b || !Number.isFinite(b.at) || !(b.hi>b.lo)) return {};
  const fmt=fmtOf(entry.unit);
  const band=fmt(b.lo)+' … '+fmt(b.hi)+'  '+(b.at<b.lo?'▼ below the band':b.at>b.hi?'▲ above the band':'· inside the band');
  if(!(b.base>0) || !Number.isFinite(entry.value)) return {band};
  const r=entry.value/b.base, desc=priceBand(r), pc=Math.abs((r-1)*100);
  const change=pc<0.5?'at normal':pc.toFixed(pc<10?1:0)+'% '+(r>1?'above':'below')+' normal';
  return {band,headline:[desc.arrow,desc.word,'·',change,'('+fmt(b.base)+')'].join(' ')};
}
function journalView(sim,n,route,id,purchases) {
  const book=journals.get(sim), t=sim.tables, w=sim.world;
  const hist={...book.hist,alert:index=>book.notes.get(index)};
  const env={sim,me:n,hist,hhBuy:purchases??book.hhBuy};
  const name=reasonNamer(t), options={me:n,meId:t.nations.rows[n].id,name};
  const startYear=w.startYear??1836, date=dateOf(w.week,startYear);
  function trail(ref) {
    const result=whyTrail(env,ref);
    for(const link of result.links) if(link.alert) {
      link.label=book.notes.get(link.alert.index)?.info?.text??link.label;
    } else if(link.rec) {
      link.value=null;
      link.label=reasonText(link.rec,{name}).text;
      link.why=rivalWhy(link.rec.because);
    }
    for(const link of [...result.links,...result.also]) {
      if(!link.rec && !link.alert) link.label=humanize(link.label,t);
      if(link.value!=null && link.unit!=='word') link.formatted=fmtOf(link.unit)(link.value);
    }
    for(const b of result.because??[]) {
      b.label=FACTOR_WORDS[b.factor]??b.factor.replaceAll('_',' ');
      const v=b.value;
      b.text=(!Number.isFinite(v)?'':Math.abs(v)>=100?String(Math.round(v)):Math.abs(v)>=1?v.toFixed(1):v===0?'0':v.toFixed(3)).replace('-','−');
    }
    return result;
  }
  if(route==='why') {
    const report=problems(env);
    for(const group of report.groups) for(const item of group.rows) {
      item.formattedSize=fmtOf(item.unit)(item.size);
      for(const link of item.trail?.links??[]) {
        link.label=humanize(link.label,t);
        if(link.value!=null && link.unit!=='word') link.formatted=fmtOf(link.unit)(link.value);
      }
    }
    const latest=new Map();
    for(const note of book.notes.values()) {
      if(note.mine===false || !note.info?.bar || w.week-(note.week??0)>13) continue;
      latest.set(note.kind,note);
    }
    report.attention={};
    for(const note of latest.values()) {
      report.attention[note.index]=trail(note.whyRef??'alert:'+note.index);
    }
    return report;
  }
  if(route==='drawer') {
    if(/^(reason|alert|explain):/.test(id)) {
      try { return {trail:trail(id)}; }
      catch(error) { if(!error.message.includes('not held')) throw error; return {expired:true}; }
    }
    const entry=explain({...env,orders:sites.industryOrders?.(sim)},id||'balance:'+options.meId);
    let series;
    if(entry.spark) {
      try { series=hist.series({...entry.spark,weeks:26}); }
      catch(error) { series={error:error.message}; }
    }
    const linkTitles=Object.fromEntries((entry.links??[]).map(key=>[key,linkLabel(key,t)]));
    return {entry,display:entryLines(entry),series,linkTitles,...bandText(entry)};
  }
  if(route==='gazette') {
    const year=Number(id)||(date.month===0 && date.year>startYear ? date.year-1 : date.year);
    const from=(year-startYear)*52;
    const reasons=SECTIONS.flatMap(([,,,kinds])=>hist.reasons({kinds,from,limit:200}));
    const paper=gazetteOf(reasons,{...options,year,startYear});
    for(const c of paper.crises) if(c.ref) c.trail=trail(c.ref);
    return {paper,startYear,currentYear:date.year};
  }
  const all=hist.reasons({limit:200});
  const rows=id && id!=='alerts' ? hist.reasons({kinds:[id],limit:200}) : all;
  for(const row of rows) book.known.add(row.kind);
  const kinds=[...book.known].sort();
  const mine=new Set(logRows(rows,[],{...options,mineOnly:true}).map(r=>r.order));
  const records=logRows(rows,[],{...options,filter:id||'all'}).map(r=>({...r,mine:mine.has(r.order),word:kindWord(r.kind)}));
  return {kinds,words:kinds.map(kindWord),records,startYear};
}
export function interfaceView(sim,n,panel,purchases) {
  const [route, ...args] = panel.split('|');
  const id = args.join('|');
  const t = sim.tables, meId = t.nations.rows[n].id;
  if (['interests','radicals','oligs'].includes(route)) return society(sim,n,route);
  if (['freight','overseas'].includes(route)) return transport(sim,n,route);
  if (['state','site','good','olmarket','olgoods','registry'].includes(route)) return industry(sim,n,route,id,purchases);
  if (['log','gazette','why','drawer'].includes(route)) return journalView(sim,n,route,id,purchases);
  if (route === 'watch') {
    const w = sim.world, capital = t.states.index.get(t.nations.rows[n].capital);
    const s = w.states.nation[capital]===n ? capital : w.states.nation.indexOf(n);
    return {place:t.states.rows[s]?.name, stateId:t.states.rows[s]?.id,
      prices:s<0 ? {} : Object.fromEntries(t.goods.rows.map((g,i)=>[g.id,w.markets.price[s*t.goods.rows.length+i]]))};
  }
  throw Error('Unknown campaign screen '+route);
}
