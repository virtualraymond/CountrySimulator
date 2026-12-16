// Debug panels (thin). Phase 1: one state at a time - prices, stocks, services, buildings, reason records.
// Phase 2: legs (use against capacity per mode, ports), trade routes (from -> to arrows, flow, margin) and freight
// prices (haulage, railfreight, shipping in every state) - all states, since trade crosses them.
// Reads only worker snapshots (no core imports, no DOM in core). Owner rule: every colour is paired with an
// icon, arrow or sign; no keyboard shortcuts are added.

const GOOD_ICON = {
  grain: '🌾', cotton: '☁', cloth: '🧵', iron: '⛓', coal: '⚫', wood: '🪵', fish: '🐟', meat: '🥩',
  haulage: '🐴', railfreight: '🚂', shipping: '⛵',
};
const BUILDING_ICON = { farm: '🚜', plantation: '🌱', mill: '🏭', ironworks: '🔥', wagons: '🐴', railway: '🚂' };
const REASON_ICON = { price: '💲', ration: '⚖', produce: '⚙', decay: '🧱', finance: '💰', service: '🛎', trade: '🔀', freight: '🚚', overseas: '🌊' };
BUILDING_ICON.port = '⚓';
const MODE_ICON = { road: '🐴', river: '🛶', canal: '〰', rail: '🚂', coast: '⚓', sea: '⛵' };
const FREIGHT = ['haulage', 'railfreight', 'shipping'];
const iconOf = (map, id) => map[id] ?? '📦';
const n2 = (x) => (Number.isFinite(x) ? x.toLocaleString('en-GB', { maximumFractionDigits: 2 }) : '—');
const pct = (x) => (Number.isFinite(x) ? `${(x * 100).toFixed(0)}%` : '—');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Price move vs last week: arrow + sign + colour class (never colour alone). */
function move(p, last) {
  if (!(last > 0)) return '<span class="flat">▶ 0%</span>';
  const d = p / last - 1;
  if (Math.abs(d) < 0.0005) return '<span class="flat">▶ 0%</span>';
  return d > 0
    ? `<span class="up">▲ +${(d * 100).toFixed(1)}%</span>`
    : `<span class="down">▼ ${(d * 100).toFixed(1)}%</span>`;
}
/** Price band: ⬆ ceiling (shortage, rationing possible) / ⬇ floor (glut) / · normal. */
function band(b) {
  if (b > 0) return '<span class="bad">⬆ ceiling</span>';
  if (b < 0) return '<span class="glut">⬇ floor (glut)</span>';
  return '<span class="flat">· in band</span>';
}
function fillMark(f) {
  if (!(f < 0.999)) return `<span class="good">✔ ${pct(f)}</span>`;
  return f < 0.8 ? `<span class="bad">✖ ${pct(f)}</span>` : `<span class="warn">⚠ ${pct(f)}</span>`;
}

const table = (head, rows) => `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead>` +
  `<tbody>${rows.join('') || `<tr><td colspan="${head.length}" class="flat">· none</td></tr>`}</tbody></table>`;

/** createPanels(root, ready): returns { show(snap), add(reasons) }. ready = the worker's READY message. */
export function createPanels(root, ready) {
  const d = ready.dims, ids = ready.ids;
  const nG = d.nGoods, services = ids.services ?? [], nK = services.length;
  const svcGood = new Set(services);
  const buildings = ready.buildings ?? [];
  const bState = new Map(buildings.map((b) => [b.id, b.state]));
  const log = [];                 // { week, rec } recent reason records (all states), newest last
  const LOG_MAX = 400;
  let last = ready.full, s = 0;

  root.innerHTML = `
    <div class="controls"><label class="label" for="p1-state">🗺 State</label><select id="p1-state">${
      ids.states.map((id, i) => `<option value="${i}">${esc(id)} (${esc(ids.nations[ready.stateNation?.[i]] ?? '?')})</option>`).join('')
    }</select><span class="note" id="p1-summary"></span></div>
    <div class="panel"><h2>💲 Prices and markets</h2><div id="p1-prices"></div></div>
    <div class="panel"><h2>📦 Stocks</h2><div id="p1-stocks"></div></div>
    <div class="panel"><h2>🛎 Services (never stored)</h2><div id="p1-services"></div></div>
    <div class="panel"><h2>🏭 Buildings</h2><div id="p1-buildings"></div></div>
    <div class="panel"><h2>❓ Reason records (this state, newest first)</h2><div id="p1-reasons"></div></div>
    <div class="panel"><h2>🚚 Freight prices (all states)</h2><div id="p2-freight"></div></div>
    <div class="panel"><h2>🛤 Legs and ports (use against capacity this week)</h2><div id="p2-legs"></div></div>
    <div class="panel"><h2>🔀 Trade routes (all nations; ★ = touches this state)</h2><div id="p2-routes"></div><div class="note" id="p2-nations"></div></div>`;
  const $ = (id) => root.querySelector(`#${id}`);
  $('p1-state').onchange = (e) => { s = Number(e.target.value); render(); renderTrade(); };

  function render() {
    const a = last.arrays;
    if (!a.price) return;
    const goodRows = [], stockRows = [];
    for (let g = 0; g < nG; g++) {
      const id = ids.goods[g];
      if (svcGood.has(id)) continue;
      const i = s * nG + g, base = ready.goodsBase?.[g] ?? 1;
      const ic = `${iconOf(GOOD_ICON, id)} ${esc(id)}`;
      goodRows.push(`<tr><td>${ic}</td><td>${n2(a.price[i])}</td><td>${n2(a.price[i] / base)}×</td><td>${move(a.price[i], a.lastPrice[i])}</td>` +
        `<td>${band(a.band[i])}</td><td>⬇ ${n2(a.supply[i])}</td><td>⬆ ${n2(a.demand[i])}</td><td>${fillMark(a.fill[i])}</td></tr>`);
      if (a.stock[i] > 0 || a.spoiled[i] > 0 || a.made[i] > 0) {
        stockRows.push(`<tr><td>${ic}</td><td>📦 ${n2(a.stock[i])}</td><td>👑 ${n2(a.store[i])}</td>` +
          `<td>⚙ +${n2(a.made[i])}</td><td>${a.spoiled[i] > 0 ? `<span class="warn">🥀 −${n2(a.spoiled[i])}</span>` : '· 0'}</td></tr>`);
      }
    }
    $('p1-prices').innerHTML = table(['Good', 'Price', '× base', 'Move', 'Band', 'Sell', 'Buy', 'Fill'], goodRows);
    $('p1-stocks').innerHTML = table(['Good', 'Stock (all owners)', 'Crown stores', 'Made this week', 'Spoiled this week'], stockRows);

    const svcRows = [];
    for (let k = 0; k < nK; k++) {
      const i = s * nK + k, base = a.sBase[i] || 1;
      svcRows.push(`<tr><td>${iconOf(GOOD_ICON, services[k])} ${esc(services[k])}</td><td>${n2(a.sPrice[i])}</td><td>${n2(a.sPrice[i] / base)}×</td>` +
        `<td>${move(a.sPrice[i], a.sLastPrice[i])}</td><td>${band(a.sBand[i])}</td><td>⬇ ${n2(a.sSupply[i])}</td><td>⬆ ${n2(a.sDemand[i])}</td><td>${fillMark(a.sFill[i])}</td></tr>`);
    }
    $('p1-services').innerHTML = table(['Service', 'Price', '× base', 'Move', 'Band', 'Offered', 'Wanted', 'Fill'], svcRows);

    const bRows = [];
    buildings.forEach((b, j) => {
      if (b.state !== s) return;
      const run = a.bRun[j], cap = a.bCap[j], built = a.bBuilt[j];
      const runMark = run >= 0.999 ? `<span class="good">▶ ${pct(run)}</span>` : run <= 0.001 ? `<span class="bad">⏸ idle</span>` : `<span class="warn">◐ ${pct(run)}</span>`;
      const capMark = cap < built - 1e-9 ? `<span class="warn">🧱 ▼ ${n2(cap)} / ${n2(built)}</span>` : `✔ ${n2(cap)}`;
      const profit = a.bProfit[j];
      const pMark = profit >= 0 ? `<span class="good">＋ ${n2(profit)}</span>` : `<span class="bad">− ${n2(-profit)}</span>`;
      bRows.push(`<tr><td>${iconOf(BUILDING_ICON, b.type)} ${esc(b.id)}</td><td>${capMark}</td><td>${runMark}</td><td>⚙ ${n2(a.bMade[j])}</td>` +
        `<td>💲 ${n2(a.bSold[j])}</td><td>📦 ${n2(a.bHeld[j])}</td><td>${pMark}</td><td>💰 ${n2(a.bCash[j])}</td><td>${a.bShort[j] ? '<span class="warn">⚠ inputs short</span>' : '✔'}</td></tr>`);
    });
    $('p1-buildings').innerHTML = table(['Building', 'Capacity', 'Running', 'Made', 'Sold', 'Held', 'Profit (week)', 'Cash', 'Inputs'], bRows);

    const sid = ids.states[s];
    const mine = [];
    for (let k = log.length - 1; k >= 0 && mine.length < 40; k--) {
      const r = log[k], act = r.actor ?? {};
      const here = (act.type === 'state' && act.id === sid) || (act.type === 'building' && bState.get(act.id) === s)
        || r.state === sid;
      if (!here) continue;
      const why = (r.because ?? []).map((b) => `${esc(b.factor)} ${n2(b.value)}`).join(' · ');
      const tgt = r.target ? `${esc(r.target.type)} ${esc(r.target.id)}` : '';
      mine.push(`<tr><td>📅 ${r.week}</td><td>${REASON_ICON[r.kind] ?? '❓'} ${esc(r.kind)}</td><td>${esc(act.type ?? '')} ${esc(act.id ?? '')}</td>` +
        `<td>${esc(r.act ?? '')}</td><td>${tgt}</td><td>${n2(r.amount)}</td><td class="note">${why}</td></tr>`);
    }
    $('p1-reasons').innerHTML = table(['Week', 'Kind', 'Who', 'Act', 'On', 'Amount', 'Because'], mine);

    const nat = ready.stateNation?.[s];
    $('p1-summary').textContent = nat === undefined ? '' :
      `👪 household cash ${n2(a.hhCash[s])} · 🎩 owners ${n2(a.ownersCash[nat])} · 👑 treasury ${n2(a.treasury[nat])}`;
  }

  const placeName = (x) => (x < 0 ? `🌊 ${esc(ready.regions?.[-1 - x] ?? `region ${-1 - x}`)}` : `🗺 ${esc(ids.states[x] ?? x)}`);
  /** Use of a capacity: ✔ room (green) / ⚠ over 80% (amber) / ✖ full, overflow (red) - icon and text, never colour alone. */
  function useMark(used, cap, full) {
    if (cap === null || cap === Infinity) return `<span class="flat">∞ ${n2(used)}</span>`;
    if (full) return `<span class="bad">✖ full ${n2(used)} / ${n2(cap)}</span>`;
    const r = cap > 0 ? used / cap : 0;
    return r > 0.8 ? `<span class="warn">⚠ ${n2(used)} / ${n2(cap)}</span>` : `<span class="good">✔ ${n2(used)} / ${n2(cap)}</span>`;
  }
  function renderTrade() {
    const a = last.arrays, T = last.trade;
    // freight prices: one row per state, the three carriers with price, × base and weekly move
    const fk = FREIGHT.map((id) => services.indexOf(id));
    const fRows = ids.states.map((sid, st) => {
      const cells = fk.map((k) => {
        if (k < 0) return '<td class="flat">—</td>';
        const i = st * nK + k, base = a.sBase[i] || 1;
        return `<td>${n2(a.sPrice[i])} <span class="note">${n2(a.sPrice[i] / base)}×</span> ${move(a.sPrice[i], a.sLastPrice[i])}</td>`;
      }).join('');
      return `<tr${st === s ? ' class="sel"' : ''}><td>${st === s ? '★ ' : ''}🗺 ${esc(sid)}</td>${cells}</tr>`;
    });
    $('p2-freight').innerHTML = table(['State', ...FREIGHT.map((id) => `${GOOD_ICON[id]} ${id}`)], fRows);
    if (!T) { $('p2-legs').innerHTML = '<span class="flat">· no trade section</span>'; $('p2-routes').innerHTML = ''; return; }

    const legRows = T.legs.map((L) => {
      const meta = ready.legs?.[L.i] ?? {};
      const mine = meta.from === s || meta.to === s;
      const modes = L.modes.map((m) => `${MODE_ICON[m.m] ?? '❓'} ${m.m} ${useMark(m.used, m.cap, m.full)}`).join('<br>');
      return `<tr><td>${mine ? '★ ' : ''}${esc(meta.id ?? L.i)}</td><td>${placeName(meta.from)} ↔ ${placeName(meta.to)}</td>` +
        `<td>${L.closed ? '<span class="bad">⛔ closed</span>' : '<span class="good">✔ open</span>'}</td><td>${modes || '· none'}</td></tr>`;
    });
    for (const p of T.ports) {
      legRows.push(`<tr><td>${p.s === s ? '★ ' : ''}⚓ port</td><td>${placeName(p.s)} ↔ ⛵ sea</td><td><span class="good">✔ open</span></td>` +
        `<td>${MODE_ICON.coast} coast ${useMark(p.used, p.cap, p.full)}</td></tr>`);
    }
    $('p2-legs').innerHTML = table(['Leg', 'Between', 'Status', 'Use / capacity per mode'], legRows);

    const rs = T.routes.slice().sort((x, y) => y.flow - x.flow);
    const rRows = rs.map((r) => {
      const mine = r.src === s || r.dst === s;
      const gid = ids.goods[r.good];
      const marg = r.margin >= 0 ? `<span class="good">＋ ${n2(r.margin)}</span>` : `<span class="bad">− ${n2(-r.margin)}</span>`;
      const trend = r.target > r.flow + 1e-9 ? '<span class="up">▲ growing</span>' : r.target < r.flow - 1e-9 ? '<span class="down">▼ shrinking</span>' : '<span class="flat">▶ steady</span>';
      const path = r.modes.map((m) => MODE_ICON[m] ?? '❓').join(' → ');
      const block = r.blocked ? `<span class="bad">⛔ ${esc(typeof r.blocked === 'string' ? r.blocked : JSON.stringify(r.blocked))}</span>` : '<span class="good">✔</span>';
      return `<tr><td>${mine ? '★ ' : ''}${placeName(r.src)} ➜ ${placeName(r.dst)}</td><td>${iconOf(GOOD_ICON, gid)} ${esc(gid)}</td>` +
        `<td>🏳 ${esc(ids.nations[r.nation] ?? r.nation)}</td><td>${path}</td><td>${n2(r.flow)} ${trend}</td><td>🎯 ${n2(r.target)}</td>` +
        `<td>🛒 ${n2(r.bought)}</td><td>🚚 ${n2(r.freight)}</td><td>${marg}</td><td>${block}</td></tr>`;
    });
    $('p2-routes').innerHTML = table(['From ➜ to', 'Good', 'Trader', 'Path', 'Flow', 'Target', 'Bought', 'Freight/u', 'Margin/u', 'Open'], rRows);
    const N = T.nation;
    $('p2-nations').innerHTML = ids.nations.map((id, n) => {
      const g = N.goldNet[n] ?? 0;
      const gm = g >= 0 ? `<span class="good">▲ +${n2(g)}</span>` : `<span class="bad">▼ ${n2(g)}</span>`;
      return `🏳 ${esc(id)}: 💼 traders ${n2(N.cash[n])} · 🪙 gold in/out ${gm} · 🛃 tariff this week ${n2(N.tariffWeek[n])} · 💱 par ${n2(N.par[n])}`;
    }).join('<br>');
  }

  render(); renderTrade();
  return {
    show(snap) {
      for (const r of snap.reasons ?? []) log.push(r);
      if (log.length > LOG_MAX) log.splice(0, log.length - LOG_MAX);
      last = snap; render(); renderTrade();
    },
  };
}
