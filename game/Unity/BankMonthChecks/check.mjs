import {execFileSync} from 'node:child_process';
import {deepStrictEqual,ok} from 'node:assert';
import {resolve,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {loadTables} from '../../data/load.js';
import {registerHooks} from '../../core/hooks.js';
import {CARD} from '../../core/finance/centralbank.js';
import {N_LINE} from '../../core/fiscal/consts.js';
import {BORROWER} from '../../core/finance/banks.js';

const dir=resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {tables}=await loadTables(['tables','aurelith'].map(s=>pathToFileURL(resolve(import.meta.dirname,'../../data',s))));
const data=text=>'data:text/javascript;base64,'+Buffer.from(text).toString('base64');
const source=new URL('../../core/finance/banks.js',import.meta.url);
const browser=readFileSync(source,'utf8').replace(/from '(\.[^']+)'/g,(_,path)=>"from '"+new URL(path,source).href+"'");
const banks=data(browser+'\nexport {monthEnd,holdersOf};');
const {monthEnd}=await import(banks);
const code=readFileSync(new URL('../Tools/views/bank-month.mjs',import.meta.url),'utf8')
  .replace('../core/finance/banks.js',banks)
  .replaceAll("'../core/","'"+new URL('../../core/',import.meta.url).href);
const {bankMonthInputs,applyBankMonth}=await import(data(code));
registerHooks({
  confAdd:(w,n)=>[2,0,-1,3][n],confSpeed:(w,n)=>[1,.75,1.25,1][n],
  noteFailure:(w,n,share)=>w.events.push(['failure-hook',n,share,w.banks.conf[n],w.banks.capital[n]])
});
const values=(...args)=>Float64Array.from(args);
const base=(v=0)=>new Float64Array(4).fill(v);
function sample(){
  const tech=new Uint8Array(tables.techs.rows.length*4);
  tech[tables.techs.rows.length+tables.techs.index.get('T-34')]=1;
  return {week:142,dims:{nNations:4,nStates:4},events:[],
    continent:{crisis:{count:1,lastWeek:83,panicWeek:Int32Array.of(-1000,90,89,-1000)}},
    banks:{deposits:values(301,127,193,86),capital:values(35,45,22,20),loans:base(100),foreign:values(1,2,3,4),
      bondsHeld:base(2),foreignBonds:base(3),panic:new Uint8Array(4),phase:Int8Array.of(1,2,3,4),
      conf:values(70,65,28,11),confTarget:base(55),loss12:base(),room:base(17),failures:new Int32Array(4),
      freezeUntil:new Int32Array(4),strainUntil:new Int32Array(4),noFailUntil:new Int32Array(4),
      lossRing:new Float64Array(48),profitRing:Float64Array.from({length:144},(_,i)=>i%7*.43),
      loansRing:Float64Array.from({length:52},(_,i)=>65+i),confRing:new Float64Array(16).fill(52)},
    states:{nation:[0,1,2,3]},households:{cash:values(40,23,-1,7,10,91,36,22)},
    sites:[{nation:0,cash:3.8},{nation:2,cash:1.28}],buildings:[{state:0,cash:11.72},{state:1,cash:61.75}],
    central:{card:Int8Array.of(CARD.BAILOUT,0,0,0)},
    nations:{par:values(1.3,.75,2,1),ownersCash:values(4.5,6,10,5),treasury:values(4.8,19,21,12),
      avgSet:Uint8Array.of(1,0,0,1),outAvg:values(6.1,0,0,1.34),tech},
    flows:{bankOp:new Float64Array(2),treasuryOut:base(),treasuryDepositLoss:base(),spendWeek:new Float64Array(4*N_LINE)},
    fiscal:{spendTotal:new Float64Array(4*N_LINE),spendMonth:base()},
    credit:{loans:[{cur:0,bank:1,bType:1,principal:4.7,arrears:.2},{cur:0,bank:2,bType:BORROWER.BANK,principal:55,arrears:5},
      {cur:1,bank:0,bType:1,principal:.04,arrears:.1},{cur:1,bank:1,principal:32,arrears:7}],
      bonds:[{issuer:0,holder:1,face:.52},{issuer:1,holder:0,face:3.7},{issuer:1,holder:2,holderType:'owners',face:48}]}};
}
const fixtures=[];
function ctx(world){
  return {world,tables,reason:r=>world.events.push(['reason',r]),alert:a=>world.events.push(['alert',a])};
}
function fixture(label,edit=()=>{}) {
  const w=sample(),b=w.banks;
  edit(w,b);
  const actual=ctx(w),expected=ctx(structuredClone(w)),packet=bankMonthInputs(actual);
  monthEnd(expected);
  fixtures.push({label,actual,expected,packet});
}
fixture('ordinary');
fixture('two-way contagion',(w,b)=>{b.lossRing[11]=25;b.lossRing[23]=19;});
fixture('calm and strain cooldown',(w,b)=>{b.panic.fill(1);b.strainUntil.fill(w.week+1);b.conf[0]=8;});
fixture('unrescued cuts',(w,b)=>{b.capital[1]=-83;b.capital[2]=-14;b.lossRing[23]=20;});
fixture('bailout',(w,b)=>{b.capital[0]=-3;});
fixture('mixed rescue and haircut',(w,b)=>{b.capital[0]=-31;b.lossRing[11]=14;b.lossRing[14]=35;});
fixture('no second failure',(w,b)=>{b.capital[0]=-42;b.noFailUntil[0]=143;});
fixture('negative deposits',(w,b)=>{b.deposits.fill(-2);b.capital.fill(-12);});
fixture('zero holders',(w,b)=>{b.capital[3]=-25;w.households.cash.fill(0);w.nations.ownersCash.fill(0);w.nations.treasury.fill(-5);});
fixture('crisis timer',(w,b)=>{w.continent.crisis.lastWeek=91;b.lossRing.fill(4);});
fixture('strict panic cutoffs',(w,b)=>{b.capital.fill(9);b.panic[1]=1;b.lossRing[1]=3;b.lossRing[18]=1.5;});
fixture('loan stagnation',(w,b)=>{b.loansRing.fill(1);b.profitRing.fill(0);b.phase.fill(3);});
fixture('end of protection',(w,b)=>{b.noFailUntil[0]=142;b.capital[0]=-.0003;w.nations.ownersCash[0]=212;});
const opts={cwd:import.meta.dirname,encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const input=fixtures.map(x=>JSON.stringify(x.packet)).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/BankMonthChecks.dll',dir],{...opts,input,maxBuffer:16*1024*1024}).trim().split(/\r?\n/);
const events=new Set();
for(const [i,{label,actual,expected}] of fixtures.entries()){
  applyBankMonth(actual,JSON.parse(lines[i]));
  deepStrictEqual(actual.world,expected.world,label);
  deepStrictEqual(JSON.stringify(actual.world.events),JSON.stringify(expected.world.events),label+' ordering');
  for(const [type,e] of actual.world.events)events.add(e.act??e.kind??type);
}
for(const event of ['crisis','contagion','calm','panic','strain','bank-failure','recap','failure-hook'])ok(events.has(event),event);
console.log(fixtures.length,'isolated bank month cases matched including fiscal hooks, cuts, contagion, phases, crises and event order');
