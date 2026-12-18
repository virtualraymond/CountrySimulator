// morph(root, html): bring root's children in line with html without rebuilding what has not changed. Screens that repaint
// every week (the Construction queue, the construction bar, the strip under the clock) use it instead of innerHTML, so their
// icon images are not recreated each tick (a recreated <img> blanks for a frame while it decodes: the panel flashed when time passed).
// Children are matched by key, in order: data-key when given, else tag + first class + icon id. A child that appears or goes
// (a badge, a warning mark) no longer shifts its later siblings onto nodes of another kind, which rebuilt their icons every week.
// Unmatched new children are inserted, unmatched old ones removed; text and attributes are updated in place.

/** morph(root, html) -> root, patched to match html. */
export function morph(root, html) {
  const t = root.ownerDocument.createElement('template');
  t.innerHTML = html;
  patchChildren(root, t.content);
  return root;
}

// classes the app shell puts on a screen's nodes (app.js hideDupTitle): kept across repaints and left out of the match key,
// or every repaint showed the hidden heading for a frame and the whole panel jumped
const HOST_CLASSES = ['dup-title'];

function keyOf(n) {
  if (n.nodeType !== 1) return '#' + n.nodeType;
  const k = n.getAttribute('data-key');
  if (k != null) return 'k:' + k;
  const cls = (n.getAttribute('class') ?? '').split(/\s+/).filter(c => c && !HOST_CLASSES.includes(c))[0] ?? '';
  return n.nodeName + '.' + cls + '/' + (n.getAttribute('data-ic') ?? '');
}

function patchChildren(a, b) {
  const old = [...a.childNodes], next = [...b.childNodes], used = new Array(old.length).fill(false);
  const oldKeys = old.map(keyOf);
  let from = 0, ref = old[0] ?? null;   // ref: the old node the next child goes before
  for (const y of next) {
    const ky = keyOf(y);
    let j = -1;
    for (let i = from; i < old.length; i++) if (!used[i] && oldKeys[i] === ky) { j = i; break; }
    if (j < 0) { a.insertBefore(y, ref); continue; }
    used[j] = true;
    if (old[j] !== ref && ky.startsWith('k:')) { a.insertBefore(old[j], ref); patchNode(a, old[j], y); continue; }   // a keyed child moved up: move it, keep its icon
    // unkeyed: the old children skipped over have gone (a badge or mark that is no longer drawn); drop them rather than move later
    // nodes past them
    for (let i = from; i < j; i++) if (!used[i]) { used[i] = true; old[i].remove(); }
    from = j + 1; ref = nextUnused(old, used, from);
    patchNode(a, old[j], y);
  }
  old.forEach((x, i) => { if (!used[i]) x.remove(); });   // left over at the end
}

function nextUnused(old, used, i) {
  for (; i < old.length; i++) if (!used[i]) return old[i];
  return null;
}

function patchNode(parent, x, y) {
  if (x.nodeType !== y.nodeType || x.nodeName !== y.nodeName) { parent.replaceChild(y, x); return; }
  if (x.nodeType === 3 || x.nodeType === 8) { if (x.nodeValue !== y.nodeValue) x.nodeValue = y.nodeValue; return; }
  if (x.nodeType !== 1) return;
  for (const c of HOST_CLASSES) if (x.classList.contains(c)) y.classList.add(c);
  for (const { name } of [...x.attributes]) if (!y.hasAttribute(name)) x.removeAttribute(name);
  for (const { name, value } of [...y.attributes]) if (x.getAttribute(name) !== value) x.setAttribute(name, value);
  if ('disabled' in x && x.disabled !== y.hasAttribute('disabled')) x.disabled = y.hasAttribute('disabled');
  patchChildren(x, y);
}
