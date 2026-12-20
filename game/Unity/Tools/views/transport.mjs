import { ports } from '../core/trade/legs.js';
import { railNet } from '../core/trade/rail.js';

// Freeze the existing port and rail ownership records once across all
// freight classes. Native code resolves service columns and constructs CSR.
export function transportInputs(world,tables) {
  const n=world.dims.nStates, legs=tables.legs?.rows.length??0;
  const l=world.legs, prices=world.services.price, par=world.nations.par;
  const p=ports(world,tables), rail=l && legs ? railNet(world,tables) : null;
  const buf=Buffer.allocUnsafe(11*n+8*prices.length+17*legs);
  let pos=0;
  for (let s=0;s<n;s++) {
    const nation=world.states.nation[s];
    pos=buf.writeInt16LE(nation,pos);
    pos=buf.writeDoubleLE(par ? par[nation] : 1,pos);
    buf[pos++]=(p.levels[s]>0?1:0)|(p.steam[s]===1?2:0)|(l?.portFull[s]?4:0);
  }
  for (const price of prices) pos=buf.writeDoubleLE(price,pos);
  for (let i=0;i<legs;i++) {
    const open=rail?.cap[i]>0, owned=open && !rail.legacy[i];
    buf[pos++]=(l?.closed[i]?1:0)|(l?.canal[i]?2:0)|(l?.passBuilt?.[i]?4:0)|(open?8:0)|(owned?16:0);
    if (owned) {
      pos=buf.writeDoubleLE(rail.w[2*i],pos);
      pos=buf.writeDoubleLE(rail.w[2*i+1],pos);
    }
  }
  return {data:buf.toString('base64',0,pos)};
}
