import { MAPS as referenceMaps } from '../../ui/session.js';

// Keep the reference campaigns in their original order and share Earth's terrain.
export const MAPS = Object.freeze([
  ...referenceMaps,
  { id: 'americas', name: 'Americas 1836', tables: 'data/tables/', map: 'data/americas/' },
]);
if (MAPS.map(m => m.id).join(',') !== 'earth1836,aurelith,americas')
  throw Error('Expected Earth 1836, Aurelith and Americas 1836 in campaign order');
