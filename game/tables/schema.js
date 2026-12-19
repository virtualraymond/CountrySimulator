// A very small schema language for the data tables, and the row validator that reads it.
// No DOM, no dependencies. Used by tables/check.js.
//
// A schema: { table, required, fields: { name: spec }, rowRules?: [(row, ctx) => string[]], tableRules?: [(ctx) => string[]] }
// A field spec: { type, required?, nullable?, ...type options }
//   'id'      non-empty string of [a-z0-9_.-] (the row id; must be unique, the checker sees to that)
//   'string'  any string (non-empty when required)
//   'number'  finite number, optional min / max
//   'int'     integer, optional min / max
//   'bool'    true / false
//   'enum'    one of `values`
//   'ref'     id of a row in `table` (a string or an array of table names: any of them); with `parts`, a string of such ids
//             joined by it (a building's method mix: 'a+b', core/pm.js canonical)
//   'refs'    array of such ids
//   'list'    array of objects, each checked against `of` (a map of field specs)
//   'object'  one object checked against `of`
//   'map'     object whose keys are ids in `keyTable` (or one of `keys`) and whose values match `value` (a spec)
//   'any'     anything (kept for text the game does not read yet)
// A missing field (undefined) fails only when required. null fails unless nullable.

export const ID_RE = /^[a-z0-9][a-z0-9_.-]*$/i;

const show = (v) => (typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v) ?? String(v));

/** Validate one value against a spec. `path` is the human label, `ctx.hasId(table, id)` resolves refs. */
export function checkValue(value, spec, path, ctx, out) {
  if (value === undefined) {
    if (spec.required) out.push(`${path}: is missing`);
    return;
  }
  if (value === null) {
    if (!spec.nullable && spec.required) out.push(`${path}: is empty (null) but is required`);
    return;
  }
  switch (spec.type) {
    case 'id':
      if (typeof value !== 'string' || !ID_RE.test(value)) out.push(`${path}: ${show(value)} is not a valid id (letters, digits, _ . -)`);
      break;
    case 'string':
      if (typeof value !== 'string') out.push(`${path}: should be text, got ${show(value)}`);
      else if (spec.required && !value.trim()) out.push(`${path}: is empty`);
      break;
    case 'number':
    case 'int':
      if (typeof value !== 'number' || !Number.isFinite(value)) { out.push(`${path}: should be a number, got ${show(value)}`); break; }
      if (spec.type === 'int' && !Number.isInteger(value)) out.push(`${path}: should be a whole number, got ${value}`);
      if (spec.min !== undefined && value < spec.min) out.push(`${path}: ${value} is below the minimum ${spec.min}`);
      if (spec.max !== undefined && value > spec.max) out.push(`${path}: ${value} is above the maximum ${spec.max}`);
      break;
    case 'bool':
      if (typeof value !== 'boolean') out.push(`${path}: should be true or false, got ${show(value)}`);
      break;
    case 'enum':
      if (!spec.values.includes(value)) out.push(`${path}: ${show(value)} is not one of ${spec.values.join(', ')}`);
      break;
    case 'ref':
      checkRef(value, spec, path, ctx, out);
      break;
    case 'refs':
      if (!Array.isArray(value)) { out.push(`${path}: should be a list of ids, got ${show(value)}`); break; }
      if (spec.required && spec.nonEmpty && value.length === 0) out.push(`${path}: the list is empty`);
      value.forEach((v, i) => checkRef(v, spec, `${path}[${i}]`, ctx, out));
      break;
    case 'list':
      if (!Array.isArray(value)) { out.push(`${path}: should be a list, got ${show(value)}`); break; }
      if (spec.nonEmpty && value.length === 0) out.push(`${path}: the list is empty`);
      value.forEach((item, i) => checkObject(item, spec.of, `${path}[${i}]`, ctx, out));
      break;
    case 'object':
      checkObject(value, spec.of, path, ctx, out);
      break;
    case 'map':
      if (typeof value !== 'object' || Array.isArray(value)) { out.push(`${path}: should be an object, got ${show(value)}`); break; }
      for (const [k, v] of Object.entries(value)) {
        if (spec.keys && !spec.keys.includes(k)) out.push(`${path}: key ${show(k)} is not one of ${spec.keys.join(', ')}`);
        if (spec.keyTable) checkRef(k, { table: spec.keyTable }, `${path} key`, ctx, out);
        if (spec.value) checkValue(v, spec.value, `${path}.${k}`, ctx, out);
      }
      break;
    case 'any':
      break;
    default:
      out.push(`${path}: schema error, unknown type ${show(spec.type)}`);
  }
}

function checkObject(obj, fields, path, ctx, out) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) { out.push(`${path}: should be an object, got ${show(obj)}`); return; }
  for (const [name, spec] of Object.entries(fields)) checkValue(obj[name], spec, `${path}.${name}`, ctx, out);
}

function checkRef(value, spec, path, ctx, out) {
  const tables = Array.isArray(spec.table) ? spec.table : [spec.table];
  if (typeof value !== 'string' || !value) { out.push(`${path}: should be an id from ${tables.join(' or ')}, got ${show(value)}`); return; }
  if (spec.parts && value.includes(spec.parts)) { for (const v of value.split(spec.parts)) checkRef(v, { table: spec.table }, path, ctx, out); return; }
  const loaded = tables.filter((t) => ctx.has(t));
  if (loaded.length === 0) return; // the target table is not loaded (partial check): nothing to resolve against
  if (!loaded.some((t) => ctx.hasId(t, value))) out.push(`${path}: ${show(value)} is not a ${tables.join(' or ')} id (dangling reference)`);
}

/** Validate every field of one row against a schema. */
export function checkRow(row, schema, label, ctx) {
  const out = [];
  checkObject(row, schema.fields, label, ctx, out);
  return out;
}
