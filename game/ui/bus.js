// UI event bus (P9 s.1). The tutorial and selfcheck read it; every screen emits its own events.
// Events: open {screen, tab}, overlay {id, good?, ref?}, select {type, id}, tip {explainId}, pin {explainId},
// crumb {length, last}, back {}, why {ref}, whyLink {ref}, command {kind, args}, preview {kind, id},
// order {id, kind, label, status: submitted | accepted | rejected, text, reason?} (ui/orders.js).
// Pure (no DOM): Node-testable.

export const BUS_EVENTS = Object.freeze(['open', 'overlay', 'select', 'tip', 'pin', 'crumb', 'back', 'why', 'whyLink', 'command', 'preview', 'order']);

export function createBus({ keep = 200 } = {}) {
  const subs = new Map();
  const log = [];
  return {
    /** on(type | '*', fn) -> off(). fn(payload, type). */
    on(type, fn) {
      if (!subs.has(type)) subs.set(type, new Set());
      subs.get(type).add(fn);
      return () => subs.get(type)?.delete(fn);
    },
    emit(type, payload = {}) {
      log.push({ type, payload, t: log.length });
      if (log.length > keep) log.shift();
      for (const fn of [...(subs.get(type) ?? []), ...(subs.get('*') ?? [])]) {
        try { fn(payload, type); } catch (e) { if (typeof console !== 'undefined') console.error(`bus ${type}:`, e); }
      }
    },
    /** recent(type?) -> logged events, oldest first. */
    recent: (type = null) => log.filter((e) => !type || e.type === type),
  };
}

export const bus = createBus();
