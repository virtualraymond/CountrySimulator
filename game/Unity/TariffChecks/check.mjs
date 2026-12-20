// Differential freight checks. No clock advancement or cross-border transfers.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { HOOKS } from '../../core/hooks.js';
import * as tariff from '../../core/trade/tariffs.js';

const cwd = import.meta.dirname;
const content = resolve(process.argv[2] ?? resolve(cwd, '../Assets/StreamingAssets/Ledger'));
const { tariffInputs, applyTariffs } = await import(pathToFileURL(resolve(content, 'Runtime/views/tariffs.mjs')));
const tables = JSON.parse(readFileSync(resolve(content, 'aurelith.runtime.json'), 'utf8'));
for (const t of Object.values(tables)) t.index = new Map(t.rows.map((r, i) => [r.id, i]));
const [a, b] = tables.nations.rows.map(x => x.id);
const [g, h] = tables.goods.rows.map(x => x.id);
const [s, t] = tables.states.rows.map(x => x.id);
const [leg, other] = tables.legs.rows.map(x => x.id);
const overrides = [
  { nation: a, kind: 'export_ban', good: g, state: s, from: 1, until: 27 },
  { nation: a, kind: 'embargo', target: b, good: h, from: 2, until: 28 },
  { nation: b, kind: 'guarantee', state: t, good: h, from: 3, until: 29 },
  { nation: a, kind: 'close_leg', leg, from: 4, until: 30 },
  { nation: b, kind: 'close_leg', leg, from: 8, until: 34 },
  { nation: a, kind: 'close_leg', leg: other, from: 6, until: 32 },
  { nation: a, kind: 'close_leg', leg: 'unknown', from: 7, until: 33 },
  { nation: b, kind: 'embargo', target: a, good: null, from: 9, until: 35 }
];
const packets = [], checks = [];
function expiration(week, list, closed) {
  function ctx() {
    const world = { week, trade: { overrides: structuredClone(list) }, legs: { closed: closed?.slice() } };
    const alerts = [];
    return { tables, world, alerts, alert(r) { alerts.push([r, world.trade.overrides.length, world.legs.closed?.slice()]); } };
  }
  const ref = ctx(), native = ctx(), original = native.world.trade.overrides;
  tariff.expireOverrides(ref);
  packets.push(tariffInputs(native));
  checks.push(result => {
    applyTariffs(native, result);
    assert.deepEqual(native.alerts, ref.alerts);
    assert.deepEqual(native.world, ref.world);
    if (ref.world.trade.overrides?.length === original?.length) assert.equal(native.world.trade.overrides, original);
    for (const o of native.world.trade.overrides ?? []) assert.ok(original.includes(o));
  });
}
expiration(0, undefined);
expiration(0, []);
for (let week = 24; week <= 36; week++) {
  for (const size of [-1, 0, 1, tables.legs.rows.length])
    expiration(week, overrides, size < 0 ? undefined : new Uint8Array(size).fill(1));
}
const expiryCount = checks.length;
const exceptions = [{ nation: b, good: g, kind: 'embargo' }];
const regions = [[0, 1], [1, 0], [0, 0], [-1, 0], [0, -1]];
const prior = HOOKS.tariffFactor;
try {
  for (let law = 0; law < 3; law++) for (let effective = 0; effective < 3; effective++)
    for (let imp = -3; imp <= 3; imp++) for (let exp = -3; exp <= 3; exp++)
      for (const [src, dst] of regions) {
        const i = packets.length, good = i % 2, state = src === -1 ? -1 : i % 3, to = 1;
        const orders = overrides.slice(0, i % 9), closed = [i % 2, 0], legs = i % 3 ? [0, 1] : [1];
        const par = [.55, 1.37], factor = [0, .4, .7, 1][i % 4], war = i % 3 * .03;
        const price = .6 + i / 13, exportLaw = src === dst ? law : (law + 1) % 3;
        const ex = i % 4 === 0 ? exceptions : [];
        const nations = { par, tariffLevel: [law, law], tariffImp: Array(4).fill(imp), tariffExp: Array(4).fill(exp) };
        if (src !== -1) nations.tariffLevel[src] = exportLaw;
        const world = { nations, dims: { nGoods: 2 }, trade: { overrides: orders, exceptions: ex }, legs: { closed } };
        HOOKS.tariffFactor = () => ({ level: effective, factor, war });
        const reason = tariff.blockedBy(world, tables, { srcNation: src, dstNation: dst, srcState: state, good, legs });
        const guarantee = tariff.guaranteeOf(world, tables, to, good);
        const rate = tariff.fxRate(world, src, dst), duty = tariff.tariffRate(world, tables, dst, src, good);
        const aid = tariff.subsidyRate(world, tables, src, good);
        const exportDuty = tariff.exportTariffRate(world, tables, src, good);
        const importAid = tariff.importSubventionRate(world, tables, dst, good);
        const cost = tariff.landedInto({}, price, .27, .43, rate, Math.max(0, duty), aid, .03, exportDuty, importAid);
        const expected = [reason, guarantee, rate, duty, aid, exportDuty, importAid,
          cost.border, cost.duty, cost.sub, cost.margin, cost.landed];
        packets.push({ orders, exceptions: ex, src, dst, state, to, good, legs, closed, law, effective, imp, exp,
          exportLaw, factor, war, price, par });
        checks.push(result => assert.deepEqual(result, expected, 'freight case ' + i));
      }
} finally { HOOKS.tariffFactor = prior; }
execFileSync('dotnet', ['build', '-c', 'Release', '--nologo', '-p:NuGetAudit=false'], { cwd, stdio: 'inherit' });
const results = execFileSync('dotnet', ['bin/Release/net8.0/TariffChecks.dll', content],
  { cwd, input: packets.map(x => JSON.stringify(x)).join('\n'), encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
const rows = results.trim().split(/\r?\n/);
assert.equal(rows.length, checks.length);
rows.forEach((row, i) => checks[i](JSON.parse(row)));
console.log(expiryCount, 'expiry cases,', rows.length - expiryCount, 'freight quotes matched');
