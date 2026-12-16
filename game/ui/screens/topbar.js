// Top bar (P9 U2; s.8 T1; UI s.2). The nation's pulse: treasury (weekly change from the worker history), credit dial,
// voice ring (P5), research (P6), Standing (P6), jobless with the works badge (P4/P5), food (P4). Date, speed and the
// run state are the shell's (ui/app.js). Every item opens its screen; every number has its unit icon and an Explain id
// (hover shows the ledger, click pins it). A field whose phase is not built shows "—" + lock "not yet" (R8).
//
//   topbarHtml(model) -> HTML (pure; tests)
//   topbarModel(get, { me, meId, ids, treasuryWeek }) -> model (pure; get(field) -> array | undefined)
//   PHASE_IDS (same order as core/finance/banks.js; test checks), MOOD_WORDS

import { esc, attrs } from '../kit/html.js';
import { icon, iconTier } from '../kit/icons.js';
import { notYet } from '../kit/chips.js';
import { dial } from '../kit/gauge.js';
import { money, pct, num, ok, MINUS, ARROW } from '../kit/fmt.js';
import { tone } from '../kit/tone.js';

export const id = 'topbar';

/** Credit phases by index (core/finance/banks.js PHASE_IDS; tests/p9-u2-topbar.test.js pins the order). */
export const PHASE_IDS = Object.freeze(['recovery', 'expansion', 'overheating', 'panic', 'depression']);
/** Mood by value (P5 politics.mood: −2 defiant .. 1 pleased) -> word + glyph (s.0 R9 "Mood"). */
export const MOOD_WORDS = Object.freeze({ '-2': ['hostile', '✕', 'neg'], '-1': ['angry', '✕', 'neg'], 0: ['content', '·', 'neutral'], 1: ['pleased', '▲', 'pos'] });

const FED_WARN = 0.9, FED_FAMINE = 0.8;     // UI s.2 Food: under 90% warn, under 80% (famine line) neg

const CSS = `
.tb { display: flex; gap: 6px; align-items: center; min-width: 0; overflow-x: auto; scrollbar-width: thin; }
.tb-i { display: inline-flex; gap: 5px; align-items: center; padding: 2px 7px; border: 1px solid transparent; border-radius: 6px; background: transparent; white-space: nowrap; font-size: 12.5px; flex: none; }
.tb-i:hover { border-color: var(--gold); }
.tb-i .lbl { color: var(--dim); font-size: 11px; }
.tb-ring { display: inline-flex; }
.tb-badge { display: inline-flex; align-items: center; gap: 2px; padding: 0 5px; border-radius: 8px; border: 1px solid var(--tc, var(--line)); font-size: 11px; }
`;
function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-u2-topbar')) return;
  const st = document.createElement('style'); st.id = 'css-u2-topbar'; st.textContent = CSS; document.head.append(st);
}

const at = (a, i) => (a === undefined || a === null ? undefined : a[i]);

/** topbarModel(get, opts) -> plain model of every item (absent fields stay undefined: R8). */
export function topbarModel(get, { me = 0, meId = null, ids = {}, stateNation = [], treasuryWeek = null } = {}) {
  const nid = meId ?? ids.nations?.[me] ?? String(me);
  const own = stateNation.map((n, s) => (n === me ? s : -1)).filter((s) => s >= 0);
  const m = { nid };
  m.treasury = { cash: at(get('treasury'), me), week: treasuryWeek };
  const phase = at(get('phase'), me);
  m.credit = { conf: at(get('conf'), me), phase: phase == null ? undefined : PHASE_IDS[phase] ?? null, panic: at(get('panic'), me) ?? 0,
    strain: at(get('strain'), me) ?? 0, bankRate: at(get('bankRate'), me), on: get('conf') !== undefined };
  const voice = get('voice'), mood = get('mood'), igs = ids.interests ?? [];
  m.voice = voice && igs.length ? igs.map((g, k) => ({ id: g, voice: voice[me * igs.length + k], mood: mood ? mood[me * igs.length + k] : undefined })) : undefined;
  const st = at(get('studying'), me);
  m.research = { rp: at(get('rpWeek'), me), studying: st != null && st >= 0 ? ids.techs?.[st] ?? null : st === -1 ? null : undefined, left: at(get('studyLeft'), me) };
  m.standing = at(get('standing'), me);
  const jl = get('jobless');
  const op = get('onPlot');   // P10 owner Q1: on family plots, at work (shown beside the jobless)
  m.jobless = { count: jl ? own.reduce((a, s) => a + (jl[s] ?? 0), 0) : undefined, works: at(get('works'), me) ? 1 : 0,
    onPlot: op ? own.reduce((a, s) => a + (op[s] ?? 0), 0) : undefined };
  const fed = get('fed');
  if (fed && own.length) {
    let worst = own[0];
    for (const s of own) if (fed[s] < fed[worst]) worst = s;
    m.food = { fed: fed[worst], state: ids.states?.[worst] ?? String(worst) };
  } else m.food = { fed: undefined };
  return m;
}

const item = (screen, args, body, title) =>
  `<button type="button" class="tb-i"${attrs({ 'data-open': screen, 'data-args': args ? JSON.stringify(args) : null, title })}>${body}</button>`;
const ex = (explainId, html) => `<span class="num ex" data-explain="${esc(explainId)}" tabindex="0">${html}</span>`;

/** topbarHtml(model) -> the top bar items (s.8 T1). */
export function topbarHtml(m) {
  const out = [];
  // Treasury: cash £ and the weekly change ▲/▼ (pos +, neg −)
  const T = m.treasury;
  let tre = ok(T.cash) ? ex(`balance:${m.nid}`, `${esc(money(T.cash))}`) : notYet();
  if (ok(T.cash) && ok(T.week)) {
    const shown = money(Math.abs(T.week));
    if (shown === money(0)) tre += ` <span class="dl tn tn-neutral"><b class="ar">±</b>0</span>`;
    else {
      const t = tone(T.week > 0 ? 'pos' : 'neg', { sign: T.week > 0 ? '+' : MINUS });
      tre += ` <span class="dl ${t.cls}"><b class="ar">${T.week > 0 ? ARROW.up : ARROW.down}</b>${T.week > 0 ? '+' : MINUS}${esc(shown)}<small>/wk</small></span>`;
    }
  }
  out.push(item('money', { tab: 'budget' }, `${icon('treasury', { label: 'treasury' })}${tre}`, 'Treasury: opens the Budget'));
  // Credit dial: phase word + icon from PHASE_IDS[phase]; strain triangle iff strain > 0; floor notch grey iff panic
  const Cr = m.credit;
  if (Cr.on) {
    const rate = ok(Cr.bankRate) ? ` <span class="lbl">bank rate</span> ${ex(`conf:${m.nid}`, `${esc(pct(Cr.bankRate))}`)}` : '';
    out.push(item('money', { tab: 'credit' }, `<span data-explain="conf:${esc(m.nid)}" tabindex="0">${dial({ conf: Cr.conf, phase: Cr.phase, panic: Cr.panic, strain: Cr.strain, size: 52 })}</span>${rate}`, 'Credit: opens Credit and central bank'));
  } else out.push(item('money', { tab: 'credit' }, `${icon('gauge')}<span class="lbl">credit</span> ${notYet()}`, 'Credit'));
  // Voice ring (P5): one segment per Interest sized by voice, border = mood (glyph + word in the title)
  out.push(item('interests', null, m.voice ? voiceRing(m.voice, m.nid) : `${icon('ig')}<span class="lbl">voice</span> ${notYet()}`, 'Interests: voice and mood'));
  // Research (P6)
  const R = m.research;
  out.push(item('techtree', null, `${icon('rp', { label: 'research points' })}${ok(R.rp)
    ? `${ex(`rp:${m.nid}`, `<span class="tn tn-info">${icon('rp', { size: 12 })}${esc(num(R.rp, 1))}</span>`)}<span class="lbl">a week</span>${R.studying ? ` <span class="lbl">studying</span> ${esc(R.studying)}${ok(R.left) ? ` <span class="lbl">${esc(num(R.left, 0))} RP left</span>` : ''}` : R.studying === null ? ' <span class="lbl">nothing studied</span>' : ''}`
    : notYet()}`, 'Research: opens the Tech tree'));
  // Standing (P6)
  out.push(item('verdict', null, `${icon('laurel', { label: 'Standing' })}${ok(m.standing)
    ? ex(`standing:${m.nid}`, `<span class="tn tn-fame">${icon('laurel', { size: 12 })}${esc(num(m.standing, 0))}</span>`) : notYet()}`, 'Standing: opens the Verdict'));
  // Jobless (P4) + works badge (P5)
  const J = m.jobless;
  const badge = J.works ? ` <span class="tb-badge tn tn-info" data-open="money" data-args='{"tab":"budget"}' title="public works running: opens the Budget">${icon('shovel-rail', { label: 'public works' })}works</span>` : '';
  const plots = ok(J.onPlot) ? ` ${icon('plot', { label: 'on family plots' })}${ex(`plots:${m.nid}`, esc(num(J.onPlot, 0)))}<span class="lbl">on plots</span>` : '';
  out.push(item('workforce', null, `${icon('worker', { label: 'jobless' })}${ok(J.count) ? `${ex(`jobless:${m.nid}`, esc(num(J.count, 0)))}<span class="lbl">jobless</span>` : `<span class="lbl">jobless</span> ${notYet()}`}${plots}${badge}`, 'Jobless and on family plots: opens Workforce'));
  // Food (P4): fed share in the worst own state
  const F = m.food;
  let food;
  if (!ok(F.fed)) food = `<span class="lbl">fed</span> ${notYet()}`;
  else {
    const k = F.fed < FED_FAMINE ? 'neg' : F.fed < FED_WARN ? 'warn' : null;
    const t = k ? tone(k, { icon: 'warning' }) : null;
    food = `${ex(`fed:${F.state}`, `${t ? `<span class="${t.cls}">${icon('warning', { size: 12 })}` : '<span>'}${esc(pct(F.fed))}${k === 'neg' ? ' famine' : k === 'warn' ? ' short' : ''}</span>`)}<span class="lbl">fed (worst state)</span>`;
  }
  out.push(item('population', null, `${icon('grain', { label: 'food' })}${food}`, 'Food: opens Population'));
  return `<div class="tb" role="group" aria-label="nation">${out.join('')}</div>`;
}

/** voiceRing(list, nid) -> small SVG ring + mood glyphs (pure). */
export function voiceRing(list, nid) {
  const R = 9, r = 5, cx = 11, cy = 11;
  let a0 = -Math.PI / 2;
  const total = list.reduce((s, g) => s + (ok(g.voice) ? Math.max(0, g.voice) : 0), 0) || 1;
  const segs = list.map((g) => {
    const f = (ok(g.voice) ? Math.max(0, g.voice) : 0) / total;
    const a1 = a0 + f * 2 * Math.PI;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const p = (rad, a) => `${(cx + rad * Math.cos(a)).toFixed(2)} ${(cy + rad * Math.sin(a)).toFixed(2)}`;
    const d = f >= 0.999 ? `M${cx - R} ${cy}a${R} ${R} 0 1 0 ${2 * R} 0a${R} ${R} 0 1 0 ${-2 * R} 0Z` : `M${p(R, a0)}A${R} ${R} 0 ${large} 1 ${p(R, a1)}L${p(r, a1)}A${r} ${r} 0 ${large} 0 ${p(r, a0)}Z`;
    a0 = a1;
    return f > 0 ? `<path d="${d}" fill="var(--ig-${esc(g.id)}, var(--neutral))"/>` : '';
  }).join('');
  const glyphs = list.map((g) => {
    const mw = MOOD_WORDS[g.mood];
    if (!mw) return '';
    return `<span class="tn tn-${mw[2]}" title="${esc(`${g.id}: ${pct(g.voice)} voice, ${mw[0]}`)}">${iconTier(`ig-${g.id}`) === 'missing' ? '' : icon(`ig-${g.id}`, { size: 11 })}<b class="ar">${mw[1]}</b></span>`;
  }).join('');
  return `<span class="tb-ring" data-explain="voice:${esc(nid)}" tabindex="0"><svg width="22" height="22" viewBox="0 0 22 22" role="img" aria-label="voice ring">${segs}</svg></span>${glyphs}`;
}

// ------------------------------------------------------------------ screen

let el = null, C = null, tWeek = null, lastWeek = null, offClick = null;

function render() {
  if (!el || !C?.store?.snap) return;
  const S = C.store;
  const model = topbarModel((f) => S.get(f), { me: C.me, meId: C.meId, ids: S.static?.ids ?? {}, stateNation: S.static?.stateNation ?? [], treasuryWeek: tWeek });
  // P10 final check: show the tech's name, not its id (the tech tree screen does the same)
  const T = C.tables?.techs, sid = model.research?.studying;
  if (sid && T?.index?.has?.(sid)) model.research.studying = T.rows[T.index.get(sid)].name ?? sid;
  el.innerHTML = topbarHtml(model);
}

async function fetchWeek() {
  try {
    const r = await C.detail('series', null, { field: 'treasury', axis: 'N', index: C.me, weeks: 2 });
    const v = r?.values?.[0] ?? [];
    tWeek = v.length >= 2 && ok(v[0]) && ok(v[1]) ? v[1] - v[0] : null;
    render();
  } catch { /* history not there yet: no weekly change shown */ }
}

export function mount(target, ctx) {
  injectCss();
  el = target; C = ctx;
  // a click on an underlined number pins its Explain entry instead of opening the item's screen
  const click = (e) => {
    const x = e.target.closest('[data-explain]');
    if (x && el.contains(x)) { e.stopPropagation(); ctx.pin(x.dataset.explain); }
  };
  el.addEventListener('click', click);
  offClick = () => el?.removeEventListener('click', click);
  render();
}

export function update(snap) {
  if (!el) return;
  if (snap?.week !== lastWeek) { lastWeek = snap?.week; fetchWeek(); }
  render();
}

export function unmount() { offClick?.(); if (el) el.innerHTML = ''; el = null; C = null; }
