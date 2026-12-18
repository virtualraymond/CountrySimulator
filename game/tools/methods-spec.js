// The per-building spec of tools/methods-gen.js (TECH-REWORK s.3, s.5): one entry per building type, short on purpose.
// Balancing changes the BANDS in the generator, not the numbers here. Entry fields:
//   fam        labour-saving family (FAM below): its three labour steps, their techs and the capital goods they use
//   power      power preset (POWER in the generator); farm and textile spell theirs out (pilots of phase A)
//   unskilled  the profession the labour steps remove
//   keep       today's rows kept as they are: [technique 1 (the 1836 default recipe), ...alternatives (another product)]
//   techniques the technique ladder after technique 1: T(name, tech, mult, newInput, opts)
//                tech      a tech id, or an array (all needed); null = open from the start
//                mult      output per level x mult (1.25 to 1.4)
//                newInput  the good the step needs that its predecessor lacks (quantity solved: profit gain TECH_GAIN)
//                opts      id (full id; default building.slug(name)), gate (power step the technique needs), drop (inputs it
//                          stops using), legacy (today's method ids it replaces, for old saves), extra (alias: more step ids)
//   secondary  alternatives of the secondary group (each from none)
// A building without `fam` has the technique group only (railways, ports, shops, housing, power and gas works).

const T = (name, tech, mult, newInput, o = {}) => ({ name, tech, mult, newInput, ...o });
const S = (id, name, tech, outFrac, gain, good, o = {}) => ({ id, name, tech, outFrac, gain, inputs: [{ good, share: 1 }], ...o });

export const SPEC = {
  // ---- pilots (phase A)
  farm: {
    fam: 'farm', unskilled: 'farmhands', capital: { tools: 0.3, machinery: 0.7 },
    keep: ['farm.open_fields', 'farm.beet_rows_new'],           // beet is another crop, not a step
    techniques: [T('Crop rotation', 'P-33', 1.3, 'tools', { id: 'farm.crop_rotation', raw: [], staff: 'same' })],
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
      T('Power looms', 'P-29', 1.3, 'tools', { id: 'textile.power_looms', raw: ['cotton'], gate: 1 }),
      T('Ring frames', 'P-32', 1.3, 'machinery', { id: 'textile.ring_frames', raw: ['cotton'], gate: 2 }),
      T('Electric mill', 'P-06', 1.3, 'copper', { id: 'textile.electric_mill', raw: ['cotton'], gate: 3 }),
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
      'textile.ring_frames_and_dye_house': ['textile.ring_frames', 'textile.power.steam', 'textile.secondary.dye_house'],
    },
  },

  // ---- farms and plantations (horse, steam, oil)
  potfarm: { fam: 'farm', unskilled: 'farmhands', keep: ['potfarm.potato_plots'], techniques: [T('Manured', 'P-38', 1.4, 'fertilizer', { id: 'potfarm.manured' })] },
  stock: {
    fam: 'farm', unskilled: 'farmhands', keep: ['stock.open_range'],
    techniques: [T('Fenced pasture', 'P-36', 1.4, 'grain', { id: 'stock.fenced_pasture' }), T('Fenced range', 'P-41', 1.25, 'steel', { id: 'stock.fenced_range' })],
  },
  cottonp: {
    fam: 'plant', unskilled: 'farmhands', keep: ['cottonp.hand_picked_rows'],
    techniques: [T('Ginned bales', 'P-28', 1.25, 'tools', { id: 'cottonp.ginned_bales' }), T('Steam gin', 'P-02', 1.25, 'steel', { gate: 2, legacy: 'steam_gin_and_fertiliser', extra: ['cottonp.secondary.fertiliser'] })],
    secondary: [S('fertiliser', 'Fertiliser', 'P-38', 0.2, 0.08, 'fertilizer')],
  },
  sugarp: {
    fam: 'plant', unskilled: 'farmhands', keep: ['sugarp.cane_and_boiling_house'],
    techniques: [T('Steam mill', 'P-01', 1.25, 'tools', { id: 'sugarp.steam_cane_mill', gate: 2, legacy: 'steam_mill' }), T('Central factory', 'P-44', 1.3, 'machinery', { gate: 2, legacy: 'central_factory', extra: ['sugarp.secondary.fertiliser'] })],
    secondary: [S('fertiliser', 'Fertiliser', 'P-38', 0.2, 0.08, 'fertilizer')],
  },
  tobaccop: { fam: 'plant', unskilled: 'farmhands', keep: ['tobaccop.field_and_barn'], techniques: [T('Flue curing', 'P-22', 1.27, 'coal', { id: 'tobaccop.flue_curing' })] },
  teap: { fam: 'plant', unskilled: 'farmhands', keep: ['teap.hand_plucked_gardens'], techniques: [] },
  coffeep: { fam: 'plant', unskilled: 'farmhands', keep: ['coffeep.shade_groves'], techniques: [] },
  silkp: { fam: 'plant', unskilled: 'farmhands', keep: ['silkp.mulberry_groves'], techniques: [] },
  spicep: { fam: 'plant', unskilled: 'farmhands', keep: ['spicep.garden_plots'], techniques: [] },
  vineyard: { fam: 'plant', unskilled: 'farmhands', keep: ['vineyard.terraces_and_press'], techniques: [T('Cellars and bottling', 'P-14', 1.33, 'glass', { id: 'vineyard.cellars_and_bottling' })] },
  rubberp: {
    fam: 'plant', unskilled: 'farmhands', keep: ['rubberp.wild_tapping'],
    techniques: [T('Planted groves', 'P-22', 1.4, 'tools', { id: 'rubberp.planted_groves' }), T('Smoke house', ['P-22', 'P-38'], 1.25, 'coal', { id: 'rubberp.groves_and_smoke_house' })],
  },
  timbercamp: {
    fam: 'mines', unskilled: 'farmhands', keep: ['timbercamp.axe_and_saw'],
    techniques: [T('Frame-saw mill', 'P-27', 1.3, 'steel', { gate: 1, legacy: 'water_sawmill' }), T('Steam sawmill', 'P-01', 1.25, 'iron', { gate: 2, legacy: 'steam_sawmill' })],
  },
  fishery: {
    fam: 'food', power: 'sea', unskilled: 'hands', keep: ['fishery.sail_boats'],
    techniques: [T('Larger decked boats', 'T-04', 1.3, 'tools', { id: 'fishery.larger_decked_boats' }), T('Steam trawlers', 'T-07', 1.3, 'ships', { gate: 2, legacy: 'steam_trawlers' })],
  },

  // ---- mines and quarries (water, steam, electric)
  coalmine: {
    fam: 'mines', unskilled: 'hands', keep: ['coalmine.pick_and_basket'],
    techniques: [T('Pumped workings', 'P-02', 1.3, 'steel', { gate: 2, legacy: 'steam_pumping' }), T('Deep shafts and safety lamps', 'P-11', 1.25, 'machinery', { gate: 2 }),
      T('Blasting galleries', 'P-15', 1.3, 'explosives', { gate: 2, legacy: 'blasted_galleries' }), T('Electric cutters', 'P-06', 1.25, 'copper', { gate: 3, legacy: 'electric_cutters' })],
  },
  ironmine: {
    fam: 'mines', unskilled: 'hands', keep: ['ironmine.pick_and_basket'],
    techniques: [T('Pumped workings', 'P-02', 1.3, 'steel', { gate: 2, legacy: 'steam_pumping' }), T('Deep shafts and safety lamps', 'P-11', 1.25, 'machinery', { gate: 2 }),
      T('Blasting galleries', 'P-15', 1.3, 'explosives', { gate: 2, legacy: 'blasted_galleries' }), T('Electric drills', 'P-06', 1.25, 'copper', { gate: 3, legacy: 'electric_drills' })],
  },
  coppermine: {
    fam: 'mines', unskilled: 'hands', keep: ['coppermine.pick_and_basket'],
    techniques: [T('Pumped workings', 'P-02', 1.3, 'steel', { gate: 2, legacy: 'steam_pumping' }), T('Deep shafts and safety lamps', 'P-11', 1.25, 'machinery', { gate: 2 }), T('Blasting galleries', 'P-15', 1.3, 'explosives', { gate: 2, legacy: 'blasted_galleries' })],
  },
  silvermine: {
    fam: 'mines', unskilled: 'hands', keep: ['silvermine.shaft_and_patio_refining'],
    techniques: [T('Steam hoists', 'P-02', 1.3, 'steel', { id: 'silvermine.hoisted_shafts', gate: 2, legacy: 'steam_hoists' }), T('Blasting and smelting', 'P-15', 1.3, 'explosives', { gate: 2, legacy: 'blasting_and_smelting' })],
  },
  goldmine: {
    fam: 'mines', unskilled: 'hands', keep: ['goldmine.placer_panning'],
    techniques: [T('Hydraulic jets', 'P-02', 1.4, 'timber', { gate: 1, legacy: 'hydraulic_sluicing' }), T('Deep lode and stamp mill', 'P-02', 1.25, 'explosives', { gate: 2, legacy: 'deep_lode_and_stamp_mill' }),
      T('Cyanide leaching', 'P-17', 1.3, 'sulphur', { gate: 2, legacy: 'chemical_extraction' })],
  },
  sulfurpit: {
    fam: 'mines', unskilled: 'hands', keep: ['sulfurpit.open_digging'],
    techniques: [T('Melting vats', 'P-02', 1.4, 'steel', { gate: 2, legacy: 'steam_melting' }), T('Hot-water pumping', 'P-47', 1.25, 'machinery', { gate: 2, legacy: 'hot_water_pumping' })],
  },
  derrick: { fam: 'mines', unskilled: 'hands', keep: ['derrick.cable_tool_well'], techniques: [T('Rotary rigs', 'P-47', 1.4, 'steel', { gate: 2, legacy: 'rotary_drilling_and_pipes' })] },
  brickworks: {
    fam: 'metal', unskilled: 'hands', keep: ['brickworks.clamp_kilns'], fuel: ['brickworks.clamp_kilns', 'brickworks.coal_kilns'],
    techniques: [T('Coal kilns', null, 1.3, 'coal', { id: 'brickworks.coal_kilns', drop: ['timber'] }), T('Ring kilns', 'P-35', 1.3, 'steel', { id: 'brickworks.ring_kilns' })],
  },
  cementworks: { fam: 'metal', unskilled: 'hands', keep: ['cementworks.shaft_kilns'], techniques: [T('Rotary kilns', 'P-16', 1.4, 'machinery', { id: 'cementworks.rotary_kilns' })] },

  // ---- mills and works
  woolmill: {
    fam: 'textile', unskilled: 'operatives', keep: ['woolmill.carding_and_hand_looms'],
    techniques: [T('Steam mules', 'P-29', 1.3, 'tools', { id: 'woolmill.mule_spinning', gate: 1, legacy: 'steam_mules' }), T('Combing sheds', 'P-30', 1.25, 'machinery', { gate: 2, legacy: 'combing_machines' })],
    secondary: [S('dye_house', 'Dye house', 'P-18', 0.12, 0.10, 'sulphur')],
  },
  garment: {
    fam: 'textile', unskilled: 'operatives', keep: ['garment.sewing_rooms'],
    techniques: [T('Engine workshop', 'P-05', 1.3, 'machinery', { gate: 2, legacy: 'small_engine_workshop' }), T('Band-knife cutting room', 'P-32', 1.25, 'steel', { gate: 2, legacy: 'cutting_room_and_steam' })],
  },
  furniture: {
    fam: 'metal', unskilled: 'operatives', keep: ['furniture.joiners_benches', 'furniture.cabinet_makers_fine'],
    techniques: [T('Steam saws and lathes', 'P-01', 1.3, 'tools', { gate: 2, legacy: 'steam_saws_and_lathes' }), T('Machine-made sets', 'P-05', 1.25, 'machinery', { gate: 2, legacy: 'machine_made_sets' })],
  },
  glasshouse: {
    fam: 'metal', unskilled: 'operatives', keep: ['glasshouse.blown_glass'],
    techniques: [T('Pressed and cast glass', 'P-12', 1.25, 'steel', { id: 'glasshouse.pressed_and_cast_glass' }), T('Gas tank furnace', 'P-14', 1.3, 'machinery', { id: 'glasshouse.gas_tank_furnace' })],
  },
  pottery: { fam: 'metal', unskilled: 'operatives', keep: ['pottery.bottle_kilns'], techniques: [T('Jigger machines', 'P-01', 1.3, 'tools', { gate: 2, legacy: 'steam_slip_and_jiggers' })] },
  brewery: {
    fam: 'food', unskilled: 'operatives', keep: ['brewery.malt_house_and_casks'],
    techniques: [T('Steam mash house', 'P-01', 1.25, 'tools', { gate: 2, legacy: 'steam_brewing' }), T('Cold lager and bottling', 'P-43', 1.3, 'glass', { id: 'brewery.cold_lager_and_bottling' })],
  },
  cannery: {
    fam: 'food', unskilled: 'operatives', keep: ['cannery.tinned_fish', 'cannery.tinned_meat'],
    techniques: [T('Retort lines', 'P-43', 1.4, 'machinery', { gate: 2, legacy: 'machine_cans_and_retorts' })],
  },
  steelworks: {
    fam: 'metal', unskilled: 'operatives', keep: ['steelworks.charcoal_forge'], fuel: ['steelworks.charcoal_forge', 'steelworks.coke_furnace_and_puddling'],
    techniques: [T('Coke furnace and puddling', 'P-08', 1.3, 'coal', { id: 'steelworks.coke_furnace_and_puddling', drop: ['timber'] }), T('Hot-blast furnace', 'P-10', 1.25, 'bricks', { id: 'steelworks.hot_blast_furnace_new' }),
      T('Bessemer converters', 'P-13', 1.3, 'machinery', { gate: 2, legacy: 'converter_steel' }), T('Open-hearth furnaces', 'P-14', 1.25, 'sulphur', { gate: 2, legacy: 'hearth_steel' })],
    secondary: [S('slag', 'Slag works', 'P-16', 0, 0.05, 'tools', { outGood: 'fertilizer', outQty: 2 })],
  },
  toolworks: {
    fam: 'metal', unskilled: 'operatives', keep: ['toolworks.smithy_and_forge'],
    // Victoria 3's tooling workshop: each step swaps the metal (crude wood, then iron, then steel), never both at once;
    // the wood-only start method lets tools be made when the mine-iron-steel chain is short. Timber stays flat (raw: []).
    techniques: [T('Iron tools', 'P-08', 1.4, 'iron', { raw: [], legacy: 'steam_hammers', extra: ['toolworks.power.steam'] }),
      T('Steel tools', 'P-12', 1.25, 'steel', { raw: [], drop: ['iron'], legacy: 'machine_cut_tools', extra: ['toolworks.power.steam'] })],
  },
  machineworks: {
    fam: 'metal', unskilled: 'operatives', keep: ['machineworks.engine_shop'],
    techniques: [T('Jig-and-gauge parts', 'P-45', 1.27, 'machinery', { id: 'machineworks.jig_and_gauge_parts' }), T('Electric machine shop', 'P-06', 1.3, 'copper', { gate: 3, legacy: 'electric_shop' })],
  },
  chemworks: {
    fam: 'metal', unskilled: 'operatives', keep: ['chemworks.bone_and_acid_works'],
    techniques: [T('Superphosphate', 'P-20', 1.4, 'coal', { id: 'chemworks.superphosphate' }), T('Ammonia-soda', 'P-25', 1.25, 'machinery', { id: 'chemworks.ammonia_soda' }), T('Electrolytic works', 'P-26', 1.3, 'copper', { gate: 3, legacy: 'electrolysis' })],
  },
  explosives: { fam: 'metal', unskilled: 'operatives', keep: ['explosives.blasting_oil'], techniques: [T('Smokeless powders', 'P-25', 1.4, 'cotton', { id: 'explosives.smokeless_powders' })] },
  papermill: { fam: 'metal', unskilled: 'operatives', keep: ['papermill.rag_paper'], techniques: [T('Wood pulp', 'P-46', 1.33, 'sulphur', { id: 'papermill.wood_pulp', drop: ['cloth'] })] },
  refinery: { fam: 'metal', unskilled: 'operatives', keep: ['refinery.kettle_still'], techniques: [T('Continuous still and cracking', 'P-47', 1.4, 'machinery', { id: 'refinery.continuous_still_and_cracking' })] },
  electrical: { fam: 'metal', unskilled: 'operatives', keep: ['electrical.lamps_and_wire'], techniques: [T('Motors and apparatus', 'P-06', 1.25, 'machinery', { id: 'electrical.motors_and_apparatus' })] },
  motorworks: {
    fam: 'metal', unskilled: 'operatives', keep: ['motorworks.coach_built_motorcars', 'motorworks.safety_bicycles'],
    techniques: [T('Standard-parts line', 'P-52', 1.4, 'electricity', { gate: 3, legacy: 'standard_parts_assembly' })],
  },
  shipyard: {
    fam: 'metal', unskilled: 'operatives', keep: ['shipyard.wooden_sail'],
    techniques: [T('Iron steamers', 'T-07', 1.3, 'steel', { id: 'shipyard.iron_steamers', drop: ['cloth', 'tools'] }), T('Steel hulls', 'P-13', 1.3, 'machinery', { drop: ['timber'], gate: 2, legacy: 'steel_steamers' })],
  },

  // ---- transport, trade, housing, utilities: technique group only (the % techs became capacity or coal-for-steel steps)
  wagonyard: { keep: ['wagonyard.horse_wagons'], techniques: [T('Sprung wagons', 'T-01', 1.25, 'tools', { id: 'wagonyard.sprung_wagons' }), T('Motor lorries', 'T-24', 1.3, 'lampoil', { id: 'wagonyard.motor_lorries', drop: ['grain'] })] },
  railway: {
    keep: ['railway.iron_rails'],
    techniques: [T('Block signalling', 'T-11', 1.3, 'machinery', { id: 'railway.block_signalling' }), T('Steel rails', 'T-15', 1.3, 'steel', { id: 'railway.steel_rails' }),
      T('Compound locomotives', 'P-03', 1.25, 'copper', { id: 'railway.compound_locomotives' }), T('Heavy trains', 'T-18', 1.25, 'electricity', { id: 'railway.heavy_trains' })],
  },
  port: {
    keep: ['port.sailing_quays'],
    techniques: [T('Steam berths', 'T-07', 1.3, 'coal', { id: 'port.steam_berths' }), T('Steam cranes', 'T-12', 1.3, 'machinery', { id: 'port.steam_cranes' }),
      T('Deep-water docks', ['T-09', 'P-04'], 1.25, 'electricity', { id: 'port.deep_water_docks' }), T('Steel liners', 'T-22', 1.25, 'steel', { id: 'port.steel_liners_new' })],
  },
  shops: {
    keep: ['shops.market_stalls_and_pedlars'],
    techniques: [T('High-street shops', 'P-12', 1.25, 'glass', { id: 'shops.high_street_shops' }), T('Co-operative stores', 'S-LB3', 1.25, 'paper', { id: 'shops.co_operative_stores' }), T('Department stores', 'P-04', 1.27, 'electricity', { id: 'shops.department_stores' })],
  },
  tenements: {
    keep: ['tenements.timber_rows'],
    techniques: [T('Brick terraces', null, 1.33, 'coal', { id: 'tenements.brick_terraces' }), T('Model dwellings', 'S-HE5', 1.2 + 0.05, 'cement', { id: 'tenements.model_dwellings' })],
  },
  gasworks: { keep: ['gasworks.coal_gas_retorts'], techniques: [T('Regenerative retorts', 'P-14', 1.25, 'machinery', { id: 'gasworks.regenerative_retorts' })] },
  powerstation: {
    keep: ['powerstation.coal_dynamos', 'powerstation.water_turbines_river_sites'], river: ['powerstation.water_turbines_river_sites'],
    fuel: ['powerstation.coal_dynamos', 'powerstation.water_turbines_river_sites'],
    techniques: [T('Compound steam sets', 'P-03', 1.3, 'machinery', { id: 'powerstation.compound_steam_sets' }), T('Steam turbines', 'P-62', 1.35, 'copper', { id: 'powerstation.steam_turbines' })],
  },
};
