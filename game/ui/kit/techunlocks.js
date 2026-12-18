// What a learned tech unlocks, in words (Raymond 17 Dec 2026: a tech learned pauses the game and shows a pop-up that
// explains everything it unlocked). Built from the tech's `grants` (data/tables/techs.json) and the methods, buildings,
// laws, goods and professions tables. Pure (tests); cards.js opens it with openDialog.
//
//   techUnlocks(tables, techId) -> { name, decade, anchor, items: [{ kind, icon, title, lines: [text] }] }
//   techUnlocksHtml(tables, techId) -> dialog body HTML

import { esc } from './html.js';
import { icon, iconTier } from './icons.js';

const rowOf = (T, table, id) => { const t = T?.[table]; const i = t?.index?.get?.(id); return i === undefined ? null : t.rows[i]; };
const nameOf = (T, table, id) => rowOf(T, table, id)?.name ?? (table === 'goods' ? rowOf(T, 'services', id)?.name : null) ?? String(id).replace(/[._]/g, ' ');
const num = (v) => (Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10));
const list = (T, table, key, xs) => (xs ?? []).map((x) => `${num(x.qty)} ${nameOf(T, table, x[key])}`).join(', ');
const GROUP_WORD = { technique: 'technique', power: 'power', automation: 'automation', transport: 'transport' };

/** The method this one follows in its building and group (the highest order below it), or null. */
function previousMethod(T, m) {
  let best = null;
  for (const r of T?.methods?.rows ?? []) {
    if (r.building !== m.building || r.group !== m.group || r.id === m.id || !(r.order < m.order)) continue;
    if (!best || r.order > best.order) best = r;
  }
  return best;
}

function methodItem(T, g) {
  const m = rowOf(T, 'methods', g.id);
  const bName = nameOf(T, 'buildings', g.building ?? m?.building);
  const lines = [];
  if (m) {
    const prev = previousMethod(T, m);
    if (prev) lines.push(`Next step after ${prev.name ?? prev.id}.`);
    if (m.inputs?.length) lines.push(`Uses: ${list(T, 'goods', 'good', m.inputs)} a week per level.`);
    if (m.outputs?.length) lines.push(`Makes: ${list(T, 'goods', 'good', m.outputs)} a week per level.`);
    if (m.staff?.length) lines.push(`Hires: ${list(T, 'professions', 'profession', m.staff)} per level.`);
    if (prev?.outputs?.length && m.outputs?.length) {
      const old = Object.fromEntries(prev.outputs.map((o) => [o.good, o.qty]));
      const ch = m.outputs.filter((o) => old[o.good] > 0 && o.qty !== old[o.good])
        .map((o) => `${nameOf(T, 'goods', o.good)} ${o.qty > old[o.good] ? '+' : '−'}${num(Math.abs(o.qty / old[o.good] - 1) * 100)}%`);
      if (ch.length) lines.push(`Output against ${prev.name ?? prev.id}: ${ch.join(', ')}.`);
    }
  }
  lines.push('Switch to it on the building’s page (production method slots).');
  return { kind: 'method', icon: 'gear-run', title: `${bName}: ${g.name ?? m?.name ?? g.id} (${GROUP_WORD[g.group ?? m?.group] ?? g.group ?? 'method'})`, lines };
}

function buildingItem(T, g) {
  const b = rowOf(T, 'buildings', g.id);
  const lines = [];
  const ms = (T?.methods?.rows ?? []).filter((m) => m.building === g.id && m.outputs?.length);
  const first = ms.find((m) => m.start) ?? ms.find((m) => (m.needs ?? []).length <= 1) ?? ms[0];
  if (first) lines.push(`Makes: ${list(T, 'goods', 'good', first.outputs)} a week per level (${first.name ?? first.id}).`);
  if (first?.inputs?.length) lines.push(`Uses: ${list(T, 'goods', 'good', first.inputs)}.`);
  if (b?.build?.months) lines.push(`Takes about ${num(b.build.months)} months to build${b.build.materials?.length ? `, with ${list(T, 'goods', 'good', b.build.materials)}` : ''}.`);
  lines.push('Build it from the Construction panel; private investors may build it too.');
  const ic = iconTier(`b-${g.id}`) === 'art' ? `b-${g.id}` : 'building';
  return { kind: 'building', icon: ic, title: `New building: ${g.name ?? b?.name ?? g.id}`, lines };
}

function lawItem(T, g) {
  const l = rowOf(T, 'laws', g.id);
  const lines = [];
  if (l?.effects) lines.push(l.effects);
  lines.push('It can now be enacted from the Laws screen.');
  return { kind: 'law', icon: 'scroll', title: `${l?.groupName ? `${l.groupName} law` : 'New law'}: ${g.name ?? l?.name ?? g.id}`, lines };
}

const OTHER = {
  project: { icon: 'building', word: 'New works project', line: 'The government can now start it from the Construction panel.' },
  budget: { icon: 'coin', word: 'New budget line', line: 'Set its funding on the Money screen.' },
  order: { icon: 'log', word: 'New action', line: 'It is now available to your government.' },
};

/** techUnlocks(tables, techId) -> { name, decade, anchor, items } (null when the tech is unknown). */
export function techUnlocks(T, techId) {
  const r = rowOf(T, 'techs', techId);
  if (!r) return null;
  const items = [];
  for (const g of r.grants ?? []) {
    if (g.kind === 'method') items.push(methodItem(T, g));
    else if (g.kind === 'building') items.push(buildingItem(T, g));
    else if (g.kind === 'law') items.push(lawItem(T, g));
    else {
      const o = OTHER[g.kind] ?? { icon: 'info', word: 'Unlocked', line: '' };
      items.push({ kind: g.kind, icon: o.icon, title: `${o.word}: ${g.name ?? g.id}`, lines: o.line ? [o.line] : [] });
    }
  }
  // buildings first, then methods, laws and the rest: the biggest news on top
  const rank = { building: 0, method: 1, law: 2 };
  items.sort((a, b) => (rank[a.kind] ?? 3) - (rank[b.kind] ?? 3));
  return { name: r.name ?? r.id, decade: r.decade ?? null, anchor: r.anchor ?? '', summary: r.unlocks ?? '', items };
}

/** techUnlocksHtml(tables, techId) -> the dialog body. */
export function techUnlocksHtml(T, techId) {
  const u = techUnlocks(T, techId);
  if (!u) return `<p>Your scholars learned a new technology.</p>`;
  const head = `<p>Your scholars have learned <b>${esc(u.name)}</b>${u.decade ? ` (a tech of ${esc(u.decade)})` : ''}. The game is paused so you can read what it opens.</p>`
    + (u.anchor ? `<p><small>${icon('info', { size: 12 })}${esc(u.anchor)}</small></p>` : '');
  const body = u.items.length
    ? `<ul class="tu-list">${u.items.map((it) => `<li>${icon(it.icon, { size: 20 })}<div><b>${esc(it.title)}</b>${it.lines.map((l) => `<br><small>${esc(l)}</small>`).join('')}</div></li>`).join('')}</ul>`
    : `<p>${esc(u.summary || 'It opens the way to later technologies.')}</p>`;
  return head + body;
}

export const TECH_UNLOCKS_CSS = `
.tu-list { list-style: none; margin: 8px 0 0; padding: 0; max-height: 60vh; overflow-y: auto; }
.tu-list li { display: flex; gap: 10px; align-items: flex-start; padding: 6px 0; border-top: 1px solid var(--gold-lo); }
.tu-list li small { color: var(--dim); }
`;
