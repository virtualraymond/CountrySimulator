// Month-end snapshot after the bloc updates and before law mirrors refresh.
export function rankInputs({world:w}) {
  const d=w.diplo, count=w.dims.nNations;
  if (!d) return {};
  const reset=d.rank?.length!==count, bytes=Buffer.allocUnsafe(21*count);
  for (let i=0;i<count;i++) {
    const p=i*21;
    bytes.writeDoubleLE(w.nations.outputYear?.[i]??0,p);
    bytes.writeDoubleLE(w.nations.par?.[i]??1,p+8);
    bytes.writeInt8(reset?0:d.rank[i],p+16);
    bytes.writeInt32LE(reset?-1:d.rankLow[i],p+17);
  }
  return {week:w.week,data:bytes.toString('base64')};
}

export function applyRanks({world:w},result) {
  const d=w.diplo, count=w.dims.nNations;
  if (!d) return;
  const bytes=Buffer.from(result.data,'base64');
  if (bytes.length!==count*5)throw Error('Power rank result size mismatch');
  if (d.rank?.length!==count) {
    d.rank=new Int8Array(count);
    d.rankLow=new Int32Array(count);
  }
  for (let i=0;i<count;i++) {
    d.rank[i]=bytes.readInt8(5*i);
    d.rankLow[i]=bytes.readInt32LE(5*i+1);
  }
}
