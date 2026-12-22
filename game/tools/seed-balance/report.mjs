import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
const html=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const pct=x=>x===null?'No orders':(x*100).toFixed(2)+'%';
const number=x=>Number(x).toLocaleString('en-US');
export function writeReport(out,original,result,patch,history){
  const {summary:s,cells,blocked}=result, old=original.summary;
  const index=new Map(cells.map(c=>[c.key,c])), before=new Map(original.cells.map(c=>[c.key,c]));
  const flags=new Set(blocked);
  const rows=Array.from(new Set([...before.keys(),...index.keys()]),id=>{
    const a=before.get(id),b=index.get(id);
    return [...JSON.parse(id),a?.demand,a?.got,b?.demand,b?.got,b?.demand?b.rate:null,
      flags.has(id),a?.demand?a.rate:null,b?.failed??false,b?.posted,b?.price,b?.offered];
  });
  const columns='state,good,purpose,originalDemand,originalReceived,demand,received,unmetFraction,referenceBlocked,originalUnmet,failed,posted,price,offered';
  writeFileSync(join(out,'shortages.csv'),[columns,...rows.map(r=>r.join(','))].join('\n'));
  const counts=new Map();
  for(const e of patch)counts.set(e.kind,(counts.get(e.kind)??0)+1);
  const totals=Object.entries(s.categories).map(([k,v])=>'<tr><th>'+html(k)+'</th><td>'+pct(old.categories[k].rate)+'</td><td>'+pct(v.rate)+'</td></tr>').join('');
  const page=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Opening balance</title>
  <style>
  body{margin:auto;max-width:1100px;padding:4vw;background:#f5f4ee;color:#202d30;font:16px/1.5 system-ui}
  h1,h2{font-family:Georgia,serif;font-weight:normal;line-height:1.1}h1{font-size:clamp(32px,5vw,58px);margin:.25em 0}h2{font-size:29px}
  header{border-top:4px solid #215950;padding-top:20px}small{letter-spacing:.12em;font-weight:700;color:#215950}
  a{color:#245e58}input,select,button{font:inherit;padding:8px;background:white;border:1px solid #b4bcb7;border-radius:4px}
  button{cursor:pointer}button:disabled{opacity:.4}table{width:100%;border-collapse:collapse;text-align:right;font-variant-numeric:tabular-nums}
  td,th{padding:10px;border-bottom:1px solid #deded6;white-space:nowrap}th:first-child,td:first-child{text-align:left}
  thead{background:#204843;color:white}tbody tr:hover{background:#fff}section{overflow:auto;margin:16px 0}
  .bad{color:#98370d;background:#fee9db}.tools{display:flex;align-items:center;flex-wrap:wrap;gap:12px}
  </style><header><small>FIRST VISIBLE DAY · ${s.pass?'TARGETS MET':'REVIEW REQUIRED'}</small>
  <h1>Opening supply</h1>
  <p>Local failures fell from <b>${number(old.failures)}</b> to <b>${number(s.failures)}</b> across ${number(s.checks)} current checks. ${number(s.blocked)} checks failed the original-demand safeguard.</p></header>
  <h2>Unmet demand worldwide</h2><table><thead><tr><th>Category</th><th>Original</th><th>Candidate</th></tr></thead><tbody>${totals}</tbody></table>
  <p>Each state and good is tested separately for household use and industrial inputs. The percentage excludes unaffordable purchases, trade and restocking. A dash means there were no eligible orders.</p>
  <p>${html(Array.from(counts,([k,n])=>k+' edits '+number(n)).join(' · ')||'Unedited baseline')} · ${history.length} evaluations · ${(history.reduce((n,r)=>n+r.ms,0)/1000).toFixed(1)} seconds</p>
  <h2>Local markets</h2><div class="tools"><input id="search" type="search" placeholder="State ID or good" aria-label="State or good">
  <select id="filter" aria-label="Filter results"><option value="any">All checks</option><option value="old">Original shortages</option><option value="bad">Remaining failures</option><option value="none">Orders disappeared</option></select>
  <select id="purpose" aria-label="Type of demand"><option value="">Both uses</option><option value="home">Households</option><option value="inputs">Industrial inputs</option></select></div>
  <section><table><thead><tr><th>State</th><th>Good</th><th>Use</th><th>Original gap</th><th>Ordered</th><th>Received</th><th>New gap</th><th>Safeguard</th></tr></thead><tbody id="cells"></tbody></table></section>
  <div class="tools"><button id="prev">Previous</button><button id="next">Next</button><span id="count"></span></div>
  <p><a href="shortages.csv">All quantities (CSV)</a> · <a href="best.patch.json">All edits (JSON)</a> · <a href="iterations.jsonl">Iteration history</a></p>
  <script>
  const rows=${JSON.stringify(rows).replaceAll('<','\\u003c')};
  const el=id=>document.getElementById(id), fmt=n=>n==null?'—':Number(n.toPrecision(5)).toString(), pct=n=>n==null?'—':(100*n).toFixed(2)+'%';
  rows.sort((a,b)=>Number(b[8]||b[10])-Number(a[8]||a[10])||b[9]-a[9]);
  let page=0;
  function render(){
    const q=el('search').value.toLowerCase(),type=el('purpose').value,f=el('filter').value;
    const list=rows.filter(r=>(!type||type===r[2])&&(r[0]+' '+r[1]).toLowerCase().includes(q)&&
      (f==='any'||(f==='old'&&r[9]>.05)||(f==='bad'&&(r[8]||r[10]))||(f==='none'&&r[3]>0&&!r[5])));
    el('cells').replaceChildren();
    for(const r of list.slice(page*30,page*30+30)){
      const tr=el('cells').insertRow();
      if(r[8]||r[10])tr.className='bad';
      for(const value of [r[0],r[1],r[2],pct(r[9]),fmt(r[5]),fmt(r[6]),pct(r[7]),r[8]?'Blocked':'Clear'])tr.insertCell().textContent=value;
    }
    el('prev').disabled=page===0;el('next').disabled=(page+1)*30>=list.length;
    el('count').textContent=list.length?((page*30+1)+'–'+Math.min(list.length,(page+1)*30)+' of '+list.length):'No matching checks';
  }
  for(const id of ['search','purpose','filter'])el(id).oninput=()=>{page=0;render()};
  el('prev').onclick=()=>{page--;render()};el('next').onclick=()=>{page++;render()};render();
  </script></html>`;
  writeFileSync(join(out,'report.html'),page);
}
