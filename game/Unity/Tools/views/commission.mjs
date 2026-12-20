import { redeemBond } from '../core/finance/bonds.js';

export function* commission(ctx) {
  const {world:w,tables,date}=ctx, p=w.progress, nat=w.nations;
  const active=[], byNation=new Map();
  for(let n=0;n<w.dims.nNations;n++) {
    if(!(w.week<p.commissionUntil[n])) continue;
    const bonds=[];
    byNation.set(n,bonds);
    active.push({n,bonds,tariff:nat.tariffWeek?.[n]??0,cash:nat.treasury[n],debt:nat.debt?.[n]??0,
      totalTariff:p.commissionTariff[n],paid:p.commissionPaid[n],month:p.commissionMonth[n]});
  }
  if(!active.length) return;
  const list=w.credit?.bonds??[];
  for(let i=0;i<list.length;i++) byNation.get(list[i].issuer)?.push([i,list[i].face]);
  const {issuers,share}=yield {phase:'commission',packet:{active,monthEnd:!!date?.monthEnd}};
  // The recorded indices remain valid through redemption. A zero-face
  // bond is removed later, by the regular weekly bond processing.
  for(const {n,payments,tariff,paid,month,report} of issuers) {
    p.commissionTariff[n]=tariff;
    for(const [i,amount] of payments) redeemBond(ctx,list[i],amount);
    p.commissionPaid[n]=paid;
    p.commissionMonth[n]=month;
    if(report) {
      ctx.reason({kind:'loss',actor:{type:'nation',id:tables.nations.rows[n]?.id??n},act:'commission',amount:month,
        because:[{factor:'defaults_10y',value:2},{factor:'share',value:share}]});
      p.commissionMonth[n]=0;
    }
  }
}
