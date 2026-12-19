// Turmoil as Victoria 3 shows it (design/unrest-diplomacy.md): a state status, not a number on every screen. V3 draws the
// "in turmoil" status on the state panel and a marker on the map only while the state has turmoil effects
// (State.HasTurmoilEffects: TURMOIL_STATE_EFFECTS_THRESHOLD in 00_defines.txt), and its modifiers state_turmoil /
// _high / _extreme from the same three steps the engine uses (core/politics/consts.js UNREST.CROSS, TAX, BUILD, PULL).
//
//   TURMOIL_FROM                  the turmoil (0..100, radical share of the state) where effects start
//   turmoilStep(v) -> 0..3        how many of the three steps v has reached
//   turmoilEffects(v) -> [{ icon, label, value }]   the penalties in force at v (empty under TURMOIL_FROM)
//   turmoilTitle(v) -> text       the status hover: turmoil, its step, its penalties
//   turmoilChip(v, sid) -> HTML   the state-panel status chip, '' while the state is calm

import { esc } from './html.js';
import { icon } from './icons.js';
import { chip } from './chips.js';
import { UNREST } from '../../core/politics/consts.js';

export const TURMOIL_FROM = UNREST.CROSS[0];
const WORD = ['calm', 'in turmoil', 'in high turmoil', 'in extreme turmoil'];

export function turmoilStep(v) {
  let k = 0;
  if (Number.isFinite(v)) for (const c of UNREST.CROSS) if (v >= c) k++;
  return k;
}

export const turmoilWord = (v) => WORD[turmoilStep(v)];

export function turmoilEffects(v, relief = 0) {
  const k = turmoilStep(v);
  if (!k) return [];
  const p = (x) => `${Math.round(100 * x * (1-relief))}%`;
  return [
    { icon: 'tax', label: 'Tax waste', value: `+${p(1 - UNREST.TAX[k - 1])}` },
    { icon: 'crane', label: 'Construction speed', value: `−${p(1 - UNREST.BUILD[k - 1])}` },
    { icon: 'migration', label: 'Pull on migrants', value: `−${p(1 - UNREST.PULL[k - 1])}` },
  ];
}

export function turmoilTitle(v, relief = 0) {
  const k = turmoilStep(v);
  const steps = UNREST.CROSS.map((c) => `${c}%`).join(' / ');
  const head = `Turmoil ${Math.round(v)}%: the share of this state's people who are radicals.`;
  if (!k) return `${head} Under ${TURMOIL_FROM}% it has no effect.`;
  return `${head} ${WORD[k][0].toUpperCase()}${WORD[k].slice(1)} (steps at ${steps}): ${turmoilEffects(v, relief).map((e) => `${e.label.toLowerCase()} ${e.value}`).join(', ')}.`
    + (relief ? ' Police reduce penalties by ' + Math.round(relief*100) + '%.' : '') + ' Strikes can break out.';
}

export function turmoilChip(v, sid, relief = 0) {
  const k = turmoilStep(v);
  if (!k) return '';
  return chip(k >= 2 ? 'neg' : 'warn', `${WORD[k]} · ${Math.round(v)}%`, { icon: 'unrest', explain: sid ? `unrest:${sid}` : null, title: turmoilTitle(v, relief) });
}

/** turmoilEffectsHtml(v) -> the penalty lines in force, one per effect ('' while calm). */
export function turmoilEffectsHtml(v, relief = 0) {
  return turmoilEffects(v, relief).map((e) => `<span class="tm-fx" style="display:inline-flex;gap:3px;align-items:center;font-size:12px;margin-right:6px">${icon(e.icon, { size: 13 })}${esc(e.label)} <b class="tn-neg">${esc(e.value)}</b></span>`).join('');
}
