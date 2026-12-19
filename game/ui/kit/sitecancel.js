// The queue and the planner both show started projects. Capture the selected site before the next weekly refresh.
import { esc } from './html.js';
import { num } from './fmt.js';
import { icon } from './icons.js';
import { stateName } from './pricetip.js';
import { openDialog } from './dialog.js';

export function siteCancelButton(project, busy, compact = false) {   // compact: the icon alone (the construction queue's rows)
  if (!project.cancel) return '';
  const target = { ...project.cancel, work: project.work };
  return `<button type="button" data-site-cancel="${esc(JSON.stringify(target))}" title="${busy ? 'Order sent, advance one week' : 'Cancel construction: all progress and materials are lost; unspent cash returns to the treasury when the next week runs.'}"${busy ? ' disabled' : ''}>${icon('cross', { size: 13 })}${compact ? '' : 'Cancel'}</button>`;
}

/** Cancels at once; a project of several levels asks which: one level or all (a real choice, not a confirmation). */
export function cancelSite(button, tables, send) {
  const { size, cash, work, levels, ...args } = JSON.parse(button.dataset.siteCancel);
  const name = tables.buildings.rows.find(b => b.id === args.type)?.name ?? args.type;
  if (!(levels > 1)) { send({ kind: 'state_site_cancel', args }); return; }
  openDialog({ title: 'Cancel construction', icon: 'crane',
    body: `<p>${esc(name)} · ${esc(stateName(tables, args.state))} × ${num(levels)}</p>
      <p>Each level is its own construction. Cancel one level (the last, with the least work on it) or every level of this building under construction in the state. Work and materials on a cancelled level are lost; levels already built stay.</p>`,
    actions: [{ label: 'Keep building', icon: 'back' },
      { label: 'Cancel one level', icon: 'cross', onClick: () => send({ kind: 'state_site_cancel', args }) },
      { label: `Cancel all ${num(levels)}`, icon: 'cross', kind: 'warn', onClick: () => send({ kind: 'state_site_cancel', args: { ...args, all: true } }) }] });
}
