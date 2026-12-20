// Differential checks on isolated input postings. No clock steps or production sales.
import { execFileSync } from 'node:child_process';
import { deepStrictEqual, ok } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { decodeValue, encodeValue } from '../../saves/codec.js';
import { loadTables } from '../../data/load.js';
import { eosMult } from '../../core/scale.js';
import '../../core/stages/politics.js';

// Export the same private helpers for this process without editing the simulation.
const core = new URL('../../core/', import.meta.url);
const source = readFileSync(new URL('production.js', core), 'utf8').replaceAll("from './", "from '" + core.href)
  + '\nexport { prep, cpUse, postingFactor };';
const prod = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const dir = resolve(process.argv[2] ?? join(import.meta.dirname, '../Assets/StreamingAssets/Ledger'));
const { tables } = await loadTables(['tables', 'aurelith'].map(s => pathToFileURL(resolve(import.meta.dirname, '../../data', s))));
const opening = JSON.parse(readFileSync(join(dir, 'ch1.json'), 'utf8')).state;
const inputs = [], expected = [];
for (const mode of ['opening', 'shortages', 'idle']) {
  const { week, dims, buildings, sites, services, stocks, flows, states, nations, politics, diplo } = decodeValue(opening);
  const world = { week, dims, buildings, sites, stocks, flows,
    services: { demand: services.demand }, states: { nation: states.nation }, nations: { tech: nations.tech },
    politics: { typeCls: politics.typeCls, outMult: politics.outMult }, diplo: { union: diplo.union, blocs: diplo.blocs } };
  if (mode !== 'opening') {
    world.week = 5;
    world.diplo.union[0] = 0;
    world.diplo.blocs = [{ leader: 0, principles: { transport: 3 } }];
    for (const id of ['P-45','P-51']) nations.tech[tables.techs.index.get(id)] = 1;
    stocks.inQty.fill(0);
    const fills = [0, .3, .89, .9, .949, .95, 1, 1.1];
    for (const [i, b] of buildings.entries()) {
      const r = prod.recipeOf(tables, b);
      b.short = i % 2 === 0;
      b.levels = i % 3 ? 80 : 7;
      b.inFill = [];
      b.inStock = {};
      if (i % 13 === 0) politics.outMult[b.state * 4 + (politics.typeCls[b.type] ?? 3)] = 0;
      if (b.type === 'construction' && mode === 'idle') b.run = 0;
      if (b.type === 'construction' && mode === 'shortages' && states.nation[b.state] === 0) {
        b.run = 1;
        b.capacity = 1000;
      }
      for (const [slot, x] of r.inputs.entries()) {
        const fill = fills[(i + slot) % fills.length];
        if (x.item.kind === 'service') { b.inFill[slot] = fill; continue; }
        const g = x.item.idx, id = tables.goods.rows[g].id;
        const qty = x.perCap * b.capacity * b.run * eosMult(world, tables, b) * fill;
        b.inStock[id] = qty;
        stocks.inQty[b.state * dims.nGoods + g] += qty;
      }
      if (i % 17 === 0) delete b.inFill;
    }
    services.demand.fill(.25);
    sites[0].retool = { b: 1 };
    sites[1].done = true;
    sites[2].abandoned = true;
    if (mode === 'idle') {
      delete world.politics;
      delete world.diplo;
      delete world.nations.tech;
    }
  }

  const reasons = [];
  const ctx = { world, tables, reason: r => reasons.push(r), scratch: {} };
  const P = prod.prep(ctx);
  // Aurelith currently has no methods with services on the input side.
  // Exercise delivered shares and recovery on real multi-output input users.
  if (mode === 'shortages') {
    let j = 0;
    for (const [i, b] of buildings.entries()) {
      const recipe = P.recipes[i];
      if (recipe.outputs.length < 2 || !recipe.inputs.length || b.plot) continue;
      const share = [0, .9, .94, .95, 1, null][j++];
      world.serviceCases ??= [];
      world.serviceCases.push(i);
      b.inFill = [share];
      b.short = share !== 0;
      P.recipes[i] = { ...recipe, inputs: [
        { item: { kind: 'service', idx: 0 }, perCap: 1 },
        { item: { kind: 'good', idx: 1 }, perCap: 0 }
      ] };
      if (j === 6) break;
    }
    deepStrictEqual(j, 6);
  }
  inputs.push(JSON.stringify(encodeValue(world)));
  const use = Array.from(states.nation.keys(), s => prod.cpUse(ctx, P, s));
  const answers = buildings.map((b, i) => {
    const first = prod.postingFactor(ctx, P, b, P.recipes[i], i);
    const second = prod.postingFactor(ctx, P, b, P.recipes[i], i);
    return [eosMult(world, tables, b), prod.stopped(world, i), first, second, b.inFactor, b.inFill ?? null,
      b.short, b.acct.shortInputs, b.inStock ?? null];
  });
  expected.push({ use, answers, reasons, used: encodeValue(flows.used), inQty: encodeValue(stocks.inQty) });
}
const cwd = import.meta.dirname;
execFileSync('dotnet', ['build', '-c', 'Release', '--nologo', '-p:NuGetAudit=false'], { cwd, stdio: 'inherit' });
const result = execFileSync('dotnet', ['bin/Release/net8.0/InputChecks.dll', dir],
  { cwd, input: inputs.join('\n'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const actual = result.trim().split(/\r?\n/).map(s => JSON.parse(s));
deepStrictEqual(actual.length, expected.length);
for (const [i, e] of expected.entries()) {
  const a = actual[i];
  deepStrictEqual(a.use, e.use);
  for (const [j, b] of e.answers.entries()) deepStrictEqual(a.answers[j], b, 'input case ' + i + ', building ' + j);
  deepStrictEqual(a.reasons, e.reasons);
  deepStrictEqual(a.used, e.used, 'used flows ' + i);
  deepStrictEqual(a.inQty, e.inQty, 'input grid ' + i);
}
ok(expected[1].answers.some(x => x[1] && x[2] < 1));
ok(expected[1].answers.some(x => x[0] === 1 + .01 * 59));
ok(expected[1].reasons.some(r => r.target?.type === 'service'));
ok(expected[1].answers.some(x => x[2] === .95 && !x[6] && x[7].length));
ok(expected[1].use.some(u => u > 0 && u < 1));
ok(expected[2].use.every(x => x === 0));
console.log(expected.length * opening.buildings.length, 'paired postings matched, including factors, stocks, used flows and reasons');
