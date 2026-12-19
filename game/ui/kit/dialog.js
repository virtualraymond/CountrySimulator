// Dialogs (event and crisis cards, info and real choices; never a yes/cancel confirmation). Browser only (DOM). Escape closes the top dialog (app.js, R7).
//
//   openDialog({ title, icon (null: none), cls (extra class on the box), body (HTML), actions: [{ label, icon, kind, disabled, onClick }] }) -> close()
//   closeTop() -> true if a dialog was closed
//   dialogHtml(opts) -> the same markup as a string (pure; tests)

import { esc } from './html.js';
import { icon } from './icons.js';
import { tone } from './tone.js';

const stack = [];

export function dialogHtml({ title, icon: ic = 'info', body = '', actions = [] }) {
  const btns = actions.map((a, i) => {
    const t = a.kind && a.kind !== 'neutral' ? tone(a.kind, { icon: a.icon ?? null, word: a.icon ? null : a.label }) : null;
    return `<button type="button" data-i="${i}"${t ? ` class="${t.cls}"` : ''}${a.disabled ? ' disabled' : ''}>${a.icon ? icon(a.icon) : ''}${esc(a.label)}</button>`;
  }).join('');
  return `<div class="dlg-h">${ic ? icon(ic, { size: 20 }) : ''}<h2>${esc(title)}</h2><button type="button" class="dlg-x" aria-label="close">${icon('close')}</button></div>`
    + `<div class="dlg-b">${body}</div><div class="dlg-a">${btns}</div>`;
}

export function openDialog(opts) {
  const wrap = document.createElement('div');
  wrap.className = 'dlg-wrap';
  const box = document.createElement('div');
  box.className = opts.cls ? `dlg ${opts.cls}` : 'dlg'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
  box.innerHTML = dialogHtml(opts);
  wrap.append(box);
  document.body.append(wrap);
  const close = () => { const i = stack.indexOf(close); if (i >= 0) stack.splice(i, 1); wrap.remove(); opts.onClose?.(); };
  box.querySelector('.dlg-x').addEventListener('click', close);
  box.querySelectorAll('.dlg-a button').forEach((b) => b.addEventListener('click', () => {
    const a = opts.actions[Number(b.dataset.i)];
    if (a?.onClick?.() !== false) close();
  }));
  stack.push(close);
  box.querySelector('button:not([disabled])')?.focus();
  return close;
}

export function closeTop() {
  const c = stack.at(-1);
  if (!c) return false;
  c();
  return true;
}
