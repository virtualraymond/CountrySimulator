import {encodeValue,decodeValue} from '../saves/codec.js';

// Include values only for the fields whose layouts can change. All other
// fields are represented by presence, including null and empty arrays.
function shape(world) {
  return Object.fromEntries(Object.entries(world).filter(([,v])=>v!==undefined).map(([key,v])=>[key,
    v!==null && typeof v==='object' && !Array.isArray(v) && !ArrayBuffer.isView(v)
      ? Object.fromEntries(Object.keys(v).filter(k=>v[k]!==undefined).map(k=>[k,true])) : true]));
}
const fields={
  dims:'nNations nStates',
  nations:'tech housing poorRelief immigration press education',
  research:'prog exp cost spread first firstWeek',
  diplo:'blocs agree union sway embassy',
  fiscal:'level need spendTotal obl4',
  flows:'spendWeek',
  politics:'lawLayout law since window campaign promises stanceMods demand calc eduLayout lockUntil clout approval parts mood demandSince leader retire defiantCool weightS lean trig lead ruling memory orgMult mov temper',
  ai:'lead leadPrev override',
  events:'cards'
};
function select(world,keys) {
  const out={};
  for(const [section,names] of Object.entries(keys)) {
    const value=world[section];
    if(value&&typeof value==='object'&&!ArrayBuffer.isView(value)&&!Array.isArray(value))
      out[section]=Object.fromEntries(names.split(' ').filter(k=>value[k]!==undefined).map(k=>[k,value[k]]));
  }
  return encodeValue(out);
}
export function migrationInputs(world,fresh) {
  return {current:shape(world),defaults:shape(fresh),world:select(world,fields),
    fresh:select(fresh,{research:'first',politics:'lockUntil calc'})};
}
export function applyMigration(world,fresh,reply) {
  for(const [section,key] of reply.remove)delete world[section][key];
  for(const [section,fields] of Object.entries(decodeValue(reply.set)))Object.assign(world[section],fields);
  for(const [section,key] of reply.copy) {
    if(key===undefined)world[section]=fresh[section];
    else world[section][key]=fresh[section][key];
  }
  return reply.filled;
}
