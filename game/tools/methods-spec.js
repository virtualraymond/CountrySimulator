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
// A building without `fam` has the technique group only (railways, ports, shops, housing, power and gas works).

const T = (name, tech, mult, newInput, o = {}) => ({ name, tech, mult, newInput, ...o });
const BLAST = { id: 'blasting', name: 'Blasting', tech: 'P-15', outFrac: 0.2, gain: 0.08, inputs: [{ good: 'explosives', share: 1 }] };
const S = (id, name, tech, outFrac, gain, good, o = {}) => ({ id, name, tech, outFrac, gain, inputs: [{ good, share: 1 }], ...o });

export const SPEC = {
  // ---- pilots (phase A)
  farm: {
    fam: 'farm', unskilled: 'farmhands', capital: { tools: 0.3, machinery: 0.7 },
    keep: ['farm.open_fields', 'farm.beet_rows_new'],           // beet is another crop, not a step
    techniques: [T('Crop rotation', 'P-33', 1.4, 'tools', { id: 'farm.crop_rotation', raw: [], staff: 'same' })],
    power: [
      { name: 'Muscle', default: true },
      { id: 'horse', name: 'Horse teams', tech: null, good: 'grain', qty: 1.5, equip: 'tools' },
      { id: 'steam', name: 'Steam engine', tech: 'P-01', good: 'coal', qty: 1.2, equip: 'steel' },
      { id: 'oil', name: 'Oil engine', tech: 'P-05', good: 'oil', qty: 1.0, equip: 'machinery' },
    ],
    secondary: [
      { id: 'none', name: 'None', default: true },
      { id: 'manure', name: 'Manure', tech: 'P-33', outFrac: 0.10, gain: 0.08, inputs: [{ good: 'grain', share: 1 }] },
      { id: 'guano', name: 'Guano', tech: 'P-38', outFrac: 0.18, gain: 0.10, inputs: [{ good: 'fertilizer', share: 1 }] },
      { id: 'superphosphate', name: 'Superphosphate', tech: 'P-20', outFrac: 0.26, gain: 0.12, inputs: [{ good: 'fertilizer', share: 0.6 }, { good: 'sulphur', share: 0.4 }] },
    ],
    alias: {
      'farm.horse_machinery_new': ['farm.crop_rotation', 'farm.power.horse', 'farm.labour.1'],
      'farm.manured_fields': ['farm.crop_rotation', 'farm.secondary.guano'],
      'farm.steam_threshing_new': ['farm.crop_rotation', 'farm.power.steam', 'farm.labour.2'],
      'farm.machine_estate': ['farm.crop_rotation', 'farm.power.oil', 'farm.labour.3', 'farm.secondary.superphosphate'],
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
  potfarm: { fam: 'farm', unskilled: 'farmhands', keep: ['potfarm.potato_plots'], techniques: [T('Manured', 'P-38', 1.4, 'fertilizer', { id: 'potfarm.manured' })] },
  stock: {
    fam: 'farm', unskilled: 'farmhands', keep: ['stock.open_range'],
    techniques: [T('Fenced pasture', 'P-36', 1.4, 'grain', { id: 'stock.fenced_pasture' }), T('Fenced range', 'P-41', 1.4, 'tools', { id: 'stock.fenced_range' })],
  },
  cottonp: {
    fam: 'plant', unskilled: 'farmhands', keep: ['cottonp.hand_picked_rows'],
    techniques: [T('Ginned bales', 'P-28', 1.4, 'tools', { id: 'cottonp.ginned_bales' }), T('Steam gin', 'P-02', 1.4, 'tools', { gate: 2, legacy: 'steam_gin_and_fertiliser', extra: ['cottonp.secondary.fertiliser'] })],
    secondary: [S('fertiliser', 'Fertiliser', 'P-38', 0.2, 0.08, 'fertilizer')],
  },
  sugarp: {
    fam: 'plant', unskilled: 'farmhands', keep: ['sugarp.cane_and_boiling_house'],
    techniques: [T('Steam mill', 'P-01', 1.4, 'tools', { id: 'sugarp.steam_cane_mill', gate: 2, legacy: 'steam_mill' }), T('Central factory', 'P-44', 1.4, 'machinery', { gate: 2, legacy: 'central_factory', extra: ['sugarp.secondary.fertiliser'] })],
    secondary: [S('fertiliser', 'Fertiliser', 'P-38', 0.2, 0.08, 'fertilizer')],
  },
  tobaccop: { fam: 'plant', unskilled: 'farmhands', keep: ['tobaccop.field_and_barn'], techniques: [T('Flue curing', 'P-22', 1.4, 'coal', { id: 'tobaccop.flue_curing' })] },
  teap: { fam: 'plant', unskilled: 'farmhands', keep: ['teap.hand_plucked_gardens'], techniques: [] },
  coffeep: { fam: 'plant', unskilled: 'farmhands', keep: ['coffeep.shade_groves'], techniques: [] },
  silkp: { fam: 'plant', unskilled: 'farmhands', keep: ['silkp.mulberry_groves'], techniques: [] },
  spicep: { fam: 'plant', unskilled: 'farmhands', keep: ['spicep.garden_plots'], techniques: [] },
  vineyard: { fam: 'plant', unskilled: 'farmhands', keep: ['vineyard.terraces_and_press'], techniques: [T('Cellars and bottling', 'P-14', 1.4, 'glass', { id: 'vineyard.cellars_and_bottling' })] },
  rubberp: {
    fam: 'plant', unskilled: 'farmhands', keep: ['rubberp.wild_tapping'],
    techniques: [T('Planted groves', 'P-22', 1.4, 'tools', { id: 'rubberp.planted_groves' }), T('Smoke house', ['P-22', 'P-38'], 1.4, 'coal', { id: 'rubberp.groves_and_smoke_house' })],
  },
  timbercamp: {
    fam: 'mines', unskilled: 'farmhands', keep: ['timbercamp.axe_and_saw'],
    techniques: [T('Saw mill', 'P-27', 1.5, 'tools', { id: 'timbercamp.saw_mill', gate: 1, legacy: 'water_sawmill' }), T('Steam sawmill', 'P-01', 1.5, 'tools', { gate: 2, legacy: 'steam_sawmill' })],
    alias: { 'timbercamp.frame_saw_mill': ['timbercamp.saw_mill', 'timbercamp.power.water'] },
  },
  fishery: {
    fam: 'food', power: 'sea', unskilled: 'hands', keep: ['fishery.sail_boats'],
    techniques: [T('Larger decked boats', 'T-04', 1.4, 'tools', { id: 'fishery.larger_decked_boats' }), T('Steam trawlers', 'T-07', 1.4, 'ships', { gate: 2, legacy: 'steam_trawlers' })],
  },

  // ---- mines and quarries (water, steam, electric)
  coalmine: {
    fam: 'mines', unskilled: 'hands', keep: ['coalmine.pick_and_basket'],
    techniques: [T('Steam pumps', 'P-02', 1.5, 'coal', { id: 'coalmine.steam_pumps', gate: 2, legacy: 'steam_pumping' }),
      T('Condensing pumps', 'P-11', 1.5, 'coal', { id: 'coalmine.condensing_pumps', gate: 2 }),
      T('Electric pumps', 'P-06', 1.4, 'electricity', { id: 'coalmine.electric_pumps', gate: 3, drop: ['coal'], legacy: 'electric_cutters' })],
    secondary: [BLAST],
    alias: {'coalmine.pumped_workings':['coalmine.steam_pumps','coalmine.power.steam'],'coalmine.deep_shafts_and_safety_lamps':['coalmine.condensing_pumps','coalmine.power.steam'],'coalmine.blasting_galleries':['coalmine.condensing_pumps','coalmine.power.steam','coalmine.secondary.blasting'],'coalmine.blasted_galleries':['coalmine.condensing_pumps','coalmine.power.steam','coalmine.secondary.blasting']},
  },
  ironmine: {
    fam: 'mines', unskilled: 'hands', keep: ['ironmine.pick_and_basket'],
    techniques: [T('Steam pumps', 'P-02', 1.5, 'coal', { id: 'ironmine.steam_pumps', gate: 2, legacy: 'steam_pumping' }),
      T('Condensing pumps', 'P-11', 1.5, 'coal', { id: 'ironmine.condensing_pumps', gate: 2 }),
      T('Electric pumps', 'P-06', 1.4, 'electricity', { id: 'ironmine.electric_pumps', gate: 3, drop: ['coal'], legacy: 'electric_drills' })],
    secondary: [BLAST],
    alias: {'ironmine.pumped_workings':['ironmine.steam_pumps','ironmine.power.steam'],'ironmine.deep_shafts_and_safety_lamps':['ironmine.condensing_pumps','ironmine.power.steam'],'ironmine.blasting_galleries':['ironmine.condensing_pumps','ironmine.power.steam','ironmine.secondary.blasting'],'ironmine.blasted_galleries':['ironmine.condensing_pumps','ironmine.power.steam','ironmine.secondary.blasting']},
  },
  coppermine: {
    fam: 'mines', unskilled: 'hands', keep: ['coppermine.pick_and_basket'],
    techniques: [T('Steam pumps', 'P-02', 1.5, 'coal', { id: 'coppermine.steam_pumps', gate: 2, legacy: 'steam_pumping' }),
      T('Condensing pumps', 'P-11', 1.5, 'coal', { id: 'coppermine.condensing_pumps', gate: 2 }),
      T('Electric pumps', 'P-06', 1.4, 'electricity', { id: 'coppermine.electric_pumps', gate: 3, drop: ['coal'] })],
    secondary: [BLAST],
    alias: {'coppermine.pumped_workings':['coppermine.steam_pumps','coppermine.power.steam'],'coppermine.deep_shafts_and_safety_lamps':['coppermine.condensing_pumps','coppermine.power.steam'],'coppermine.blasting_galleries':['coppermine.condensing_pumps','coppermine.power.steam','coppermine.secondary.blasting'],'coppermine.blasted_galleries':['coppermine.condensing_pumps','coppermine.power.steam','coppermine.secondary.blasting']},
  },
  silvermine: {
    fam: 'mines', unskilled: 'hands', keep: ['silvermine.shaft_and_patio_refining'],
    techniques: [T('Steam pumps', 'P-02', 1.5, 'coal', { id: 'silvermine.steam_pumps', gate: 2, legacy: 'steam_hoists' }),
      T('Condensing pumps', 'P-11', 1.5, 'coal', { id: 'silvermine.condensing_pumps', gate: 2, legacy: 'blasting_and_smelting', extra: ['silvermine.secondary.blasting'] })],
    secondary: [BLAST],
    alias: { 'silvermine.hoisted_shafts': ['silvermine.steam_pumps', 'silvermine.power.steam'], 'silvermine.blasting_and_smelting': ['silvermine.condensing_pumps', 'silvermine.power.steam', 'silvermine.secondary.blasting'] },
  },
  goldmine: {
    fam: 'mines', unskilled: 'hands', keep: ['goldmine.placer_panning'],
    techniques: [T('Hydraulic jets', 'P-02', 1.5, 'timber', { gate: 1, legacy: 'hydraulic_sluicing' }), T('Deep lode and stamp mill', 'P-02', 1.5, 'coal', { gate: 2, legacy: 'deep_lode_and_stamp_mill' }),
      T('Cyanide leaching', 'P-17', 1.4, 'sulphur', { gate: 2, drop: ['timber'], legacy: 'chemical_extraction' })],
    secondary: [BLAST],
  },
  sulfurpit: {
    fam: 'mines', unskilled: 'hands', keep: ['sulfurpit.open_digging'],
    techniques: [T('Steam pumps', 'P-02', 1.5, 'coal', { id: 'sulfurpit.steam_pumps', gate: 2, legacy: 'steam_melting' }),
      T('Condensing pumps', 'P-11', 1.5, 'coal', { id: 'sulfurpit.condensing_pumps', gate: 2, legacy: 'hot_water_pumping' }),
      T('Electric pumps', 'P-06', 1.4, 'electricity', { id: 'sulfurpit.electric_pumps', gate: 3, drop: ['coal'] })],
    secondary: [BLAST],
    alias: {'sulfurpit.pumped_workings':['sulfurpit.steam_pumps','sulfurpit.power.steam'],'sulfurpit.deep_shafts_and_safety_lamps':['sulfurpit.condensing_pumps','sulfurpit.power.steam'],'sulfurpit.blasting_galleries':['sulfurpit.condensing_pumps','sulfurpit.power.steam','sulfurpit.secondary.blasting']},
  },
  derrick: { fam: 'mines', unskilled: 'hands', keep: ['derrick.cable_tool_well'], techniques: [T('Rotary rigs', 'P-47', 1.5, 'steel', { gate: 2, legacy: 'rotary_drilling_and_pipes' })] },
  brickworks: {
    fam: 'metal', unskilled: 'hands', keep: ['brickworks.clamp_kilns'], fuel: ['brickworks.clamp_kilns', 'brickworks.coal_kilns'],
    techniques: [T('Coal kilns', null, 1.4, 'coal', { id: 'brickworks.coal_kilns', drop: ['timber'] }), T('Ring kilns', 'P-35', 1.4, 'tools', { id: 'brickworks.ring_kilns' })],
  },
  cementworks: { fam: 'metal', unskilled: 'hands', keep: ['cementworks.shaft_kilns'], techniques: [T('Rotary kilns', 'P-16', 1.5, 'coal', { id: 'cementworks.rotary_kilns' })] },

  // ---- mills and works
  woolmill: {
    fam: 'textile', unskilled: 'operatives', keep: ['woolmill.carding_and_hand_looms'],
    techniques: [T('Steam mules', 'P-29', 1.4, 'tools', { id: 'woolmill.mule_spinning', gate: 1, legacy: 'steam_mules' }), T('Combing sheds', 'P-30', 1.4, 'tools', { gate: 2, legacy: 'combing_machines' })],
    secondary: [S('dye_house', 'Dye house', 'P-18', 0.12, 0.10, 'sulphur')],
  },
  garment: {
    fam: 'textile', unskilled: 'operatives', keep: ['garment.sewing_rooms'],
    techniques: [T('Sewing machines', 'P-05', 1.4, 'tools', { id: 'garment.sewing_machines', gate: 2, legacy: 'small_engine_workshop' }), T('Band-knife cutting room', 'P-32', 1.4, 'tools', { gate: 2, legacy: 'cutting_room_and_steam' })],
    alias: { 'garment.engine_workshop': ['garment.sewing_machines', 'garment.power.steam'] },
  },
  furniture: {
    fam: 'metal', unskilled: 'operatives', keep: ['furniture.joiners_benches', 'furniture.cabinet_makers_fine'],
    techniques: [T('Steam saws and lathes', 'P-01', 1.4, 'tools', { gate: 2, legacy: 'steam_saws_and_lathes' }), T('Machine-made sets', 'P-05', 1.4, 'tools', { gate: 2, legacy: 'machine_made_sets' })],
  },
  glasshouse: {
    fam: 'metal', unskilled: 'operatives', keep: ['glasshouse.blown_glass'],
    techniques: [T('Pressed and cast glass', 'P-12', 1.4, 'tools', { id: 'glasshouse.pressed_and_cast_glass' }), T('Gas tank furnace', 'P-14', 1.4, 'towngas', { id: 'glasshouse.gas_tank_furnace', drop: ['coal'] })],
  },
  pottery: { fam: 'metal', unskilled: 'operatives', keep: ['pottery.bottle_kilns'], techniques: [T('Jigger machines', 'P-01', 1.4, 'tools', { gate: 2, legacy: 'steam_slip_and_jiggers' })] },
  brewery: {
    fam: 'food', unskilled: 'operatives', keep: ['brewery.malt_house_and_casks'],
    techniques: [T('Steam mash house', 'P-01', 1.4, 'tools', { gate: 2, legacy: 'steam_brewing' }), T('Cold lager and bottling', 'P-43', 1.4, 'glass', { id: 'brewery.cold_lager_and_bottling', drop: ['timber'] })],
  },
  cannery: {
    fam: 'food', unskilled: 'operatives', keep: ['cannery.tinned_fish', 'cannery.tinned_meat'],
    techniques: [T('Retort lines', 'P-43', 1.4, 'steel', { gate: 2, legacy: 'machine_cans_and_retorts' })],
  },
  steelworks: {
    fam: 'metal', unskilled: 'operatives', keep: ['steelworks.charcoal_forge'], fuel: ['steelworks.charcoal_forge', 'steelworks.coke_furnace_and_puddling'],
    // Victoria 3: the furnace swaps wood for coal, then each step makes more steel per coal and uses a little more iron per steel (Bessemer: 0.62 to 0.67 iron per steel): coal
    // scales with the output (raw), the step's extra is iron.
    techniques: [T('Coke furnace and puddling', 'P-08', 1.5, 'coal', { id: 'steelworks.coke_furnace_and_puddling', drop: ['timber'] }), T('Hot-blast furnace', 'P-10', 1.5, 'iron', { id: 'steelworks.hot_blast_furnace_new', raw: ['coal'] }),
      T('Bessemer converters', 'P-13', 1.5, 'iron', { gate: 2, raw: ['coal'], legacy: 'converter_steel' }), T('Open-hearth furnaces', 'P-14', 1.5, 'iron', { gate: 2, raw: ['coal'], legacy: 'hearth_steel' })],
    secondary: [S('slag', 'Slag works', 'P-16', 0, 0.05, 'tools', { outGood: 'fertilizer', outQty: 2 })],
  },
  toolworks: {
    fam: 'metal', unskilled: 'operatives', keep: ['toolworks.smithy_and_forge'],
    // Victoria 3's tooling workshop: each step swaps the metal (crude wood, then iron, then steel), never both at once;
    // the wood-only start method lets tools be made when the mine-iron-steel chain is short. Timber stays flat (raw: []).
    techniques: [T('Iron tools', 'P-08', 1.8, 'iron', { raw: [], legacy: 'steam_hammers', extra: ['toolworks.power.steam'] }),
      T('Steel tools', 'P-12', 1.4, 'steel', { raw: [], drop: ['iron'], legacy: 'machine_cut_tools', extra: ['toolworks.power.steam'] })],
  },
  machineworks: {
    fam: 'metal', unskilled: 'operatives', keep: ['machineworks.engine_shop'],
    techniques: [T('Jig-and-gauge parts', 'P-45', 1.4, 'machinery', { id: 'machineworks.jig_and_gauge_parts', drop: ['coal'] }), T('Electric machine shop', 'P-06', 1.4, 'copper', { gate: 3, drop: ['tools'], legacy: 'electric_shop' })],
  },
  chemworks: {
    fam: 'metal', unskilled: 'operatives', keep: ['chemworks.bone_and_acid_works'],
    techniques: [T('Superphosphate', 'P-20', 1.4, 'coal', { id: 'chemworks.superphosphate' }), T('Ammonia-soda', 'P-25', 1.4, 'coal', { id: 'chemworks.ammonia_soda' }), T('Electrolytic works', 'P-26', 1.4, 'electricity', { gate: 3, drop: ['coal'], legacy: 'electrolysis' })],
  },
  explosives: { fam: 'metal', unskilled: 'operatives', keep: ['explosives.blasting_oil'], techniques: [T('Smokeless powders', 'P-25', 1.4, 'cotton', { id: 'explosives.smokeless_powders', drop: ['glass'] })] },
  papermill: { fam: 'metal', unskilled: 'operatives', keep: ['papermill.rag_paper'], techniques: [T('Wood pulp', 'P-46', 1.4, 'sulphur', { id: 'papermill.wood_pulp', drop: ['cloth'] })] },
  refinery: { fam: 'metal', unskilled: 'operatives', keep: ['refinery.kettle_still'], techniques: [T('Continuous still and cracking', 'P-47', 1.4, 'coal', { id: 'refinery.continuous_still_and_cracking' })] },
  electrical: { fam: 'metal', unskilled: 'operatives', keep: ['electrical.lamps_and_wire'], techniques: [T('Motors and apparatus', 'P-06', 1.4, 'copper', { id: 'electrical.motors_and_apparatus' })] },
  motorworks: {
    fam: 'metal', unskilled: 'operatives', keep: ['motorworks.coach_built_motorcars', 'motorworks.safety_bicycles'],
    techniques: [T('Standard-parts line', 'P-52', 1.4, 'electricity', { gate: 3, drop: ['glass', 'lampoil'], legacy: 'standard_parts_assembly' })],
  },
  shipyard: {
    fam: 'metal', unskilled: 'operatives', keep: ['shipyard.wooden_sail'],
    techniques: [T('Iron steamers', 'T-07', 1.4, 'steel', { id: 'shipyard.iron_steamers', drop: ['cloth', 'tools'] }), T('Steel hulls', 'P-13', 1.4, 'machinery', { drop: ['timber'], gate: 2, legacy: 'steel_steamers' })],
  },

  // ---- transport, trade, housing, utilities: technique group only (the % techs became capacity or coal-for-steel steps)
  wagonyard: { keep: ['wagonyard.horse_wagons'], techniques: [T('Sprung wagons', 'T-01', 1.4, 'tools', { id: 'wagonyard.sprung_wagons' }), T('Motor lorries', 'T-24', 1.4, 'lampoil', { id: 'wagonyard.motor_lorries', drop: ['grain'] })] },
  railway: {
    keep: ['railway.iron_rails'],
    techniques: [T('Block signalling', 'T-11', 1.4, 'machinery', { id: 'railway.block_signalling' }), T('Steel rails', 'T-15', 1.4, 'steel', { id: 'railway.steel_rails', drop: ['tools'] }),
      T('Compound locomotives', 'P-03', 1.4, 'machinery', { id: 'railway.compound_locomotives' }), T('Heavy trains', 'T-18', 1.4, 'electricity', { id: 'railway.heavy_trains', drop: ['coal'] })],
  },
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
    fuel: ['powerstation.coal_dynamos', 'powerstation.water_turbines_river_sites'],
    techniques: [T('Compound steam sets', 'P-03', 1.4, 'machinery', { id: 'powerstation.compound_steam_sets' }), T('Steam turbines', 'P-62', 1.4, 'copper', { id: 'powerstation.steam_turbines' })],
  },
};
