import { switchStandard } from '../core/finance/currency.js';

export function* bankOrders(ctx,cmd) {
  const {world:w,tables}=ctx,c=w.central,n=tables.nations.index.get(cmd.nation);
  const tech=id=>{
    const i=tables.techs?.index?.get(id);
    return i===undefined?0:w.nations.tech?.[n*tables.techs.rows.length+i]??0;
  };
  const packet={kind:cmd.kind,nation:cmd.nation,args:cmd.args,finance:!!c,auto:!!cmd.args?.auto};
  if (c && n!==undefined) Object.assign(packet,{
    manual:c.manual[n],banking:w.nations.banking?.[n],inspection:tech('T-44'),lastResort:tech('T-38'),
    standard:w.nations.standard?.[n],panic:w.banks?.panic?.[n],card:c.card[n]
  });
  const r=yield {phase:'bankOrders',packet};
  if (r.rateTarget!=null) c.rateTarget[r.n]=r.rateTarget;
  if (r.limitFactor!=null) c.limitFactor[r.n]=r.limitFactor;
  if (r.manual!=null) c.manual[r.n]=r.manual;
  if (r.foreignLimit!=null) w.credit.foreignLimit[r.n]=r.foreignLimit===0?cmd.args.share:r.foreignLimit;
  if (r.controls!=null) w.credit.controls[r.n]=r.controls;
  if (r.card!=null) c.card[r.n]=r.card;
  if (r.standard!=null) switchStandard(w,r.n,r.standard);
  // A non-gold suspension can reject after spending the card.
  if (r.alert) ctx.alert(r.alert);
}
