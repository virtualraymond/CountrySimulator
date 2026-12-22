import { desktopTraders } from './routes-adapter.mjs';
import { monthAdapters } from './month-adapter.mjs';
import {saveAdapter} from './save-adapter.mjs';
import { CODE_CHOICES, CARD_TITLES, STATE_UNIT, optionsFor } from '../../ui/screens/cards.js';
import { buildModel, labelFrames } from '../../ui/map/painted.js';
import { layoutDown, LANES, overlaps } from '../../ui/screens/techlayout.js';
import { GOALS } from '../../core/progress/paths.js';
import { createSim } from '../../core/tick.js';
import { createWorld } from '../../core/state.js';
import { arrayShape } from './views/array-shape.mjs';
import { BULLION } from '../../core/finance/currency.js';
import { meta } from '../../core/pop/state.js';
import { makeEnvelope } from '../../saves/envelope.js';
import { ALERTS, SEV, alertInfo } from '../../ui/screens/alerts.js';
import { GAME_VERSION } from '../../worker/host.js';
import { gzipSync } from 'node:zlib';
// Build the player content from the same ordered, migrated rows the browser uses.
import { readFile, readdir, mkdir, writeFile, copyFile, cp, rm} from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DIFFS } from '../../ui/screens/setup.js';
import { FORK_NAMES, START } from '../../ui/screens/paths.js';
import { saveContent } from './save-content.mjs';
import { writeNativeData } from './native-data.mjs';
import { MAPS } from './campaigns.mjs';
import { loadSource, loadTables } from '../../data/load.js';
import { canonicalJson, hashText } from '../../core/hash.js';

const target = process.argv[2] ?? fileURLToPath(new URL('../Assets/StreamingAssets/Ledger/', import.meta.url));
const campaignPreview=process.argv.includes('--campaign-preview');
if(campaignPreview&&(!process.argv[2]||target.startsWith('--')))throw Error('A separate preview directory is required');
// Only explicit development fixtures include the browser comparison code.
const nativeOnly=!process.argv[2] || process.argv.includes('--native-only') || campaignPreview ||
  /(?:^|[\\/])StreamingAssets(?:[\\/]|$)/i.test(target);
await mkdir(target, { recursive: true });
if(campaignPreview&&(await readdir(target)).length)throw Error('Preview directory must be empty');
const selection=process.argv.find(v=>v.startsWith('--seed-map='))?.slice(11);
const seedInput=process.argv.find(v=>v.startsWith('--seed-input='))?.slice(13);
if ((selection || seedInput) && (!campaignPreview || !process.argv.includes('--simulation-only') ||
    !MAPS.some(m=>m.id===selection))) throw Error('Seed tools require an isolated simulation preview and known map');
const productionEarth=process.argv.includes('--historical-earth') || (!campaignPreview &&
  (!process.argv[2] || /(?:^|[\\/])StreamingAssets(?:[\\/]|$)/i.test(target)));
if(productionEarth && campaignPreview)throw Error('Preview and release flags cannot be combined');
const verified=productionEarth?(await import('../../tools/seed-balance/release.mjs')).verifiedEarth():null;
const catalog = [];
for (const {id, name, tables, map} of MAPS) {
  if (selection && id!==selection) continue;
  const sources = [tables, map].map(path => new URL('../../' + path, import.meta.url));
  const earthInput=process.argv.find(arg=>arg.startsWith('--earth-input='));
  if (earthInput && id==='earth1836') {
    if (!campaignPreview) throw Error('Earth candidates require --campaign-preview');
    const directory=earthInput.slice('--earth-input='.length);
    if (!directory) throw Error('Missing Earth candidate directory');
    sources[1]=pathToFileURL(directory);
  }
  if (seedInput) sources[1]=pathToFileURL(seedInput);
  if (verified && id==='earth1836') sources[1]=pathToFileURL(verified.source);
  const loaded = await loadTables(sources);
  if (verified && id==='earth1836' && verified.hash!==loaded.hash)
    throw Error('Verified Earth data changed. Regenerate and verify the historical seed.');
  await writeNativeData(target, id, loaded);
  if (!process.argv.includes('--simulation-only') || process.argv.includes('--interface-check')) {
    const techs=(loaded.tables.techs?.rows ?? []).filter(t=>t.tier!=='retired');
    const trees={};
    for (const branch of LANES) {
      const entries=techs.filter(t=>t.branch===branch);
      const tree=layoutDown(entries,{perRow:5,nodeW:176,nodeH:72,gapX:14,gapY:24,eraGap:30,eraH:30,padX:22,padY:8});
      if (overlaps(tree.nodes).length) throw Error('Overlapping research cards in '+branch);
      trees[branch]=tree;
    }
    await writeFile(join(target,id+'.trees.json'),JSON.stringify(trees));
  }
  if (id === 'aurelith') {
    const geo = JSON.parse(await readFile(new URL('../../data/aurelith/geometry.json', import.meta.url)));
    const model = buildModel(geo, loaded.tables.states.rows);
    const nations = loaded.tables.nations.index;
    const labels = labelFrames(model, s=>nations.get(loaded.tables.states.rows[s].nation));
    await writeFile(join(target, 'aurelith.map'),Buffer.from(model.sid.buffer));
    await writeFile(join(target, 'aurelith.atlas.json'),JSON.stringify({labels,width:model.W,height:model.H}));
  }
  const raw = Object.assign({}, ...(await Promise.all(sources.map(loadSource))).map(s => s.raw));
  for (const key in raw) raw[key].rows = loaded.tables[key].rows;
  await writeFile(join(target, id + '.runtime.json'), JSON.stringify(raw));
  const body = canonicalJson(raw);
  if (hashText(body) !== loaded.hash) throw Error('Table hash mismatch for ' + id);
  await writeFile(join(target, id + '.json'), body);
  // The assembled week-zero world is static content except for the seeded
  // calendar draws. Recreate those and stream positions in the player.
  const sim = createSim({ tables: loaded.tables, tablesHash: loaded.hash, seed: '1' });
  const opening = makeEnvelope(sim, {gameVersion: GAME_VERSION});
  const draws = {
    bullion: {rushStart: BULLION.RUSH_WINDOW, islesStart: BULLION.ISLES_WINDOW,
      newFields: BULLION.NEW_FIELDS_WINDOW, oldRealmsGold: BULLION.OLD_REALMS_GOLD_WINDOW},
    hungry: meta(loaded.tables).regions.filter(r => r.prof?.push?.kind === 'hungry')
      .map(r => ({id: r.id, from: r.prof.push.from, len: r.prof.push.len})),
  };
  await writeFile(join(target, id + '.opening.gz'), gzipSync(JSON.stringify(opening), {level: 1}));
  await writeFile(join(target, id + '.draws.json'), JSON.stringify(draws));
  catalog.push({id, name, hash: loaded.hash,saveShape:arrayShape(createWorld(loaded.tables)),saveRules:await saveContent(target,id,loaded.tables,opening)});
  console.log(id, loaded.hash, loaded.tables.nations.rows.length, loaded.tables.states.rows.length);
}
if (!nativeOnly) for (let i = 1; i <= 9; i++) {
  const file = 'ch' + i + '.json';
  await copyFile(new URL('../../data/tutorial/' + file, import.meta.url), join(target, file));
}
await writeFile(join(target, 'catalog.json'), JSON.stringify(catalog));
await writeFile(join(target, 'setup.json'), JSON.stringify({ alerts:Object.fromEntries(Object.keys(ALERTS).filter(kind=>kind!=='famine').map(kind=>{
  const {sev,bar,levers}=alertInfo({kind});
  return [kind,{sev,bar,keep:SEV[sev].keep,links:levers.map(x=>x.screen==='money' ? x.args?.tab ?? 'budget' : x.screen)}];
})), goals: GOALS, difficulties: DIFFS, forks: FORK_NAMES, starts: START }));
if (!process.argv.includes('--simulation-only')) {
  const artRoot=new URL('../../art/',import.meta.url);
  const index={};
  const paintings=join(target,'Paintings');
  await mkdir(paintings,{recursive:true});
  // A pack baked from earlier pictures must not outlive them.
  for(const file of ['paintings.json','paintings.pack'])await rm(join(paintings,file),{force:true});
  for(const {id,files} of JSON.parse(await readFile(new URL('manifest.json',artRoot),'utf8')).images) {
    const sorted=files.slice().sort((a,b)=>a.width-b.width);
    const small=sorted.find(x=>x.width>=96)??sorted.at(-1);
    const large=sorted.at(-1);
    index[id]=[];
    const native=sorted.filter(x=>x.use==='nativeBuilding');
    for(const item of new Set([small,...native,large])) {
      const path=id+'-'+item.width+'.webp';
      await copyFile(new URL(item.file,artRoot),join(paintings,path));
      index[id].push([path,item.width,item.height]);
    }
  }
  // The source art uses the US spelling, while goods rows use sulphur.
  index["g-sulphur"]=index["g-sulfur"];
  // Shared techniques use the same texture path so the player caches one copy.
  // Some legacy method IDs describe a different technique than their live label.
  const sharedMethods={
    "cottonp.automatic_irrigation": ["sugarp.automatic_irrigation", "tobaccop.flue_curing", "teap.automatic_irrigation", "silkp.automatic_irrigation", "vineyard.cellars_and_bottling", "rubberp.planted_groves", "opiump.automatic_irrigation", "orchard.automatic_irrigation"],
    "coalmine.pick_and_basket": ["ironmine.pick_and_basket", "goldmine.placer_panning", "sulfurpit.open_digging", "coppermine.pick_and_basket"],
    "coalmine.steam_pumps": ["ironmine.steam_pumps", "goldmine.steam_pumps", "silvermine.steam_pumps", "sulfurpit.steam_pumps", "coppermine.steam_pumps"],
    "coalmine.condensing_pumps": ["ironmine.condensing_pumps", "goldmine.condensing_pumps", "silvermine.condensing_pumps", "sulfurpit.condensing_pumps", "coppermine.condensing_pumps"],
    "coalmine.diesel_pump": ["ironmine.diesel_pump", "goldmine.diesel_pump", "sulfurpit.diesel_pump", "coppermine.diesel_pump"],
    "stock.refrigeration.refrigerated_storage": ["fishery.refrigeration.refrigerated_storage"],
    "stock.refrigeration.refrigerated_rail_cars": ["fishery.refrigeration.refrigerated_rail_cars"],
    "cottonp.train_automation.rail_transportation": ["sugarp.train_automation.rail_transportation", "tobaccop.train_automation.rail_transportation", "teap.train_automation.rail_transportation", "coffeep.train_automation.rail_transportation", "silkp.train_automation.rail_transportation", "vineyard.train_automation.rail_transportation", "rubberp.train_automation.rail_transportation", "timbercamp.transportation.rail_transportation", "coalmine.train_automation.rail_transportation", "ironmine.train_automation.rail_transportation", "goldmine.train_automation.rail_transportation", "sulfurpit.train_automation.rail_transportation", "derrick.transportation.rail_transportation", "coppermine.train_automation.rail_transportation", "opiump.train_automation.rail_transportation", "orchard.train_automation.rail_transportation"],
    "timbercamp.equipment.steam_donkey": ["coalmine.steam_automation.steam_donkey", "ironmine.steam_automation.steam_donkey", "goldmine.steam_automation.steam_donkey", "sulfurpit.steam_automation.steam_donkey", "coppermine.steam_automation.steam_donkey"],
    "coalmine.secondary.blasting": ["ironmine.secondary.blasting", "goldmine.secondary.blasting", "sulfurpit.secondary.blasting", "coppermine.secondary.blasting"],
    "coalmine.explosives.dynamite": ["ironmine.explosives.dynamite", "goldmine.explosives.dynamite", "sulfurpit.explosives.dynamite", "coppermine.explosives.dynamite"],
    "coalmine.steam_automation.none": ["ironmine.steam_automation.none", "goldmine.steam_automation.none", "sulfurpit.steam_automation.none", "coppermine.steam_automation.none", "furniture.automation.none", "steelworks.automation.none", "toolworks.automation.none", "machineworks.automation.none", "papermill.automation.none", "motorworks.automation.none", "armory.automation.none"],
    "furniture.automation.water_tube_boiler": ["steelworks.automation.water_tube_boiler", "toolworks.automation.water_tube_boiler", "machineworks.automation.water_tube_boiler", "papermill.automation.water_tube_boiler"],
    "furniture.automation.rotary_valve_engine": ["steelworks.automation.rotary_valve_engine", "toolworks.automation.rotary_valve_engine", "machineworks.automation.rotary_valve_engine", "papermill.automation.rotary_valve_engine", "armory.automation.rotary_valve_engine"],
    "brewery.patent_stills": ["cannery.distillery.patent_stills"],
    "furniture.automation.assembly_lines": ["toolworks.automation.assembly_lines", "machineworks.automation.assembly_lines", "motorworks.automation.assembly_lines", "armory.automation.assembly_lines"],
    "cottonp.train_automation.none": ["sugarp.train_automation.none", "tobaccop.train_automation.none", "teap.train_automation.none", "coffeep.train_automation.none", "silkp.train_automation.none", "vineyard.train_automation.none", "rubberp.train_automation.none", "timbercamp.transportation.none", "coalmine.train_automation.none", "ironmine.train_automation.none", "goldmine.train_automation.none", "sulfurpit.train_automation.none", "derrick.transportation.none", "coppermine.train_automation.none", "opiump.train_automation.none", "orchard.train_automation.none"],
    "farm.secondary.none": ["plots.secondary.none"],
    "cottonp.exploitation.none": ["sugarp.exploitation.none", "teap.exploitation.none", "coffeep.exploitation.none", "rubberp.exploitation.none", "orchard.banana_exploitation.none"],
    "cottonp.secondary.worker_exploitation": ["sugarp.secondary.worker_exploitation", "teap.secondary.worker_exploitation", "coffeep.secondary.worker_exploitation", "rubberp.secondary.worker_exploitation", "orchard.banana_exploitation.exploitative_practices"],
    "stock.refrigeration.none": ["fishery.refrigeration.none"],
    "coalmine.explosives.none": ["ironmine.explosives.none", "goldmine.explosives.none", "sulfurpit.explosives.none", "coppermine.explosives.none"],
  };
  for(const [source,targets] of Object.entries(sharedMethods)){
    const art=index['pm-'+source];
    if(!art) throw Error('Missing shared production method art '+source);
    for(const method of targets) index['pm-'+method]=art;
  }
  await writeFile(join(target,'interface.json'),JSON.stringify(index));
}
if (!process.argv.includes('--simulation-only')) {
  const earth = join(target,'earth1836');
  await mkdir(earth,{recursive:true});
  for (const name of ['land.webp','wash.webp','relief.png','water.json','heights','indy.glb','indy-block.png','indy-surfaces.png'])
    await cp(new URL('../../data/earth1836/' + name,import.meta.url),join(earth,name),{recursive:true});
}
const rows = JSON.parse(await readFile(join(target, (selection??'aurelith')+'.runtime.json'),'utf8')).events.rows;
// Preserve the historical table hash for existing campaigns. The player
// publishes only current card choices, even when loading old tables.
const retiredCards=new Set(['H04','D03','X06']);
const currentCards=entries=>Object.fromEntries(Object.entries(entries).filter(([id])=>!retiredCards.has(id)));
await writeFile(join(target,'events.json'), JSON.stringify({
  CODE_CHOICES:currentCards(CODE_CHOICES), CARD_TITLES:currentCards(CARD_TITLES), STATE_UNIT:[...STATE_UNIT].filter(id=>!retiredCards.has(id)),
  rows:Object.fromEntries(rows.filter(row=>!retiredCards.has(row.id)).map(row=>{
    const current=row.id==='H03'?{...row,choices:row.choices.split(' Stage 2 (if famine starts)')[0]}:row;
    return [row.id,optionsFor({event:row.id},current)];
  }))
}));

if (!nativeOnly) await browserFixtures();

async function browserFixtures() {
const runtime = join(target,'Runtime');
await mkdir(join(runtime,'data'), { recursive:true });
await copyFile(new URL('../../data/load.js',import.meta.url),join(runtime,'data','load.js'));
for (const folder of ['core','saves','worker'])
  await cp(new URL('../../' + folder, import.meta.url),join(runtime,folder),
    {recursive:true,filter: src => !src.includes('.') || src.endsWith('.js') || !/\.[a-z]+$/i.test(src)});
await monthAdapters(runtime);
await saveAdapter(runtime);
for (const [file,names] of [['production','prep'],['fiscal/nationalize','payOwners,pushRadicals'],['politics/imposition','drop,bump'],['politics/campaigns','finish'],['progress/events','fire'],['ai/gaps','freeHands'],['ai/index','DESK_BY_ID,DESKS'],['services','noteCpBill'],['market/clearing','sellerUpdates,noteSales']]) {
  const path=join(runtime,'core',file+'.js');
  await writeFile(path,await readFile(path,'utf8')+'\nexport {'+names+'};\n');
}
const fiscal=join(runtime,'core/fiscal/index.js');
const fiscalSource=await readFile(fiscal,'utf8');
const startFiscal=fiscalSource.indexOf('export function fiscalWeekly(ctx) {');
const collect=fiscalSource.indexOf('  collectWeekly(ctx);',startFiscal);
const relief=fiscalSource.indexOf('  payRelief(ctx);',collect);
const stopFiscal=fiscalSource.indexOf('// ---',relief);
if (startFiscal<0 || collect<startFiscal || relief<collect || stopFiscal<relief)
  throw Error('Fiscal calendar changed');
await writeFile(fiscal,fiscalSource+`
import {taxInputs,applyTaxes} from '../../views/taxes.mjs';
import {budgetLineInputs,applyBudgetLines} from '../../views/budget-lines.mjs';
${fiscalSource.slice(startFiscal,collect).replace('function fiscalWeekly','function* desktopFiscal')}
  applyTaxes(ctx,yield {phase:'taxes',packet:taxInputs(ctx)});
  applyBudgetLines(ctx,yield {phase:'budgetLines',packet:budgetLineInputs(ctx)});
  ${fiscalSource.slice(relief+'  payRelief(ctx);'.length,stopFiscal)}
`);
const banks=join(runtime,'core/finance/banks.js');
await writeFile(banks,await readFile(banks,'utf8')+'\nexport {holdersOf};\n');
const bonds=join(runtime,'core/finance/bonds.js');
await writeFile(bonds,await readFile(bonds,'utf8')+'\nexport {payHolder,setCarry};\n');
const households=join(runtime,'core/households.js');
await writeFile(households,await readFile(households,'utf8')+'\nexport {hh,levelPin};\n');
const investment=join(runtime,'core/finance/investment.js');
const investmentCode=await readFile(investment,'utf8');
const unmet='const um = unmetStaple(ctx);';
if(!investmentCode.includes(unmet)) throw Error('Missing household staple demand call');
await writeFile(investment,investmentCode.replace(unmet,
  "const um = ctx.scratch?.hh && 'unmetStaple' in ctx.scratch.hh ? ctx.scratch.hh.unmetStaple : unmetStaple(ctx);")+'\nexport {rampWeeks};\n');
const traders=join(runtime,'core/trade/traders.js');
await writeFile(traders,desktopTraders(await readFile(traders,'utf8')));
for (const name of ['settlement.mjs','week.mjs'])
  await copyFile(new URL('./'+name,import.meta.url),join(runtime,name));
await writeFile(join(runtime,'package.json'), JSON.stringify({type:'module', private:true}));
await cp(new URL('./views/', import.meta.url),join(runtime,'views'),{recursive:true});
await (await import('./status-content.mjs')).packageStatus(runtime);
await (await import('./tutorial-content.mjs')).packageTutorial(runtime);
for (const file of [
  'screens/gazette','screens/log','kit/tooltip','kit/scale','kit/spark','screens/country','screens/radicals',
  'kit/techunlocks','kit/laweffects','kit/chips','kit/tone','kit/pricetip','kit/own','kit/turmoil',
  'kit/reasons','kit/fmt','kit/html','kit/icons','kit/building-art','kit/goods-svg','kit/vpanel','kit/sort']) {
  await mkdir(join(runtime,'ui',file.split('/')[0]),{recursive:true});
  await copyFile(new URL('../../ui/'+file+'.js',import.meta.url),join(runtime,'ui',file+'.js'));
}
await (await import('./context-content.mjs')).packageContext(runtime);
// Only the alert reader belongs in the player. The browser bar and its DOM
// dependencies would pull in the complete web screen registry.
const drawerSource=await readFile(new URL('../../ui/screens/drawer.js',import.meta.url),'utf8');
await writeFile(join(runtime,'ui/screens/drawer-labels.js'),readerPart(drawerSource,'const LINK_KIND','export function sayAlerts'));
const alertSource=await readFile(new URL('../../ui/screens/alerts.js',import.meta.url),'utf8');
const situations=await readFile(new URL('../../ui/screens/situation.js',import.meta.url),'utf8');
const acts=await readFile(new URL('../../ui/kit/acts.js',import.meta.url),'utf8');
function readerPart(source,start,end) {
  const a=source.indexOf(start), b=source.indexOf(end,a);
  if(a<0 || b<=a) throw Error('Missing UI reader '+start);
  return source.slice(a,b);
}
const startAlerts=alertSource.indexOf('const theGroup =');
const endAlerts=alertSource.indexOf('function countChip(');
if(startAlerts<0 || endAlerts<=startAlerts) throw Error('Missing alert read model');
await writeFile(join(runtime,'ui/screens/alerts.js'),[
  "import {pct,money,num,qtyText,kHeads} from '../kit/fmt.js';",
  "import {POP} from '../../core/pop/params.js';",
  alertSource.slice(startAlerts,endAlerts),
  readerPart(alertSource,'export function recoveryText','/**'),
  readerPart(situations,'export const TITLES','const titleOf'),
  readerPart(situations,'export const rowKey','export function situationGroups'),
  readerPart(acts,'export function leverTitle','/**')
].join('\n'));
await copyFile(join(target,'events.json'),join(runtime,'events.json'));
}
