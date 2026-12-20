// Imported from Runtime/views in the Windows player.
import { answerDetail } from '../worker/detail.js';
import { techUnlocks } from '../ui/kit/techunlocks.js';
import { dateOf } from '../core/state.js';
import { staticOf } from '../worker/snapshot.js';
import { readFileSync, existsSync } from 'node:fs';
import { TIER, treeOf } from '../core/research/tree.js';
import { researchable, innovationCapOf, QUEUE } from '../core/research/research.js';
import { licencePrice, ROYALTY, ROYALTY_W } from '../core/research/licences.js';

// Chrome still displays the catalog on maps without a running research system.
// The Aurelith package contains the same techs.json and its native layout.
function catalog(t) {
  const layout = new URL('../../aurelith.trees.json',import.meta.url);
  if (!existsSync(layout)) return null; // headless simulation package
  const {techs} = JSON.parse(readFileSync(new URL('../../aurelith.runtime.json',import.meta.url),'utf8'));
  const tables = {...t,techs:{...techs,index:new Map(techs.rows.map((row,i)=>[row.id,i]))}};
  return {
    catalog:Object.fromEntries(techs.rows.map(row=>[row.id,row])),
    trees:JSON.parse(readFileSync(layout,'utf8')),
    techs:techs.rows.filter(row=>row.tier!=='retired').map(row=>({
      id:row.id, known:false, open:false, needs:row.needs??[], missing:row.needs??[],
      base:TIER[row.tier], items:techUnlocks(tables,row.id).items, holders:[], rivals:[]
    })),
    queue:[], recent:[], limit:QUEUE, auto:false, methods:false
  };
}

// Remember discoveries seen in this campaign only, without writing to the save.
const visits = new WeakMap();
export function research(sim, n) {
  const {world:w, tables:t} = sim;
  const r = w.research;
  if (!r || !t.techs) return catalog(t);
  const tr = treeOf(t);
  const nation = t.nations.rows[n].id;
  const id = i => t.techs.rows[i].id;
  const known = (m,i) => w.nations.tech[m*tr.nT+i] === 1;
  const pending = new Set((r.orders ?? []).filter(o => o.nation === n).map(o => id(o.tech)));
  let queue = Array.from(r.queue.subarray(n*QUEUE,(n+1)*QUEUE)).filter(i=>i>=0).map(id);
  // The live study stays visible when orders edit the next settlement's queue.
  const studying = r.queue[n*QUEUE] >= 0 ? id(r.queue[n*QUEUE]) : null;
  const year = dateOf(w.week, w.startYear).year;
  const colours = staticOf(sim).nationColour;
  let auto = !!r.auto[n], methods = !!r.autoPM?.[n], submitted = false;
  // Reopening the desk before settlement must preserve already submitted edits.
  for (const cmd of sim.inbox ?? []) {
    if (cmd.nation !== nation || cmd.src === 'ai') continue;
    switch (cmd.kind) {
      case 'researchQueue': queue = [...cmd.args.ids]; break;
      case 'setResearchAuto': auto = !!cmd.args.on; break;
      case 'setAutoMethods': methods = !!cmd.args.on; break;
      case 'buyLicence': pending.add(cmd.args.tech); break;
      default: continue;
    }
    submitted = true;
  }
  const history = visits.get(w) ?? new Map();
  visits.set(w,history);
  const previous = history.get(n);
  const seen = new Set();
  const recent = previous?.recent.slice() ?? [];
  const techs = [];
  for (let i=0; i<tr.nT; i++) {
    if (!tr.real[i]) continue;
    const k = n*tr.nT+i;
    if (known(n,i)) {
      seen.add(id(i));
      if (previous && !previous.seen.has(id(i))) recent.unshift(id(i));
    }
    const {known:holders,economy,licence} = answerDetail({sim,me:n},{what:'tech',id:id(i)});
    const rivals = holders.filter(key=>key!==nation);
    const sellers = licence?.sellers ?? [];
    const items = techUnlocks(t,id(i)).items;
    techs.push({ id:id(i), rivals, holders, items, economy:economy.filter(x=>x.sites>0), ahead:studying===id(i) && year<t.techs.rows[i].decade, known:known(n,i), open:researchable(w,t,n,i),
      needs:Array.from(tr.needs[i],id), missing:Array.from(tr.needs[i]).filter(j=>!known(n,j)).map(id), base:tr.baseCost[i], cost:r.cost[k], progress:r.prog[k],
      price:licencePrice(t,i)/(w.nations.par?.[n] || 1), pending:pending.has(id(i)), sellers });
  }
  recent.length = Math.min(6,recent.length);
  history.set(n,{seen,recent});
  return { techs, recent, queue, studying, colours, auto, methods, submitted, limit:QUEUE, rate:r.rate[n], cap:innovationCapOf(w,n),
    pool:r.pool[n], royalty:ROYALTY, years:ROYALTY_W/52, treasury:w.nations.treasury[n] };
}
