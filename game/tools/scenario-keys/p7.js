// Scenario-tool plug-in of package p7 (AI nations, specs/P7-ai.md s.9; tools/scenario-keys/registry.js).
//   key ai { nations: [ids] | "all", difficulty: 0..2 | "gentle" | "standard" | "hard",
//            archetype: { nation: archetypeId }, lead: { nation: interestGroupId | null },
//            spendOverride: { nation: £ per week | null }, override: { nation: { priceRise, lendGrowth, jobless, goldLost } | null } }
//     nations / difficulty fix world.ai.isAI / difficulty (otherwise world.setup decides, R10); lead pins the ruling group
//     over P5's politics.ruling (null = none); spendOverride fixes S of the cash band; override replaces
//     the late central-bank inputs ai.qIn (jobless also replaces P4's unemployment for the AI). All kept in
//     world.ai.override (scenario-only inputs; empty in games).
//   pseudo: ai.ms (mean wall-clock ms of the AI stage so far, outside the world), ai.recentCount[<nation>] (AI reason
//     records kept, last 20), ai.tw.<f>[<nation>][<good>] (trade-watch counters), ai.banOn[<nation>][<good>]
//     (1 while its export ban on the good is in force), ai.bans[<nation>] (its export bans in force),
//     ai.embargoOn[<nation>][<target>] (1 while its embargo is in force), ai.aimed[<nation>] (exceptions aimed at a hegemon / the player).
// Paths: ai.<field>[<nation>] (bandLo, bandHi, band, surplusWeeks, repayPace, ...), ai.units, central.rateTarget[<nation>].
import { registerScenarioKeys } from './registry.js';
import { ARCH_IDS, DIFF } from '../../core/ai/personality.js';
import { syncSetup, AI_TIMING } from '../../core/ai/index.js';

const nIdx = (tables, id, where) => {
  const n = tables.nations.index.get(id);
  if (n === undefined) throw new Error(`ai.${where}: no nation "${id}"`);
  return n;
};

registerScenarioKeys('p7', {
  keys: {
    ai(run, v) {
      const { world, tables } = run.sim, ai = world.ai;
      if (!ai) throw new Error('ai: no world.ai');
      const o = ai.override;
      if (v.nations !== undefined) {
        o.nations = v.nations === 'all' ? tables.nations.rows.map((_, n) => n) : v.nations.map((id) => nIdx(tables, id, 'nations'));
      }
      if (v.difficulty !== undefined) {
        const d = typeof v.difficulty === 'string' ? DIFF.findIndex((x) => x.id === v.difficulty) : v.difficulty;
        if (!(Number.isInteger(d) && d >= 0 && d <= 2)) throw new Error('ai.difficulty: 0..2 or gentle / standard / hard');
        o.difficulty = d;
      }
      for (const [id, a] of Object.entries(v.archetype ?? {})) {
        const i = ARCH_IDS.indexOf(a);
        if (i < 0) throw new Error(`ai.archetype: unknown "${a}"`);
        ai.arch[nIdx(tables, id, 'archetype')] = i;
      }
      for (const [id, g] of Object.entries(v.lead ?? {})) {
        const gi = g === null ? -1 : tables.interest_groups?.index?.get(g);
        if (gi === undefined) throw new Error(`ai.lead: unknown group "${g}"`);
        (o.lead ??= {})[nIdx(tables, id, 'lead')] = gi;
      }
      for (const [id, s] of Object.entries(v.spendOverride ?? {})) {
        const n = nIdx(tables, id, 'spendOverride');
        if (s === null) delete (o.spend ??= {})[n];
        else if (typeof s === 'number' && s >= 0) (o.spend ??= {})[n] = s;
        else throw new Error('ai.spendOverride: £ per week >= 0 or null');
      }
      for (const [id, q] of Object.entries(v.override ?? {})) {
        const n = nIdx(tables, id, 'override');
        if (q === null) { delete (o.q ??= {})[n]; continue; }
        for (const [k, x] of Object.entries(q)) {
          if (!['priceRise', 'lendGrowth', 'jobless', 'goldLost'].includes(k) || typeof x !== 'number') throw new Error(`ai.override: bad "${k}"`);
        }
        (o.q ??= {})[n] = { ...q };
      }
      syncSetup(world, tables);
    },
  },
  pseudo: [
    { re: /^ai\.ms$/, read: () => (AI_TIMING.weeks ? AI_TIMING.ms / AI_TIMING.weeks : 0) },
    { re: /^ai\.recentCount\[(?:nation=)?([\w-]+)\]$/, read(run, m) {
      const n = run.sim.tables.nations.index.get(m[1]);
      return n === undefined ? undefined : run.sim.world.ai?.recent?.[n]?.length ?? 0;
    } },
    { re: /^ai\.tw\.(\w+)\[(?:nation=)?([\w-]+)\]\[(?:good=)?([\w-]+)\]$/, read(run, m) {
      const { world, tables } = run.sim, n = tables.nations.index.get(m[2]), g = tables.goods.index.get(m[3]);
      const a = world.ai?.tw?.[m[1]];
      return !a || n === undefined || g === undefined ? undefined : a[n * world.dims.nGoods + g];
    } },
    { re: /^ai\.banOn\[(?:nation=)?([\w-]+)\]\[(?:good=)?([\w-]+)\]$/, read(run, m) {   // 1 while its export ban on the good is in force
      const ov = run.sim.world.trade?.overrides ?? [];
      return ov.some((o) => o.kind === 'export_ban' && o.nation === m[1] && o.good === m[2] && (o.state ?? null) === null) ? 1 : 0;
    } },
    { re: /^ai\.embargoOn\[(?:nation=)?([\w-]+)\]\[(?:nation=)?([\w-]+)\]$/, read(run, m) {   // 1 while its embargo on the other nation is in force (P7b)
      return (run.sim.world.trade?.overrides ?? []).some((o) => o.kind === 'embargo' && o.nation === m[1] && o.target === m[2] && (o.good ?? null) === null) ? 1 : 0;
    } },
    { re: /^ai\.aimed\[(?:nation=)?([\w-]+)\]$/, read(run, m) {                         // exceptions the nation aims at a hegemon / the player (P7b)
      const n = run.sim.tables.nations.index.get(m[1]);
      return n === undefined ? undefined : (run.sim.world.ai?.aimed ?? []).filter((x) => x.n === n).length;
    } },
    { re: /^ai\.bans\[(?:nation=)?([\w-]+)\]$/, read(run, m) {                          // export bans of the nation in force
      return (run.sim.world.trade?.overrides ?? []).filter((o) => o.kind === 'export_ban' && o.nation === m[1]).length;
    } },
  ],
  checks: [],
});
