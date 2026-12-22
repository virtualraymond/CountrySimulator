import { ALERTS,alertInfo,names } from '../../ui/screens/alerts.js';
import { TITLES,rowKey } from '../../ui/screens/situation.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync,mkdtempSync,readFileSync,writeFileSync,rmSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { tmpdir } from 'node:os';

const [root,map='aurelith']=process.argv.slice(2);
const t=JSON.parse(readFileSync(join(root,map+'.json')));
const nation=t.nations.rows[0].id;
const N=names(t,nation);
const alerts=Object.keys(ALERTS).filter(kind=>kind!=='famine').flatMap(kind=>[
  {kind},{kind,nation,state:0,good:0,amount:1250,group:0,tech:1,with:1,building:'test',event:'abc',ratio:1.125,
    timer:3,count:1,loss_share:.125,conf_drop:1250,panic_deposit_share:.04,cut_share:.0625,bailout:true,
    debt_output:.752,service_share:.345,severe:.15,starving:.38,fed:.5,law:'example_law',growth:.115,weeks:2,
    command:'build',code:'invalid_input',override:'export_ban',tax:'head',agreement:'free_trade',weeksLeft:156},
  {kind,nation:1,state:t.states.rows[0].id,good:t.goods.rows[0].id,maker:'farm',amount:-1.005,recap:193.52,
    count:4,weeks:1,treasuryLoss:4.125,rescued:4000000,businesses:22,households:10000,professions:[0,1],shortfall:1.1,
    cut_share:.25,group:1,leader:'James',ruling:2}
]);
for(const act of ['bloc_form','bloc_joined','bloc_joined_invited','bloc_leave','bloc_disband','bloc_invite_declined',
 'bloc_principle_added','bloc_principle_upgraded','bloc_principle_removed','bloc_principle_swapped','bloc_ask_declined',
 'impose_demand','impose_enact','impose_defer','impose_refused','impose_done','impose_ended'])
  alerts.push({kind:'bloc',act,leader:0,target:1,with:1,nation:0,rel:-3,coh:-4});
alerts.push({kind:'new-event'});
const info=a=>({...alertInfo(a,N),key:rowKey(a),title:TITLES[a.kind]?.replace(/[{}]/g,'')});
const parent=join(tmpdir(),process.env.CODEX_THREAD_ID??'native-forecast');
mkdirSync(parent,{recursive:true});
const dir=mkdtempSync(join(parent,'alerts-'));
try {
  const input=join(dir,'in.json'),output=join(dir,'out.json');
  writeFileSync(input,JSON.stringify({nation,alerts}));
  execFileSync('dotnet',[resolve(import.meta.dirname,'bin/Release/net8.0/PlayerForecastChecks.dll'),root,map,'alerts',input,output]);
  const actual=JSON.parse(readFileSync(output));
  assert.deepEqual(actual.rows,JSON.parse(JSON.stringify(alerts.map(info))));
  assert.equal(actual.standingFamine,undefined);
  console.log(map,alerts.length,'alerts matched');
} finally {rmSync(dir,{recursive:true,force:true});}
