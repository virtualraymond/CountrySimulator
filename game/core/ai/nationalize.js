// Nationalisation desk (design/ownership-investment.md "Owners"; V3 common/ai_strategies/00_default_strategy.txt nationalization_desire:
// 0, +100 under law_command_economy, so V3's AI nationalises only under Command Economy). Monthly, the AI issues the player's
// nationalize command for each building fiscal/nationalize.js aiPlan picks (5 levels a building, unpaid under 10% radicals, paid from
// 10% while half the treasury stays, none from 30%), each with a reason.

import { aiPlan } from '../fiscal/nationalize.js';
import { aiReason } from './reasons.js';
import { issue } from './util.js';

/** cost(ctx, n) -> work units of one run. */
export const cost = (ctx, n) => (ctx.world.nations.econ?.[n] === 3 ? 2 : 0);

/** run(ctx, n) -> work units used. */
export function run(ctx, n) {
  const { world, tables } = ctx;
  if (world.nations.econ?.[n] !== 3) return 0;
  const plan = aiPlan(world, tables, n);
  for (const p of plan) {
    if (issue(ctx, n, 'nationalize', { building: p.building, levels: p.levels, paid: p.paid })) {
      aiReason(ctx, n, 'cabinet', p.paid ? 'nationalize' : 'nationalize_unpaid', { target: { type: 'building', id: p.building }, amount: p.levels,
        because: [{ factor: 'command_economy', value: 1 }, { factor: 'levels', value: p.levels }] });
    }
  }
  return 2;
}
