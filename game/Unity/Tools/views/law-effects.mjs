import { FX,L,NLG } from '../core/politics/consts.js';

const columns=['privateInvest','stateBuild','privatize','smokeWorks','confSpeed','loanRate']
  .map(key=>[key,key==='smokeWorks'?L.FACTORY_SMOKE:key==='confSpeed'?L.PRESS:L.ECONOMIC_SYSTEM,FX[key]]);

export function* lawEffects(world,P) {
  const count=world.dims.nNations;
  const rows=yield {phase:'lawEffects',packet:{count,stride:NLG,week:world.week,
    laws:Array.from(P.law),columns,mods:P.mods}};
  const fx=world.lawFx??={};
  for (const [key,row] of Object.entries(rows)) {
    if (fx[key]?.length!==count) fx[key]=new Float64Array(count);
    fx[key].set(row);
  }
}
