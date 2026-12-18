// Testing aid (Raymond, 17 Dec 2026): every state gets LEVELS of every land slot and every deposit, in memory only,
// so the map is not a factor in a long run. Returns a changed copy of the loaded tables (they are frozen); use it for createSim. Data files are not changed.
export function richMap(tables, LEVELS = 200) {
  const rows = tables.states.rows, kinds = new Map();
  for (const r of rows) for (const d of r.deposits ?? []) {
    const k = kinds.get(d.good) ?? { kind: d.kind, per: [] };
    if (d.total > 0 && d.reserve > 0) k.per.push(d.reserve / d.total);
    kinds.set(d.good, k);
  }
  const out = rows.map((r0) => {
    const r = { ...r0, slots: { ...r0.slots } };
    for (const k of Object.keys(r.slots)) r.slots[k] = Math.max(r.slots[k], LEVELS);
    const deps = (r.deposits ?? []).map((d) => ({ ...d }));
    for (const [good, k] of kinds) {
      const per = k.per.length ? k.per.sort((a, b) => a - b)[k.per.length >> 1] : undefined;
      let d = deps.find((x) => x.good === good);
      if (!d) { d = { good, known: 0, total: 0, kind: k.kind }; deps.push(d); }
      d.known = Math.max(d.known ?? 0, LEVELS); d.total = Math.max(d.total ?? 0, LEVELS);
      if (per !== undefined) d.reserve = Math.max(d.reserve ?? 0, per * LEVELS);
    }
    r.deposits = deps;
    return r;
  });
  return { ...tables, states: { ...tables.states, rows: out } };
}

// Testing aid: every method of the raw producers makes k times its output (a changed copy; data files are not changed).
export const RAW = ['coalmine', 'ironmine', 'coppermine', 'sulfurpit', 'timbercamp', 'farm', 'potfarm', 'fishery', 'stock'];
export function boostRaw(tables, k) {
  const rows = tables.methods.rows.map((m) => (RAW.includes(String(m.id).split('.')[0])
    ? { ...m, outputs: (m.outputs ?? []).map((o) => ({ ...o, qty: o.qty * k })) } : m));
  return { ...tables, methods: { ...tables.methods, rows } };
}
