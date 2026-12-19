// What a learned tech unlocks, in words (Raymond 17 Dec 2026: a tech learned pauses the game and shows a pop-up that
// explains everything it unlocked). Built from the tech's `grants` (data/tables/techs.json) and the methods, buildings,
// laws, goods and professions tables. Pure (tests); cards.js opens it with openDialog.
//
//   techUnlocks(tables, techId) -> { name, decade, anchor, items: [{ kind, icon, title, lines: [text] }] }
//   techUnlocksHtml(tables, techId) -> dialog body HTML, laid out as Victoria 3's "<tech> Unlocked" pop-up: the tech's
//     medallion with its era numeral and its note, then "Unlocks <method> for <building> (Production Method)" lines and
//     "Leads to <tech> (Technology)" lines; hovering a line shows the game's tooltip with the detail (inputs, outputs,
//     staff, where to act), through data-explain="unlock:<tech>:<k>" / "unlock:<tech>:lead:<tech>" (registerTip, tooltip.js).
//   unlockTipHtml(tables, rest) -> that tooltip's HTML (rest = the id after "unlock:"), or null
//   techArt(tables, row) -> the art id that best shows what a tech brings, or null (shared with the tech tree)
//   techLeadsTo(tables, techId) -> the tech rows that need this one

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

const MINUS = '\u2212';
const signed = (T, table, key, xs) => (xs ?? []).map((x) => `${x.qty < 0 ? MINUS : '+'}${num(Math.abs(x.qty))} ${nameOf(T, table, x[key])}`).join(', ');
/** sumGoods([{good, qty}]) -> the same goods summed (a step's equipment can list one good twice). */
const sumGoods = (xs) => Object.entries((xs ?? []).reduce((o, x) => ({ ...o, [x.good]: (o[x.good] ?? 0) + x.qty }), {})).map(([good, qty]) => ({ good, qty }));

/** A step of any step group (methodsteps table): what it changes against the running method, per level. */
function stepLines(T, st) {
  const lines = [];
  const prev = (T?.methodsteps?.rows ?? []).find((r) => r.building === st.building && r.group === st.group && r.step === st.step - 1);
  if (prev && prev.step > 0) lines.push(`Next step after ${prev.name ?? prev.id}.`);   // step 0 is "None"
  const d = st.delta ?? {};
  if (d.inputs?.length) lines.push(`Uses: ${signed(T, 'goods', 'good', d.inputs)} a week per level.`);
  if (d.outputs?.length) lines.push(`Makes: ${signed(T, 'goods', 'good', d.outputs)} a week per level.`);
  if (d.staff?.length) lines.push(`Hires: ${signed(T, 'professions', 'profession', d.staff)} per level.`);
  if (st.equipment?.length) lines.push(`Equipment: ${list(T, 'goods', 'good', sumGoods(st.equipment))} per level, bought once on switching.`);
  return lines;
}

function methodItem(T, g) {
  const m = rowOf(T, 'methods', g.id), st = m ? null : rowOf(T, 'methodsteps', g.id);
  const bName = nameOf(T, 'buildings', g.building ?? m?.building);
  const lines = st ? stepLines(T, st) : [];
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
  return { kind: 'method', icon: 'gear-run', name: g.name ?? m?.name ?? st?.name ?? g.id, building: bName, title: `${bName}: ${g.name ?? m?.name ?? g.id} (${GROUP_WORD[g.group ?? m?.group] ?? String(st?.groupName ?? g.group ?? 'method').toLowerCase()})`, lines };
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
  return { kind: 'building', icon: ic, name: g.name ?? b?.name ?? g.id, title: `New building: ${g.name ?? b?.name ?? g.id}`, lines };
}

function lawItem(T, g) {
  const l = rowOf(T, 'laws', g.id);
  const lines = [];
  if (l?.effects) lines.push(l.effects);
  lines.push('It can now be enacted from the Laws screen.');
  return { kind: 'law', icon: 'scroll', name: g.name ?? l?.name ?? g.id, title: `${l?.groupName ? `${l.groupName} law` : 'New law'}: ${g.name ?? l?.name ?? g.id}`, lines };
}

const OTHER = {
  project: { icon: 'building', word: 'New works project', kindWord: 'Works Project', line: 'The government can now start it from the Construction panel.' },
  budget: { icon: 'coin', word: 'New budget line', kindWord: 'Budget Line', line: 'Set its funding on the Money screen.' },
  order: { icon: 'log', word: 'New action', kindWord: 'Action', line: 'It is now available to your government.' },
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
      items.push({ kind: g.kind, icon: o.icon, name: g.name ?? g.id, kindWord: o.kindWord ?? 'Unlock', title: `${o.word}: ${g.name ?? g.id}`, lines: o.line ? [o.line] : [] });
    }
  }
  // buildings first, then methods, laws and the rest: the biggest news on top
  const rank = { building: 0, method: 1, law: 2 };
  items.sort((a, b) => (rank[a.kind] ?? 3) - (rank[b.kind] ?? 3));
  return { name: r.name ?? r.id, decade: r.decade ?? null, anchor: r.anchor ?? '', summary: r.unlocks ?? '', items };
}

const EMBLEM = Object.freeze({ P: 'tc-production', T: 'tc-statecraft', S: 'tc-society' });
const KIND_WORD = { method: 'Production Method', building: 'Building', law: 'Law' };

/** techArt(tables, row) -> the art id that best shows what the tech brings (first unlocked building / good with art), else null. */
export function techArt(T, r) {
  const t = T ?? {};
  for (const u of r?.unlockIds ?? []) {
    if (t.buildings?.index?.has(u) && iconTier(`b-${u}`) === 'art') return `b-${u}`;
    if (t.goods?.index?.has(u) && iconTier(`g-${u}`) !== 'missing') return `g-${u}`;
  }
  return null;
}

/** techLeadsTo(tables, techId) -> the (shown) tech rows that list this tech among their needs. */
export const techLeadsTo = (T, id) => (T?.techs?.rows ?? []).filter((r) => r.tier !== 'retired' && (r.needs ?? []).includes(id));

const kw = (w) => `(<span class="tu-k">${esc(w)}</span>)`;
const LINE_ICON = [[/^Uses:/, 'basket'], [/^Makes:/, 'crate'], [/^Hires:/, 'worker'], [/^Output against/, 'trend'], [/^Takes about/, 'timer'], [/^Equipment:/, 'crane'], [/^Next step/, 'gear-run']];
const lineIcon = (l) => LINE_ICON.find(([re]) => re.test(l))?.[1] ?? 'info';
const tipBox = (ic, title, rows, hint) => `<div class="tip"><div class="tip-h">${icon(ic)}${esc(title)}</div>`
  + rows.map((l) => `<div class="tip-r">${icon(lineIcon(l))}<span>${esc(l)}</span></div>`).join('')
  + (hint ? `<div class="tip-hint">${icon('info')}${esc(hint)}</div>` : '') + `</div>`;

/** unlockTipHtml(tables, rest) -> the tooltip of one popup line: rest = "<tech>:<k>" (the k-th unlock) or "<tech>:lead:<tech>". */
export function unlockTipHtml(T, rest) {
  const [techId, a, b] = String(rest).split(':');
  if (a === 'lead') {
    const n = rowOf(T, 'techs', b);
    if (!n) return null;
    const rows = [n.decade ? `${n.decade}s, Era ${n.tier}` : '', n.anchor ?? '', n.unlocks ?? ''].filter(Boolean);
    return tipBox('tech', n.name ?? n.id, rows, 'Click to open it in the tech tree.');
  }
  const it = techUnlocks(T, techId)?.items?.[Number(a)];
  if (!it) return null;
  const rows = it.lines.slice(0, -1), last = it.lines.at(-1);
  return tipBox(it.icon, it.title, rows, last);
}

/** techUnlocksHtml(tables, techId) -> the dialog body. */
export function techUnlocksHtml(T, techId) {
  const u = techUnlocks(T, techId);
  if (!u) return `<p>Your scholars learned a new technology.</p>`;
  const r = rowOf(T, 'techs', techId);
  const art = techArt(T, r);
  const med = art ? icon(art, { size: 132, label: u.name }) : icon(EMBLEM[r?.branch] ?? 'tech', { size: 96, label: u.name });
  const sub = [r?.decade ? `${r.decade}s` : '', r?.strand ?? ''].filter(Boolean).join(' · ');
  const hero = `<div class="tu-hero"><span class="tu-med"><span class="tu-art">${med}</span>${r?.tier ? `<b class="tu-tier">${esc(r.tier)}</b>` : ''}</span>`
    + `<div class="tu-note"><p>${esc(u.anchor || u.summary || 'It opens the way to later technologies.')}</p>${sub ? `<small>${esc(sub)}</small>` : ''}</div></div>`;
  const lines = u.items.map((it, k) => {
    const body = it.kind === 'method'
      ? `Unlocks <b>${esc(it.name)}</b> for <b>${esc(it.building)}</b> ${kw(KIND_WORD.method)}`
      : `Unlocks <b>${esc(it.name)}</b> ${kw(KIND_WORD[it.kind] ?? it.kindWord ?? 'Unlock')}`;
    const open = it.kind === 'law' ? ' data-open="laws" data-args="{}"' : '';
    return `<li class="tu-${esc(it.kind)}"${open} data-explain="${esc(`unlock:${techId}:${k}`)}" tabindex="0">${body}</li>`;
  });
  for (const n of techLeadsTo(T, techId)) {
    const args = esc(JSON.stringify({ tech: n.id }));
    lines.push(`<li class="tu-lead" data-open="techtree" data-args="${args}" data-explain="${esc(`unlock:${techId}:lead:${n.id}`)}" tabindex="0">`
      + `Leads to <b>${esc(n.name ?? n.id)}</b> ${kw('Technology')}</li>`);
  }
  return hero + `<div class="tu-h">Unlocks</div>`
    + (lines.length ? `<ul class="tu-list">${lines.join('')}</ul>` : `<p class="tu-none">${esc(u.summary || 'Nothing new yet; it opens the way to later technologies.')}</p>`);
}

export const TECH_UNLOCKS_CSS = `
.dlg.tu-dlg { width: min(720px, 94vw); max-width: none; padding: 0; background: radial-gradient(120% 80% at 50% 0%, #3a3b3c, #232425 70%), var(--noise);
  border: 3px solid #b8954f; border-image: none; border-radius: 4px; box-shadow: 0 0 0 1px #000, inset 0 0 0 1px #000, inset 0 0 0 4px #5c4a2a66, 0 20px 50px #000e; }
.tu-dlg .dlg-h { position: relative; justify-content: center; margin: -3px -3px 0; padding: 20px 64px 22px; border: 3px solid #c9a55a; border-radius: 4px 4px 14px 14px;
  background: linear-gradient(#4a5a72, #2a3446 55%, #1c2433); box-shadow: inset 0 0 0 2px #000a, inset 0 2px 0 #ffffff2a, 0 4px 10px #000c; }
.tu-dlg .dlg-h h2 { flex: 1 1 auto; min-width: 0; text-wrap: balance; font: 600 32px/1.15 var(--title); font-variant: normal; letter-spacing: .5px; color: #f6e3a6; text-align: center; text-shadow: 0 2px 3px #000, 0 0 12px #000a; }
.tu-dlg .dlg-x { position: absolute; right: 12px; top: 50%; transform: translateY(-50%); width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center;
  background: radial-gradient(#3b4b64, #1a2232); border: 2px solid #c9a55a; box-shadow: 0 0 0 1px #000, 0 2px 6px #000; cursor: pointer; color: #f2d27a; }
.tu-dlg .dlg-x:hover { border-color: #f6e3a6; }
.tu-dlg .dlg-b { margin: 0; padding: 22px 26px 8px; max-height: 66vh; overflow-y: auto; }
.tu-hero { display: flex; align-items: center; gap: 26px; padding: 16px 22px; border: 2px solid #4a4c50; border-radius: 4px;
  background: linear-gradient(90deg, #1f2a33 0%, #2b3640 40%, #3a4048 100%); box-shadow: inset 0 0 30px #000c, 0 1px 0 #ffffff14; }
.tu-med { position: relative; flex: none; width: 150px; height: 150px; border-radius: 50%; display: grid; place-items: center; overflow: visible;
  background: radial-gradient(#2e3a3a, #141a1c 75%); border: 5px solid #b48a44; box-shadow: 0 0 0 2px #000, inset 0 0 0 2px #000, inset 0 0 22px #000, 0 0 0 6px #6f5a2f88, 0 4px 12px #000; }
.tu-art { width: 100%; height: 100%; border-radius: 50%; overflow: hidden; display: grid; place-items: center; }
.tu-art > .ic { filter: drop-shadow(0 3px 3px #000c); }
.tu-tier { position: absolute; left: -10px; bottom: -6px; width: 52px; height: 52px; border-radius: 50%; display: grid; place-items: center;
  font: 600 22px var(--title); color: #eadbb6; background: radial-gradient(#3a3026, #1b1612); border: 2px solid #8a6c3a; box-shadow: 0 0 0 1px #000, 0 2px 5px #000; }
.tu-note p { margin: 0; font: 19px/1.55 var(--serif); color: #b9b6ad; }
.tu-note small { display: block; margin-top: 8px; color: #8b8a84; font: 14px var(--serif); }
.tu-h { margin: 22px 0 6px; font: 19px var(--serif); color: #a9a69c; }
.tu-list { list-style: none; margin: 0; padding: 0; }
.tu-list li { font: 19px/1.6 var(--serif); color: #c8c3b4; cursor: default; }
.tu-list li:hover { color: #e8e2d0; } .tu-list li:hover b { text-decoration: underline dotted #f4e7a888; }
.tu-list li b { font-weight: 400; color: #f4e7a8; }
.tu-list li .tu-k { color: #f0a46e; }
.tu-list li[data-open] { cursor: pointer; } .tu-list li[data-open]:hover b, .tu-list li:focus-visible b { text-decoration: underline; }
.tu-none { color: #a9a69c; font: 17px var(--serif); }
.tu-dlg .dlg-a { justify-content: center; padding: 10px 0 24px; }
.tu-dlg .dlg-a button { min-width: 300px; justify-content: center; text-align: center; padding: 8px 24px; font: 20px var(--serif); color: #d9d2bd; border: 1px solid #8a96a8; border-radius: 3px;
  background: linear-gradient(#4c5d78, #2c3850 60%, #222c40); box-shadow: inset 0 1px 0 #ffffff30, 0 0 0 1px #000, 0 3px 6px #000a; }
.tu-dlg .dlg-a button:hover { border-color: #f2d27a; color: #fff; }
`;
