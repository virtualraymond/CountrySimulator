// The queue and the planner both show started projects. Capture the selected site before the next weekly refresh.
import { esc } from './html.js';
import { money, num, pct } from './fmt.js';
import { icon } from './icons.js';
import { stateName } from './pricetip.js';
import { openDialog } from './dialog.js';

export function siteCancelButton(project, busy) {
  if (!project.cancel) return '';
  const target = { ...project.cancel, work: project.work };
  return `<button type="button" data-site-cancel="${esc(JSON.stringify(target))}" title="${busy ? 'Order sent, advance one week' : 'Cancel construction'}"${busy ? ' disabled' : ''}>${icon('cross', { size: 13 })}Cancel</button>`;
}

export function confirmSiteCancel(button, tables, send) {
  const { size, cash, work, levels, ...args } = JSON.parse(button.dataset.siteCancel);
  const name = tables.buildings.rows.find(b => b.id === args.type)?.name ?? args.type;
  openDialog({ title: 'Cancel construction?', icon: 'crane',
    body: levels > 1
      ? `<p>${esc(name)} · ${esc(stateName(tables, args.state))} × ${num(levels)}</p>
      <p>Each level is its own construction. Cancel one level (the last, with the least work on it) or every level of this building under construction in the state. Work and materials on a cancelled level are lost; levels already built stay.</p>`
      : `<p>${esc(name)} · ${esc(stateName(tables, args.state))} × ${num(size)}${work == null ? '' : ' · ' + pct(work) + ' built'}</p>
      <p>You will lose all progress and materials on this project. When the next week runs, any unspent cash (currently ${money(cash)}) will return to the treasury.</p>`,
    actions: [{ label: 'Keep building', icon: 'back' },
      ...(levels > 1 ? [{ label: 'Cancel one level', icon: 'cross', onClick: () => send({ kind: 'state_site_cancel', args }) },
        { label: `Cancel all ${num(levels)}`, icon: 'cross', kind: 'warn', onClick: () => send({ kind: 'state_site_cancel', args: { ...args, all: true } }) }]
        : [{ label: 'Cancel construction', icon: 'cross', kind: 'warn', onClick: () => send({ kind: 'state_site_cancel', args }) }])] });
}
