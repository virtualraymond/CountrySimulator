import { ARCH_IDS, DEFAULT_ARCH, archRow, DIFF, TEMPER } from '../core/ai/personality.js';

// Pass the existing tuning data unchanged, including the test-model fallback.
export function leadershipInputs({world:w,tables}) {
  const a=w.ai, o=a.override??{}, setup=w.setup??{};
  const fallback={};
  for (const id of ARCH_IDS)
    if (!tables.archetypes?.index?.has(id)) fallback[id]=archRow(tables,id);
  return {
    ids:ARCH_IDS, defaultArch:DEFAULT_ARCH, fallback, temper:TEMPER, diff:DIFF,
    player:setup.player, difficulty:setup.difficulty, forcedDifficulty:o.difficulty,
    nations:Array.isArray(o.nations)?o.nations:null,
    arch:Array.from(a.arch), lead:Array.from(a.lead),
    ruling:w.politics?.ruling?Array.from(w.politics.ruling):null,
    forcedLead:o.lead?Array.from(a.lead,(_,n)=>o.lead[n]??null):null
  };
}

export function applySetup({world:w},result) {
  w.ai.isAI.set(result.isAI);
  w.ai.difficulty=result.difficulty;
}

// Replay leadership changes after record keeping, in nation order. Each
// desk receives the same cached object for its nation throughout this week.
export function applyLeadership(ctx,result) {
  const w=ctx.world, a=w.ai;
  for (const {n,group,alert} of result.changes) {
    a.leadPrev[n]=a.lead[n];
    a.lead[n]=group;
    a.leadSince[n]=w.week;
    ctx.alert(alert);
  }
  const cache=[];
  return n=>cache[n]??={...result.dials[result.index[n]]};
}
