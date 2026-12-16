// Stage 10, AI desks (weekly; each nation on its own week offsets, specs/P7-ai.md s.3). The AI only issues commands:
// ctx.issue(cmd) queues into sim.inbox, applied at the start of next week (stage 0). Package P7a: core/ai/*.

import { initAi as init, runAiStage } from '../ai/index.js';

/** P7 adds no command of its own: set_repay / repay_now are P5-budget's (R14); the desks issue existing commands. */
export const COMMANDS = {};

/** initAi(world, tables, rng): createSim last (world.ai, R10 / R21). */
export function initAi(world, tables, rng) { init(world, tables, rng); }

/** runAi(ctx): AI desks. */
export const runAi = runAiStage;
