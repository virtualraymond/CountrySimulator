// Phase 0 debug page: starts the simulation (worker, or main-thread fallback), steps or runs weeks,
// shows the date, tick time per week and per game month, and a few state numbers.
// Owner rule: every colour is paired with an icon or sign; no keyboard shortcuts are added.
// URL options: ?mode=main (force fallback) | ?mode=worker, ?seed=, ?map=test5|mid12, ?tables=<url>

import { startSim } from '../worker/client.js';
import { createPanels } from './panels.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const BUDGET_MONTH = 150, HARD_MONTH = 250, BUDGET_WEEK = 40, HARD_WEEK = 60;

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

// ?map=test5 (default) | mid12; ?tables=<url> for the goods/buildings source.
// Default tables source: maps/testmodel/ until the schema package writes tables/ (then pass ?tables=tables/
// or change DEFAULT_TABLES). No probing fetches, so the console stays free of 404s.
const DEFAULT_TABLES = 'maps/testmodel/';
function pickSources() {
  const map = (params.get('map') || 'test5').replace(/[^a-z0-9_-]/gi, '');
  const tablesUrl = params.get('tables') || DEFAULT_TABLES;
  const mapUrl = `maps/${map}/`;
  return { sources: [tablesUrl, mapUrl], label: `${mapUrl} + ${tablesUrl}` };
}

function budgetMark(ms, budget, hard) {
  if (ms == null) return { cls: 'none', icon: '·', text: 'no data yet' };
  if (ms > hard) return { cls: 'bad', icon: '✖', text: `over hard limit ${hard} ms` };
  if (ms > budget) return { cls: 'warn', icon: '⚠', text: `over budget ${budget} ms` };
  return { cls: 'good', icon: '✔', text: `within budget ${budget} ms` };
}

function setTiming(id, ms, budget, hard) {
  const m = budgetMark(ms, budget, hard);
  const el = $(id);
  el.className = `value ${m.cls}`;
  el.textContent = ms == null ? '—' : `${ms.toFixed(3)} ms`;
  const note = $(`${id}-note`);
  note.className = `note ${m.cls}`;
  note.textContent = `${m.icon} ${m.text}`;
}

function setStatus(kind, text) {
  const icons = { run: '▶', pause: '⏸', load: '⏳', error: '✖' };
  const el = $('status');
  el.className = `status ${kind}`;
  el.textContent = `${icons[kind] || '·'} ${text}`;
}

const fmt = (n) => n.toLocaleString('en-GB', { maximumFractionDigits: 2 });

async function main() {
  setStatus('load', 'Loading tables…');
  const { sources, label } = pickSources();
  $('source').textContent = label;
  const mode = params.get('mode') || 'auto';
  const t0 = performance.now();
  let sim;
  try {
    sim = await startSim({ seed: params.get('seed') || '1', sources, mode, reasons: 'all' });   // the reason log panel shows every record
  } catch (e) {
    setStatus('error', `Could not start: ${e.message}`);
    return;
  }
  window.__lonSim = sim; // for inspection from the console / tests
  $('startup').textContent = `${(performance.now() - t0).toFixed(0)} ms`;
  $('mode').textContent = sim.mode === 'worker' ? '🧵 Web Worker' : `🖥 Main thread (fallback: ${sim.fallbackWhy})`;
  $('mode').className = `value ${sim.mode === 'worker' ? 'good' : 'warn'}`;
  $('hash').textContent = sim.ready.tablesHash;
  const d = sim.ready.dims;
  $('dims').textContent = `${d.nStates} states · ${d.nNations} nations · ${d.nGoods} goods`;

  let weeks = 0, sumWeek = 0, maxWeek = 0, alerts = 0, reasons = 0;
  let running = false;

  const show = (snap) => {
    const dt = snap.date;
    $('date').textContent = `${MONTHS[dt.month]} ${dt.year}, week ${dt.weekOfMonth + 1}`;
    $('week').textContent = String(snap.week);
    const price = snap.arrays.price, stock = snap.arrays.stock;
    let ps = 0, ss = 0;
    for (let i = 0; i < price.length; i++) { ps += price[i]; ss += stock[i]; }
    $('avgprice').textContent = price.length ? fmt(ps / price.length) : '—';
    $('stock').textContent = fmt(ss);
  };
  show(sim.ready.full);
  const panels = createPanels($('p1-panels'), sim.ready);
  setStatus('pause', 'Paused');

  sim.on('snapshot', (snap) => {
    const t = snap.timing;
    weeks++; sumWeek += t.msWeek; maxWeek = Math.max(maxWeek, t.msWeek);
    alerts += snap.alerts.length; reasons += snap.reasons.length;
    show(snap);
    panels.show(snap);
    setTiming('msweek', t.msWeek, BUDGET_WEEK, HARD_WEEK);
    $('msweek-avg').textContent = `avg ${(sumWeek / weeks).toFixed(3)} · max ${maxWeek.toFixed(3)} ms over ${weeks} weeks`;
    setTiming('msmonth', t.lastMonthMs, BUDGET_MONTH, HARD_MONTH);
    $('msmonth-max').textContent = t.maxMonthMs ? `worst month ${t.maxMonthMs.toFixed(3)} ms` : '';
    $('alerts').textContent = String(alerts);
    $('reasons').textContent = String(reasons);
  });
  sim.on('error', (e) => {
    running = false;
    setStatus('error', `${e.where}: ${e.message}`);
    const li = document.createElement('li');
    li.textContent = `✖ week ${e.week ?? '—'} · ${e.where}: ${e.message}`;
    $('errors').append(li);
  });

  const pause = () => { sim.pause(); running = false; setStatus('pause', 'Paused'); };
  $('step1').onclick = () => { pause(); sim.step(1); };
  $('step4').onclick = () => { pause(); sim.step(4); };
  $('step52').onclick = () => { pause(); sim.step(52); };
  $('run').onclick = () => {
    const speed = $('speed').value;
    sim.run(speed);
    running = true;
    setStatus('run', `Running at ${speed === 'max' ? 'top speed' : `${speed} weeks a second`}`);
  };
  $('speed').onchange = () => { if (running) $('run').onclick(); };
  $('pause').onclick = pause;
  for (const b of document.querySelectorAll('button')) b.disabled = false;
}

main();
