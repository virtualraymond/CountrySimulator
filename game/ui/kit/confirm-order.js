// Confirm an override before it is given: the dialog spells out the exact scope (what, which good, where, how long)
// and warns loudly when it covers every good or the whole nation. Browser only (DOM).
//
//   confirmOrder(ctx, args) -> Promise<boolean>      args: override command args (trade.js overrideArgs)
//   scopeHtml(args, tables) -> the dialog body (pure; tests)

import { esc } from './html.js';
import { icon } from './icons.js';
import { orderLabel } from '../orders.js';

const KIND = { export_ban: ['crossed-export', 'Ban exports'], guarantee: ['padlocked-crate', 'Guarantee supply'], embargo: ['barred-gate', 'Embargo'], close_leg: ['cross', 'Close a trade leg'] };
const nm = (tables, t, id) => tables?.[t]?.rows?.find((r) => r.id === id)?.name ?? id;

export function scopeHtml(args, tables = null) {
  const [ic, what] = KIND[args.kind] ?? ['shield', args.kind];
  const allGoods = (args.kind === 'export_ban' || args.kind === 'embargo') && !args.good;
  const wholeNation = args.kind === 'export_ban' && !args.state;
  const row = (i, k, v, warn = false) => `<div class="co-r${warn ? ' warn' : ''}">${icon(i)}<span>${esc(k)}</span><b>${v}</b></div>`;
  return `<div class="co">`
    + row(ic, 'Override', esc(what))
    + (args.kind === 'close_leg' ? row('road', 'Leg', esc(args.leg))
      : row(args.good ? `g-${args.good}` : 'market', 'Good', args.good ? esc(nm(tables, 'goods', args.good)) : 'ALL goods', allGoods))
    + (args.kind === 'embargo' ? row('flag', 'Against', esc(nm(tables, 'nations', args.target)))
      : args.kind === 'close_leg' ? '' : row('state', 'Where', args.state ? esc(nm(tables, 'states', args.state)) : 'the whole nation', wholeNation && allGoods))
    + row('timer', 'For', `${esc(args.weeks)} weeks`)
    + (allGoods ? `<p class="co-w">${icon('warning')}This covers every good, not one. Check this is what you mean.</p>` : '')
    + `<p class="co-n">${icon('info')}In words: ${esc(orderLabel({ kind: 'override', args }, tables))}. It takes effect when the next week runs; you can cancel it on the Overrides tab.</p></div>`;
}

const CSS = `.co { display: flex; flex-direction: column; gap: 4px; min-width: 340px; }
.co-r { display: grid; grid-template-columns: 22px 80px 1fr; gap: 6px; align-items: center; padding: 4px 8px; background: #ffffff0a; border-radius: 2px; }
.co-r span { color: var(--dim); } .co-r b { color: #f4ecd6; }
.co-r.warn { background: #8a2b2244; box-shadow: inset 0 0 0 1px var(--neg); } .co-r.warn b { color: #ffb4a4; }
.co-w { color: #ffb4a4; display: flex; gap: 6px; align-items: center; font-weight: 600; }
.co-n { color: var(--dim); display: flex; gap: 6px; align-items: center; font-size: 12.5px; }`;

export function confirmOrder(ctx, args) {
  if (typeof document === 'undefined') return Promise.resolve(true);
  if (!document.getElementById('css-confirm-order')) {
    const s = document.createElement('style'); s.id = 'css-confirm-order'; s.textContent = CSS; document.head.append(s);
  }
  return import('./dialog.js').then(({ openDialog }) => new Promise((resolve) => {
    let done = false;
    const [ic, what] = KIND[args.kind] ?? ['shield', 'Override'];
    openDialog({ title: `${what}: confirm the scope`, icon: ic, body: scopeHtml(args, ctx?.tables),
      actions: [{ label: 'Set the override', icon: 'check', kind: 'info', onClick: () => { done = true; resolve(true); } },
        { label: 'Cancel', icon: 'cross', onClick: () => { done = true; resolve(false); } }],
      onClose: () => { if (!done) resolve(false); } });
  }));
}
