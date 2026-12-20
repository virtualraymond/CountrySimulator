import {encodeValue,decodeValue} from '../saves/codec.js';
import {N_TAX,TAX,RATE} from '../core/fiscal/consts.js';
import {SRC_R,SRC_L} from '../core/politics/unrest.js';

const fields = [
  'rad','loy','solPrev','headsPrev','fired','loyal','gainR','gainL','evAcc','unrest',
  'eventsByHead','movementAcc','revAcc','monthHeads','expected','previousMood',
  'turmoilTax','buildMult','pullMult'
];

export function turmoilInputs(world,nProfNow) {
  const p=world.politics,f=world.fiscal;
  if (!p?.rad || p.moodHistory || !world.dims) return null;
  const {nStates,nNations,nGoods}=world.dims;
  return encodeValue({
    nStates,nNations,nGoods,nProfNow,radWidth:SRC_R.length,loyWidth:SRC_L.length,
    politics:Object.fromEntries(fields.map(k=>[k,p[k]])),
    fiscal:f?.on ? {on:f.on,rate:f.rate,band:f.band,duty:f.duty} : null,
    slots:N_TAX,tax:TAX,headMax:RATE.MAX[TAX.HEAD],bandMax:RATE.BAND_MAX
  });
}

export function applyTurmoil(world,result) {
  Object.assign(world.politics,decodeValue(result));
}
