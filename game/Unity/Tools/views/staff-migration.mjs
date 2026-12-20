import { encodeValue, decodeValue } from '../saves/codec.js';
import { P10, V3_PKG } from '../core/labour/params.js';
import { ensureStaff } from '../core/labour/market.js';
import { staffingInputs, applyStaffing } from './staffing.mjs';
import { matchingInputs, applyMatching } from './matching.mjs';
import { groupInputs, applyGroups } from './groups.mjs';

// Called only when the save lacked a labour revision before missing columns
// were filled. Reconstruct startStaff without running a week or paying wages.
export function* staffMigration(world,tables) {
  const h=world.households,l=world.labour;
  if (!h || !l) return;
  const buildings=world.buildings.filter(b=>!b.plot);
  const level=new Float64Array(h.wl.length);
  for (let i=0;i<level.length;i++) level[i]=h.level?.[i]??0;
  const packet=encodeValue({level,notes:!!h.lvlNote,pkg:V3_PKG,min:P10.WL_MIN,max:P10.WL_MAX,
    week:world.week,opened:Float64Array.from(buildings,b=>b.opened??-52)});
  const result=decodeValue(yield {operation:'staffMigration',packet});
  for (let i=0;i<h.wl.length;i++) {
    h.wl[i]=result.wl[i];
    if (h.lvlNote) h.lvlNote[i]=result.lvlNote[i];
    h.incE[i]=h.incomeLast?.[i]??0;
    h.rho[i]=1;
  }
  h.onPlot?.fill(0); h.onPlotS?.fill(0);
  l.plotQuit?.fill(0); l.crewFill?.fill(1);
  l.wk={maxStep:0,coolBreaks:0}; l.pins=[];
  const ctx={world,tables,scratch:{},date:{weekOfMonth:0,monthEnd:false},reason(){},alert(){},week:world.week};
  for (const b of buildings) { delete b.emp; delete b.revE; delete b.costE; }
  for (const b of buildings) {
    delete b.wage;
    ensureStaff(world,tables,b,-52);
  }
  // applyStaffing also snapshots monthly wages at week zero. Only invoke
  // its demand logic here, preserving the saved monthly wage column.
  applyStaffing({...ctx,date:{weekOfMonth:1,monthEnd:false}},
    yield {operation:'staffing',packet:staffingInputs(ctx)});
  for (const [i,b] of world.buildings.entries()) if (!b.plot) b.emp=Array.from(ctx.scratch.emp.need[i]);
  applyMatching(ctx,yield {operation:'matching',packet:matchingInputs(ctx)});
  applyGroups(ctx,yield {operation:'groups',packet:groupInputs(ctx)});
  for (const [i,b] of buildings.entries()) {
    b.firedMonth=0; b.excessMonth=0; b.poachedMonth=0; b.quitMonth=0;
    b.opened=result.opened[i];
  }
  l.p10=result.p10;
}
