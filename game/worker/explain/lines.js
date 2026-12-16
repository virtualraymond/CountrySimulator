// Explain helpers shared by the area modules (no imports: keeps worker/explain/index.js free of import cycles).
// Line and entry shape: worker/explain/index.js.

/** line(key, label, icon, signed, extra) -> a ledger line from a signed amount. */
export const line = (key, label, icon, signed, extra = {}) =>
  ({ key, label, icon, value: Math.abs(signed), sign: signed > 0 ? 1 : signed < 0 ? -1 : 0, ...extra });

/** info(key, label, icon, value, extra) -> an information line (sign 0; entries with sum: false). */
export const info = (key, label, icon, value, extra = {}) => ({ key, label, icon, value, sign: 0, ...extra });

/**
 * ledger(value, parts, residual) -> lines with the named residual last, so Σ sign × value === value
 * (up to the last float bit). parts: lines from line(); residual: { key, label, icon, labelNeg?, link? }.
 */
export function ledger(value, parts, residual) {
  let sum = 0;
  for (const p of parts) sum += p.sign * p.value;
  const r = value - sum;
  const label = r < 0 && residual.labelNeg ? residual.labelNeg : residual.label;
  const { labelNeg, ...rest } = residual;
  return [...parts, line(rest.key, label, rest.icon, r, rest.link ? { link: rest.link } : {})];
}

/** sumLines(lines) -> Σ sign × value (tests, T2). */
export const sumLines = (lines) => lines.reduce((a, l) => a + l.sign * l.value, 0);

/** idx(tables, table, x) -> row index from an id or a whole number; throws when unknown. */
export function idx(tables, table, x) {
  if (x != null && /^\d+$/.test(String(x))) return Number(x);
  const i = tables[table]?.index?.get(x);
  if (i == null) throw new Error(`explain: unknown ${table} id "${x}"`);
  return i;
}

/** buildingIdx(world, args) -> building index from 'b' (index) or the building id (which may contain ':'). */
export function buildingIdx(world, args) {
  const raw = args.join(':');
  if (/^\d+$/.test(raw)) return Number(raw);
  const i = world.buildings.findIndex((b) => b.id === raw);
  if (i < 0) throw new Error(`explain: unknown building "${raw}"`);
  return i;
}

