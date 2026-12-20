import {writeFile} from 'node:fs/promises';

// Private worker handoff. Send plain values and raw little-endian columns.
// Skip empty transport chunks on Earth, whose grids exceed 380 MiB.
const chunk=65536, empty=Buffer.alloc(chunk);
export async function checkpoint(path,sim,nation) {
  const parts=[];
  const header=Buffer.from(JSON.stringify({
    nation,rng:sim.rng.getState(),openingCount:sim.openingCount??undefined,
    inbox:sim.inbox,state:sim.world
  },function(key,x) {
    if(this[key]!==x&&typeof this[key]==='object'&&this[key]!==null)
      throw Error('Unsupported custom checkpoint serialization at '+key);
    if(ArrayBuffer.isView(x)) {
      const bytes=Buffer.from(x.buffer,x.byteOffset,x.byteLength);
      const offsets=[];
      for(let i=0;i<bytes.length;i+=chunk) {
        const part=bytes.subarray(i,i+chunk);
        if(bytes.length>=chunk && part.equals(empty.subarray(0,part.length)))continue;
        offsets.push(i);
        parts.push(part);
      }
      return {$ta:x.constructor.name,bytes:bytes.length,offsets};
    }
    if(x===undefined&&(!Array.isArray(this)||!Object.hasOwn(this,key)))return;
    if(typeof x==='number'&&!Number.isFinite(x))throw Error('Nonfinite checkpoint number at '+key);
    if(x!==null && typeof x==='object') {
      if(Array.isArray(x)||Object.getPrototypeOf(x)===Object.prototype)return x;
    } else if(x===null||['number','boolean','string'].includes(typeof x))return x;
    throw Error('Unsupported checkpoint value at '+key);
  }));
  const size=Buffer.alloc(4);
  size.writeUInt32LE(header.length);
  function* transfer() {
    yield size;
    yield header;
    for(let i=0;i<parts.length;i+=32)yield Buffer.concat(parts.slice(i,i+32));
  }
  await writeFile(path,transfer());
}
