// UI scale (V3 scales its whole interface with the screen): the frames, panels and tips are drawn at a design size and grown with the window height.
// CSS: every UI layer has `zoom: var(--ui)`; inside a zoomed layer use var(--uiw) / var(--uih) instead of 100vw / 100vh.
// JS: an element with that zoom placed by `left` / `top` in px must divide viewport px by uiScale() (zoom multiplies its own lengths).
//
//   DESIGN_H            the window height (CSS px) the UI is drawn for
//   scaleFor(h, w)      -> zoom factor bounded by the space for the meters and clock (pure; Node-testable)
//   uiScale()           -> the factor in force (1 outside a browser)
//   applyScale()        sets --ui, --uiw, --uih on <html>; call at boot and on resize

export const DESIGN_H = 900;
const DESIGN_W = 1440;
export const SCALE_MIN = 0.8;
export const SCALE_MAX = 2.6;

export function scaleFor(h, w = Infinity) {
  if (!(h > 0)) return 1;
  return Math.round(Math.min(SCALE_MAX, Math.max(SCALE_MIN, Math.min(h / DESIGN_H, w / DESIGN_W))) * 1000) / 1000;
}

let current = 1;
export const uiScale = () => current;

export function applyScale() {
  if (typeof window === 'undefined') return 1;
  current = scaleFor(window.innerHeight, window.innerWidth);
  const s = document.documentElement.style;
  s.setProperty('--ui', String(current));
  s.setProperty('--uiw', `${(window.innerWidth / current).toFixed(1)}px`);
  s.setProperty('--uih', `${(window.innerHeight / current).toFixed(1)}px`);
  return current;
}
