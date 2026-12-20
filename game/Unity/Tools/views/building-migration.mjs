import { encodeValue,decodeValue } from '../saves/codec.js';

const cashColumn=a=>a instanceof Float64Array?a:Float64Array.from(a);
const obsolete=['cash','startCash','boughtWeek'];

export function buildingMigrationInputs(world) {
  const trade=!!world.trade && obsolete.some(key=>Object.hasOwn(world.trade,key));
  const rows=[],buildings=world.buildings??[];
  for (let i=0;i<buildings.length;i++) {
    const b=buildings[i];
    if (!b.plot && typeof b.levels!=='number') rows.push([i,b.built??null,b.capacity??null]);
  }
  if (!trade && !rows.length) return null;
  const packet={trade,rows};
  if (world.trade?.cash) {
    packet.owners=cashColumn(world.nations.ownersCash);
    packet.cash=cashColumn(world.trade.cash);
  }
  return encodeValue(packet);
}

export function applyBuildingMigration(world,result) {
  if (!result) return;
  if (result.trade) {
    if (result.owners) {
      const amounts=decodeValue(result.owners);
      const owners=world.nations.ownersCash;
      if (ArrayBuffer.isView(owners)) owners.set(amounts);
      else for (let n=0;n<amounts.length;n++) owners[n]=amounts[n];
    }
    for (const key of obsolete) delete world.trade[key];
  }
  for (const [index,value] of result.levels) world.buildings[index].levels=value;
}
