// UI scale (V3 scales its whole interface with the screen): the frames, panels and tips are drawn at a design size and grown with the window height.
// CSS: every UI layer has `zoom: var(--ui)`; inside a zoomed layer use var(--uiw) / var(--uih) instead of 100vw / 100vh.
// JS: an element with that zoom placed by `left` / `top` in px must divide viewport px by uiScale() (zoom multiplies its own lengths).
//
//   DESIGN_H            the window height (CSS px) the UI is drawn for (780: big enough to read on a 4K screen)
//   scaleFor(h, w, size) -> zoom factor bounded by the space for the meters and clock (pure; Node-testable); at least
//                          SCALE_MIN, or less (down to SCALE_FIT) when the window is too narrow for MIN_W at SCALE_MIN.
//                          size is the player's interface size (1 = automatic); above 1 the top bar may shrink to
//                          its compact layout (MIN_W design px wide), never narrower.
//   uiScale()           -> the factor in force (1 outside a browser)
//   uiSize() / setUiSize(x) the player's interface size, kept in localStorage (browser zoom can't do this: the
//                          automatic scale undoes it)
//   applyScale()        sets --ui, --uiw, --uih on <html>; call at boot and on resize

export const DESIGN_H = 780;
const DESIGN_W = 1440;
const MIN_W = 1110;   // smallest top bar: compact strip (~625) + warnings and three medallions (~160) + compact clock (~325), design px
export const SCALE_MIN = 0.8;
export const SCALE_FIT = 0.7;   // a window narrower than MIN_W at SCALE_MIN (a phone on its side) shrinks below 0.8 to keep the top bar on one row, never below this
export const SCALE_MAX = 3.2;
export const CAPTION_SCALE = 1.2;   // the left rail shows a name under each icon from this scale
export const SIZE_MIN = 0.8, SIZE_MAX = 1.6, SIZE_STEP = 0.1;

export function scaleFor(h, w = Infinity, size = 1) {
  if (!(h > 0)) return 1;
  const auto = Math.min(h / DESIGN_H, w / DESIGN_W) * size;
  const floor = Math.min(SCALE_MIN, Math.max(SCALE_FIT, w / MIN_W));   // 0.8, or what the top bar needs on a narrower window
  return Math.round(Math.min(SCALE_MAX, Math.max(floor, Math.min(auto, w / MIN_W))) * 1000) / 1000;
}

const KEY = 'lon.uiSize';
let size = 1;
try { size = Number(globalThis.localStorage?.getItem(KEY)) || 1; } catch { /* private mode */ }
export const uiSize = () => size;
export function setUiSize(x) {
  size = Math.round(Math.min(SIZE_MAX, Math.max(SIZE_MIN, x)) * 10) / 10;
  try { globalThis.localStorage?.setItem(KEY, String(size)); } catch { /* private mode */ }
  return applyScale();
}

let current = 1;
export const uiScale = () => current;

export function applyScale() {
  if (typeof window === 'undefined') return 1;
  current = scaleFor(window.innerHeight, window.innerWidth, size);
  const s = document.documentElement.style;
  s.setProperty('--ui', String(current));
  s.setProperty('--uiw', `${(window.innerWidth / current).toFixed(1)}px`);
  s.setProperty('--uih', `${(window.innerHeight / current).toFixed(1)}px`);
  document.documentElement.classList.toggle('ui-cap', current >= CAPTION_SCALE);   // rail names show from scale 1.2 (UI rework s.1)
  return current;
}
