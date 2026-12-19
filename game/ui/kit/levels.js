// levelsAt(A, b, i) -> the whole levels of building record `b` (index i of the snapshot arrays A).
// One place for the rule: core's `levels` counts whole levels built (at least 1) and the snapshot sends it as bLevels;
// a family plot has no levels, only `built` (the snapshot sends bLevels 0 for plots), so it reads bBuilt.
export const levelsAt = (A, b, i) => (b && (b.plot || b.type === 'plots')) ? (A?.bBuilt?.[i] ?? 0) : (A?.bLevels?.[i] ?? A?.bBuilt?.[i] ?? 0);
