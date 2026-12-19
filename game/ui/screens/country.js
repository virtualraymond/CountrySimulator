// Country panel pieces (Victoria 3: clicking a country opens its own panel with the diplomatic actions on top).
// Pure builders, Node-testable; the Diplomacy screen draws them in its country view, the right-click menus (ui/kit/ctxmenu.js,
// ui/map/map.js) list the same actions through countryItems().
//
//   countryActions(env, nid, sent) -> [{ id, label, icon, tone, status, statusIcon, tip, cmd, dialog, off }]   every action with its status
//   actionsHtml(list) -> the grid of large tiles           relBreakdown(entry) / breakdownHtml(b) -> the rows behind the relations target
//   countryItems(env, nid) -> menu items { label, icon, act } for the actions that are available now (locked ones are left out)
//
// env = { store, me, agreements }: store.static.ids.nations, store.snap.arrays.relations, store.lists.overrides; agreements is the
// worker `agreements` detail reply (list, wars, answers, embassy, proposals).

import { esc, attrs } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { num, MINUS, money } from '../kit/fmt.js';

/** Agreement kinds (P5-politics s.10.2) with the relations each needs. */
export const AGREEMENTS = Object.freeze([
  { kind: 'treaty', label: 'Treaty', icon: 'scroll', rel: 20, tip: 'Tariffs between you cut to ×0.7 both ways.' },
  { kind: 'pact', label: 'Trade Agreement', icon: 'trade', rel: 40, tip: 'Tariffs between you cut to ×0.4 both ways.' },
  { kind: 'guarantee', label: 'Guarantee', icon: 'shield', rel: 40, tip: 'You guarantee their independence: relations rise (+25 to the relations target) and claims on them are harder.' },
  { kind: 'alliance', label: 'Alliance', icon: 'diplomacy', rel: 60, tip: 'A full alliance: relations rise (+30 to the relations target) and your claim power joins theirs.' },
]);
const LEVEL = { treaty: 1, pact: 2 };
const BLOC_WHY = { self: 'that is you', decentralized: 'no government', not_leader: 'you lead no Power Bloc', member: 'already in the bloc', gdp: 'their economy is not smaller than the leader\'s',
  leverage: 'leverage advantage under 200', declined: 'they declined within 2 years', in_bloc: 'already in a bloc', minor: 'GDP is not above the average', cooldown: 'formed or tried within 24 months' };
const IMPOSE_WHY = { same_law: 'they already have your Education System law', pending: 'a demand to them is open', cooldown: 'they refused within a year', gate: 'they can\'t enact that law', leader_law: 'your law changed', self: 'that is you' };
const INVITE_LABEL = { base: 'V3 starting score', leverage: 'Your leverage advantage over them, halved (at most 200)', own: 'Their own bloc\'s cohesion', bloc: 'Your bloc\'s cohesion' };
const ASK_LABEL = { base: 'V3 starting score', leverage: 'Their leverage advantage over you, halved (at most 200)', cohesion: 'Cohesion their bloc loses by taking you', trade: 'Trade between you', relations: 'Relations (50 amicable, 80 friendly)', dependence: 'Your dependence on them' };
/** scoreLines(parts, labels, score, need) -> hover lines that add up to the score. Pure. */
export function scoreLines(parts, labels, score, need) {
  const f = (v) => `${v >= 0 ? '+' : MINUS}${num(Math.abs(Math.round(v * 10) / 10), 1)}`;
  return `${Object.keys(labels).filter((k) => k in (parts ?? {})).map((k) => `${labels[k]}: ${f(parts[k])}`).join('\n')}\nScore ${num(score, 1)} (accepts at ${need} or more)`;
}
const EMB_WHY = { self: 'that is you', decentralized: 'no government to open an embassy with', exists: 'already open', relations: 'relations are already 50 or more',
  goodwill: 'the embassy has earned all the goodwill it can (50)', war: 'a tariff war stands between you', embargo: 'an embargo stands between you' };
const PROPOSE_WHY = { limit: 'you hold as many trade agreements as you may', standard: 'standards of living are too far apart', exists: 'already signed', relations: 'relations are too low' };

/** weeksToReach(gap, emb) -> { short, title } about how many weeks an embassy needs to lift relations by gap (0.21 a week), or null. Pure. */
export function weeksToReach(gap, emb) {
  if (!emb || !(gap > 0) || !(emb.gain > 0)) return null;
  if (!emb.on && emb.blocked && emb.blocked !== 'relations') return null;
  const room = (emb.max ?? 50) - (emb.goodwill ?? 0);
  if (gap > room) return { short: 'beyond an embassy', title: `one embassy lifts relations by at most ${num(emb.max ?? 50, 0)} in all` };
  const wk = Math.ceil(gap / emb.gain - 1e-9);
  return { short: `~${num(wk, 0)} wk with an embassy`, title: `about ${num(wk, 0)} weeks with an embassy (+${num(emb.gain, 2)} a week)` };
}

const TONE = { pos: ['check', 'tn-pos'], warn: ['timer', 'tn-warn'], neg: ['lock', 'tn-neg'], active: ['check', 'tn-info'], wait: ['timer', 'tn-info'] };

/** The numbers every action reads, from the store and the agreements reply. */
function ground(env, nid) {
  const st = env.store?.static ?? {}, ids = st.ids?.nations ?? [], nN = ids.length, me = env.me, m = ids.indexOf(nid);
  const rel = env.store?.snap?.arrays?.relations;
  const r = m >= 0 && rel && rel.length >= nN * nN ? rel[me * nN + m] : NaN;
  const ag = env.agreements ?? null, meNid = ids[me];
  const emb = ag?.embassy?.to?.[nid] ? { ...ag.embassy, ...ag.embassy.to[nid] } : null;
  const week = env.store?.snap?.week ?? env.store?.week ?? 0;
  const own = (env.store?.lists?.overrides ?? []).findIndex((o) => o.kind === 'embargo' && o.nation === meNid && o.target === nid && (o.until ?? week + 1) > week);
  const theirs = (env.store?.lists?.overrides ?? []).some((o) => o.kind === 'embargo' && o.nation === nid && o.target === meNid && (o.until ?? week + 1) > week);
  return { m, r, ag, emb, week, ownEmbargo: own, theirEmbargo: theirs, a: ag?.list?.find((x) => x.nation === nid) ?? null, war: ag?.wars?.find((x) => x.with === nid) ?? null,
    answer: m >= 0 ? ag?.answers?.[m] ?? null : null, code: ag?.proposals?.[nid] ?? null };
}

/** countryActions(env, nid, sent) -> every diplomatic action toward nation nid with its status; sent: { 'kind': week } proposals sent this session. Pure. */
export function countryActions(env, nid, sent = {}) {
  const G = ground(env, nid), out = [];
  const tile = (id, label, ic, tone, status, tip, extra = {}) => out.push({ id, label, icon: ic, tone, status, statusIcon: TONE[tone][0], tip, cmd: null, dialog: null, off: tone === 'neg' || tone === 'wait' || tone === 'active' && !extra.cmd, ...extra });
  const hasR = Number.isFinite(G.r);
  // Improve relations / Recall embassy
  const e = G.emb;
  if (e && sent.embassy != null && sent.embassy >= G.week) tile('embassy', e.on ? 'Recall embassy' : 'Improve relations', e.on ? 'close' : 'diplomacy', 'wait', e.on ? 'recall ordered: ends when this week runs' : 'ordered: starts when this week runs', 'Your order goes in when this week runs.');
  else if (e) {
    const cost = `${money(e.cost ?? 0)} a week`;
    const tipE = `An embassy lifts relations by ${num(e.gain, 2)} a week, up to +${num(e.max ?? 50, 0)} in all, for ${cost}; the goodwill earned stays when it ends.`;
    if (e.on) tile('embassy', 'Recall embassy', 'close', 'active', e.stalled ? `unpaid: no gain this week · ${cost}` : `active · +${num(e.gain, 2)} a week · ${cost}`, `Stop paying ${cost}. The goodwill earned stays. ${tipE}`, { cmd: { kind: 'recallEmbassy', args: { to: nid } }, sent: 'embassy', refresh: true, off: false });
    else if (e.blocked) tile('embassy', 'Improve relations', 'diplomacy', 'neg', EMB_WHY[e.blocked] ?? e.blocked, `Improve relations: ${EMB_WHY[e.blocked] ?? e.blocked}. ${tipE}`);
    else tile('embassy', 'Improve relations', 'diplomacy', 'pos', `available · ${cost}`, tipE, { cmd: { kind: 'improveRelations', args: { to: nid } }, sent: 'embassy', refresh: true });
  }
  // the five agreements
  for (const a of AGREEMENTS) {
    const held = G.a ? (a.kind in LEVEL ? (LEVEL[G.a.kind] ?? 0) >= LEVEL[a.kind] : a.kind === 'guarantee' ? !!G.a.ally : G.a.ally === 'alliance') : false;
    const cut = G.a?.cut != null && a.kind in LEVEL && held ? ` · tariffs cut ${Math.round(G.a.cut * 100)}%` : '';
    const sentWk = sent[a.kind];
    const cmd = { kind: 'proposeAgreement', args: { to: nid, kind: a.kind } };
    if (held) { tile(a.kind, a.label, a.icon, 'active', `active${cut}`, `${a.tip} Signed.`); continue; }
    if (sentWk != null && sentWk >= G.week) { tile(a.kind, a.label, a.icon, 'wait', 'proposed: answer next week', `${a.tip} Your proposal goes in when this week runs.`); continue; }
    if (!hasR) { tile(a.kind, a.label, a.icon, 'neg', 'relations not running', a.tip); continue; }
    if (G.r < a.rel) {
      const wk = weeksToReach(a.rel - G.r, G.emb);
      tile(a.kind, a.label, a.icon, 'warn', `needs ${a.rel}${wk ? ` · ${wk.short}` : ''}`, `${a.tip} Relations ${Math.round(G.r)}: needs ${a.rel} or more${wk ? `; ${wk.title}` : ''}.`, { off: true });
      continue;
    }
    const code = G.code?.[a.kind];
    if (code && code !== 'relations') { tile(a.kind, a.label, a.icon, 'neg', PROPOSE_WHY[code] ?? code, `${a.tip} Blocked: ${PROPOSE_WHY[code] ?? code}.`); continue; }
    const trade = a.kind === 'treaty' || a.kind === 'pact';   // guarantees and alliances: they accept once relations pass the bar
    const yes = !trade ? true : G.answer && Number.isFinite(G.answer.score) ? G.answer.score >= 0 : null;
    tile(a.kind, a.label, a.icon, yes === false ? 'warn' : 'pos', yes === false ? 'available · they will refuse' : yes ? 'available · they accept' : 'available', a.tip, { cmd, sent: a.kind, refresh: true, off: false });
  }
  // Power Bloc (V3 Trade League): invite them to yours, or ask to join theirs, with the acceptance score parts on the hover
  const B = G.ag?.blocs, inv = B?.invite?.[nid], ask = B?.ask?.[nid];
  if (B && (inv || ask) && !(B.of?.[nid] && B.of[nid] === B.of[env.store?.static?.ids?.nations?.[env.me]])) {
    const own = !!inv, o = own ? inv : ask, label = own ? 'Invite to Power Bloc' : 'Ask to join Power Bloc';
    const tip = `${own ? 'Invite them into your Trade League' : 'Ask to join their Trade League'}: members trade tariff-free, the leader's tariff faces outsiders.`;
    const scoreTxt = `${o.score >= o.accept ? 'they accept' : 'they will refuse'} (${num(o.score, 0)} of ${o.accept})`;
    if (sent.bloc != null && sent.bloc >= G.week) tile('bloc', label, 'crown', 'wait', 'sent: answer next week', `${tip} Your order goes in when this week runs.`);
    else if (o.reason) tile('bloc', label, 'crown', 'neg', BLOC_WHY[o.reason] ?? o.reason, `${tip} Blocked: ${BLOC_WHY[o.reason] ?? o.reason}.`);
    else tile('bloc', label, 'crown', o.score >= o.accept ? 'pos' : 'warn', `available · ${scoreTxt}`, `${tip}\n${scoreLines(o.parts, own ? INVITE_LABEL : ASK_LABEL, o.score, o.accept)}`,
      { cmd: own ? { kind: 'inviteToBloc', args: { target: nid } } : { kind: 'askToJoin', args: { leader: nid } }, sent: 'bloc', refresh: true, off: false });
  }
  // Demand Education System (V3 law imposition: the leader of a bloc holding Advanced research demands its own law of a member; politics/imposition.js)
  const imp = B?.impose?.[nid];
  if (imp && imp.reason !== 'principle' && imp.reason !== 'not_leader') {
    const why = IMPOSE_WHY[imp.reason] ?? imp.reason, ch = `${Math.round((imp.chance ?? 0) * 100)}%`;
    const tip = [`Demand that they adopt your Education System law, ${imp.lawName} (they have ${imp.cur}). They may enact it at once (+10% Success), put it off (then they can start no other law), or refuse (relations −30, Trade League cohesion −5). No new demand to them for a year after a refusal.`,
      ...(imp.principle ?? []), `Chance a checkpoint moves the law on for them: ${ch}.`, 'Once the law is in force: relations +20.'].join('\n');
    if (sent.impose != null && sent.impose >= G.week) tile('impose', 'Demand Education System', 'book', 'wait', 'sent: they answer next week', tip);
    else if (imp.reason) tile('impose', 'Demand Education System', 'book', 'neg', why, `${tip}\nBlocked: ${why}.`);
    else tile('impose', 'Demand Education System', 'book', imp.chance >= 0.2 ? 'pos' : 'warn', `available · ${imp.lawName}, ${ch} a checkpoint`, tip,
      { cmd: { kind: 'imposeLaw', args: { target: nid } }, sent: 'impose', refresh: true, off: false });
  }
  // Embargo / Lift embargo
  if (G.ownEmbargo >= 0) tile('embargo', 'Lift embargo', 'barred-gate', 'active', 'embargo in force', 'Lift your embargo: trade with them may open again.', { cmd: { kind: 'override', args: { cancel: G.ownEmbargo } }, off: false });
  else tile('embargo', 'Embargo', 'barred-gate', G.theirEmbargo ? 'warn' : 'warn', G.theirEmbargo ? 'they embargo you · answer in kind' : 'available · −35 relations', 'Stops all trade with them for 26 weeks; relations target −35 while it lasts. Lift or renew it on the Trade screen.', { cmd: { kind: 'override', args: { kind: 'embargo', target: nid } }, off: false });
  // Claim a state
  tile('claim', 'Claim a state…', 'flag', 'pos', 'pick a border state', 'Press a claim on one of their border states: taken at the month end if your power is enough; relations fall by 25 for 5 years.', { dialog: 'claim', off: false });
  // Truce, only during a tariff war
  if (G.war) {
    const low = hasR && G.r < -40;
    tile('truce', 'Truce', 'diplomacy', low ? 'neg' : 'pos', low ? 'relations below −40: they refuse' : `available · tariff war, ${num(G.war.rounds ?? 0, 0)} rounds`, 'Offer a truce: ends the tariff war if they accept (relations −40 or more).', low ? {} : { cmd: { kind: 'truce', args: { with: nid } }, refresh: true, off: false });
  }
  return out;
}

/** actionsHtml(list) -> the grid of large icon tiles: icon, name, one status line in colour with its icon; the hover says what it does. Pure. */
export function actionsHtml(list) {
  return `<div class="cp-grid" role="group" aria-label="Diplomatic actions">${list.map((x) => {
    const [, cls] = TONE[x.tone] ?? TONE.pos;
    return `<button type="button" ${attrs({ class: `cp-tile ${cls}${x.off ? ' cp-off' : ''}`, 'data-cp': x.id, 'data-cp-cmd': x.cmd ? JSON.stringify(x.cmd) : null, 'data-cp-dialog': x.dialog, 'data-cp-sent': x.sent ?? null, 'data-cp-refresh': x.refresh ? '1' : null, disabled: !!x.off, title: x.tip })}>`
      + `${icon(x.icon, { size: 26 })}<b>${esc(x.label)}</b><small class="cp-st">${icon(x.statusIcon, { size: 12 })}<span>${esc(x.status)}</span></small></button>`;
  }).join('')}</div>`;
}

// ---------------------------------------------------------------- relations breakdown

const SKIP = new Set(['gap', 'target', 'target_month']);

/** relBreakdown(entry) -> { rows: [{ key, label, icon, v }], sum, target, now } from the worker explain entry `relations:a:b`; the rows add up to the target. Pure. */
export function relBreakdown(entry) {
  if (!entry || !Array.isArray(entry.lines)) return null;
  const rows = entry.lines.filter((l) => !SKIP.has(l.key) && l.sign !== 0 && l.value !== 0).map((l) => ({ key: l.key, label: l.label, icon: l.icon, v: l.sign * l.value }));
  const sum = rows.reduce((s, r) => s + r.v, 0);
  const t = entry.lines.find((l) => l.key === 'target');
  return { rows, sum, target: t ? t.value : sum, now: entry.value };
}

const sg = (v) => { const r = Math.round(v * 10) / 10; return r === 0 ? '±0' : `${r > 0 ? '+' : MINUS}${num(Math.abs(r), Number.isInteger(r) ? 0 : 1)}`; };

/** breakdownHtml(b) -> the relations target as rows (each term signed, in colour with an arrow), then the target and where relations are now. Pure. */
export function breakdownHtml(b) {
  if (!b) return `<p class="vp-empty">${icon('timer')}loading…</p>`;
  const row = (x) => `<li class="cp-br"><span class="cp-bl">${icon(x.icon ?? 'info', { size: 14 })}${esc(x.label)}</span><span class="tn ${x.v > 0 ? 'tn-pos' : 'tn-neg'}">${icon(x.v > 0 ? 'up-arrow' : 'down-arrow', { size: 11 })}${esc(sg(x.v))}</span></li>`;
  return `<ul class="cp-bd">${b.rows.length ? b.rows.map(row).join('') : `<li class="cp-br"><span class="cp-bl lw-dim">No term moves relations now</span></li>`}`
    + `<li class="cp-br cp-sum" title="The sum of the terms above, kept between −100 and +100; relations close 1% of the gap a week."><span class="cp-bl">${icon('diplomacy', { size: 14 })}<b>Heading to</b></span><b class="num">${esc(sg(b.target))}</b></li>`
    + `<li class="cp-br"><span class="cp-bl">${icon('gauge', { size: 14 })}Now</span><span class="num">${esc(sg(b.now))}</span></li></ul>`;
}

/** driftArrow(now, target) -> { ar, word, cls }: where relations are going (an arrow, a word, the tone). Pure. */
export function driftArrow(now, target) {
  if (!Number.isFinite(now) || !Number.isFinite(target)) return null;
  const d = target - now;
  if (Math.abs(d) < 1) return { ar: '■', word: 'steady', cls: 'tn-info' };
  return d > 0 ? { ar: '▲', word: `rising to ${sg(target)}`, cls: 'tn-pos' } : { ar: '▼', word: `falling to ${sg(target)}`, cls: 'tn-neg' };
}

// ---------------------------------------------------------------- right-click menus

/**
 * countryItems(env, nid) -> menu items for the actions open to you now, as { label, icon, act: { send } }: Improve relations (or Recall),
 * the highest trade agreement and the highest alliance tier available, Embargo (or Lift). Locked ones are left out (the panel says why). Pure.
 */
export function countryItems(env, nid) {
  if (!env.agreements) return [];   // the actions' limits come from the worker: none are offered before it answers
  const list = countryActions(env, nid, {}).filter((x) => x.cmd && !x.off);
  const byId = Object.fromEntries(list.map((x) => [x.id, x]));
  const pick = (ids) => ids.map((k) => byId[k]).find(Boolean);
  const chosen = [byId.embassy, pick(['pact', 'treaty']), pick(['alliance', 'guarantee']), byId.truce, byId.embargo].filter(Boolean);
  return chosen.map((x) => ({ label: x.id === 'embassy' || x.id === 'embargo' || x.id === 'truce' ? x.label : `Propose ${x.label}`, icon: x.icon, tip: x.tip, act: { send: x.cmd } }));
}


/** nationNameOf(env, nid) -> the nation's name from the tables. */
export const nationNameOf = (env, nid) => env.tables?.nations?.rows?.find((r) => r.id === nid)?.name ?? String(nid ?? '').replace(/[_.-]+/g, ' ');

/**
 * foreignStateItems(env, sid) -> the map menu's nation entries for state sid: 'Open <nation>' and the nation's actions open now;
 * [] when the state is yours or unknown. env also carries tables for the name. Pure.
 */
export function foreignStateItems(env, sid) {
  const st = env.store?.static ?? {}, s = (st.ids?.states ?? []).indexOf(sid), nid = s >= 0 ? st.ids?.nations?.[st.stateNation?.[s]] : null;
  if (!nid || st.stateNation[s] === env.me) return [];
  return [{ label: `Open ${nationNameOf(env, nid)}`, icon: 'diplomacy', act: { open: ['diplomacy', { nation: nid }] } }, ...countryItems(env, nid)];
}

export const COUNTRY_CSS = `.cp-head { display: flex; gap: 10px; align-items: center; padding: 6px 10px; background: var(--row); border: 1px solid #6f603866; box-shadow: 0 2px 4px #0009; margin: 4px 0 6px; }
.cp-head .cp-nm { min-width: 0; flex: 1; } .cp-head b.cp-n { display: block; font: 600 18px var(--serif, Georgia, serif); overflow-wrap: anywhere; } .cp-head small { color: var(--dim); font-size: 12px; }
.cp-back { flex: none; padding: 4px 8px; } .cp-chips { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; margin: 2px 0 6px; }
.cp-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); gap: 6px; margin: 4px 0 8px; }
.cp-tile { display: flex; flex-direction: column; align-items: center; justify-content: flex-start; gap: 3px; text-align: center; padding: 8px 4px 6px; min-width: 0; min-height: 84px; border: 1px solid var(--line); border-radius: 6px; background: var(--row); }
.cp-tile .ic { color: var(--gold); } .cp-tile b { font: 600 12.5px var(--title, inherit); line-height: 1.15; overflow-wrap: anywhere; }
.cp-tile .cp-st { display: flex; gap: 3px; align-items: flex-start; justify-content: center; font-size: 11px; line-height: 1.2; color: var(--tc, var(--dim)); overflow-wrap: anywhere; } .cp-tile .cp-st .ic { color: var(--tc, var(--dim)); flex: none; margin-top: 1px; }
.cp-tile:hover:not([disabled]) { border-color: var(--gold); background: color-mix(in srgb, var(--gold) 14%, var(--row)); } .cp-tile[disabled] { cursor: default; opacity: .85; }
.cp-bd { list-style: none; margin: 2px 0 6px; padding: 0; } .cp-br { display: flex; gap: 8px; justify-content: space-between; align-items: center; padding: 2px 4px; border-bottom: 1px solid #00000040; font-size: 12.5px; min-width: 0; }
.cp-bl { display: flex; gap: 5px; align-items: center; min-width: 0; overflow-wrap: anywhere; } .cp-br .tn { display: inline-flex; gap: 2px; align-items: center; flex: none; } .cp-sum { border-top: 1px solid var(--gold-lo); }
.cp-h { margin: 8px 0 2px; }`;
