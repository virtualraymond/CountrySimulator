import {proposeProduction} from './resources.mjs';
import {neverStored} from '../../core/market/stocks.js';
import {coverOf} from '../../core/market/curve.js';
export function propose(rows,tables,profile,previous=[],blocked=[]){
  const stocks=neverStored(tables),cover=coverOf(tables);
  const edits=new Map(previous.map(e=>[key(e),{...e}]));
  const sites=new Map(tables.startBuildings.rows.map(b=>[b.id,b]));
  const output=new Map();
  for(const m of tables.methods.rows){
    const type=m.id.split('.')[0],b=tables.buildings.rows[tables.buildings.index.get(type)];
    if(!b?.start)continue;
    for(const x of m.outputs??[])if(x.qty>0&&!output.has(x.good))output.set(x.good,{type,method:m.id,q:x.qty});
  }
  for(const r of rows){
    const state=tables.states.rows[r.state].id,good=r.good;
    const missing=r.home-r.homeGot+r.inputs-r.inputGot;
    if(missing<=0)continue;
    const weekly=r.homePosted+r.inputPosted;
    const g=tables.goods.index.get(good);
    if(!r.service&&g!==undefined&&!stocks[g]&&!tables.goods.rows[g].local){
      const id=key({kind:'stock',state,good}),prior=edits.get(id);
      if(prior?.locked)continue;
      const qty=Math.min(cover[g],profile.weeks??1.25,profile.maxWeeks??2)*weekly;
      if(qty>(prior?.qty??0))edits.set(id,{kind:'stock',state,good,weekly:Math.max(weekly,prior?.weekly??0),qty});
    }else{
      const prod=output.get(good);
      if(!prod)continue;
      const {type,method,q}=prod,site=sites.get(state+':'+type);
      const id=key({kind:'level',state,type}),prior=edits.get(id);
      if(prior?.locked)continue;
      const qty=Math.max(prior?.qty??0,Math.min((site?.levels??0)+(profile.maxAdded??10),Math.ceil(weekly/q)));
      if(qty>(site?.levels??0))edits.set(id,{kind:'level',state,type,method:site?.method??method,qty});
    }
  }
  for(const cell of blocked){
    const [state,good]=JSON.parse(cell);
    const change=edits.get(key({kind:'stock',state,good}));
    if(!change||change.locked)continue;
    const ceiling=Math.min(cover[tables.goods.index.get(good)],profile.maxWeeks??2);
    change.qty=Math.max(change.qty,ceiling*change.weekly);
  }
  for(const e of proposeProduction(rows,tables,profile,previous))edits.set(key(e),e);
  return [...edits.values()];
}
export function key(e){return JSON.stringify([e.kind,e.state,e.type??e.good,e.from,e.weeksLeft]);}
