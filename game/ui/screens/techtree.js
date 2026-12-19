// Tech tree (P9 U10; specs/P9-screens.md s.10, s.8 T18; UI s.14). Main screen 'techtree'.
//
// V3-style look: a "current research" banner (studied tech, progress, RP left, latest research, the weekly
// innovation number on the right), one large bevelled tab per branch (P Production / T Transport and money /
// S Society, each with its emblem and known count), and a dark canvas where the branch's techs flow left to right by
// decade. Layout from techlayout.js (pure): columns = the 6 decades, rows = strands; every `needs` edge inside the
// branch is drawn as a smooth bronze curve (edgeCurve); a need in another branch is a small emblem mark on the node.
// Node: round medallion (art of what it unlocks, else the branch emblem), name, tier (the P6 `techcost` entry is the
// cost tooltip), queue place, rival flags (nations with tech = 1), unlock icons from `unlockIds` (plus the tax,
// joint-stock and central-bank tool marks), a gold check when known. States: Known (lit, check), Studying (rp, blue,
// progress bar), Available (all needs known: bright, gold border), Locked (dimmed, lock), Queued (#n); "ahead of its
// time" (warn + timer) when the year is before the tech's decade. Hover lights the whole needs chain back and forward.
// Click selects: the side panel shows the `tech` detail (who knows it, its cost for you) and the queue buttons
// (P6 `researchQueue {ids}`; disabled with a lock chip while research is not built, R4).
// Reads: static labels from the techs table (R1), NT `tech`, N `rpWeek`, `studying`, `studyLeft` with ?. (R8).

import { esc } from '../kit/html.js';
import { icon, iconTier } from '../kit/icons.js';
import { lockChip, value } from '../kit/chips.js';
import { tone } from '../kit/tone.js';
import { ok, clean, num, money } from '../kit/fmt.js';
import { layoutDown, chainOf, techStates, edgeElbow, LANE_NAMES, LANES } from './techlayout.js';
import { uiScale } from '../kit/scale.js';
import { techArt } from '../kit/techunlocks.js';
import { TIER } from '../../core/research/tree.js';
import { typeName } from '../kit/pricetip.js';
import { knownIn } from '../kit/known.js';
import { QUEUE } from '../../core/research/consts.js';

export const id = 'techtree';
const MAX_UNLOCK_ICONS = 5;
const TAX = new Set(['T-36', 'T-42']);
const JOINT = new Set(['T-31', 'T-33', 'T-37', 'T-45']);
const CB_TOOLS = new Set(['T-29', 'T-38', 'T-44']);
const EMBLEM = Object.freeze({ P: 'tc-production', T: 'tc-statecraft', S: 'tc-society' });
const BRANCH_TINT = Object.freeze({ P: 'var(--tc-production)', T: 'var(--tc-statecraft)', S: 'var(--tc-society)' });
const OPTS = Object.freeze({ nodeW: 176, nodeH: 72, gapX: 14, gapY: 24, eraGap: 30, eraH: 30, padX: 22, padY: 8 });

const CSS = `
.tt { display: flex; flex-direction: column; height: 100%; min-height: 0; gap: 8px; box-sizing: border-box; }
#panel[data-screen="techtree"] #screen { padding: 10px 12px; overflow: auto; }
/* current-research banner */
.tt-ban { flex: none; display: grid; grid-template-columns: minmax(330px, 1.25fr) minmax(260px, 1fr) auto; gap: 0; align-items: stretch;
  background: var(--noise), var(--damask), linear-gradient(180deg, #4b5861 0%, #384249 60%, #15222c 100%);
  border: 1px solid var(--gold-lo); box-shadow: inset 0 1px 0 #f6e3a633, inset 0 -10px 18px #0007, 0 2px 6px #000a; border-radius: 3px; }
.tt-ban > div { padding: 8px 14px; min-width: 0; }
.tt-ban > div + div { border-left: 1px solid #00000090; box-shadow: inset 1px 0 0 #f6e3a622; }
.tt-lbl { font: 600 12px var(--title); font-variant: small-caps; letter-spacing: .08em; color: var(--gold); text-shadow: 0 1px 1px #000; display: flex; gap: 6px; align-items: center; }
.tt-cur { display: flex; gap: 12px; align-items: center; }
.tt-cur-b { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.tt-cur-n { font: 600 18px/1.15 var(--title); font-variant: small-caps; color: #f4ecd6; text-shadow: 0 2px 2px #000; white-space: normal; overflow-wrap: anywhere; cursor: pointer; }
.tt-cur-n.none { color: var(--dim); font-style: italic; font-variant: normal; font-family: var(--serif); font-size: 15px; cursor: default; }
.tt-pbar { position: relative; height: 12px; border-radius: 6px; background: #050a0e; border: 1px solid var(--gold-lo); box-shadow: inset 0 2px 4px #000; overflow: hidden; }
.tt-pbar i { position: absolute; left: 0; top: 0; bottom: 0; background: linear-gradient(180deg, #a9dcf6, #4f9ccc 55%, #2a6890); box-shadow: 0 0 8px #86c3ea88; }
.tt-pbar b { position: absolute; inset: 0; display: grid; place-items: center; font: 700 10px var(--serif); color: #fff; text-shadow: 0 1px 2px #000; }
.tt-cur-m { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; font-size: 12.5px; color: var(--dim); }
.tt-cur-m .num { color: var(--ink); }
.tt-latest ul { list-style: none; margin: 4px 0 0; padding: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 3px 10px; }
.tt-latest li { display: flex; gap: 6px; align-items: center; font-size: 12.5px; min-width: 0; cursor: pointer; }
.tt-latest li span:not(.tt-med):not(.ck) { white-space: normal; overflow-wrap: anywhere; }
.tt-latest li .ck { color: var(--gold-hi); }
.tt-latest li:hover { color: var(--gold-hi); }
.tt-latest .none { color: var(--dim); font-style: italic; font-size: 12.5px; margin-top: 4px; }
.tt-inno { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; min-width: 150px;
  background: radial-gradient(ellipse at 50% 40%, #ffffff12, transparent 70%); }
.tt-inno-v { font: 600 30px/1 var(--title); color: var(--gold-hi); text-shadow: 0 2px 3px #000, 0 0 14px #e6c66f55; display: flex; align-items: center; gap: 6px; }
.tt-inno-v .num { font: inherit; }
.tt-inno-v .ic { width: 24px !important; height: 24px !important; color: var(--info); }
.tt-inno small { color: var(--dim); font-size: 11.5px; display: flex; gap: 4px; align-items: center; }
.tt-auto { margin-top: 4px; font-size: 11.5px; padding: 2px 8px; display: flex; gap: 4px; align-items: center; white-space: nowrap; }
.tt-auto.on { border-color: var(--pos); color: var(--pos); }
/* medallions */
.tt-med { flex: none; display: grid; place-items: center; border-radius: 50%; overflow: hidden; width: 30px; height: 30px;
  background: radial-gradient(circle at 50% 35%, #3f5f78, #374148 70%, #0e1820); border: 2px solid var(--gold); box-shadow: 0 0 0 1px #000, inset 0 2px 3px #fff3, inset 0 -3px 6px #000a, 0 2px 4px #000a; }
.tt-med .ic { filter: drop-shadow(0 1px 1px #000c); }
.tt-med.big { width: 66px; height: 66px; border-width: 3px; }
.tt-med.sm { width: 22px; height: 22px; border-width: 1px; }
/* branch tabs */
.tt-tabs { flex: none; display: flex; gap: 8px; align-items: stretch; }
.tt-tab { flex: 1; min-width: 0; padding: 6px 14px 6px 8px; gap: 10px; border-radius: 4px 4px 2px 2px; border: 2px solid #6f6038; justify-content: flex-start;
  background: var(--noise), linear-gradient(180deg, #34495a 0%, #3d474f 55%, #333b42 100%); box-shadow: inset 0 1px 0 #ffffff22, inset 0 -4px 8px #0008, 0 2px 4px #000a; }
.tt-tab .tt-med { width: 42px; height: 42px; }
.tt-tab-t { display: flex; flex-direction: column; gap: 3px; flex: 1; min-width: 0; text-align: left; }
.tt-tab-t b { font: 600 16px/1 var(--title); font-variant: small-caps; letter-spacing: .05em; color: #e9e0c9; }
.tt-tab-t small { color: var(--dim); font-size: 11.5px; display: flex; gap: 6px; align-items: center; }
.tt-tab-t .tb { height: 4px; border-radius: 2px; background: #0007; overflow: hidden; }
.tt-tab-t .tb i { display: block; height: 100%; background: var(--tint); box-shadow: 0 0 6px var(--tint); }
.tt-tab.on { border-color: var(--gold-hi); background: var(--noise), linear-gradient(180deg, #5c4a22 0%, #3c2f15 60%, #2a200e 100%); box-shadow: 0 0 0 1px #000, 0 0 12px #e6c66f55, inset 0 1px 0 #fff4; }
.tt-tab.on b { color: var(--gold-hi); text-shadow: 0 1px 2px #000; }
.tt-legend { flex: none; display: flex; gap: 12px; flex-wrap: wrap; font-size: 12px; color: var(--dim); padding: 0 2px; }
.tt-legend span { display: inline-flex; gap: 4px; align-items: center; }
.tt-legend i.sw { display: inline-block; width: 14px; height: 10px; border-radius: 2px; border: 1px solid; }
.tt-legend i.ln { display: inline-block; width: 18px; height: 0; border-top: 2px solid #9c8150; }
.tt-legend i.ln.k { border-top-color: #dcc187; }
.tt-hc.in { position: static; width: auto; pointer-events: auto; border-width: 1px; background: none; box-shadow: none; outline: 0; padding: 8px 0 0; }
/* canvas: dark green-grey slate, faint branch emblem behind, eras as bands, the tree flows downward */
.tt-main { flex: 1; min-height: 220px; display: flex; gap: 10px; }
.tt-scroll { scrollbar-gutter: stable; flex: 1; min-width: 0; overflow: auto; position: relative; border: 1px solid var(--gold-lo); border-radius: 2px;
  background: var(--noise), radial-gradient(ellipse at 50% 30%, #34403b 0%, #222b28 45%, #131917 100%); box-shadow: inset 0 0 90px #000c, 0 0 0 1px #000; }
.tt-canvas { position: relative; margin: 0 auto; }
.tt-wm { position: absolute; left: 50%; top: 40px; width: 520px; height: 520px; transform: translateX(-50%); opacity: .07; pointer-events: none;
  background: var(--wm) center / contain no-repeat; filter: grayscale(.4) blur(.5px); }
.tt-era { position: absolute; left: 0; right: 0; border-top: 1px solid #f6e3a626; }
.tt-era.alt { background: linear-gradient(180deg, #ffffff07, #ffffff02 70%, transparent); }
.tt-era b { position: absolute; left: 8px; top: 5px; display: inline-flex; gap: 6px; align-items: baseline; font: 600 12.5px var(--title); font-variant: small-caps;
  letter-spacing: .07em; color: #d9c68f; text-shadow: 0 1px 2px #000; }
.tt-era b small { font: 11px var(--serif); color: var(--dim); letter-spacing: 0; }
.tt-canvas svg.tt-edges { position: absolute; left: 0; top: 0; pointer-events: none; overflow: visible; }
.tt-edges path.sh { fill: none; stroke: #000; stroke-opacity: .5; stroke-width: 3.6; }
.tt-edges path.ln { fill: none; stroke: #9c8150; stroke-width: 1.5; stroke-opacity: .7; }
.tt-edges path.ln.k { stroke: #dcc187; stroke-opacity: .95; stroke-width: 1.7; }
.tt-edges path.ln.a { stroke: #c6a764; stroke-opacity: .9; }
.tt-canvas.hov .tt-edges path.ln { stroke-opacity: .15; }
.tt-canvas.hov .tt-edges path.sh { stroke-opacity: .15; }
.tt-canvas.hov .tt-edges path.ln.lit { stroke: var(--gold-hi); stroke-opacity: 1; stroke-width: 2.4; filter: drop-shadow(0 0 3px #e6c66f); }
.tt-canvas.hov .tt-node:not(.lit):not(.hv) { opacity: .32; }
/* hover card */
.tt-hc { position: fixed; z-index: 55; width: 300px; pointer-events: none; padding: 8px 11px; font-size: 12.5px; display: flex; flex-direction: column; gap: 5px;
  background: var(--noise), linear-gradient(180deg, #46535b, #333c42); border: 2px solid var(--gold); outline: 1px solid #000; box-shadow: 0 10px 26px #000d; }
.tt-hc[hidden] { display: none; }
.tt-hc .hc-t { display: flex; gap: 8px; align-items: center; border-bottom: 1px solid var(--gold-lo); padding-bottom: 5px; }
.tt-hc .hc-t b { font: 600 15px var(--title); font-variant: small-caps; color: var(--gold-hi); }
.tt-hc .hc-t small { display: block; color: var(--dim); }
.tt-hc .hc-r { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.tt-hc .hc-h { color: var(--gold); font: 600  12px var(--title); font-variant: small-caps; letter-spacing: .05em; margin-top: 2px; }
.tt-hc .hc-n { display: flex; flex-direction: column; gap: 2px; padding-left: 6px; border-left: 2px solid var(--gold-lo); }
.tt-hc .hc-n span { display: flex; gap: 5px; align-items: center; }
.tt-hc .hc-u { display: flex; flex-direction: column; gap: 2px; }
.tt-hc .hc-u span { display: flex; gap: 5px; align-items: center; }
.tt-hc .hc-f { color: var(--dim); font-style: italic; font-size:  12px; }
/* nodes */
.tt-node { position: absolute; box-sizing: border-box; display: flex; gap: 8px; align-items: center; padding: 4px 7px 4px 4px; cursor: pointer;
  border-radius: 26px 5px 5px 26px; border: 1.5px solid #4c4330; background: linear-gradient(180deg, #3d4850, #1a242b 60%, #151d23); color: var(--ink);
  box-shadow: 0 3px 8px #000c, inset 0 1px 0 #ffffff14; font-size: 12px; line-height: 1.2; transition: opacity .12s; }
.tt-node .tt-med { width: 32px; height: 32px; }
.tt-node .tt-tx { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.tt-node .nm { font: 600 12px/1.1 var(--serif); color: #efe6cf; text-shadow: 0 1px 1px #000; padding-right: 4px; hyphens: auto; overflow-wrap: break-word; }   /* a long single word (Superphosphate) breaks with a hyphen instead of being cut */
.tt-node .r2 { display: flex; gap: 4px; align-items: center; color: var(--dim); flex-wrap: wrap; row-gap: 1px; }
.tt-node .r2 .tier { font: 600 12px var(--title); color: #cdbb8a; padding: 0 4px; border: 1px solid #6f603888; border-radius: 2px; background: #0005; text-decoration: none; }
.tt-node .r2 .ul { display: inline-flex; gap: 2px; align-items: center; }
.tt-node .r2 .ul .ic { width: 13px !important; height: 13px !important; }
.tt-node .q { color: var(--gold-hi); font-weight: 700; display: inline-flex; gap: 2px; align-items: center; }
.tt-node .rv { display: inline-flex; gap: 2px; align-items: center; }
.tt-node .sw, .tt-side .sw { display: inline-block; width: 7px; height: 7px; border-radius: 50%; border: 1px solid #0008; }
.tt-node .xb { display: inline-flex; opacity: .9; }
.tt-node .ck { position: absolute; right: -7px; top: -7px; width: 20px; height: 20px; border-radius: 50%; display: grid; place-items: center; color: #2a1a05;
  background: radial-gradient(circle at 50% 35%, #fbe8a8, #d8b866 55%, #8a6a2c); border: 1px solid #000; box-shadow: 0 1px 3px #000c; }
.tt-node .ck .ic { width: 12px !important; height: 12px !important; }
.tt-node .lk { position: absolute; right: 6px; top: 5px; color: #8c8574; }
.tt-node .lk .ic { width: 11px !important; height: 11px !important; }
.tt-node .bar { position: absolute; left: 50px; right: 10px; bottom: 4px; height: 4px; background: #000a; border-radius: 2px; overflow: hidden; }
.tt-node .bar i { position: absolute; left: 0; top: 0; bottom: 0; background: linear-gradient(90deg, #4f9ccc, #a9dcf6); box-shadow: 0 0 6px #86c3ea; }
.tt-node.st-known { border-color: #a48a4c; background: linear-gradient(180deg, #4a4026, #332c1a 60%, #262014); }
.tt-node.st-known .tt-med { border-color: var(--gold-hi); box-shadow: 0 0 0 1px #000, 0 0 10px #e6c66f66, inset 0 2px 3px #fff4; }
.tt-node.st-available { border-color: var(--gold); background: linear-gradient(180deg, #34495a, #3d474f 60%, #353d45); box-shadow: 0 0 0 1px #000, 0 0 10px #e6c66f44, 0 3px 8px #000c, inset 0 1px 0 #ffffff22; }
.tt-node.st-studying { border-color: var(--info); background: linear-gradient(180deg, #4b5962, #3c464e 60%, #343c43); box-shadow: 0 0 0 1px #000, 0 0 14px #86c3ea77, inset 0 1px 0 #ffffff22; }
.tt-node.st-studying .tt-med { border-color: #bfe4fa; }
.tt-node.st-locked, .tt-node.st-none { filter: saturate(.35) brightness(.78); }
.tt-node.st-locked .nm, .tt-node.st-none .nm { color: #b9b09a; }
.tt-node.ahead { border-color: var(--warn); }
.tt-node.queued { outline: 1px dashed var(--gold-hi); outline-offset: 2px; }
.tt-node:hover { filter: none; border-color: var(--gold-hi); z-index: 2; }
.tt-node:focus-visible, .tt-node.sel { outline: 2px solid var(--gold-hi); outline-offset: 2px; z-index: 3; filter: none; box-shadow: 0 0 0 1px #000, 0 0 18px #f6e3a688; }
/* side panel */
.tt-side { width: 262px; flex: none; overflow: auto; padding: 0 10px 10px; display: flex; flex-direction: column; gap: 6px; font-size: 12.5px;
  background: var(--noise), linear-gradient(180deg, #414d54, #333c42); border: 2px solid var(--gold-lo); border-radius: 3px; box-shadow: inset 0 0 20px #0008; }
.tt-side .sect-h { margin: 8px -10px 2px; }
.tt-side .sd-top { display: flex; gap: 10px; align-items: center; margin-top: 10px; }
.tt-side .sd-top h3 { margin: 0 0 2px; font-size: 16px; line-height: 1.15; color: var(--gold-hi); text-shadow: 0 1px 2px #000; }
.tt-side p { margin: 0; display: flex; gap: 5px; align-items: center; flex-wrap: wrap; }
.tt-side .acts { display: flex; gap: 5px; flex-wrap: wrap; margin-top: 4px; }
.tt-side .needs { display: flex; gap: 4px; flex-wrap: wrap; }
.tt-side .needs button { font-size: 11.5px; padding: 1px 7px; }
.tt-side small { color: var(--dim); }
.tt-side .ulk { display: flex; gap: 4px; flex-wrap: wrap; }
.tt-side .tt-eco { list-style: none; padding: 0; margin: 2px 0; display: grid; gap: 3px; font-size: 12.5px; }
.tt-side .tt-eco li { display: flex; gap: 5px; align-items: baseline; }
.tt-side .tt-eco b.pos { color: #a8e0a0; }
.tt-side .ulk .ic { width: 26px !important; height: 26px !important; }
.tt-side .qlist { display: flex; flex-direction: column; gap: 3px; }
.tt-side .qlist div { display: flex; gap: 6px; align-items: center; padding: 3px 6px; background: var(--row); border: 1px solid #6f603866; border-radius: 2px; cursor: pointer; }
@media (max-width: 1250px) { .tt-side { width: 220px; } .tt-ban { grid-template-columns: 1fr 1fr auto; } }
`;

let el = null, ctxRef = null, rows = [], L = null, byId = new Map(), states = new Map(), sig = '', sel = null, queue = [];
let chains = new Map(), selDetail = null, selWeek = null, studyCost = null, studyCostFor = null, hoverOff = null, loading = null;
let hov = null;                 // the tech under the pointer (the right column previews it while none is picked)
let branch = 'P', inBranch = new Set();
let lastBranch = 'P';            // the tab last used (kept for the session)
let restoreSel = null;           // Back: the tech that was selected (applied once the rows load)
export function captureVisit() { return { branch, sel }; }
export function restoreVisit(v) { if (!v) return; if (v.branch) lastBranch = v.branch; restoreSel = v.sel ?? null; }
const recent = [];               // techs seen becoming known while the game runs (newest first)
let seenKnown = null;            // Set of known ids at the last recompute (null before the first)

function injectCss() {
  if (typeof document === 'undefined') return;
  let s = document.getElementById('tt-css');
  if (!s) { s = document.createElement('style'); s.id = 'tt-css'; document.head.append(s); }
  s.textContent = CSS;
}

/** techRows(ctx) -> the techs table rows: the loaded tables, else the content table file (static labels, R1). */
async function techRows(ctx) {
  let raw = ctx.tables?.techs?.rows;
  if (!raw?.length) {
    const res = await fetch(new URL('../../data/tables/techs.json', import.meta.url));
    if (!res.ok) throw new Error(`techs table: HTTP ${res.status}`);
    raw = (await res.json()).rows ?? [];
  }
  return raw.filter((r) => r.tier !== 'retired').map((r) => ({ ...r, name: techName(r.name) }));   // display copies (the table rows are frozen); a retired tech is not shown
}
/** techName("Limited liability [D4 joint-stock]") -> "Limited liability": the bracket is a designers' note, not for players. */
export const techName = (n) => (typeof n === 'string' ? n.replace(/\s*\[[^\]]*\]\s*$/, '') : n);

const chainFor = (tid) => { if (!chains.has(tid)) chains.set(tid, chainOf(rows, tid)); return chains.get(tid); };
const nationName = (n) => ctxRef.tables?.nations?.rows?.[n]?.name ?? ctxRef.store?.id?.('nations', n) ?? `nation ${n}`;
const nationColour = (n) => ctxRef.store?.static?.nationColour?.[n] ?? 'var(--dim)';
const tierText = (r) => `${r.tier}`;
const branchName = (b) => (b === 'T' ? 'Transport and money' : LANE_NAMES[b] ?? b);
const emblem = (b, size) => icon(EMBLEM[b] ?? 'tech', { size, label: `${branchName(b)} branch` });

/** artFor(r) -> the art id that best shows what the tech brings (first unlocked building / good with art), else null. */
const artFor = (r) => techArt(ctxRef.tables, r);
const medal = (r, size, cls = '') => {
  const a = artFor(r);
  return `<span class="tt-med ${cls}">${a ? icon(a, { size, label: r.name ?? r.id }) : emblem(r.branch, size)}</span>`;
};

function unlockIcon(uid) {
  const t = ctxRef.tables ?? {};
  if (t.buildings?.index?.has(uid)) {
    const nm = t.buildings.rows[t.buildings.index.get(uid)].name ?? uid;
    return icon(iconTier(`b-${uid}`) === 'art' ? `b-${uid}` : 'building', { label: nm });
  }
  if (t.goods?.index?.has(uid)) {
    const nm = t.goods.rows[t.goods.index.get(uid)].name ?? uid;
    return icon(iconTier(`g-${uid}`) !== 'missing' ? `g-${uid}` : 'crate', { label: nm });
  }
  if (t.methods?.index?.has(uid)) return icon('gear-run', { label: t.methods.rows[t.methods.index.get(uid)].name ?? uid });
  return icon('scroll', { label: String(uid).replace(/_/g, ' ') });
}

function unlocksHtml(r, max = MAX_UNLOCK_ICONS) {
  const marks = [];
  if (TAX.has(r.id)) marks.push(icon('tax', { label: 'new tax' }));
  if (JOINT.has(r.id)) marks.push(icon('scroll', { label: 'joint-stock step' }));
  if (CB_TOOLS.has(r.id)) marks.push(icon('bank', { label: 'central bank tool' }));
  const ids = r.unlockIds ?? [];
  for (const u of ids.slice(0, max)) marks.push(unlockIcon(u));
  if (ids.length > max) marks.push(`<small>+${ids.length - max}</small>`);
  return marks.join('');
}

const STATE_LOOK = {
  known: () => ({ cls: tone('pos', { icon: 'check' }).cls, ic: 'check', word: 'known' }),
  studying: () => ({ cls: tone('info', { icon: 'rp' }).cls, ic: 'rp', word: 'studying' }),
  available: () => ({ cls: 'tn tn-neutral', ic: 'tech', word: 'available' }),
  locked: () => ({ cls: 'tn tn-neutral', ic: 'lock', word: 'locked' }),
  none: () => ({ cls: 'tn tn-neutral', ic: 'lock', word: 'not yet' }),
};

function rivalsHtml(rv) {
  if (!rv.length) return '';
  const names = rv.map(nationName).join(', ');
  return `<span class="rv" title="known by ${esc(names)}">${icon('flag', { size: 12, label: 'rivals who know it' })}${rv.slice(0, 3).map((n) => `<i class="sw" style="background:${esc(nationColour(n))}"></i>`).join('')}${rv.length > 3 ? `+${rv.length - 3}` : ''}</span>`;
}

function studyShare(tid) {
  const left = ctxRef.store?.get('studyLeft', ctxRef.me);
  return ok(left) && ok(studyCost) && studyCost > 0 && studyCostFor === tid ? Math.max(0, Math.min(1, 1 - left / studyCost)) : null;
}

/** baseRp(row) -> the tech's base cost in research points (core/research/tree.js: the era tier, what research charges); 0 if none. Night 3 (bible s.14 "cost in rp"). */
export function baseRp(r) {
  const c = TIER[r?.tier];
  return c > 0 ? c : 0;
}
/** rpShort(1500) -> '1.5k rp'; 12000 -> '12k rp'. */
export const rpShort = (v) => `${v >= 1000 ? `${num(v / 1000, v % 1000 === 0 || v >= 10000 ? 0 : 1)}k` : num(v)} rp`;

function nodeInner(r, st) {
  const look = STATE_LOOK[st.state]();
  const meId = ctxRef.meId ?? ctxRef.store?.id?.('nations', ctxRef.me);
  const other = (r.needs ?? []).filter((n) => byId.get(n) && byId.get(n).branch !== r.branch);
  const xb = other.map((n) => `<span class="xb" title="needs ${esc(byId.get(n).name ?? n)} (${esc(branchName(byId.get(n).branch))})">${emblem(byId.get(n).branch, 13)}</span>`).join('');
  const parts = [medal(r, 30), `<div class="tt-tx"><div class="nm" title="${esc(r.name ?? r.id)}">${esc(r.name ?? r.id)}</div>`
    + `<div class="r2"><span class="tier" data-explain="techcost:${esc(meId)}:${esc(r.id)}" title="Era ${esc(tierText(r))}: base cost ${esc(num(baseRp(r)))} Innovation (early study adds to it; experience, spread and licences take off; click for yours)">${esc(r.tier)}${(r.modifiers ?? []).length ? `<small> ${esc(r.modifiers.join(' '))}</small>` : ''}${baseRp(r) > 0 ? `<small class="rp"> ${esc(rpShort(baseRp(r)).replace(' rp', ''))}</small>` : ''}</span>`
    + `${st.queued ? `<span class="q">${icon('log', { size: 12, label: 'queued' })}#${st.queued}</span>` : ''}`
    + `${st.ahead ? `<span class="${tone('warn', { icon: 'timer' }).cls}" title="ahead of its time">${icon('timer', { size: 12 })}</span>` : ''}`
    + `<span class="ul">${unlocksHtml(r, Math.max(0, 2 - (other.length ? 1 : 0)))}</span>${xb}${rivalsHtml(st.rivals)}</div></div>`];
  if (st.state === 'known') parts.push(`<span class="ck">${icon('check', { label: look.word })}</span>`);
  else if (st.state === 'locked' || st.state === 'none') parts.push(`<span class="lk">${icon('lock', { label: look.word })}</span>`);
  else if (st.state === 'available') parts.push(`<span class="sr">${look.word}</span>`);
  if (st.state === 'studying') {
    const p = studyShare(r.id);
    parts.push(`<span class="sr">${icon('rp', { label: 'studying' })}</span>`);
    if (p != null) parts.push(`<div class="bar" role="img" aria-label="${Math.round(p * 100)}% studied"><i style="width:${(p * 100).toFixed(1)}%"></i></div>`);
  }
  return parts.join('');
}

function nodeClass(st) {
  return `tt-node st-${st.state}${st.ahead ? ' ahead' : ''}${st.queued ? ' queued' : ''}`;
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];
function eraLabel(i) {
  const d = L.eras[i].decade, next = L.eras[i + 1]?.decade;
  return `Era ${ROMAN[i] ?? i + 1}<small>${d}${next ? `–${String(next - 1).slice(2)}` : ' onward'}</small>`;
}

function edgeCls(e) {
  const a = states.get(e.from)?.state, b = states.get(e.to)?.state;
  return a === 'known' && b === 'known' ? 'k' : a === 'known' ? 'a' : '';
}

function buildCanvas() {
  const nodesHtml = L.nodes.filter(Boolean).map((n) => {
    const r = byId.get(n.id), st = states.get(n.id) ?? { state: 'none', queued: 0, rivals: [], ahead: false };
    return `<div class="${nodeClass(st)}${sel === n.id ? ' sel' : ''}" role="button" tabindex="0" data-tech="${esc(n.id)}" style="left:${n.x}px;top:${n.y}px;width:${n.w}px;height:${n.h}px">${nodeInner(r, st)}</div>`;
  }).join('');
  const edges = L.edges.map((e) => {
    const d = edgeElbow(e.points);
    return `<path class="sh" d="${d}"/><path class="ln ${edgeCls(e)}" data-from="${esc(e.from)}" data-to="${esc(e.to)}" d="${d}" marker-end="url(#tt-arrow)"/>`;
  }).join('');
  const eras = L.eras.map((e, i) => `<div class="tt-era${i % 2 ? ' alt' : ''}" style="top:${e.y}px;height:${e.h + OPTS.eraGap - 4}px"><b>${eraLabel(i)}</b></div>`).join('');
  const wm = `<div class="tt-wm" style="--wm:url('art/emblems/${EMBLEM[branch] ?? 'tc-production'}-256.webp')"></div>`;
  return `<div class="tt-canvas" style="width:${L.width}px;height:${L.height}px">${wm}${eras}`
    + `<svg class="tt-edges" width="${L.width}" height="${L.height}" aria-hidden="true"><defs><marker id="tt-arrow" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L8 4L0 8z" fill="#d2b56f" stroke="none"/></marker></defs>${edges}</svg>`
    + `${nodesHtml}</div>`;
}

/** hoverCardHtml(tid) -> the nested hover card: state, cost tier, needs (with their state), unlocks by name, rivals. */
function hoverCardHtml(tid) {
  const r = byId.get(tid), st = states.get(tid) ?? { state: 'none', queued: 0, rivals: [] };
  const look = STATE_LOOK[st.state]();
  const needs = (r.needs ?? []).map((n) => { const s2 = STATE_LOOK[states.get(n)?.state ?? 'none'](); return `<span>${icon(s2.ic, { size: 12, label: s2.word })}${esc(byId.get(n)?.name ?? n)}${byId.get(n)?.branch !== r.branch ? ` ${emblem(byId.get(n)?.branch, 12)}` : ''}</span>`; }).join('');
  const t = ctxRef.tables ?? {};
  const nameOf = (u) => t.buildings?.index?.has(u) ? t.buildings.rows[t.buildings.index.get(u)].name : t.goods?.index?.has(u) ? t.goods.rows[t.goods.index.get(u)].name
    : t.methods?.index?.has(u) ? t.methods.rows[t.methods.index.get(u)].name : String(u).replace(/_/g, ' ');
  const ul = (r.unlockIds ?? []).slice(0, 8).map((u) => `<span>${unlockIcon(u)}${esc(nameOf(u) ?? u)}</span>`).join('');
  const more = (r.unlockIds ?? []).length > 8 ? `<span class="hc-f">and ${(r.unlockIds.length - 8)} more</span>` : '';
  const rv = st.rivals?.length ? `<div class="hc-r">${icon('flag')}Known by ${esc(st.rivals.map(nationName).join(', '))}</div>` : '';
  return `<div class="hc-t">${medal(r, 34)}<div><b>${esc(r.name ?? r.id)}</b><small>${esc(r.decade)}s · ${esc(r.strand ?? '')} · Era ${esc(tierText(r))}</small></div></div>`
    + `<div class="hc-r"><span class="${look.cls}">${icon(look.ic)}${esc(look.word)}</span>${st.queued ? `<span>${icon('log')}queued #${st.queued}</span>` : ''}${st.ahead ? `<span class="${tone('warn', { icon: 'timer' }).cls}">${icon('timer')}ahead of its time</span>` : ''}</div>`
    + (needs ? `<div class="hc-h">Needs</div><div class="hc-n">${needs}</div>` : '')
    + (ul || TAX.has(r.id) || JOINT.has(r.id) || CB_TOOLS.has(r.id) ? `<div class="hc-h">Unlocks</div><div class="hc-u">${ul}${more}${TAX.has(r.id) ? `<span>${icon('tax')}a new tax</span>` : ''}${JOINT.has(r.id) ? `<span>${icon('scroll')}a joint-stock step</span>` : ''}${CB_TOOLS.has(r.id) ? `<span>${icon('bank')}a central bank tool</span>` : ''}</div>` : '')
    + rv + `<div class="hc-f">${r.anchor ? esc(r.anchor) + ' ' : ''}Click for its cost and the queue.</div>`;
}

function showCard(node) {
  let hc = document.getElementById('tt-hc');
  if (!hc) { hc = document.createElement('div'); hc.id = 'tt-hc'; hc.className = 'tt-hc'; document.body.append(hc); }
  hc.innerHTML = clean(hoverCardHtml(node.dataset.tech));
  hc.hidden = false;
  const z = uiScale(), b = node.getBoundingClientRect(), hb = hc.getBoundingClientRect(), w = hb.width || 300 * z, h = hb.height;
  let x = b.right + 10; if (x + w > innerWidth - 8) x = b.left - w - 10;
  let y = Math.min(Math.max(8, b.top - 6), innerHeight - h - 8);
  hc.style.left = `${Math.max(8, x) / z}px`; hc.style.top = `${y / z}px`;   // the card has zoom: var(--ui)
}
function hideCard() { const hc = document.getElementById('tt-hc'); if (hc) hc.hidden = true; }

const researchOn = () => ctxRef.store?.get('rpWeek') !== undefined;
// auto-upgrade methods (setAutoMethods): the switch shows the order at once, until the snapshot carries it
let autoPending = null;
const autoOn = () => autoPending ?? (ctxRef.store?.get('autoMethods', ctxRef.me) === 1);

function bannerHtml() {
  const me = ctxRef.me;
  const rp = ctxRef.store?.get('rpWeek', me);
  const sIdx = ctxRef.store?.get('studying', me);
  const sId = ok(sIdx) && sIdx >= 0 ? ctxRef.store?.id('techs', sIdx) : null;
  const left = ctxRef.store?.get('studyLeft', me);
  const meId = ctxRef.meId ?? ctxRef.store?.id?.('nations', me);
  const r = sId ? byId.get(sId) : null;
  let cur;
  if (r) {
    const p = studyShare(sId);
    const weeks = ok(left) && ok(rp) && rp > 0 ? Math.ceil(left / rp) : null;
    const next = queue.filter((q) => q !== sId).map((q) => byId.get(q)?.name ?? q).slice(0, 2);
    cur = `${medal(r, 50, 'big')}<div class="tt-cur-b"><span class="tt-lbl">${icon('rp')}Current research</span>`
      + `<span class="tt-cur-n" data-pick="${esc(sId)}" title="${esc(r.name ?? sId)}">${esc(r.name ?? sId)}</span>`
      + `<div class="tt-pbar" role="img" aria-label="${p == null ? 'progress loading' : `${Math.round(p * 100)}% studied`}"><i style="width:${p == null ? 0 : (p * 100).toFixed(1)}%"></i><b>${p == null ? '…' : `${Math.round(p * 100)}%`}</b></div>`
      + `<div class="tt-cur-m">${value(left, 'qty', { icon: 'rp', word: 'Innovation left' })}${weeks != null ? `<span>${icon('timer')}about ${num(weeks)} wk</span>` : ''}`
      + `${next.length ? `<span>${icon('log')}next: ${esc(next.join(' → '))}</span>` : ''}</div></div>`;
  } else {
    cur = `<span class="tt-med big">${emblem(branch, 50)}</span><div class="tt-cur-b"><span class="tt-lbl">${icon('rp')}Current research</span>`
      + `<span class="tt-cur-n none">${rp === undefined ? 'Research is not running on this map yet' : 'Studying nothing: pick an available tech and queue it'}</span>`
      + `${rp === undefined ? `<div class="tt-cur-m">${lockChip('not yet: research')}</div>` : ''}</div>`;
  }
  const lat = latestList();
  const latest = `<span class="tt-lbl">${icon('check')}Latest research</span>`
    + (lat.length ? `<ul>${lat.map((t) => { const a = artFor(t); return `<li data-pick="${esc(t.id)}" title="${esc(t.name ?? t.id)} (${esc(t.decade)}s)"><span class="tt-med sm">${a ? icon(a, { size: 16 }) : emblem(t.branch, 16)}</span><span>${esc(t.name ?? t.id)}</span><span class="ck">${icon('check', { size: 11, label: 'known' })}</span></li>`; }).join('')}</ul>`
      : `<div class="none">Nothing known yet.</div>`);
  let nKnown = 0;
  for (const st of states.values()) if (st.state === 'known') nKnown++;
  const inno = `<span class="tt-lbl">Innovation</span><span class="tt-inno-v">${rp === undefined ? lockChip('not yet') : value(rp, 'qty', { icon: 'rp', explain: `rp:${meId}` })}</span>`
    + `<small>Innovation a week${ctxRef.store?.get('rpCap', me) > 0 ? `, cap ${num(Math.round(ctxRef.store.get('rpCap', me)))}` : ''}</small><small>${icon('tech', { size: 12 })}${num(nKnown)} / ${num(rows.length)} known</small>`
    + (researchOn() ? `<button type="button" class="tt-auto${autoOn() ? ' on' : ''}" data-auto-pm aria-pressed="${autoOn()}" title="${esc(`When on, every tech you learn moves your buildings to the newest production method it opens, as if you switched them by hand; their owners keep it. The newest method is not always the most profitable: labour-saving steps pay only once wages are high.`)}">${icon(autoOn() ? 'check' : 'gear-run', { size: 12 })}Auto-upgrade methods: ${autoOn() ? 'on' : 'off'}</button>` : '');
  return `<div class="tt-cur">${cur}</div><div class="tt-latest">${latest}</div><div class="tt-inno">${inno}</div>`;
}

/** latestList() -> up to 6 techs: those seen becoming known this session first, then known techs of the latest decades. */
function latestList() {
  const out = [], seen = new Set();
  for (const tid of recent) if (byId.has(tid) && !seen.has(tid)) { seen.add(tid); out.push(byId.get(tid)); }
  if (out.length < 6) {
    const known = rows.filter((r) => states.get(r.id)?.state === 'known' && !seen.has(r.id));
    known.sort((a, b) => (b.decade - a.decade) || (rows.indexOf(b) - rows.indexOf(a)));
    out.push(...known.slice(0, 6 - out.length));
  }
  return out.slice(0, 6);
}

function tabsHtml() {
  const bs = [...LANES]; for (const r of rows) if (!bs.includes(r.branch)) bs.push(r.branch);
  return bs.map((b) => {
    const list = rows.filter((r) => r.branch === b);
    const k = list.filter((r) => states.get(r.id)?.state === 'known').length;
    const share = list.length ? k / list.length : 0;
    return `<button type="button" class="tt-tab${b === branch ? ' on' : ''}" role="tab" aria-selected="${b === branch}" data-branch="${esc(b)}" style="--tint:${BRANCH_TINT[b] ?? 'var(--gold)'}">`
      + `<span class="tt-med">${emblem(b, 32)}</span><span class="tt-tab-t"><b>${esc(branchName(b))}</b>`
      + `<small>${icon('check', { size: 11, label: 'known' })}${num(k)} / ${num(list.length)} known</small><span class="tb"><i style="width:${(share * 100).toFixed(1)}%"></i></span></span></button>`;
  }).join('');
}

const LEGEND = () => `<div class="tt-legend" aria-label="legend">`
  + `<span><i class="sw" style="background:#4a4026;border-color:#a48a4c"></i>${icon('check', { size: 12 })}Known</span>`
  + `<span><i class="sw" style="background:#4b5962;border-color:var(--info)"></i>${icon('rp', { size: 12 })}Studying</span>`
  + `<span><i class="sw" style="background:#34495a;border-color:var(--gold)"></i>${icon('tech', { size: 12 })}Available (all needs known)</span>`
  + `<span><i class="sw" style="background:#354045;border-color:#4c4330"></i>${icon('lock', { size: 12 })}Locked</span>`
  + `<span><i class="ln"></i>Needs</span><span><i class="ln k"></i>Needs, known</span>`
  + `<span>${icon('log', { size: 12 })}#1 Queued</span>`
  + `<span class="${tone('warn', { icon: 'timer' }).cls}">${icon('timer', { size: 12 })}Ahead of its time</span>`
  + `<span>${icon('flag', { size: 12 })}Rivals know it</span>`
  + `<span>${emblem('S', 12)}Needs a tech of another branch</span>`
  + `<span>${icon('building', { size: 12 })}${icon('tax', { size: 12 })}${icon('bank', { size: 12 })}Unlocks</span></div>`;

function queueHtml() {
  if (!queue.length) return `<p><small>The queue is empty.</small></p>`;
  // night 3: each item says where it stands (the old note "A tech whose needs are not known waits" read as if about #1)
  const sIdx = ctxRef?.store?.get('studying', ctxRef.me), sId = ok(sIdx) && sIdx >= 0 ? ctxRef.store?.id('techs', sIdx) : null;   // as the banner: straight from the store
  const tag = (q) => { const s = q === sId ? 'studying' : states.get(q)?.state; return s === 'studying' ? ` <small class="${STATE_LOOK.studying().cls}">studying</small>`
    : s === 'locked' || s === 'none' ? ` <small class="tn tn-warn" title="it starts once you know every tech it needs">${icon('lock', { size: 11 })}waits for its needs</small>`
    : s === 'known' ? ` <small class="${STATE_LOOK.known().cls}">known</small>` : ' <small class="tn tn-neutral">next</small>'; };
  return `<div class="qlist">${queue.map((q, i) => `<div data-pick="${esc(q)}">${icon('log', { size: 12 })}#${i + 1} <span>${esc(byId.get(q)?.name ?? q)}</span>${tag(q)}</div>`).join('')}</div>`;
}

function sideHtml() {
  if (!sel && hov && byId.has(hov)) return `<div class="sect-h">${icon('info')}Tech</div><div class="tt-hc in">${hoverCardHtml(hov)}</div>`
    + `<div class="sect-h">${icon('log')}Research queue</div>${queueHtml()}`;
  if (!sel) return `<div class="sect-h">${icon('info')}Pick a tech</div><p>${icon('info')}Hover a tech to read it here; click it for its cost and the queue.</p>`
    + `<div class="sect-h">${icon('log')}Research queue</div>${queueHtml()}`;
  const r = byId.get(sel), st = states.get(sel) ?? { state: 'none', queued: 0, rivals: [] };
  const look = STATE_LOOK[st.state]();
  const me = ctxRef.me, meId = ctxRef.meId ?? ctxRef.store?.id?.('nations', me);
  const out = [`<div class="sd-top">${medal(r, 44, 'big')}<div><h3>${esc(r.name ?? r.id)}</h3>`
    + `<p><small>${esc(r.id)} · ${esc(branchName(r.branch))} · ${esc(r.strand ?? '')}</small></p></div></div>`,
    `<p>${icon('calendar')}${esc(r.decade)}s · Era ${esc(tierText(r))} · <span class="${look.cls}">${icon(look.ic)}${esc(look.word)}</span></p>`];
  if (st.ahead) out.push(`<p class="${tone('warn', { icon: 'timer' }).cls}">${icon('timer')}Ahead of its time: more expensive before ${esc(r.decade)}</p>`);
  const d = selDetail?.id === sel ? selDetail : null;
  const cost = d?.cost?.[me];
  out.push(`<p>${icon('rp')}Cost for you: ${st.state === 'known' ? `${icon('check')}known` : d ? `<span data-explain="techcost:${esc(meId)}:${esc(sel)}">${value(ok(cost) && cost > 0 ? cost : null, 'qty', { icon: 'rp', word: 'Innovation' })}</span>` : `${icon('timer')}…`}</p>`);
  // queue actions (P6 researchQueue { ids }); R4: disabled with a lock chip while research is not built
  const acts = [];
  if (!researchOn()) acts.push(lockChip('not yet: research'));
  else if (st.state === 'known') acts.push(`<span class="${tone('pos', { icon: 'check' }).cls}">${icon('check')}known</span>`);
  else if (st.queued) {
    acts.push(`<button type="button" data-q="first">${icon('play')}Study next</button>`);
    acts.push(`<button type="button" data-q="drop">${icon('close')}Remove from queue</button>`);
  } else acts.push(`<button type="button" data-q="add" ${queue.length >= QUEUE ? 'disabled' : ''}>${icon('log')}Add to research queue (${queue.length}/${QUEUE})</button>`);
  out.push(`<div class="acts">${acts.join('')}</div>`);
  if ((r.needs ?? []).length) out.push(`<div class="sect-h">${icon('back')}Needs</div><div class="needs">${r.needs.map((n) => { const s2 = states.get(n); const lk = STATE_LOOK[s2?.state ?? 'none'](); return `<button type="button" data-pick="${esc(n)}">${icon(lk.ic, { label: lk.word })}${esc(byId.get(n)?.name ?? n)}</button>`; }).join('')}</div>`);
  if (r.unlocks) out.push(`<div class="sect-h">${icon('play')}Unlocks</div><div class="ulk">${unlocksHtml(r, 12)}</div><p><small>${esc(r.unlocks)}</small></p>`);
  // priority 8: what the new methods would do for the player's own buildings at today's prices (worker techEconomy)
  const eco = (d?.economy ?? []).filter((x) => x.sites > 0);
  if (eco.length) {
    const bname = (id) => typeName(ctxRef.tables, id);
    out.push(`<div class="sect-h">${icon('gdp')}In your economy now</div><ul class="tt-eco">${eco.map((x) => `<li>${icon('building', { size: 14 })}<span><b>${esc(x.name)}</b> for your ${x.sites} ${esc(bname(x.building))}${x.sites === 1 ? '' : ' sites'}: `
      + (x.better ? `${x.better} would earn more, <b class="pos">+${esc(money(x.gain))} a week</b> together` : 'none would earn more at today\u2019s prices')
      + `${x.alsoNeeds?.length ? ` <small>(also needs ${esc(x.alsoNeeds.map((n) => byId.get(n)?.name ?? n).join(', '))})</small>` : ''}`
      + `${x.better && st.state === 'known' ? ` <button type="button" data-open="planner" data-args='${esc(JSON.stringify({ type: x.building }))}'>${icon('building', { size: 13 })}Build…</button>` : ''}</span></li>`).join('')}</ul>`
      + `<p><small>${icon('info', { size: 12 })}At this week\u2019s local prices and wages. Private owners keep their production method; you switch state-owned buildings, or any building under a Command Economy.</small></p>`);
  }
  const lic = d?.licence;
  if (lic && researchOn() && st.state !== 'known') {
    const nm = (nid) => ctxRef.tables?.nations?.rows?.find((x) => x.id === nid)?.name ?? nid;
    const body = lic.pending ? `<p class="${tone('info', { icon: 'timer' }).cls}">${icon('timer')}Licence ordered: it is settled at the month end.</p>`
      : !lic.sellers.length ? `<p><small>${icon('lock', { size: 12 })}No nation that knows it will sell a licence.</small></p>`
      : !lic.open ? `<p><small>${icon('lock', { size: 12 })}Learn what it needs first; a licence cannot skip the tree.</small></p>`
      : `<p><small>Lump sum ${esc(money(lic.price))} (you hold ${esc(money(lic.treasury))}), or ${esc(num(lic.royalty * 100, 0))}% of the revenue of your buildings that use it for ${esc(num(lic.royaltyYears, 0))} years. Settled at the month end; progress you made on it is dropped.</small></p>`
        + `<div class="acts">${lic.sellers.slice(0, 3).map((nid) => `<button type="button" data-lic="${esc(nid)}" data-mode="sum" ${lic.treasury < lic.price ? 'disabled' : ''}>${icon('coin')}Buy licence from ${esc(nm(nid))}</button>`
          + `<button type="button" data-lic="${esc(nid)}" data-mode="royalty">${icon('scroll')}Pay royalty to ${esc(nm(nid))}</button>`).join('')}</div>`;
    out.push(`<div class="sect-h">${icon('coin')}Licence</div>${body}`);
  }
  const knownBy = d?.known ?? null;
  out.push(`<div class="sect-h">${icon('flag')}Known by</div><p>${knownBy == null ? `${icon('timer')}…` : knownBy.length ? knownBy.map((nid) => { const n = ctxRef.store?.idx('nations', nid) ?? -1; return `<span>${n >= 0 ? `<i class="sw" style="background:${esc(nationColour(n))}"></i>` : ''}${esc(ctxRef.tables?.nations?.rows?.[n]?.name ?? nid)}</span>`; }).join(', ') : 'nobody yet'}</p>`);
  if (researchOn()) out.push(`<div class="sect-h">${icon('log')}Research queue</div>${queueHtml()}<p><small>A queued tech whose needs you do not know yet waits until you learn them.</small></p>`);
  return clean(out.join(''));
}

function paintSide() { const s = el?.querySelector('.tt-side'); if (s) s.innerHTML = sideHtml(); }
function paintBanner() { const b = el?.querySelector('.tt-ban'); if (b) b.innerHTML = bannerHtml(); }
function paintTabs() { const t = el?.querySelector('.tt-tabs'); if (t) t.innerHTML = tabsHtml(); }

async function loadDetail(tid) {
  loading = tid;
  try {
    const d = await ctxRef.detail('tech', tid);
    if (loading !== tid || !el) return;
    selDetail = d;
  } catch (e) {
    if (!/busy/.test(e.message)) selDetail = { id: tid, known: [], cost: null, error: e.message };
  }
  paintSide();
}

async function loadStudyCost(tid) {
  try {
    const d = await ctxRef.detail('tech', tid);
    studyCost = d?.cost?.[ctxRef.me] ?? null; studyCostFor = tid;
    patchNode(tid); paintBanner();
  } catch { /* busy: next month */ }
}

function patchNode(tid) {
  const node = el?.querySelector(`.tt-node[data-tech="${String(tid).replace(/["\\]/g, '')}"]`);
  if (!node) return;
  const st = states.get(tid);
  node.className = `${nodeClass(st)}${sel === tid ? ' sel' : ''}`;
  node.innerHTML = nodeInner(byId.get(tid), st);
}

function paintEdges() {
  for (const p of el?.querySelectorAll('.tt-edges path.ln') ?? []) {
    const lit = p.classList.contains('lit');
    p.setAttribute('class', `ln ${edgeCls({ from: p.dataset.from, to: p.dataset.to })}${lit ? ' lit' : ''}`);
  }
}

let treeObserver = null, columns = 0;
function columnsFor(sc) {
  const avail = (sc?.clientWidth || 900) - 4;
  return Math.max(1, Math.floor((avail - 2 * OPTS.padX + OPTS.gapX) / (OPTS.nodeW + OPTS.gapX)));
}

function setBranch(b) {
  if (!rows.some((r) => r.branch === b)) return;
  branch = lastBranch = b;
  const list = rows.filter((r) => r.branch === b);
  inBranch = new Set(list.map((r) => r.id));
  const sc = el?.querySelector('.tt-scroll');
  columns = columnsFor(sc);
  L = layoutDown(list, { ...OPTS, perRow: columns });
  if (sc) { sc.innerHTML = buildCanvas(); sc.scrollTop = 0; sc.scrollLeft = 0; wireCanvas(); }
  paintTabs();
}

function select(tid) {
  if (!byId.has(tid)) return;
  hideCard();
  const prev = sel; sel = tid;
  if (!inBranch.has(tid)) setBranch(byId.get(tid).branch);
  else if (prev) patchNode(prev);
  patchNode(tid);
  selDetail = null; selWeek = ctxRef.store?.week ?? null;
  ctxRef.bus.emit('select', { type: 'tech', id: tid });
  paintSide();
  loadDetail(tid);
}

function sendQueue() {
  ctxRef.send({ kind: 'researchQueue', args: { ids: queue.slice(0, QUEUE) } });
  recompute(true);
  paintSide(); paintBanner();
}

function onClick(e) {
  const ap = e.target.closest('[data-auto-pm]');
  if (ap && el.contains(ap)) { const on = !autoOn(); ctxRef.send({ kind: 'setAutoMethods', args: { on } }); autoPending = on; paintBanner(); return; }
  const lb = e.target.closest('[data-lic]');
  if (lb && el.contains(lb) && sel && !lb.disabled) {
    const seller = lb.dataset.lic, mode = lb.dataset.mode, tech = sel;
    ctxRef.send({ kind: 'buyLicence', args: { tech, seller, mode } }); if (selDetail?.licence) selDetail.licence.pending = true; paintSide();
    return;
  }
  const q = e.target.closest('[data-q]');
  if (q && el.contains(q) && sel) {
    const act = q.dataset.q;
    if (act === 'add' && !queue.includes(sel) && queue.length < QUEUE) queue.push(sel);
    else if (act === 'drop') queue = queue.filter((x) => x !== sel);
    else if (act === 'first') queue = [sel, ...queue.filter((x) => x !== sel)];
    sendQueue();
    return;
  }
  const tb = e.target.closest('[data-branch]');
  if (tb && el.contains(tb)) { if (tb.dataset.branch !== branch) setBranch(tb.dataset.branch); return; }
  if (e.target.closest('[data-explain]')) return;           // the tooltip layer pins it
  const p = e.target.closest('[data-pick]');
  if (p && el.contains(p)) { select(p.dataset.pick); el.querySelector(`.tt-node[data-tech="${p.dataset.pick}"]`)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); return; }
  const n = e.target.closest('.tt-node');
  if (n && el.contains(n)) select(n.dataset.tech);
}

function onKey(e) {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.classList?.contains('tt-node')) { e.preventDefault(); select(e.target.dataset.tech); }
}

function hoverOn(tid) {
  const cv = el?.querySelector('.tt-canvas');
  if (!cv) return;
  const c = chainFor(tid), lit = new Set([...c.back, ...c.fwd, tid]);
  cv.classList.add('hov');
  for (const n of cv.querySelectorAll('.tt-node')) { n.classList.toggle('lit', lit.has(n.dataset.tech)); n.classList.toggle('hv', n.dataset.tech === tid); }
  for (const p of cv.querySelectorAll('.tt-edges path[data-to]')) p.classList.toggle('lit', lit.has(p.dataset.from) && lit.has(p.dataset.to));
}
function hoverClear() {
  const cv = el?.querySelector('.tt-canvas');
  if (!cv) return;
  cv.classList.remove('hov');
  for (const x of cv.querySelectorAll('.lit, .hv')) x.classList.remove('lit', 'hv');
}

function wireCanvas() {
  hoverOff?.(); hoverOff = null;
  const cv = el?.querySelector('.tt-canvas');
  if (!cv) return;
  const over = (e) => { const n = e.target.closest?.('.tt-node'); if (n) { hoverOn(n.dataset.tech); if (sel) showCard(n); else if (hov !== n.dataset.tech) { hov = n.dataset.tech; paintSide(); } } };
  const out = (e) => { if (!e.relatedTarget?.closest?.('.tt-node')) { hoverClear(); hideCard(); if (hov) { hov = null; if (!sel) paintSide(); } } };
  cv.addEventListener('pointerover', over); cv.addEventListener('pointerout', out);
  cv.addEventListener('focusin', over); cv.addEventListener('focusout', out);
  hoverOff = () => { cv.removeEventListener('pointerover', over); cv.removeEventListener('pointerout', out); cv.removeEventListener('focusin', over); cv.removeEventListener('focusout', out); };
}

/** recompute(force): node states from the snapshot; patches only the nodes whose look changed. */
function recompute(force = false) {
  const store = ctxRef.store, me = ctxRef.me;
  const tech = store?.get('tech');
  const studying = store?.get('studying', me);
  const simIds = store?.static?.ids?.techs ?? [];
  const year = store?.date?.year ?? null;
  // a known tech leaves the local queue; the studied one goes first (the sim pops it when learned)
  { const kn = knownIn(tech, simIds, me); if (kn) queue = queue.filter((q) => !kn(q)); }
  let h = 0;
  if (tech) for (let i = 0; i < tech.length; i++) if (tech[i]) h = (h * 31 + i + 1) >>> 0;
  const am = store?.get('autoMethods', me);
  if (autoPending != null && (am === 1) === autoPending) autoPending = null;
  const s = `${am}|${h}|${studying}|${year}|${queue.join(',')}|${studyCostFor}|${ok(store?.get('studyLeft', me)) ? Math.round(store.get('studyLeft', me)) : ''}`;
  if (!force && s === sig) return false;
  sig = s;
  const next = techStates({ rows, simIds, tech: tech ?? null, me, studying: ok(studying) ? studying : -1, queue, year });
  const changed = [];
  const knownNow = new Set();
  for (const [tid, st] of next) {
    if (st.state === 'known') knownNow.add(tid);
    const old = states.get(tid);
    if (!old || old.state !== st.state || old.queued !== st.queued || old.ahead !== st.ahead || old.rivals.length !== st.rivals.length || st.state === 'studying') changed.push(tid);
  }
  if (seenKnown && tech) for (const tid of knownNow) if (!seenKnown.has(tid)) { recent.unshift(tid); if (recent.length > 12) recent.pop(); }
  if (tech) seenKnown = knownNow;
  const knownMoved = changed.some((tid) => next.get(tid).state === 'known' || states.get(tid)?.state === 'known');
  states = next;
  for (const tid of changed) patchNode(tid);
  if (knownMoved) { paintEdges(); paintTabs(); }
  const sId = ok(studying) && studying >= 0 ? simIds[studying] : null;
  if (sId && studyCostFor !== sId) { studyCostFor = sId; studyCost = null; loadStudyCost(sId); }
  return true;
}

export function mount(target, ctx) {
  el = target; ctxRef = ctx; sel = null; sig = ''; states = new Map(); selDetail = null; studyCost = null; studyCostFor = null;
  injectCss();
  el.innerHTML = `<section class="tt" data-screen="techtree"><div class="tt-ban"><div>${icon('timer')}…</div></div></section>`;
  techRows(ctx).then((rs) => {
    if (el !== target) return;
    rows = rs; byId = new Map(rows.map((r) => [r.id, r])); chains = new Map();
    const simIds = ctx.store?.static?.ids?.techs ?? [];
    states = techStates({ rows, simIds, tech: ctx.store?.get('tech') ?? null, me: ctx.me, studying: -1, queue, year: ctx.store?.date?.year ?? null });
    const want = ctx.args?.tech && byId.has(ctx.args.tech) ? byId.get(ctx.args.tech).branch : ctx.args?.branch ?? lastBranch;
    branch = rows.some((r) => r.branch === want) ? want : rows[0]?.branch ?? 'P';
    el.innerHTML = `<section class="tt" data-screen="techtree"><div class="tt-ban"></div>`
      + `${!simIds.length || ctx.store?.get('tech') === undefined ? `<p>${lockChip('not yet')} <small>This map's simulation has no research yet: the tree shows the ${rows.length} techs and their needs; who knows what comes with research.</small></p>` : ''}`
      + `<div class="tt-tabs" role="tablist"></div>${LEGEND()}`
      + `<div class="tt-main"><div class="tt-scroll"></div><aside class="tt-side"></aside></div></section>`;
    setBranch(branch);
    const sc = el.querySelector('.tt-scroll');
    if (sc && typeof ResizeObserver !== 'undefined') {
      treeObserver = new ResizeObserver(() => {
        if (!sc.clientWidth || columnsFor(sc) === columns) return;
        const top = sc.scrollTop;
        setBranch(branch);
        sc.scrollTop = top;
      });
      treeObserver.observe(sc);
    }
    paintSide();
    el.addEventListener('click', onClick);
    el.addEventListener('keydown', onKey);
    recompute(true);
    paintBanner(); paintTabs(); paintEdges();
    if (ctx.args?.tech) select(ctx.args.tech);
    else if (restoreSel && byId.has(restoreSel)) select(restoreSel);
    restoreSel = null;
  }).catch((e) => {
    if (el === target) el.innerHTML = `<section class="tt"><p>${lockChip('not yet')} ${esc(clean(e.message))}</p></section>`;
  });
}

/** update(snap): banner numbers every week; node looks only when a known bit, the studied tech or the year changed. */
export function update(snap) {
  if (!el || !L) return;
  // night 3: the side panel (queue tags, the picked tech's state) follows the week too, not only a new pick
  if (recompute(false)) paintSide();
  paintBanner();
  if (sel && selWeek != null && snap?.week != null && snap.week - selWeek >= 4) { selWeek = snap.week; loadDetail(sel); }
}

export function unmount() {
  treeObserver?.disconnect(); treeObserver = null;
  hoverOff?.(); hoverOff = null; if (typeof document !== 'undefined') hideCard();
  el?.removeEventListener('click', onClick);
  el?.removeEventListener('keydown', onKey);
  if (el) el.innerHTML = '';
  el = null; L = null;
}
