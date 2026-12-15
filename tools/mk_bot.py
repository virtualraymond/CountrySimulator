import io,sys
src,dst=sys.argv[1],sys.argv[2];s=io.open(src,encoding='utf-8').read()
a="resize();setSpeed(0);ui();"
s=s.replace(a,a+"""
window.__dbg={setDiff:d=>{DIFF=d},sel:t=>select(t),get panic(){return [PANIC,lastPanic]},setPanic:v=>{PANIC=v},NAT,ST,EV,WON,PEV,get evtOpen(){return evtOpen},tick:()=>tick(),draw:()=>draw(),life:()=>drawLife(),get WONBY(){return WONBY},setW:(k,id)=>{WONBY[k]=id},get player(){return player},
 auto:(weeks,opts={})=>{const log=[];for(let w=0;w<weeks&&!ended;w++){const n=NAT[player];
   if(evtOpen){const o=[...document.querySelectorAll('#evtc .opt')].filter(b=>!b.disabled);(opts.ai&&o[0]||document.querySelector('#evtc .opt:last-child')).click()} // the AI-brained bot takes the first option it can afford
   if(opts.ai){aiSched(n);if(!n.cur){const k=aiResearchPick(n);if(k)n.cur=k}}else
   if(!opts.idle){for(let tries=0;tries<3;tries++){let best=null;for(const t of ST){if(t.owner!==player)continue;for(const k of BK){if(k==='rail')continue;if(canBuild(n,t,k))continue;const e=estProfit(n,t,k);if(e.p<=.5)continue;const wk=costOf(n,k)/e.p;if(!best||wk<best.wk)best={t,k,wk}}}
     if(best&&best.wk<(opts.maxwk||60))build(n,best.t,best.k);else break}
   if(opts.rail&&n.treas>2000){const t=ST.find(t=>t.owner===player&&!canBuild(n,t,'rail'));if(t)build(n,t,'rail')}
   if(opts.tech&&!n.cur){const o=TECH.filter(x=>techOpen(n,x));if(o.length)n.cur=o[0].k}
   if(opts.full){if(!n.wp){const w=WON.find(w=>!wonCan(n,w));if(w)wonStart(n,w)}fundUni(n);n.pol.spend='works';if(n.q.length>=slots(n)&&n.treas>bxCost(n)*1.5)hireBuilders(n);}if(opts.land&&n.treas>1500){const fr=buyable(n);if(fr.length)buy(n,fr[0],true)}}
   tick();if(week%520===0)log.push([date.getFullYear(),Math.round(n.gdp),Math.round(n.treas),+n.sol.toFixed(1),techN(n),mineOf(n).length,[...NAT].sort((a,b)=>prestige(b)-prestige(a)).indexOf(n)+1])}
  return{log,rank:[...NAT].sort((a,b)=>prestige(b)-prestige(a)).map(o=>[o.short,prestige(o),Math.round(o.gdp),Math.round(o.treas),+o.sol.toFixed(1)]),sd:Object.fromEntries(GK.map(g=>[g,Math.round(lastS[g])+'/'+Math.round(lastD[g])+' £'+price[g].toFixed(1)]))}}};""",1)
io.open(dst,'w',encoding='utf-8').write(s)
