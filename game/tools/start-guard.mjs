// The start tools edit the rule-set start (data/aurelith start*.json as start-chain and its followers build it).
// tools/start-settle.mjs turns that into a settled start and keeps the rule-set copy in data/aurelith/rule-start/.
// A start tool run on a settled start would edit two years of play: it stops and says how to put the rule-set start back.
import fs from 'node:fs';
import path from 'node:path';

export const RULE_START = 'data/aurelith/rule-start';

export function settledWeeks(game) {
  const f = path.join(game, 'data/aurelith/startMeta.json');
  if (!fs.existsSync(f)) return 0;
  return +(JSON.parse(fs.readFileSync(f, 'utf8')).rows?.[0]?.settledWeeks ?? 0) || 0;
}

export function ruleSetStartOnly(game, tool) {
  const w = settledWeeks(game);
  if (w > 0) throw new Error(`${tool}: data/aurelith holds a settled start (${w} weeks). Put the rule-set start back with `
    + '`node tools/start-settle.mjs --unsettle`, run the start tools, then `node tools/start-settle.mjs` again.');
}
