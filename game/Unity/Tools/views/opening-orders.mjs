import {encodeValue,decodeValue} from '../saves/codec.js';
import {buildingOrders} from './building-orders.mjs';
import {constructionOrders} from './construction-orders.mjs';
import {movementOrders} from './movement-orders.mjs';
import {treasuryOrders} from './treasury-orders.mjs';
import {blocOrders} from './bloc-orders.mjs';
import {diplomaticOrders} from './diplomatic-orders.mjs';
import {ownershipOrders} from './ownership-orders.mjs';
import {politicalOrders} from './political-orders.mjs';
import {taxOrders} from './tax-orders.mjs';
import {tradeOrders} from './trade-orders.mjs';
import {researchOrders} from './research-orders.mjs';
import {currencyOrders} from './currency-orders.mjs';
import {bankOrders} from './bank-orders.mjs';
import {institutionOrders} from './institution-orders.mjs';
import {worksPolicies} from './works-policies.mjs';

function* policy(ctx,cmd) {
  const w=ctx.world, state={week:w.week,startYear:w.startYear,alerts:[]};
  const field={quarantine:'quarantine',set_economic_system:'econ',set_plan_order:'planOrder',set_decree:'decrees',set_store_order:'storeOrders'}[cmd.kind];
  if(field)state.nations={[field]:w.nations[field]};
  if(cmd.kind==='set_store_order')state.states={nation:w.states.nation};
  if(cmd.kind==='set_output_mod')Object.assign(state,{dims:w.dims,mods:{output:w.mods.output}});
  if(cmd.kind==='progress_setup')state.setup=w.setup;
  if(cmd.kind==='choose_path' && w.progress) {
    const {archetype,fork,forkWeek}=w.progress;
    state.progress={archetype,fork,forkWeek};
  }
  const reply=yield {phase:'policyOrder',packet:JSON.stringify({cmd,state:encodeValue(state)})};
  const result=decodeValue(reply.state);
  if(field) {
    const value=result.nations[field];
    if(ArrayBuffer.isView(value)) w.nations[field].set(value);
    else w.nations[field]=value;
  }
  if(result.setup)Object.assign(w.setup,result.setup);
  if(result.mods)w.mods.output.set(result.mods.output);
  if(result.progress) {
    w.progress.fork.set(result.progress.fork);
    w.progress.forkWeek.set(result.progress.forkWeek);
  }
  for(const a of result.alerts)ctx.alert(a);
  for(const r of reply.reasons)ctx.reason(r);
}

const actions=new Map();
for(const [fn,kinds] of [
  [currencyOrders,['setStandard','suspendGold']],
  [buildingOrders,['set_method','set_idle','downsize']],
  [constructionOrders,['state_build','state_build_move','state_build_cancel','state_site_cancel']],
  [movementOrders,['debug_political_events','press_claim','movement_bolster','movement_suppress','movement_cancel_action']],
  [treasuryOrders,['repay_now','lend_abroad','issue_bond','nudge']],
  [blocOrders,['formBloc','inviteToBloc','imposeLaw','imposeAnswer','askToJoin','adoptPrinciple','changePrinciple','leaveBloc']],
  [diplomaticOrders,['proposeAgreement','improveRelations','recallEmbassy','cancelAgreement','retaliate','truce']],
  [ownershipOrders,['buy_held','nationalize']],
  [politicalOrders,['event_choose','startCampaign','cancelCampaign','reform_government','set_law','patronage','concede','decree']],
  [taxOrders,['set_tax_on','set_tax','set_duty','set_spending','set_stamp']],
  [tradeOrders,['setTariff','tariffException','setTariffLevel','override','debug_free_freight']],
  [researchOrders,['researchQueue','setResearchAuto','setAutoMethods','buyLicence']],
  [policy,['quarantine','set_economic_system','set_plan_order','set_decree','set_store_order','set_output_mod','progress_setup','choose_path']],
  [bankOrders,['setBankRate','setLendingLimit','setForeignLimit','capitalControls','crisisCard']],
  [institutionOrders,['set_schools','set_workplace_safety','set_health','set_social_security','set_police','set_home_affairs']],
  [worksPolicies,['set_works_pause','set_private_ban','set_works_autopause','set_works','set_auto_budget','set_auto_build','set_repay']]
])for(const kind of kinds) {
  if(actions.has(kind))throw Error('Duplicate opening order '+kind);
  actions.set(kind,fn);
}
export const openingKinds=Object.freeze([...actions.keys()]);

// Each order sees the effects of all preceding commands. Unknown kinds in
// imported saves retain their browser alerts.
export function* dispatchOpening(ctx,cmd,receipt) {
  const fn=actions.get(cmd.kind);
  if(!fn) {
    ctx.alert({kind:'command-unknown',command:cmd.kind});
    return;
  }
  const first=ctx.world.alerts.length;
  yield* fn(ctx,cmd);
  if(cmd.args?.receiptId && cmd.src!=='ai') {
    let rejection;
    for(let i=first;i<ctx.world.alerts.length;i++) {
      const a=ctx.world.alerts[i];
      if(a.kind==='command-rejected')rejection=a.code;
    }
    receipt(cmd.kind,rejection);
  }
}
