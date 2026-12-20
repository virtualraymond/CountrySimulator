import { STANDARD_LAW_IDS } from '../core/finance/currency.js';
import { hasTech } from '../core/finance/centralbank.js';

export function* currencyOrders({world:w,tables,alert},cmd) {
  const n=typeof cmd.nation==='number'?cmd.nation:tables.nations.index.get(cmd.nation);
  const valid=n>=0&&n<w.dims.nNations;
  const nat=w.nations,B=w.banks,C=w.central;
  const packet={valid,suspend:cmd.kind==='suspendGold',requested:cmd.args?.standard??cmd.standard,ids:STANDARD_LAW_IDS};
  if(valid)Object.assign(packet,{current:nat.standard[n],par:nat.par[n],silverPrice:w.continent.bullion.silverPrice,
    gold:B?.gold[n],silver:B?.silver[n],centralGold:C?.gold?.[n]??0,centralSilver:C?.silver?.[n]??0,
    deposits:B?.deposits[n],hoard:B?.hoard[n],paper:hasTech(w,tables,n,'T-29')});
  const r=yield {phase:'currencyOrders',packet};
  if(r.code)alert({kind:'command-rejected',command:cmd.kind,code:r.code});
  else if(r.standard!=null) {
    if(r.peg!=null)nat.metalPar[n]=r.peg;
    nat.standard[n]=r.standard;
    w.continent.bullion.parNoted[n]=r.noted;
  }
}
