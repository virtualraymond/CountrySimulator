import {encodeValue,decodeValue} from '../saves/codec.js';
import {P10} from '../core/labour/params.js';
import {SRC_R,SRC_L} from '../core/politics/unrest.js';

const numeric=a=>a==null ? undefined : a instanceof Float64Array ? a : Float64Array.from(a);

export function moodInputs(world,week) {
  const p=world.politics,h=world.households;
  if (!p?.rad || !h?.heads) return null;
  const input={week,states:world.dims.nStates,historyStart:p.historyStart,
    heads:numeric(h.heads),rad:numeric(p.rad),loy:numeric(p.loy)};
  if (!p.moodHistory) {
    input.shape=Object.fromEntries(Object.entries(p)
      .filter(([,a])=>a instanceof Float64Array).map(([k,a])=>[k,a.length]));
    input.radWidth=SRC_R.length;
    input.loyWidth=SRC_L.length;
  }
  if (p.historyStart==null) Object.assign(input,{
    headsPrev:numeric(p.headsPrev),solPrev:numeric(p.solPrev),
    wl:numeric(h.wl),solAdd:numeric(world.health?.solAdd),max:P10.WL_MAX
  });
  return encodeValue(input);
}

export function applyMood(world,result) {
  const p=world.politics,r=decodeValue(result);
  for (const [key,[length,fill]] of Object.entries(r.allocate))
    p[key]=new Float64Array(length).fill(fill);
  if (r.historyStart!=null) {
    p.historyStart=r.historyStart;
    p.headsPrev.set(r.headsPrev);
    p.solPrev.set(r.solPrev);
    p.previousMood.set(r.pairs);
  }
  for (let i=0,j=r.offset;i<r.pairs.length;i+=2,j+=r.stride) {
    p.moodHistory[j]=r.pairs[i];
    p.moodHistory[j+1]=r.pairs[i+1];
  }
}
