// Right-click on a good's page takes the player to the buildings that make it: the Buildings panel unfolded at the type that makes
// most of it (screen 'building', args.type), or Construction for that type when the nation has none yet.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../worker/host.js';
import { IN, OUT } from '../worker/protocol.js';
import { loadTables } from '../data/load.js';
import { createStore } from '../ui/store.js';
import { makerType, usesRows } from '../ui/screens/gmodel.js';
import { siteModel, typeModel } from '../ui/screens/bmodel.js';
import { listHtml, UI } from '../ui/screens/blist.js';

const GAME = new URL('../', import.meta.url);
const SRC = [new URL('data/tables/', GAME).href, new URL('data/aurelith/', GAME).href];
let store, tables, me;

before(async () => {
  const out = [];
  const h = createHost({ post: (m) => out.push(m) });
  await h.handle({ type: IN.INIT, seed: '1', sources: SRC, checks: false });
  store = createStore();
  store.ready(out.find((m) => m.type === OUT.READY));
  out.length = 0; await h.handle({ type: IN.STEP, weeks: 1 }); store.snapshot(out.find((m) => m.type === OUT.SNAPSHOT));
  ({ tables } = await loadTables(SRC.map((s) => new URL(s))));
  me = store.me ?? 0;
});

test('every good someone makes has a maker type, and it is one whose method makes the good', () => {
  const goods = store.static.ids.goods;
  let made = 0;
  for (const g of goods) {
    const outs = usesRows(store, tables, me, g).filter((r) => r.role === 'output');
    const t = makerType(store, tables, me, g);
    if (!outs.length) { assert.equal(t, null, g); continue; }
    made++;
    assert.ok(outs.some((r) => r.building === t.type), `${g}: ${t?.type}`);
    const most = Math.max(...outs.map((r) => outs.filter((x) => x.building === r.building).reduce((a, x) => a + x.sites, 0)));
    assert.equal(t.sites, most, `${g}: the type with most of your buildings`);
  }
  assert.ok(made > 10);
});

test('a type you have opens unfolded in the Buildings panel, with its own buildings listed', () => {
  const sites = siteModel(store, tables, me);
  const g = store.static.ids.goods.find((x) => (makerType(store, tables, me, x)?.sites ?? 0) > 0);
  const t = makerType(store, tables, me, g);
  UI.open = new Set([t.type]); UI.shut = new Set();
  const html = listHtml(typeModel(sites, tables), UI);
  const tg = html.indexOf(`data-tg="${t.type}"`);
  assert.ok(tg >= 0, `${g} -> ${t.type} row`);
  assert.match(html.slice(tg, tg + 60), /aria-expanded="true"/);
});
