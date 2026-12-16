// Scenario-tool plug-in of the wave-0 lead: keys for the shared stores (tools/scenario-keys/registry.js).
//   setup { player: nationId | null, difficulty: 0..3 }  world.setup (R10; the game's own command is P6-paths' progress_setup)
import { registerScenarioKeys } from './registry.js';

registerScenarioKeys('lead', {
  keys: {
    setup(run, v) {
      const { world, tables } = run.sim;
      if (v.player !== undefined) {
        const n = v.player === null ? -1 : tables.nations.index.get(v.player);
        if (n === undefined) throw new Error(`setup: no nation "${v.player}"`);
        world.setup.player = n;
      }
      if (v.difficulty !== undefined) {
        if (!(Number.isInteger(v.difficulty) && v.difficulty >= 0 && v.difficulty <= 3)) throw new Error('setup: difficulty 0..3');
        world.setup.difficulty = v.difficulty;
      }
    },
  },
});
