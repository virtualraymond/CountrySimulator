import {readFileSync} from 'node:fs';

// The JavaScript reference keeps the supplier rule it was retired with. This
// adds the live one, written apart from the C# code that it checks:
// - A market is short when local output, staffable idle output and local stock
//   leave its sales and its stock target open. Merchant stock does not count.
// - A source can spare its whole stock and output above one shared reserve and
//   its local sales. Merchant stock counts here.
// - A short market looks for suppliers up to 1.75 times its base price.
const live=`
function liveCurve(cover,eta,x){
  if(cover===.2)return Math.pow(x,-eta);
  const join=1.75*eta/(eta+1),low=Math.pow(join,-eta);
  return x>=join?Math.max(0,1.75-x)*low/(1.75-join):Math.pow(x,-eta);
}
function liveStock(world,tables){
  const nG=world.dims.nGoods,size=world.dims.nStates*nG,index=tables.goods.index;
  const local=new Float64Array(size),merchants=new Float64Array(size),withheld=new Float64Array(size);
  const {offerMult,typeCls}=world.politics??{};
  for(const b of world.buildings)for(const id in b.held){
    const g=index.get(id);
    if(g===undefined)continue;
    const i=b.state*nG+g,offer=!b.plot&&offerMult?offerMult[b.state*4+(typeCls?.[b.type]??3)]:1;
    local[i]+=b.held[id];
    if(offer<1)withheld[i]+=(1-Math.max(0,offer))*b.held[id];
  }
  const held=world.trade.held;
  for(let k=0;k<held.length;k++)if(held[k]>0)merchants[k%size]+=held[k];
  return {local,merchants,withheld};
}
function liveGap(world,tables,own=ownOutput(world,tables)){
  const nG=world.dims.nGoods,{flowAvg}=world.markets,cover=coverOf(tables),idle=idleOutput(world,tables);
  const {local}=liveStock(world,tables);
  return Float64Array.from(flowAvg,(sales,i)=>{
    if(!(sales>0))return 0;
    const ready=idle[i]>0?Math.min(idle[i],3*(.05*own[i]+.005*(own[i]+idle[i]))):0,need=sales-own[i]-ready;
    return Math.max(0,need+(cover[i%nG]*sales+3*Math.max(0,need)-local[i])/8);
  });
}
function liveSpare(world,tables,own=ownOutput(world,tables)){
  const nG=world.dims.nGoods,{flowAvg,exportAvg,base,pe}=world.markets,cover=coverOf(tables),eta=etaOf(tables);
  const {local,merchants,withheld}=liveStock(world,tables);
  return Float64Array.from(flowAvg,(sales,i)=>{
    const total=local[i]+merchants[i]+own[i]-withheld[i],home=Math.max(0,sales-(exportAvg?.[i]??0));
    if(total<=home)return 0;
    const g=i%nG,reserve=cover[g]*sales;
    return Math.max(0,total-home-(reserve>0&&base[i]>0?reserve*liveCurve(cover[g],eta[g],pe[i]/base[i]):0));
  });
}
function liveLimit(world,gap,i,price){return gap[i]>.01?Math.max(price,1.75*world.markets.base[i]):price;}
`;

const file=new URL('../../core/trade/traders.js',import.meta.url);
// Source text with absolute imports, for a check that loads it by hook.
export function liveTraders(extra=''){
  let source=readFileSync(file,'utf8').replace(/\r\n/g,'\n');
  const swap=(from,to)=>{
    if(source.split(from).length!==2)throw Error('Expected one reference line: '+from);
    source=source.replace(from,()=>to);
  };
  swap('function spareGoods(world, tables, own = ownOutput(world, tables), stock = shelvesOf(world, tables)) {\n',
    'function spareGoods(world, tables, own = ownOutput(world, tables)) {\n  return liveSpare(world, tables, own);\n}\nfunction retiredSpare(world, tables, own = ownOutput(world, tables), stock = shelvesOf(world, tables)) {\n');
  swap('const use = (s) => importGap(world.markets, ownOut, s * nG + g),','const use = (s) => gapAt[s * nG + g],');
  swap('spare = spareGoods(world, tables, ownOut);\n  const live','spare = spareGoods(world, tables, ownOut), gapAt = liveGap(world, tables, ownOut);\n  const live');
  swap('  const shelf = shelvesOf(world, tables);\n  const spareAt','  const shelf = shelvesOf(world, tables), gapAt = liveGap(world, tables, ownOut);\n  const spareAt');
  swap('const dN = natOf[d], pd = asks[d],','const dN = natOf[d], pd = liveLimit(world, gapAt, d * nG + g, asks[d]),');
  swap('const top = [], N = Math.max(0, importGap(world.markets, ownOut, d * nG + g));','const top = [], N = gapAt[d * nG + g];');
  swap('  const ports = legs.ports(world, ctx.tables), byGood = [];','  const ports = legs.ports(world, ctx.tables), byGood = [], gapAt = liveGap(world, ctx.tables);');
  swap('    const price = world.markets.pe[dst * nG + g];\n    const route = {','    const price = liveLimit(world, gapAt, dst * nG + g, world.markets.pe[dst * nG + g]);\n    const route = {');
  source=source.replace(/from '([.][^']+)'/g,(_,path)=>"from '"+new URL(path,file).href+"'")+live+
    '\nexport {ownOutput,spareGoods,liveGap};\n'+extra;
  return source;
}
export const loadTraders=extra=>import('data:text/javascript;base64,'+Buffer.from(liveTraders(extra)).toString('base64'));
