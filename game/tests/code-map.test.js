// The code map (docs/ledger/map/code-*.md) stays a living index: every code file has a line, every named path exists.
// Fix by editing the area page that owns the folder (see docs/ledger/map/CODE.md). Skips where the map folder is absent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { checkMap, DEFAULT_MAP_DIR } from '../tools/map-check.mjs';

test('code map lists every code file and only files that exist', { skip: !existsSync(DEFAULT_MAP_DIR) && 'map folder not found' }, () => {
  const r = checkMap();
  assert.deepEqual(r.unlisted, [], 'code files with no line in docs/ledger/map/code-*.md');
  assert.deepEqual(r.gone, [], 'map lines naming files that no longer exist');
});
