// Outliner sections in the Victoria 3 layout (design ai-and-ui.md): the shared code of two slot modules.
//   #slot-olmarket  Market (olmarket.js): your market, its four dearest and four cheapest goods against their base price
//   #slot-oligs     Interest Groups (oligs.js): each group's clout, mood and the ruling one, largest first
// Each section has a V3 header (fold arrow, name, count); the shell folds it ([data-fold], ui/app.js) and remembers it.
// Numbers are read from the snapshot through the screens' own models (market.js marketModel, interests.js interestModel).
//
//   marketMovers(rows, n) -> { up: [row], down: [row] }   (pure; rows carry price and base)
//   sectionHead(key, name, count, iconId) -> HTML
//   slotModule(kind) -> { mount, update, unmount } for kind 'olmarket' or 'oligs'

import { esc } from '../kit/html.js';
import { icon, iconTier } from '../kit/icons.js';
import { pct } from '../kit/fmt.js';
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

const HTML = { olmarket: marketHtml, oligs: igsHtml };

export function slotModule(kind) {
  let el = null, C = null, lastSnap;
  const draw = (force = false) => {
    if (!el || !C) return;
    const snap = C.store?.snap;
    if (!force && snap === lastSnap) return;   // the shell calls update every frame; redraw once per snapshot
    lastSnap = snap;
    el.innerHTML = HTML[kind](C);
  };
  return {
    mount(target, ctx) { el = target; C = ctx; draw(true); },
    update(snap, ctx) { C = ctx; draw(); },
    unmount() { if (el) el.innerHTML = ''; el = null; C = null; lastSnap = undefined; },
  };
}
