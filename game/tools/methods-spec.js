// The spec of tools/methods-gen.js (design/production-methods-tech.md, buildings-construction.md; Raymond, 18 Dec 2026): every building
// takes Victoria 3's own production-method groups, options, recipes, staff and tech gates, read from the game files by tools/v3-pms.mjs.
// This file holds only what is ours: which V3 building each of our buildings is, our techs for V3's, the laws we have, and what is left out.

/** our building -> V3 building (common/buildings). Buildings V3 lacks are OWN below. */
export const BUILDING_MAP = {
  opiump: 'building_opium_plantation', orchard: 'building_banana_plantation', armory: 'building_arms_industry',
  farm: 'building_rye_farm', stock: 'building_livestock_ranch',
  cottonp: 'building_cotton_plantation', sugarp: 'building_sugar_plantation', tobaccop: 'building_tobacco_plantation', teap: 'building_tea_plantation',
  coffeep: 'building_coffee_plantation', silkp: 'building_silk_plantation', rubberp: 'building_rubber_plantation', vineyard: 'building_vineyard',
  timbercamp: 'building_logging_camp', fishery: 'building_fishing_wharf',
  coalmine: 'building_coal_mine', ironmine: 'building_iron_mine', goldmine: 'building_gold_mine', sulfurpit: 'building_sulfur_mine', coppermine: 'building_copper_mine',
  derrick: 'building_oil_rig', garment: 'building_textile_mill', furniture: 'building_furniture_manufactory', glasshouse: 'building_glassworks',
  cannery: 'building_food_industry', steelworks: 'building_steel_mill', toolworks: 'building_tooling_workshop', machineworks: 'building_motor_industry',
  chemworks: 'building_chemical_plant', explosives: 'building_explosives_factory', papermill: 'building_paper_mill', powerstation: 'building_power_plant',
  electrical: 'building_electrics_industry', motorworks: 'building_automotive_industry', shipyard: 'building_shipyard',
  railway: 'building_railway', port: 'building_port', construction: 'building_construction_sector',
  government_offices: 'building_government_administration', university: 'building_university',   // public: no outputs (bureaucracy, tax capacity and innovation are not goods)
};

/** buildings Victoria 3 lacks: their technique rows are today's (tools/methods-prev.json), kept as they are; their old step ids retire */
export const OWN = ['silvermine', 'wagonyard', 'tenements', 'brewery', 'pottery'];

/** a technique of ours that is not in V3 and stays after V3's ladder (a row of tools/methods-prev.json, kept as it is) */
export const EXTRA_TECHNIQUES = { powerstation: ['powerstation.water_turbines_river_sites'] };

/** our rows that stand for a choice of fuel (owners switch between them on price): the coal-fired plant against the water turbines */
export const FUEL_ROWS = ['powerstation.coal_dynamos'];

/** buildings whose output is a service (freight, shipping): the V3 option that sets the scale and the row of before that holds it (units per level as before) */
export const SERVICE_BASE = { railway: { pm: 'pm_early_trains', row: 'railway.iron_rails' }, port: { pm: 'pm_basic_port', row: 'port.sailing_quays' } };

/** V3 technology -> our tech ids (Raymond, 18 Dec 2026). A PM that today's table already gates, found by its V3 recipe, takes that gate first. */
export const TECH_MAP = {
  radio: ['T-21','P-06'], military_aviation: ['P-07'],
  atmospheric_engine: ['P-01'], watertube_boiler: ['P-02'], rotary_valve_engine: ['P-03'], combustion_engine: ['P-05'], compression_ignition: ['P-07'],
  electrical_generation: ['P-04'], electrical_capacitors: ['P-06'], electric_railway: ['T-23'], railways: ['T-05'], steel_railway_cars: ['T-18'],
  steam_donkey: ['P-56'], threshing_machine: ['P-39'], mechanized_farming: ['P-42'], intensive_agriculture: ['P-33'], improved_fertilizer: ['P-20'],
  nitrogen_fixation: ['P-26'], field_works: ['P-41'], pasteurization: ['P-43'], pumpjacks: ['P-41'], mechanical_tools: ['P-12'], mechanized_workshops: ['P-45'],
  conveyors: ['P-52'], automatic_bottle_blowers: ['P-53'], dough_rollers: ['P-54'], canneries: ['P-40'], vacuum_canning: ['P-55'],
  fractional_distillation: ['P-44'], nitroglycerin: ['P-15'], dynamite: ['P-57'], gantry_cranes: ['T-12'], vulcanization: ['P-22'],
  concrete_dockyards: ['T-09'], urban_planning: ['S-AD8'], chemical_bleaching: ['P-46'], flash_freezing: ['P-55'],
  centralization: ['S-AD7'], central_archives: ['S-AD8'], central_planning: ['S-ST6'], dialectics: ['S-ED5'], analytical_philosophy: ['S-ED7'],
};

/** our tech for a V3 option, before TECH_MAP and today's gate: the strand techs of ours that V3's shared engine and rail techs would
 * leave empty, by era and strand (19 Dec 2026). Key `building:pm` or a pm id for every building that has it. */
export const PM_TECH = {
  pm_steel_frame_buildings: ['P-14'], pm_arc_welded_buildings: ['P-06', 'P-57'],
  'steelworks:pm_watertube_boiler_building_steel_mill': ['P-10'], 'steelworks:pm_rotary_valve_engine_building_steel_mill': ['P-51'],
  pm_rail_transport_mine: ['P-50'], 'goldmine:pm_diesel_pump_building_gold_mine': ['P-17'],
  pm_diesel_pump_building_coal_mine: ['P-58'], pm_diesel_pump_building_iron_mine: ['P-58'], pm_diesel_pump_building_sulfur_mine: ['P-58'], pm_diesel_pump_building_copper_mine: ['P-58'],
  'pm_ammonia-soda_process': ['P-25'],
  pm_handsewn_clothes: [],   // V3 textile mill opens with manufacturies, which every nation starts with: open at the start (Raymond, 19 Dec 2026)
  pm_dye_workshops: ['P-30'], pm_mechanized_looms: ['P-48'], pm_automatic_power_looms: ['P-49'],
  pm_sheep_farms: ['P-36'], pm_fertilization: ['P-38'], pm_vacuum_canning: ['P-55'],
  pm_steam_rail_transport: ['P-59'], centrifugal_machine_sugar: ['P-60'], pm_compression_ignition_tractors: ['P-61'],
  pm_rail_transport_building_logging_camp: ['T-11'], pm_rail_transport_building_oil_rig: ['T-11'], 'shipyard:pm_arc_welding_shipbuilding': ['T-22'],
};

/** V3 law (common/laws) -> our law ids "group.step" it stands for. A V3 option's disallowing_laws become `forbiddenBy` these; its unlocking_laws are
 *  forbiddenBy every other step of the law's group (laws.json steps; the bureaucracy and church_and_state groups are made with the law groups of step 2:
 *  unknown ids are ignored by core/research/gates.js lawForbidding). A V3 law not here (communal administration, country laws) is dropped.
 *  The worker-exploitation laws (law_regulatory_bodies, law_worker_protections) are both of our Working hours steps. */
export const LAW_MAP = {
  law_regulatory_bodies: ['working_hours.factory_acts', 'working_hours.wage_boards'], law_worker_protections: ['working_hours.factory_acts', 'working_hours.wage_boards'],
  law_hereditary_bureaucrats: ['bureaucracy.hereditary_bureaucrats'], law_crownland_diets: ['bureaucracy.hereditary_bureaucrats'],
  law_military_bureaucrats: ['bureaucracy.military_bureaucrats'], law_appointed_bureaucrats: ['bureaucracy.appointed_bureaucrats'],
  law_elected_bureaucrats: ['bureaucracy.elected_bureaucrats'],
  law_state_religion: ['church_and_state.state_religion'], law_freedom_of_conscience: ['church_and_state.freedom_of_conscience'],
  law_total_separation: ['church_and_state.total_separation'], law_state_atheism: ['church_and_state.state_atheism'],
};
/** the steps of the law groups LAW_MAP names, in law order (an unlocking_laws option is forbiddenBy the group's other steps) */
export const LAW_GROUPS = {
  bureaucracy: ['hereditary_bureaucrats', 'military_bureaucrats', 'appointed_bureaucrats', 'elected_bureaucrats'],
  church_and_state: ['state_religion', 'freedom_of_conscience', 'total_separation', 'state_atheism'],
};
/** options of a V3 group in OUR order, first = step 0 = the default (V3 lists the hereditary option first; our common case is the professional civil service) */
export const PM_ORDER = {
  pmg_government_administration_bureaucrat_professionalism: ['pm_professional_bureaucrats', 'pm_hereditary_bureaucrats', 'pm_military_bureaucrats'],
};

/** V3 options left out for a reason the generator cannot read from the files (it lists every other skip itself) */
export const SKIP_PM = {
  lectors_tobacco: 'its effect is political (radicals, loyalists, conversion), which the model does not carry: it would be free tobacco',
};

/** V3 profession -> ours (a staff unit is 1,000 workers) */
export const PROF = { laborers: 'hands', farmers: 'farmers', machinists: 'operatives', engineers: 'mechanics', clerks: 'bookkeepers', shopkeepers: 'merchants',
  bureaucrats: 'bureaucrats', clergymen: 'clergymen', officers: 'officers', academics: 'professionals', capitalists: 'proprietors', aristocrats: 'gentry', peasants: 'cottagers' };
export const PROF_ORDER = ['hands', 'farmers', 'cottagers', 'operatives', 'mechanics', 'bookkeepers', 'merchants', 'bureaucrats', 'clergymen', 'officers', 'professionals', 'proprietors', 'gentry'];

/** an old row id of ours kept for a V3 option the matcher (recipe, then name, then first of the ladder) cannot find: { old id: V3 production method } */
export const KEEP_ID = {
  'port.sailing_quays': 'pm_basic_port', 'construction.timber_and_brick': 'pm_wooden_buildings', 'construction.iron_framing': 'pm_iron_frame_buildings',
  'construction.steel_frame': 'pm_steel_frame_buildings', 'construction.arc_welded': 'pm_arc_welded_buildings',
};

/** an old id that is no row now and has a better target than the rank match: the parts of its alias (a technique, then steps) */
export const ALIAS = { 'farm.beet_rows_new': ['farm.open_fields', 'farm.secondary.sugar_beets'] };
