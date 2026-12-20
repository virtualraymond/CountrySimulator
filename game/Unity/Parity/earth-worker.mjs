// Node serves the private game's files. All simulation and clocks run in Chrome.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
const weeks=Number(process.argv[2]);
if(!Number.isInteger(weeks)||weeks<1||weeks>104) throw Error('Expected 1 to 104 weeks');
const trace=process.argv[3]==='trace';
const html=`<!doctype html><script type=module>
const done=(result)=>fetch('/result',{method:'POST',body:JSON.stringify(result)});
const w=new Worker('/worker/worker.js',{type:'module'});let stamp,seen=[],hash,started=performance.now();
w.onerror=e=>done({error:e.message,url:e.filename});
function step(){stamp=performance.now(); w.postMessage({type:'step',weeks:1})}
w.onmessage=({data:m})=>{
 if(m.type==='error')return done(m);
 if(m.type==='ready'){
  hash=m.tablesHash;if(hash!=='05fb044297f1738b'||m.week!==0)return done({hash,week:m.week});
  w.postMessage({type:'command',cmd:{kind:'progress_setup',nation:'usa',args:{difficulty:'standard',player:'usa'}}});
  setTimeout(step,100);
 } else if(m.type==='snapshot'){
  seen.push({week:m.week,roundtrip:performance.now()-stamp,parts:m.parts,pairs:m.pairs});
  if(seen.length<${weeks})setTimeout(step,100);else{w.terminate();done({hash,seen,autosave:false,ua:navigator.userAgent});}
 }
};
w.postMessage({type:'init',autosave:false,nation:'usa',seed:'1',network:false,checks:true,sources:['data/tables/','data/earth1836/'].map(p=>new URL(p,location.href).href)});
</script>`;
let chrome;const edits={
'/core/tick.js':[['const { world, tables, rng } = sim;', 'const { world, tables, rng } = sim;'],['function* week(sim,','function* week(sim,'],["if (world.politics?.historyStart == null)","globalThis.pairs={};globalThis.endFn=(k,t)=>{let d=performance.now()-t;let a=globalThis.pairs[k]??=[0,0,0];a[0]+=d;a[1]++;a[2]=Math.max(a[2],d)};globalThis.elapsed={}; let at=performance.now(), part='opening'; globalThis.mark=k=>{let end=performance.now();globalThis.elapsed[part]=(globalThis.elapsed[part]||0)+(end-at);at=end;part=k}; if (world.politics?.historyStart == null)"],['onStage?.(stage.id','globalThis.mark(stage.id);onStage?.(stage.id'],['prepareInvestment(world, tables, date.weekOfMonth);','globalThis.mark("prepareInvestment");prepareInvestment(world, tables, date.weekOfMonth);'],['if (late) for (const cmd','globalThis.mark("ledger");if (late) for (const cmd'],['return { week: world.week - 1, date, reasons','globalThis.mark("publish"); return { week: world.week - 1, date, reasons']],
'/core/stages/investment.js':[['if (ctx.date.monthEnd) yield* investment.planDays(ctx);','if (ctx.date.monthEnd) {globalThis.mark("plan"); yield* investment.planDays(ctx); globalThis.mark("afterPlan");}']],
'/core/finance/investment.js':[['export function candidates(ctx, n, h = n, audit = null, privateRank = false, only = null, scan = null) {','export function candidates(...a){const t=performance.now();try{return base(...a)}finally{globalThis.endFn?.("candidates",t);}} function base(ctx, n, h = n, audit = null, privateRank = false, only = null, scan = null) {'],['const banksByHost = [];','const banksByHost = [];']],
'/core/stages/labour.js':[['market.separate(ctx);','globalThis.mark("allocation");market.separate(ctx);'],['market.payWages(ctx);','globalThis.mark("wages");market.payWages(ctx);']],
'/core/stages/clearing.js':[['const order = clearingOrder(tables);','globalThis.mark("markets");const order = clearingOrder(tables);'],['spoil(ctx);','globalThis.mark("settlement");spoil(ctx);']],
'/core/trade/traders.js':[['const inventory = withRates(world, () => searchRoutes(ctx), rates);','globalThis.mark("routes");const inventory = withRates(world, () => searchRoutes(ctx), rates);globalThis.mark("shipping");']],
'/worker/host.js':[['post(snap, transfer);','globalThis.mark("done");snap.parts=globalThis.elapsed;snap.pairs=globalThis.pairs;post(snap, transfer);']]
};const root=process.cwd();const maps={"/core/stages/labour.js":{"Needs":"market.needs(ctx);","Decide":"market.decide(ctx);","NativeAllocation.Separate":"market.separate(ctx);","NativeAllocation.Match":"market.match(ctx);","NativeAllocation.Plots":"market.plotsStep(ctx);","NativeAllocation.Groups":"market.settleGroups(ctx);","NativeWages.Pay":"market.payWages(ctx);","NativeWages.Update":"market.derive(ctx);"},"/core/stages/clearing.js":{"NativeHouseholds.SetBudgets":"setBudgets(ctx);","NativeTraders.Spoil":"spoil(ctx);","spoilHeld":"traders.spoilHeld(ctx);","NativeServices.Run":"clearServices(ctx, book);","NativeFreight.Dispatch":"traders.dispatch(ctx);","NativePosting.Settle":"  settle(ctx);","NativeTraders.Settle":"traders.settle(ctx);","sellerIndex":"ctx.scratch.traderSellers = traders.indexSellers(ctx);"},"/core/market/clearing.js":{"NativePosting.PostSells":"production.postSells(ctx, book, s, g);","NativeTraders.PostSells":"traders.postSells(ctx, book, s, g);","Stores.sell":"stores.postSells(ctx, book, s, g);","NativePosting.PostBuys":"production.postBuys(ctx, book, s, g, false);","NativeHouseholds.PostBuys":"households.postBuys(ctx, book, s, g);","Stores.buy":"stores.postBuys(ctx, book, s, g);","NativeTraders.PostBuys":"traders.postBuys(ctx, book, s, g);","PostSites":"investment.postSiteBuys(ctx, book, s, g);","book.ClearUniform":"clearUniform(ctx, book, { base, cap: HOOKS.priceCap(world, s, g), cover, eta: etaOf(tables)[g] });","SettleBook":"settleBook(ctx, book, book.pStar);","RecordSales":"noteSales(ctx, book);","sellerUpdates":"sellerUpdates(ctx, book, book.pStar);","grid.RecordMarket":"recordMarket(world, book, s, g);","grid.UpdatePrice":"updatePrice(ctx, s, g, book);"},"/core/trade/traders.js":{"Land":"spoilTransit(ctx);","arrive":"arrive(ctx);","NativeServices.MonthEnd":"legs.monthEnd(ctx);","NativeRoutes.Run":"const inventory = withRates(world, () => searchRoutes(ctx), rates);"}};
for(let [p,keys] of Object.entries(maps)){
 for(let [k,a] of Object.entries(keys)){
 let before='const _tick=performance.now();',after='globalThis.endFn("'+k+'",_tick);';
 (edits[p]??=[]).push([a,k==='NativeRoutes.Run'?before+a+after:'{'+before+a+after+'}'])
 }
}
if(trace)for(const [file,replacements] of Object.entries(edits)){
 let source=fs.readFileSync(path.join(root,file),'utf8');
 for(const [a,b] of replacements){
  if(a===b)continue;
  if(!source.includes(a))throw Error('Missing Chrome probe '+file+' '+a);
  source=source.replaceAll(a,b);
 }
}
if(process.argv[4]==='check')process.exit(0);
function finish(msg){console.log(msg);if(chrome.pid) chrome.kill();server.close();setTimeout(()=>process.exit(),300)}
const server=http.createServer((q,r)=>{
 r.setHeader("Cross-Origin-Opener-Policy","same-origin");r.setHeader("Cross-Origin-Embedder-Policy","require-corp");const url=new URL(q.url,'http://localhost');
 if(q.headers.host!=='127.0.0.1:'+server.address().port){r.writeHead(403);return r.end()}
 if(q.url==='/'){r.setHeader('Content-Type','text/html');return r.end(html)}
 if(q.url==='/result'&&q.method==='POST'){let m='';q.on('data',d=>m+=d);q.on('end',()=>{r.end('ok');finish(m)});return}
 if(!/^\/(core|data|worker|saves|ui|maps|tables|tutorial|harness)\//.test(url.pathname)){r.statusCode=404;return r.end()}
 const f=path.resolve(root,'.'+url.pathname);
 if(!f.startsWith(root+path.sep)||!/\.(js|json|mjs)$/.test(f)||!fs.existsSync(f)){r.statusCode=404;return r.end()}
 r.setHeader('Content-Type',f.endsWith('.json')?'application/json':'text/javascript'); if(trace && edits[url.pathname]){let src=fs.readFileSync(f,'utf8');for(let [a,b] of edits[url.pathname])src=src.replaceAll(a,b);return r.end(src)}fs.createReadStream(f).pipe(r)
});
server.listen(0,'127.0.0.1',()=>{chrome=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--no-first-run','--no-default-browser-check','--disable-background-networking','--user-data-dir='+fs.mkdtempSync(path.join(process.env.TEMP,process.env.CODEX_THREAD_ID,'chrome-')),'http://127.0.0.1:'+server.address().port+'/'],{windowsHide:true,stdio:'ignore'});chrome.on('error',e=>finish(JSON.stringify({error:e.message})));setTimeout(()=>finish('timeout'),1200000)});
