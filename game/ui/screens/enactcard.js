// The running law enactment as Victoria 3's outliner card (design laws-interest-groups.md): the law's statuette in a
// round frame, "Enacting <law>", Success and Stall at the next checkpoint, the three phases (Introduction,
// Consideration, Adoption) ticked as they pass, Negotiate (opponents still open to a concession or patronage; opens the
// law, where Concede and Pay patronage are) and the Setbacks circles. Placed at the top of the outliner by topbar.js.
//
//   Success and Stall carry their breakdown tooltips (explain enactsuccess / enactstall, V3's "This is due to").
//   enactCard(c, g, nid) -> the card's model from the snapshot's campaign record and its law group (laws.js lawModel), or null
//   enactCardHtml(e) -> HTML (pure)

import { esc, attrs } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { pct } from '../kit/fmt.js';
import { lawArt } from './laws.js';

export const PHASE_NAMES = Object.freeze(['Introduction', 'Consideration', 'Adoption']);   // V3 enactment phases

const ok = (v) => typeof v === 'number' && Number.isFinite(v);

export function enactCard(c, g, nid = null) {
  if (!c) return null;
  const step = g?.steps?.[c.target] ?? null;
  const open = Array.isArray(c.opp) ? c.opp.filter((o) => !o.conceded && !o.patron).length : null;
  return {
    lg: g ? c.lg : null, group: g, step, name: step?.name ?? (typeof c.lg === 'string' ? `${c.lg.slice(4)} tax` : '—'),
    phase: c.phase ?? 0, phases: c.phases ?? 3, setbacks: c.setbacks ?? 0, max: c.maxSetbacks ?? 3,
    success: ok(c.pass) && ok(c.adv) ? c.pass + c.adv : null, pass: c.pass, adv: c.adv, stall: c.stall, debate: c.debate,
    win: c.win, next: c.next ?? c.interval ?? null, interval: c.interval ?? null, halted: !!c.stalled, open, nid, mods: Array.isArray(c.mods) ? c.mods : [],
  };
}

export function enactCardHtml(e) {
  if (!e) return '';
  const args = JSON.stringify(e.lg != null ? { lg: e.lg } : { tab: 'overview' });
  const odds = ok(e.success) ? `At the next checkpoint: passes ${pct(e.pass)}, advances a phase ${pct(e.adv)}, debated ${pct(e.debate)}, setback ${pct(e.stall)}.` : '';
  const tip = `${e.group ? `${e.group.name}: ` : ''}${e.name}. ${odds}${ok(e.win) ? ` ${pct(e.win)} chance it passes in the end.` : ''}`
    + `${e.mods?.length ? ` From past checkpoints: ${e.mods.map((m) => `${m.name}${m.success ? ` success ${m.success > 0 ? '+' : '−'}${pct(Math.abs(m.success))}` : ''}${m.speed ? ` checkpoints ${m.speed > 0 ? 'faster' : 'slower'}` : ''}`).join('; ')}.` : ''}`
    + `${e.halted ? ' Halted: the treasury cannot pay its weekly cost.' : ok(e.next) ? ` Next checkpoint in ${e.next} paid week${e.next === 1 ? '' : 's'}.` : ''} Opens the law`;
  const ex = (kind) => (e.nid != null ? ` data-explain="${esc(`${kind}:${e.nid}`)}" tabindex="0"` : '');
  const n = Math.max(e.phases, PHASE_NAMES.length);
  const phases = Array.from({ length: e.phases }, (_, i) => {
    const done = i < e.phase, cur = i === e.phase;
    return `<span class="ec-ph${done ? ' done' : cur ? ' cur' : ''}">${done ? icon('check', { size: 13 }) : ''}${esc(PHASE_NAMES[i] ?? `Phase ${i + 1}`)}</span>`;
  }).join('');
  const clock = ok(e.next) && ok(e.interval) && e.interval > 0 ? Math.max(0, Math.min(1, (e.interval - e.next) / e.interval)) : null;
  const circles = Array.from({ length: e.max }, (_, i) => `<i${i < e.setbacks ? ' class="on"' : ''}></i>`).join('');
  return `<section class="ec" data-n="${n}">`
    + `<button type="button" class="ec-main"${attrs({ 'data-open': 'laws', 'data-args': args, title: e.nid != null ? null : tip, 'aria-label': tip })}>`
    + `<span class="ec-med">${e.group ? lawArt(e.step, e.group, 54) : icon('tax', { size: 30 })}</span>`
    + `<span class="ec-t"><span class="ec-n">Enacting <b>${esc(e.name)}</b></span>`
    + `<span class="ec-o">${ok(e.success) ? `Success: <b class="pos"${ex('enactsuccess')}>${esc(pct(e.success))}</b>` : ''}${ok(e.stall) ? ` Stall: <b class="neg"${ex('enactstall')}>${esc(pct(e.stall))}</b>` : ''}`
    + `${e.halted ? ` <b class="neg">${icon('warning', { size: 12 })}halted</b>` : ''}</span></span>`
    + `<span class="ec-phs">${phases}</span>`
    + (clock != null ? `<span class="ec-clk" title="next checkpoint"><i style="width:${Math.round(clock * 100)}%"></i></span>` : '')
    + `</button>`
    + `<div class="ec-foot"><button type="button" class="ec-neg"${attrs({ 'data-open': 'laws', 'data-args': args,
      title: e.open ? `${e.open} opposing group${e.open === 1 ? '' : 's'} you can still win over with a concession or patronage. Opens the law` : 'No opposing group left to win over. Opens the law' })}>Negotiate`
    + `${e.open ? `<b class="ec-cnt">${e.open}</b>` : ''}</button>`
    + `<span class="ec-sb" title="${esc(`${e.setbacks} of ${e.max} setbacks: ${e.max} fail the enactment`)}">Setbacks: <span class="ec-c">${circles}</span></span></div></section>`;
}

export const ENACT_CARD_CSS = `
#ol-enact { margin: 0 0 8px; }
.ec { border: 1px solid #c9a55a; border-radius: 6px; background: linear-gradient(#2c3a52f2, #1d2738f2); box-shadow: 0 0 0 1px #000, 0 3px 10px #000b; overflow: hidden; }
.ec-main { all: unset; box-sizing: border-box; cursor: pointer; display: grid; grid-template-columns: auto 1fr; gap: 4px 10px; width: 100%; padding: 8px 10px 6px; }
.ec-main:hover { background: #ffffff0d; }
.ec-med { grid-row: 1 / span 2; width: 62px; height: 62px; border-radius: 50%; display: grid; place-items: center; overflow: hidden;
  background: radial-gradient(#3b5560, #1b2a33); border: 3px solid #b48a44; box-shadow: inset 0 0 0 2px #000, 0 2px 6px #000; }
.ec-t { display: flex; flex-direction: column; align-items: center; gap: 2px; font: 16px var(--serif); color: #d9d2bd; text-align: center; }
.ec-n b { color: #f2d27a; font-weight: 600; }
.ec-o { color: #e0a070; font-size: 15px; } .ec-o b.pos { color: #8fd77f; text-decoration: underline; } .ec-o b.neg { color: #ff8a7a; text-decoration: underline; }
.ec-phs { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; margin-top: 4px; }
.ec-ph { display: flex; gap: 3px; justify-content: center; align-items: center; padding: 3px 4px; font: 13.5px var(--serif); color: #9aa4b0;
  background: #0000004d; border: 1px solid #ffffff1f; border-radius: 3px; white-space: nowrap; }
.ec-ph.done { color: #c8c2b0; } .ec-ph.done .ic { color: #c8c2b0; }
.ec-ph.cur { color: #fff; font-weight: 600; border-color: #a9c6f0; box-shadow: inset 0 0 0 1px #a9c6f066; background: #2b3e5c; }
.ec-clk { grid-column: 1 / -1; display: block; height: 3px; background: #0006; border-radius: 2px; overflow: hidden; }
.ec-clk i { display: block; height: 100%; background: #a9c6f0; }
.ec-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 10px 8px; background: #00000040; border-top: 1px solid #ffffff14; }
.ec-neg { position: relative; padding: 4px 18px; font: 15px var(--serif); color: #d9d2bd; background: linear-gradient(#34445e, #222d40); border: 1px solid #ffffff33; border-radius: 4px; cursor: pointer; }
.ec-neg:hover { border-color: #f2d27a; }
.ec-cnt { position: absolute; top: -7px; right: -7px; min-width: 18px; height: 18px; border-radius: 50%; display: grid; place-items: center;
  font: 600 11px sans-serif; color: #b8f0a8; background: #1d3a22; border: 1px solid #5c9c55; }
.ec-sb { display: flex; align-items: center; gap: 6px; font: 15px var(--serif); color: #e0a070; }
.ec-c { display: flex; gap: 4px; } .ec-c i { width: 20px; height: 20px; border-radius: 50%; background: #111; border: 2px solid #3a3a3a; box-shadow: inset 0 1px 3px #000; }
.ec-c i.on { background: radial-gradient(#e0574a, #8a2018); border-color: #c0392b; }
`;
