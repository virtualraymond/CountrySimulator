// Map legend (P9 U3; s.8 T2 acceptance: every overlay has a legend naming each colour / symbol and a compare line).
// Pure HTML strings: Node-testable (tests/p9-u3-map.test.js).
//
//   legendEntries(reply) -> [{ band, word, icon, glyph }]: the worker's legend plus an entry for every band a state uses
//                           that the worker legend does not name (e.g. 'none', the middle freight depths)
//   legendHtml(reply, { nationColour, top }) -> HTML: compare line, optional `top` (controls), one row per entry
//   swatchHtml(band, nationColour) -> the colour box (hatching / dots for the ceiling / floor)

import { esc } from '../kit/html.js';
import { icon, iconTier } from '../kit/icons.js';
import { bandFill } from './overlays.js';

const NONE_WORD = { prices: 'no market (not made, not bought)', political: 'unowned', relations: 'unclaimed lands', industry: 'no buildings', room: 'not your state', confidence: 'no nation' };

/** iconOrGlyph(x) -> { icon } for an icon id the kit knows, else { glyph } (worker legends use ▲ ▼ · — as well). */
function iconOrGlyph(x, fallback = 'info') {
  if (x == null || x === '') return { icon: null, glyph: null };
  if (/^[a-z]/.test(x)) return iconTier(x) === 'missing' ? { icon: fallback, glyph: null } : { icon: x, glyph: null };
  return { icon: null, glyph: x };
}

export function legendEntries(reply) {
  const out = [];
  const seen = new Set();
  for (const e of reply?.legend ?? []) {
    const fb = String(e.band).startsWith('terrain:') ? 'terrain' : 'info';
    out.push({ band: e.band, word: e.word, ...iconOrGlyph(e.icon, fb) });
    seen.add(e.band);
  }
  const used = [...new Set((reply?.states ?? []).map((s) => s?.band).filter((b) => b != null))];
  const depths = used.filter((b) => String(b).startsWith('depth:') && !seen.has(b)).sort();
  for (const b of depths) { out.push({ band: b, word: `step ${Number(b.slice(6)) + 1} of 5 (more expensive as it darkens)`, icon: 'coin', glyph: null }); seen.add(b); }
  for (const b of used) {
    if (seen.has(b)) continue;
    if (b === 'none') out.push({ band: 'none', word: NONE_WORD[reply.id] ?? 'no data', icon: null, glyph: '—' });
    else out.push({ band: b, word: String(b).replace(/^[a-z]+:/, ''), icon: 'info', glyph: null });
    seen.add(b);
  }
  return out;
}

export function swatchHtml(band, nationColour = []) {
  if (band === 'ceiling') return '<span class="lg-sw lg-hatch" aria-hidden="true"></span>';
  if (band === 'floor') return '<span class="lg-sw lg-dots" aria-hidden="true"></span>';
  if (band === 'arrow' || band === 'sea' || band === 'rail' || band === 'below_cost' || band === 'fail') return '<span class="lg-sw lg-line" aria-hidden="true"></span>';
  return `<span class="lg-sw" style="background:${esc(bandFill(band, nationColour))}" aria-hidden="true"></span>`;
}

export function legendHtml(reply, { nationColour = [], top = '' } = {}) {
  if (!reply) return `<div class="lg"><div class="lg-cmp">${icon('timer')}Loading the map mode…</div></div>`;
  if (reply.locked) {
    return `<div class="lg"><div class="lg-cmp">${icon('lock', { label: 'locked' })}${esc(reply.note ?? 'Not yet')}</div></div>`;
  }
  const rows = legendEntries(reply).map((e) => `<div class="lg-r" data-band="${esc(e.band)}">${swatchHtml(e.band, nationColour)}`
    + `${e.icon ? icon(e.icon) : `<b class="lg-g">${esc(e.glyph ?? '')}</b>`}<span>${esc(e.word)}</span></div>`).join('');
  return `<div class="lg"><div class="lg-cmp">${icon('scales', { label: 'compared with' })}<span>${esc(reply.compare ?? reply.name ?? reply.id)}</span></div>`
    + `${top}${rows}${buildListHtml(reply)}${reply.note ? `<div class="lg-note">${icon('info')}${esc(reply.note)}</div>` : ''}</div>`;
}

/** buildListHtml(reply) -> the Freight bottlenecks "where to build" list (most goods turned away first), else ''. */
export function buildListHtml(reply) {
  if (reply?.id !== 'bottlenecks' || !reply.list?.length) return '';
  const rows = reply.list.map((n) => `<div class="lg-r lg-bn" data-state="${esc(n.state)}" title="${esc(`${n.word} in ${n.name}: ${Math.round(n.goods)} goods a week turned away`)}">`
    + `<b>${esc(n.name)}</b><span>${esc(n.word)}, ${esc(String(Math.round(n.goods)))} goods a wk</span>`
    + `<span>${icon('crane')}<b>${n.levels > 0 ? `+${esc(String(n.levels))} ${esc(n.buildName)}` : n.blocked > 0 ? `${esc(n.buildName)}: no room left` : `${esc(n.buildName)}: enough coming`}</b>${n.blocked > 0 && n.levels > 0 ? ` <small>(room for ${esc(String(n.levels))} only; ${esc(String(n.blocked))} more needed)</small>` : ''}${n.coming > 0 ? ` <small>(${esc(String(n.coming))} being built or queued)</small>` : ''}${n.idle > 0 ? ` <small>(${esc(String(n.idle))} idle: staff first)</small>` : ''}</span>`
    + (n.mine === false || !(n.levels > 0) ? '' : `<span class="lg-bb"><button type="button" class="lg-build" data-build-direct="${esc(JSON.stringify({ type: n.build, state: n.state, size: n.levels }))}" title="${esc(`Queue ${n.levels} ${n.buildName} level${n.levels === 1 ? '' : 's'} in ${n.name}`)}">${icon('crane')}Build ${esc(String(n.levels))}</button>`
    + `${n.levels > 1 ? `<button type="button" class="lg-build" data-build-direct="${esc(JSON.stringify({ type: n.build, state: n.state }))}" title="${esc(`Queue one ${n.buildName} level in ${n.name}`)}">+1</button>` : ''}</span>`) + '</div>').join('');
  const more = reply.listTotal > reply.list.length ? `<div class="lg-note">and ${reply.listTotal - reply.list.length} smaller ones</div>` : '';
  return `<div class="lg-cmp">${icon('crane')}<span>Where to build in your states (most goods turned away first)</span></div>${rows}${more}`;
}
