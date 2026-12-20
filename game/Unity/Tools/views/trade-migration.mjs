import { encodeValue } from '../saves/codec.js';
import { LAW_CAPS, NEVER_CHANGED } from '../core/trade/tariffs.js';

export function tradeMigrationInputs(world,tables,filled) {
  const nat=world.nations,legacy=filled.includes('nations.tariffImp');
  return encodeValue({
    goods:world.dims.nGoods,laws:nat.tariffLevel,imports:nat.tariffImp,exports:nat.tariffExp,
    caps:LAW_CAPS,never:NEVER_CHANGED,legacy,reset:filled.includes('trade.soldAvg'),
    exceptions:legacy?world.trade?.exceptions?.map(e=>[e.kind??null,
      tables.nations.index.get(e.nation)??-1,tables.goods.index.get(e.good)??-1]):undefined,
    aimed:world.ai?.aimed?.map(a=>a.n??null),
    wars:world.diplo?.warPts?.map(w=>w.importer??null)
  });
}

export function applyTradeMigration(world,reply) {
  const nat=world.nations;
  const retained=(list,indices)=>indices.map(i=>list[i]);
  if(reply.exceptions) world.trade.exceptions=retained(world.trade.exceptions,reply.exceptions);
  for(const [key,edits] of [['tariffImp',reply.imports],['tariffExp',reply.exports]]) {
    for(const [i,value,week] of edits) {
      nat[key][i]=value;
      if(week!=null) nat[key+'Wk'][i]=week;
    }
  }
  if(reply.aimed) world.ai.aimed=retained(world.ai.aimed,reply.aimed);
  if(reply.wars) world.diplo.warPts=retained(world.diplo.warPts,reply.wars);
  if(reply.soldAvg!=null) world.trade.soldAvg.fill(reply.soldAvg);
}
