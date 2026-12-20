// Read private browser helpers for differential tests without editing or exporting them in the player.
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
const source=new URL('../../core/trade/legs.js',import.meta.url);
const testURL=source.href+'?test-transport';
const hooks=registerHooks({
  load(url,context,next) {
    if (url!==testURL) return next(url,context);
    return {format:'module',shortCircuit:true,source:readFileSync(source,'utf8')+'\nexport {transportEdges,servicePrice};'};
  }
});
const {MODE,transportEdges,servicePrice}=await import(testURL);
hooks.deregister();

// The pinned edge snapshot includes the cheapest usable land mode and
// inbound coast price. Send each port once, with no pairwise sailing matrix.
export function offerGraphInputs(world,tables,kind) {
  const {G,eMode,eCost,portList,coastIn,gold,P}=transportEdges(world,tables,kind);
  const n=world.dims.nStates, edges=G.adjLeg.length;
  const buf=Buffer.allocUnsafe(16+6*n+17*edges+33*portList.length);
  let pos=0;
  const integer=x=>{ pos=buf.writeInt32LE(x,pos); };
  const number=x=>{ pos=buf.writeDoubleLE(x,pos); };
  integer(n); integer(kind);
  for (const offset of G.adjStart) integer(offset);
  for (let i=0;i<edges;i++) {
    integer(G.adjTo[i]); integer(G.adjLeg[i]); number(eCost[i]);
    pos=buf.writeInt8(eMode[i],pos);
  }
  for (let s=0;s<n;s++) pos=buf.writeInt16LE(world.states.nation[s],pos);
  integer(portList.length);
  for (const s of portList) {
    integer(s); integer(G.seaZone[s]); buf[pos++]=P.steam[s]===1 ? 1 : 0;
    number(coastIn[s]); number(servicePrice(world,tables,s,MODE.SEA)); number(gold(s));
  }
  if (pos!==buf.length) throw Error('Transport edge packet size mismatch');
  return buf.toString('base64');
}
