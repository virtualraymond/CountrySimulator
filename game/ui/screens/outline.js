// Outliner sections in the Victoria 3 layout (design ai-and-ui.md): the shared code of two slot modules.
//   #slot-olmarket  Market (olmarket.js): your market, its four dearest and four cheapest goods against their base price
//   #slot-olgoods   Goods (olgoods.js): the goods you pinned (watch.js kind 'price'): icon, name, £ price, balance bar, % against base,
//                   the alert bell (its setting unfolds) and the star that unpins it; pin from a good's head plate
//   #slot-oligs     Interest Groups (oligs.js): each group's clout, mood and the ruling one, largest first
// Each section has a V3 header (fold arrow, name, count); the shell folds it ([data-fold], ui/app.js) and remembers it.
// Numbers are read from the snapshot through the screens' own models (market.js marketModel, interests.js interestModel).
//
//   marketMovers(rows, n) -> { up: [row], down: [row] }   (pure; rows carry price and base)
//   sectionHead(key, name, count, iconId) -> HTML
//   goodsRows(model, pins) -> [{ gid, name, price, base, supply, demand, vs, cond }]   (pure; the pinned goods' Market rows)
//   slotModule(kind) -> { mount, update, unmount } for kind 'olmarket', 'olgoods' or 'oligs'

import { esc } from '../kit/html.js';
import { icon, iconTier } from '../kit/icons.js';
import { pct, money } from '../kit/fmt.js';
import { balanceBar } from '../kit/bar.js';
import { priceWatches, setGoodCond } from './watch.js';
import { marketModel } from './market.js';
import { interestModel, moodOf } from './interests.js';

const FOLD_KEY = 'lon.outliner.folded.v1';

const ok = (v) => typeof v === 'number' && Number.isFinite(v);
export const foldedSet = () => { try { return new Set(JSON.parse(localStorage.getItem(FOLD_KEY) || '[]')); } catch { return new Set(); } };

export function sectionHead(key, name, count, iconId) {
  return `<button type="button" class="ol-h" data-fold="${esc(key)}" aria-expanded="${!foldedSet().has(key)}">`
    + `<span class="ol-chev" aria-hidden="true"></span>${icon(iconId, { size: 14 })}${esc(name)}<b>${count ?? ''}</b></button>`;
}

export function marketMovers(rows, n = 4) {
  const vs = rows.filter((r) => ok(r.price) && ok(r.base) && r.base > 0).map((r) => ({ ...r, vs: r.price / r.base - 1 }));
  return {
    up: vs.filter((r) => r.vs > 0.005).sort((a, b) => b.vs - a.vs).slice(0, n),
    down: vs.filter((r) => r.vs < -0.005).sort((a, b) => a.vs - b.vs).slice(0, n),
  };
}

function marketHtml(ctx) {
  let m;
  try { m = marketModel(ctx.store, ctx.tables, ctx.me); } catch { m = null; }
  const rows = m ? m.categories.flatMap((c) => c.rows) : [];
  const { up, down } = marketMovers(rows);
  const nation = ctx.tables?.nations?.rows?.find((r) => r.id === m?.nationId)?.name ?? m?.nationId ?? 'Your';
  const chip = (r, cls) => `<button type="button" class="ol-mv ${cls}" data-open="good" data-args="${esc(JSON.stringify({ good: r.gid }))}" title="${esc(`${r.name}: ${pct(r.vs)} against its base price`)}">`
    + `${icon(`g-${r.gid}`, { size: 16, label: r.name })}${r.vs > 0 ? '+' : ''}${pct(r.vs)}</button>`;
  const body = !m ? '<p class="ol-empty">No market yet.</p>'
    : `<button type="button" class="ol-row ol-mk" data-open="market">${icon('market', { size: 18 })}<span class="ol-n">${esc(nation)} Market</span></button>`
      + `<div class="ol-mvs">${up.map((r) => chip(r, 'up')).join('')}</div><div class="ol-mvs">${down.map((r) => chip(r, 'down')).join('')}</div>`
      + (!up.length && !down.length ? '<p class="ol-empty">Every price sits near its base.</p>' : '');
  return `<section class="ol-sec${foldedSet().has('market') ? ' folded' : ''}" data-sec="market">${sectionHead('market', 'Markets', m ? 1 : '', 'market')}<div class="ol-body">${body}</div></section>`;
}

export function goodsRows(m, pins) {
  const rows = m ? [...m.categories.flatMap((c) => c.rows), ...m.services] : [];
  return pins.map((w) => {
    const r = rows.find((x) => x.gid === w.good);
    return r ? { gid: r.gid, name: r.name, price: r.price, base: r.base, supply: r.supply, demand: r.demand, explain: r.explain,
      vs: ok(r.price) && ok(r.base) && r.base > 0 ? r.price / r.base - 1 : null, cond: w.cond ?? null } : null;
  }).filter(Boolean);
}

const GOODS = { open: null };   // the good whose alert setting is unfolded
function goodsHtml(ctx) {
  let m;
  try { m = marketModel(ctx.store, ctx.tables, ctx.me); } catch { m = null; }
  const rows = goodsRows(m, priceWatches());
  const body = rows.map((r) => {
    const hit = r.cond && ok(r.price) && (r.cond.op === 'above' ? r.price > r.cond.v : r.price < r.cond.v);
    const bell = `<button type="button" class="og-b${r.cond ? ' on' : ''}" data-og-bell="${esc(r.gid)}" title="${esc(r.cond ? `Alert when ${r.cond.op} ${money(r.cond.v)}: click to change` : 'No alert: click to set one')}">${icon('alert', { size: 12 })}</button>`;
    const ctl = GOODS.open === r.gid ? `<span class="og-c" data-og="${esc(r.gid)}"><select data-og-op aria-label="alert when"><option value="">no alert</option><option value="above"${r.cond?.op === 'above' ? ' selected' : ''}>alert above</option><option value="below"${r.cond?.op === 'below' ? ' selected' : ''}>alert below</option></select>`
      + `<input type="number" data-og-v step="any" value="${r.cond && ok(r.cond.v) ? esc(String(Math.round(r.cond.v * 100) / 100)) : ''}" aria-label="alert value"></span>` : '';
    return `<div class="og-r${hit ? ' hit' : ''}"><button type="button" class="og-n" data-open="good" data-args="${esc(JSON.stringify({ good: r.gid }))}">${icon(`g-${r.gid}`, { size: 20, label: r.name })}<span>${esc(r.name)}</span></button>`
      + `<span class="og-p num"${r.explain ? ` data-explain="${esc(r.explain)}" tabindex="0"` : ''}>${esc(money(r.price))}</span>${balanceBar(r.supply, r.demand, { width: 44 })}`
      + `<span class="og-v ${r.vs > 0.005 ? 'up' : r.vs < -0.005 ? 'dn' : ''}">${r.vs == null ? '' : `${r.vs > 0 ? '+' : ''}${pct(r.vs)}`}</span>${bell}`
      + `<button type="button" class="og-s" data-unwatch="${esc(JSON.stringify({ kind: 'price', good: r.gid }))}" title="Unpin ${esc(r.name)}">★</button>${ctl}</div>`;
  }).join('');
  return `<section class="ol-sec${foldedSet().has('goods') ? ' folded' : ''}" data-sec="goods">${sectionHead('goods', 'Goods', rows.length || '', 'crate')}`
    + `<div class="ol-body">${body || '<p class="ol-empty">Pin a good with the star on its page to follow it here.</p>'}</div></section>`;
}

function igsHtml(ctx) {
  let m;
  try { m = interestModel(ctx.tables, ctx.store?.snap, ctx.me, ctx.store?.static); } catch { m = null; }
  const cards = (m?.cards ?? []).filter((c) => ok(c.voice) && c.voice > 0).sort((a, b) => b.voice - a.voice);
  const igIcon = (c) => icon(iconTier(`ig-${c.id}`) === 'art' ? `ig-${c.id}` : 'interests', { size: 18, label: c.name });
  const rows = cards.map((c) => {
    const mood = moodOf(c.mood);
    const ruling = m.ruling >= 0 && m.cards[m.ruling]?.id === c.id;
    return `<button type="button" class="ol-row ol-ig" data-open="interests" style="--igc:${esc(c.row?.colour ?? 'var(--line)')}" title="${esc(`${c.name}: clout ${pct(c.voice)}${mood ? `, ${mood.word}` : ''}${ruling ? ', in government' : ''}`)}">`
      + `${igIcon(c)}<span class="ol-n">${esc(c.name)}</span>${ruling ? icon('crown', { size: 13, label: 'in government' }) : ''}`
      + `${mood ? `<span class="ol-mood ${mood.kind}">${esc(mood.word)}</span>` : ''}<span class="ol-v">${pct(c.voice)}</span></button>`;
  }).join('');
  return `<section class="ol-sec${foldedSet().has('igs') ? ' folded' : ''}" data-sec="igs">${sectionHead('igs', 'Interest Groups', cards.length || '', 'interests')}`
    + `<div class="ol-body">${rows || '<p class="ol-empty">No clout figures yet.</p>'}</div></section>`;
}

const HTML = { olmarket: marketHtml, olgoods: goodsHtml, oligs: igsHtml };

export const OG_CSS = `
#slot-olgoods .og-r { display: grid; grid-template-columns: minmax(0, 1fr) auto auto 44px auto auto; gap: 2px 5px; align-items: center; padding: 2px 6px; border-bottom: 1px solid #ffffff10; font-size: 12.5px; }
#slot-olgoods .og-r.hit { background: color-mix(in srgb, var(--neg) 22%, transparent); }
#slot-olgoods .og-n { display: flex; gap: 5px; align-items: center; min-width: 0; padding: 0; border: 0; background: none; color: inherit; text-align: left; cursor: pointer; }
#slot-olgoods .og-n span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } #slot-olgoods .og-p { color: #f1e6c8; white-space: nowrap; }
#slot-olgoods .bal-n { display: none; } #slot-olgoods .og-v { text-align: right; } #slot-olgoods .og-v.up { color: var(--px-dear); } #slot-olgoods .og-v.dn { color: var(--px-cheap); }
#slot-olgoods .og-b, #slot-olgoods .og-s { padding: 0 2px; border: 0; background: none; cursor: pointer; opacity: .55; } #slot-olgoods .og-b.on { opacity: 1; color: var(--gold-hi); }
#slot-olgoods .og-s { opacity: 1; color: var(--gold-hi); font-size: 14px; } #slot-olgoods .og-c { grid-column: 1 / -1; display: flex; gap: 4px; }
#slot-olgoods .og-c select, #slot-olgoods .og-c input { font-size: 11.5px; padding: 0 2px; max-width: 110px; }
`;

export function slotModule(kind) {
  let el = null, C = null, lastSnap;
  const draw = (force = false) => {
    if (!el || !C) return;
    const snap = C.store?.snap;
    if (!force && snap === lastSnap) return;   // the shell calls update every frame; redraw once per snapshot
    lastSnap = snap;
    el.innerHTML = HTML[kind](C);
  };
  let offs = [];
  const onClick = (e) => {   // the Goods section: the bell unfolds a good's alert setting
    const b = e.target.closest('[data-og-bell]');
    if (b) { GOODS.open = GOODS.open === b.dataset.ogBell ? null : b.dataset.ogBell; draw(true); }
  };
  const onChange = (e) => {
    const c = e.target.closest('[data-og]');
    if (!c) return;
    const op = c.querySelector('[data-og-op]').value, raw = c.querySelector('[data-og-v]').value, v = Number(raw);
    let m; try { m = marketModel(C.store, C.tables, C.me); } catch { m = null; }
    const now = goodsRows(m, priceWatches()).find((r) => r.gid === c.dataset.og)?.price;
    setGoodCond(c.dataset.og, op ? { op, v: raw !== '' && Number.isFinite(v) ? v : (ok(now) ? now : 0) } : null);
    if (!op) GOODS.open = null;
  };
  return {
    mount(target, ctx) {
      el = target; C = ctx;
      if (kind === 'olgoods') {
        if (typeof document !== 'undefined' && !document.getElementById('css-olgoods')) { const st = document.createElement('style'); st.id = 'css-olgoods'; st.textContent = OG_CSS; document.head.append(st); }
        el.addEventListener('click', onClick); el.addEventListener('change', onChange);
        const off = ctx.bus?.on?.('watch', () => draw(true)); if (off) offs.push(off);
      }
      draw(true);
    },
    update(snap, ctx) { C = ctx; draw(); },
    unmount() {
      if (el) { el.removeEventListener('click', onClick); el.removeEventListener('change', onChange); el.innerHTML = ''; }
      for (const f of offs) f(); offs = []; el = null; C = null; lastSnap = undefined;
    },
  };
}
