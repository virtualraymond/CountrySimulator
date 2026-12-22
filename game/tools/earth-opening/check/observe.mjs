import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
function instrument(file,target,key,insert){
  const source=readFileSync('../../../Unity/Assets/'+file+'.cs','utf8');
  assert.equal(source.split(key).length,2,file);
  writeFileSync(target,source.replace(key,insert+' '+key));
}
instrument('Player/CampaignSession',process.argv[2],'scratch.RemoveAll();','global::Probe.Record(w,scratch);');
for(const [name,id,service] of [['NativeClearing','c.Goods.Id[g]',false],['NativeServices','names[k]',true]]){
  instrument('Simulation/Native/'+name,'obj/'+name+'.cs','if(watched)observe(book);',
    'global::MarketProbe.Capture(book,s,'+id+','+service+',curve);');
}

instrument('Simulation/Markets/OrderBook','obj/OrderBook.cs','double Supply(double p,','internal');
