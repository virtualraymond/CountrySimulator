// Progress commands (P6-paths spec s.9; R10, R11). Stage 0; they never move money.
//   progress_setup { difficulty: 'gentle'|'standard'|'hard'|'sealed' (or 0..3), player: nationId | null }
//     week 0 only ('late'), except taking over a nation when none is the player's yet; writes world.setup (R10: P7 and the card store read it).
//   choose_path { set: 'A'|'B' }  archetype >= 0 ('no_archetype'), fork -1 ('chosen'), 1851-1865 ('window').
// set_service_funding is dropped (R11: P5-budget set_spending); event_choose lives in core/events/cards.js (R9).

import { FORK_FROM, FORK_TO } from './paths.js';

export const DIFFICULTY = Object.freeze(['gentle', 'standard', 'hard', 'sealed']);

function reject(ctx, cmd, code) {
  ctx.alert({ kind: 'command-rejected', command: cmd.kind, code });
}

export const COMMANDS = {
  progress_setup(ctx, cmd) {
    const { world, tables } = ctx, a = cmd.args ?? {};
    // after week 0 only the topbar's "take over" passes: { player: <nation> } alone, while no player is set (night 3: it was
    // rejected 'late', so the AI kept running a nation the player had taken over)
    const takeOver = a.difficulty === undefined && a.player != null && (world.setup?.player ?? -1) < 0;
    if (world.week !== 0 && !takeOver) return reject(ctx, cmd, 'late');
    let d;
    if (a.difficulty !== undefined) {
      d = typeof a.difficulty === 'number' ? a.difficulty : DIFFICULTY.indexOf(a.difficulty);
      if (!(Number.isInteger(d) && d >= 0 && d < DIFFICULTY.length)) return reject(ctx, cmd, 'bad_difficulty');
    }
    let p;
    if (a.player !== undefined) {
      p = a.player === null ? -1 : tables.nations.index.get(a.player);
      if (p === undefined) return reject(ctx, cmd, 'unknown_nation');
    }
    if (d !== undefined) world.setup.difficulty = d;
    if (p !== undefined) world.setup.player = p;
  },

  choose_path(ctx, cmd) {
    const { world, tables, date } = ctx, P = world.progress;
    const n = tables.nations.index.get(cmd.nation);
    if (n === undefined) return reject(ctx, cmd, 'unknown_nation');
    const set = cmd.args?.set;
    if (set !== 'A' && set !== 'B') return reject(ctx, cmd, 'bad_set');
    if (!P || P.archetype[n] < 0) return reject(ctx, cmd, 'no_archetype');
    if (P.fork[n] >= 0) return reject(ctx, cmd, 'chosen');
    const year = date?.year ?? world.startYear + Math.floor(world.week / 52);
    if (year < FORK_FROM || year > FORK_TO) return reject(ctx, cmd, 'window');
    P.fork[n] = set === 'B' ? 1 : 0;
    P.forkWeek[n] = world.week;
    ctx.reason({ kind: 'path', actor: { type: 'nation', id: cmd.nation }, act: 'fork', amount: P.fork[n],
      because: [{ factor: 'chosen', value: set }] });
  },
};
