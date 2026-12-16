// Explain entries (P9 U1; specs/P9-screens.md s.5). Read-only on the world; numbers from world fields and exported
// core helpers only (P9 R2). Each area module registers its kinds; later phases add worker/explain/<phase>.js and
// register their reserved ids (s.5.2 last row) the same way.
//
// Entry shape (s.5.1):
//   { id, title, icon, unit: 'money'|'pct'|'qty'|'ratio'|'weeks'|'word', value,
//     lines: [{ key, label, icon, value, sign: +1|-1|0, link? }], sum: true|false,
//     spark?: { field, axis, index }, links: [explainId] (<= 3), hint?, bandBar?: { lo, hi, floor, ceil, at } }
// sum: true  -> ledger lines: Σ sign × value === value, the LAST line is the named residual (never hidden).
// sum: false -> information lines (a ratio, a rule); the kit shows them without a total line.
// pending: true -> the id is reserved for a phase not built yet (the kit shows "not yet").

import * as prices from './prices.js';
import * as trade from './trade.js';
import * as production from './production.js';
import * as money from './money.js';
import * as peopleX from './people.js';      // P4 (p9-explain, wave 2)
import * as budgetX from './budget.js';      // P5-budget + the P7 cash band
import * as politicsX from './politics.js';  // P5-politics
import * as progressX from './progress.js';  // P6
import * as answersX from './answers.js';    // Phase 10: 'answer' (P5) and 'gap' (P6), the last reserved ids
import * as staffX from './staff.js';        // P10: building staff and pay, family plots, type returns
import './watch.js';                         // registerWatch contributors of P4-P7 (Why? trail)
export { line, info, ledger, sumLines, idx, buildingIdx } from './lines.js';

const KINDS = new Map();

/** registerExplain(kind, fn): fn(env, args: string[], id) -> entry. env = { sim, hist, me }. */
export function registerExplain(kind, fn) {
  if (KINDS.has(kind)) throw new Error(`explain kind "${kind}" registered twice`);
  KINDS.set(kind, fn);
}

export const explainKinds = () => [...KINDS.keys()];

/** parseId('price:t5_a1:grain') -> { kind: 'price', args: ['t5_a1', 'grain'] }. Building ids keep their own ':'. */
export function parseId(id) {
  const s = String(id ?? '');
  const k = s.indexOf(':');
  if (k < 0) return { kind: s, args: [] };
  return { kind: s.slice(0, k), args: s.slice(k + 1).split(':') };
}

/** explain(env, id) -> entry (throws on an unknown kind or bad args; the host turns that into an error reply). */
export function explain(env, id) {
  const { kind, args } = parseId(id);
  const fn = KINDS.get(kind);
  if (!fn) throw new Error(`explain: unknown entry kind "${kind}" (known: ${explainKinds().join(', ')})`);
  const e = fn(env, args, String(id));
  e.id ??= String(id);
  e.links = (e.links ?? []).filter(Boolean).slice(0, 3);
  return e;
}

/** reserved(kind, phase, title, icon) -> registers a "not yet" entry for an id a later phase owns (s.5.2). */
function reserved(kind, phase, title, icon) {
  registerExplain(kind, (env, args, id) => ({ id, title, icon, unit: 'word', value: null, lines: [], sum: false,
    pending: true, phase, hint: `Not yet: ${phase} fills this entry.` }));
}

// Area modules: each exports EXPLAIN = { kind: fn } (and PREVIEWS where it has them).
for (const mod of [prices, trade, production, money, peopleX, budgetX, politicsX, progressX, answersX, staffX]) for (const [k, fn] of Object.entries(mod.EXPLAIN)) registerExplain(k, fn);

/** PREVIEWS: kind -> fn(env, args) -> { title, icon, lines, hint } (s.5.3 first-order lines). */
export const PREVIEWS = Object.freeze({ ...(money.PREVIEWS ?? {}), ...(trade.PREVIEWS ?? {}) });

// Reserved ids (s.5.2 last row): all filled since Phase 10 ('answer' and 'gap' in answers.js). reserved() stays for
// ids a later phase adds.
void reserved;
