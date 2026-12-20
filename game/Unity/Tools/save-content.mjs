import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createWorld, listServices } from '../../core/state.js';
import { createSim } from '../../core/tick.js';
import { compileRecipes, recipeOf } from '../../core/production.js';
import { CONSTRUCTION } from '../../core/finance/construction.js';
import { SECTION_AXES, KEY_AXES } from '../../saves/envelope.js';
import { encodeValue } from '../../saves/codec.js';
import { LAW_CAPS, NEVER_CHANGED } from '../../core/trade/tariffs.js';
import { N_TAX, TAX, RATE } from '../../core/fiscal/consts.js';
import { SRC_R, SRC_L } from '../../core/politics/unrest.js';
import { P10 } from '../../core/labour/params.js';
import { NG } from '../../core/politics/consts.js';

// Only exceptional loads need the uninitialized world or a different opening.
// Keep their data off the ordinary game-start path.
export async function saveContent(target,id,tables,opening) {
  const write=(name,data)=>writeFile(join(target,id+'.save-'+name+'.gz'),gzipSync(JSON.stringify(data),{level:1}));
  const {byId}=compileRecipes(tables);
  const methods=Object.fromEntries((tables.buildings?.rows??[]).map(({id:type})=>{
    const fallback=recipeOf(tables,{type}).id;
    return [type,byId.has(fallback)?fallback:null];
  }));
  await write('base',{state:encodeValue(createWorld(tables)),axes:SECTION_AXES,keys:KEY_AXES,methods,
    recipes:[...byId.keys()],services:listServices(tables).map(s=>s.basePrice==null&&s.id!==CONSTRUCTION),
    servants:tables.professions?.index.get('servants')??tables.professions?.index.get('laborers')??0});
  const defaults={};
  for(const mode of [0,1,4,5,6]) {
    const world=encodeValue(createSim({tables,seed:'1',finance:!!(mode&4),fiscal:!!(mode&2),pop:!!(mode&1)}).world);
    const edits=[];
    for(const key of new Set([...Object.keys(opening.state),...Object.keys(world)])) {
      const before=opening.state[key], after=world[key];
      if (after===undefined) edits.push([key]);
      else if (JSON.stringify(before)!==JSON.stringify(after)) edits.push([key,after]);
    }
    defaults[mode]=edits;
  }
  await write('defaults',defaults);
  return {caps:LAW_CAPS,never:NEVER_CHANGED,slots:N_TAX,tax:TAX,headMax:RATE.MAX[TAX.HEAD],bandMax:RATE.BAND_MAX,
    radWidth:SRC_R.length,loyWidth:SRC_L.length,min:P10.WL_MIN,max:P10.WL_MAX,groups:NG};
}
