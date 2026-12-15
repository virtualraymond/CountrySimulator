// balance harness: load in test-ff page; window.__bal(weeksTotal) -> rows per decade
window.__stat=function(){const D=__dbg,P=D.NAT[D.player],px=__px(),ut=__ut,[S,Dm]=__sd(),G=__G;
 const emp=(f)=>{let j=0,w=0;for(const t of D.ST)if(t.owner>=0&&f(t)){j+=Math.min(t.jobs||0,t.wf||0);w+=t.wf||0}return w?j/w:0};
 let us=0,un=0;const pr={};for(const g in G){if(g==='gold')continue;if((S[g]||0)>1){us+=ut[g];un++}pr[g]=+(px[g]/G[g][1]).toFixed(2)}
 const ai=D.NAT.filter(n=>n.ai);
 return{yr:__dt().getFullYear(),gdp:Math.round(P.gdp),empP:+emp(t=>t.owner===D.player).toFixed(3),empW:+emp(t=>true).toFixed(3),util:+(us/Math.max(1,un)).toFixed(3),
  sol:+P.sol.toFixed(2),solW:+(D.NAT.reduce((a,n)=>a+(n.sol||0)*(n.pop||0),0)/D.NAT.reduce((a,n)=>a+(n.pop||0),0)).toFixed(2),treas:Math.round(P.treas),
  aiT:Math.round(ai.reduce((a,n)=>a+n.treas,0)/ai.length),aiTmin:Math.round(Math.min(...ai.map(n=>n.treas))),gdpW:Math.round(D.NAT.reduce((a,n)=>a+n.gdp,0)),
  ut:Object.fromEntries(Object.keys(G).filter(g=>(S[g]||0)>1).map(g=>[g,+ut[g].toFixed(2)])),pr}};
window.__bal=function(chunk){const r=__dbg.auto(chunk,{tech:1,rail:1,full:1});return __stat()};
window.__run=async function(o={}){if(window.__mod){if(o.labx)__mod.labx=o.labx;if(o.gc)__mod.gc=o.gc;if(o.pwq)__mod.pwq=o.pwq}
 await new Promise(r=>setTimeout(r,2500));document.querySelectorAll('[data-n]')[o.nat||0].click();await new Promise(r=>setTimeout(r,300));[...document.querySelectorAll('button')].find(b=>/Skip guide/i.test(b.textContent))?.click();
 const rows=[];for(let i=0;i<7;i++)rows.push(__bal(i==0?52*8:520));rows.push(__bal(52*5));window.__rows=rows;
 return rows.map(r=>[r.yr,r.gdp,r.gdpW,r.empP,r.empW,r.util,r.sol,r.solW,r.treas,r.aiT,r.aiTmin].join(' ')+' | '+Object.entries(r.ut).map(e=>e[0].slice(0,4)+e[1]).join(' ')).join('\n')};
window.__brief=()=>{const r=__rows;const L=r.slice(0,7).map(x=>[x.yr,x.gdp,x.gdpW,x.empP,x.empW,x.util,x.sol,x.solW,x.aiT].join(' '));const pr=r[6].pr,hi=Object.entries(pr).filter(e=>e[1]>1.5).map(e=>e[0]+e[1]).join(' ');let j=0,w=0,sh=0;for(const t of __dbg.ST){if(t.owner<0)continue;j+=t.jobs;w+=t.wf;if(t.eff<.97)sh++}return L.join('\n')+'\nhi:'+hi+' ratio '+(j/w).toFixed(2)+' short'+sh};
