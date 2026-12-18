// Which reason records the Why? trail can walk back to a cause (docs/ledger/design/ui.md Why? trail). Pure, no imports:
// the log screen and worker/why.js ask the same predicate, so the button and the trail cannot disagree.

/** Decisions end the walk: the named factors they were taken on are the answer. */
const DECISION = new Set(['invest.build', 'invest.hold', 'trade.route', 'trade.blocked', 'crisis.card']);
const DECISION_KINDS = new Set(['central', 'bond', 'ai', 'law', 'politics']);
export function isDecisionRec(rec) {
  if (!rec) return false;
  return DECISION_KINDS.has(rec.kind) || DECISION.has(`${rec.kind}.${rec.act}`);
}

/** Record kinds whose actor or target is a building instance (finance covers and reserves, produce cuts and shortages, decay, closures). */
const BUILDING_KINDS = new Set(['finance', 'produce', 'decay', 'default']);

/** buildingIdOf(rec) -> the building instance id a record is about, or null. */
export function buildingIdOf(rec) {
  if (!rec || !BUILDING_KINDS.has(rec.kind)) return null;
  if (rec.actor?.type === 'building' && rec.actor.id != null) return String(rec.actor.id);
  if (rec.target?.type === 'building' && rec.target.id != null) return String(rec.target.id);
  return null;
}

/** walksBack(rec) -> true when the trail can go from this record to a cause (a building, a price, a fed share, a bank); false for a leaf. */
export function walksBack(rec) {
  if (!rec) return false;
  if (isDecisionRec(rec)) return Array.isArray(rec.because) && rec.because.some((b) => b && b.factor != null);
  if (buildingIdOf(rec) != null) return true;
  const a = rec.actor, t = rec.target;
  if ((rec.kind === 'ration' || rec.kind === 'price') && a?.type === 'state' && (t?.type === 'good' || t?.type === 'service')) return true;
  if (rec.kind === 'pop' && a?.type === 'state') return true;
  if (rec.kind === 'bank' && (a?.type === 'nation' || a?.type === 'bank')) return true;
  return false;
}
