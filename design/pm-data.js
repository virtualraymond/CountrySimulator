/* ---------- production methods (PMG) ----------
   Ledger of Nations · design data block, ready to paste (see design/PM-DESIGN.md for the rules).

   PMG[buildingKey] = array of groups. A group: {g, n, o:[options], meta?}
     g    group id, unique within the building. 'base' = the method (FULL recipe); 'own' = ownership;
          every other id ('power','soil','shift','fuel',...) is a secondary group (DELTAS).
     n    display name. meta:1 = compact "house rules" row in the UI (shift, own), defaulted nation-wide.
   An option: {k, n, d, req, in, out, emp, icon, om?, im?, fx?}
     req  null, or {tech:'key'|['k1','k2'], law:'grp:opt' | 'grp:opt1|opt2' | 'grp:!opt'} (all parts must hold)
     base options: in/out are the FULL recipe per building level per week; emp multiplies B[k].emp.
     secondary/own options: in/out are DELTAS added to the base recipe (may be negative; totals clamp at 0);
          emp multiplies (stacked: final emp = B[k].emp x product of every active option's emp).
     om   output multiplier (outputs only), default 1. im = input multiplier (inputs only), default 1.
          Applied after summing: final out = (base.out + sum deltas) x product(om); final in likewise with im.
     fx   non-goods effects, per building level unless noted:
          sol    living standard in the state (summed over levels, state total clamped to -1.5..+1.5)
          smoke  added smoke weight (factories start at 1 per level, everything else at 0)
          infra  railway: output bonus per rail level for every building in the state (replaces .08/.14)
          svc    service buildings: multiplier on the building's service effect (multiplicative across groups)
          pool   ownership: multiplier on this building's share of the private investor pool (default 1)
          treas  ownership: share of this building's value added paid straight into the treasury
          wage   ownership: weight of this building's value added in the state's wage figure (default 1)
          ig     {ind|land|work: n}: interest-group approval, applied once nation-wide when 25%+ of the
                 nation's levels of that building type use the option (each group capped at +-2 from PMs)
          panic  stock exchange: added share of financial-panic damage (negative = protection)
   The FIRST option of every group is the 1836 default, needs no tech, and (with the other defaults)
   reproduces today's B recipe exactly, so the 1836 economy is unchanged.
*/

/* shared groups ---------------------------------------------------------------------------------- */
// Working day: shapes hours, not machines. Gated by the Labour law.
const PM_SHIFT={g:'shift',n:'Working day',meta:1,o:[
 {k:'day',n:'Customary day',d:'Ten or eleven hours, Sundays off. No special effects.',req:null,in:{},out:{},emp:1,icon:'timer'},
 {k:'long',n:'Twelve-hour shifts',d:'The same crews stay at the benches two hours longer: 15% more throughput (inputs too) with no new hires, but the town grows weary (living standard -0.06 a level).',req:{law:'lab:long'},in:{},out:{},emp:1,om:1.15,im:1.15,fx:{sol:-.06,ig:{ind:1,work:-1}},icon:'timer'},
 {k:'relay',n:'Relay shifts',d:'Two crews under electric light keep the works running round the clock: 35% more throughput, 45% more hands.',req:{tech:'dynamo'},in:{},out:{},emp:1.45,om:1.35,im:1.35,fx:{sol:-.02},icon:'bolt'},
 {k:'eight',n:'Eight-hour day',d:'Shorter hours and more hands for the same work: 15% more jobs, living standard +0.06 a level. Workers approve.',req:{law:'lab:acts'},in:{},out:{},emp:1.15,fx:{sol:.06,ig:{work:1}},icon:'ig-workers'}]};

// Ownership: who takes the profits. Gated by the Economy law (and joint-stock / union technology).
const PM_OWN={g:'own',n:'Ownership',meta:1,o:[
 {k:'priv',n:'Private proprietors',d:'Family firms and partners. Profits feed the private investor pool as today.',req:{law:'eco:!state'},in:{},out:{},emp:1,fx:{pool:1},icon:'coin'},
 {k:'joint',n:'Joint-stock company',d:'Shareholders and salaried managers: half as much again flows to the investor pool, and the clerks trim the payroll a little.',req:{tech:'joint',law:'eco:!state'},in:{},out:{},emp:.95,fx:{pool:1.5,ig:{ind:1}},icon:'scroll'},
 {k:'state',n:'State-run works',d:'A ministry runs the plant: a quarter of its value added goes straight to the treasury, nothing to private investors, and posts are handed out generously (+8% staff).',req:{law:'eco:mid|state'},in:{},out:{},emp:1.08,fx:{pool:0,treas:.25,ig:{ind:-1}},icon:'crown'},
 {k:'coop',n:'Workers’ co-operative',d:'The workers own the shares: nothing goes to investors or the treasury, but the plant’s earnings count 25% more toward local wages.',req:{tech:'unions',law:'eco:mid|state'},in:{},out:{},emp:1,fx:{pool:0,wage:1.25,ig:{work:1,ind:-1}},icon:'handshake'}]};

// Motive power for light industry. s scales the fuel to the size of the works.
const PM_POWER=s=>({g:'power',n:'Motive power',o:[
 {k:'water',n:'Water wheels and muscle',d:'Mill-races, treadles and horse gins. No fuel, no extra output.',req:null,in:{},out:{},emp:1,icon:'drop'},
 {k:'steam',n:'Stationary steam engines',d:'A boiler house and line shafting: output +15% for a steady appetite for coal. Smoky.',req:{tech:'pumps'},in:{coal:+(.5*s).toFixed(2)},out:{},emp:1,om:1.15,fx:{smoke:.3},icon:'coal'},
 {k:'motor',n:'Electric motors',d:'Belts driven from a motor on each floor: output +25%, cleaner air.',req:{tech:'dynamo'},in:{electricity:+(.5*s).toFixed(2)},out:{},emp:.95,om:1.25,fx:{smoke:-.3},icon:'electricity'},
 {k:'unit',n:'Unit-drive wiring',d:'A motor in every machine: output +45%, fewer hands, the least smoke. Needs machinery for the motors.',req:{tech:'electric'},in:{electricity:+(.8*s).toFixed(2),machinery:+(.1*s).toFixed(2)},out:{},emp:.9,om:1.45,fx:{smoke:-.4},icon:'bolt'}]});

// Haulage in mines and pits
const PM_HAUL={g:'haul',n:'Haulage',o:[
 {k:'pony',n:'Pit ponies and tubs',d:'Ponies drag the tubs to the shaft. No special effects.',req:null,in:{},out:{},emp:1,icon:'pickaxe'},
 {k:'rails',n:'Underground rails',d:'Steel rails to every face: +0.7 output a level.',req:{tech:'bessemer'},in:{steel:.15},out:{_main:.7},emp:1,icon:'steel'},
 {k:'wind',n:'Steam winding engines',d:'Engines haul cages and tubs: +1 output a level with 10% fewer hands.',req:{tech:'parts'},in:{machinery:.1,coal:.2},out:{_main:1},emp:.9,icon:'gear'}]};
// helper: resolve _main to the building's main output good
const pmMain=(grp,good)=>({...grp,o:grp.o.map(o=>({...o,out:Object.fromEntries(Object.entries(o.out).map(([g,v])=>[g==='_main'?good:g,v]))}))});

/* the table ---------------------------------------------------------------------------------------- */
const PMG={
 farm:[
  {g:'base',n:'Cultivation',o:[
   {k:'open',n:'Open-field tillage',d:'Strips, sickles and flails, as our grandfathers farmed.',req:null,in:{},out:{grain:4},emp:1,icon:'wheat'},
   {k:'rot',n:'Crop rotation',d:'Clover and turnips in place of fallow, iron ploughs: a fifth more grain.',req:{tech:'rotation'},in:{tools:.1},out:{grain:4.8},emp:1,icon:'harvest'},
   {k:'mech',n:'Reapers and threshers',d:'Horse reapers and threshing engines: half as much grain again with 40% fewer hands. Eats tools and machinery.',req:{tech:'reaper'},in:{tools:.2,machinery:.3},out:{grain:6},emp:.6,icon:'gear'},
   {k:'motor',n:'Motor tractors',d:'Oil-driven tractors plough and haul: the most grain per hand, but every acre now runs on oil.',req:{tech:'combust'},in:{tools:.1,machinery:.3,oil:.5},out:{grain:7},emp:.4,icon:'oil'}]},
  {g:'soil',n:'Soil',o:[
   {k:'fallow',n:'Manure and fallow',d:'The land rests and the beasts feed it. No special effects.',req:null,in:{},out:{},emp:1,icon:'leaf'},
   {k:'fert',n:'Fertilised fields',d:'Bought fertiliser: +1.6 grain a level for 0.5 fertiliser. Pays when grain is dear.',req:null,in:{fertilizer:.5},out:{grain:1.6},emp:1,icon:'fertilizer'},
   {k:'heavy',n:'Heavy dressing',d:'Mineral fertiliser by the cartload: +2.8 grain a level for 1 fertiliser.',req:{tech:'fert'},in:{fertilizer:1},out:{grain:2.8},emp:1,icon:'flask'}]},
  {g:'tenure',n:'Tenure',meta:1,o:[
   {k:'custom',n:'Customary tenancies',d:'Tenants farm by old custom. No special effects.',req:null,in:{},out:{},emp:1,icon:'scroll'},
   {k:'estate',n:'Enclosed estates',d:'Hedged estates worked by hired hands: output +8% with 15% fewer labourers. Displaced cottagers resent it.',req:{law:'land:encl'},in:{},out:{},emp:.85,om:1.08,fx:{sol:-.04,ig:{land:1,work:-1}},icon:'ig-landowners'},
   {k:'small',n:'Smallholdings',d:'Families farm their own plots: 20% more people on the land, living standard +0.04 a level.',req:{law:'land:!encl'},in:{},out:{},emp:1.2,fx:{sol:.04,ig:{land:-1}},icon:'population'},
   {k:'mort',n:'Mortgaged improvements',d:'Land-bank credit buys drains and barns: output +10% for a little more tool wear.',req:{law:'bank:land'},in:{tools:.15},out:{},emp:1,om:1.1,fx:{ig:{land:1}},icon:'bank'}]}],

 fish:[
  {g:'base',n:'Fleet',o:[
   {k:'boats',n:'Sail and oar boats',d:'Open boats working the near grounds.',req:null,in:{},out:{fish:3},emp:1,icon:'fish'},
   {k:'smack',n:'Decked smacks',d:'Sawn-plank decked boats that stay out in rough weather.',req:{tech:'saw'},in:{timber:.3},out:{fish:3.7},emp:.95,icon:'timber'},
   {k:'steam',n:'Steam trawlers',d:'Coal-fired trawlers drag the deep banks: half again the catch with a quarter fewer crews.',req:{tech:'trawler'},in:{coal:.6,tools:.1},out:{fish:4.6},emp:.75,icon:'ship'},
   {k:'motor',n:'Motor drifters',d:'Oil engines and steel hulls: the biggest catch per crew, if oil is cheap.',req:{tech:'combust'},in:{oil:.5,machinery:.1},out:{fish:5.4},emp:.55,icon:'oil'}]},
  {g:'grounds',n:'Grounds',o:[
   {k:'inshore',n:'Inshore grounds',d:'Home by nightfall. No special effects.',req:null,in:{},out:{},emp:1,icon:'map'},
   {k:'distant',n:'Distant-water voyages',d:'Steamers coal for week-long trips to far banks: +0.9 fish a level.',req:{tech:'steamship'},in:{coal:.4},out:{fish:.9},emp:1,icon:'globe'},
   {k:'iced',n:'Iced holds',d:'Ice from electric plants keeps the catch: +1.1 fish a level.',req:{tech:'refrig'},in:{electricity:.3},out:{fish:1.1},emp:1,icon:'winter'}]}],

 log:[
  {g:'base',n:'Felling',o:[
   {k:'axe',n:'Axe and saw gangs',d:'Felling gangs and saw pits.',req:null,in:{},out:{timber:4},emp:1,icon:'timber'},
   {k:'mill',n:'Steam sawmills',d:'A steam mill at the landing: more timber, a little coal.',req:{tech:'saw'},in:{coal:.4,tools:.1},out:{timber:5.4},emp:.9,icon:'factory'},
   {k:'rail',n:'Logging railways',d:'Light lines into the deep forest: 60% more timber with 30% fewer men.',req:{tech:'gauge'},in:{coal:.5,steel:.15,tools:.15},out:{timber:6.4},emp:.7,icon:'train'}]},
  {g:'yard',n:'Log haulage',o:[
   {k:'ox',n:'Ox teams',d:'No special effects.',req:null,in:{},out:{},emp:1,icon:'wheat'},
   {k:'flume',n:'Flumes and river drives',d:'Logs ride the water to the mill: +0.6 timber a level.',req:{tech:'canal'},in:{tools:.05},out:{timber:.6},emp:1,icon:'drop'},
   {k:'yarder',n:'Steam yarders',d:'Cable engines drag logs to the landing: +1.1 timber a level, fewer teamsters.',req:{tech:'parts'},in:{machinery:.15,coal:.2},out:{timber:1.1},emp:.9,icon:'gear'}]}],

 coal:[
  {g:'base',n:'Mining',o:[
   {k:'pick',n:'Pick and shovel',d:'Hewers at the face, water baled by hand.',req:null,in:{tools:.3},out:{coal:4},emp:1,icon:'pickaxe'},
   {k:'pump',n:'Steam-pumped shafts',d:'Pumping engines (fired from the pit’s own coal) open the deeper seams.',req:{tech:'pumps'},in:{tools:.3,coal:.4},out:{coal:5.6},emp:1,icon:'drop'},
   {k:'blast',n:'Blasting and deep levels',d:'Powder charges open new levels: far more coal, and a steady call on sulphur.',req:{tech:'dynamite'},in:{tools:.4,sulfur:.3,coal:.4},out:{coal:6.8},emp:.95,icon:'sulfur'},
   {k:'cutter',n:'Mechanical coal-cutters',d:'Electric cutters undercut the seam: twice the coal with a third fewer miners.',req:{tech:'electric'},in:{tools:.2,machinery:.25,electricity:.5},out:{coal:8},emp:.65,icon:'bolt'}]},
  pmMain(PM_HAUL,'coal'),PM_SHIFT,PM_OWN],

 iron:[
  {g:'base',n:'Mining',o:[
   {k:'pick',n:'Pick and shovel',d:'Open pits and shallow drifts.',req:null,in:{tools:.3},out:{iron:4},emp:1,icon:'pickaxe'},
   {k:'pump',n:'Steam-pumped shafts',d:'Pumps drain the deeper ore bodies.',req:{tech:'pumps'},in:{tools:.3,coal:.4},out:{iron:5.4},emp:1,icon:'drop'},
   {k:'blast',n:'Blasting and deep levels',d:'Powder and deep levels: much more ore, some sulphur.',req:{tech:'dynamite'},in:{tools:.4,sulfur:.3,coal:.3},out:{iron:6.6},emp:.95,icon:'sulfur'},
   {k:'drill',n:'Pneumatic rock drills',d:'Compressed-air drills on electric power: the most ore per miner.',req:{tech:'electric'},in:{tools:.2,machinery:.25,electricity:.5},out:{iron:7.8},emp:.65,icon:'bolt'}]},
  pmMain(PM_HAUL,'iron'),PM_SHIFT,PM_OWN],

 gold:[
  {g:'base',n:'Workings',o:[
   {k:'pan',n:'Placer workings',d:'Pans, cradles and sluice boxes.',req:null,in:{tools:.3},out:{gold:1},emp:1,icon:'gold'},
   {k:'stamp',n:'Stamp mills',d:'Steam stamps crush the reef ore.',req:{tech:'pumps'},in:{tools:.3,coal:.5},out:{gold:1.3},emp:1,icon:'hammer'},
   {k:'sluice',n:'Hydraulic sluicing',d:'Water cannon wash whole hillsides: cheap gold, few men, choked rivers downstream. Not allowed under Smoke abatement.',req:{tech:'bessemer',law:'air:!clean'},in:{tools:.2,steel:.1},out:{gold:1.5},emp:.6,fx:{sol:-.03},icon:'drop'},
   {k:'leach',n:'Chemical leaching',d:'Acid vats pull gold from the poorest tailings.',req:{tech:'organic'},in:{tools:.3,coal:.3,sulfur:.4},out:{gold:1.7},emp:.9,icon:'flask'}]},
  PM_SHIFT,PM_OWN],

 sulfur:[
  {g:'base',n:'Extraction',o:[
   {k:'dig',n:'Hand-dug pits',d:'Crude sulphur dug and melted in open heaps.',req:null,in:{tools:.3},out:{sulfur:3},emp:1,icon:'sulfur'},
   {k:'roast',n:'Pyrite roasting kilns',d:'Coal-fired kilns roast pyrite: more sulphur, choking fumes. Not allowed under Smoke abatement.',req:{tech:'pumps',law:'air:!clean'},in:{tools:.3,coal:.6},out:{sulfur:4.2},emp:1,fx:{smoke:1,sol:-.03},icon:'smoke'},
   {k:'wells',n:'Superheated-water wells',d:'Boilers force hot water down bore holes and lift molten sulphur: nearly twice the yield with 40% of the hands gone.',req:{tech:'organic'},in:{tools:.2,coal:1,machinery:.15},out:{sulfur:5.5},emp:.6,icon:'flask'}]},
  PM_SHIFT,PM_OWN],

 oil:[
  {g:'base',n:'Drilling',o:[
   {k:'spring',n:'Spring-pole wells',d:'Hand-worked percussion wells.',req:null,in:{tools:.5},out:{oil:3},emp:1,icon:'oil'},
   {k:'cable',n:'Steam cable-tool rigs',d:'Steam engines pound deeper wells.',req:{tech:'pumps'},in:{tools:.5,coal:.4},out:{oil:3.8},emp:1,icon:'coal'},
   {k:'rotary',n:'Rotary drilling',d:'Steel pipe and rotating bits reach the deep pools.',req:{tech:'drill'},in:{tools:.3,steel:.3,coal:.5},out:{oil:5.2},emp:.9,icon:'gear'},
   {k:'jack',n:'Engine pumpjacks',d:'Gas engines nod over every well: the most oil per hand.',req:{tech:'combust'},in:{tools:.2,steel:.2,machinery:.25},out:{oil:6},emp:.7,icon:'machinery'}]},
  {g:'store',n:'Storage',o:[
   {k:'barrel',n:'Wooden barrels',d:'No special effects.',req:null,in:{},out:{},emp:1,icon:'timber'},
   {k:'tanks',n:'Steel tank farms',d:'Less leaks and fire: +0.5 oil a level.',req:{tech:'bessemer'},in:{steel:.15},out:{oil:.5},emp:1,icon:'steel'},
   {k:'pipe',n:'Pipelines',d:'Pipes to the railhead replace teamsters: +0.9 oil a level, 10% fewer hands.',req:{tech:'parts'},in:{steel:.3},out:{oil:.9},emp:.9,icon:'bridge'}]},
  PM_SHIFT,PM_OWN],

 cotton:[
  {g:'base',n:'Cultivation',o:[
   {k:'hand',n:'Hand-picked fields',d:'Gangs pick and clean the bolls by hand.',req:null,in:{},out:{cotton:4},emp:1,icon:'cotton'},
   {k:'gin',n:'Gin houses',d:'Toothed gins clean the fibre: 30% more cotton, fewer hands.',req:{tech:'gin'},in:{tools:.15},out:{cotton:5.2},emp:.9,icon:'gear'},
   {k:'steam',n:'Steam gins and presses',d:'Steam-driven gins and bale presses: half again the cotton with 30% fewer hands.',req:{tech:'parts'},in:{tools:.1,coal:.3,machinery:.15},out:{cotton:6},emp:.7,icon:'coal'}]},
  {g:'soil',n:'Soil',o:[
   {k:'fallow',n:'Unimproved soil',d:'No special effects. The soil tires.',req:null,in:{},out:{},emp:1,icon:'leaf'},
   {k:'fert',n:'Fertilised rows',d:'+1.2 cotton a level for 0.4 fertiliser.',req:null,in:{fertilizer:.4},out:{cotton:1.2},emp:1,icon:'fertilizer'},
   {k:'heavy',n:'Heavy dressing',d:'+2.1 cotton a level for 0.8 fertiliser.',req:{tech:'fert'},in:{fertilizer:.8},out:{cotton:2.1},emp:1,icon:'flask'}]},
  PM_OWN],

 rubber:[
  {g:'base',n:'Cultivation',o:[
   {k:'wild',n:'Wild tapping',d:'Tappers range the forest for wild trees.',req:null,in:{},out:{rubber:2.5},emp:1,icon:'rubber'},
   {k:'grove',n:'Planted groves',d:'Trees in rows, fed and weeded: a third more latex.',req:{tech:'fert'},in:{fertilizer:.2,tools:.1},out:{rubber:3.3},emp:1,icon:'leaf'},
   {k:'clone',n:'Selected seedlings',d:'Bred high-yield trees and tapping knives: 70% more latex, fewer tappers.',req:{tech:'organic'},in:{fertilizer:.3,tools:.15},out:{rubber:4.3},emp:.9,icon:'flask'}]},
  {g:'latex',n:'Latex',o:[
   {k:'sheet',n:'Smoked sheets',d:'Latex dried over smoky fires. No special effects.',req:null,in:{},out:{},emp:1,icon:'smoke'},
   {k:'acid',n:'Acid coagulation',d:'Acid sets the latex cleanly: +0.6 rubber a level.',req:{tech:'vulcan'},in:{sulfur:.15},out:{rubber:.6},emp:1,icon:'sulfur'}]},
  PM_OWN],

 textile:[
  {g:'base',n:'Weaving',o:[
   {k:'hand',n:'Hand looms',d:'Weavers at hand looms in long sheds.',req:null,in:{cotton:3},out:{cloth:4},emp:1,icon:'cloth'},
   {k:'power',n:'Power looms',d:'Rows of power looms: 30% more cloth with a fifth fewer weavers. Best with steam or electric power.',req:{tech:'loom'},in:{cotton:3.6,tools:.15},out:{cloth:5.2},emp:.8,icon:'factory'},
   {k:'ring',n:'Ring frames and automatic looms',d:'Self-stopping looms tended by a few: two thirds more cloth with nearly half the hands gone. Eats machinery.',req:{tech:'electric'},in:{cotton:4.4,machinery:.3,tools:.1},out:{cloth:6.6},emp:.55,icon:'machinery'}]},
  PM_POWER(1),
  {g:'finish',n:'Finishing',o:[
   {k:'grey',n:'Grey cloth',d:'Sold unbleached. No special effects.',req:null,in:{},out:{},emp:1,icon:'cloth'},
   {k:'bleach',n:'Chemical bleaching',d:'Chlorine bleach in place of the bleaching field: +0.4 cloth a level.',req:{tech:'fert'},in:{sulfur:.2},out:{cloth:.4},emp:1,icon:'flask'},
   {k:'dyes',n:'Coal-tar dyes',d:'Bright fast colours sell more cloth: +0.8 a level, for sulphur and coal.',req:{tech:'organic'},in:{sulfur:.2,coal:.3},out:{cloth:.8},emp:1,icon:'flask'}]},
  PM_SHIFT,PM_OWN],

 steel:[
  {g:'base',n:'Furnaces',o:[
   {k:'puddle',n:'Puddling furnaces',d:'Puddlers stir wrought iron by hand in small batches.',req:null,in:{iron:3,coal:2},out:{steel:3.5},emp:1,icon:'anvil'},
   {k:'conv',n:'Converter steel',d:'Air blown through molten iron: half again the steel, a fifth fewer men.',req:{tech:'bessemer'},in:{iron:3.6,coal:2.2},out:{steel:5.2},emp:.8,icon:'steel'},
   {k:'hearth',n:'Open-hearth furnaces',d:'Regenerative furnaces melt scrap with pig: more steel per tonne of ore, but much more coal. Choose it when ore is dear and coal cheap.',req:{tech:'parts'},in:{iron:3.2,coal:3,machinery:.15},out:{steel:5.8},emp:.8,icon:'coal'},
   {k:'arc',n:'Electric arc furnaces',d:'Arcs melt the charge: the most steel per man, little coal, a huge electricity bill.',req:{tech:'electric'},in:{iron:3.4,coal:.5,electricity:1.4},out:{steel:6.2},emp:.55,fx:{smoke:-.5},icon:'bolt'}]},
  {g:'fuel',n:'Fuel',o:[
   {k:'raw',n:'Raw coal',d:'Coal straight into the furnace. No special effects.',req:null,in:{},out:{},emp:1,icon:'coal'},
   {k:'beehive',n:'Beehive coke ovens',d:'Cheap open coking: +0.8 steel a level for 0.6 coal, thick smoke. Not allowed under Smoke abatement.',req:{tech:'pumps',law:'air:!clean'},in:{coal:.6},out:{steel:.8},emp:1,fx:{smoke:.8,sol:-.04},icon:'smoke'},
   {k:'byprod',n:'By-product coke ovens',d:'Closed ovens recover ammonia: +0.8 steel and +0.5 fertiliser a level, little smoke.',req:{tech:'organic'},in:{coal:.8,machinery:.1},out:{steel:.8,fertilizer:.5},emp:1,fx:{smoke:.2},icon:'flask'}]},
  PM_SHIFT,PM_OWN],

 tools:[
  {g:'base',n:'Forging',o:[
   {k:'smith',n:'Smithies',d:'Smiths hammer out tools from bar and timber.',req:null,in:{steel:1,iron:.6,timber:1.2},out:{tools:3.5},emp:1,icon:'hammer'},
   {k:'forge',n:'Drop forging',d:'Steam hammers stamp tools from dies: 40% more tools, fewer smiths, more steel.',req:{tech:'parts'},in:{steel:1.4,iron:.4,timber:1,coal:.4},out:{tools:4.8},emp:.8,icon:'anvil'},
   {k:'press',n:'Machine-pressed tools',d:'Presses and grinders on electric power: 60% more tools, nearly half the hands gone.',req:{tech:'electric'},in:{steel:1.8,timber:.8,machinery:.25},out:{tools:5.6},emp:.55,icon:'machinery'}]},
  PM_POWER(1),PM_SHIFT,PM_OWN],

 furn:[
  {g:'base',n:'Workshop',o:[
   {k:'cab',n:'Cabinetmakers',d:'Joiners and carvers at the bench.',req:null,in:{timber:2.5},out:{furniture:3},emp:1,icon:'furniture'},
   {k:'join',n:'Machine joinery',d:'Saws, planers and mortisers: 30% more furniture.',req:{tech:'saw'},in:{timber:3,tools:.1},out:{furniture:3.9},emp:.85,icon:'tools'},
   {k:'bent',n:'Bentwood and mass assembly',d:'Steamed bentwood and standard parts: 60% more furniture, 40% fewer joiners.',req:{tech:'parts'},in:{timber:3.4,tools:.1,machinery:.2},out:{furniture:4.8},emp:.6,icon:'gear'}]},
  {g:'uph',n:'Upholstery',o:[
   {k:'plain',n:'Plain wood',d:'No special effects.',req:null,in:{},out:{},emp:1,icon:'timber'},
   {k:'stuffed',n:'Upholstered',d:'Cushions and covers: +0.6 furniture a level for 0.4 cloth.',req:null,in:{cloth:.4},out:{furniture:.6},emp:1,icon:'cloth'},
   {k:'sprung',n:'Sprung upholstery',d:'Steel springs under the cloth: +0.9 furniture a level.',req:{tech:'bessemer'},in:{cloth:.4,steel:.1},out:{furniture:.9},emp:1,icon:'steel'}]},
  PM_POWER(.8),PM_SHIFT,PM_OWN],

 chem:[
  {g:'base',n:'Process',o:[
   {k:'chamber',n:'Lead-chamber acid',d:'Sulphuric acid in lead chambers, made into crude fertiliser.',req:null,in:{sulfur:2,coal:1},out:{fertilizer:3.5},emp:1,icon:'flask'},
   {k:'super',n:'Superphosphate works',d:'Acid-treated phosphate: 40% more fertiliser for a little more sulphur.',req:{tech:'fert'},in:{sulfur:2.2,coal:1},out:{fertilizer:5},emp:.9,icon:'fertilizer'},
   {k:'contact',n:'Contact process',d:'Catalyst towers make acid continuously: 70% more fertiliser.',req:{tech:'organic'},in:{sulfur:2.4,coal:.8,machinery:.1},out:{fertilizer:6},emp:.75,icon:'gear'},
   {k:'nitro',n:'Electro-chemical nitrogen',d:'Electric arcs fix nitrogen from the air: barely any sulphur, a great deal of electricity.',req:{tech:'electric'},in:{sulfur:1,electricity:1.5},out:{fertilizer:6.2},emp:.55,fx:{smoke:-.3},icon:'electricity'}]},
  PM_POWER(1),PM_SHIFT,PM_OWN],

 machine:[
  {g:'base',n:'Shop floor',o:[
   {k:'fit',n:'Hand fitting',d:'Fitters file and fit each part by hand.',req:null,in:{steel:1.5,tools:.5},out:{machinery:3},emp:1,icon:'tools'},
   {k:'lathe',n:'Precision lathes',d:'Schooled machinists work to gauges: a third more machinery. Needs Public or Compulsory schooling.',req:{law:'edu:public|compulsory'},in:{steel:1.8,tools:.6},out:{machinery:4},emp:.9,icon:'school'},
   {k:'line',n:'Assembly line',d:'Moving lines and electric cranes: two thirds more machinery with 40% fewer hands.',req:{tech:'assembly'},in:{steel:2.2,tools:.4,electricity:.6},out:{machinery:5},emp:.6,icon:'bolt'}]},
  {g:'lube',n:'Lubrication',o:[
   {k:'tallow',n:'Tallow and lard',d:'No special effects.',req:null,in:{},out:{},emp:1,icon:'drop'},
   {k:'mineral',n:'Mineral-oil lubrication',d:'Oil keeps bearings cool: +0.35 machinery a level.',req:{tech:'drill'},in:{oil:.2},out:{machinery:.35},emp:1,icon:'oil'}]},
  PM_POWER(1.3),PM_SHIFT,PM_OWN],

 power:[
  {g:'base',n:'Generation',o:[
   {k:'coal',n:'Coal-fired dynamos',d:'Reciprocating engines turn dynamos.',req:null,in:{coal:2},out:{electricity:4},emp:1,icon:'coal'},
   {k:'turbine',n:'Steam turbines',d:'High-speed turbines: half again the current for a fifth more coal.',req:{tech:'turbine'},in:{coal:2.4,machinery:.1},out:{electricity:6},emp:.8,icon:'gear'},
   {k:'hydro',n:'Hydro-electric dam',d:'Falling water, no fuel, no smoke: less current, but immune to coal prices.',req:{tech:'electric'},in:{steel:.2,tools:.1},out:{electricity:3.4},emp:.5,fx:{smoke:-1},icon:'drop'},
   {k:'oil',n:'Oil-fired generators',d:'Burns oil instead of coal: choose it when coal is dear.',req:{tech:'combust'},in:{oil:1.4,machinery:.1},out:{electricity:5.2},emp:.6,fx:{smoke:-.4},icon:'oil'}]},
  {g:'grid',n:'Distribution',o:[
   {k:'local',n:'Local mains',d:'Bare copper to nearby works. No special effects.',req:null,in:{},out:{},emp:1,icon:'bolt'},
   {k:'insul',n:'Rubber-insulated cables',d:'Less loss on the line: +0.6 electricity a level.',req:{tech:'vulcan'},in:{rubber:.2},out:{electricity:.6},emp:1,icon:'rubber'},
   {k:'ac',n:'Alternating-current grid',d:'Transformers and long lines: +1.2 electricity a level.',req:{tech:'electric'},in:{steel:.2,rubber:.1},out:{electricity:1.2},emp:1,icon:'electricity'}]},
  PM_OWN],

 cannery:[
  {g:'base',n:'Recipe',o:[
   {k:'fish',n:'Tinned fish',d:'Fish packed in soldered tins.',req:null,in:{fish:2,steel:.3},out:{canned:3},emp:1,icon:'canned'},
   {k:'ration',n:'Grain-and-fish rations',d:'Half the fish, made up with grain: worth it when fish is dear.',req:null,in:{fish:1,grain:1.6,steel:.3},out:{canned:3},emp:1,icon:'grain'}]},
  {g:'line',n:'Can line',o:[
   {k:'hand',n:'Hand-soldered tins',d:'No special effects.',req:null,in:{},out:{},emp:1,icon:'hammer'},
   {k:'machine',n:'Machine-made tins',d:'Stamped and seamed tins: +1 canned food a level, fewer hands.',req:{tech:'parts'},in:{machinery:.15,steel:.05},out:{canned:1},emp:.75,icon:'machinery'},
   {k:'cold',n:'Refrigerated lines',d:'Chilled stores and fast lines: +1.5 canned food a level.',req:{tech:'refrig'},in:{electricity:.4,machinery:.1},out:{canned:1.5},emp:.7,icon:'winter'}]},
  PM_SHIFT,PM_OWN],

 autos:[
  {g:'base',n:'Assembly',o:[
   {k:'coach',n:'Coachbuilt motorcars',d:'Each car built on trestles by a gang of craftsmen.',req:null,in:{steel:2,rubber:1,oil:.8,machinery:.8},out:{autos:1.5},emp:1,icon:'autos'},
   {k:'line',n:'Moving assembly line',d:'Cars roll past fixed stations: 80% more motorcars with a third fewer hands. Eats electricity.',req:{tech:'assembly'},in:{steel:2.6,rubber:1.3,oil:.9,machinery:1,electricity:.5},out:{autos:2.7},emp:.65,icon:'bolt'}]},
  {g:'fit',n:'Body and tyres',o:[
   {k:'steel',n:'Pressed-steel bodies',d:'No special effects.',req:null,in:{},out:{},emp:1,icon:'steel'},
   {k:'wood',n:'Timber-framed bodies',d:'Ash frames save 0.6 steel a level for 1.2 timber and a few cars: pays only when steel is dear.',req:null,in:{steel:-.6,timber:1.2},out:{autos:-.1},emp:1,icon:'timber'},
   {k:'tyre',n:'Pneumatic tyres',d:'Air-filled tyres sell better: +0.15 motorcars a level for 0.3 rubber.',req:{tech:'vulcan'},in:{rubber:.3},out:{autos:.15},emp:1,icon:'rubber'}]},
  PM_SHIFT,PM_OWN],

 rail:[
  {g:'base',n:'Track and engines',o:[
   {k:'iron',n:'Iron rails',d:'Light iron rails and wood-burning engines: each level adds 8% to every building in the state.',req:null,in:{tools:.6,steel:.3},out:{},emp:1,fx:{infra:.08},icon:'train'},
   {k:'std',n:'Standard gauge',d:'One gauge, coal-fired engines, through running: each level adds 14%.',req:{tech:'gauge'},in:{tools:.5,steel:.4,coal:.6},out:{},emp:1,fx:{infra:.14},icon:'coal'},
   {k:'heavy',n:'Heavy steel rails',d:'Heavier trains on steel: each level adds 17%, at a steep cost in steel and coal.',req:{tech:'bessemer'},in:{tools:.4,steel:.7,coal:.9},out:{},emp:1.1,fx:{infra:.17},icon:'steel'},
   {k:'elec',n:'Electric traction',d:'Overhead wires and electric engines: each level adds 20%, and no smoke in the cuttings.',req:{tech:'electric'},in:{tools:.3,steel:.5,electricity:.8},out:{},emp:.9,fx:{infra:.2},icon:'bolt'}]},
  {g:'traffic',n:'Traffic control',o:[
   {k:'mixed',n:'Timetable working',d:'No special effects.',req:null,in:{},out:{},emp:1,icon:'timer'},
   {k:'signal',n:'Block signalling',d:'Telegraph blocks let trains run closer: +3% more per level.',req:{tech:'tele'},in:{tools:.1},out:{},emp:1,fx:{infra:.03},icon:'tower'}]}],

 port:[
  {g:'base',n:'Cargo handling',o:[
   {k:'sail',n:'Sailing wharves',d:'Stevedores and hand cranes.',req:null,in:{timber:.4,tools:.2},out:{},emp:1,icon:'b-port'},
   {k:'crane',n:'Steam cranes',d:'Steam cranes and coal wharves: the port’s effects +30%.',req:{tech:'parts'},in:{timber:.2,tools:.2,coal:.5,machinery:.1},out:{},emp:.75,fx:{svc:1.3},icon:'gear'},
   {k:'gantry',n:'Electric gantries',d:'Electric gantries and lit quays: the port’s effects +50%.',req:{tech:'electric'},in:{tools:.2,electricity:.5,machinery:.15},out:{},emp:.55,fx:{svc:1.5},icon:'bolt'}]},
  {g:'bunker',n:'Bunkers',o:[
   {k:'none',n:'Ships fend for themselves',d:'No special effects.',req:null,in:{},out:{},emp:1,icon:'ship'},
   {k:'coal',n:'Coaling station',d:'Steamers coal here: the port’s effects +15%.',req:null,in:{coal:1},out:{},emp:1.1,fx:{svc:1.15},icon:'coal'},
   {k:'oil',n:'Oil bunkers',d:'Oil-fired ships refuel fast: the port’s effects +25%.',req:{tech:'combust'},in:{oil:.6},out:{},emp:1,fx:{svc:1.25},icon:'oil'}]},
  {g:'customs',n:'Customs',meta:1,o:[
   {k:'house',n:'Customs house',d:'Duties collected on the quay. No special effects.',req:null,in:{},out:{},emp:1,icon:'scales'},
   {k:'free',n:'Free port',d:'No duties in the harbour zone: the port’s effects +20%. Needs Free trade.',req:{law:'trade:free'},in:{},out:{},emp:1,fx:{svc:1.2},icon:'handshake'},
   {k:'bonded',n:'Bonded warehouses',d:'Goods wait duty-free for re-export: the port’s effects +25%. Needs customs unions, not Protective tariffs.',req:{tech:'customs',law:'trade:!tariff'},in:{timber:.1},out:{},emp:1.1,fx:{svc:1.25},icon:'trade'}]}],

 university:[
  {g:'base',n:'Teaching',o:[
   {k:'halls',n:'Lecture halls',d:'Professors, libraries and chalk.',req:null,in:{furniture:.3},out:{},emp:1,icon:'book'},
   {k:'labs',n:'Teaching laboratories',d:'Gas-lit chemistry and physics benches: research from this university +35%.',req:{tech:'organic'},in:{furniture:.3,sulfur:.2,coal:.3},out:{},emp:1.1,fx:{svc:1.35},icon:'flask'},
   {k:'elabs',n:'Electrical laboratories',d:'Dynamos, test benches and electric light: research from this university +60%.',req:{tech:'electric'},in:{furniture:.3,electricity:.5,machinery:.1},out:{},emp:1.2,fx:{svc:1.6},icon:'electricity'}]},
  {g:'admit',n:'Admissions',meta:1,o:[
   {k:'gent',n:'Gentlemen scholars',d:'Sons of the gentry. No special effects.',req:null,in:{},out:{},emp:1,icon:'crown'},
   {k:'open',n:'Open admission',d:'Scholarship boys from the public schools: 50% more staff and students, research +25%. Needs Public or Compulsory schooling.',req:{law:'edu:public|compulsory'},in:{furniture:.2},out:{},emp:1.5,fx:{svc:1.25,ig:{work:1}},icon:'school'}]}],

 hospital:[
  {g:'base',n:'Practice',o:[
   {k:'wards',n:'Charity wards',d:'Long wards, clean linen, little else.',req:null,in:{cloth:.2},out:{},emp:1,icon:'heart'},
   {k:'antisep',n:'Antiseptic surgery',d:'Carbolic and sterile dressings: the hospital’s effects +40%.',req:{tech:'medicine'},in:{cloth:.3,sulfur:.15},out:{},emp:1,fx:{svc:1.4},icon:'flask'},
   {k:'electric',n:'Electric wards',d:'Electric light, lifts and X-ray rooms: the hospital’s effects +70%.',req:{tech:'electric'},in:{cloth:.3,sulfur:.1,electricity:.4},out:{},emp:1.1,fx:{svc:1.7},icon:'electricity'}]},
  {g:'fund',n:'Funding',meta:1,o:[
   {k:'charity',n:'Charitable subscription',d:'No special effects.',req:null,in:{},out:{},emp:1,icon:'coin'},
   {k:'public',n:'Public infirmary',d:'Rate-funded and open to all: 40% more staff, the hospital’s effects +25%. Needs Public works or Grand projects.',req:{law:'spend:works|grand'},in:{cloth:.1},out:{},emp:1.4,fx:{svc:1.25,ig:{work:1}},icon:'heart'}]}],

 exchange:[
  {g:'base',n:'Trading floor',o:[
   {k:'floor',n:'Open-outcry floor',d:'Brokers shout their bids.',req:null,in:{},out:{},emp:1,icon:'b-exchange'},
   {k:'ticker',n:'Ticker tape',d:'Prices wired to every office: the exchange’s effects +30%.',req:{tech:'tele'},in:{electricity:.2,furniture:.1},out:{},emp:1,fx:{svc:1.3},icon:'tower'}]},
  {g:'list',n:'Listing rules',meta:1,o:[
   {k:'open',n:'Open listing',d:'No special effects.',req:null,in:{},out:{},emp:1,icon:'scroll'},
   {k:'kerb',n:'Kerb market',d:'Anything may be traded: the exchange’s effects +20%, but panics hit you 15% harder. Needs Free banking.',req:{law:'bank:free'},in:{},out:{},emp:1,fx:{svc:1.2,panic:.15},icon:'coin'},
   {k:'reg',n:'Regulated listings',d:'Audited prospectuses: panics hit you 30% more gently. Needs a Central bank.',req:{law:'bank:central'},in:{},out:{},emp:1.3,fx:{panic:-.3},icon:'scales'}]}],

 levee:[
  {g:'base',n:'Works',o:[
   {k:'earth',n:'Earthen banks',d:'Turf and clay banks: farms here +10%.',req:null,in:{},out:{},emp:1,icon:'b-levee'},
   {k:'stone',n:'Masonry revetments',d:'Dressed stone faces: the levee’s effects +50%.',req:{tech:'canal'},in:{timber:.3,tools:.1},out:{},emp:1,fx:{svc:1.5},icon:'bridge'},
   {k:'pump',n:'Steam drainage pumps',d:'Engines drain the low fields: the levee’s effects +80%, for a steady load of coal.',req:{tech:'pumps'},in:{coal:.6,tools:.1},out:{},emp:1,fx:{svc:1.8},icon:'coal'}]}]
};
