// The per-building spec of tools/methods-gen.js (TECH-REWORK s.3, s.5): one entry per building type, short on purpose.
// Balancing changes the BANDS in the generator, not the numbers here. Entry fields:
//   fam        labour-saving family (FAM below): its three labour steps, their techs and the capital goods they use
//   power      power preset (POWER in the generator); farm and textile spell theirs out (pilots of phase A)
//   unskilled  the profession the labour steps remove
//   keep       today's rows kept as they are: [technique 1 (the 1836 default recipe), ...alternatives (another product)]
//   techniques the technique ladder after technique 1: T(name, tech, mult, newInput, opts)
//                tech      a tech id, or an array (all needed); null = open from the start
//                mult      output per level x mult (Victoria 3: 1.4 to 1.8 for mines, tools, steel and fertiliser steps, 1.3 to 1.5 elsewhere;
//                          the step must leave room for the TECH_GAIN profit gain, or the generator throws)
//                newInput  the good the step swaps in, or one it already uses (then the solved quantity is added: more of it per output);
//                          quantity solved: profit gain TECH_GAIN. Every other input scales with the output (only T.raw goods when raw is given).
//                          A ladder ends with at most about 3 consumed goods; copper and machinery are consumed only where Victoria 3
//                          consumes engines and copper (power stations, railways, ships, motor and electrical works, machine works).
//                opts      id (full id; default building.slug(name)), gate (power step the technique needs), drop (inputs it
//                          stops using), legacy (today's method ids it replaces, for old saves), extra (alias: more step ids)
//   secondary  alternatives of the secondary group (each from none)
//   v3         Victoria 3 recipe of technique 1 (V(...) in V3 goods); a technique's opts.v3 is its own recipe (no solved input, mult unused);
//              v3keep, rename, needs: per kept row (tools/methods-gen.js fromV3 converts by value share)
// A building without `fam` has the technique group only (railways, ports, shops, housing, power and gas works).

const T = (name, tech, mult, newInput, o = {}) => ({ name, tech, mult, newInput, ...o });
const BLAST = { id: 'blasting', name: 'Blasting', tech: 'P-15', outFrac: 0.2, gain: 0.08, inputs: [{ good: 'explosives', share: 1 }] };
// Victoria 3 explosives group of a mine (nitroglycerin, 03_mines.txt): its output share of the base PM and its own input/output value ratio
const BLASTV = (good, out, base) => ({ id: 'blasting', name: 'Nitroglycerin', tech: 'P-15', v3: { in: { explosives: 5 }, out: { [good]: out }, good, base, text: `explosives5>${good}${out}` } });
export const V = (s) => {
  const side = (t) => Object.fromEntries([...t.matchAll(/([a-z_]+)([\d.]+)/g)].map((m) => [m[1], +m[2]]));
  const [i, o] = s.split('>');
  return { in: side(i), out: side(o), text: s };
};
const S = (id, name, tech, outFrac, gain, good, o = {}) => ({ id, name, tech, outFrac, gain, inputs: [{ good, share: 1 }], ...o });

export const SPEC = {
  // ---- pilots (phase A)
  farm: {
    // Victoria 3 wheat/rye farm (02_agro.txt): base group + the default harvesting PM (tools 2). No fertiliser secondary: V3 has none.
    fam: 'farm', unskilled: 'farmhands', capital: { tools: 0.3, machinery: 0.7 },
    keep: ['farm.open_fields', 'farm.beet_rows_new'], v3: V('tools2>grain20'), v3keep: { 'farm.beet_rows_new': V('tools2>grain15,sugar4') },
    retired: ['farm.secondary.none', 'farm.secondary.manure', 'farm.secondary.guano', 'farm.secondary.superphosphate'],
    rename: { 'farm.open_fields': 'Simple farming', 'farm.beet_rows_new': 'Sugar beets' }, needs: { 'farm.beet_rows_new': ['P-44'] },
    techniques: [T('Soil-enriching farming', 'P-33', null, null, { id: 'farm.crop_rotation', v3: V('fertilizer5,tools2>grain30'), staff: 'same' }),
      T('Fertilization', 'P-20', null, null, { id: 'farm.fertilization', v3: V('fertilizer10,tools2>grain45'), staff: 'same' })],
    power: [
      { name: 'Muscle', default: true },
      { id: 'horse', name: 'Horse teams', tech: null, good: 'grain', qty: 1.5, equip: 'tools' },
      { id: 'steam', name: 'Steam engine', tech: 'P-01', good: 'coal', qty: 1.2, equip: 'steel' },
      { id: 'oil', name: 'Oil engine', tech: 'P-05', good: 'oil', qty: 1.0, equip: 'machinery' },
    ],
    alias: {
      'farm.horse_machinery_new': ['farm.crop_rotation', 'farm.power.horse', 'farm.labour.1'],
      'farm.manured_fields': ['farm.fertilization'],
      'farm.steam_threshing_new': ['farm.crop_rotation', 'farm.power.steam', 'farm.labour.2'],
      'farm.machine_estate': ['farm.fertilization', 'farm.power.oil', 'farm.labour.3'],
    },
  },
  textile: {
    fam: 'textile', unskilled: 'operatives', capital: { tools: 0.2, machinery: 0.8 },
    keep: ['textile.water_frames_and_hand_looms'],
    techniques: [
      T('Power looms', 'P-29', 1.4, 'tools', { id: 'textile.power_looms', raw: ['cotton'], gate: 1 }),
      T('Ring frames', 'P-32', 1.4, 'tools', { id: 'textile.ring_frames', raw: ['cotton'], gate: 2 }),
    ],
    power: [
      { name: 'Muscle', default: true },
      { id: 'water', name: 'Water wheel', tech: 'P-27', good: null, qty: 0, equip: 'tools', equipQty: 4, river: true },
      { id: 'steam', name: 'Steam engine', tech: 'P-01', good: 'coal', qty: 2.5, equip: 'steel' },
      { id: 'electric', name: 'Electric motors', tech: 'P-06', good: 'electricity', qty: 2, equip: 'machinery' },
    ],
    secondary: [
      { id: 'none', name: 'None', default: true },
      { id: 'dye_house', name: 'Dye house', tech: 'P-18', outFrac: 0.12, gain: 0.10, inputs: [{ good: 'sulphur', share: 1 }] },
    ],
    alias: {
      'textile.steam_spinning_power_looms': ['textile.power_looms', 'textile.power.steam'],
      'textile.self_acting_spinning_new': ['textile.power_looms', 'textile.power.steam', 'textile.labour.1'],
      'textile.electric_mill': ['textile.ring_frames', 'textile.power.electric'],
      'textile.ring_frames_and_dye_house': ['textile.ring_frames', 'textile.power.steam', 'textile.secondary.dye_house'],
    },
  },

  // ---- farms and plantations (horse, steam, oil)
  potfarm: { fam: 'farm', unskilled: 'farmhands', keep: ['potfarm.potato_plots'], v3: V('tools2>potatoes20'),   // potatoes: not in V3 (rye-farm secondary); farm recipes
    techniques: [T('Soil-enriching farming', 'P-33', null, null, { id: 'potfarm.manured', v3: V('fertilizer5,tools2>potatoes30') }), T('Fertilization', 'P-20', null, null, { id: 'potfarm.fertilization', v3: V('fertilizer10,tools2>potatoes45') })] },
  stock: {
    // V3 livestock ranch: meat ladder of the base group; wool (V3: sheep group, fabric) stays flat
    fam: 'farm', unskilled: 'farmhands', keep: ['stock.open_range'], v3: V('>meat10'), rename: { 'stock.open_range': 'Open-air stockyards' },
    techniques: [T('Butchering tools', null, null, null, { id: 'stock.fenced_pasture', v3: V('tools2>meat15') }), T('Slaughterhouses', 'P-12', null, null, { id: 'stock.fenced_range', v3: V('tools5>meat25') })],
  },
  cottonp: { fam: 'plant', unskilled: 'farmhands', keep: ['cottonp.hand_picked_rows'], v3: V('>cotton45'), retired: ['cottonp.secondary.none', 'cottonp.secondary.fertiliser'], alias: { 'cottonp.steam_gin': ['cottonp.automatic_irrigation'] },
    techniques: [T('Automatic irrigation', 'P-41', null, null, { id: 'cottonp.automatic_irrigation', v3: V('engines5>cotton80'), legacy: ['ginned_bales', 'steam_gin_and_fertiliser'] })] },
  sugarp: { fam: 'plant', unskilled: 'farmhands', keep: ['sugarp.cane_and_boiling_house'], v3: V('>sugar25'), retired: ['sugarp.secondary.none', 'sugarp.secondary.fertiliser'],
    techniques: [T('Vacuum pans', 'P-02', null, null, { id: 'sugarp.steam_cane_mill', v3: V('coal1>sugar30'), legacy: 'steam_mill' }),
      T('Steam evaporation', 'P-44', null, null, { id: 'sugarp.central_factory', v3: V('engines1,coal2>sugar40') }), T('Centrifugal machines', 'P-03', null, null, { id: 'sugarp.centrifugal_machines', v3: V('engines1,coal4>sugar55') })] },
  tobaccop: { fam: 'plant', unskilled: 'farmhands', keep: ['tobaccop.field_and_barn'], v3: V('iron1>tobacco35'),   // base + default molds
    techniques: [T('Automatic irrigation', 'P-41', null, null, { id: 'tobaccop.flue_curing', v3: V('engines5,iron1>tobacco50') }),
      T('Electric rollers', ['P-41', 'P-04'], null, null, { id: 'tobaccop.electric_rollers', v3: V('engines5,iron2,electricity2>tobacco65') })] },
  teap: { fam: 'plant', unskilled: 'farmhands', keep: ['teap.hand_plucked_gardens'], v3: V('>tea20'),
    techniques: [T('Automatic irrigation', 'P-41', null, null, { id: 'teap.automatic_irrigation', v3: V('engines4>tea35') })] },
  coffeep: { fam: 'plant', unskilled: 'farmhands', keep: ['coffeep.shade_groves'], v3: V('>coffee25'),
    techniques: [T('Wet process', 'P-12', null, null, { id: 'coffeep.wet_process', v3: V('tools5>coffee30') }), T('Mechanical wet process', 'P-45', null, null, { id: 'coffeep.mechanical_wet_process', v3: V('tools5,engines3>coffee40') })] },
  silkp: { fam: 'plant', unskilled: 'farmhands', keep: ['silkp.mulberry_groves'], v3: V('>silk15'),
    techniques: [T('Automatic irrigation', 'P-41', null, null, { id: 'silkp.automatic_irrigation', v3: V('engines5>silk40') })] },
  spicep: { fam: 'plant', unskilled: 'farmhands', keep: ['spicep.garden_plots'], techniques: [] },
  vineyard: { fam: 'plant', unskilled: 'farmhands', keep: ['vineyard.terraces_and_press'], v3: V('>wine20'),
    techniques: [T('Automatic irrigation', 'P-41', null, null, { id: 'vineyard.cellars_and_bottling', v3: V('engines5>wine40') })] },
  rubberp: { fam: 'plant', unskilled: 'farmhands', keep: ['rubberp.wild_tapping'], v3: V('>rubber20'),
    techniques: [T('Automatic irrigation', 'P-41', null, null, { id: 'rubberp.planted_groves', v3: V('engines5>rubber40'), legacy: 'groves_and_smoke_house' })] },
  timbercamp: {
    fam: 'mines', unskilled: 'farmhands', keep: ['timbercamp.axe_and_saw'], v3: V('>wood30'), rename: { 'timbercamp.axe_and_saw': 'Simple forestry' },
    techniques: [T('Saw mills', 'P-08', null, null, { id: 'timbercamp.saw_mill', v3: V('tools5>wood60'), legacy: ['water_sawmill', 'steam_sawmill'] }),
      T('Electric saw mills', 'P-04', null, null, { id: 'timbercamp.electric_saw_mills', v3: V('tools10,electricity5>wood100') })],
    alias: { 'timbercamp.frame_saw_mill': ['timbercamp.saw_mill'] },
  },
  fishery: {
    fam: 'food', power: 'sea', unskilled: 'hands', keep: ['fishery.sail_boats'], v3: V('>fish25'), rename: { 'fishery.sail_boats': 'Simple fishing' },
    techniques: [T('Fishing trawlers', null, null, null, { id: 'fishery.larger_decked_boats', v3: V('clippers5>fish50') }), T('Steam trawlers', 'T-12', null, null, { id: 'fishery.steam_trawlers', v3: V('steamers5,coal15>fish100') })],
  },
  // ---- mines and quarries (water, steam, electric)
  coalmine: {
    fam: 'mines', unskilled: 'hands', keep: ['coalmine.pick_and_basket'], v3: V('tools5>coal25'), rename: { 'coalmine.pick_and_basket': 'Picks and shovels' },
    techniques: [T('Atmospheric engine pumps', 'P-01', null, null, { id: 'coalmine.steam_pumps', v3: V('tools10>coal40'), legacy: 'steam_pumping' }),
      T('Condensing engine pumps', 'P-02', null, null, { id: 'coalmine.condensing_pumps', v3: V('tools15>coal60'), legacy: 'electric_cutters' })],
    secondary: [BLASTV('coal', 15, 25)],
    alias: {'coalmine.pumped_workings':['coalmine.steam_pumps'],'coalmine.deep_shafts_and_safety_lamps':['coalmine.condensing_pumps'],'coalmine.blasting_galleries':['coalmine.condensing_pumps','coalmine.secondary.blasting'],'coalmine.blasted_galleries':['coalmine.condensing_pumps','coalmine.secondary.blasting'],'coalmine.electric_pumps':['coalmine.condensing_pumps']},
  },
  ironmine: {
    fam: 'mines', unskilled: 'hands', keep: ['ironmine.pick_and_basket'], v3: V('tools5>iron20'), rename: { 'ironmine.pick_and_basket': 'Picks and shovels' },
    techniques: [T('Atmospheric engine pumps', 'P-01', null, null, { id: 'ironmine.steam_pumps', v3: V('tools10,coal10>iron40'), legacy: 'steam_pumping' }),
      T('Condensing engine pumps', 'P-02', null, null, { id: 'ironmine.condensing_pumps', v3: V('tools15,coal15>iron60'), legacy: 'electric_drills' })],
    secondary: [BLASTV('iron', 12, 20)],
    alias: {'ironmine.pumped_workings':['ironmine.steam_pumps'],'ironmine.deep_shafts_and_safety_lamps':['ironmine.condensing_pumps'],'ironmine.blasting_galleries':['ironmine.condensing_pumps','ironmine.secondary.blasting'],'ironmine.blasted_galleries':['ironmine.condensing_pumps','ironmine.secondary.blasting'],'ironmine.electric_pumps':['ironmine.condensing_pumps']},
  },
  coppermine: {
    fam: 'mines', unskilled: 'hands', keep: ['coppermine.pick_and_basket'], v3: V('tools5>copper20'), rename: { 'coppermine.pick_and_basket': 'Picks and shovels' },
    techniques: [T('Atmospheric engine pumps', 'P-01', null, null, { id: 'coppermine.steam_pumps', v3: V('tools10,coal10>copper40'), legacy: 'steam_pumping' }),
      T('Condensing engine pumps', 'P-02', null, null, { id: 'coppermine.condensing_pumps', v3: V('tools15,coal15>copper60'), legacy: [] })],
    secondary: [BLASTV('copper', 12, 20)],
    alias: {'coppermine.pumped_workings':['coppermine.steam_pumps'],'coppermine.deep_shafts_and_safety_lamps':['coppermine.condensing_pumps'],'coppermine.blasting_galleries':['coppermine.condensing_pumps','coppermine.secondary.blasting'],'coppermine.blasted_galleries':['coppermine.condensing_pumps','coppermine.secondary.blasting'],'coppermine.electric_pumps':['coppermine.condensing_pumps']},
  },
  silvermine: {
    fam: 'mines', unskilled: 'hands', keep: ['silvermine.shaft_and_patio_refining'],
    techniques: [T('Steam pumps', 'P-02', 1.5, 'coal', { id: 'silvermine.steam_pumps', gate: 2, legacy: 'steam_hoists' }),
      T('Condensing pumps', 'P-11', 1.5, 'coal', { id: 'silvermine.condensing_pumps', gate: 2, legacy: 'blasting_and_smelting', extra: ['silvermine.secondary.blasting'] })],
    secondary: [BLAST],
    alias: { 'silvermine.hoisted_shafts': ['silvermine.steam_pumps', 'silvermine.power.steam'], 'silvermine.blasting_and_smelting': ['silvermine.condensing_pumps', 'silvermine.power.steam', 'silvermine.secondary.blasting'] },
  },
  goldmine: {
    fam: 'mines', unskilled: 'hands', keep: ['goldmine.placer_panning'], v3: V('tools5>gold8'), rename: { 'goldmine.placer_panning': 'Picks and shovels' },
    techniques: [T('Atmospheric engine pumps', 'P-01', null, null, { id: 'goldmine.steam_pumps', v3: V('tools10,coal10>gold15'), legacy: 'hydraulic_sluicing' }),
      T('Condensing engine pumps', 'P-02', null, null, { id: 'goldmine.condensing_pumps', v3: V('tools15,coal15>gold25'), legacy: ['deep_lode_and_stamp_mill', 'chemical_extraction'] })],
    secondary: [BLASTV('gold', 5, 8)],
    alias: {'goldmine.hydraulic_jets':['goldmine.steam_pumps'],'goldmine.cyanide_leaching':['goldmine.condensing_pumps']},
  },
  sulfurpit: {
    fam: 'mines', unskilled: 'hands', keep: ['sulfurpit.open_digging'], v3: V('tools5>sulfur20'), rename: { 'sulfurpit.open_digging': 'Picks and shovels' },
    techniques: [T('Atmospheric engine pumps', 'P-01', null, null, { id: 'sulfurpit.steam_pumps', v3: V('tools10,coal10>sulfur40'), legacy: 'steam_melting' }),
      T('Condensing engine pumps', 'P-02', null, null, { id: 'sulfurpit.condensing_pumps', v3: V('tools15,coal15>sulfur60'), legacy: 'hot_water_pumping' })],
    secondary: [BLASTV('sulfur', 10, 20)],
    alias: {'sulfurpit.pumped_workings':['sulfurpit.steam_pumps'],'sulfurpit.deep_shafts_and_safety_lamps':['sulfurpit.condensing_pumps'],'sulfurpit.blasting_galleries':['sulfurpit.condensing_pumps','sulfurpit.secondary.blasting'],'sulfurpit.blasted_galleries':['sulfurpit.condensing_pumps','sulfurpit.secondary.blasting'],'sulfurpit.electric_pumps':['sulfurpit.condensing_pumps']},
  },
  derrick: { fam: 'mines', unskilled: 'hands', keep: ['derrick.cable_tool_well'], v3: V('engines5,coal10>oil60'), rename: { 'derrick.cable_tool_well': 'Steam derricks' }, needs: { 'derrick.cable_tool_well': ['P-23', 'P-01'] },
    techniques: [T('Combustion derricks', 'P-05', null, null, { id: 'derrick.combustion_derricks', v3: V('engines10>oil100'), legacy: 'rotary_drilling_and_pipes' })], alias: { 'derrick.rotary_rigs': ['derrick.combustion_derricks'] } },
  cementworks: { fam: 'metal', unskilled: 'hands', keep: ['cementworks.shaft_kilns'], techniques: [T('Rotary kilns', 'P-16', 1.5, 'coal', { id: 'cementworks.rotary_kilns' })] },

  // ---- mills and works
  woolmill: {
    fam: 'textile', unskilled: 'operatives', keep: ['woolmill.carding_and_hand_looms'],
    techniques: [T('Steam mules', 'P-29', 1.4, 'tools', { id: 'woolmill.mule_spinning', gate: 1, legacy: 'steam_mules' }), T('Combing sheds', 'P-30', 1.4, 'tools', { gate: 2, legacy: 'combing_machines' })],
    secondary: [S('dye_house', 'Dye house', 'P-18', 0.12, 0.10, 'sulphur')],
  },
  garment: {
    // V3 textile mill (dye: we have none, sulphur stands in)
    fam: 'textile', unskilled: 'operatives', keep: ['garment.sewing_rooms'], v3: V('fabric40>clothes45'), rename: { 'garment.sewing_rooms': 'Handsewn clothes' },
    techniques: [T('Dye workshops', 'P-29', null, null, { id: 'garment.dye_workshops', v3: V('fabric40,dye5>clothes60'), legacy: 'cutting_room_and_steam' }),
      T('Sewing machines', 'P-45', null, null, { id: 'garment.sewing_machines', v3: V('fabric60,dye10,tools5>clothes100'), legacy: 'small_engine_workshop' }),
      T('Electric sewing machines', 'P-06', null, null, { id: 'garment.electric_sewing_machines', v3: V('fabric60,dye20,tools8,copper2,electricity10>clothes140') })],
    alias: { 'garment.engine_workshop': ['garment.sewing_machines'], 'garment.band_knife_cutting_room': ['garment.sewing_machines'] },
  },
  furniture: {
    fam: 'metal', unskilled: 'operatives', keep: ['furniture.joiners_benches', 'furniture.cabinet_makers_fine'], v3: V('wood30,fabric10>furniture45'),
    rename: { 'furniture.joiners_benches': 'Handcrafted furniture' },
    techniques: [T('Lathe', 'P-29', null, null, { id: 'furniture.lathe', v3: V('wood30,fabric10,tools5>furniture65'), legacy: 'steam_saws_and_lathes' }),
      T('Mechanized workshops', 'P-45', null, null, { id: 'furniture.mechanized_workshops', v3: V('wood50,fabric10,tools10>furniture110'), legacy: 'machine_made_sets' })],
  },
  glasshouse: {
    // V3 glassworks (lead: we have none, copper stands in; crystal glass has no tech of ours)
    fam: 'metal', unskilled: 'operatives', keep: ['glasshouse.blown_glass'], v3: V('wood30>glass30'), rename: { 'glasshouse.blown_glass': 'Forest glass' },
    techniques: [T('Leaded glass', 'P-29', null, null, { id: 'glasshouse.pressed_and_cast_glass', v3: V('wood20,lead10>glass40') })],
    alias: { 'glasshouse.gas_tank_furnace': ['glasshouse.pressed_and_cast_glass'] },
  },
  pottery: { fam: 'metal', unskilled: 'operatives', keep: ['pottery.bottle_kilns'], v3: V('wood10,dye5>porcelain10'), rename: { 'pottery.bottle_kilns': 'Ceramics' },   // V3 glassworks luxury group (glass -10 = its wood)
    techniques: [T('Bone china', 'P-46', null, null, { id: 'pottery.bone_china', v3: V('wood20,dye10>porcelain30'), legacy: 'steam_slip_and_jiggers' })], alias: { 'pottery.jigger_machines': ['pottery.bone_china'] } },
  brewery: {
    // V3 food industry distillery group: liquor from sugar and glass
    fam: 'food', unskilled: 'operatives', keep: ['brewery.malt_house_and_casks'], v3: V('sugar25,glass5>liquor50'), rename: { 'brewery.malt_house_and_casks': 'Pot stills' },
    techniques: [T('Patent stills', 'P-44', null, null, { id: 'brewery.patent_stills', v3: V('sugar25,glass5,copper5>liquor75'), legacy: 'steam_brewing' })],
    alias: { 'brewery.steam_mash_house': ['brewery.patent_stills'], 'brewery.cold_lager_and_bottling': ['brewery.patent_stills'] },
  },
  cannery: {
    // V3 food industry: bakery base + canning group (groceries = our canned)
    fam: 'food', unskilled: 'operatives', keep: ['cannery.tinned_fish', 'cannery.tinned_meat'], v3: V('grain20,fish30,iron10>groceries75'),
    v3keep: { 'cannery.tinned_meat': V('grain20,meat20,iron10>groceries75') },
    techniques: [T('Vacuum canning', 'P-43', null, null, { id: 'cannery.vacuum_canning', v3: V('grain10,fish30,meat20,iron10,oil5>groceries105'), legacy: 'machine_cans_and_retorts' })],
    alias: { 'cannery.retort_lines': ['cannery.vacuum_canning'] },
  },
  steelworks: {
    fam: 'metal', unskilled: 'operatives', keep: ['steelworks.charcoal_forge'], fuel: ['steelworks.charcoal_forge'], v3: V('iron40,coal30>steel65'),
    rename: { 'steelworks.charcoal_forge': 'Blister steel' }, retired: ['steelworks.secondary.none', 'steelworks.secondary.slag'],
    techniques: [T('Bessemer process', 'P-13', null, null, { id: 'steelworks.bessemer_process', v3: V('iron60,coal30>steel90'), legacy: 'converter_steel' }),
      T('Open-hearth process', 'P-14', null, null, { id: 'steelworks.open_hearth_process', v3: V('iron90,coal30>steel120'), legacy: 'hearth_steel' })],
    alias: { 'steelworks.coke_furnace_and_puddling': ['steelworks.charcoal_forge'], 'steelworks.hot_blast_furnace_new': ['steelworks.charcoal_forge'],
      'steelworks.bessemer_converters': ['steelworks.bessemer_process'], 'steelworks.open_hearth_furnaces': ['steelworks.open_hearth_process'] },
  },
  toolworks: {
    fam: 'metal', unskilled: 'operatives', keep: ['toolworks.smithy_and_forge'], v3: V('wood30>tools30'), rename: { 'toolworks.smithy_and_forge': 'Crude tools' },
    techniques: [T('Pig iron tools', 'P-08', null, null, { id: 'toolworks.iron_tools', v3: V('wood30,iron20>tools60'), legacy: 'steam_hammers' }),
      T('Steel tools', 'P-12', null, null, { id: 'toolworks.steel_tools', v3: V('wood30,steel20>tools80'), legacy: 'machine_cut_tools' })],
  },
  machineworks: {
    fam: 'metal', unskilled: 'operatives', keep: ['machineworks.engine_shop'], v3: V('steel30>engines40'), rename: { 'machineworks.engine_shop': 'Steam engines' }, needs: { 'machineworks.engine_shop': ['P-01'] },
    techniques: [T('Electric engines', 'T-23', null, null, { id: 'machineworks.electric_engines', v3: V('steel40,electricity20,copper10>engines80'), legacy: 'electric_shop' })],
    alias: { 'machineworks.jig_and_gauge_parts': ['machineworks.engine_shop'], 'machineworks.electric_machine_shop': ['machineworks.electric_engines'] },
  },
  chemworks: {
    fam: 'metal', unskilled: 'operatives', keep: ['chemworks.bone_and_acid_works'], v3: V('sulfur30,iron10>fertilizer90'), rename: { 'chemworks.bone_and_acid_works': 'Artificial fertilizers' }, needs: { 'chemworks.bone_and_acid_works': ['P-33'] },
    techniques: [T('Improved fertilizer', 'P-20', null, null, { id: 'chemworks.superphosphate', v3: V('sulfur30,iron30>fertilizer140') })],
    alias: { 'chemworks.ammonia_soda': ['chemworks.superphosphate'], 'chemworks.electrolysis': ['chemworks.superphosphate'], 'chemworks.electrolytic_works': ['chemworks.superphosphate'] },
  },
  explosives: { fam: 'metal', unskilled: 'operatives', keep: ['explosives.blasting_oil'], v3: V('sulfur20,fertilizer20>explosives50'), rename: { 'explosives.blasting_oil': 'Leblanc process' }, needs: { 'explosives.blasting_oil': ['P-33'] },
    techniques: [T('Ammonia-soda process', 'P-15', null, null, { id: 'explosives.ammonia_soda', v3: V('sulfur30,fertilizer30,paper10>explosives80') })], alias: { 'explosives.smokeless_powders': ['explosives.ammonia_soda'] } },
  papermill: { fam: 'metal', unskilled: 'operatives', keep: ['papermill.rag_paper'], v3: V('wood30>paper40'), rename: { 'papermill.rag_paper': 'Pulp pressing' },
    techniques: [T('Sulfite pulping', 'P-12', null, null, { id: 'papermill.sulfite_pulping', v3: V('wood30,sulfur10>paper70') }), T('Bleached paper', 'P-46', null, null, { id: 'papermill.wood_pulp', v3: V('wood30,sulfur10,dye10>paper100') })] },
  refinery: { fam: 'metal', unskilled: 'operatives', keep: ['refinery.kettle_still'], techniques: [T('Continuous still and cracking', 'P-47', 1.4, 'coal', { id: 'refinery.continuous_still_and_cracking' })] },
  electrical: { fam: 'metal', unskilled: 'operatives', keep: ['electrical.lamps_and_wire'], techniques: [T('Motors and apparatus', 'P-06', 1.4, 'copper', { id: 'electrical.motors_and_apparatus' })] },
  motorworks: {
    fam: 'metal', unskilled: 'operatives', keep: ['motorworks.coach_built_motorcars', 'motorworks.safety_bicycles'], v3: V('engines10,rubber5,oil5>automobiles30'),
    rename: { 'motorworks.coach_built_motorcars': 'Automobile production' }, needs: { 'motorworks.coach_built_motorcars': ['P-05'] },
    techniques: [], alias: { 'motorworks.standard_parts_assembly': ['motorworks.coach_built_motorcars'], 'motorworks.standard_parts_line': ['motorworks.coach_built_motorcars'] },
  },
  shipyard: {
    fam: 'metal', unskilled: 'operatives', keep: ['shipyard.wooden_sail'], v3: V('wood40,fabric20>clippers40'), rename: { 'shipyard.wooden_sail': 'Basic shipbuilding' },
    techniques: [T('Complex shipbuilding', 'T-07', null, null, { id: 'shipyard.iron_steamers', v3: V('wood20,hardwood20,fabric20,engines5>clippers70') }),
      T('Metal shipbuilding', 'T-12', null, null, { id: 'shipyard.metal_shipbuilding', v3: V('steel30,coal10,engines10>steamers65'), legacy: 'steel_steamers' })],
    alias: { 'shipyard.steel_hulls': ['shipyard.metal_shipbuilding'] },
  },
  // ---- transport, trade, housing, utilities: technique group only (the % techs became capacity or coal-for-steel steps)
  wagonyard: { keep: ['wagonyard.horse_wagons'], techniques: [T('Sprung wagons', 'T-01', 1.4, 'tools', { id: 'wagonyard.sprung_wagons' }), T('Motor lorries', 'T-24', 1.4, 'lampoil', { id: 'wagonyard.motor_lorries', drop: ['grain'] })] },
  railway: {
    keep: ['railway.iron_rails'], v3: V('engines5,coal2>transportation20'), rename: { 'railway.iron_rails': 'Early trains' },
    techniques: [T('Steam trains', 'T-15', null, null, { id: 'railway.steel_rails', v3: V('engines5,coal5>transportation25') }), T('Electric trains', 'T-23', null, null, { id: 'railway.electric_trains', v3: V('engines5,electricity8>transportation35'), legacy: 'heavy_trains' })],
    alias: { 'railway.block_signalling': ['railway.iron_rails'], 'railway.compound_locomotives': ['railway.steel_rails'] },
  },
  // port: ours. V3's port is government infrastructure (clippers > convoys); ours sells shipping, and V3's recipe loses money here
  port: {
    keep: ['port.sailing_quays'],
    techniques: [T('Steam berths', 'T-07', 1.4, 'coal', { id: 'port.steam_berths' }), T('Steam cranes', 'T-12', 1.4, 'machinery', { id: 'port.steam_cranes' }),
      T('Deep-water docks', ['T-09', 'P-04'], 1.4, 'electricity', { id: 'port.deep_water_docks', drop: ['coal'] }), T('Steel liners', 'T-22', 1.4, 'ships', { id: 'port.steel_liners_new', drop: ['timber'] })],
  },
  shops: {
    keep: ['shops.market_stalls_and_pedlars'],
    techniques: [T('High-street shops', 'P-12', 1.4, 'glass', { id: 'shops.high_street_shops' }), T('Co-operative stores', 'S-LB3', 1.4, 'paper', { id: 'shops.co_operative_stores' }), T('Department stores', 'P-04', 1.4, 'electricity', { id: 'shops.department_stores' })],
  },
  tenements: {
    keep: ['tenements.timber_rows'],
    techniques: [T('Brick terraces', null, 1.4, 'coal', { id: 'tenements.brick_terraces' }), T('Model dwellings', 'S-HE5', 1.4, 'cement', { id: 'tenements.model_dwellings' })],
  },
  gasworks: { keep: ['gasworks.coal_gas_retorts'], techniques: [T('Regenerative retorts', 'P-14', 1.4, 'machinery', { id: 'gasworks.regenerative_retorts' })] },
  powerstation: {
    keep: ['powerstation.coal_dynamos', 'powerstation.water_turbines_river_sites'], river: ['powerstation.water_turbines_river_sites'],
    fuel: ['powerstation.coal_dynamos', 'powerstation.water_turbines_river_sites'], v3: V('engines4,coal5,copper2>electricity25'),
    rename: { 'powerstation.coal_dynamos': 'Early power plant' }, needs: { 'powerstation.coal_dynamos': ['P-04'] },
    techniques: [T('Coal-fired plant', 'P-62', null, null, { id: 'powerstation.steam_turbines', v3: V('engines6,coal15,copper4>electricity50') })],
    alias: { 'powerstation.compound_steam_sets': ['powerstation.coal_dynamos'] },
  },
};
