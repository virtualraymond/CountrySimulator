// Scenario-tool plug-in of package P9 (screens; tools/scenario-keys/registry.js): read-only pseudo paths that ask the
// worker modules what a screen would show, so specs/P9-screens.md s.12 checks run as one-year scenarios.
//   ui.explain[<entry id>].value | .sum | .residual | .count | .line.<key> | .form   (form: 1 importing, 2 exporting, 0 local)
//   ui.overlay.prices[<good>][<state>].r | .band | .mark | .median    (band: 0 cheap … 4 dear, −1 no market; mark: 1 ceiling, −1 floor)
//   ui.health[<nation>]   bank health index (0 failing, 1 rebuilding, 2 weak, 3 stretched, 4 sound)
//   ui.debt[<nation>]     debt ÷ yearly output (the Money screen gauge)
// The worker modules never write the world (P9 R3), so reading these paths changes nothing.
import { registerScenarioKeys } from './registry.js';
import { explain } from '../../worker/explain/index.js';
import { overlay } from '../../worker/overlays.js';
import { healthOf, HEALTH_IDS } from '../../worker/snapshot.js';

const env = (run) => ({ sim: run.sim, hist: null, me: 0 });
const BANDS = ['cheap', 'low', 'normal', 'high', 'dear'];
const FORM = { importing: 1, exporting: 2, local: 0 };

function explainPath(run, m) {
  let e;
  try { e = explain(env(run), m[1]); } catch { return undefined; }
  const what = m[2];
  if (what === 'value') return e.value ?? undefined;
  if (what === 'form') return FORM[e.form] ?? undefined;
  if (what === 'count') return e.lines.length;
  if (what === 'sum') { const extra = e.extraInfo ?? 0; return e.lines.slice(0, e.lines.length - extra).reduce((a, l) => a + l.sign * l.value, 0); }
  if (what === 'residual') { const extra = e.extraInfo ?? 0; const l = e.lines[e.lines.length - 1 - extra]; return l ? l.sign * l.value : undefined; }
  const k = /^line\.(\w+)$/.exec(what);
  if (k) { const l = e.lines.find((x) => x.key === k[1]); return l ? (l.sign || 1) * l.value : undefined; }
  return undefined;
}

function pricesPath(run, m) {
  let o;
  try { o = overlay(env(run), 'prices', { good: m[1], ref: 'median' }); } catch { return undefined; }
  const s = run.sim.tables.states.index.get(m[2]);
  const x = o.states[s];
  if (!x) return undefined;
  if (m[3] === 'median') return o.median ?? undefined;
  if (m[3] === 'r') return x.r ?? undefined;
  if (m[3] === 'band') return BANDS.indexOf(x.band);
  if (m[3] === 'mark') return x.mark === 'ceiling' ? 1 : x.mark === 'floor' ? -1 : 0;
  return undefined;
}

registerScenarioKeys('p9', {
  keys: {},
  pseudo: [
    { re: /^ui\.explain\[([^\]]+)\]\.(value|sum|residual|count|form|line\.\w+)$/, read: explainPath },
    { re: /^ui\.overlay\.prices\[(\w+)\]\[(\w+)\]\.(r|band|mark|median)$/, read: pricesPath },
    { re: /^ui\.health\[(\w+)\]$/, read: (run, m) => {
      const w = run.sim.world; if (!w.fin || !w.banks) return undefined;
      return HEALTH_IDS.indexOf(healthOf(w, run.sim.tables.nations.index.get(m[1])).health);
    } },
    { re: /^ui\.debt\[(\w+)\]$/, read: (run, m) => {
      const N = run.sim.world.nations, n = run.sim.tables.nations.index.get(m[1]);
      return N.outputYear?.[n] > 0 ? N.debt[n] / N.outputYear[n] : undefined;
    } },
  ],
  checks: [],
});
