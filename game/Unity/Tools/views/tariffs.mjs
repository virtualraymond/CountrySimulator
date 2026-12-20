// Freight starts by expiring temporary restrictions. Pass only what expiration
// and closure rebuilding read. Retain the original in-world records for survivors.
export function tariffInputs({ world }) {
  return { week: world.week, overrides: (world.trade?.overrides ?? []).map(
    ({ kind, nation, good, leg, until }) => ({ kind, nation, good, leg, until })) };
}

export function applyTariffs(ctx, result) {
  const w = ctx.world;
  for (const alert of result.alerts) ctx.alert(alert);
  if (!result.drop.length) return;
  const drop = new Set(result.drop);
  w.trade.overrides = w.trade.overrides.filter((_, i) => !drop.has(i));
  if (result.closed && w.legs?.closed) {
    const closed = w.legs.closed;
    closed.fill(0);
    for (const i of result.closed) if (i < closed.length) closed[i] = 1;
  }
}
