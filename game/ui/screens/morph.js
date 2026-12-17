// morph(root, html): bring root's children in line with html without rebuilding what has not changed. Screens that repaint
// every week (the Construction queue, the strip under the clock) use it instead of innerHTML, so their icon images are not
// recreated each tick (a recreated <img> blanks for a frame while it decodes: the panel flashed when time passed).
// Children are matched by position; a node of another tag is replaced, text and attributes are updated in place.

/** morph(root, html) -> root, patched to match html. */
export function morph(root, html) {
  const t = root.ownerDocument.createElement('template');
  t.innerHTML = html;
  patchChildren(root, t.content);
  return root;
}

function patchChildren(a, b) {
  const old = [...a.childNodes], next = [...b.childNodes];
  next.forEach((y, i) => {
    const x = old[i];
    if (!x) a.appendChild(y);
    else patchNode(a, x, y);
  });
  for (let i = next.length; i < old.length; i++) old[i].remove();
}

function patchNode(parent, x, y) {
  if (x.nodeType !== y.nodeType || x.nodeName !== y.nodeName) { parent.replaceChild(y, x); return; }
  if (x.nodeType === 3 || x.nodeType === 8) { if (x.nodeValue !== y.nodeValue) x.nodeValue = y.nodeValue; return; }
  if (x.nodeType !== 1) return;
  for (const { name } of [...x.attributes]) if (!y.hasAttribute(name)) x.removeAttribute(name);
  for (const { name, value } of [...y.attributes]) if (x.getAttribute(name) !== value) x.setAttribute(name, value);
  if ('disabled' in x && x.disabled !== y.hasAttribute('disabled')) x.disabled = y.hasAttribute('disabled');
  patchChildren(x, y);
}
