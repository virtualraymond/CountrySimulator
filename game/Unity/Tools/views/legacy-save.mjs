import {encodeValue,decodeValue} from '../saves/codec.js';
import {turmoilInputs,applyTurmoil} from './turmoil-migration.mjs';
import {tradeMigrationInputs,applyTradeMigration} from './trade-migration.mjs';
import {buildingMigrationInputs,applyBuildingMigration} from './building-migration.mjs';

export function* earlyUpgrades(world,nProfNow) {
  const nat=world.nations;
  if(nat?.lastDefault && nat.debt && nat.serviceYear && nat.revenueYear) {
    if(nat.serviceBreach==null) {
      const {lastDefault,debt,serviceYear,revenueYear}=nat;
      nat.serviceBreach=decodeValue(yield {operation:'debt',packet:encodeValue({lastDefault,debt,serviceYear,revenueYear})});
    }
    delete nat.lastDefault;
  }
  const packet=turmoilInputs(world,nProfNow);
  if(packet)applyTurmoil(world,yield {operation:'turmoil',packet});
}

export function* lateUpgrades(world,fresh,tables,filled,priorSlots,slots,notes) {
  const landChanged=filled.includes('fiscal.landPerWorker');
  const packet=encodeValue({nations:world.dims.nNations,states:world.dims.nStates,
    landChanged,rate:landChanged?world.fiscal.rate:undefined,taxBaseOk:landChanged?world.ai?.taxBaseOk:undefined,
    mix:world.households?.mix,initialMix:fresh.households?.mix,priorSlots,slots});
  const updates=decodeValue(yield {operation:'households',packet});
  if(updates.rate)world.fiscal.rate.set(updates.rate);
  if(updates.taxBaseOk)world.ai.taxBaseOk.set(updates.taxBaseOk);
  applyTradeMigration(world,yield {operation:'trade',packet:tradeMigrationInputs(world,tables,filled)});
  if(updates.mix) {
    world.households.mix=updates.mix;
    delete world.households.needSpend;
    notes.push({kind:'save-needs-changed'});
  }
  const buildings=buildingMigrationInputs(world);
  if(buildings)applyBuildingMigration(world,yield {operation:'buildings',packet:buildings});
}
