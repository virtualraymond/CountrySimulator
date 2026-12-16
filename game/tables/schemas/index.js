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
import overseas_regions from './overseas_regions.js';
import events from './events.js';
import archetypes from './archetypes.js';
import difficulty from './difficulty.js';

export const SCHEMAS = Object.freeze({
  goods, services, buildings, methods, professions, needs, techs, laws, interest_groups,
  states, nations, legs, overseas_regions, events, archetypes, difficulty,
});
export const CONTENT_TABLES = ['goods', 'services', 'buildings', 'methods', 'professions', 'needs', 'techs', 'laws',
  'interest_groups', 'overseas_regions', 'events', 'archetypes', 'difficulty'];
export const MAP_TABLES = ['nations', 'states', 'legs'];
