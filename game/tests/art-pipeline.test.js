// Art pipeline: tools/art/make_web.py and art/manifest.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const GAME = join(dirname(fileURLToPath(import.meta.url)), '..');
const ART = join(GAME, 'art');
const SCRIPT = join(GAME, 'tools', 'art', 'make_web.py');

// Width and height from a WebP header (VP8, VP8L or VP8X), no image library needed.
function webpSize(buf) {
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buf.toString('ascii', 8, 12), 'WEBP');
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X') return [1 + buf.readUIntLE(24, 3), 1 + buf.readUIntLE(27, 3)];
  if (chunk === 'VP8L') {
    const b = buf.readUInt32LE(21);
    return [1 + (b & 0x3fff), 1 + ((b >> 14) & 0x3fff)];
  }
  if (chunk === 'VP8 ') return [buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff];
  throw new Error('unknown WebP chunk ' + chunk);
}

function python() {
  for (const cmd of ['python', 'python3', 'py']) {
    const r = spawnSync(cmd, ['-c', 'from PIL import features; print(features.check("webp"))'], { encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim() === 'True') return cmd;
  }
  return null;
}

test('art manifest matches the files on disk', { skip: !existsSync(join(ART, 'manifest.json')) && 'art/ not generated (run python tools/art/make_web.py)' }, () => {
  const man = JSON.parse(readFileSync(join(ART, 'manifest.json'), 'utf8'));
  assert.equal(man.format, 'lon-art');
  const buildings = JSON.parse(readFileSync(join(GAME, 'data/tables/buildings.json'), 'utf8'));
  const panoramas = new Set([...buildings.rows.map(row => row.id), 'plots']
    .map(type => 'action-reg-vignettes-pan-' + type));
  assert.deepEqual(man.uses.registryPanorama, [384]);
  const ids = new Set();
  let bytes = 0;
  for (const img of man.images) {
    assert.ok(!ids.has(img.id), 'duplicate id ' + img.id);
    ids.add(img.id);
    assert.ok(img.source && /^[0-9a-f]{64}$/.test(img.sourceHash), img.id + ' source');
    const byUse = {};
    for (const f of img.files) {
      const buf = readFileSync(join(ART, f.file));
      assert.equal(buf.length, f.bytes, f.file + ' bytes');
      assert.equal(createHash('sha256').update(buf).digest('hex'), f.hash, f.file + ' hash');
      assert.deepEqual(webpSize(buf), [f.width, f.height], f.file + ' size');
      assert.equal(f.width, f.capped ? Math.min(f.capped, img.sourceSize[0]) : (man.sizeOverrides?.[`${img.category}/${f.use}`] ?? man.uses[f.use])[f.scale - 1], f.file + ' width');
      (byUse[f.use] ??= {})[f.scale] = f;
      bytes += f.bytes;
    }
    for (const [use, s] of Object.entries(byUse)) {
      if (use === 'registryPanorama') {
        assert.ok(panoramas.delete(img.id), 'unexpected Registry panorama ' + img.id);
        assert.equal(img.category, 'registry');
        assert.equal(img.files.length, 1);
        assert.equal(s[1].file, `registry/${img.id}-384.webp`);
        assert.deepEqual([s[1].width, s[1].height], [384, 96]);
        continue;
      }
      if (use === 'nativeAction') {
        assert.equal(img.category, 'buildingactions');
        assert.equal(img.alpha, true, img.id + ' transparent corners');
        assert.deepEqual(Object.values(s).map(f => [f.width, f.height]), [[48, 48], [96, 96]]);
        for (const f of Object.values(s))
          assert.equal(readFileSync(join(ART, f.file)).toString('ascii', 12, 16), 'VP8L');
      }
      if (use === 'nativeBuilding') {
        assert.equal(img.category, 'bicons');
        assert.deepEqual(Object.values(s).map(f => f.width), [176, 236]);
        for (const f of Object.values(s))
          assert.equal(readFileSync(join(ART, f.file)).toString('ascii', 12, 16), 'VP8L');
        continue;
      }
      assert.ok(s[1] && s[2], `${img.id} ${use} needs 1x and 2x`);
    }
  }
  assert.deepEqual([...panoramas], [], 'missing Registry panoramas');
  assert.equal(bytes, man.totals.bytes);
  assert.ok(man.totals.bytes < 40 * 1048576, 'all art under 40 MB');
  assert.ok(man.totals.firstScreenBytes < 6 * 1048576, 'all icon and emblem art under 6 MB');
});

const py = python();
test('market goods and building actions are centred at every published size', { skip: !py && 'Python with Pillow WebP not found' }, () => {
  const check = spawnSync(py, ['-c', `
import json, sys
from pathlib import Path
from PIL import Image
game = Path(sys.argv[1])
art = game / 'art'
images = json.loads((art / 'manifest.json').read_text(encoding='utf8'))['images']
goods = json.loads((game / 'data/tables/goods.json').read_text(encoding='utf8'))['rows']
expected = {'g-' + ('sulfur' if g['id'] == 'sulphur' else g['id']) for g in goods}
assert {i['id'] for i in images if i.get('marketGood')} == expected
for i in images:
    if not i.get('marketGood') and i['category'] != 'buildingactions':
        continue
    for f in i['files']:
        with Image.open(art / f['file']) as image:
            mask = image.getchannel('A').point([0]*128 + [255]*128)
            l, t, r, b = mask.getbbox()
            assert image.width == image.height == l+r == t+b, f['file']
            assert not mask.getpixel((0, 0)), f['file']
            if i.get('marketGood'):
                assert min(l, t) > 0, f['file']
`, GAME], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);
});

test('make_web.py: sizes, no upscaling, re-run skips, masters untouched', { skip: !py && 'Python with Pillow WebP not found' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'lon-art-'));
  try {
    const masters = join(dir, 'masters'), out = join(dir, 'out');
    mkdirSync(join(masters, 'goods'), { recursive: true });
    mkdirSync(join(masters, 'title'), { recursive: true });
    const mk = spawnSync(py, ['-c', `
from PIL import Image
Image.new('RGBA', (200, 200), (180, 120, 40, 128)).save(r'${join(masters, 'goods', 'g-test.png')}')
Image.new('RGB', (1500, 900), (20, 40, 80)).save(r'${join(masters, 'title', 'title.png')}')
`], { encoding: 'utf8' });
    assert.equal(mk.status, 0, mk.stderr);
    writeFileSync(join(masters, 'manifest.json'), JSON.stringify([
      { name: 'g-test', category: 'goods', master: 'goods/g-test.png' },
      { name: 'title', category: 'title', master: 'title/title.png' },
    ]));
    const before = createHash('sha256').update(readFileSync(join(masters, 'goods', 'g-test.png'))).digest('hex');
    const run = () => spawnSync(py, [SCRIPT, '--masters', masters, '--out', out], { encoding: 'utf8' });

    const r1 = run();
    assert.equal(r1.status, 0, r1.stderr);
    const m1 = readFileSync(join(out, 'manifest.json'), 'utf8');
    const man = JSON.parse(m1);
    const g = man.images.find((i) => i.id === 'g-test');
    assert.equal(g.alpha, true);
    // 200 px master: icon 48/96 made, card 150/300 capped at 200 (never upscaled).
    assert.deepEqual(g.files.map((f) => [f.use, f.width, f.capped ?? null]),
      [['icon', 48, null], ['icon', 96, null], ['card', 150, null], ['card', 200, 300]]);
    const t = man.images.find((i) => i.id === 'title');
    assert.deepEqual(t.files.map((f) => [f.width, f.height]), [[1280, 768], [1500, 900]]);
    assert.match(r1.stdout, /capped/);

    const r2 = run();
    assert.equal(r2.status, 0, r2.stderr);
    assert.match(r2.stdout, /made 0, unchanged 2/);
    assert.equal(readFileSync(join(out, 'manifest.json'), 'utf8'), m1, 're-run gives the same manifest');
    assert.equal(createHash('sha256').update(readFileSync(join(masters, 'goods', 'g-test.png'))).digest('hex'), before);

    const refuse = spawnSync(py, [SCRIPT, '--masters', masters, '--out', join(masters, 'web')], { encoding: 'utf8' });
    assert.notEqual(refuse.status, 0, 'must refuse to write inside the masters folder');
    assert.ok(!existsSync(join(masters, 'web')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
