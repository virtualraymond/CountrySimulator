import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { lawInfo, lawRow } from '../core/politics/laws.js';
import { LG_IDS, NLG } from '../core/politics/consts.js';
import { openingLaws } from '../tools/map-convert.js';
import { gather } from '../core/politics/inputs.js';
import { computeClout } from '../core/politics/groups.js';
import { L, NG, MILL } from '../core/politics/consts.js';
import { EXPLAIN } from '../worker/explain/politics.js';
import { tipHtml } from '../ui/kit/tooltip.js';
import { entryHtml } from '../ui/screens/drawer.js';

test('all nine nations open under Traditionalism and Autocracy with restricted rights and trade', async () => {
  const { tables } = await loadTables(['tables', 'aurelith'].map(dir => new URL('../data/' + dir + '/', import.meta.url)));
  const { world } = createSim({ tables, seed: 'opening-laws', startYear: 1836 });
  const info = lawInfo(tables);
  const playable = tables.nations.rows.filter(row => row.playable);
  assert.equal(playable.length, 9);
  assert.equal(playable.filter(row => row.laws.land_reform === 'land_reform.serfdom').length, 6);
  for (const row of playable) {
    const { id, laws } = row;
    const n = tables.nations.index.get(id);
    assert.ok(world.politics.clout[n*NG+MILL] < .05, id+' Industrialists must open below 5%');
    assert.deepEqual(laws, { ...openingLaws(id, row.techs), monetary_standard: row.monetaryStandard }, id);
    assert.equal(row.economicSystem, laws.economic_system);
    assert.equal(row.tariff, laws.tariff);
    assert.equal(row.banking, laws.banking);
    assert.equal(laws.economic_system, 'economic_system.traditional_order');
    assert.equal(laws.franchise, 'franchise.crown_council');
    assert.equal(laws.poor_relief, 'poor_relief.none');
    assert.equal(laws.health_system, 'health_system.none');
    assert.equal(laws.working_hours, 'working_hours.long_hours');
    assert.notEqual(laws.immigration, 'immigration.open_door');
    assert.notEqual(laws.tariff, 'tariff.free_trade_0');
    for (const [g, group] of LG_IDS.entries()) {
      const step = world.politics.law[n * NLG + g];
      assert.equal(info.ids[lawRow(info, g, step)], laws[group], id + ' ' + group);
    }
  }
});

test('Autocracy, Monarchy and Religious Schools change the strength of the right professions', async () => {
  const { tables } = await loadTables(['tables', 'aurelith'].map(dir => new URL('../data/' + dir + '/', import.meta.url)));
  const { world } = createSim({ tables, seed: 'clout', startYear: 1836 });
  const ctx = { tables, world, scratch: {} }, pin = gather(ctx), P = world.politics;
  const n = tables.nations.index.get('ulith'), s = tables.states.index.get(tables.nations.rows[n].capital);
  const pos = id => s * pin.nP + tables.professions.index.get(id);
  const law = (l,v) => { P.law[n*NLG+l] = v; };
  pin.heads.fill(0);
  const measure = id => {
    pin.heads.fill(0);
    const i = pos(id);
    pin.heads[i] = 1; pin.lit[i] = 1; world.households.wl[i] = 20;
    computeClout(ctx,pin);
    const weights = ctx.scratch.politicsWSPG.slice(i*NG,(i+1)*NG);
    return weights.reduce((x,y,g)=>x+y/P.cloutDetail[n*NG+g].modifier,0);
  };
  const near = (x,y) => assert.ok(Math.abs(x-y)<1e-8, x+' vs '+y);
  law(L.FRANCHISE,0);
  near(measure('gentry'),(18+10)*(1+.25+.25+.5));
  near(measure('officers'),18*(1+.25+.5));
  near(measure('proprietors'),18*1.25);
  law(L.FRANCHISE,1);
  near(measure('gentry'),(18+10)*1.5);
  near(measure('officers'),18*1.25);
  law(L.EDUCATION,1); world.schools.size[n]=2;
  near(measure('clergymen'),(18+10)*1.25);
  assert.ok(P.clout[n*NG+5]>0);
  // Identical labour force. Changing profession must change who benefits.
  measure('operatives');
  const union = P.clout[n*NG+3];
  measure('cottagers');
  assert.ok(P.clout[n*NG+3]<union);
  measure('bureaucrats');
  const army = P.clout[n*NG+7], civil = P.clout[n*NG+6];
  law(L.BUREAUCRACY,1); measure('bureaucrats');
  assert.ok(P.clout[n*NG+7]>army);
  law(L.BUREAUCRACY,3); measure('bureaucrats');
  assert.ok(P.clout[n*NG+6]>civil);
  law(L.CHURCH_AND_STATE,0); measure('cottagers');
  const devout = P.clout[n*NG+2];
  law(L.CHURCH_AND_STATE,2); measure('cottagers');
  assert.ok(P.clout[n*NG+2]<devout);
  // A transfer of workers from the land to factories and a shift in owner
  // wealth change clout without any rule setting which group comes first.
  pin.heads.fill(0);
  for (const id of ['gentry','proprietors']) pin.heads[pos(id)] = 1;
  law(L.FRANCHISE,0); law(L.LAND_REFORM,0);
  computeClout(ctx,pin);
  const landed = P.clout[n*NG+1], capital = P.clout[n*NG];
  assert.ok(landed>capital);
  law(L.LAND_REFORM,2); computeClout(ctx,pin);
  assert.ok(P.clout[n*NG+1]<landed);
  world.households.wl[pos('proprietors')] = 40;
  computeClout(ctx,pin);
  assert.ok(P.clout[n*NG]>capital && P.clout[n*NG]>P.clout[n*NG+1]);
});

test('the opening count reconciles supporters, strength and clout in every playable country', async () => {
  const { tables } = await loadTables(['tables', 'aurelith'].map(dir => new URL('../data/' + dir + '/', import.meta.url)));
  const sim = createSim({ tables, seed:'opening', startYear:1836 }), { world } = sim;
  const P = world.politics, ctx = { tables, world, scratch:{} }, pin = gather(ctx);
  const initial = [...P.clout];
  for (const [n,nation] of tables.nations.rows.entries()) {
    if (!nation.playable) continue;
    let population = 0, total = 0;
    for (let s=0;s<pin.nS;s++) if (world.states.nation[s] === n) {
      for (let p=0;p<pin.nP;p++) population += pin.heads[s*pin.nP+p];
      for (let g=0;g<NG;g++) total += P.weightS[s*NG+g];
    }
    assert.equal(P.election[n],-1);
    for (let g=0;g<NG;g++) {
      const i = n*NG+g, d = P.cloutDetail[i];
      const sum = a=>Object.values(a).reduce((x,y)=>x+y,0);
      assert.equal(d.election,0);
      assert.ok(Math.abs(sum(d.professions)/population-P.supporters[i])<1e-10);
      assert.ok(Math.abs((d.wealth+sum(d.effects)+d.election)*d.modifier/total-P.clout[i])<1e-10);
      const e = EXPLAIN.voice({sim},[n,g],'voice:'+n+':'+g);
      assert.equal(e.value,P.clout[i]);
      assert.match(tipHtml(e),/Strength from wealth/);
      assert.match(entryHtml(e),/Last election/);
      if (g===1) {
        assert.match(entryHtml(e),/Aristocrats/);
        assert.match(entryHtml(e),/Autocracy/);
        assert.equal(d.effects.Monarchy>0,nation.governance==='monarchy');
      }
    }
  }
  computeClout(ctx,pin);
  for (let k=0;k<initial.length;k++) assert.ok(Math.abs(initial[k]-P.clout[k])<1e-9,'first count '+k);
});
