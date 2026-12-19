#!/usr/bin/env node
// Raw producers at the start (docs/ledger/COLLAPSE-STAGE2.md, 17 Dec 2026 night). Run ONCE after tools/start-chain.mjs and
// tools/start-staff.mjs:   node tools/start-trim.mjs [--dry]
// Raw methods were raised 1.5x (tools/methods-gen.js RAW_OUTPUT) on the same start levels, so the game opened with half
// again too much coal, timber and grain (made 1.6x, 2.4x, 1.4x what was wanted), prices at 0.6x base, and raw producers
// laying off from week one. This scales the levels and staff of those buildings by 1 / 1.5 (same output as before the raise,
// fewer hands per unit). Brickfields stay: trimmed to 0.6 they left bricks short (990 made, 2,996 wanted). Family plots are untouched.
// generatedBy gets a "start-trim" marker so a second run does nothing.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ruleSetStartOnly } from './start-guard.mjs';
const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
ruleSetStartOnly(GAME, 'start-trim');
const FILE = path.join(GAME, 'data/aurelith/startBuildings.json');
const RAW = new Set(['coalmine', 'ironmine', 'coppermine', 'sulfurpit', 'timbercamp', 'farm', 'fishery', 'stock']);
const K = 1 / 1.5;
const sig = (x) => Number(x.toPrecision(6));
const raw = fs.readFileSync(FILE, 'utf8'), crlf = raw.includes('\r\n');
if (raw.includes('start-trim')) { console.log('start-trim: already trimmed'); process.exit(0); }
let n = 0, lv = 0;
const out = raw.replace(/\r\n/g, '\n').split('\n').map((l) => {
  if (!/^\s{4}\{"id":/.test(l)) return l;
  const comma = /,\s*$/.test(l), r = JSON.parse(l.replace(/,\s*$/, ''));
  const k = RAW.has(r.type) && !r.plot ? K : 0;
  if (!k) return l;
  lv += r.levels * (1 - k); n += 1;
  r.levels = sig(r.levels * k); if (r.built != null) r.built = sig(r.built * k);
  if (Array.isArray(r.emp)) r.emp = r.emp.map((e) => sig(e * k));
  if (r.sales != null) r.sales = sig(r.sales * k);
  return '    ' + JSON.stringify(r) + (comma ? ',' : '');
});
console.log(`start-trim: ${n} buildings, ${lv.toFixed(0)} levels removed`);
if (process.argv.includes('--dry')) process.exit(0);
const j = out.findIndex((l) => /"generatedBy"/.test(l));
if (j >= 0) out[j] = out[j].replace(/",\s*$/, '; start-trim",');
fs.writeFileSync(FILE, out.join('\n').replace(/\n/g, crlf ? '\r\n' : '\n'));
