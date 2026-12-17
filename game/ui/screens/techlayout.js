// Tech tree layout (P9 U10; specs/P9-screens.md s.10). Pure: no DOM, no sim numbers (static table labels only, R1).
//
//   layoutTree(rows, opts) -> { nodes: [{ id, x, y, w, h, col, lane, strand }], edges: [{ from, to, points }],
//                               cols: [{ decade, x }], lanes: [{ id, y, h, strands: [{ name, y, h }] }], width, height }
//   rows = techs table rows in table order ({ id, branch, strand, decade, needs }).
//
// Columns = the 6 decades (techs.decade); lanes = branch P / T / S in that order; rows inside a lane = strand in
// first-appearance order of the table; nodes of one (lane, strand, decade) cell are stacked in table order.
// Edges = every id in `needs` (cross-lane allowed), orthogonal elbows: need's right side -> gutter before the tech's
// column -> tech's left side. A need in the same decade (allowed by the table) loops through the gutter right of
// the column and comes back to the tech's right side, so an edge never ends left of where it starts.
//
//   chainOf(rows, id) -> { back: Set, fwd: Set }   every need behind id and every tech that needs it (hover light)
//   edgeCurve(points) -> SVG path d (the screen draws edges as smooth bronze curves between the routed end points)

export const DECADES = Object.freeze([1836, 1846, 1856, 1866, 1876, 1888]);
export const LANES = Object.freeze(['P', 'T', 'S']);
export const LANE_NAMES = Object.freeze({ P: 'Production', T: 'Transport and money', S: 'Society' });

export const DEFAULTS = Object.freeze({ nodeW: 176, nodeH: 74, gutter: 64, gapY: 10, strandGap: 14, laneGap: 30, padX: 120, padY: 34 });

export function layoutTree(rows, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const decades = [...DECADES];
  for (const r of rows) if (!decades.includes(r.decade)) decades.push(r.decade);
  decades.sort((a, b) => a - b);
  const colOf = new Map(decades.map((d, i) => [d, i]));
  const lanes = [...LANES];
  for (const r of rows) if (!lanes.includes(r.branch)) lanes.push(r.branch);

  // strands per lane in first-appearance order; cells (lane|strand|decade) -> ids in table order
  const strands = new Map(lanes.map((l) => [l, []]));
  const cells = new Map();
  for (const r of rows) {
    const st = r.strand ?? '';
    const list = strands.get(r.branch);
    if (!list.includes(st)) list.push(st);
    const key = `${r.branch}|${st}|${r.decade}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(r.id);
  }

  const colW = o.nodeW + o.gutter;
  const cols = decades.map((d, i) => ({ decade: d, x: o.padX + i * colW }));
  const pos = new Map();
  const outLanes = [];
  let y = o.padY;
  for (const l of lanes) {
    const lane = { id: l, y, h: 0, strands: [] };
    for (const st of strands.get(l)) {
      let stack = 1;
      for (const d of decades) stack = Math.max(stack, cells.get(`${l}|${st}|${d}`)?.length ?? 0);
      const h = stack * o.nodeH + (stack - 1) * o.gapY;
      lane.strands.push({ name: st, y, h });
      for (const d of decades) {
        (cells.get(`${l}|${st}|${d}`) ?? []).forEach((id, k) => {
          pos.set(id, { id, x: cols[colOf.get(d)].x, y: y + k * (o.nodeH + o.gapY), w: o.nodeW, h: o.nodeH, col: colOf.get(d), lane: l, strand: st });
        });
      }
      y += h + o.strandGap;
    }
    lane.h = y - lane.y - o.strandGap;
    outLanes.push(lane);
    y += o.laneGap;
  }
  const nodes = rows.map((r) => pos.get(r.id));

  // edges: one per need; elbow x spread a little by the tech's row so parallel edges do not sit on one line
  const edges = [];
  for (const r of rows) {
    const b = pos.get(r.id);
    (r.needs ?? []).forEach((need, k) => {
      const a = pos.get(need);
      if (!a) return;                                      // unknown need: the table checker reports it
      const y1 = a.y + a.h / 2, y2 = b.y + b.h / 2 + (k - ((r.needs.length - 1) / 2)) * 6;
      let points;
      if (a.col < b.col) {
        const jitter = ((b.y / (o.nodeH + o.gapY)) % 5) * 6 - 12;
        const mx = b.x - o.gutter / 2 + jitter;
        points = [[a.x + a.w, y1], [mx, y1], [mx, y2], [b.x, y2]];
      } else {
        const mx = a.x + a.w + o.gutter / 2 - 8 + (k % 3) * 6;
        const x = a.x + a.w;
        points = [[x, y1], [mx, y1], [mx, y2], [b.x + b.w, y2]];
      }
      edges.push({ from: need, to: r.id, points });
    });
  }
  const width = o.padX + decades.length * colW;
  return { nodes, edges, cols, lanes: outLanes, width, height: y - o.laneGap + o.padY };
}

/** chainOf(rows, id) -> { back, fwd }: the whole `needs` chain behind id and every tech that (indirectly) needs it. */
export function chainOf(rows, id) {
  const needs = new Map(rows.map((r) => [r.id, r.needs ?? []]));
  const users = new Map(rows.map((r) => [r.id, []]));
  for (const r of rows) for (const n of r.needs ?? []) users.get(n)?.push(r.id);
  const walk = (start, next) => {
    const seen = new Set(), todo = [...(next.get(start) ?? [])];
    while (todo.length) { const x = todo.pop(); if (seen.has(x)) continue; seen.add(x); todo.push(...(next.get(x) ?? [])); }
    return seen;
  };
  return { back: walk(id, needs), fwd: walk(id, users) };
}

/**
 * techStates({ rows, simIds, tech, me, studying, queue, year }) -> Map id -> { state, queued, ahead, rivals: [n] }
 *   state: 'known' (tech = 1) | 'studying' (studying[me]) | 'available' (all needs known) | 'locked' | 'none' (no NT data)
 *   queued: 1-based place in the queue (0 = not queued); ahead: studying before its decade (year < decade)
 *   tech = the NT snapshot array (nation × simIds), simIds = ready.static.ids.techs (the sim's tech order).
 */
export function techStates({ rows, simIds = [], tech = null, me = 0, studying = -1, queue = [], year = null }) {
  const nT = simIds.length, at = new Map(simIds.map((id, i) => [id, i]));
  const nN = tech && nT ? Math.floor(tech.length / nT) : 0;
  const known = (id, n = me) => { const i = at.get(id); return i != null && tech && nT ? tech[n * nT + i] === 1 : false; };
  const studyId = studying >= 0 ? simIds[studying] ?? null : null;
  const out = new Map();
  for (const r of rows) {
    const rivals = [];
    for (let n = 0; n < nN; n++) if (n !== me && known(r.id, n)) rivals.push(n);
    let state;
    if (!tech || !at.has(r.id)) state = 'none';
    else if (known(r.id)) state = 'known';
    else if (r.id === studyId) state = 'studying';
    else if ((r.needs ?? []).every((x) => known(x))) state = 'available';
    else state = 'locked';
    const q = state === 'known' ? 0 : queue.indexOf(r.id) + 1;
    const ahead = state === 'studying' && year != null && year < r.decade;
    out.set(r.id, { state, queued: q, ahead, rivals });
  }
  return out;
}

/**
 * edgeCurve(points) -> SVG path `d`: a smooth cubic bezier between an edge's first and last point (the drawn line;
 * the orthogonal `points` stay the layout's routing record). A same-decade edge (ends on the tech's right side) bows
 * out to the right and comes back.
 */
export function edgeCurve(points) {
  const [x1, y1] = points[0], [x2, y2] = points[points.length - 1];
  const f = (v) => Math.round(v * 10) / 10;
  if (x2 > x1 + 4) {
    const dx = Math.max(24, (x2 - x1) * 0.5);
    return `M${f(x1)} ${f(y1)}C${f(x1 + dx)} ${f(y1)} ${f(x2 - dx)} ${f(y2)} ${f(x2)} ${f(y2)}`;
  }
  const bow = 30 + Math.abs(y2 - y1) * 0.18;
  return `M${f(x1)} ${f(y1)}C${f(x1 + bow)} ${f(y1)} ${f(x2 + bow)} ${f(y2)} ${f(x2)} ${f(y2)}`;
}

/** overlaps(nodes) -> pairs of node ids whose boxes intersect (the acceptance test wants none). */
export function overlaps(nodes) {
  const out = [];
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    const a = nodes[i], b = nodes[j];
    if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) out.push([a.id, b.id]);
  }
  return out;
}
