// Power Bloc principle lines for the explain tooltips (core/politics/principles.js; consts.js PRINCIPLES): one information line per held group that changes the
// number, e.g. "Trade League principle: Food standardization +10%". Read-only.

import { fxLines, principleLine } from '../../core/politics/principles.js';
import { info } from './lines.js';

/** blocInfo(w, n, keys) -> information lines for nation n's active bloc principles that carry any of the effect keys. */
export const blocInfo = (w, n, keys) => keys.flatMap((key) => fxLines(w, n, key).map((l) => info(`bloc:${key}:${l.group}`, principleLine(l, key), 'crown', l.value, { unit: 'pct' })));
