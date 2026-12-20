// Compare canonical layout as well as payload bytes. One input at a time
// keeps the large threshold fixtures out of memory between round trips.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { isDeepStrictEqual } from 'node:util';
import { encodeTyped, decodeTyped } from '../../saves/codec.js';

const page=4096, threshold=4*1024*1024;
const constructors=[Float64Array,Float32Array,Int32Array,Uint32Array,Int16Array,Uint16Array,Int8Array,Uint8Array,Uint8ClampedArray];

function floats(Ctor,large) {
  const width=Ctor.BYTES_PER_ELEMENT;
  const a=new Ctor((large?threshold/width:0)+8);
  // Negative zero alone must retain an otherwise empty page.
  a[0]=-0;
  const start=large?threshold/width:1;
  a.set([Infinity,-Infinity,NaN,Math.PI,-Math.PI,width===8?Number.MIN_VALUE:2**-149],start);
  const bytes=new DataView(a.buffer);
  if (width===8) bytes.setBigUint64((start+6)*width,0xfff8000000001234n,true);
  else bytes.setUint32((start+6)*width,0xffc01234,true);
  return a;
}

function* cases() {
  for (const Ctor of constructors) {
    yield [Ctor.name+' empty',new Ctor(0),false];
    const values=new Ctor([11,0,-1,1,42.75,-128,255,32768,65535,-2147483648,4294967295,99]);
    yield [Ctor.name+' offset',values.subarray(1,-1),false];
  }
  for (const Ctor of [Float32Array,Float64Array]) {
    yield [Ctor.name+' special values',floats(Ctor,false),false];
    yield [Ctor.name+' sparse special values',floats(Ctor,true),true];
  }
  yield ['one byte below matrix threshold',new Uint8Array(threshold-1),false];
  yield ['all zero at matrix threshold',new Uint8Array(threshold),true];
  for (const [count,tail,sparse] of [[767,0,true],[768,0,false],[769,0,false],[768,1,true],[769,1,false]]) {
    const a=new Uint8Array(threshold+tail);
    // One nonzero byte occupies a full page for density, including the tail.
    for (let i=0;i<count-(tail?1:0);i++) a[i*page+page-1]=1;
    if (tail) a[threshold]=7;
    yield [count+' populated pages, '+tail+' trailing bytes',a,sparse];
  }
  for (const [Ctor,tail] of [[Uint8Array,1],[Int8Array,3],[Uint16Array,2],[Uint32Array,4]]) {
    const parent=new Ctor((threshold+tail)/Ctor.BYTES_PER_ELEMENT+2);
    parent[0]=parent[parent.length-1]=71;
    const a=parent.subarray(1,-1);
    a[page/Ctor.BYTES_PER_ELEMENT]=9;
    a[a.length-1]=2;
    yield [Ctor.name+' offset with short final page',a,true];
  }
  // An older writer may send a dense matrix that the browser now sparsifies.
  yield ['dense input canonicalized to sparse',new Uint8Array(threshold),true,'dense'];
  yield ['small blocked input canonicalized to dense',Uint8Array.of(0,7,0),false,'blocks'];
}

const cwd=import.meta.dirname;
execFileSync('dotnet',['build','-c','Release'],{cwd,stdio:'inherit'});
const child=spawn('dotnet',['bin/Release/net8.0/Parity.dll','arrayCodec'],{cwd,stdio:['pipe','pipe','inherit']});
const closed=once(child,'close');
const lines=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
let count=0;
try {
  for (const [label,values,sparse,source] of cases()) {
    const expected=encodeTyped(values);
    assert.equal(Array.isArray(expected.blocks),sparse,label+' browser layout');
    let input=expected;
    if (source==='dense') input={$ta:expected.$ta,b64:Buffer.from(values).toString('base64')};
    if (source==='blocks') input={$ta:expected.$ta,byteLength:values.byteLength,blocks:[[0,expected.b64]]};
    child.stdin.write(JSON.stringify(input)+'\n');
    const line=await lines.next();
    assert.ok(!line.done,label+' missing CLI output');
    const actual=JSON.parse(line.value);
    assert.equal(actual.$ta,expected.$ta,label+' constructor');
    assert.equal(Array.isArray(actual.blocks),sparse,label+' native layout');
    assert.ok(isDeepStrictEqual(actual,expected),label+' encoded bytes or block offsets differ');
    const decoded=decodeTyped(actual);
    assert.ok(Buffer.from(decoded.buffer,decoded.byteOffset,decoded.byteLength)
      .equals(Buffer.from(values.buffer,values.byteOffset,values.byteLength)),label+' raw bytes differ');
    count++;
  }
  child.stdin.end();
  assert.ok((await lines.next()).done,'unexpected extra CLI output');
  const [code,signal]=await closed;
  assert.equal(code,0,'arrayCodec terminated with '+signal);
  console.log('Array codec:',count,'fixtures matched across',constructors.length,'typed array types.');
} finally {
  if (child.exitCode===null && !child.signalCode) child.kill();
}
