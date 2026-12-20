import { profInfo } from '../core/politics/inputs.js';
import { CLS } from '../core/politics/consts.js';

export function* politicalHistory({world:w,tables},pin,weeks) {
  const p=w.politics, annual=weeks===undefined, pi=profInfo(tables);
  const states=w.dims.nStates, countries=w.dims.nNations;
  const columns=[pin.heads,pin.rw];
  if(annual) columns.push(p.grainRing);
  const buffers=columns.map(x=>Buffer.from(Float64Array.from(x).buffer));
  if(!annual) {
    const accounts=Buffer.allocUnsafe(w.buildings.length*29);
    let offset=0;
    for(const b of w.buildings) {
      const n=w.states.nation[b.state];
      if(n<0 || !b.acct) continue;
      offset=accounts.writeInt32LE(n,offset);
      accounts[offset++]=p.typeCls[b.type]===CLS.WORKS?1:0;
      offset=accounts.writeDoubleLE(b.acct.revenue,offset);
      offset=accounts.writeDoubleLE(b.acct.inputs,offset);
      offset=accounts.writeDoubleLE(b.acct.wages,offset);
    }
    buffers.push(accounts.subarray(0,offset));
  }
  const packet={states,countries,jobs:pin.nP,owner:Array.from(w.states.nation),annual,weeks,pos:p.grainPos,
    league:[pi.hands,pi.operatives,pi.mechanics].filter(i=>i>=0),data:Buffer.concat(buffers).toString('base64')};
  const reply=yield {phase:annual?'annualHistory':'politicalHistory',packet};
  const data=Buffer.from(reply.data,'base64');
  let offset=0;
  function read() { const v=data.readDoubleLE(offset);offset+=8;return v; }
  if(annual) {
    for(const values of [p.grainYear,p.rwYear]) for(let i=0;i<values.length;i+=4) {
      values.copyWithin(i+1,i,i+3);
      values[i]=read();
    }
    p.grainN=Math.min(4,p.grainN+1);
    p.rwN=Math.min(4,p.rwN+1);
  } else {
    const grain=tables.goods.index.get('grain');
    for(let s=0;s<states;s++) {
      if(grain!==undefined) p.grainRing[s*60+p.grainPos]=w.markets.price[s*w.dims.nGoods+grain];
      p.rwHist[s*4+p.months%4]=read();
    }
    p.grainPos=(p.grainPos+1)%60;
    for(let n=0;n<countries;n++) p.profRing[n*24+p.months%24]=read();
    for(let n=0;n<countries;n++) p.worksRing[n*12+p.months%12]=read();
    p.months++;
  }
  if(offset!==data.length) throw Error('Political history size mismatch');
}
