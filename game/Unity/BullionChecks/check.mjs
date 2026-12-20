import {execFileSync} from 'node:child_process';
import {deepStrictEqual,ok} from 'node:assert';
import {resolve,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {loadTables} from '../../data/load.js';

const dir=resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {tables}=await loadTables(['tables','aurelith'].map(s=>pathToFileURL(resolve(import.meta.dirname,'../../data',s))));
const moduleOf=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const code=readFileSync(new URL('../Tools/views/bullion.mjs',import.meta.url),'utf8')
  .replaceAll("'../core/","'"+new URL('../../core/',import.meta.url).href);
const {bullionInputs,applyBullion}=await moduleOf(code);

// Stop the browser implementation at the exact seam, before silver growth,
// repayment and par changes. No tick, simulation clock or random draws.
const source=new URL('../../core/finance/currency.js',import.meta.url);
const browser=readFileSync(source,'utf8').replace(/from '(\.[^']+)'/g,(_,path)=>"from '"+new URL(path,source).href+"'");
const start=browser.indexOf('export function weekly(ctx)');
const end=browser.indexOf('  worldOutput(ctx);',start);
ok(start>=0&&end>start);
const {weekly}=await moduleOf(browser.slice(0,end)+'  return worldOutput(ctx);\n'+browser.slice(browser.indexOf('\n}',end)));
const ng=tables.goods.rows.length;
const fields=(...values)=>Float64Array.from(values);
const fixtures=[];
function context(world,year) {
  const reasons=[];
  return {world,tables,date:year==null?undefined:{year},reasons,reason:r=>reasons.push(r)};
}
function fixture(label,year,edit=()=>{}){
  const world={startYear:1836,week:624,dims:{nNations:2,nGoods:ng},
    continent:{bullion:{goldStock:190248.125,goldStock0:180000,silverStock:469123.6,silverPrice:.0637,
      plan:{rushStart:1848,newFields:1895},era:0,rate:null,minedWeek:47,outputWeek:91,timelineWeek:101},
      overseas:{purse:fields(23,57,103,4),normalPurse:fields(54,93,211,471)}},
    banks:{gold:fields(101.3,440),silver:fields(72.2,8),deposits:fields(71,118)},
    nations:{par:fields(.83,2.47),ownersCash:fields(6.127,33),goldMiner:fields(0,0)},
    states:{nation:[1,0]},stocks:{qty:new Float64Array(ng*2).fill(31.8)},
    flows:{used:new Float64Array(ng*2).fill(1.73),metalMade:fields(.83,1.24),bankOp:fields(.4,1.3)},
    buildings:[{state:0,cash:72,held:{silver:2.172,gold:3.718}},
      {state:1,cash:51,closed:true,held:{gold:.23,silver:1.7}},
      {state:0,cash:11.8,held:{gold:1.327,silver:-1}},{state:1,cash:21},{state:1,cash:0,held:{gold:0}}]};
  edit(world,world.continent.bullion,world.continent.overseas);
  const actual=context(world,year),expected=context(structuredClone(world),year);
  weekly(expected);
  fixtures.push({actual,expected,packet:bullionInputs(actual,year),label});
}
for(const y of [1847,1848,1866,1867,1872,1873,1894,1895])fixture('era '+y,y);
fixture('no year or initial stock',null,(_,b)=>{delete b.goldStock0;});
fixture('no purses',1876,w=>{delete w.continent.overseas;});
fixture('empty purse',1855,(_,b,o)=>{o.purse=fields();});
fixture('equal split',1850,(_,b,o)=>{o.purse=fields(1,3,5);delete o.normalPurse;});
fixture('capped share',1870,(_,b,o)=>{o.normalPurse[0]=1e7;b.rate=.07;});
fixture('above timeline',1872,(_,b)=>{b.rate=.0001;});
fixture('fixed test miners',1850,w=>{w.nations.goldMiner=fields(.17,.9);});
fixture('test mine without output',1850,(w,b)=>{w.nations.goldMiner=fields(1,0);b.rate=0;});
fixture('no domestic output',1901,w=>{w.buildings=[];});
fixture('zero stock',1836,(w,b)=>{b.goldStock=0;b.goldStock0=0;});
const opts={cwd:import.meta.dirname,encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const input=fixtures.map(x=>JSON.stringify(x.packet)).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/BullionChecks.dll',dir],{...opts,input,maxBuffer:16*1024*1024}).trim().split(/\r?\n/);
for(const [j,{actual,expected,label}] of fixtures.entries()){
  applyBullion(actual,JSON.parse(lines[j]));
  deepStrictEqual(actual.world,expected.world,label+' world');
  deepStrictEqual(actual.reasons,expected.reasons,label+' reasons');
}
ok(fixtures[0].actual.world.banks.deposits[1]>118);
console.log(fixtures.length,'isolated bullion openings matched including vaults, deposits, bank flows, era reasons and purse balances');
