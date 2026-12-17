// Building emblems: one enamel disc per building type, coloured by sector, carrying the industry's signature
// (its product or tool: wheat sheaf, spool, barrel, girder, anchor...). Replaces the shared brick-house paintings
// for icons, which could not be told apart at 16-64 px. 24-unit viewBox; pictograms are drawn on a 2..22 grid
// and scaled into the disc. Pure strings: Node-testable.

const K = '#f7e9c3', G = '#f2c35e', D = '#2a1c10', W = '#ffffff', R = '#d8513c', GY = '#c3ccd5', BR = '#8a5a32';
const GR = '#9acb5c', OR = '#ee8a3a', BL = '#6cc3f0';
const P = (f, d) => `<path fill="${f}" d="${d}"/>`;
const L = (s, d, w = 1.4) => `<path fill="none" stroke="${s}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" d="${d}"/>`;
const C = (x, y, r, f, s = null, sw = 0.6) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${f}"${s ? ` stroke="${s}" stroke-width="${sw}"` : ''}/>`;
const E = (x, y, rx, ry, rot, f, s = null) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" transform="rotate(${rot} ${x} ${y})" fill="${f}"${s ? ` stroke="${s}" stroke-width=".6"` : ''}/>`;
const O = (x, y, r, s, w = 1.4) => `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${s}" stroke-width="${w}"/>`;
const SPARK = (x, y, f = W) => P(f, `M${x} ${y - 2.4}l.7 1.7 1.7.7-1.7.7-.7 1.7-.7-1.7-1.7-.7 1.7-.7z`);

/** Sector enamel colours (building table groups). */
export const SECTOR_COLOUR = {
  land: '#4c7a2c',      // farms, plantations, timber and fish
  mine: '#7a5131',      // mines, quarries and kilns
  works: '#2f5878',     // factories
  transport: '#2c6e69', // railways, ports
  town: '#6a3f6e',      // town services
  state: '#8a2e2e',     // public and state buildings
};

const PICT = {
  // ---- land ----
  farm: L(G, 'M12 21V9M12 21Q9 16 7 11M12 21Q15 16 17 11', 1.3) + E(12, 6, 1.9, 3.8, 0, G) + E(6.6, 8.6, 1.8, 3.4, -32, G) + E(17.4, 8.6, 1.8, 3.4, 32, G) + L(BR, 'M9.6 16.5h4.8', 1.8),
  potfarm: L(GR, 'M12 10V5', 1.3) + P(GR, 'M12 7Q9 2 5 4q2 4 7 3zM12 7q3-5 7-3-2 4-7 3z') + E(9, 15, 5.5, 4, -20, '#d9a05a') + E(15.5, 14, 5, 3.6, 25, '#c98a45') + C(7, 14, 0.6, D) + C(10.5, 16.5, 0.6, D) + C(16, 13, 0.6, D) + C(14.5, 15.5, 0.6, D),
  stock: L(G, 'M7.6 8Q3.5 7.5 4 3.5M16.4 8q4.1-.5 3.6-4.5', 1.8) + E(5.4, 10, 2.2, 1.2, 20, K) + E(18.6, 10, 2.2, 1.2, -20, K) + P(K, 'M7.5 7h9l-.8 8.5q-.6 6-3.7 6t-3.7-6z') + E(12, 18.2, 3.5, 2.5, 0, '#e8b6a0') + C(10.6, 18.4, 0.7, D) + C(13.4, 18.4, 0.7, D) + C(9.6, 11.2, 0.9, D) + C(14.4, 11.2, 0.9, D),
  cottonp: L(BR, 'M12 18v4', 1.6) + P(BR, 'M5.5 15.5l6.5 3.5 6.5-3.5-6.5 1.8z') + C(8.2, 10.5, 3.6, W, '#cfc6b4') + C(15.8, 10.5, 3.6, W, '#cfc6b4') + C(12, 7.5, 3.4, W, '#cfc6b4') + C(12, 14.5, 3.8, W, '#cfc6b4'),
  sugarp: P(GR, 'M9 8Q4 5.5 2 9q4-1 7 1zM15 11q5-3.5 7 0-4-1-7 1.5z') + L('#c6dd7c', 'M9 22V3', 2.8) + L('#a9c95a', 'M15 22V5', 2.8) + L('#5d7a2a', 'M7.6 8h2.8M7.6 13h2.8M7.6 18h2.8M13.6 10h2.8M13.6 15h2.8M13.6 20h2.8', 1),
  tobaccop: P('#d0a84c', 'M12 2C20 7 20 16 12 22 4 16 4 7 12 2z') + L('#7d5a24', 'M12 4v17M12 9 8 7M12 9l4-2M12 13l-5-2M12 13l5-2M12 17l-4-2M12 17l4-2', 0.9),
  vineyard: L(BR, 'M12 8V3.5', 1.4) + P(GR, 'M12.5 6Q11 1.5 16 2q3 2-1 4.5z') + [[8, 10], [12, 10], [16, 10], [10, 13.8], [14, 13.8], [12, 17.6], [6.2, 12.6], [17.8, 12.6]].slice(0, 6).map(([x, y]) => C(x, y, 2.2, '#8a4aa8', '#4d2160') + C(x - 0.7, y - 0.7, 0.5, '#e6c8f2')).join(''),
  rubberp: P('#b08a5e', 'M8.5 22V2h6v20z') + L('#5a3b1f', 'M8.5 7l6 3M8.5 11l6 3', 1.1) + L(W, 'M14.5 14l2.3 1.4', 1) + P(W, 'M17.3 15.2q.9 1.6 0 2.2-.9-.6 0-2.2z') + P(G, 'M15 17.5h5l-.8 4h-3.4z'),
  timbercamp: [[7.5, 17], [16.5, 17], [12, 9.5]].map(([x, y]) => C(x, y, 4.2, '#d39a5c', '#6e4522', 0.8) + O(x, y, 2.5, '#8a5a32', 0.7) + C(x, y, 0.8, '#8a5a32')).join(''),
  fishery: P('#d6e8ee', 'M2.5 12Q9 4.5 16 10l5-4v12l-5-4Q9 19.5 2.5 12z') + L('#6c8a96', 'M10 8.8q-1.6 3.2 0 6.4', 1) + C(6.8, 11, 1, D),
  plots: P(BR, 'M3 19q9-3.5 18 0v3H3z') + L(GR, 'M12 20v-8', 1.6) + P(GR, 'M12 14Q5 13 5 7q6 0 7 7zM12 12q1-6 7-6 0 6-7 6z'),
  // ---- mines ----
  coalmine: P('#1b1b1e', 'M5 12l2-4 3 1 2-3 3 2 2-1 2 5z') + L('#7b8390', 'M8 9.4l1 .8M13 7.2l1 1', 1) + P('#8d939b', 'M3.5 12h17l-2 6.5h-13z') + L(GY, 'M3.5 12h17', 1.2) + C(8, 19.6, 2, D, GY, 0.8) + C(16, 19.6, 2, D, GY, 0.8),
  ironmine: L('#d39a5c', 'M4.5 21L16 6.5', 2.2) + L(GY, 'M10.5 4.2Q16.5 2.5 20.6 9', 2.6) + P('#b5472d', 'M11.5 21.5l1-4.5 3.2-2.2 4 1 1.8 5.7z') + L('#f08a63', 'M14 17.5l2-1.3M17.5 17l1.5 1', 1),
  coppermine: P('#c8683a', 'M3.5 17.5l3-8.5 6-3.5 6.5 3 2 8-5.5 4.5H8z') + L('#f6b07a', 'M6.5 9l5.5 3.2 7.5-3.2M12 12.2l.8 8.6', 1) + C(8, 15, 1.4, '#4fb3a0') + C(16.5, 14.5, 1.2, '#4fb3a0') + C(11, 7.8, 0.9, '#4fb3a0'),
  silvermine: P('#97a5b3', 'M3 19h18l-2.8-6.5H5.8z') + P('#eef3f7', 'M5.8 12.5h12.4l-1.6-3.5H7.4z') + L(W, 'M7.5 15.5h6', 1) + SPARK(18.5, 5) + SPARK(6, 4.5),
  goldmine: E(12, 15.5, 9.5, 4.5, 0, '#5d4a36') + E(12, 14.8, 8, 3.4, 0, '#8a7258') + C(9, 14.6, 1.5, G, '#9a6a1e') + C(13, 14, 1.8, G, '#9a6a1e') + C(15.8, 15.4, 1.2, G, '#9a6a1e') + SPARK(12, 6, G) + SPARK(18, 8.5),
  sulfurpit: L('#ddd5b2', 'M8 7q-2-2 0-4.5M16 7.5q2-2 0-4.5', 1.2) + P('#f2d43a', 'M4.5 20.5l2.5-9 3 9zM8.5 20.5L12 7l3.5 13.5zM13.5 20.5l2.8-8.5 3.2 8.5z') + P('#c9a51e', 'M7 11.5l3 9H7.5zM12 7l3.5 13.5H12zM16.3 12l3.2 8.5h-3.2z') + L(BR, 'M3 21h18', 1.4),
  derrick: L(K, 'M7.5 21.5L12 2.5l4.5 19M9.2 14.5h5.6M10.4 9.5h3.2M8.4 18l5.6-3.5M15.6 18L10 14.5M10 9.5l4.5 5M14 9.5l-4.5 5', 1.2) + P('#121212', 'M19 13.5q2.6 3.6 0 5.6-2.6-2 0-5.6z') + L(K, 'M5 21.5h14', 1.4),
  brickworks: P('#c95839', 'M3 15h8.4v5.4H3zM12.6 15H21v5.4h-8.4zM7.8 8.6h8.4V14H7.8z') + L('#ffab77', 'M4 16.2h6M13.6 16.2h6M8.8 9.8h6', 1),
  cementworks: P('#d3cab6', 'M6 4.5h12l-1 3q2 6.5 1 14H6q-1-7.5 1-14z') + L('#8b8370', 'M7 7.5h10', 1.2) + P('#8b8370', 'M6.7 12h10.6v4.5H6.7z') + P(K, 'M10 13.2h4l-2 2.3z') + C(19.5, 20, 1, '#d3cab6') + C(4.5, 20.5, 0.8, '#d3cab6'),
  // ---- works ----
  textile: P('#a5743f', 'M5.5 3.5h13v2.6h-13zM5.5 17.9h13v2.6h-13z') + P(W, 'M7.3 6.1h9.4v11.8H7.3z') + L('#cfc6b4', 'M7.3 8.6h9.4M7.3 11.2h9.4M7.3 13.8h9.4M7.3 16.2h9.4', 0.7) + L(W, 'M16.7 15q4 2 4.6 6.5', 1),
  woolmill: L('#d8b27a', 'M13 3.5l8 9.5M18.5 2.5L16.2 14', 1.3) + C(13, 3.5, 1, G) + C(18.5, 2.5, 1, G) + C(11, 13.5, 7.2, '#cf6d4a') + L('#f2b08f', 'M4.5 11.5q6-4.5 12 1.5M4.5 15.5q6.5-5 12.6-.5M7.2 19.4q2.5-8.5 9.2-11.4M6 8.8q4 5 4.2 11.8', 1),
  garment: P(K, 'M8 3l4 3 4-3 5 4-2 5-2-1v12H7V11l-2 1-2-5z') + L(D, 'M12 6v15M9.6 3.8L12 9.5l2.4-5.7', 0.9) + C(12.9, 12, 0.6, D) + C(12.9, 15, 0.6, D) + C(12.9, 18, 0.6, D),
  furniture: P('#c2834a', 'M6 2.5h2.6V21H6zM6 11h12v2.6H6zM15.4 13.6H18V21h-2.6z') + P('#e0a868', 'M8.6 4h5v2H8.6zM8.6 7.5h5v2H8.6z') + P('#c2834a', 'M13.2 2.5h1.8V11h-1.8z'),
  glasshouse: P('#5fb59a', 'M7.5 2h3v5q2 1.5 2 4.2V21h-7V11.2q0-2.7 2-4.2z') + L('#c9f0e3', 'M7.2 11v8', 1) + P('#cdeef7', 'M14 8h7q0 5.2-3 6.2V18h2.5v1.8h-6.5V18h2.5v-3.8Q14 13.2 14 8z') + L(W, 'M15.3 9.5q.3 2.5 1.6 3.5', 0.8),
  pottery: L('#c8683a', 'M9 6q-4 0-3.6 4.4M15 6q4 0 3.6 4.4', 1.3) + P('#c8683a', 'M9 2.5h6v2q-1 1 0 2.3 5 3 4 8.2-1 5.5-7 6.5-6-1-7-6.5-1-5.2 4-8.2 1-1.3 0-2.3z') + L('#f1c38f', 'M5.4 13h13.2M6 15.6h12', 1) + L('#f1c38f', 'M8 13l1.3 2.6L10.6 13l1.4 2.6 1.4-2.6 1.3 2.6L16 13', 0.7),
  brewery: P('#b07a40', 'M6 3.5h12q2.2 8.5 0 17H6q-2.2-8.5 0-17z') + L('#8a5a2d', 'M10 3.5v17M14 3.5v17', 0.7) + L('#3f2a18', 'M5.3 7.5h13.4M5.3 16.5h13.4', 1.5) + P(GY, 'M18.6 11h3.2v2h-1v2.2h-1.2V13h-1z'),
  cannery: P('#c3cbd3', 'M6 6h12v13H6z') + E(12, 19, 6, 1.8, 0, '#a7b0ba') + E(12, 6, 6, 1.8, 0, '#eef2f5') + P(R, 'M6 9.2h12v6.8H6z') + P(K, 'M8.3 12.6q2.6-2.6 5.2 0l2-1.6v3.2l-2-1.6q-2.6 2.6-5.2 0z'),
  steelworks: P('#cfd8e0', 'M4 3.5h16v3.2h-6v10.6h6v3.2H4v-3.2h6V6.7H4z') + L('#7e8a96', 'M4 6.7h6M14 6.7h6M10 6.7v10.6', 0.8) + P(OR, 'M17.5 10q2.4 2.8 0 4.6-2.4-1.8 0-4.6z') + P('#ffd36a', 'M17.5 11.6q.9 1.2 0 2-.9-.8 0-2z'),
  toolworks: L(GY, 'M18.6 18.6L9.9 9.9', 2.4) + L(GY, 'M5.2 9.2A3.2 3.2 0 0 0 9.2 5.2', 2.2) + L('#d39a5c', 'M5 20L15 10', 2.3) + P('#9aa6b2', 'M13.9 4.7l6.4 6.4-2.2 2.2-6.4-6.4z'),
  machineworks: L(G, 'M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M5.5 18.5l2.1-2.1M16.4 7.6l2.1-2.1', 3.2) + C(12, 12, 6.4, G) + C(12, 12, 2.4, D) + O(12, 12, 4.4, '#b88a2e', 0.8),
  chemworks: P('#e6f2f5', 'M9 2.5h6V4h-1v5.5l5.5 9.5q1 2.2-1.5 2.2h-12Q3.5 21.2 4.5 19L10 9.5V4H9z') + P('#7fd04f', 'M7.1 15h9.8l2.3 4q.6 1.3-.8 1.3H5.6q-1.4 0-.8-1.3z') + C(10.5, 17.5, 0.8, W) + C(13.5, 16.6, 0.6, W) + C(12, 12.5, 0.6, '#7fd04f'),
  explosives: L(K, 'M12 8q0-4 4-5.2', 1) + SPARK(17.2, 3, G) + P(R, 'M5.5 8h4.3v13H5.5zM9.85 8h4.3v13h-4.3zM14.2 8h4.3v13h-4.3z') + L('#8e2a1d', 'M9.85 8v13M14.15 8v13', 0.6) + L(K, 'M5.5 12h13M5.5 17h13', 1.3),
  papermill: P('#c4a170', 'M3 5h15v17H3z') + P(K, 'M6 2h10l5 5v12H6z') + P(G, 'M16 2v5h5z') + L('#b39a72', 'M8.5 10h10M8.5 13h10M8.5 16h7', 0.9),
  refinery: L(GY, 'M20.5 21V7', 1.3) + P(OR, 'M20.5 2.2q2.2 2.2.4 4.6h-.8q-1.8-2.4.4-4.6z') + P(GY, 'M4 8h5.4v13H4zM12 5h5.4v16H12z') + P(GY, 'M4 8q2.7-2.2 5.4 0zM12 5q2.7-2.2 5.4 0z') + L('#6b7480', 'M4 11.5h5.4M4 15h5.4M4 18.5h5.4M12 8.5h5.4M12 12h5.4M12 15.5h5.4M12 19h5.4', 0.8) + L(G, 'M9.4 13.5H12M17.4 16h3.1', 1.3),
  powerstation: P(G, 'M13.5 2L5 13.2h6.2L9.5 22l9.5-12.6h-6.3L14.8 2z') + L('#9a6a1e', 'M13.5 2L5 13.2h6.2L9.5 22l9.5-12.6h-6.3L14.8 2z', 0.6),
  electrical: L(G, 'M2.8 9h1.9M19.3 9h1.9M4.8 3.3l1.4 1.4M19.2 3.3l-1.4 1.4', 1.2) + P('#fff2a8', 'M12 3a6 6 0 0 1 3.6 10.8V16H8.4v-2.2A6 6 0 0 1 12 3z') + L(OR, 'M10 13.5l.9-3 1.1 2 1.1-2 .9 3', 0.8) + P(GY, 'M8.6 16.6h6.8v1.6H8.6zM9.3 18.8h5.4v1.6H9.3z'),
  motorworks: O(6, 16, 4, K, 1.4) + O(18, 16, 4, K, 1.4) + L(K, 'M6 16l4-7h6l2 7M10 9l3 7H6M16 9l-3 7M8.5 7h3.2M16 9l-.8-3h2.3', 1.2) + C(13, 16, 1, G),
  shipyard: L(K, 'M6 13V6.5M10 13V4.5M14 13V4.5M18 13V6.5M5 7q7-5 14 0', 1.2) + P('#c07a42', 'M2 13h20l-3.2 7H5.2z') + L(K, 'M3 15h18', 0.8) + L(GY, 'M2 21.5h20', 1),
  // ---- transport ----
  wagonyard: L(K, 'M2.5 6.5h19', 1.4) + P('#b8743f', 'M3 7h18v10H3z') + L('#6e4222', 'M9 7v10M15 7v10M9 7l6 10M15 7l-6 10', 0.9) + C(7, 19, 2, D, GY, 0.9) + C(17, 19, 2, D, GY, 0.9) + L(GY, 'M1.5 21.6h21', 1),
  railway: C(5.5, 3.5, 1.6, '#e8e2d6') + C(8, 2.8, 1.2, '#e8e2d6') + P('#2b2f36', 'M4.5 5h3v5h-3z') + P('#c84a3a', 'M2.5 10h12v6.5h-12z') + P('#8e2f24', 'M14 5.5h7.5v11H14z') + P(BL, 'M15.8 7.5h3.8v3.4h-3.8z') + L(G, 'M2.5 12.5h12', 0.9) + P('#2b2f36', 'M2.5 16.5l-1.5 3h3.5z') + C(6.5, 18.8, 2.3, G, D, 0.8) + C(12, 18.8, 2.3, G, D, 0.8) + C(18.2, 19.4, 1.7, G, D, 0.8),
  tramway: L(GY, 'M2 2.5h20', 0.8) + L(GY, 'M12 8l4-5.5', 1.1) + P(G, 'M3.5 8h17v10h-17z') + P('#2a3a44', 'M5.5 10h3.4v3.4H5.5zM10.3 10h3.4v3.4h-3.4zM15.1 10h3.4v3.4h-3.4z') + L('#9a6a1e', 'M3.5 15.5h17', 0.9) + C(8, 19.4, 1.7, D, GY, 0.8) + C(16, 19.4, 1.7, D, GY, 0.8) + L(GY, 'M1.5 21.6h21', 1),
  port: O(12, 4.2, 1.9, K, 1.6) + L(K, 'M12 6v14M8 9.5h8M4.5 14q1 6.5 7.5 6.5t7.5-6.5', 1.9) + P(K, 'M2.8 15.6L4.5 12l2.3 3.2zM21.2 15.6L19.5 12l-2.3 3.2z'),
  cable_station: O(12, 9.5, 6.2, K, 1.6) + O(12, 9.5, 3.6, K, 1.2) + C(12, 9.5, 1.2, G) + L(K, 'M18.2 9.5q2.5 4-1 7.5', 1.2) + L(BL, 'M2 17.5q2.5-2 5 0t5 0 5 0 5 0M2 21q2.5-2 5 0t5 0 5 0 5 0', 1.4),
  // ---- town ----
  shops: P(K, 'M4 11h16v10H4z') + P('#5a7fb0', 'M6 13h6.4v5H6z') + P(BR, 'M14.2 13H18v8h-3.8z') + P(R, 'M3 5.5h18v3.5q-1.5 2-3 0-1.5 2-3 0-1.5 2-3 0-1.5 2-3 0-1.5 2-3 0-1.5 2-3 0z') + P(W, 'M6 5.5h3V9.6l-1.5.9L6 9.6zM12 5.5h3V9.6l-1.5.9-1.5-.9zM18 5.5h3V9l-1.5 1-1.5-.9z'),
  tenements: P('#b8743f', 'M5 4h14v17.5H5z') + L(K, 'M4 4h16', 1.3) + [7, 11, 15].map((y) => [7.2, 10.8, 14.4].map((x) => P(K, `M${x} ${y}h2.4v2.4H${x}z`)).join('')).join('') + P('#5a3a20', 'M10.6 18.6h2.8v2.9h-2.8z'),
  gasworks: P('#4aa6e0', 'M12 2Q20 11 17 17A6 6 0 0 1 7 17Q5 12 9 8q1 3 2 3 1-4 1-9z') + P('#c3f3ff', 'M12 11q4 5 2 8a2.6 2.6 0 0 1-4 0q-1-3 2-8z') + L(GY, 'M7 21.6h10', 1.8),
  // ---- public and state ----
  school: P(G, 'M12 3a1.5 1.5 0 0 1 1.5 1.5Q18 6 18 12v4l2 2H4l2-2v-4q0-6 4.5-7.5A1.5 1.5 0 0 1 12 3z') + L('#9a6a1e', 'M6.5 15h11', 0.8) + C(12, 20.2, 1.8, G),
  trade_school: L(K, 'M12 4.5L6 21M12 4.5L18 21M8.4 14.5h7.2', 1.6) + C(12, 4, 1.8, G) + P(G, 'M17.4 19.5l1.6 2.5-2.2-.6z'),
  university: L(G, 'M19.6 9.6V16', 1.2) + C(19.6, 16.8, 1.2, G) + P('#d9c79a', 'M6 11v5q6 4.2 12 0v-5l-6 3z') + P(K, 'M12 4L22 9l-10 5L2 9z'),
  research_laboratory: P(K, 'M5 19.8h14V22H5z') + L(K, 'M9.5 19.5Q5 13 11 8.5M8.5 14.5h7', 1.8) + P(K, 'M10.2 3.6l3-1.3 4.2 9.3-3 1.3z') + P(G, 'M9.6 2.2l3.4-1.5.9 1.8-3.4 1.5z') + C(15.6, 13.6, 1, G),
  hospital: P(W, 'M8.8 3h6.4v5.8H21v6.4h-5.8V21H8.8v-5.8H3V8.8h5.8z') + P(R, 'M10.3 4.5h3.4v5.8h5.8v3.4h-5.8v5.8h-3.4v-5.8H4.5v-3.4h5.8z'),
  sanitation_works: L(GY, 'M8 7V3.5M5.4 3.5h5.2', 1.6) + P(GY, 'M2 7h11a4 4 0 0 1 4 4v1.8h-4V11H2z') + P(BL, 'M15 15q3.2 4 0 6.5-3.2-2.5 0-6.5z') + P(W, 'M14.2 18.4q.3-1 .8-1.6', 0),
  tax_offices: [19.5, 17, 14.5, 12].map((y) => E(9.5, y, 6.2, 2, 0, G, '#9a6a1e')).join('') + C(17.6, 8, 4, G, '#9a6a1e', 0.8) + O(17.6, 8, 2.6, '#9a6a1e', 0.6),
  government_offices: P(K, 'M12 2.8l9.5 5.4h-19z') + P(K, 'M3.8 9.2h16.4v1.8H3.8zM5 12h2.2v6.4H5zM9.3 12h2.2v6.4H9.3zM12.5 12h2.2v6.4h-2.2zM16.8 12H19v6.4h-2.2zM3 19.2h18v2.3H3z'),
  telegraph_office: L(GY, 'M7 6.4Q3 10 2 14.5M17 6.4q4 3.6 5 8.1M8 10Q5 13 4.5 17M16 10q3 3 3.5 7', 0.7) + L(K, 'M12 3v18.5M6.5 6.2h11M7.8 9.8h8.4', 1.6) + [7, 10, 14, 17].map((x) => C(x, 5.2, 0.9, G)).join('') + C(8.5, 8.8, 0.9, G) + C(15.5, 8.8, 0.9, G),
  telephone_exchange: P(K, 'M7 19h10l-1.2 2.6H8.2z') + P(K, 'M11 9h2v10h-2z') + P(K, 'M8.6 4.5h6.8L14.2 9H9.8z') + L(K, 'M13 11.5h4.2v4', 1.4) + P(G, 'M16 14.2h2.6l-.4 5.2h-1.8z') + L(G, 'M17.3 19.4q0 2.4-4.3 1.6', 0.8),
  trade_centre: L(G, 'M12 3.5v16.8M8 20.6h8M3.5 6.8h17M3.5 6.8L1.5 13M3.5 6.8l2 6.2M20.5 6.8l-2 6.2M20.5 6.8l2 6.2', 1.2) + P(G, 'M.8 13a2.7 2.2 0 0 0 5.4 0zM17.8 13a2.7 2.2 0 0 0 5.4 0z') + C(12, 3.2, 1.3, G),
  stock_exchange: P(K, 'M3.5 15h3v6h-3zM8.5 12h3v9h-3zM13.5 14h3v7h-3zM18.5 9h3v12h-3z') + L(GR, 'M3 11l5-4 4 3 7.5-6.5', 1.8) + P(GR, 'M21.5 1.8l.4 5-4.6-1.9z'),
  grain_elevator: P(K, 'M3.5 9h5v12.5h-5zM9.3 9h5v12.5h-5z') + P(K, 'M3.5 9q2.5-3 5 0zM9.3 9q2.5-3 5 0z') + L('#b39a72', 'M3.5 13h10.8M3.5 17h10.8', 0.7) + P(G, 'M15.8 4h4.4v17.5h-4.4zM15 2h6v3h-6z') + L(G, 'M15.8 5.5L12.5 8', 1.2),
};

/** Which sector each building type belongs to (mirrors the building table's groups). */
const SECTOR_OF = {};
for (const t of ['farm', 'potfarm', 'stock', 'cottonp', 'sugarp', 'tobaccop', 'vineyard', 'rubberp', 'timbercamp', 'fishery', 'plots']) SECTOR_OF[t] = 'land';
for (const t of ['coalmine', 'ironmine', 'coppermine', 'goldmine', 'silvermine', 'sulfurpit', 'derrick', 'brickworks', 'cementworks']) SECTOR_OF[t] = 'mine';
for (const t of ['textile', 'woolmill', 'garment', 'furniture', 'glasshouse', 'pottery', 'brewery', 'cannery', 'steelworks', 'toolworks', 'machineworks', 'chemworks', 'explosives', 'papermill', 'refinery', 'powerstation', 'electrical', 'motorworks', 'shipyard']) SECTOR_OF[t] = 'works';
for (const t of ['wagonyard', 'railway', 'port']) SECTOR_OF[t] = 'transport';
for (const t of ['shops', 'tenements', 'gasworks']) SECTOR_OF[t] = 'town';
for (const t of ['school', 'trade_school', 'university', 'research_laboratory', 'hospital', 'sanitation_works', 'tax_offices', 'government_offices', 'telegraph_office', 'telephone_exchange', 'trade_centre', 'stock_exchange', 'grain_elevator', 'cable_station', 'tramway']) SECTOR_OF[t] = 'state';

/** Old painting ids (b-coal, b-rail...) still asked for in places: send them to the building they stood for. */
const ALIAS = {
  coal: 'coalmine', iron: 'ironmine', gold: 'goldmine', sulfur: 'sulfurpit', sulphur: 'sulfurpit', oil: 'derrick', chem: 'chemworks', furn: 'furniture',
  tools: 'toolworks', machine: 'machineworks', steel: 'steelworks', power: 'powerstation', autos: 'motorworks', rail: 'railway', fish: 'fishery',
  log: 'timbercamp', rubber: 'rubberp', cotton: 'cottonp', exchange: 'stock_exchange', levee: 'sanitation_works',
};

/** emblemType('b-steelworks' | 'steelworks') -> building type with an emblem, else null. */
export function emblemType(id) {
  const t = String(id).replace(/^b-/, '');
  const k = PICT[t] ? t : ALIAS[t];
  return k && PICT[k] ? k : null;
}

/** emblemInner(type) -> SVG markup (24 x 24 viewBox) for the type's emblem, or '' when it has none. */
export function emblemInner(type) {
  const k = emblemType(type);
  if (!k) return '';
  const col = SECTOR_COLOUR[SECTOR_OF[k]] ?? SECTOR_COLOUR.works;
  return `<circle cx="12" cy="12" r="11.6" fill="#1c130b"/><circle cx="12" cy="12" r="11" fill="#d6a650"/>`
    + `<circle cx="12" cy="12" r="9.7" fill="${col}"/>`
    + `<path d="M4.4 9A8.2 8.2 0 0 1 19.6 9" fill="none" stroke="#fff" stroke-opacity=".16" stroke-width="1.6" stroke-linecap="round"/>`
    + `<g transform="translate(12 12) scale(.72) translate(-12 -12)">${PICT[k]}</g>`;
}

export const EMBLEM_TYPES = Object.freeze(Object.keys(PICT));
