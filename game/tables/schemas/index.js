// Every table schema, in load order. Names are the JSON file names (data/tables/<name>.json).
import goods from './goods.js';
import services from './services.js';
import buildings from './buildings.js';
import methods from './methods.js';
import professions from './professions.js';
import needs from './needs.js';
import techs from './techs.js';
import laws from './laws.js';
import interest_groups from './interest_groups.js';
import states from './states.js';
import nations from './nations.js';
import legs from './legs.js';
import sea_zones from './sea_zones.js';
import sea_legs from './sea_legs.js';
import rivers from './rivers.js';
import seedBuildings from './seedBuildings.js';
import seedMoney from './seedMoney.js';
import { startBuildings, startHouseholds, startMarkets, startNations, startFlows, startLots, startOverseas, startMeta, startStates, startSites } from './start.js';
import overseas_regions from './overseas_regions.js';
import events from './events.js';
import archetypes from './archetypes.js';
import difficulty from './difficulty.js';

export const SCHEMAS = Object.freeze({
  goods, services, buildings, methods, professions, needs, techs, laws, interest_groups,
  states, nations, legs, overseas_regions, events, archetypes, difficulty,
  sea_zones, sea_legs, rivers, seedBuildings, seedMoney,                      // P8-map (specs/P8-map-start.md s.4)
  startBuildings, startHouseholds, startMarkets, startNations, startFlows, startLots, startOverseas, startMeta, // P8-start (s.6.4)
  startStates, startSites, // P10 s.8.1; construction sites under way (tools/start-settle.mjs)
});
export const CONTENT_TABLES = ['goods', 'services', 'buildings', 'methods', 'professions', 'needs', 'techs', 'laws',
  'interest_groups', 'overseas_regions', 'events', 'archetypes', 'difficulty'];
export const MAP_TABLES = ['nations', 'states', 'legs', 'sea_zones', 'sea_legs', 'rivers', 'seedBuildings', 'seedMoney'];
// P8-start: written by tools/warmup.js (not by md2json), so not in MAP_TABLES
// P10 (specs/P10-employment.md s.11.3 step 6): the P10 warm-up writes startStates too
export const START_TABLES = ['startBuildings', 'startHouseholds', 'startMarkets', 'startNations', 'startFlows', 'startLots', 'startOverseas', 'startMeta', 'startStates', 'startSites'];
