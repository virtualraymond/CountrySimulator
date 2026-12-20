import { society } from './society-ui.mjs';
import { transport, recordOverseas } from './transport-ui.mjs';
import { industry, recordIndustry } from './industry-ui.mjs';
import { explain } from '../worker/explain/index.js';
import { reasonNamer, reasonText } from '../ui/kit/reasons.js';
import { gazetteOf, rivalWhy } from '../ui/screens/gazette.js';

// Like worker history, these records belong to one running game, never its save.
const journals = new WeakMap();
export function recordJournal(sim, reasons) {
  recordOverseas(sim);
  recordIndustry(sim);
  const rows = journals.get(sim) ?? [];
  for (const row of reasons ?? []) rows.push(row);
  if (rows.length > 4000) rows.splice(0, rows.length - 4000);
  journals.set(sim, rows);
}

export function interfaceView(sim,n,panel) {
  const [route, ...args] = panel.split('|');
  const id = args.join('|');
  const t = sim.tables, meId = t.nations.rows[n].id;
  if (['interests','radicals','oligs'].includes(route)) return society(sim,n,route);
  if (['freight','overseas'].includes(route)) return transport(sim,n,route);
  if (['state','site','good','olmarket','olgoods','registry'].includes(route)) return industry(sim,n,route,id);
  if (route === 'drawer' || route === 'why') {
    const entry = explain({sim,me:n}, id || 'balance:'+meId);
    return {entry};
  }
  const rows = journals.get(sim) ?? [], name = reasonNamer(t);
  if (route === 'gazette') {
    const year = Number(id) || 1836 + Math.floor(Math.max(0,sim.world.week-1)/52);
    return {paper:gazetteOf(rows,{year,me:n,meId,name})};
  }
  if (route === 'log') {
    const kinds = [...new Set(rows.map(r=>r.kind))].sort();
    const records = rows.filter(r=>!id || r.kind===id).slice(-200).reverse().map(r=>({
      week:r.week, kind:r.kind, text:reasonText(r,{name}).text, why:rivalWhy(r.because)
    }));
    return {kinds,records};
  }
  if (route === 'watch') {
    const w = sim.world, capital = t.states.index.get(t.nations.rows[n].capital);
    const s = w.states.nation[capital]===n ? capital : w.states.nation.indexOf(n);
    return {place:t.states.rows[s]?.name, stateId:t.states.rows[s]?.id,
      prices:s<0 ? {} : Object.fromEntries(t.goods.rows.map((g,i)=>[g.id,w.markets.price[s*t.goods.rows.length+i]]))};
  }
  throw Error('Unknown campaign screen '+route);
}
