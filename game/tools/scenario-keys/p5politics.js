// Scenario-tool plug-in of package p5politics (specs/P5-politics.md s.15.0; tools/scenario-keys/registry.js).
//   laws    { <nation>: { <lawGroup>: <law id | short id> } }  through set_law (no campaign, no lock). The tool's own
//           law keys (economicSystem, planOrder, decrees, storeOrders, banking, monetaryStandard) are left to it.
//   politics { fix: { clout: { <nation>: [6] | { <group>: x } }, approval: (same), jobless | unrest | bread: { <state>: x },
//              heads | income | lsr: { <state>: { <profession> | "*": x } } },   (lsr: living-standard ratio, the wage term)     fixed inputs (null / absent = computed;
//              later blocks merge), window: { <nation>: [<lawGroup>] } (open 52 weeks), human: [<nation>] (R10:
//              world.setup.player = the first, [] = none) }
//   diplo   { rel: { "<a>|<b>": x }, agree: { "<a>|<b>": treaty | pact | union } }   symmetric
//   inbox   [ { kind, nation, args } ]   commands queued for the next week's stage 0 (the game's own handling:
//           rejections become alerts 'command-rejected', not a stopped run)
// Pseudo paths: politics.campaign.<progress|paidWeeks|unpaid|spent|phase|setbacks|checks>[<nation>], politics.odds.<S|W|pass|adv|stall|debate|win|interval>[<nation>]
// (the running campaign), diplo.lendOpen[<m>][<n>], tariff.rate[<importer>][<exporter>][<good>],
// rejected.<code> (count of command-rejected alerts with that code). Checks: law-mirror, clout-sum, ranges, one-campaign.
import { registerScenarioKeys } from './registry.js';
import { G, NG } from '../../core/politics/consts.js';
import { lawInfo, lawGroupOf, stepOfId, openWindow } from '../../core/politics/laws.js';
import { odds } from '../../core/politics/campaigns.js';
import { ensureTurmoil } from '../../core/politics/unrest.js';
import { lendOpen } from '../../core/politics/diplomacy.js';
import { tariffRate } from '../../core/trade/tariffs.js';
import { POLITICS_CHECKS } from '../../core/politics/checks.js';
import { COMMAND_HANDLERS } from '../../core/tick.js';
import { dateOf } from '../../core/state.js';

const TOOL_LAW_KEYS = new Set(['economicSystem', 'planOrder', 'decrees', 'storeOrders', 'banking', 'monetaryStandard']);
const idx = (tables, t, id, what) => {
  const i = tables[t]?.index.get(id);
  if (i === undefined) throw new Error(`${what}: unknown ${t.slice(0, -1)} "${id}"`);
  return i;
};
const need = (run) => { if (!run.sim.world.politics) throw new Error('politics: no laws table (politics is off)'); return run.sim.world.politics; };

/** A between-weeks ctx: only 'command-rejected' alerts stop the run; other alerts go to the world. */
function toolCtx(run) {
  const { sim } = run;
  return { tables: sim.tables, world: sim.world, rng: sim.rng, date: dateOf(sim.world.week, sim.world.startYear), scratch: {},
    handlers: COMMAND_HANDLERS,
    reason() {}, alert(a) {
      if (a.kind === 'command-rejected') throw new Error(`command rejected: ${a.code}`);
      sim.world.alerts.push({ week: sim.world.week, ...a });
    } };
}

function fixArr(P, key, len) {
  P.fix ??= {};
  if (!P.fix[key] || P.fix[key].length !== len) P.fix[key] = new Float64Array(len).fill(NaN);
  return P.fix[key];
}

function setGroups(arr, n, v, what) {
  if (Array.isArray(v)) {
    if (v.length !== NG) throw new Error(`${what}: needs ${NG} values (group order ${G.join(', ')})`);
    v.forEach((x, g) => { arr[n * NG + g] = x === null ? NaN : x; });
  } else for (const [gid, x] of Object.entries(v)) {
    const g = G.indexOf(gid);
    if (g < 0) throw new Error(`${what}: unknown group "${gid}"`);
    arr[n * NG + g] = x === null ? NaN : x;
  }
}

registerScenarioKeys('p5politics', {
  keys: {
    laws(run, v) {
      const { tables } = run.sim;
      if (!run.sim.world.politics) return;
      const info = lawInfo(tables), ctx = toolCtx(run);
      for (const [nation, l] of Object.entries(v)) {
        idx(tables, 'nations', nation, 'laws');
        for (const [key, id] of Object.entries(l)) {
          if (TOOL_LAW_KEYS.has(key)) continue;
          const lg = lawGroupOf(key);
          if (lg < 0) throw new Error(`laws ${nation}: unknown law group "${key}"`);
          if (stepOfId(info, lg, id) < 0) throw new Error(`laws ${nation}: unknown ${key} law "${id}"`);
          COMMAND_HANDLERS.set_law(ctx, { kind: 'set_law', nation, args: { lawGroup: key, step: id }, seq: -1 });
        }
      }
    },
    politics(run, v) {
      const { world, tables } = run.sim, P = need(run);
      const nN = world.dims.nNations, nS = world.dims.nStates, nP = Math.max(1, tables.professions?.rows?.length ?? 0);
      const fx = v.fix ?? {};
      for (const key of ['clout', 'approval']) {
        if (!fx[key]) continue;
        const arr = fixArr(P, key, nN * NG);
        for (const [nation, x] of Object.entries(fx[key])) setGroups(arr, idx(tables, 'nations', nation, `fix.${key}`), x, `fix.${key}`);
        for (let i = 0; i < arr.length; i++) if (!Number.isNaN(arr[i])) P[key][i] = arr[i];   // seen at once (week-0 commands)
      }
      for (const key of ['jobless', 'unrest', 'bread']) {
        if (!fx[key]) continue;
        const arr = fixArr(P, key, nS);
        for (const [state, x] of Object.entries(fx[key])) arr[idx(tables, 'states', state, `fix.${key}`)] = x === null ? NaN : Number(x);
        if (key === 'unrest') {     // turmoil is the radical share: pin every group of the state to it at once (the month ends keep it there)
          ensureTurmoil(P, nS, nP);
          for (let s = 0; s < nS; s++) if (!Number.isNaN(arr[s])) { for (let p = 0; p < nP; p++) { P.rad[s * nP + p] = Math.min(100, Math.max(0, arr[s])) / 100; P.loy[s * nP + p] = 0; } P.unrest[s] = Math.min(100, Math.max(0, arr[s])); P.loyal[s] = 0; }
        }
      }
      for (const key of ['heads', 'income', 'lsr']) {
        if (!fx[key]) continue;
        const arr = fixArr(P, key, nS * nP);
        for (const [state, profs] of Object.entries(fx[key])) {
          const s = idx(tables, 'states', state, `fix.${key}`);
          if ('*' in profs) for (let p = 0; p < nP; p++) arr[s * nP + p] = profs['*'] === null ? NaN : profs['*'];
          for (const [pid, x] of Object.entries(profs)) {
            if (pid === '*') continue;
            arr[s * nP + idx(tables, 'professions', pid, `fix.${key}`)] = x === null ? NaN : x;
          }
        }
      }
      for (const [nation, lgs] of Object.entries(v.window ?? {})) {
        const n = idx(tables, 'nations', nation, 'window');
        for (const id of lgs) {
          const lg = lawGroupOf(id);
          if (lg < 0) throw new Error(`window ${nation}: unknown law group "${id}"`);
          openWindow(P, n, lg, world.week);
        }
      }
      if (v.human) world.setup.player = v.human.length ? idx(tables, 'nations', v.human[0], 'human') : -1;
    },
    diplo(run, v) {
      const { world, tables } = run.sim, D = world.diplo, nN = world.dims.nNations;
      const pair = (k) => { const [a, b] = k.split('|'); return [idx(tables, 'nations', a, 'diplo'), idx(tables, 'nations', b, 'diplo')]; };
      for (const [k, x] of Object.entries(v.rel ?? {})) { const [a, b] = pair(k); D.rel[a * nN + b] = D.rel[b * nN + a] = x; }
      for (const [k, kind] of Object.entries(v.agree ?? {})) {
        const [a, b] = pair(k), lvl = ['none', 'treaty', 'pact', 'union'].indexOf(kind);
        if (lvl < 0) throw new Error(`diplo.agree: unknown kind "${kind}"`);
        D.agree[a * nN + b] = D.agree[b * nN + a] = lvl;
        D.pact[a * nN + b] = D.pact[b * nN + a] = lvl > 0 ? 1 : 0;
      }
    },
    inbox(run, v) {
      for (const c of v) run.sim.inbox.push({ args: {}, seq: -1, src: 'scenario', ...c });
    },
  },
  pseudo: [
    { re: /^politics\.campaign\.(progress|paidWeeks|unpaid|spent|phase|setbacks|checks)\[(?:nation=)?([\w-]+)\]$/, read(run, m) {
      const { world, tables } = run.sim, n = tables.nations.index.get(m[2]);
      if (!world.politics || n === undefined) return undefined;
      return world.politics.campaign[n]?.[m[1]] ?? 0;
    } },
    { re: /^politics\.odds\.(S|W|pass|adv|stall|debate|win|interval)\[(?:nation=)?([\w-]+)\]$/, read(run, m) {
      const { world, tables } = run.sim, n = tables.nations.index.get(m[2]), c = world.politics?.campaign[n];
      if (!c) return undefined;
      return odds(world, tables, n, c.lg, c.target, c)[m[1]];
    } },
    { re: /^diplo\.lendOpen\[(?:nation=)?([\w-]+)\]\[(?:nation=)?([\w-]+)\]$/, read(run, m) {
      const { world, tables } = run.sim, a = tables.nations.index.get(m[1]), b = tables.nations.index.get(m[2]);
      if (a === undefined || b === undefined) return undefined;
      return lendOpen(world, a, b) ? 1 : 0;
    } },
    { re: /^tariff\.rate\[(?:nation=)?([\w-]+)\]\[(?:nation=)?([\w-]+)\]\[(?:good=)?([\w-]+)\]$/, read(run, m) {
      const { world, tables } = run.sim;
      const a = tables.nations.index.get(m[1]), b = tables.nations.index.get(m[2]), g = tables.goods.index.get(m[3]);
      if (a === undefined || b === undefined || g === undefined) return undefined;
      return tariffRate(world, tables, a, b, g);
    } },
    { re: /^rejected\.([\w-]+)$/, read(run, m) {
      return run.sim.world.alerts.filter((a) => a.kind === 'command-rejected' && a.code === m[1]).length;
    } },
  ],
  checks: [...POLITICS_CHECKS],
});
