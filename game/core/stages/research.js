// Research stage (P6-research s.1, s.7): month end in the politics slot, after the trade book roll and before
// politics (tick.js runPoliticsSlot), so a tech learned this month gates laws at once. Commands apply between weeks
// and never move money (buyLicence only queues an order; month end pays).

import { initResearch as init, monthly, QUEUE } from '../research/research.js';
import { treeOf } from '../research/tree.js';
import { MODES } from '../research/licences.js';
import { upgradeAfterLearning, ownersAfterLearning } from '../research/automethods.js';

function reject(ctx, cmd, code) { ctx.alert({ kind: 'command-rejected', command: cmd.kind, code }); }
function nationOf(ctx, cmd) {
  const n = ctx.tables.nations.index.get(cmd.nation);
  if (n === undefined) { reject(ctx, cmd, 'unknown_nation'); return -1; }
  return n;
}
/** techOf(ctx, id) -> index of a research tech (a row with a tier), or -1. */
function techOf(ctx, id) {
  const t = ctx.tables.techs?.index.get(id);
  return t !== undefined && treeOf(ctx.tables).real[t] ? t : -1;
}

export const COMMANDS = {
  /** researchQueue { ids: [<= 4 tech ids] }: replaces the queue. Unknown or known tech -> 'tech'; more than 4 -> 'queue'. */
  researchQueue(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const R = ctx.world.research, ids = cmd.args?.ids;
    if (!R || !Array.isArray(ids)) return reject(ctx, cmd, 'queue');
    if (ids.length > QUEUE) return reject(ctx, cmd, 'queue');
    const nT = treeOf(ctx.tables).nT, ts = [];
    for (const id of ids) {
      const t = techOf(ctx, id);
      if (t < 0 || ctx.world.nations.tech[n * nT + t] === 1) return reject(ctx, cmd, 'tech');
      ts.push(t);
    }
    R.queue.fill(-1, n * QUEUE, (n + 1) * QUEUE);
    ts.forEach((t, k) => { R.queue[n * QUEUE + k] = t; });
    R.idle[n] = 0;
  },
  /** setResearchAuto { on }: auto-pick the cheapest researchable tech when the queue is empty. */
  setResearchAuto(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    if (!ctx.world.research) return reject(ctx, cmd, 'research');
    ctx.world.research.auto[n] = cmd.args?.on ? 1 : 0;
  },
  /** setAutoMethods { on }: every tech learned moves the nation's buildings to the newest method it opens (research/automethods.js). */
  setAutoMethods(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const R = ctx.world.research;
    if (!R) return reject(ctx, cmd, 'research');
    if (!R.autoPM) { if (!cmd.args?.on) return; R.autoPM = new Uint8Array(ctx.world.dims.nNations); }
    R.autoPM[n] = cmd.args?.on ? 1 : 0;
  },
  /** buyLicence { tech, seller, mode: 'sum' | 'royalty' }: queues an order for month end (s.5). */
  buyLicence(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const R = ctx.world.research;
    if (!R) return reject(ctx, cmd, 'research');
    const t = techOf(ctx, cmd.args?.tech);
    if (t < 0) return reject(ctx, cmd, 'tech');
    const m = ctx.tables.nations.index.get(cmd.args?.seller);
    if (m === undefined || m === n) return reject(ctx, cmd, 'seller');
    const mode = cmd.args?.mode ?? 'sum';
    if (!MODES.includes(mode)) return reject(ctx, cmd, 'mode');
    R.orders.push({ nation: n, tech: t, seller: m, mode, seq: R.orderSeq++ });
  },
};

/** initResearch(world, tables): createSim after fiscal.init (finance on or off). */
export function initResearch(world, tables) { init(world, tables); }

/** runResearch(ctx): month-end research (s.4). A tech learned moves buildings up its ladder here and only here: the player's
 * auto-upgrade toggle first, then the owners' one-time choice (research/automethods.js; Raymond 18 Dec 2026). */
export function runResearch(ctx) {
  const R = ctx.world.research, A = R?.autoPM, tech = ctx.world.nations.tech;
  if (!tech || !ctx.tables.methods) { monthly(ctx); return; }
  const old = tech.slice(), nT = treeOf(ctx.tables).nT, nN = ctx.tables.nations.rows.length;
  monthly(ctx);
  for (let n = 0; n < nN; n++) {   // research and licences settled this month end
    const learned = new Set();
    for (let t = 0; t < nT; t++) if (!old[n * nT + t] && tech[n * nT + t] === 1) learned.add(ctx.tables.techs.rows[t].id);
    if (!learned.size) continue;
    if (A?.[n]) upgradeAfterLearning(ctx, n, learned);
    ownersAfterLearning(ctx, n, learned);
  }
}
