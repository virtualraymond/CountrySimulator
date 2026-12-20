import { goodsBegin, goodsEnd } from './goods-ledger.mjs';
import { moneyBegin, moneyEnd } from './money-ledger.mjs';
import { shipmentBegin, shipmentEnd } from './shipment-ledger.mjs';

export function ledgerOpening(world) {
  return {week:world.week,goods:goodsBegin(world),money:moneyBegin(world),shipments:shipmentBegin(world)};
}

export function ledgerClosing(world) {
  return {week:world.week,goods:goodsEnd(world),money:moneyEnd(world),shipments:shipmentEnd(world)};
}
