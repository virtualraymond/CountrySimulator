// Scenario-tool plug-in of package p6paths (tools/scenario-keys/registry.js; P6-paths spec s.1, s.11).
//   key progress {
//     feed:       { <field>: { <nation>: value | null } }   set progress.feed.<field>[nation] and PIN it (feeds.weekly
//                 leaves a pinned value alone; null unpins). Fields: unemp unrest literacy pop workers wkInc inc
//                 spendWeek famineShare greatWorks. (A plain `set progress.feed...` is overwritten by next week's feed.)
//     regimeFell: { <nation>: how }                         progress.feed.regimeFell = 1, regimeHow = how (0 fell,
//                 1 charter, 2 crushed): consumed by this week's regimeCheck (P5 stand-in)
//     defaults:   [{ nation, kind: 'reschedule'|'partial'|'full' }]   bonds.defaultOn(ctx, n, kind), the real P3 path
//   }
//   pseudo: progress.over.kind | .week | .nation (n/a while the game runs; nation as an index, -1 = none)
//           progress.eff[<building id>]  effective levels of a public building (levels x run x staffFill x inFactor)
import { registerScenarioKeys } from './registry.js';
import { FEED_FIELDS } from '../../core/progress/init.js';
import * as bonds from '../../core/finance/bonds.js';
import { dateOf } from '../../core/state.js';
import { effOf } from '../../core/progress/public.js';

const nationOf = (run, id, what) => {
  const n = run.sim.tables.nations.index.get(id);
  if (n === undefined) throw new Error(`${what}: no nation "${id}"`);
  return n;
};

registerScenarioKeys('p6paths', {
  keys: {
    progress(run, v) {
      const { world, tables, rng } = run.sim, P = world.progress;
      if (!P) throw new Error('progress: world.progress missing');
      for (const [field, per] of Object.entries(v.feed ?? {})) {
        if (!FEED_FIELDS.includes(field)) throw new Error(`progress.feed: unknown field "${field}" (${FEED_FIELDS.join(', ')})`);
        for (const [id, x] of Object.entries(per)) {
          const n = nationOf(run, id, `progress.feed.${field}`);
          if (x === null) { P.pin[field][n] = 0; continue; }
          if (typeof x !== 'number') throw new Error(`progress.feed.${field}[${id}]: needs a number`);
          P.feed[field][n] = x; P.pin[field][n] = 1;
        }
      }
      for (const [id, how] of Object.entries(v.regimeFell ?? {})) {
        const n = nationOf(run, id, 'progress.regimeFell');
        P.feed.regimeFell[n] = 1; P.feed.regimeHow[n] = Number(how) || 0;
      }
      if (v.defaults?.length) {
        if (!world.credit) throw new Error('progress.defaults: finance is off');
        const ctx = { tables, world, rng, date: dateOf(world.week, world.startYear), scratch: {},
          reason(r) { (run.setupReasons ??= []).push({ week: world.week, ...r }); },
          alert(a) { world.alerts.push({ week: world.week, ...a }); } };
        for (const d of v.defaults) {
          if (!['reschedule', 'partial', 'full'].includes(d.kind)) throw new Error(`progress.defaults: bad kind "${d.kind}"`);
          bonds.defaultOn(ctx, nationOf(run, d.nation, 'progress.defaults'), d.kind);
        }
      }
    },
  },
  pseudo: [
    { re: /^progress\.eff\[([^\]]+)\]$/, read(run, m) {
      const { world, tables } = run.sim, b = world.buildings.findIndex((x) => x.id === m[1]);
      return b < 0 ? undefined : effOf(world, tables, b);
    } },
    { re: /^progress\.over\.(kind|week|nation)$/, read(run, m) {
      const o = run.sim.world.progress?.over;
      return o ? o[m[1]] : undefined;
    } },
  ],
  checks: [],
});
