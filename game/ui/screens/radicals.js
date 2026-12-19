// Radicals and Loyalists (Raymond 19 Dec 2026: "radicals and loyalists need their own screen"). Victoria 3 shows them as
// the country's Radicals / Loyalists / Neutrals with the month's change and their split by interest group and by profession
// (RADICALS_TOOLTIP, RADICALS_SUMMARY_IG_*, RADICALS_SUMMARY_POP_TYPE_* in interfaces_l_english.yml). Here they get a side
// panel in the V3 nation-panel shape (kit/vpanel.js): head plate, then tabs Overview (why they moved last month, with the
// lever for each cause), Professions, Interest Groups, States. Turmoil itself stays a state status (kit/turmoil.js): the
// States tab marks only the states past the line where its penalties start. Rules: design/unrest-diplomacy.md, Turmoil.
// Data: snapshot radG / loyG (share of each state x profession group), gainR / gainL (last month's gains per state by
// source, turmoil points), pHead (thousands of people), unrest (radical share of the state), lean (who backs which group).
//
//   radicalsModel(tables, snap, statik, me) -> { people, rad, loy, neutral, dRad, dLoy, srcR, srcL, profs, igs, states } (pure)
//   radicalsHtml(model, st) -> HTML (pure)
//   stateMood(snap arrays, s, nP) -> one state's { people, rad, loy, neutral, srcR, srcL, dRad, dLoy } (pure); stateMoodHtml(mood, sid) -> its State panel section body
//   rlBar(radShare, loyShare) -> the radical | neutral | loyal strip

import { esc } from '../kit/html.js';
import { icon, iconTier } from '../kit/icons.js';
import { kHeads, pct } from '../kit/fmt.js';
import { chip } from '../kit/chips.js';
import { stateLink } from '../kit/pricetip.js';
import { ownStatesOf } from '../kit/own.js';
import { turmoilStep, turmoilChip, turmoilEffectsHtml, TURMOIL_FROM } from '../kit/turmoil.js';
import { vpState, vpTile, vpHead, vpTabs, vpSec, vpStrip, vpRow, vpSorted, vpBind, vpEmpty, vpCss } from '../kit/vpanel.js';
import { SRC_R, SRC_L } from '../../core/politics/unrest.js';
import { TAX_NAMES, TAX_LEGITIMACY, legitimacyGain } from '../../core/politics/loyalty.js';
import { G } from '../../core/politics/consts.js';

export const id = 'radicals';

const go = (screen, args, label, ic, tip) => `<button type="button" data-open="${esc(screen)}"${args ? ` data-args='${esc(JSON.stringify(args))}'` : ''} title="${esc(tip)}">${icon(ic, { size: 13 })}${esc(label)}</button>`;

const government = () => go('interests',null,'Government','interests','Review the coalition and its legitimacy');
const taxes = () => go('money',{tab:'budget'},'Taxes','coin','Review tax rates in the budget');
const movements = () => go('laws',{tab:'movements'},'Movements','ig','Review demands and the laws each movement supports');
const work = () => go('workforce',null,'Wages','worker','Compare wages between professions');

/** What moves people toward radical, and the lever the player has against it (V3's monthly pop radicalism causes). */
export const CAUSE_R = Object.freeze({
  sol_fall: { icon: 'coin', word: 'Standard of living fell', help: 'People whose standard of living fell since last month turn radical (3% per point; peasants 1%).',
    acts: () => [go('population', null, 'Population', 'people', 'Where people live worst'), go('workforce', null, 'Wages', 'worker', 'Wages by profession')] },
  below_expected: { icon: 'basket', word: 'Below the standard they expect', help: 'Expectations depend on social class, literacy, subsistence work and taxes. Each point short adds 0.3% a month, up to 7.5% per point.',
    acts: () => [taxes(), go('market', null, 'Prices', 'market', 'Dear goods lower the standard of living')] },
  hunger: { icon: 'grain', word: 'Hunger', help: 'Below 40% food security after health and welfare benefits, hunger can radicalise up to 75% of a group.',
    acts: () => [go('population', { tab: 'food' }, 'Food security', 'grain', 'Who is starving and the relief you can order')] },
  fired: { icon: 'worker', word: 'Lost their jobs', help: '10% of the people laid off turn radical once.',
    acts: () => [go('planner', null, 'Build', 'crane', 'New buildings hire the jobless'), go('money', { tab: 'budget' }, 'Works programme', 'shovel-rail', 'Public works employ the jobless')] },
  events: { icon: 'scroll', word: 'Events', help: 'Petitions, bank failures, lockouts and other events this month.',
    acts: () => [go('interests', null, 'Politics', 'interests', 'Interest groups and their demands')] },
  cooled: { icon: 'coin', word: 'Calmed (life got better, good news)', help: 'Radicals who turned neutral again.', acts: () => [] },
  diluted: { icon:'people', word:'Migration and deaths', help:'Net change as people arrive, leave or die. Newborns start neutral.', acts:()=>[go('population',null,'Population','people','Inspect migration')] },
  legitimacy: { icon:'crown', word:'Low legitimacy', help:'Below 50 legitimacy, interest group members move toward radicalism.', acts:()=>[government(),taxes()] },
  movements: { icon:'ig', word:'Political movements', help:'Movements above 50% activism can radicalise supporters.', acts:()=>[movements()] },
  moves: { icon:'worker', word:'Worse off after moving', help:'People whose living standard fell after changing profession or state.', acts:()=>[work()] },
  revolution: { icon:'unrest', word:'Revolution', help:'Radicals who became neutral as a revolution began or ended.', acts:()=>[government()] },
});
export const CAUSE_L = Object.freeze({
  sol_rise: { icon: 'coin', word: 'Standard of living rose', help: 'People whose standard of living rose since last month turn loyal.' },
  events: { icon: 'scroll', word: 'Events', help: 'Concessions, patronage and other events this month.' },
  turned: { icon: 'unrest', word: 'Turned neutral (radical push)', help: 'A push toward radical first turns loyalists neutral.' },
  diluted: { ...CAUSE_R.diluted },
  legitimacy: { icon:'crown', word:'High legitimacy', help:'From 75 legitimacy, interest group members move toward loyalty.', acts:()=>[government()] },
  movements: { icon:'ig', word:'Demands met', help:'Supporters of a movement that welcomed a new law became loyal.', acts:()=>[movements()] },
  moves: { icon:'worker', word:'Better off after moving', help:'People whose living standard rose after changing profession or state.', acts:()=>[work()] },
});

const fin = (x) => (Number.isFinite(x) ? x : 0);

export function radicalsModel(tables, snap, statik, me) {
  const A = snap?.arrays ?? {}, ids = statik?.ids ?? {};
  const nP = ids.professions?.length ?? 0, nS = statik?.stateNation?.length ?? 0, nN = ids.nations?.length ?? 1;
  const head = A.pHead, R = A.radG, Lo = A.loyG;
  const ready = !!(head && R && Lo && nP && R.length === nS * nP && head.length === nS * nP);
  const own = ownStatesOf(statik?.stateNation, me);
  const pName = (p) => tables?.professions?.rows?.find((r) => r.id === ids.professions[p])?.name ?? ids.professions[p];
  const sRow = (s) => tables?.states?.rows?.[s];
  const m = { ready, people: 0, rad: 0, loy: 0, neutral: 0, dRad: 0, dLoy: 0, srcR: {}, srcL: {}, profs: [], igs: [], states: [] };
  if (!ready) return m;
  m.points = A.legitimacy?.[me];
  m.tier = A.taxPressure?.[me];
  m.history = [];
  if (A.moodHistory && A.moodStart) for (let w=Math.max(A.moodStart[0],snap.week-52); w<=snap.week; w++) {
    let r=0,l=0;
    for (const s of own) {
      const j = 2*(53*s+w%53);
      r+=A.moodHistory[j]; l+=A.moodHistory[j+1];
    }
    m.history.push({w,r,l});
  }
  const actual = new Float64Array(nP), expected = new Float64Array(nP);
  const pR = new Float64Array(nP), pL = new Float64Array(nP), pH = new Float64Array(nP);
  for (const k of SRC_R) m.srcR[k] = 0;
  for (const k of SRC_L) m.srcL[k] = 0;
  for (const s of own) {
    for (let p = 0; p < nP; p++) {
      const g = s * nP + p, hh = fin(head[g]);
      actual[p] += hh*fin(A.pWl?.[g]); expected[p] += hh*fin(A.expectedSol?.[g]);
      pH[p] += hh; pR[p] += hh * fin(R[g]); pL[p] += hh * fin(Lo[g]);
    }
    const sm = stateMood(A, s, nP), h = sm.people, r = sm.rad, l = sm.loy;
    for (const k of SRC_R) m.srcR[k] += sm.srcR[k];
    for (const k of SRC_L) m.srcL[k] += sm.srcL[k];
    m.people += h; m.rad += r; m.loy += l;
    const share = h > 0 ? r / h : 0, turmoil = Number.isFinite(A.unrest?.[s]) ? A.unrest[s] : 100 * share;
    m.states.push({ s, id: sRow(s)?.id ?? String(s), name: sRow(s)?.name ?? String(s), people: h, rad: r, loy: l, share, lshare: h > 0 ? l / h : 0, turmoil, relief:A.policeRelief?.[s], step: turmoilStep(turmoil) });
  }
  m.neutral = Math.max(0, m.people - m.rad - m.loy);
  m.dRad = Object.values(m.srcR).reduce((a, b) => a + b, 0);
  m.dLoy = Object.values(m.srcL).reduce((a, b) => a + b, 0);
  for (let p = 0; p < nP; p++) if (pH[p] > 0) m.profs.push({ p, id: ids.professions[p], name: pName(p), people: pH[p], rad: pR[p], loy: pL[p], share: pR[p] / pH[p], lshare: pL[p] / pH[p] });
  if (A.pWl && A.expectedSol) for (const x of m.profs) {
    x.more = '<div class="vp-kv"><span>Standard of living</span><b>'+ (actual[x.p]/x.people).toFixed(2)
      +'</b></div><div class="vp-kv"><span>Expected last month</span><b>'+ (expected[x.p]/x.people).toFixed(2)
      +'</b></div><div class="vp-acts">'+work()+taxes()+'</div>';
  }
  if (snap.government?.nation===me && snap.government.allegiance) {
    m.igs=snap.government.allegiance.filter(x=>x.people>0).map(x=>({...x,
      name:tables?.interest_groups?.rows?.find(r=>r.id===x.id)?.name ?? x.id,
      share:x.rad/x.people,lshare:x.loy/x.people}));
    return m;
  }
  // by interest group: each profession's radicals and loyalists split by its leaning (snapshot lean, nation x profession x group, %)
  const lean = A.lean, NG = lean && nP ? Math.round(lean.length / (nN * nP)) : 0;
  if (NG > 0 && lean.length === nN * nP * NG) {
    const igIds = G.length === NG ? G : (tables?.interest_groups?.rows ?? []).slice(0, NG).map((r) => r.id);
    for (let i = 0; i < NG; i++) {
      let r = 0, l = 0, h = 0;
      for (let p = 0; p < nP; p++) { const w = fin(lean[(me * nP + p) * NG + i]) / 100; r += pR[p] * w; l += pL[p] * w; h += pH[p] * w; }
      const row = tables?.interest_groups?.rows?.find((x) => x.id === igIds[i]);
      if (h > 0) m.igs.push({ id: igIds[i], name: row?.name ?? igIds[i], people: h, rad: r, loy: l, share: r / h, lshare: l / h });
    }
  }
  return m;
}

/** stateMood(A, s, nP) -> one state's radicals, loyalists and neutrals (thousands of people) and last month's change by cause. Pure. */
export function stateMood(A, s, nP) {
  const head = A?.pHead, R = A?.radG, Lo = A?.loyG;
  const o = { ready: false, people: 0, rad: 0, loy: 0, neutral: 0, srcR: {}, srcL: {}, dRad: 0, dLoy: 0 };
  for (const k of SRC_R) o.srcR[k] = 0;
  for (const k of SRC_L) o.srcL[k] = 0;
  if (!head || !R || !Lo || !nP || s < 0 || R.length < (s + 1) * nP || head.length < (s + 1) * nP) return o;
  o.ready = true;
  for (let p = 0; p < nP; p++) { const g = s * nP + p, hh = fin(head[g]); o.people += hh; o.rad += hh * fin(R[g]); o.loy += hh * fin(Lo[g]); }
  const nS = Math.round(head.length / nP);
  // last month's gains are turmoil points (percent of the state's people): to people, x heads / 100
  if (A.gainR?.length === nS * SRC_R.length) SRC_R.forEach((k, i) => { o.srcR[k] = fin(A.gainR[s * SRC_R.length + i]) * (A.monthHeads?.[s] ?? o.people) / 100; });
  if (A.gainL?.length === nS * SRC_L.length) SRC_L.forEach((k, i) => { o.srcL[k] = fin(A.gainL[s * SRC_L.length + i]) * (A.monthHeads?.[s] ?? o.people) / 100; });
  o.neutral = Math.max(0, o.people - o.rad - o.loy);
  o.dRad = Object.values(o.srcR).reduce((a, b) => a + b, 0);
  o.dLoy = Object.values(o.srcL).reduce((a, b) => a + b, 0);
  return o;
}

// ---------------------------------------------------------------- HTML

const signed = (v) => `${v >= 0 ? '+' : '−'}${kHeads(Math.abs(v))}`;
const tone = (v, upIsBad) => (Math.abs(v) < 0.0005 ? '' : (v > 0) === upIsBad ? 'tn-neg' : 'tn-pos');

/** bar(r, l) -> a V3 radical | neutral | loyal strip. */
export function rlBar(r, l) { return bar(r, l); }
function bar(r, l) {
  const w = (x) => `${Math.max(0, Math.min(100, 100 * x)).toFixed(1)}%`;
  return `<span class="rl-bar" title="${esc(`radicals ${pct(r)} · neutral ${pct(Math.max(0, 1 - r - l))} · loyalists ${pct(l)}`)}"><i class="r" style="width:${w(r)}"></i><i class="n" style="width:${w(Math.max(0, 1 - r - l))}"></i><i class="l" style="width:${w(l)}"></i></span>`;
}

function plateHtml(m) {
  const sh = (x) => (m.people > 0 ? pct(x / m.people) : '—');
  return vpHead({ ic: 'unrest', big: esc(kHeads(m.rad)), label: `radicals · ${esc(sh(m.rad))} of your people`,
    tip: 'People who oppose the government. In a state where they pass ' + TURMOIL_FROM + '% the state is in turmoil: taxes are wasted, construction slows and migrants stay away.' }, [
    vpTile('unrest', `<span class="${tone(m.dRad, true)}">${esc(signed(m.dRad))}</span>`, 'radicals last month', 'Change in radicals over the last month, by cause in the Overview tab'),
    vpTile('crown', esc(kHeads(m.loy)), `loyalists · ${esc(sh(m.loy))}`, 'People who back the government'),
    vpTile('crown', `<span class="${tone(m.dLoy, false)}">${esc(signed(m.dLoy))}</span>`, 'loyalists last month', 'Change in loyalists over the last month'),
    vpTile('people', esc(kHeads(m.neutral)), `neutral · ${esc(sh(m.neutral))}`, 'Neither radical nor loyal'),
  ]);
}

function historyHtml(m,st) {
  if (m.history.length < 2) return vpEmpty('History starts after the first week.');
  const first=m.history[0], last=m.history.at(-1);
  const summary = '<div class="vp-kv"><b>Change over '+(last.w-first.w)+' weeks</b></div>'
    +'<div class="vp-kv"><span>Radicals</span><b>'+signed(last.r-first.r)+'</b></div>'
    +'<div class="vp-kv"><span>Loyalists</span><b>'+signed(last.l-first.l)+'</b></div>';
  const rows = m.history.slice().reverse().map(x => '<div class="vp-kv"><span>Week '+x.w+'</span><span>'+kHeads(x.r)+' radicals</span><span>'+kHeads(x.l)+' loyalists</span></div>').join('');
  return summary+vpSec(st,'weeks','Weekly totals','timer','',rows);
}

function politicsHtml(m) {
  if (m.points == null) return '';
  const rate = legitimacyGain(m.points), delta = TAX_LEGITIMACY[m.tier];
  return '<div class="rl-government"><div class="vp-kv"><b>Legitimacy '+m.points+'/100</b><span>'
    +(rate ? (Math.abs(rate)*100).toFixed(2)+'% of members toward '+(rate>0?'loyalty':'radicalism')+' monthly' : 'No monthly effect')+'</span></div>'
    +(delta == null ? '' : '<div class="vp-kv" title="The highest equivalent band among active taxes sets pressure."><span>'+TAX_NAMES[m.tier]+' tax pressure</span><b>'+(delta>0?'+':'')+delta+' legitimacy</b></div>')
    +'<div class="vp-acts">'+government()+taxes()+movements()+'</div></div>';
}

function causesHtml(m, st) {
  const rows = SRC_R.filter((k) => Math.abs(m.srcR[k]) >= 0.0005).sort((a, b) => m.srcR[b] - m.srcR[a]);
  const bodyR = rows.length ? rows.map((k) => {
    const c = CAUSE_R[k], v = m.srcR[k], acts = v > 0 ? c.acts() : [];
    return vpRow(st, { id: `r:${k}`, ic: c.icon, name: esc(c.word), tip: c.help, cols: [`<b class="${tone(v, true)}">${esc(signed(v))}</b>`],
      more: `<div class="vp-kv">${esc(c.help)}</div>` + (acts.length ? `<div class="vp-acts">${acts.join('')}</div>` : '') });
  }).join('') : vpEmpty(`${icon('check')}No one turned radical last month.`);
  const rowsL = SRC_L.filter((k) => Math.abs(m.srcL[k]) >= 0.0005).sort((a, b) => m.srcL[b] - m.srcL[a]);
  const bodyL = rowsL.length ? rowsL.map((k) => {
    const c = CAUSE_L[k], v = m.srcL[k];
    return vpRow(st, { id: `l:${k}`, ic: c.icon, name: esc(c.word), tip: c.help, cols: [`<b class="${tone(v, false)}">${esc(signed(v))}</b>`], more: `<div class="vp-kv">${esc(c.help)}</div><div class="vp-acts">${(c.acts?.() ?? []).join('')}</div>` });
  }).join('') : vpEmpty('No change among loyalists last month.');
  const hot = m.states.filter((x) => x.step > 0).sort((a, b) => b.turmoil - a.turmoil);
  const hotHtml = hot.length ? hot.map((x) => `<div class="vp-kv rl-hot">${turmoilChip(x.turmoil, x.id, x.relief)}${stateLink(x.id, x.name, { tab: 'overview' })}${turmoilEffectsHtml(x.turmoil,x.relief)}</div>`).join('')
    : vpEmpty(`${icon('check')}No state is in turmoil (radicals under ${TURMOIL_FROM}% everywhere).`);
  return politicsHtml(m) + vpSec(st, 'whyR', 'Radicals last month', 'unrest', `<b class="${tone(m.dRad, true)}">${esc(signed(m.dRad))}</b>`, bodyR, 'What turned people radical last month, and what calmed them. Open a cause for its lever.')
    + vpSec(st, 'whyL', 'Loyalists last month', 'crown', `<b class="${tone(m.dLoy, false)}">${esc(signed(m.dLoy))}</b>`, bodyL)
    + vpSec(st, 'hot', 'States in turmoil', 'warning', hot.length ? chip('neg', String(hot.length)) : '', hotHtml, `A state is in turmoil once its radicals pass ${TURMOIL_FROM}% of its people; its penalties grow at 50% and 75%.`);
}

function groupTable(rows, scope, st, { ic, label, link }) {
  if (!rows.length) return vpEmpty('No data yet.');
  const body = vpSorted(rows, scope, st, { name: (x) => x.name, rad: (x) => x.rad, share: (x) => x.share, loy: (x) => x.loy }).map((x) => vpRow(st, { id: `${scope}:${x.id}`, ic: ic(x), name: link ? link(x) : esc(x.name),
    cols: [`<span class="${x.share >= TURMOIL_FROM / 100 ? 'tn-neg' : ''}">${esc(kHeads(x.rad))}</span>`, esc(pct(x.share)), esc(kHeads(x.loy))],
    more: `<div class="vp-kv">${bar(x.share, x.lshare)}</div><div class="vp-kv"><span class="k">People</span>${esc(kHeads(x.people))}</div>`
      + `<div class="vp-kv"><span class="k">Radicals</span>${esc(kHeads(x.rad))} (${esc(pct(x.share))})</div><div class="vp-kv"><span class="k">Loyalists</span>${esc(kHeads(x.loy))} (${esc(pct(x.lshare))})</div>`
      + (x.step ? `<div class="vp-kv">${turmoilChip(x.turmoil, x.id, x.relief)}${turmoilEffectsHtml(x.turmoil,x.relief)}</div>` : '')
      + (x.more ?? '') })).join('');
  return vpStrip(scope, [{ key: 'name', label, num: false }, { key: 'rad', label: 'Radicals' }, { key: 'share', label: 'Share', tip: 'Radicals as a share of these people' }, { key: 'loy', label: 'Loyalists' }], st) + body;
}

/**
 * stateMoodHtml(mood, sid) -> the State panel's Radicals and Loyalists body (V3 state tooltip: radicals, loyalists, neutrals
 * and the month's change): the strip, the three counts with their share, last month's change by cause with its lever,
 * and the way into the country screen. Pure.
 */
export function stateMoodHtml(o, sid) {
  if (!o?.ready) return vpEmpty('Radicals and loyalists are not tracked in this game.');
  const sh = (x) => (o.people > 0 ? x / o.people : 0);
  const kv = (ic, label, val, tip, cls = '') => `<div class="sv-kv" title="${esc(tip)}"><span>${icon(ic)}${esc(label)}</span><span class="num${cls ? ` ${cls}` : ''}">${val}</span></div>`;
  const delta = (v, upIsBad) => (Math.abs(v) < 0.0005 ? '' : ` <small class="${tone(v, upIsBad)}">${esc(signed(v))} last month</small>`);
  const rShare = sh(o.rad);
  let out = `<div class="sv-kv rl-st">${bar(rShare, sh(o.loy))}</div>`
    + kv('unrest', 'Radicals', `${esc(kHeads(o.rad))} · ${esc(pct(rShare))}${delta(o.dRad, true)}`, `People here who oppose the government. Past ${TURMOIL_FROM}% the state is in turmoil.`, rShare >= TURMOIL_FROM / 100 ? 'tn-neg' : '')
    + kv('crown', 'Loyalists', `${esc(kHeads(o.loy))} · ${esc(pct(sh(o.loy)))}${delta(o.dLoy, false)}`, 'People here who back the government')
    + kv('people', 'Neutral', `${esc(kHeads(o.neutral))} · ${esc(pct(sh(o.neutral)))}`, 'Neither radical nor loyal');
  const rows = SRC_R.filter((k) => Math.abs(o.srcR[k]) >= 0.0005).sort((a, b) => o.srcR[b] - o.srcR[a]);
  const rowsL = SRC_L.filter((k) => Math.abs(o.srcL[k]) >= 0.0005).sort((a, b) => o.srcL[b] - o.srcL[a]);
  if (rows.length || rowsL.length) {
    out += `<div class="rl-why"><b>${icon('why', { size: 14 })}What moved them last month</b>`
      + rows.map((k) => { const c = CAUSE_R[k], v = o.srcR[k], acts = v > 0 ? c.acts() : [];
        return `<div class="rl-c" title="${esc(c.help)}">${icon(c.icon, { size: 14 })}<span>${esc(c.word)}</span><b class="${tone(v, true)}">${esc(signed(v))} radicals</b>${acts.length ? `<span class="vp-acts">${acts.join('')}</span>` : ''}</div>`; }).join('')
      + rowsL.map((k) => { const c = CAUSE_L[k], v = o.srcL[k];
        return `<div class="rl-c" title="${esc(c.help)}">${icon(c.icon, { size: 14 })}<span>${esc(c.word)}</span><b class="${tone(v, false)}">${esc(signed(v))} loyalists</b></div>`; }).join('')
      + `</div>`;
  } else out += `<div class="rl-why"><small>${icon('check', { size: 13 })}No one changed side here last month.</small></div>`;
  return out + `<div class="vp-acts">${go('radicals', { tab: 'states' }, 'All states', 'unrest', 'Open Radicals and Loyalists, by state')}<button type="button" data-why="explain:unrest:${esc(sid)}" title="What turned people radical here">${icon('why', { size: 13 })}Why?</button></div>`;
}

const TABS = [{ id: 'overview', label: 'Overview' }, { id: 'profs', label: 'Professions' }, { id: 'igs', label: 'Interest Groups' }, { id: 'states', label: 'States' }, { id:'history', label:'History' }];

export function radicalsHtml(m, st = vpState('overview')) {
  if (!m.ready) return vpEmpty('Radicals and loyalists are not tracked in this game.');
  let body;
  if (st.tab === 'history') body = historyHtml(m,st);
  else if (st.tab === 'profs') body = groupTable(m.profs, 'profs', st, { ic: () => 'worker', label: 'Profession' });
  else if (st.tab === 'igs') body = m.igs.length ? groupTable(m.igs, 'igs', st, { ic: (x) => (iconTier(`ig-${x.id}`) !== 'missing' ? `ig-${x.id}` : 'ig'), label: 'Interest group' })
    : vpEmpty('Interest group leanings are not known yet.');
  else if (st.tab === 'states') {
    body = groupTable(m.states.map((x) => ({ ...x, more: `<div class="vp-acts"><button type="button" data-why="explain:unrest:${esc(x.id)}" title="What turned people radical here">${icon('why', { size: 13 })}Why?</button></div>` })), 'states', st,
      { ic: (x) => (x.step ? 'warning' : 'state'), label: 'State', link: (x) => stateLink(x.id, x.name, { tab: 'overview' }) });
  } else body = causesHtml(m, st);
  return `${plateHtml(m)}${vpTabs(TABS, st.tab)}${body}`;
}

const CSS = `
.rl-government { padding: 8px 6px; line-height: 1.5; }
.rl-government .vp-kv { display:flex; flex-wrap:wrap; justify-content:space-between; gap:2px 8px; }
.rl-government .vp-acts { display:flex; flex-wrap:wrap; gap:5px; margin-top:6px; }
.rl-hot { padding: 3px 0; border-bottom: 1px solid #00000040; }
`;

let el = null, C = null, ST = vpState('overview'), unbind = null, lastWeek = null;

function render() {
  if (!el || !C) return;
  const m = radicalsModel(C.tables, C.store.snap, C.store.static, C.me);
  el.innerHTML = `<section class="rl" data-screen="radicals"><h2>${icon('unrest', { size: 20 })}Radicals and Loyalists</h2>${radicalsHtml(m, ST)}</section>`;
}

export function mount(target, ctx) {
  if (typeof document !== 'undefined' && !document.getElementById('css-radicals')) {
    const s = document.createElement('style'); s.id = 'css-radicals'; s.textContent = CSS; document.head.append(s);
  }
  vpCss('css-vp-radicals');
  el = document.createElement('div');
  target.append(el);
  ST = vpState(['profs', 'igs', 'states', 'history'].includes(ctx?.args?.tab) ? ctx.args.tab : 'overview');
  unbind = vpBind(el, ST, render);
  el.addEventListener('click', (e) => { const w = e.target.closest?.('[data-why]'); if (w && C?.why) { e.stopPropagation(); C.why(w.dataset.why); } });
  C = ctx; lastWeek = ctx.store.week;
  render();
}

export function update(snap, ctx) {
  if (!el || !snap || snap.week === lastWeek) return;
  if (ctx) C = ctx;
  lastWeek = snap.week;
  render();
}

export function unmount() { unbind?.(); unbind = null; el?.remove(); el = null; C = null; }
