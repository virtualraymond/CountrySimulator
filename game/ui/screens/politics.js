// Shared navigation for Politics and its detail screens.
// Opened as 'laws' (Laws tab) or 'interests' (Government tab); see ui/screens.js.
import { esc } from '../kit/html.js';
import { icon,iconTier } from '../kit/icons.js';
import { pct,kHeads } from '../kit/fmt.js';
import { radicalsModel } from './radicals.js';
import { legitimacyBreakdown } from '../../core/politics/elections.js';
import { L,NLG } from '../../core/politics/consts.js';
import * as laws from './laws.js';
import * as interests from './interests.js';
import { institutions } from './money/index.js';
import * as movements from './movements.js';

export const POL_TABS = Object.freeze([['overview', 'Overview'], ['government', 'Government'], ['laws', 'Laws'], ['institutions', 'Institutions'], ['board', 'Interest Groups'], ['movements', 'Movements']]);
const modOf = (tab) => (tab === 'overview' ? overview : tab === 'institutions' ? institutions : tab === 'government' ? interests : tab === 'movements' ? movements : laws);

/** startTab(defaultTab, args) -> the tab a visit opens on, from the link's args. Pure. */
export function startTab(defaultTab, args = {}) {
  if (args.ig) return 'government';
  if (Number.isInteger(args.lg) || typeof args.group === 'string') return 'laws';
  if (POL_TABS.some(([k]) => k === args.tab)) return args.tab;
  return defaultTab;
}

export function tabsHtml(tab) {
  return `<nav class="pol-tabs" role="tablist">${POL_TABS.map(([k, n]) => `<button type="button" role="tab" class="pol-tab${k === tab ? ' on' : ''}" data-pol-tab="${k}" aria-selected="${k === tab}">${n}</button>`).join('')}</nav>`;
}

const CSS = '.scr-pol .pol-tabs{flex-wrap:wrap}.scr-pol .pol-tab{min-width:max-content}.scr-pol .lw-tabs,.scr-pol .lw-h2{display:none}';

/** view(defaultTab) -> a screen module (mount, update, unmount, captureVisit, restoreVisit). */
export function view(defaultTab) {
  let el = null, body = null, ctxRef = null, tab = defaultTab, onClick = null;

  function show(next, args = {}, announce = true) {
    const prev = modOf(tab);
    if (body.firstChild) { try { prev.unmount(); } catch (e) { console.error(e); } }
    tab = next;
    el.querySelector('.pol-tabs').outerHTML = tabsHtml(tab);
    const m = modOf(tab);
    m.mount(body, { ...ctxRef, args: m === laws ? { ...args, tab: args.tab && args.tab !== 'government' ? args.tab : tab } : args });
    if (ctxRef?.store?.snap) m.update(ctxRef.store.snap, ctxRef);
    if (announce) ctxRef?.bus?.emit?.('open', { screen: tab === 'government' ? 'interests' : 'laws', tab });
  }

  return {
    id: defaultTab === 'government' ? 'interests' : 'laws',   // the registry id it is opened as (screens.js: laws, interests)
    mount(target, ctx) {
      el = target; ctxRef = ctx;
      laws.ensureStyle('css-politics', laws.POLITICS_CSS);
      laws.ensureStyle('css-pol', CSS + overviewCSS);
      el.innerHTML = `<section class="scr-pol"><div class="po-title">Politics</div>${tabsHtml(tab)}<div class="pol-body"></div></section>`;
      body = el.querySelector('.pol-body');
      onClick = (e) => {
        const band=e.target.closest('[data-band]');
        const close=e.target.closest('[data-po-close]');
        if (close) {
          const segment=close.closest('.po-segment');
          segment.classList.add('dismissed');
          segment.addEventListener('pointerleave',()=>segment.classList.remove('dismissed'),{once:true});
        }
        if (!band && e.target.closest('.po-tip') && !e.target.closest('[data-po-close]')) return;
        for (const x of body.querySelectorAll('[data-band]'))
          x.setAttribute('aria-expanded',String(x===band && x.getAttribute('aria-expanded')!=='true'));
        const t = e.target.closest('[data-pol-tab]');
        if (t) { if (t.dataset.polTab !== tab) show(t.dataset.polTab); return; }
        const lt = modOf(tab) === laws ? laws.captureVisit().tab : tab;   // a link inside Laws may switch its tab (e.g. opening a law group)
        if (lt !== tab) { tab = lt; el.querySelector('.pol-tabs').outerHTML = tabsHtml(tab); }
      };
      el.firstElementChild.addEventListener('click', onClick);
      show(startTab(defaultTab, ctx?.args ?? {}), ctx?.args ?? {}, false);
    },
    update(snap, ctx) { if (!el) return; ctxRef = ctx; modOf(tab).update(snap, ctx); },
    unmount() {
      if (!el) return;
      try { modOf(tab).unmount(); } catch (e) { console.error(e); }
      el.firstElementChild?.removeEventListener('click', onClick);
      el.innerHTML = ''; el = null; body = null; ctxRef = null; onClick = null; tab = defaultTab;
    },
    captureVisit() { return { tab, sub: modOf(tab).captureVisit?.() }; },
    restoreVisit(v) {
      if (!v || !el) return;
      if (v.tab && v.tab !== tab) show(v.tab);
      modOf(tab).restoreVisit?.(v.sub);
      if (ctxRef?.store?.snap) modOf(tab).update(ctxRef.store.snap, ctxRef);
    },
  };
}

// The overview is read-only. Actions use the same movement commands and
// government editor as the full tabs, with no separate simulation state.
const titleCase=s=>String(s??'').replaceAll('_',' ').replace(/\b\w/g,c=>c.toUpperCase());
const panel=(name,body,cls)=>`<section class="po-panel ${cls}"><h3>${name}</h3>${body}</section>`;
const link=(tab,text)=>`<button type="button" data-pol-tab="${tab}">${text}</button>`;

export function politicsOverview(tables,snap,statik,n=0) {
  const model=interests.interestModel(tables,snap,n,statik), {parliament:P,cards}=model;
  if (!P?.cabinet[n]) return '<p>Government information is unavailable.</p>';
  const country=tables.nations.rows[n], b=legitimacyBreakdown(P,n), m=radicalsModel(tables,snap,statik,n);
  const head=cards[P.headGroup[n]], role=['','Monarch','President','Prime Minister'][P.governance[n]] ?? 'Head of state';
  const form=['','Monarchy','Presidential Republic','Parliamentary Republic'][P.governance[n]] ?? 'Government';
  const groups=cards.map((c,g)=>({...c,g})).sort((a,b)=>b.voice-a.voice);
  const strip=inside=>groups.filter(c=>!!(P.cabinet[n] & (1<<c.g))===inside && !c.marginal).map(c=>
    `<button type="button" data-open="interests" data-args="${esc(JSON.stringify({ig:c.id}))}" style="flex:${100*c.voice};--color:var(--ig-${esc(c.id)},${['#9f5e3e','#696b9d','#4f9585','#a44e4b','#799842','#b49d4b','#608aba','#927860'][c.g]})" title="${esc(c.name)} · ${pct(c.voice)} clout · ${inside?'Government':'Opposition'}">${laws.igMedal(c.row,32)}</button>`).join('');
  const balance=`<div class="po-strip"><span title="Government · ${pct(b.power)} clout">${icon('crown',{size:28})}</span><div class="po-in" style="flex:${100*b.power}">${strip(true)}</div><span title="Opposition">${icon('interests',{size:28})}</span><div style="flex:${100*(1-b.power)}">${strip(false)}</div></div>`;
  const portrait=P.ruler?.serial>1 && head ? 'pt-'+head.id : 'ru-'+country.id;
  const face=iconTier(portrait)==='art' ? icon(portrait,{size:320,label:role}) : icon('crown',{size:90});
  const ruler=`<div class="po-face">${face}<div><small>${role}</small><strong>${esc(country.name)}</strong>
    <small>Interest Group</small><b>${esc(head?.name)} ${head?laws.igMedal(head.row,24):''}</b>
    <small>Ideology</small><b>${esc(titleCase(P.ruler?.ideology))}</b></div></div>`;
  const active=groups.filter(c=>c.mood>0 || c.mood<=-2).map(c=>{
    const effect=interests.MOOD_EFFECT[c.id]?.[c.mood>0?'pleased':'angry'];
    return `<button data-open="interests" data-args="${esc(JSON.stringify({ig:c.id}))}" title="${esc(c.name+' · '+(effect??''))}">${laws.igMedal(c.row,32)} ${esc(interests.moodOf(c.mood,c.approval).word)}</button>`;
  }).join('');
  const government=panel(esc(form),interests.legitimacyMeter(P,n,b,cards,m.igs.reduce((a,x)=>a+x.people,0))+ruler+
    '<div class="po-note">Legitimacy measures how well your government represents political power. Only governing groups vote on laws.</div>'+
    link('government','Reform Government')+'<h3>Active Interest Group Traits</h3><div class="po-traits">'+(active||'No active traits')+'</div>','po-government');
  const total=m.people || 1;
  const figure=(name,x,d,cls)=>`<div><span>${name}</span><b>${kHeads(x)}</b><small class="${cls}">${d>0?'+':''}${kHeads(d)} this month</small></div>`;
  const people=m.ready ? `<div class="po-pop"><div>${figure('Loyalists',m.loy,m.dLoy,'po-good')}${figure('Radicals',m.rad,m.dRad,'po-bad')}</div>
    <div class="po-pie" role="img" aria-label="${pct(m.loy/total)} loyalists, ${pct(m.rad/total)} radicals" style="--loy:${m.loy/total*100}%;--rad:${(m.loy+m.rad)/total*100}%"></div></div>` : '';
  const rows=m.igs.slice().sort((a,b)=>b.people-a.people).map(x=>{
    const c=cards.find(y=>y.id===x.id);
    return `<button class="po-member" data-open="radicals" data-args='{"tab":"igs"}' title="${esc(x.name)} · ${kHeads(x.loy)} loyalists · ${kHeads(x.rad)} radicals">
      ${c?laws.igMedal(c.row,34):''}<span>${esc(x.name)}<b>${kHeads(x.people)}</b></span>
      <span><i style="--share:${100*x.lshare}%"></i><i style="--share:${100*x.share}%"></i></span></button>`;
  }).join('');
  const loyalty=panel('Loyalists and Radicals',people+rows+'<button data-open="radicals">Inspect changes</button>','po-loyalty');
  const leaders=groups.filter(c=>!c.marginal).map(c=>`<button data-open="interests" data-args="${esc(JSON.stringify({ig:c.id}))}">
    ${iconTier('pt-'+c.id)==='art'?icon('pt-'+c.id,{size:52}):laws.igMedal(c.row,40)}
    <span>${esc(c.name)}<small>${pct(c.voice)} clout · ${P.cabinet[n] & (1<<c.g)?'Government':'Opposition'}</small></span></button>`).join('');
  const when=P.election[n]<0 ? P.law[n*NLG+L.FRANCHISE]?'The campaign begins at month end.':'Autocracy does not hold elections.' :
    (P.campaigning[n]?'Campaign underway':'Next election')+' · '+Math.max(0,P.election[n]-snap.week)+' weeks until voting · '+pct(P.confidence[n])+' confidence';
  return balance+'<div class="po-grid">'+government+loyalty+panel('Political Movements','<div class="po-moves"></div>'+link('movements','All movements'),'po-movement')+
    panel('Interest Group Leaders',leaders+link('board','Interest Groups'),'po-leaders')+
    panel('Election','<p>'+when+'</p>'+link('government','Government and elections'),'po-election')+'</div>';
}

function compactMovements(v) {
  if (v?.error) return '<p>Movement details unavailable.</p>';
  if (!v?.movements?.length) return '<p>No political movements have formed.</p>';
  return v.movements.map(m=>`<details data-po-id="mov-${m.id}"><summary>
    ${icon(movements.ICON[m.typeId]??'people',{size:26})}<b>${esc(m.name)}</b>
    <span>Support ${pct(m.support)}<br>Activism ${pct(m.activism)}</span></summary>
    ${movements.movementCard(m,v.authority)}</details>`).join('');
}

let root=null, overviewCtx=null, serial=0;
function overviewClick(e) {
  const action=e.target.closest('[data-mv]');
  if (action && !action.disabled) {
    const kind=action.dataset.mv==='cancel'?'cancel_action':action.dataset.mv;
    overviewCtx.send({kind:'movement_'+kind,args:{movement:Number(action.dataset.id)}});
  }

}
const overview={
  mount(el,ctx) {
    root=el; overviewCtx=ctx;
    root.addEventListener('click',overviewClick);
    laws.ensureStyle('css-po-movements',movements.CSS);
  },
  update(snap,ctx) {
    if (!root) return;
    overviewCtx=ctx;
    const token=++serial;
    const band=root.querySelector('[data-band][aria-expanded=true]')?.dataset.band;
    const expanded=new Set(Array.from(root.querySelectorAll('details[open]'),x=>x.dataset.poId));
    const oldMoves=root.querySelector('.po-moves');
    root.innerHTML='<div class="po">'+politicsOverview(ctx.tables,snap,ctx.store?.static,ctx.me)+'</div>';
    const slot=root.querySelector('.po-moves');
    if (!slot) return;
    if (oldMoves) slot.replaceChildren(...oldMoves.childNodes);
    if (band) root.querySelector('[data-band="'+band+'"]')?.setAttribute('aria-expanded','true');
    for (const x of root.querySelectorAll('details')) if (expanded.has(x.dataset.poId)) x.open=true;
    const finish=v=>{
      if (serial!==token || !root) return;
      const opened=new Set(Array.from(slot.querySelectorAll('details[open]'),x=>x.dataset.poId));
      slot.innerHTML=compactMovements(v);
      for (const x of slot.querySelectorAll('details')) x.open=opened.has(x.dataset.poId);
    };
    Promise.resolve(ctx.detail?.('movements')).then(finish,()=>finish({error:true}));
  },
  unmount() {
    serial++;
    root?.removeEventListener('click',overviewClick);
    root=null; overviewCtx=null;
  }
};

const overviewCSS=`
.po-title,.po-panel>h3{background:linear-gradient(#344856,#172532 85%);border-block:1px solid #ae8c52;text-shadow:0 1px 3px #000;text-align:center;font:600 17px var(--title);color:#ead9b5;padding:8px;margin:0}
.scr-pol{--ig-millmasters:#c57851;--ig-squires:#8589c6;--ig-devout:#4f9585;--ig-leagues:#b94c49;--ig-grange:#91a858;--ig-reform_clubs:#c6a752;--ig-petty_bourgeoisie:#608aba;--ig-armed_forces:#927860}
.scr-pol:has(.po,.ig-v3) .pol-tabs [data-pol-tab="board"],.scr-pol:has(.po,.ig-v3) .pol-tabs [data-pol-tab="movements"]{display:none}
.po-title{font-size:24px;font-variant:small-caps;letter-spacing:.05em;margin-bottom:6px;border-radius:24px 24px 0 0}
.scr-pol .pol-tabs .pol-tab{flex:1}
.po{container-type:inline-size;color:#efe9d7;font-size:14px;line-height:1.4}
.po button{white-space:normal;overflow-wrap:anywhere;height:auto;min-height:30px}
.po-strip,.po-strip>div,.po-traits,.po-line,.po-pop,.po-moves summary,.po-leaders>button{display:flex;align-items:center;gap:6px}
.po-strip{margin:8px 0 14px;overflow:auto}
.po-strip>div{gap:2px;padding:3px}
.po-strip .po-in{border:1px solid #bd965d;border-radius:5px;background:#10171d}
.po-strip button{display:flex;justify-content:center;align-items:center;background:linear-gradient(#0002,#0005),color-mix(in srgb,var(--color) 60%,#273442);min-width:44px;padding:5px;border:1px solid #080d11;box-shadow:inset 0 0 8px #10191f77}
.po-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:9px;grid-template-rows:1fr auto}
.po-panel{text-align:center;background:linear-gradient(145deg,#343936ee,#181f22fa);border:1px solid #947347;box-shadow:inset 0 0 0 3px #13181d,0 4px 10px #0005;min-width:0}
.po-government,.po-loyalty{grid-row:span 2}
.po-election{grid-column:span 2}
.po-panel>button,.po-panel>p{margin:9px auto}
.po-meter{position:relative;padding:9px 10px 5px}
.po-meter>strong{font:600 17px var(--title)}
.po-segment{padding-bottom:6px}.po-track{display:flex;gap:2px;margin:6px 0 2px}
.po-segment>button{display:block;width:100%;min-height:15px;height:15px;border-radius:3px;padding:0;border:1px solid #8d764e;background:linear-gradient(#ffffff26,transparent 60%),linear-gradient(to right,#256876 var(--fill),#141d22 var(--fill))}
.po-segment>button.active{border-color:#ffe2a0;box-shadow:0 0 6px #e4ac5144}
.po-tip{display:none;position:absolute;top:49px;left:6px;width:min(390px,calc(100cqw - 22px));z-index:6;background:linear-gradient(135deg,#3c3034,#201b20);padding:13px;text-align:left;color:#e1d7c4;border:2px ridge #d0ad70;box-shadow:0 8px 26px #000a;max-height:62vh;overflow:auto}
.po-tip em,.po-good{color:#94d197}.po-bad{color:#ff8e78}
.po-tip p{margin:3px 0}.po-tip summary{cursor:pointer;color:#ffc981}
.po-tip strong{color:#fff1dc}.po-tip hr{border:none;border-top:1px solid #b894605e}
.po-inset{margin:6px 0;padding:9px;background:#160f15aa;border:1px solid #ab8952}
.po-tip [data-po-close]{float:right;min-height:22px;padding:0 7px;margin-left:6px}
.po-track:not(:has([aria-expanded=true])) .po-segment:not(.dismissed):hover .po-tip,.po-segment>button:focus-visible+.po-tip,.po-segment>button[aria-expanded=true]+.po-tip{display:block}
.po-segment:hover .po-tip{z-index:7}
.po-line{justify-content:space-between}
.po-face{position:relative;min-height:240px;background:linear-gradient(90deg,#16263411,#14181b77),url('art/banners/bn-parliament-640.webp') center/cover;border-block:2px ridge #b49055;display:flex;align-items:end;isolation:isolate;overflow:hidden}
.po-face>.ic{position:absolute;inset:auto auto 0 -12%;width:96%!important;height:100%!important;object-fit:contain;object-position:bottom;z-index:-1}
.po-face>div{padding:10px;text-align:right;margin-left:auto;width:62%;background:linear-gradient(90deg,transparent,#0c1116dc 35%);text-shadow:0 1px 4px #000}
.po-face small,.po-face strong,.po-leaders small,.po-member b,.po-pop b,.po-pop small{display:block}
.po-face small{color:#f4ba83;margin-top:7px}
.po-note,.po-traits,.po-moves{padding:10px}
.po-traits{flex-wrap:wrap;justify-content:center}.po-traits button{font-size:12px}
.po-pop{justify-content:space-evenly;padding:14px 6px}.po-pop>div>div{padding:6px}
.po-pop b{font:600 20px var(--title)}
.po-pie{width:36%;aspect-ratio:1;border:5px ridge #ba965a;border-radius:50%;background:conic-gradient(from 90deg,#4c9554 var(--loy),#a24240 var(--loy) var(--rad),#807a71 var(--rad));box-shadow:0 2px 8px #000b,inset 0 0 10px #0008}
.po-panel>.po-member{display:grid;width:96%;grid-template-columns:34px minmax(70px,1fr) 40%;font-size:12px;align-items:center;text-align:left;background:#171c1f66;border:none;padding:7px;margin:3px auto}
.po-member i{display:block;height:8px;background:linear-gradient(to right,#66a75b var(--share),#121619 var(--share));margin:4px 0}
.po-member i+i{background:linear-gradient(to right,#c25b4b var(--share),#121619 var(--share))}
.po-leaders>button,.po-moves summary{width:94%;text-align:left;justify-content:flex-start;gap:9px;padding:7px}
.po-leaders>button>.ic{border:1px solid #a88d55;border-radius:50%}
.po-moves summary{cursor:pointer;border:1px solid #967549;border-radius:4px;background:linear-gradient(#384958,#222d39);margin:6px auto;box-sizing:border-box;width:100%;flex-wrap:wrap}
.po-moves summary b{flex:1}.po-moves summary span{font-size:12px;color:#e4d3b2}.po-moves details{text-align:left}
.po-moves .mv-card{padding:7px;font-size:13px}.po-moves .mv-card header{flex-wrap:wrap}
.po-moves .mv-row>small{white-space:normal}
@container(max-width:1160px){.po-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.po-government,.po-loyalty{grid-row:auto}}
@container(max-width:620px){.po-grid{grid-template-columns:minmax(0,1fr)}.po-election{grid-column:auto}}
`;
