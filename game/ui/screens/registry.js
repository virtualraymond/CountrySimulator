// Building Registry (full screen; UI rework step 3, docs/ledger/UI-REWORK.md s.3). Every site in the nation in one flat table
// (every column sorts, rows unfold to the process line, ticked rows take the bulk actions) or grouped by type. Opened from the
// Buildings panel's footer. The controller is shared with that panel: ui/screens/blist.js.
import { createList } from './blist.js';

export const id = 'registry';
const list = createList('registry');
export const mount = list.mount, update = list.update, unmount = list.unmount, captureVisit = list.captureVisit, restoreVisit = list.restoreVisit;
