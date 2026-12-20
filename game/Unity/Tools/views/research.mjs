// Imported from Runtime/views in the Windows player.
import { dateOf } from '../core/state.js';
import { staticOf } from '../worker/snapshot.js';
import { treeOf } from '../core/research/tree.js';
import { researchable, innovationCapOf, QUEUE } from '../core/research/research.js';
import { licencePrice, ROYALTY, ROYALTY_W } from '../core/research/licences.js';

export function research(sim, n) {
  const {world:w, tables:t} = sim;
  const r = w.research;
  if (!r || !t.techs) return null;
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
  const techs = [];
  for (let i=0; i<tr.nT; i++) {
    if (!tr.real[i]) continue;
    const k = n*tr.nT+i;
    const rivals = [], sellers = [];
    for (let m=0; m<w.dims.nNations; m++) {
      if (m === n || !known(m,i)) continue;
      rivals.push(t.nations.rows[m].id);
      if (!known(n,i) && (w.nations.patents?.[m] ?? 1) !== 0 && r.sells?.[m] !== 0)
        sellers.push(t.nations.rows[m].id);
    }
    techs.push({ id:id(i), rivals, ahead:studying===id(i) && year<t.techs.rows[i].decade, known:known(n,i), open:researchable(w,t,n,i),
      needs:Array.from(tr.needs[i],id), missing:Array.from(tr.needs[i]).filter(j=>!known(n,j)).map(id), base:tr.baseCost[i], cost:r.cost[k], progress:r.prog[k],
      price:licencePrice(t,i)/(w.nations.par?.[n] || 1), pending:pending.has(id(i)), sellers });
  }
  return { techs, queue, studying, colours, auto, methods, submitted, limit:QUEUE, rate:r.rate[n], cap:innovationCapOf(w,n),
    pool:r.pool[n], royalty:ROYALTY, years:ROYALTY_W/52, treasury:w.nations.treasury[n] };
}
