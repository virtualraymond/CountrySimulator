// Screen selfcheck (P9 s.8 G1–G6; s.6 S1). Run with ?selfcheck=1 (&weeks=N to step first). Opens every main
// screen in turn and checks: G1 no console error; G2 no NaN / undefined / Infinity / null / [object in innerText;
// G3 every toned element (.tn-*) has its pair (icon, arrow / sign or band word: R5); G4 nothing with content is
// clipped; G5 update() <= 4 ms and no long task > 100 ms; G6 every number has a unit icon / word or an Explain id
// (warning count, heuristic). Prints a report box and returns it (window.__lonSelfcheck).

import { SCREENS } from './screens.js';
import { PAIR_RE } from './kit/tone.js';
import { missingIcons } from './kit/icons.js';
import { esc } from './kit/html.js';

const BAD_TEXT = /\b(NaN|undefined|Infinity|null)\b|\[object/;
const TONED = '.tn-pos, .tn-neg, .tn-warn, .tn-info, .tn-fame';

export function checkPairs(root) {
  const bad = [];
  for (const el of root.querySelectorAll(TONED)) {
    if (el.querySelector('.ic, svg, img') || PAIR_RE.test(el.textContent)) continue;
    bad.push(el.outerHTML.slice(0, 80));
  }
  return bad;
}

// A scrolling list can still clip its labels on the other axis.
const clips = mode => mode === 'hidden' || mode === 'clip';

export function checkClipped(root) {
  const bad = [];
  for (const el of root.querySelectorAll('*')) {
    if (el.closest('.sr') || !el.textContent.trim()) continue;
    const cs = getComputedStyle(el);
    if ((clips(cs.overflowX) && el.scrollWidth > el.clientWidth + 1) ||
        (clips(cs.overflowY) && el.scrollHeight > el.clientHeight + 1)) bad.push(el.tagName.toLowerCase() + (el.className ? `.${String(el.className).split(' ')[0]}` : ''));
  }
  return bad;
}

export function checkNumbers(root) {
  let loose = 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!/\d/.test(n.nodeValue)) continue;
    const p = n.parentElement;
    if (p.closest('.num, .dl, .chip, .gchip, [data-explain], .ic, th, small, .count, .stub, .dialw, h2, h3')) continue;
    loose++;
  }
  return loose;
}

export async function runSelfcheck(ctx, { open, store }) {
  const errors = [];
  const origErr = console.error;
  console.error = (...a) => { errors.push(a.map(String).join(' ')); origErr.apply(console, a); };
  const onErr = (e) => errors.push(String(e.message ?? e.reason ?? e));
  window.addEventListener('error', onErr); window.addEventListener('unhandledrejection', onErr);
  const longs = [];
  let obs = null;
  try { obs = new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.duration > 100) longs.push(e.duration); }); obs.observe({ type: 'longtask', buffered: false }); } catch { /* not supported */ }

  const report = [];
  for (const def of SCREENS.filter((s) => s.slot === 'main')) {
    const e0 = errors.length;
    await open(def.id, {});
    await new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); setTimeout(r, 100); });   // a hidden tab has no frames
    const root = document.querySelector('#screen');
    const mod = await def.load();
    const t0 = performance.now();
    try { mod.update(store.snap, { ...ctx, args: {} }); } catch (e) { errors.push(String(e.message)); }
    const ms = performance.now() - t0;
    const text = root.innerText;
    const r = {
      screen: def.id,
      G1: errors.length === e0, G2: !BAD_TEXT.test(text), G3: checkPairs(root), G4: checkClipped(def.id === 'map' ? document.querySelector('#app') : root),
      G5: ms <= 4, ms: Math.round(ms * 100) / 100, G6: checkNumbers(root), errors: errors.slice(e0),
    };
    r.pass = r.G1 && r.G2 && !r.G3.length && !r.G4.length && r.G5;
    report.push(r);
  }
  obs?.disconnect();
  window.removeEventListener('error', onErr); window.removeEventListener('unhandledrejection', onErr);
  console.error = origErr;
  const out = { week: store.week, screens: report, longTasks: longs, missingIcons: missingIcons(), pass: report.every((r) => r.pass) && !longs.length };
  window.__lonSelfcheck = out;
  const box = document.createElement('div');
  box.id = 'selfcheck';
  box.innerHTML = `<b>${out.pass ? '✔ selfcheck passed' : '✖ selfcheck found problems'}</b> (week ${out.week}; long tasks ${longs.length}; missing icons ${out.missingIcons.length})`
    + report.map((r) => `<div class="row">${r.pass ? '✔' : '✖'} ${esc(r.screen)}: ${r.ms} ms${r.G1 ? '' : ' · G1 console errors'}${r.G2 ? '' : ' · G2 bad text'}${r.G3.length ? ` · G3 ${r.G3.length} unpaired` : ''}${r.G4.length ? ` · G4 ${r.G4.length} clipped` : ''}${r.G6 ? ` · G6 ${r.G6} loose numbers` : ''}</div>`).join('');
  document.body.append(box);
  return out;
}
