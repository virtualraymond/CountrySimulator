// Money tab 5: Currency (P9 s.8 T12). Monetary standard, par, vault metal, gold flow (`gold:n`), exchange rates to
// every other nation (`fx:n:m`, values from the worker's explain entries: the UI never computes a rate, R2) and
// the money-abroad orders: suspendGold {} (gold standard only), setForeignLimit { share } (0-40%), capitalControls { on }.

import { icon } from '../../kit/icons.js';
import { esc } from '../../kit/html.js';
import { value, notYet, chip } from '../../kit/chips.js';
import { table } from '../../kit/table.js';
import { kvHtml, cardHtml, actButton, pvSlot, numInput, noteHtml, adviceHtml, openBtn, tabBtn } from './index.js';
import { spark } from '../../kit/spark.js';
import { spanText } from './budget.js';

export const id = 'currency';
export const name = 'Currency';
const ICON = 'gold';
export { ICON as icon };

/** core/finance/currency.js STANDARD order (static labels). */
export const STANDARDS = Object.freeze([['silver', 'Silver standard', 'coin'], ['bimetallic', 'Bimetallic', 'coin'],
  ['gold', 'Gold standard', 'gold'], ['paper', 'Paper money', 'scroll']]);
const GOLD = 2;

const ok = (v) => typeof v === 'number' && Number.isFinite(v);

export function wants(m) {
  const out = [];
  for (let n = 0; n < m.nNations; n++) if (n !== m.me && m.isNation?.(n) !== false) out.push({ key: `explain:fx:${m.meId}:${m.nid(n)}`, what: 'explain', id: `fx:${m.meId}:${m.nid(n)}`, every: 4 });
  out.push({ key: `series:metalValue:${m.me}`, what: 'series', args: { field: 'metalValue', axis: 'N', index: m.me, weeks: 14 }, every: 1 });
  out.push({ key: `series:priceLevel:${m.me}`, what: 'series', args: { field: 'priceLevel', axis: 'N', index: m.me, weeks: 1000 }, every: 4 });
  return out;
}

/** goldFlowHtml(v, nid) -> gold in (▲ pos) / out (▼ neg) this week, with the gold ledger id. */
export function goldFlowHtml(v, nid) {
  if (!ok(v)) return notYet();
  if (v === 0) return value(0, 'money', { icon: 'gold', explain: `gold:${nid}` });
  return value(Math.abs(v), 'money', { explain: `gold:${nid}`, tone: v > 0 ? 'pos' : 'neg', arrow: v > 0 ? '▲' : '▼', word: v > 0 ? 'in' : 'out' });
}

/** currencyAdvice(m) -> gold flow and metal cover in words, with the trade and bank levers. */
export function currencyAdvice(m) {
  const g = m.v('goldNet'), metal = m.v('metalValue'), st = m.v('standard');
  if (!ok(g) && !ok(metal)) return '';
  const why = [];
  if (ok(g) && g !== 0) why.push(g < 0 ? 'Gold leaves the country: we buy more abroad than we sell (a trade deficit is paid in metal).' : 'Gold comes in: we sell more abroad than we buy.');
  const lastWks = ok(metal) && ok(g) && g < 0 && metal > 0 ? metal / -g : null;
  if (lastWks != null) why.push(`At this week's rate the vaults last <b>${spanText(Math.round(lastWks))}</b>.`);   // night 3: was "about 3110 weeks"
  if (ok(m.v('foreignClaims')) && m.v('foreignClaims') > 0) why.push('Our banks also lend abroad; that money is not lent at home.');
  // night 3: a drain the vaults outlast by 10+ years is a trickle, not an alarm (£12 a week on £38k read "Gold is flowing out")
  const trickle = lastWks != null && lastWks >= 520;
  const out = ok(g) && g < 0 && !trickle;
  const tone = out && ok(metal) && metal / -g < 52 ? 'neg' : out ? 'warn' : 'pos';
  const title = trickle ? 'Gold is trickling out' : out ? 'Gold is flowing out' : ok(g) && g > 0 ? 'Gold is flowing in' : 'Currency steady';
  const meaning = out ? `Less metal behind the money tightens credit${st === GOLD ? ' and, on the gold standard, can force a suspension' : ''}. Sell more abroad or buy less.`
    : 'Metal behind the money is safe; credit can grow.';
  const todo = out ? [openBtn('trade', { tab: 'goods' }, 'See imports and exports', 'trade'), openBtn('market', {}, 'See goods in the market', 'market'), tabBtn('central', 'Set the bank rate', 'bank')]
    : [openBtn('trade', { tab: 'goods' }, 'Open Trade', 'trade')];
  return adviceHtml({ tone, title, meaning: esc(meaning), why, todo });
}

export function html(m) {
  const nid = m.meId;
  const st = m.v('standard');
  const sd = ok(st) ? STANDARDS[st] : null;
  const lede = `<p class="lede">${icon('info')}What our money is worth, how much metal stands behind it, and what it buys abroad.</p>`;

  // bible s.9.5: vault metal ▲▼ this quarter (13 weeks); price level since 1836 (1 = normal 1836 prices), neutral arrows
  const vals = (k) => (m.get(k)?.values?.[0] ?? []).filter((x) => ok(x));
  const metal = vals(`series:metalValue:${m.me}`), lvl = vals(`series:priceLevel:${m.me}`);
  const qChg = metal.length >= 2 && metal[0] > 0 ? metal[metal.length - 1] / metal[0] - 1 : null;
  const arrow = (x) => (x == null ? '' : ` <span class="count">${x > 0.0005 ? '▲' : x < -0.0005 ? '▼' : '·'}${Math.abs(100 * x).toFixed(1)}% ${metal.length - 1} wk</span>`);
  const lvNow = m.v('priceLevel');
  const lvHtml = ok(lvNow) ? `<b class="ex" data-explain="plevel:${nid}" tabindex="0">${lvNow.toFixed(2)}×</b> <span class="count">1836 = 1.00</span>${lvl.length > 3 ? ` ${spark(lvl, { width: 90, height: 18, label: 'price level' })}` : ''}` : notYet();
  const money = cardHtml('Our currency', 'gold', kvHtml([
    ['scales', 'Price level', lvHtml],
    ['scales', 'Standard', sd ? `<span class="chip tn tn-neutral">${icon(sd[2])}${esc(sd[1])}</span>` : notYet()],
    ['coin', 'Par (against gold)', value(m.v('par'), 'ratio', { icon: 'gold' })],
    ['gold', 'Metal in the vaults', value(m.v('metalValue'), 'money', { icon: 'gold' }) + arrow(qChg)],
    ['gold', 'Gold from trade this week', goldFlowHtml(m.v('goldNet'), nid)],
    ['coin', 'Coin hoarded', value(m.v('hoard'), 'money')],
    ['flag', 'Our banks\' claims abroad', value(m.v('foreignClaims'), 'money')],
  ]));

  const rows = [];
  for (let n = 0; n < m.nNations; n++) {
    if (n === m.me || m.isNation?.(n) === false) continue;
    const key = `explain:fx:${nid}:${m.nid(n)}`;
    const e = m.get(key), err = m.cache.get(key)?.error;
    rows.push({ key: m.nid(n), cells: {
      nation: `${icon('flag', { label: 'nation' })}${esc(m.nName(n))}`,
      standard: ok(m.v('standard', n)) ? `${icon(STANDARDS[m.v('standard', n)]?.[2] ?? 'coin')}${esc(STANDARDS[m.v('standard', n)]?.[1] ?? '?')}` : notYet(),
      rate: e ? value(e.value, 'ratio', { icon: 'coin', explain: `fx:${nid}:${m.nid(n)}` }) : err ? notYet() : `<span class="count">${icon('timer')}asking…</span>`,
    } });
  }
  const fx = cardHtml('Exchange', 'trade', `<div class="tblwrap">${table({ sortId: 'fx', cols: [{ key: 'nation', sort: true, label: 'Nation' }, { key: 'standard', sort: true, label: 'Standard' },
    { key: 'rate', sort: true, label: 'One of ours buys', num: true }], rows, empty: 'No other nations' })}</div>${noteHtml('info', 'Rates include the exchange fee. Hover a rate for its parts.')}`);

  const isGold = st === GOLD;
  const suspend = `<div class="tool first"><div class="nm">${icon('gold')}Suspend gold payments</div><div class="ctl">`
    + (isGold ? actButton({ cmd: 'suspendGold', slot: 'suspend', label: 'Suspend gold payments', icon: 'gold',
      confirm: 'The currency leaves gold for paper at once. Going back needs metal worth a third of the notes.', confirmTitle: 'Suspend gold payments', confirmOk: 'Suspend' })
      : chip('neutral', 'only on the gold standard', { icon: 'lock' }))
    + `</div>${pvSlot('suspend')}</div>`;
  const foreign = `<div class="tool"><div class="nm">${icon('flag')}Limit on lending abroad</div><div class="ctl">`
    + `${numInput(m, 'foreignShare', 20, { min: 0, max: 40, step: 1, label: 'share of loans abroad %' })}<span class="count">% of loans</span>`
    + `${actButton({ cmd: 'setForeignLimit', input: 'foreignShare', arg: 'share', scale: 0.01, slot: 'foreign', label: 'Set', icon: 'flag' })}</div>${pvSlot('foreign')}</div>`;
  const controls = `<div class="tool"><div class="nm">${icon('barred-gate')}Capital controls</div><div class="ctl">`
    + `${actButton({ cmd: 'capitalControls', args: { on: true }, slot: 'controls', label: 'Impose capital controls', icon: 'barred-gate' })}`
    + `${actButton({ cmd: 'capitalControls', args: { on: false }, slot: 'controls', label: 'Lift capital controls', icon: 'check' })}</div>${pvSlot('controls')}</div>`;
  const tools = cardHtml('Money abroad', 'flag', suspend + foreign + controls
    + noteHtml('info', 'Decisions take effect at the next week. Their effect shows in our banks\' claims abroad above.'));

  return lede + currencyAdvice(m) + `<div class="grid">${money}${fx}</div>` + tools;
}
