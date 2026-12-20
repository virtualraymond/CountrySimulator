// UI store (P9 s.1): the latest worker snapshot plus what came once (ready.static) or only on change (month,
// lists). Screens read from here; they never compute a sim number (R2). Pure (no DOM): Node-testable.
//
//   const store = createStore()
//   store.ready(msg)            on READY: static, me, month, first snapshot
//   store.snapshot(msg)         on SNAPSHOT: arrays; keeps the last month / lists until new ones come
//   store.get(field, i?)        array value (undefined when the field is absent: R8) or the whole array
//   store.at(field, axis, ...)  index helper: at('price', 'C', s, g)
//   store.subscribe(fn)         fn(snap, store) after each snapshot; returns unsubscribe
//   store.static, store.me, store.snap, store.month, store.lists, store.week, store.date

export function createStore() {
  const subs = new Set();
  const st = {
    static: null, me: 0, snap: null, month: null, lists: {}, week: null, date: null, dims: null, ready: null,
    nServices: 0,
  };

  function take(snap) {
    st.snap = snap;
    st.week = snap.week;
    st.date = snap.date;
    if (snap.month) st.month = snap.month;
    if (snap.lists) st.lists = { ...st.lists, ...snap.lists };
  }

  const api = {
    get static() { return st.static; },
    get me() { return st.me; },
    get snap() { return st.snap; },
    get month() { return st.month; },
    get lists() { return st.lists; },
    get week() { return st.week; },
    get date() { return st.date; },
    get dims() { return st.dims; },
    get readyMsg() { return st.ready; },

    ready(msg) {
      st.ready = msg;
      st.static = msg.static ?? null;
      st.me = msg.me ?? 0;
      st.dims = msg.dims;
      st.nServices = msg.static?.ids?.services?.length ?? 0;
      st.lists = {};
      take(msg.full);
      if (msg.month) st.month = msg.month;
      for (const fn of subs) fn(st.snap, api);
    },

    // A calendar tick should not notify every economic screen or replay
    // alerts. The shell draws only the clock until the next settlement.
    day(msg) {
      if (!st.snap || st.week !== msg.week) return;
      st.date = { ...st.date, dayOfWeek: msg.dayOfWeek };
      st.snap.date = st.date;
      st.snap.institutionSizes = msg.sizes;
    },

    snapshot(msg) {
      take(msg);
      for (const fn of subs) fn(st.snap, api);
    },

    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },

    /** get(field) -> the array (or undefined); get(field, i) -> one value (undefined when absent). */
    get(field, i = null) {
      const a = st.snap?.arrays?.[field];
      if (a === undefined) return undefined;
      return i == null ? a : a[i];
    },

    /** index(axis, ...k) -> flat index on an axis (C: s,g; SV: s,k; NG: n,g; SP: s,p; NT: n,t; ...). */
    index(axis, a, b = 0) {
      const d = st.dims, ids = st.static?.ids ?? {};
      const width = { C: d.nGoods, SV: st.nServices, NG: d.nGoods, SP: ids.professions?.length ?? 0, NT: ids.techs?.length ?? 0,
        NI: ids.interests?.length ?? 0, NL: ids.lawGroups?.length ?? 0, NN: d.nNations }[axis];
      return width == null ? a : a * width + b;
    },

    at(field, axis, a, b = 0) { return api.get(field, api.index(axis, a, b)); },

    /** id helpers from ready.static. */
    id(kind, i) { return st.static?.ids?.[kind]?.[i]; },
    idx(kind, id) { return st.static?.ids?.[kind]?.indexOf(id) ?? -1; },
  };
  return api;
}
