// Module imported by the page, by a module worker and by dynamic import().
import { inner } from './mod2.js';
export const MOD_ID = 'mod-ok';
export function add(a, b) { return a + b + inner(); }
