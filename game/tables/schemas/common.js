// Shared field specs for the table schemas.
export const GOODLIKE = ['goods', 'services'];           // anything a method can use or make
export const id = { type: 'id', required: true };
export const name = { type: 'string', required: true };
export const text = { type: 'string' };                  // free text the game shows or the build reads later
export const source = { type: 'string' };                // "file.md:line" written by tools/md2json.js
export const qtyList = (table = GOODLIKE) => ({
  type: 'list',
  of: { good: { type: 'ref', table, required: true }, qty: { type: 'number', min: 0, required: true } },
});
export const staffList = {
  type: 'list',
  of: { profession: { type: 'ref', table: 'professions', required: true }, qty: { type: 'number', min: 0, required: true } },
};
export const DECADES = [1836, 1846, 1856, 1866, 1876, 1888];
