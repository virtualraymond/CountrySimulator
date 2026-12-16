// Interests (P9 U8; specs/P9-screens.md s.8 T15, design ui_screens.md s.11). Six cards in interest_groups table
// order and colours: Voice (P5 `voice` NI = politics.clout share), Mood (P5 `mood` NI = politics.mood, −2..+1), what
// the mood does to the economy now (P5-politics s.5.5, in words), who backs it (table). Marginal Interests (voice
// under 5%, CLOUT.MARGINAL) are dimmed with the word "marginal". Fields read with ?. (R8).
//
// Pure builders (Node-testable): interestModel(tables, snap, me), interestsHtml(model, me), moodOf(v).

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { notYet, chip, value, lockChip } from '../kit/chips.js';
import { pctBar } from '../kit/bar.js';

export const id = 'interests';

/** Voice share under which an Interest is marginal (P5-politics CLOUT.MARGINAL). */
export const MARGINAL = 0.05;

const IG_GLYPH = { millmasters: '🏭', squires: '🐎', exchange: '🏦', leagues: '✊', grange: '🌾', reform_clubs: '📢' };
const glyph = (g, label, colourVar = null, size = 16) =>
  `<span class="ic ic-glyph" role="img" aria-label="${esc(label)}" style="font-size:${Math.round(size * 0.85)}px${colourVar ? `;color:var(${colourVar})` : ''}">${g}</span>`;

/**
 * Mood words (R9 table: Hostile · Angry · Uneasy · Content · Pleased) for politics.mood (−2 defiant, −1 angry,
 * 0 content, +1 pleased). "Uneasy" needs the approval score, which the snapshot does not carry yet.
 */
export function moodOf(v) {
  if (!Number.isFinite(v)) return null;
  if (v <= -2) return { k: 'hostile', word: 'Hostile', kind: 'neg', icon: 'warning', face: '😠' };
  if (v === -1) return { k: 'angry', word: 'Angry', kind: 'neg', icon: 'cross', face: '☹' };
  if (v >= 1) return { k: 'pleased', word: 'Pleased', kind: 'pos', icon: 'check', face: '☺' };
  return { k: 'content', word: 'Content', kind: 'neutral', icon: null, face: '😐' };
}

/** What a mood does now (P5-politics s.5.5; strength grows with voice up to 25%). Words only: the numbers are P5's. */
export const MOOD_EFFECT = Object.freeze({
  millmasters: { pleased: 'private investment up (to +30%)', angry: 'private investment down (to −50%); lockouts possible' },
  squires: { pleased: 'farm output up (to +5%)', angry: 'farm taxes collected down (to −15%)' },
  exchange: { pleased: 'bank confidence up (to +5)', angry: 'bank confidence down (to −10); bonds dearer (to +1 point)' },
  leagues: { pleased: 'works and mine output up (to +3%)', angry: 'strikes start sooner' },
  grange: { pleased: 'farm output up (to +4%)', angry: 'grain held back from market (to −10%)' },
  reform_clubs: { pleased: 'research up (to +8%)', angry: 'unrest rises faster (to +20%)' },
});

/** interestModel(tables, snap, me) -> { cards: [{ id, name, short, colour, story, backers, voice, mood, marginal }], hasVoice, hasMood }. */
export function interestModel(tables, snap, me = 0) {
  const rows = tables?.interest_groups?.rows ?? [];
  const nI = rows.length;
  const voice = snap?.arrays?.voice, mood = snap?.arrays?.mood;
  const hasVoice = !!voice && voice.length >= (me + 1) * nI;
  const hasMood = !!mood && mood.length >= (me + 1) * nI;
  const cards = rows.map((r, g) => {
    const v = hasVoice ? voice[me * nI + g] : undefined;
    return {
      id: r.id, name: r.name ?? r.id, short: r.short ?? '', story: r.story ?? '', backers: r.backers ?? '',
      voice: v, mood: hasMood ? mood[me * nI + g] : undefined, marginal: Number.isFinite(v) && v < MARGINAL,
    };
  });
  return { cards, hasVoice, hasMood };
}

function card(c, me, g) {
  const m = moodOf(c.mood);
  const moodHtml = m ? (m.kind === 'neutral'
    ? `<span class="chip tn tn-neutral" data-explain="mood:${me}:${g}">${glyph(m.face, 'mood')}${m.word}</span>`
    : chip(m.kind, m.word, { icon: m.icon, explain: `mood:${me}:${g}` })) : notYet();
  const eff = m && (m.k === 'pleased' || m.k === 'angry' || m.k === 'hostile')
    ? `<p class="ig-eff">${icon(m.kind === 'pos' ? 'check' : 'warning')}${esc(m.word)}: ${esc(MOOD_EFFECT[c.id]?.[m.k === 'pleased' ? 'pleased' : 'angry'] ?? '')}${m.k === 'hostile' ? '; may act against you (defiant)' : ''}</p>`
    : m ? `<p class="ig-eff lw-dim">${icon('info')}Content: no effect on the economy now.</p>` : '';
  const marg = c.marginal ? `<p>${chip('warn', 'marginal: cannot campaign', { icon: 'warning' })}</p>` : '';
  return `<article class="ig-card${c.marginal ? ' marginal' : ''}" style="--igc:var(--ig-${esc(c.id)})" data-ig="${esc(c.id)}">`
    + `<h3>${glyph(IG_GLYPH[c.id] ?? '👥', c.name, `--ig-${c.id}`, 22)}${esc(c.name)}</h3>`
    + `<p class="ig-row">${glyph('📣', 'voice')}Voice ${value(c.voice, 'pct', { icon: null, explain: `voice:${me}:${g}` })} ${Number.isFinite(c.voice) ? pctBar(c.voice, { marks: [MARGINAL] }) : ''}</p>`
    + `<p class="ig-row">${glyph('🙂', 'mood')}Mood ${moodHtml}</p>${eff}${marg}`
    + `<p class="ig-story">${esc(c.story)}</p><p class="ig-back">${icon('people')}<small>${esc(c.backers)}</small></p>`
    + `<p class="ig-act"><button type="button" data-open="laws">${icon('laws')}Laws board</button> ${lockChip('concessions, patronage: not yet')}</p></article>`;
}

export function interestsHtml(model, me = 0) {
  const note = model.hasVoice ? '' : `<p class="note tn tn-neutral">${icon('lock')}Voice and Mood: not yet (the politics system is not running).</p>`;
  return `<h2>${icon('interests', { size: 20 })}Interests</h2>${note}`
    + `<p class="lw-dim">${icon('info')}Voice is each Interest's share of power; under 5% an Interest is marginal and cannot back a campaign.</p>`
    + `<div class="ig-grid">${model.cards.map((c, g) => card(c, me, g)).join('')}</div>`;
}

const CSS = `.ig-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px}
.ig-card{border:1px solid var(--line);border-top:4px solid var(--igc,var(--line));border-radius:8px;padding:6px 12px;background:var(--card)}
.ig-card.marginal{opacity:.6}.ig-card h3{display:flex;gap:6px;align-items:center;margin:4px 0;font-size:16px}
.ig-card p{margin:4px 0}.ig-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.ig-story{color:var(--dim);font-style:italic}
.ig-eff{display:flex;gap:5px;align-items:center}.ig-back small{color:var(--dim)}.ig-act{display:flex;gap:6px;flex-wrap:wrap;align-items:center}.lw-dim{color:var(--dim)}`;

let el = null, lastKey = null;

export function mount(target) {
  el = target; lastKey = null;
  if (typeof document !== 'undefined' && !document.getElementById('css-interests')) {
    const s = document.createElement('style'); s.id = 'css-interests'; s.textContent = CSS; document.head.append(s);
  }
  el.innerHTML = '<section class="scr-interests"></section>';
}

export function update(snap, ctx) {
  if (!el) return;
  const model = interestModel(ctx.tables, snap, ctx.me);
  const key = JSON.stringify(model.cards.map((c) => [c.voice, c.mood]));
  if (key === lastKey) return;
  lastKey = key;
  el.firstElementChild.innerHTML = interestsHtml(model, ctx.me);
}

export function unmount() { if (el) el.innerHTML = ''; el = null; }
