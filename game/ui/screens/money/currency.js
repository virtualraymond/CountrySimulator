// Money tab 5: Currency (P9 s.8 T12). Monetary standard, par, vault metal, gold flow (`gold:n`), exchange rates to
// every other nation (`fx:n:m`, values from the worker's explain entries: the UI never computes a rate, R2) and
// the money-abroad orders: suspendGold {} (gold standard only), setForeignLimit { share } (0-40%), capitalControls { on }.

import { icon } from '../../kit/icons.js';
import { esc } from '../../kit/html.js';
import { value, notYet, chip } from '../../kit/chips.js';
import { table } from '../../kit/table.js';
import { kvHtml, cardHtml, actButton, pvSlot, numInput, noteHtml } from './index.js';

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
  for (let n = 0; n < m.nNations; n++) if (n !== m.me) out.push({ key: `explain:fx:${m.meId}:${m.nid(n)}`, what: 'explain', id: `fx:${m.meId}:${m.nid(n)}`, every: 4 });
  return out;
}

/** goldFlowHtml(v, nid) -> gold in (▲ pos) / out (▼ neg) this week, with the gold ledger id. */
export function goldFlowHtml(v, nid) {
  if (!ok(v)) return notYet();
  if (v === 0) return value(0, 'money', { icon: 'gold', explain: `gold:${nid}` });
  return value(Math.abs(v), 'money', { explain: `gold:${nid}`, tone: v > 0 ? 'pos' : 'neg', arrow: v > 0 ? '▲' : '▼', word: v > 0 ? 'in' : 'out' });
}

export function html(m) {
  const nid = m.meId;
  const st = m.v('standard');
  const sd = ok(st) ? STANDARDS[st] : null;
  const lede = `<p class="lede">${icon('info')}What our money is worth, how much metal stands behind it, and what it buys abroad.</p>`;

  const money = cardHtml('Our currency', 'gold', kvHtml([
    ['scales', 'Standard', sd ? `<span class="chip tn tn-neutral">${icon(sd[2])}${esc(sd[1])}</span>` : notYet()],
    ['coin', 'Par (against gold)', value(m.v('par'), 'ratio', { icon: 'gold' })],
    ['gold', 'Metal in the vaults', value(m.v('metalValue'), 'money', { icon: 'gold' })],
    ['gold', 'Gold from trade this week', goldFlowHtml(m.v('goldNet'), nid)],
    ['coin', 'Coin hoarded', value(m.v('hoard'), 'money')],
    ['flag', 'Our banks\' claims abroad', value(m.v('foreignClaims'), 'money')],
  ]));

  const rows = [];
  for (let n = 0; n < m.nNations; n++) {
    if (n === m.me) continue;
    const key = `explain:fx:${nid}:${m.nid(n)}`;
    const e = m.get(key), err = m.cache.get(key)?.error;
    rows.push({ key: m.nid(n), cells: {
      nation: `${icon('flag', { label: 'nation' })}${esc(m.nName(n))}`,
      standard: ok(m.v('standard', n)) ? `${icon(STANDARDS[m.v('standard', n)]?.[2] ?? 'coin')}${esc(STANDARDS[m.v('standard', n)]?.[1] ?? '?')}` : notYet(),
      rate: e ? value(e.value, 'ratio', { icon: 'coin', explain: `fx:${nid}:${m.nid(n)}` }) : err ? notYet() : `<span class="count">${icon('timer')}asking…</span>`,
    } });
  }
  const fx = cardHtml('Exchange', 'trade', `<div class="tblwrap">${table({ cols: [{ key: 'nation', label: 'Nation' }, { key: 'standard', label: 'Standard' },
    { key: 'rate', label: 'One of ours buys', num: true }], rows, empty: 'No other nations' })}</div>${noteHtml('info', 'Rates include the exchange fee. Hover a rate for its parts.')}`);

  const isGold = st === GOLD;
  const suspend = `<div class="tool first"><div class="nm">${icon('gold')}Suspend gold payments</div><div class="ctl">`
    + (isGold ? actButton({ cmd: 'suspendGold', slot: 'suspend', label: 'Suspend', icon: 'gold',
      confirm: 'The currency leaves gold for paper at once. Going back needs metal worth a third of the notes.', confirmTitle: 'Suspend gold payments', confirmOk: 'Suspend' })
      : chip('neutral', 'only on the gold standard', { icon: 'lock' }))
    + `</div>${pvSlot('suspend')}</div>`;
  const foreign = `<div class="tool"><div class="nm">${icon('flag')}Limit on lending abroad</div><div class="ctl">`
    + `${numInput(m, 'foreignShare', 20, { min: 0, max: 40, step: 1, label: 'share of loans abroad %' })}<span class="count">% of loans</span>`
    + `${actButton({ cmd: 'setForeignLimit', input: 'foreignShare', arg: 'share', scale: 0.01, slot: 'foreign', label: 'Set', icon: 'flag' })}</div>${pvSlot('foreign')}</div>`;
  const controls = `<div class="tool"><div class="nm">${icon('barred-gate')}Capital controls</div><div class="ctl">`
    + `${actButton({ cmd: 'capitalControls', args: { on: true }, slot: 'controls', label: 'Impose', icon: 'barred-gate' })}`
    + `${actButton({ cmd: 'capitalControls', args: { on: false }, slot: 'controls', label: 'Lift', icon: 'check' })}</div>${pvSlot('controls')}</div>`;
  const tools = cardHtml('Money abroad', 'flag', suspend + foreign + controls
    + noteHtml('info', 'The current limit and controls are not in the snapshot yet: the buttons send an order, the effect shows in the banks\' claims abroad.'));

  return lede + `<div class="grid">${money}${fx}</div>` + tools;
}
