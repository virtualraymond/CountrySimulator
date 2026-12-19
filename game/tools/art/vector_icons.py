"""Small UI icons as hand-drawn vectors in the gold-coin house style (design: ai-and-ui.md, icons): thick shapes,
a dark rim, bright metallic or painted light from the upper left. Drawn on a 32 x 32 grid for 14-32 px use.
Writes art/vector/<id>.svg and g-<good>.svg (coin.svg is hand-tuned and left alone); ui/kit/icons.js lists the ids in VECTOR,
VECTOR_ALIAS and VECTOR_GOODS. Usage: python tools/art/vector_icons.py"""
import math, os, re

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'art', 'vector')
INK = '#2a1a06'


def lin(stops, x2=1, y2=1):
    s = ''.join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in stops)
    return f'<linearGradient id="{{id}}" x1="0" y1="0" x2="{x2}" y2="{y2}">{s}</linearGradient>'


def rad(stops, cx=.35, cy=.3, r=.85):
    s = ''.join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in stops)
    return f'<radialGradient id="{{id}}" cx="{cx}" cy="{cy}" r="{r}">{s}</radialGradient>'


GRAD = {
    'gold': lin([(0, '#fff6c0'), (.3, '#ffd65a'), (.7, '#d0921e'), (1, '#7a4a0a')]),
    'goldF': rad([(0, '#fff8c8'), (.3, '#ffd860'), (.72, '#e0a22c'), (1, '#9a6210')]),
    'iron': lin([(0, '#eef2f6'), (.4, '#a6b0ba'), (1, '#46505a')]),
    'ironD': lin([(0, '#8a949e'), (.5, '#4a545e'), (1, '#20262c')]),
    'wood': lin([(0, '#f0bc78'), (.45, '#b8732e'), (1, '#5e3412')]),
    'woodS': lin([(0, '#5e3412'), (.35, '#c0803a'), (.6, '#e2a862'), (1, '#6a3a14')], 1, 0),
    'parch': lin([(0, '#fffdf0'), (.5, '#f2deb0'), (1, '#c4a066')]),
    'stone': lin([(0, '#fffbf2'), (.5, '#e4d8be'), (1, '#9c8c6c')]),
    'stoneS': lin([(0, '#9c8c6c'), (.35, '#f4ecd8'), (.65, '#e0d2b2'), (1, '#8a7a5a')], 1, 0),
    'red': lin([(0, '#ff9a80'), (.45, '#d03a24'), (1, '#6e140a')]),
    'blue': lin([(0, '#a8d8ff'), (.45, '#3a7ac4'), (1, '#173a70')]),
    'green': lin([(0, '#c8f598'), (.45, '#52ac32'), (1, '#1f5a14')]),
    'amber': lin([(0, '#fff0a0'), (.4, '#f6b62a'), (1, '#a05a08')]),
    'leather': lin([(0, '#d89a60'), (.5, '#8e5228'), (1, '#4a2410')]),
    'skin': rad([(0, '#ffe6cc'), (.6, '#e8b088'), (1, '#a86a44')]),
    'earth': lin([(0, '#c89060'), (.5, '#8a5a30'), (1, '#4a2c12')]),
    'slate': lin([(0, '#5a6a72'), (1, '#1e2a30')]),
    'fire': rad([(0, '#fffbd0'), (.3, '#ffd648'), (.65, '#f27a1a'), (1, '#b02810')], .5, .75, .8),
    'sea': lin([(0, '#9ad4f0'), (.5, '#3a86b8'), (1, '#1a4870')]),
    'grass': lin([(0, '#c4e88a'), (.5, '#6aa83a'), (1, '#2e5a18')]),
    'silver': rad([(0, '#ffffff'), (.5, '#d8e0ea'), (1, '#7a8aa0')]),
    'cloth': lin([(0, '#8a7a6a'), (1, '#3a2e24')]),
    'wicker': lin([(0, '#f2cc86'), (.5, '#c08a44'), (1, '#6a4418')]),
    'linen': lin([(0, '#ffffff'), (.6, '#ece4d4'), (1, '#a89c86')]),
    'glass': rad([(0, '#ffffff'), (.35, '#fff2a0'), (.8, '#f6c23a'), (1, '#c07a10')], .45, .4, .7),
    # goods
    'copper': lin([(0, '#ffd6a8'), (.4, '#e47c40'), (1, '#7a3414')]),
    'coal': lin([(0, '#8a909a'), (.35, '#3a3e46'), (1, '#0c0d10')]),
    'tar': lin([(0, '#a08060'), (.35, '#4a3018'), (1, '#140a04')]),
    'sulph': lin([(0, '#fffcc0'), (.45, '#f2da2c'), (1, '#9a8008')]),
    'rust': lin([(0, '#f0a07a'), (.45, '#a8502c'), (1, '#4a1c0a')]),
    'brick': lin([(0, '#ffb088'), (.45, '#cc5a32'), (1, '#621e0a')]),
    'indigo': lin([(0, '#b0bcff'), (.45, '#3e4cae'), (1, '#161a52')]),
    'rose': lin([(0, '#ffd0e2'), (.45, '#d4548e'), (1, '#6e1a40')]),
    'claret': lin([(0, '#f08aa4'), (.45, '#961c3e'), (1, '#3a0614')]),
    'mahog': lin([(0, '#f0a080'), (.45, '#9a3420'), (1, '#3e0e06')]),
    'steel': lin([(0, '#e2eefa'), (.45, '#6c8aaa'), (1, '#20324a')]),
    'aqua': lin([(0, '#f4ffff'), (.4, '#9ee4ee'), (1, '#2e86a0')]),
    'conc': lin([(0, '#fafaf6'), (.5, '#c8c6be'), (1, '#6e6c64')]),
    'spice': lin([(0, '#ffd88a'), (.45, '#f2721a'), (1, '#8a2608')]),
    'silverS': lin([(0, '#566676'), (.35, '#eef4fa'), (.6, '#b4c2d0'), (1, '#46525e')], 1, 0),
    'spark': rad([(0, '#ffffff'), (.45, '#cdeeff'), (1, '#3a7ac4')], .4, .3, .9),
    'gasF': rad([(0, '#ffffff'), (.35, '#bff6ee'), (.75, '#3ab2c4'), (1, '#1a5a7a')], .5, .75, .8),
}


def P(a, r, cx=16, cy=16):
    return cx + r * math.cos(math.radians(a)), cy + r * math.sin(math.radians(a))


def gear(cx, cy, r1, r2, n, fill):
    pts = []
    for i in range(n * 4):
        a = math.pi * 2 * i / (n * 4) - math.pi / 2
        r = r2 if i % 4 in (1, 2) else r1
        pts.append(f'{cx + r * math.cos(a):.2f} {cy + r * math.sin(a):.2f}')
    return f'<path d="M{" L".join(pts)}Z" fill="{fill}"/>'


def crate():
    return ('<path d="M3 11 L16 5.5 L29 11 L16 16.5Z" fill="#f0bc78"/>'
            '<path d="M3 11 L16 16.5 V29.5 L3 24Z" fill="url(#wood)"/>'
            '<path d="M16 16.5 L29 11 V24 L16 29.5Z" fill="url(#woodS)"/>'
            '<path d="M3 15.4 L16 21 L29 15.4 M3 19.8 L16 25.3 L29 19.8" fill="none" stroke="#5e3412" stroke-width=".8"/>')


def bankfront(broken=False):
    xs = (6, 11.3, 22.6) if broken else (6, 11.3, 17.3, 22.6)
    cols = ''.join(f'<rect x="{x}" y="14" width="3.4" height="10" fill="url(#stoneS)"/>' for x in xs)
    fallen = '<rect x="17" y="25.2" width="10.5" height="3" rx="1" fill="url(#stoneS)" transform="rotate(-8 22 26)"/>' if broken else ''
    crack = '<path d="M15 4.5 L17 8 L14.5 10 L16.5 13.5" fill="none" stroke-width="1.2"/>' if broken else ''
    return ('<path d="M2.5 11 L16 3.5 L29.5 11Z" fill="url(#stone)"/><rect x="4" y="11" width="24" height="3" fill="url(#stone)"/>'
            + cols + '<rect x="3" y="24" width="26" height="2.5" fill="url(#stone)"/>'
            '<rect x="1.5" y="26.5" width="29" height="3" fill="url(#stone)"/>' + fallen + crack)


def ray(a, r0, r1, w):
    (x1, y1), (x2, y2), (x3, y3) = P(a - w, r0), P(a, r1), P(a + w, r0)
    return f'<path d="M{x1:.1f} {y1:.1f}L{x2:.1f} {y2:.1f}L{x3:.1f} {y3:.1f}Z" fill="url(#amber)" stroke-width=".8"/>'


def laurel():
    out = ''
    for s in (-1, 1):
        for a in (35, 65, 95, 125, 155):
            x, y = 16 + s * 11 * math.sin(math.radians(a)), 16 - 11 * math.cos(math.radians(a))
            out += f'<ellipse cx="{x:.1f}" cy="{y:.1f}" rx="2.1" ry="4" fill="url(#gold)" stroke-width=".7" transform="rotate({s * (a + 30)} {x:.1f} {y:.1f})"/>'
    return out + '<path d="M12.5 29.5l3.5-3 3.5 3-1 2-2.5-1.4-2.5 1.4z" fill="url(#red)"/>'


def wheat():
    out = ''.join(f'<path d="M16 30 {16 + dx} 8" stroke="#6a4a10" stroke-width="1.3" fill="none"/>' for dx in (-6, 0, 6))
    for dx in (-6, 0, 6):
        for y in (5, 9.5, 14):
            cx = 16 + dx * (30 - y) / 22
            for sx in (-1, 1):
                out += f'<ellipse cx="{cx + sx * 1.5:.1f}" cy="{y}" rx="1.6" ry="2.7" fill="url(#gold)" stroke-width=".6" transform="rotate({sx * 25} {cx + sx * 1.5:.1f} {y})"/>'
    return out + '<rect x="11" y="19.5" width="10" height="3" rx="1" fill="url(#red)"/>'


ICONS = {
    'timer': '<rect x="13.5" y="2.5" width="5" height="4.5" rx="1.2" fill="url(#gold)"/><circle cx="16" cy="18" r="11.5" fill="url(#gold)"/>'
             '<circle cx="16" cy="18" r="8.6" fill="url(#parch)"/>'
             '<path d="M16 11v1.6M16 23.4V25M9 18h1.6M21.4 18H23" stroke="#7a5a2a" stroke-width="1.2" fill="none"/>'
             '<path d="M16 18V12.8M16 18l3.8 2.4" stroke-width="1.7" stroke-linecap="round" fill="none"/>'
             '<path d="M8.2 13.5a9 9 0 0 1 5-4.6" stroke="#fffbe6" stroke-width="1.2" fill="none" opacity=".8" stroke-linecap="round"/>',
    'warning': '<path d="M16 2.8 L30.2 27.6 H1.8Z" fill="url(#amber)" stroke-width="1.3"/>'
               '<rect x="14.5" y="10" width="3" height="10" rx="1.5" fill="#2a1a06" stroke="none"/><circle cx="16" cy="23.6" r="1.8" fill="#2a1a06" stroke="none"/>'
               '<path d="M14.3 7.6 L7.4 19.6" stroke="#fffbe6" stroke-width="1.3" opacity=".7" stroke-linecap="round" fill="none"/>',
    'alert': '<path d="M16 4.5c-5.2 0-8 4-8 9.5v5.5l-3.2 4.2h22.4L24 19.5V14c0-5.5-2.8-9.5-8-9.5z" fill="url(#gold)"/>'
             '<circle cx="16" cy="26.2" r="2.6" fill="url(#gold)"/><circle cx="16" cy="3.8" r="1.9" fill="url(#gold)"/>'
             '<path d="M11 10.5c.6-2.2 2-3.6 4-4" stroke="#fffbe6" stroke-width="1.3" fill="none" stroke-linecap="round" opacity=".85"/>',
    'crane': '<rect x="2" y="25.5" width="14" height="4.5" rx="1" fill="url(#iron)"/><rect x="6.5" y="4" width="5" height="22" fill="url(#woodS)"/>'
             '<path d="M8 4H29.5V9H12Z" fill="url(#wood)"/><path d="M11.5 15 19 9" stroke-width="2.2" fill="none"/>'
             '<path d="M25.5 9V17" stroke-width="1.4" fill="none"/>'
             '<rect x="19.5" y="17" width="11" height="9" fill="url(#wood)"/><path d="M19.5 21.5h11" stroke="#5e3412" stroke-width="1"/>',
    'lock': '<path d="M10.5 15V10.6a5.5 5.5 0 0 1 11 0V15" fill="none" stroke-width="5.2"/>'
            '<path d="M10.5 15V10.6a5.5 5.5 0 0 1 11 0V15" fill="none" stroke="url(#iron)" stroke-width="2.8"/>'
            '<rect x="6" y="14" width="20" height="15" rx="2.6" fill="url(#gold)"/>'
            '<circle cx="16" cy="20.2" r="2.2" fill="#2a1a06" stroke="none"/><path d="M14.8 21h2.4l.7 4.4h-3.8z" fill="#2a1a06" stroke="none"/>'
            '<path d="M8.6 17v8" stroke="#fffbe6" stroke-width="1.2" opacity=".7" stroke-linecap="round"/>',
    'flag': '<rect x="5" y="4" width="2.8" height="26" rx="1" fill="url(#woodS)"/><circle cx="6.4" cy="3.6" r="2.2" fill="url(#gold)"/>'
            '<path d="M7.8 5.5C13 3 18 8.5 28 5.5V18.5C18 21.5 13 16 7.8 18.5Z" fill="url(#red)"/>'
            '<path d="M10 8.2c3-1 6 1.2 9 .9" stroke="#ffd0c0" stroke-width="1.2" fill="none" opacity=".7" stroke-linecap="round"/>',
    'worker': '<path d="M4.5 30.5C4.5 22.5 9.5 19.5 16 19.5S27.5 22.5 27.5 30.5Z" fill="url(#blue)"/>'
              '<path d="M11.5 21.5h9v9h-9z" fill="url(#leather)"/><circle cx="16" cy="12.6" r="5.6" fill="url(#skin)"/>'
              '<path d="M9.6 11C9.8 5.2 22.2 5.2 22.4 11L25 12H9.6Z" fill="url(#cloth)"/>',
    'scales': '<rect x="14.8" y="6.5" width="2.4" height="19" fill="url(#gold)"/><path d="M9 29.5h14l-2-4h-10z" fill="url(#gold)"/>'
              '<rect x="3.5" y="7" width="25" height="2.4" rx="1.1" fill="url(#gold)"/><circle cx="16" cy="6" r="2.3" fill="url(#gold)"/>'
              '<path d="M6 9.4 3 19M6 9.4l3 9.6M26 9.4 23 19M26 9.4l3 9.6" stroke="#5a3a0a" stroke-width=".8" fill="none"/>'
              '<path d="M1.8 19h8.4a4.2 2.8 0 0 1-8.4 0zM21.8 19h8.4a4.2 2.8 0 0 1-8.4 0z" fill="url(#gold)"/>',
    'scroll': '<rect x="7" y="6" width="18" height="20" fill="url(#parch)"/>'
              '<rect x="4.5" y="3.5" width="23" height="5.2" rx="2.6" fill="url(#parch)"/><rect x="4.5" y="23.5" width="23" height="5.2" rx="2.6" fill="url(#parch)"/>'
              '<path d="M10 12.5h12M10 16h12M10 19.5h8" stroke="#a88a58" stroke-width="1.2" stroke-linecap="round" fill="none"/>'
              '<rect x="19.5" y="22" width="3.6" height="9" fill="url(#red)" stroke-width=".8"/>',
    'tax': '<path d="M10.5 13.5l-2.2-4.5h15.4l-2.2 4.5z" fill="url(#leather)"/>'
           '<path d="M9.5 13.2C5 18 5.5 28.5 16 28.5S27 18 22.5 13.2Z" fill="url(#leather)"/>'
           '<rect x="9.8" y="12.2" width="12.4" height="2.4" rx="1" fill="url(#red)"/>'
           '<circle cx="23.5" cy="24.5" r="5.6" fill="url(#goldF)"/><circle cx="23.5" cy="24.5" r="3.6" fill="none" stroke="#a86c14" stroke-width=".8"/>',
    'bank': bankfront(),
    'broken-bank': bankfront(True),
    'ship': '<circle cx="21" cy="5" r="2.6" fill="#c8ccd2" stroke="none" opacity=".9"/><circle cx="24.5" cy="3.4" r="2" fill="#dde0e4" stroke="none" opacity=".8"/>'
            '<path d="M8 6.5V19M25 8V19" stroke="#8a5a2a" stroke-width="1.8" fill="none"/>'
            '<rect x="14" y="8" width="5.2" height="11.5" fill="url(#ironD)"/><rect x="14" y="10" width="5.2" height="2.2" fill="url(#red)" stroke-width=".7"/>'
            '<path d="M2.5 19H29.5L25.8 26H6.6Z" fill="url(#ironD)"/><path d="M4.3 22.4H28L27.2 24H5.4Z" fill="#c8321e" stroke="none"/>'
            '<path d="M1 28.5c2.5-1.6 4.5-1.6 7 0s4.5 1.6 7 0 4.5-1.6 7 0 4.5 1.6 7 0" stroke="#3a86b8" stroke-width="2.2" fill="none" stroke-linecap="round"/>',
    'plot': '<path d="M2.5 21L16 14l13.5 7L16 28Z" fill="url(#earth)"/>'
            '<path d="M6.5 19 19.5 25.6M11 16.6 24 23.3" stroke="#4a2c12" stroke-width=".9" fill="none"/>'
            '<path d="M11 19c-1-3 0-5.5 2.5-6.5.4 2.6-.5 5-2.5 6.5zM16 21.5c0-3.5 1.8-6 4.6-6.6-.1 3-1.8 5.5-4.6 6.6zM20.5 19c-1.2-2.4-.6-4.8 1.6-6 .5 2.2-.1 4.4-1.6 6z" fill="url(#green)" stroke-width=".8"/>',
    'gear-run': gear(17, 16, 9.5, 13, 9, 'url(#gold)') + '<circle cx="17" cy="16" r="3.4" fill="#2a1a06" stroke="none"/>'
                '<path d="M1.5 11h3M1 16h2.6M1.5 21h3" stroke="#fffbe6" stroke-width="1.4" stroke-linecap="round" opacity=".7" fill="none"/>',
    'trend': '<rect x="2.5" y="4.5" width="27" height="23" rx="2" fill="url(#wood)"/><rect x="5" y="7" width="22" height="18" fill="url(#slate)"/>'
             '<path d="M7.5 21.5l5-5.5 4 3 7-8.5M19.5 9.6h5v5" stroke="#f6f4e8" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
    'crown': '<path d="M5.5 24 3.5 9.5l6.8 5.6L16 5.5l5.7 9.6 6.8-5.6L26.5 24Z" fill="url(#gold)"/>'
             '<rect x="5" y="22" width="22" height="5.6" rx="1.2" fill="url(#gold)"/>'
             '<circle cx="10" cy="24.8" r="1.6" fill="#c8321e"/><circle cx="16" cy="24.8" r="1.8" fill="#2a8a3a"/><circle cx="22" cy="24.8" r="1.6" fill="#c8321e"/>'
             '<circle cx="3.5" cy="9" r="1.8" fill="#fffaf0"/><circle cx="16" cy="4.8" r="2" fill="#fffaf0"/><circle cx="28.5" cy="9" r="1.8" fill="#fffaf0"/>',
    'calendar': '<rect x="4" y="6" width="24" height="23" rx="2" fill="url(#parch)"/><path d="M4 8a2 2 0 0 1 2-2h20a2 2 0 0 1 2 2v5H4z" fill="url(#red)"/>'
                '<rect x="8.6" y="3" width="2.8" height="6.5" rx="1.4" fill="url(#iron)"/><rect x="20.6" y="3" width="2.8" height="6.5" rx="1.4" fill="url(#iron)"/>'
                + ''.join(f'<rect x="{7.2 + c * 4.6:.1f}" y="{15.5 + r * 4.2:.1f}" width="3" height="2.6" fill="#b49a6a" stroke="none"/>' for r in range(3) for c in range(4))
                + '<circle cx="19.5" cy="21" r="2.9" fill="none" stroke="#c8321e" stroke-width="1.4"/>',
    'crate': crate(),
    'basket': '<path d="M9 15a7 7 0 0 1 14 0" stroke-width="4" fill="none"/><path d="M9 15a7 7 0 0 1 14 0" stroke="#c08a44" stroke-width="2.2" fill="none"/>'
              '<ellipse cx="12" cy="15.5" rx="5" ry="3" fill="url(#wood)"/><circle cx="20" cy="15" r="3.3" fill="url(#red)"/><circle cx="16.5" cy="13.5" r="2.6" fill="url(#green)"/>'
              '<path d="M4 16.5h24l-3 12H7z" fill="url(#wicker)"/>'
              '<path d="M5.2 20.5h21.6M6.2 24.5h19.6M10 16.5l1 12M16 16.5v12M22 16.5l-1 12" stroke="#6a4418" stroke-width=".8" fill="none"/>',
    'shield': '<path d="M16 2.5 27.5 6.2V15c0 7.2-5.2 12.2-11.5 15C9.7 27.2 4.5 22.2 4.5 15V6.2Z" fill="url(#gold)"/>'
              '<path d="M16 5.3 25 8.1V15c0 5.8-4 9.8-9 12.2C11 24.8 7 20.8 7 15V8.1Z" fill="url(#blue)" stroke-width=".8"/>'
              '<path d="M10 9.5v6" stroke="#d8ecff" stroke-width="1.3" opacity=".6" stroke-linecap="round"/>',
    'barred-gate': '<rect x="2.5" y="6" width="5" height="23.5" fill="url(#stone)"/><rect x="24.5" y="6" width="5" height="23.5" fill="url(#stone)"/>'
                   '<path d="M10 29V10M13.2 29V8.5M16 29V8M18.8 29V8.5M22 29V10" stroke-width="2.6" fill="none"/>'
                   '<path d="M10 29V10M13.2 29V8.5M16 29V8M18.8 29V8.5M22 29V10" stroke="#8a949e" stroke-width="1.1" fill="none"/>'
                   '<rect x="1" y="16" width="30" height="4.4" rx="1" fill="url(#wood)"/>',
    'wrench': '<g transform="rotate(45 16 16)"><rect x="13.2" y="11" width="5.6" height="19.5" rx="2.8" fill="url(#woodS)"/>'
              '<path d="M9 1.5h14v10h-4.6V6.5h-4.8v5H9z" fill="url(#iron)"/><rect x="11" y="10" width="10" height="3.6" fill="url(#iron)"/></g>',
    'flame': '<path d="M16 2.5c4 6 10 9 8.2 18.5C23.3 26 19.8 29.5 16 29.5S8 26.4 8 21c0-6 5-8 4-14 3 2 3.6 4 4-4.5z" fill="url(#fire)"/>'
             '<path d="M16 15c2 3 4.5 4.5 3.6 8.3-.5 2-2 3.4-3.6 3.4s-3.6-1.3-3.6-3.6c0-2.8 2.4-3.6 3.6-8.1z" fill="#fff3a0" stroke="none"/>',
    'bandage': '<rect x="5" y="10" width="17" height="14" rx="1" fill="url(#linen)"/>'
               '<ellipse cx="22" cy="17" rx="4.2" ry="7" fill="url(#linen)"/><ellipse cx="22" cy="17" rx="1.6" ry="3" fill="none" stroke="#a89c86" stroke-width=".9"/>'
               '<path d="M5 24 2.5 29.5h9L13 24" fill="url(#linen)"/>'
               '<path d="M13.5 13v8M9.5 17h8" stroke="#c8321e" stroke-width="2.6" fill="none"/>',
    'cracked-coin': '<g transform="translate(-1 0) rotate(-6 16 16)"><path d="M15.5 4.5A11.5 11.5 0 0 0 15 27.5l1.6-5.5-2.6-4 2.8-4.4-1.8-4z" fill="url(#goldF)"/></g>'
                    '<g transform="translate(1.4 .5) rotate(6 16 16)"><path d="M16.5 4.5A11.5 11.5 0 0 1 17 27.5l1.6-5.5-2.6-4 2.8-4.4-1.8-4z" fill="url(#goldF)"/></g>',
    'life-ring': '<path fill-rule="evenodd" d="M16 3a13 13 0 1 1 0 26 13 13 0 0 1 0-26zm0 7a6 6 0 1 0 0 12 6 6 0 0 0 0-12z" fill="url(#red)"/>'
                 '<circle cx="16" cy="16" r="9.5" fill="none" stroke="#fff6ea" stroke-width="5.4" stroke-dasharray="7.46 7.46" stroke-dashoffset="3.7"/>'
                 '<path fill-rule="evenodd" d="M16 3a13 13 0 1 1 0 26 13 13 0 0 1 0-26zm0 7a6 6 0 1 0 0 12 6 6 0 0 0 0-12z" fill="none"/>',
    'crossed-export': crate() + '<path d="M6 8l20 18M26 8 6 26" stroke-width="5" stroke-linecap="round" fill="none"/>'
                      '<path d="M6 8l20 18M26 8 6 26" stroke="#d03a24" stroke-width="3" stroke-linecap="round" fill="none"/>',
    'padlocked-crate': crate() + '<path d="M13 21.5v-3a3 3 0 0 1 6 0v3" fill="none" stroke-width="3"/><path d="M13 21.5v-3a3 3 0 0 1 6 0v3" fill="none" stroke="#a6b0ba" stroke-width="1.4"/>'
                       '<rect x="11" y="21" width="10" height="8.5" rx="1.6" fill="url(#gold)"/><circle cx="16" cy="24.6" r="1.3" fill="#2a1a06"/>',
    'wagon': '<path d="M5 15C5 6 27 6 27 15Z" fill="url(#linen)"/><path d="M11 8v7M16 6.8V15M21 8v7" stroke="#a89c86" stroke-width=".9"/>'
             '<rect x="3" y="15" width="26" height="5.5" fill="url(#wood)"/>'
             + ''.join(f'<circle cx="{x}" cy="23.5" r="5" fill="url(#woodS)"/><circle cx="{x}" cy="23.5" r="1.4" fill="url(#iron)"/>' for x in (9, 23)),
    'rail': ''.join(f'<path d="M{16 - w} {y}h{2 * w}l.6 2.2h-{2 * w + 1.2:.1f}z" fill="url(#wood)" stroke-width=".7"/>' for w, y in ((6, 7), (8, 13), (10.5, 19.5), (13, 26.5)))
            + '<path d="M12.5 4 6.5 30M19.5 4 25.5 30" stroke-width="4.2" fill="none"/><path d="M12.5 4 6.5 30M19.5 4 25.5 30" stroke="#c6ced6" stroke-width="2.2" fill="none"/>',
    'road': '<rect x="1.5" y="4" width="29" height="25" rx="3" fill="url(#grass)"/>'
            '<path d="M13 4h6l9 25H4z" fill="url(#stone)"/>'
            '<path d="M16 6.5v3M16 13v3.5M16 20.5v4.5" stroke="#fffbe6" stroke-width="1.8" stroke-linecap="round"/>'
            '<path d="M24.5 29v-6.5a2.6 2.6 0 0 1 5.2 0V29z" fill="url(#stone)"/>',
    'river': '<rect x="2" y="3" width="28" height="26" rx="3" fill="url(#grass)"/>'
             '<path d="M10 3c-2 5 6 7 4 12s-8 6-6 14h9c-2-7 5-8 6-14s-5-7-3-12z" fill="url(#sea)"/>',
    'canal': '<rect x="2" y="3" width="28" height="26" rx="3" fill="url(#grass)"/><rect x="9" y="3" width="14" height="26" fill="url(#stone)"/>'
             '<rect x="11.5" y="3" width="9" height="26" fill="url(#sea)"/><rect x="10" y="14" width="12" height="3.4" fill="url(#wood)"/>',
    'gold': '<path d="M3 29l2.5-7h9.5l2.5 7z" fill="url(#gold)"/><path d="M15 29l2.5-7H27l2.5 7z" fill="url(#gold)"/>'
            '<path d="M9 21.6l2.5-7H21l2.5 7z" fill="url(#gold)"/>'
            '<path d="M12.4 15.8h7" stroke="#fffbe6" stroke-width="1.1" opacity=".8" stroke-linecap="round"/>',
    'migration': '<path d="M22 4.5 27 29" stroke="#8a5a2a" stroke-width="2" fill="none"/><circle cx="21.5" cy="6" r="4.2" fill="url(#red)"/>'
                 '<rect x="2.5" y="12.5" width="21" height="16" rx="2" fill="url(#leather)"/><path d="M2.5 17.5h21" stroke-width="1"/>'
                 '<rect x="7.5" y="12.5" width="2.4" height="16" fill="url(#gold)" stroke-width=".7"/><rect x="16" y="12.5" width="2.4" height="16" fill="url(#gold)" stroke-width=".7"/>',
    'supply': '<rect x="2" y="25.5" width="28" height="4" fill="url(#wood)"/>'
              '<path d="M3 25.5c-1-6 1-11 4-12-1.5-1.5-.5-3 1.5-3h3c2 0 3 1.5 1.5 3 3 1 5 6 4 12z" fill="url(#wicker)"/>'
              '<rect x="18" y="12" width="11" height="13.5" rx="3" fill="url(#woodS)"/><path d="M18 16h11M18 21.5h11" stroke-width="1.2"/>',
    'demand': '<path d="M3.5 13.5h25l-3.5 15H7z" fill="url(#wicker)"/>'
              '<path d="M4.8 18.5h22.4M5.9 23.5h20.2M10 13.5l1 15M16 13.5v15M22 13.5l-1 15" stroke="#6a4418" stroke-width=".8" fill="none"/>'
              '<path d="M16 2.5v7M12.6 6.5l3.4 3.4 3.4-3.4" stroke-width="3.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'
              '<path d="M16 2.5v7M12.6 6.5l3.4 3.4 3.4-3.4" stroke="#f6b62a" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
    'terrain': '<path d="M1.5 28 12 8l5.5 9 3.5-5 9.5 16z" fill="url(#iron)"/>'
               '<path d="M12 8l-3.4 6.5 2-1 1.4 1.6 1.6-1.6 2 1.2z" fill="#ffffff"/>'
               '<path d="M1.5 28c3-4 7-6 12-5s9 2 15.5 5z" fill="url(#grass)"/>',
    'sun': ''.join(ray(a, 9, 15, 9) for a in range(0, 360, 45)) + '<circle cx="16" cy="16" r="8.5" fill="url(#goldF)"/>',
    'moon': '<path d="M20 3.5A12.5 12.5 0 1 0 28.5 22 10 10 0 0 1 20 3.5z" fill="url(#silver)"/>',
    'hard-hat': '<path d="M5 20C5 11 10 6.5 16 6.5S27 11 27 20Z" fill="url(#leather)"/><path d="M2.5 20h27v3.5h-27z" fill="url(#leather)"/>'
                '<rect x="13" y="8.5" width="6" height="7" rx="1.2" fill="url(#gold)"/><circle cx="16" cy="12" r="2" fill="#fff3a0"/>',
    'shovel-rail': '<path d="M16 2.5v17" stroke-width="3.8" fill="none"/><path d="M16 2.5v17" stroke="#c0803a" stroke-width="2.2" fill="none"/>'
                   '<rect x="12" y="1.5" width="8" height="3" rx="1.2" fill="url(#wood)"/>'
                   '<path d="M10.5 18h11v5.5c0 3.5-2.8 6-5.5 6.5-2.7-.5-5.5-3-5.5-6.5z" fill="url(#iron)"/>',
    'lid': '<path d="M5 9v15c0 2.2 5 4 11 4s11-1.8 11-4V9" fill="url(#woodS)"/>'
           '<path d="M5 14.5c0 2.2 5 4 11 4s11-1.8 11-4M5 21c0 2.2 5 4 11 4s11-1.8 11-4" stroke="#4a545e" stroke-width="1.6" fill="none"/>'
           '<ellipse cx="16" cy="9" rx="11" ry="4" fill="url(#wood)"/>',
    'pallet': '<rect x="2" y="25" width="28" height="4.5" fill="url(#wood)"/>'
              + ''.join(f'<rect x="{x}" y="{y}" width="12" height="8" rx="1.5" fill="url(#wicker)"/><path d="M{x + 4} {y}v8M{x + 8} {y}v8" stroke="#6a4418" stroke-width=".8"/>' for x, y in ((3, 17), (16, 17), (9.5, 9))),
    'gauge': '<circle cx="16" cy="17" r="13" fill="url(#gold)"/><circle cx="16" cy="17" r="10" fill="url(#parch)"/>'
             + ''.join('<path d="M{:.1f} {:.1f}L{:.1f} {:.1f}" stroke="#6a5030" stroke-width="1.2"/>'.format(*P(a, 7.5, 16, 17), *P(a, 9.3, 16, 17)) for a in range(150, 391, 40))
             + '<path d="M16 17 22.5 10.5" stroke="#c8321e" stroke-width="2" stroke-linecap="round"/><circle cx="16" cy="17" r="1.8" fill="#2a1a06"/>',
    'laurel': laurel(),
    'cards': '<rect x="5" y="7" width="13" height="19" rx="1.6" fill="url(#parch)" transform="rotate(-18 11.5 16.5)"/>'
             '<rect x="9.5" y="6" width="13" height="19" rx="1.6" fill="url(#parch)"/>'
             '<rect x="14" y="7" width="13" height="19" rx="1.6" fill="url(#parch)" transform="rotate(18 20.5 16.5)"/>'
             '<rect x="16.6" y="9.6" width="7.8" height="13.8" rx=".8" fill="none" stroke="#c09040" stroke-width="1" transform="rotate(18 20.5 16.5)"/>',
    'pin': '<path d="M15 15 8 29" stroke-width="3" stroke-linecap="round"/><path d="M15 15 8 29" stroke="#c6ced6" stroke-width="1.3" stroke-linecap="round"/>'
           '<circle cx="18" cy="10" r="7.5" fill="url(#red)"/><circle cx="15.5" cy="7.5" r="2" fill="#ffd8cc" stroke="none" opacity=".85"/>',
    'check': '<path d="M3.5 16.5l8 8 17-17" stroke-width="7.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'
             '<path d="M3.5 16.5l8 8 17-17" stroke="#52ac32" stroke-width="4.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'
             '<path d="M4.6 15.7l6.9 6.9" stroke="#c8f598" stroke-width="1.4" fill="none" stroke-linecap="round" opacity=".8"/>',
    'cross': '<path d="M6 6l20 20M26 6 6 26" stroke-width="7.4" fill="none" stroke-linecap="round"/>'
             '<path d="M6 6l20 20M26 6 6 26" stroke="#d03a24" stroke-width="4.6" fill="none" stroke-linecap="round"/>'
             '<path d="M7 5.8l8 8" stroke="#ffb4a4" stroke-width="1.4" fill="none" stroke-linecap="round" opacity=".7"/>',
    'info': '<circle cx="16" cy="16" r="13.5" fill="url(#blue)"/><circle cx="16" cy="9" r="2.4" fill="#fff8e8" stroke="none"/>'
            '<path d="M13 14h4.4v9.5h2v2.5h-7v-2.5h2V16.5H13z" fill="#fff8e8" stroke="none"/>'
            '<path d="M7 11a10 10 0 0 1 5-5" stroke="#d8ecff" stroke-width="1.4" fill="none" opacity=".7" stroke-linecap="round"/>',
    'book': '<path d="M16 7c-3-2-8-2.6-12.5-1.8V26c4.5-.8 9.5-.2 12.5 1.8 3-2 8-2.6 12.5-1.8V5.2C24 4.4 19 5 16 7z" fill="url(#leather)"/>'
            '<path d="M16 8c-2.6-1.6-7-2-10.5-1.4v17.6c3.5-.6 7.9 0 10.5 1.4 2.6-1.4 7-2 10.5-1.4V6.6C23 6 18.6 6.4 16 8z" fill="url(#parch)" stroke-width=".8"/>'
            '<path d="M16 8v17.6M8 11h5M8 14h5M19 11h5M19 14h5" stroke="#a88a58" stroke-width="1" fill="none"/>',
    'globe': '<path d="M16 24v5M9.5 30h13" stroke="#8a5a2a" stroke-width="2.8" fill="none"/><path d="M5 13a11 11 0 0 0 22 0" stroke="#d0921e" stroke-width="2.2" fill="none"/>'
             '<circle cx="16" cy="13" r="10" fill="url(#sea)"/>'
             '<path d="M9 7.5c2.5-.5 4.5.5 4 2.5s1.5 3 0 5-3.5 1.5-4.5 0-.5-2.5-1.5-3.5.5-3.5 2-4zM18.5 9.5c2-1 4.5 0 4.5 2.5s-1.5 4.5-3 5.5-2.5-1-2.3-3 0-4 .8-5z" fill="url(#grass)" stroke-width=".8"/>'
             '<path d="M9.5 6.5a8 8 0 0 1 4-2" stroke="#e6f6ff" stroke-width="1.3" fill="none" stroke-linecap="round" opacity=".8"/>',
    'capitol': '<path d="M9.5 13a6.5 6.5 0 0 1 13 0z" fill="url(#blue)"/><path d="M16 3.5V6.5" stroke-width="1.4"/><circle cx="16" cy="3.4" r="1.4" fill="url(#gold)"/>'
               '<rect x="8.5" y="12.5" width="15" height="3" fill="url(#stone)"/><rect x="3" y="15.5" width="26" height="11" fill="url(#stone)"/>'
               + ''.join(f'<rect x="{x}" y="18" width="2.4" height="5.5" fill="#6a7a8a" stroke="none"/>' for x in (6, 10.5, 19, 23.5))
               + '<path d="M14 26.5v-6a2 2 0 0 1 4 0v6z" fill="url(#wood)"/><rect x="1.5" y="26.5" width="29" height="3" fill="url(#stone)"/>',
    'factory': '<circle cx="21" cy="3" r="2.2" fill="#c8ccd2" stroke="none"/><rect x="22" y="3.5" width="4.5" height="16" fill="url(#red)"/>'
               '<path d="M2.5 29V15l6.5-4.5V15l6.5-4.5V15l6.5-4.5V15h7V29z" fill="url(#red)"/>'
               + ''.join(f'<rect x="{x}" y="19" width="3.4" height="4" fill="#ffd060" stroke-width=".7"/>' for x in (5.5, 12, 18.5, 24))
               + '<rect x="2.5" y="26" width="26.5" height="3" fill="url(#ironD)"/>',
    'bulb': '<path d="M16 3a9 9 0 0 0-5.4 16.2c1 .8 1.4 1.9 1.4 3.2v1.6h8v-1.6c0-1.3.4-2.4 1.4-3.2A9 9 0 0 0 16 3z" fill="url(#glass)"/>'
            '<rect x="12" y="24" width="8" height="5" rx="1" fill="url(#iron)"/><path d="M12 25.7h8M12 27.4h8" stroke-width=".7"/>'
            '<path d="M10.2 10.5a6 6 0 0 1 3.4-4.2" stroke="#fff" stroke-width="1.4" fill="none" stroke-linecap="round"/>',
    'people': '<circle cx="10" cy="10.5" r="4.6" fill="url(#skin)"/><path d="M2 27c0-6.5 3.5-9.5 8-9.5s8 3 8 9.5z" fill="url(#red)"/>'
              '<circle cx="21.5" cy="12" r="4.6" fill="url(#skin)"/><path d="M13.5 29c0-6.5 3.5-9.5 8-9.5s8 3 8 9.5z" fill="url(#blue)"/>',
    'newspaper': '<path d="M4 6h21v20a3 3 0 0 0 3 3H7a3 3 0 0 1-3-3z" fill="url(#parch)"/><path d="M25 11h3.5v15a1.8 1.8 0 0 1-3.5 0z" fill="url(#stone)"/>'
                 '<rect x="7" y="9" width="15" height="3.4" fill="#4a3a24" stroke="none"/><rect x="7" y="15" width="7" height="7" fill="url(#iron)" stroke-width=".7"/>'
                 '<path d="M16 15.5h6M16 18.5h6M16 21.5h6M7 25h15" stroke="#a88a58" stroke-width="1.1"/>',
    'signpost': '<rect x="14.5" y="5" width="3.4" height="25" fill="url(#woodS)"/>'
                '<path d="M4 7h18l3.5 3-3.5 3H4z" fill="url(#wood)"/><path d="M28 15H10l-3.5 3 3.5 3h18z" fill="url(#wood)"/>'
                '<path d="M2 30h28" stroke="#6aa83a" stroke-width="2.4"/>',
    'wheat': wheat(),
}

# game icon id -> the vector file that draws it (ids not listed here use the file of their own name)
ALIAS = {'money': 'coin', 'treasury': 'coin', 'market': 'crate', 'trade': 'scales', 'laws': 'scroll', 'map': 'globe',
         'state': 'capitol', 'building': 'factory', 'tech': 'bulb', 'rp': 'bulb', 'log': 'book', 'gazette': 'newspaper',
         'paths': 'signpost', 'verdict': 'laurel', 'grain': 'wheat', 'save': 'scroll'}


def coins(side, face, rim):
    out = ''.join(f'<path d="M{x} {y}a12.2 4.9 0 0 0 24.4 0v4.2a12.2 4.9 0 0 1-24.4 0z" fill="url(#{side})"/>'
                  for x, y in ((3.4, 23.2), (4.4, 19), (3.6, 14.8), (3.9, 10.6)))
    return (out + f'<ellipse cx="16.1" cy="10.6" rx="12.2" ry="4.9" fill="url(#{face})"/>'
            f'<ellipse cx="16.1" cy="10.7" rx="8.6" ry="3.2" fill="none" stroke="{rim}" stroke-width=".8"/>'
            '<path d="M8.6 9.4c2.4-1.6 7.6-2.2 11.4-1.1" fill="none" stroke="#ffffff" stroke-width="1.1" stroke-linecap="round" opacity=".9"/>')


def sack(fill):
    return (f'<path d="M8.5 11C4.5 16 4 24 6.5 29.5h19C28 24 27.5 16 23.5 11z" fill="url(#{fill})"/>'
            f'<path d="M11 11.5 9.5 6.5h13l-1.5 5z" fill="url(#{fill})"/><rect x="9.5" y="10" width="13" height="2.6" rx="1" fill="url(#leather)"/>')


def sailship():
    return ('<path d="M14.5 3v18M24.5 7v14" stroke="#5e3412" stroke-width="1.8" fill="none"/>'
            '<path d="M13.6 5C9 8.5 6.6 13 6.2 19.5h7.4z" fill="url(#linen)"/><path d="M15.4 4c4 3 5.6 8.5 5 15.5h-5z" fill="url(#linen)"/>'
            '<path d="M25.4 8c3 3 4 7 3.4 11.5h-3.4z" fill="url(#linen)"/>'
            '<path d="M2 20h28l-4.5 7H7z" fill="url(#wood)"/><path d="M4.4 22.6h23.6" stroke="#f6d09a" stroke-width="1.1" fill="none"/>'
            '<path d="M1 29.5c2.5-1.6 4.5-1.6 7 0s4.5 1.6 7 0 4.5-1.6 7 0 4.5 1.6 7 0" stroke="#3a86b8" stroke-width="2" fill="none" stroke-linecap="round"/>')


def folded(fill):
    return ''.join(f'<rect x="{x}" y="{y}" width="24" height="7" rx="3.4" fill="url(#{fill})"/>'
                   f'<path d="M{x + 3} {y + 2.2}h15" stroke="#ffffff" stroke-width="1.1" opacity=".55" stroke-linecap="round" fill="none"/>'
                   for x, y in ((5, 21.5), (3, 14.5), (5.5, 7.5)))


def cabinet():
    return ('<path d="M4.5 8.5h23L25 4H7z" fill="url(#mahog)"/><circle cx="16" cy="4" r="2" fill="url(#gold)"/>'
            '<rect x="6" y="8.5" width="20" height="18" fill="url(#mahog)"/>'
            '<rect x="8.4" y="11" width="6.8" height="13" rx="1" fill="url(#mahog)" stroke-width=".8"/><rect x="16.8" y="11" width="6.8" height="13" rx="1" fill="url(#mahog)" stroke-width=".8"/>'
            '<circle cx="14" cy="17.5" r="1.1" fill="url(#gold)" stroke-width=".6"/><circle cx="18" cy="17.5" r="1.1" fill="url(#gold)" stroke-width=".6"/>'
            '<path d="M7 26.5v3.5M25 26.5v3.5" stroke-width="2.6" stroke-linecap="round"/><path d="M7 26.5v3.5M25 26.5v3.5" stroke="#9a3420" stroke-width="1.2"/>')


def gearbody(cx, cy, r1, r2, n, fill, hole):
    return gear(cx, cy, r1, r2, n, fill) + f'<circle cx="{cx}" cy="{cy}" r="{hole}" fill="#2a1a06" stroke="none"/>'


# goods: art/vector/g-<id>.svg, one per good in data/tables/goods.json (its `icon` field names the object drawn)
GOODS = {
    'grain': wheat(),
    'potatoes': '<path d="M13 13c0-5 4-9 9.5-8.5S30 9 29 14s-4.5 7.5-8.5 7.5-7.5-3-7.5-8.5z" fill="url(#earth)"/>'
                '<path d="M2.5 21.5c-.5-5.5 4-9.5 9.5-9.5s10 3 9.5 8.5-5 9-10.5 9-8-3-8.5-8z" fill="url(#earth)"/>'
                + ''.join(f'<circle cx="{x}" cy="{y}" r="1" fill="#3a200a" stroke="none"/>' for x, y in ((8, 19), (14, 23), (11, 26), (20, 9), (25, 13)))
                + '<path d="M5.5 18.5c1-2.4 3-3.8 5.5-4" stroke="#f0c898" stroke-width="1.2" fill="none" stroke-linecap="round" opacity=".8"/>',
    'fish': '<path d="M2 16C6 9.5 13 8 20 11.5L28.5 5.5v21L20 20.5C13 24 6 22.5 2 16z" fill="url(#sea)"/>'
            '<path d="M12.5 11.2c1.6 3 1.6 6.6 0 9.6" stroke-width="1.1" fill="none"/><circle cx="7.6" cy="14.6" r="1.6" fill="#2a1a06" stroke="none"/>'
            '<path d="M6 12.6c3-2.4 7-3.3 11-2.3" stroke="#e6f6ff" stroke-width="1.2" fill="none" stroke-linecap="round" opacity=".85"/>',
    'meat': '<path d="M19 13 26 6" stroke-width="5.6" stroke-linecap="round"/><path d="M19 13 26 6" stroke="#fffbf2" stroke-width="3.4" stroke-linecap="round"/>'
            '<circle cx="25.5" cy="3.6" r="2.6" fill="url(#linen)"/><circle cx="28.4" cy="6.5" r="2.6" fill="url(#linen)"/>'
            '<path d="M3.5 21c-1-7.5 5-13 11.5-13 4.5 0 7.5 3 7.5 6.5 0 8-8 16-14 15-3.4-.6-4.6-4.4-5-8.5z" fill="url(#red)"/>'
            '<path d="M7 20c0-5 4-8.5 8.5-8.5" stroke="#ffd8cc" stroke-width="1.6" fill="none" stroke-linecap="round" opacity=".75"/>',
    'canned': '<path d="M7 8v17c0 2 4 3.6 9 3.6s9-1.6 9-3.6V8" fill="url(#iron)"/>'
              '<path d="M7 13v8c0 2 4 3.6 9 3.6s9-1.6 9-3.6v-8c0 2-4 3.6-9 3.6S7 15 7 13z" fill="url(#red)"/>'
              '<ellipse cx="16" cy="8" rx="9" ry="3.6" fill="url(#iron)"/><ellipse cx="16" cy="8" rx="6.4" ry="2.2" fill="none" stroke="#6a7682" stroke-width=".8"/>'
              '<path d="M9.6 11.5v11" stroke="#ffffff" stroke-width="1.3" opacity=".6" stroke-linecap="round"/>',
    'timber': '<path d="M13 22h15a4 4 0 0 0 0-8H13z" fill="url(#woodS)" transform="translate(0 -7)"/>'
              '<path d="M11 9.5h16a5.5 6.5 0 0 1 0 13H11z" fill="url(#woodS)"/>'
              '<ellipse cx="11" cy="16" rx="7.5" ry="8.5" fill="url(#wicker)"/>'
              '<ellipse cx="11" cy="16" rx="4.8" ry="5.6" fill="none" stroke="#a8703a" stroke-width=".9"/><ellipse cx="11" cy="16" rx="2.2" ry="2.6" fill="none" stroke="#a8703a" stroke-width=".9"/>'
              '<path d="M4 29.5h26" stroke="#6aa83a" stroke-width="2.4"/>',
    'cotton': '<path d="M16 30v-9" stroke="#5e3412" stroke-width="2"/>'
              '<path d="M16 22 8.5 26l2-6.5zM16 22l7.5 4-2-6.5z" fill="url(#green)"/>'
              + ''.join(f'<circle cx="{x}" cy="{y}" r="{r}" fill="url(#linen)"/>' for x, y, r in ((9.5, 13.5, 6.2), (22.5, 13.5, 6.2), (16, 8.5, 6.4), (16, 17.5, 6.4))),
    'wool': '<path d="M24 25c3 1 5 3 6 5" stroke-width="2.6" fill="none" stroke-linecap="round"/><path d="M24 25c3 1 5 3 6 5" stroke="#e4cfa0" stroke-width="1.2" fill="none" stroke-linecap="round"/>'
            '<circle cx="15" cy="16" r="12" fill="url(#parch)"/>'
            '<path d="M5 12c6-3 14-2 20 3M4.5 18c7-2 15 0 20.5 5M9 6c2 6 2 14-1 20M17 4.5c3 6 4 14 1 22.5" stroke="#a88a58" stroke-width="1.1" fill="none"/>',
    'iron': '<path d="M3.5 22l3-9.5 7.5-6 8.5 2 6.5 7.5-1.5 8-8.5 4.5-10-1z" fill="url(#rust)"/>'
            '<path d="M6.5 12.5l7.5-6 2.5 7.5z" fill="#f0a07a" opacity=".7"/><path d="M16.5 14 28.5 16" stroke-width=".8" fill="none"/>'
            '<path d="M16.5 14l-3 14.5" stroke-width=".8" fill="none"/>'
            + ''.join(f'<circle cx="{x}" cy="{y}" r="1.2" fill="#dfe6ee" stroke="none"/>' for x, y in ((10, 18), (21, 20), (19, 11))),
    'copper': '<path d="M3 26.5h26l-4.5-10.5h-17z" fill="url(#copper)"/><path d="M7.5 16h17l-2.5-5.5H10z" fill="url(#copper)"/>'
              '<path d="M3 26.5l2-4.8h4l-1.2 4.8z" fill="#5ac2a2" stroke="none"/><path d="M24.5 16l1.6 3.6H22z" fill="#5ac2a2" stroke="none"/>'
              '<path d="M11 13.2h9" stroke="#fff0dc" stroke-width="1.2" opacity=".85" stroke-linecap="round"/>',
    'sulphur': '<path d="M3 29.5c1-3 4-4.5 13-4.5s12 1.5 13 4.5z" fill="url(#earth)"/>'
               '<g transform="rotate(-28 9 26)"><path d="M9 27l-3-3V12l3-4.5 3 4.5v12z" fill="url(#sulph)"/><path d="M9 7.5V27" stroke-width=".7"/></g>'
               '<g transform="rotate(26 23 26)"><path d="M23 27l-3-3V13l3-4.5 3 4.5v11z" fill="url(#sulph)"/><path d="M23 8.5V27" stroke-width=".7"/></g>'
               '<path d="M16 28l-4-4V8l4-6 4 6v16z" fill="url(#sulph)"/><path d="M16 2v26" stroke-width=".8"/>'
               '<path d="M13.6 9v13" stroke="#ffffff" stroke-width="1.2" opacity=".75" stroke-linecap="round"/>',
    'rubber': '<rect x="5" y="9" width="9" height="21" fill="url(#woodS)"/>'
              '<ellipse cx="9.5" cy="7" rx="8" ry="5.5" fill="url(#green)"/><ellipse cx="6" cy="4.5" rx="3" ry="2" fill="#c8f598" stroke="none" opacity=".6"/>'
              '<path d="M5 15.5l9 4" stroke-width="1.6" fill="none"/>'
              '<path d="M13.5 19.5c3.5.4 5 2 5 6" stroke-width="3.4" fill="none" stroke-linecap="round"/><path d="M13.5 19.5c3.5.4 5 2 5 6" stroke="#fffbf2" stroke-width="1.8" fill="none" stroke-linecap="round"/>'
              '<path d="M15 24.5h15l-2 6H17z" fill="url(#wicker)"/><ellipse cx="22.5" cy="24.5" rx="7.5" ry="1.8" fill="url(#linen)"/>',
    'gold': ICONS['gold'],
    'silver': coins('silverS', 'silver', '#7a8aa0'),
    'coal': '<path d="M2.5 27l2-8 6-3 6 3 1 7-5 3z" fill="url(#coal)"/><path d="M14 23l2-9 7-4 6 4 .5 9-6 5z" fill="url(#coal)"/>'
            '<path d="M8 12l3-7 6-1 4 5-2 5-7 2z" fill="url(#coal)"/>'
            '<path d="M5 19.5 10.5 16.5M16.5 14l6.5-3.6M11 5.2l5.6-1" stroke="#c4cad4" stroke-width="1.2" fill="none" stroke-linecap="round"/>',
    'oil': '<path d="M16 2c5 7.5 10.5 12.5 10.5 18.5a10.5 10.5 0 0 1-21 0C5.5 14.5 11 9.5 16 2z" fill="url(#tar)"/>'
           '<path d="M9.5 19.5c0-3 1.6-6 4-8.6" stroke="#e0ccb0" stroke-width="1.8" fill="none" stroke-linecap="round" opacity=".85"/>'
           '<ellipse cx="11.5" cy="23.5" rx="1.6" ry="2" fill="#e0ccb0" stroke="none" opacity=".6"/>',
    'lampoil': '<path d="M12.5 17c-1.2-3.5-1.2-8 .5-12h6c1.7 4 1.7 8.5.5 12z" fill="#e6f6ff" opacity=".85"/>'
               '<path d="M16 7.5c1.8 2.4 2.6 4 2.6 5.6a2.6 2.6 0 0 1-5.2 0c0-1.6.8-3.2 2.6-5.6z" fill="url(#fire)" stroke-width=".7"/>'
               '<ellipse cx="16" cy="20.5" rx="8" ry="4.6" fill="url(#gold)"/><path d="M8.5 29h15l-2-5.5h-11z" fill="url(#gold)"/>'
               '<path d="M24 19c3.6-1 4.6 3.6 1.4 5" stroke-width="2.6" fill="none"/><path d="M24 19c3.6-1 4.6 3.6 1.4 5" stroke="#f6b62a" stroke-width="1.2" fill="none"/>'
               '<path d="M10.5 19c1.2-1.4 3-2 5-2" stroke="#fffbe6" stroke-width="1.2" fill="none" stroke-linecap="round"/>',
    'electricity': '<path d="M19.5 1.5 5.5 18.5h8.5L10.5 30.5 26.5 12.5h-8.5z" fill="url(#spark)" stroke-width="1.2"/>'
                   '<path d="M17.4 5.4 9.6 15.2" stroke="#ffffff" stroke-width="1.3" stroke-linecap="round" fill="none"/>',
    'towngas': '<path d="M16 2.5c4.5 6 8.5 9.5 8.5 15a8.5 8.5 0 0 1-17 0c0-5.5 4-9 8.5-15z" fill="url(#gasF)"/>'
               '<path d="M16 12c2 2.6 3.5 4 3.5 6.4a3.5 3.5 0 0 1-7 0c0-2.4 1.5-3.8 3.5-6.4z" fill="#ffffff" stroke="none"/>'
               '<rect x="12" y="24" width="8" height="3.4" rx=".8" fill="url(#gold)"/><rect x="14" y="27.4" width="4" height="3" fill="url(#iron)"/>',
    'steel': '<path d="M9 6h20v4H9zM9 20h20v4H9z" fill="url(#steel)"/><path d="M9 10h20v10H9z" fill="#3a4e66"/>'
             '<path d="M3 6h10v4H9.6v10H13v4H3v-4h3.4V10H3z" fill="url(#steel)"/>'
             '<path d="M11 7.6h16" stroke="#f0f6ff" stroke-width="1.1" opacity=".8" stroke-linecap="round"/>',
    'tools': '<g transform="rotate(-45 16 16)"><rect x="13.2" y="11" width="5.6" height="19.5" rx="2.8" fill="url(#woodS)"/>'
             '<path d="M9 1.5h14v10h-4.6V6.5h-4.8v5H9z" fill="url(#iron)"/><rect x="11" y="10" width="10" height="3.6" fill="url(#iron)"/></g>'
             '<g transform="rotate(45 16 16)"><rect x="14" y="10" width="4" height="21" rx="1.5" fill="url(#woodS)"/><rect x="7.5" y="3" width="17" height="7.5" rx="1.2" fill="url(#iron)"/></g>',
    'machinery': gearbody(13, 13, 8.5, 11.5, 8, 'url(#iron)', 3.2) + gearbody(24.5, 24.5, 4.6, 7, 6, 'url(#gold)', 1.8),
    'engines': '<rect x="14" y="4" width="14" height="19" rx="1.5" fill="url(#iron)"/>'
               '<path d="M14 8.5h14M14 12.5h14M14 16.5h14" stroke-width=".9"/><rect x="18.5" y="1.5" width="5" height="3" fill="url(#ironD)"/>'
               '<circle cx="11" cy="20" r="9.5" fill="url(#ironD)"/><circle cx="11" cy="20" r="6.5" fill="none" stroke="#8a949e" stroke-width="1.2"/>'
               '<path d="M11 13.5v13M4.5 20h13" stroke="#8a949e" stroke-width="1.4"/><circle cx="11" cy="20" r="2.6" fill="url(#gold)"/>',
    'fertilizer': sack('wicker') + '<path d="M16 6.5V1.8" stroke="#2e5a18" stroke-width="1.6"/>'
                  '<path d="M16 3.5C13 .5 9.5 1 8.5 2.5c2 2 5 2.5 7.5 1zM16 3.5c3-3 6.5-2.5 7.5-1-2 2-5 2.5-7.5 1z" fill="url(#green)" stroke-width=".8"/>'
                  '<path d="M11 19.5c2-2 4-1 5 0s3 2 5 0" stroke="#6a4418" stroke-width="1.2" fill="none"/>',
    'explosives': '<path d="M16 9.5c0-4 2-6 6-6" stroke-width="1.6" fill="none"/>'
                  '<path d="M22 .8l1 1.8 2-.4-1 1.8 1.4 1.4-2-.1L22.5 7l-.8-1.8-2 .2 1.2-1.6-1.2-1.6 2 .2z" fill="url(#amber)" stroke-width=".6"/>'
                  + ''.join(f'<rect x="{x}" y="9.5" width="7.4" height="20" rx="2.2" fill="url(#red)"/>' for x in (5.5, 12.3, 19.1))
                  + '<rect x="4.5" y="17.5" width="23" height="4" fill="url(#gold)"/>'
                  '<path d="M7.6 11.5v4M14.4 11.5v4M21.2 11.5v4" stroke="#ffc0b0" stroke-width="1.1" stroke-linecap="round" opacity=".8"/>',
    'bricks': ''.join(f'<rect x="{x}" y="{y}" width="{w}" height="6.6" rx="1" fill="url(#brick)"/><path d="M{x + 1.6} {y + 1.6}h{w - 4}" stroke="#ffd0b8" stroke-width="1" opacity=".75" stroke-linecap="round"/>'
                      for x, y, w in ((2, 23, 13.5), (16.5, 23, 13.5), (2, 15.5, 6.5), (9.5, 15.5, 13.5), (23.5, 15.5, 6.5), (9.5, 8, 13.5))),
    'cement': sack('conc') + '<path d="M11 19h8" stroke="#8e8c84" stroke-width="1.6" stroke-linecap="round"/>'
              '<path d="M18.5 20.5 29 24l-5 6.5z" fill="url(#iron)"/><path d="M18.5 20.5 13.5 16" stroke-width="3" stroke-linecap="round"/>'
              '<path d="M18.5 20.5 13.5 16" stroke="#c0803a" stroke-width="1.6" stroke-linecap="round"/>',
    'glass': '<rect x="3.5" y="3.5" width="25" height="25" rx="1.5" fill="url(#wood)"/>'
             + ''.join(f'<rect x="{x}" y="{y}" width="9.2" height="9.2" fill="url(#aqua)" stroke-width=".8"/>' for x in (6, 16.8) for y in (6, 16.8))
             + '<path d="M8 13l4-4.5M18.8 13l4-4.5M8 23.8l4-4.5M18.8 23.8l4-4.5" stroke="#ffffff" stroke-width="1.4" stroke-linecap="round"/>',
    'paper': '<path d="M3 15v7.5l13 6.5v-7.5zM16 21.5V29l13-6.5V15z" fill="url(#stone)"/>'
             '<path d="M4 17.4l12 6 12-6M4 19.8l12 6 12-6" stroke="#9c8c6c" stroke-width=".7" fill="none"/>'
             '<path d="M3 15 16 8.5 29 15 16 21.5z" fill="url(#parch)"/>'
             '<path d="M10.5 14.5l7-3.5M13 16l7-3.5M15.5 17.5l5-2.5" stroke="#b49a6a" stroke-width=".9" stroke-linecap="round"/>',
    'ships': sailship(),
    'cloth': folded('indigo'),
    'clothes': '<path d="M16 2.5a2.4 2.4 0 1 1 2.4 2.4c-1.2 0-2.4.8-2.4 2.4" stroke-width="1.8" fill="none"/>'
               '<path d="M16 7 5 11.5l-2.5 9 4 1L8 17v12.5h16V17l1.5 4.5 4-1-2.5-9z" fill="url(#red)"/>'
               '<path d="M12 9l4 7.5 4-7.5M16 16.5v13" stroke-width="1.1" fill="none"/>'
               '<circle cx="14.4" cy="20.5" r="1" fill="url(#gold)" stroke-width=".5"/><circle cx="14.4" cy="25" r="1" fill="url(#gold)" stroke-width=".5"/>'
               '<path d="M6.4 13.5l-1.6 5.5" stroke="#ffc0b0" stroke-width="1.1" opacity=".7" stroke-linecap="round"/>',
    'furniture': '<rect x="9" y="2.5" width="14" height="14.5" rx="1.5" fill="url(#woodS)"/>'
                 '<path d="M13.5 5.5v9M18.5 5.5v9" stroke-width="1.1"/>'
                 '<path d="M8 25.5V30M24 25.5V30" stroke-width="3.2" stroke-linecap="round"/><path d="M8 25.5V30M24 25.5V30" stroke="#b8732e" stroke-width="1.6"/>'
                 '<path d="M6 17h20l-1.5 4.5h-17z" fill="url(#wood)"/><rect x="7" y="21.5" width="18" height="4" fill="url(#woodS)"/>',
    'sugar': '<path d="M16 2c-4 8-8 16-8 22h16c0-6-4-14-8-22z" fill="url(#linen)"/>'
             '<path d="M8 20h16v7.6c0 1-3.6 2-8 2s-8-1-8-2z" fill="url(#blue)"/>'
             '<path d="M13.6 8c-1.6 3.6-2.8 7-3.2 10" stroke="#ffffff" stroke-width="1.3" stroke-linecap="round"/>',
    'tea': '<ellipse cx="15" cy="27" rx="13" ry="3.2" fill="url(#linen)"/>'
           '<path d="M24 16c4.5-1.5 5.5 5 .5 6" stroke-width="3" fill="none"/><path d="M24 16c4.5-1.5 5.5 5 .5 6" stroke="#ece4d4" stroke-width="1.4" fill="none"/>'
           '<path d="M5 14h20c0 7-4 12-10 12S5 21 5 14z" fill="url(#linen)"/><path d="M6 17.5h18" stroke="#52ac32" stroke-width="1.8"/>'
           '<path d="M13 11C12 5 16 1.5 23.5 2c0 6-4 9.5-10.5 9z" fill="url(#green)"/><path d="M13.5 10.5 21 4" stroke="#c8f598" stroke-width=".9"/>',
    'coffee': ''.join(f'<g transform="rotate({r} {x} {y})"><ellipse cx="{x}" cy="{y}" rx="6.6" ry="9.4" fill="url(#leather)"/>'
                      f'<path d="M{x} {y - 9}c-2.6 3.6 2.6 6.6 0 9s2.6 5.4 0 9" stroke-width="1.4" fill="none"/></g>'
                      for x, y, r in ((10.5, 12.5, -25), (21.5, 19.5, 30)))
              + '<path d="M17 13.5c.4-1.8 1.6-3 3.2-3.4" stroke="#f0c090" stroke-width="1.2" fill="none" stroke-linecap="round" opacity=".8"/>',
    'tobacco': '<path d="M4 30C2 16 9 4 27 2c1 15-8 26-23 28z" fill="url(#wicker)"/><path d="M4 30 22 8M10 23l-1-7M15 17.5h6" stroke="#6a4418" stroke-width="1.1" fill="none"/>'
               '<path d="M11 21.5h12l-1 7.5h-10z" fill="url(#wood)"/><path d="M23 23.5l7-3.5" stroke-width="3.2" stroke-linecap="round"/>'
               '<path d="M23 23.5l7-3.5" stroke="#5e3412" stroke-width="1.6" stroke-linecap="round"/><ellipse cx="17" cy="21.5" rx="6" ry="1.5" fill="#3a200a"/>',
    'liquor': '<path d="M23 10.5c6-1 6.5 12 0 12" stroke-width="3.6" fill="none"/><path d="M23 10.5c6-1 6.5 12 0 12" stroke="#8e5228" stroke-width="1.8" fill="none"/>'
              '<rect x="6" y="8" width="17" height="21.5" rx="1.5" fill="url(#woodS)"/>'
              '<path d="M6 12.5h17M6 24.5h17" stroke="#8a949e" stroke-width="2.2"/><path d="M6 12.5h17M6 24.5h17" stroke-width=".6"/>'
              '<path d="M5 9c-1-3.5 2-5.5 4.5-4.5C10.5 2 15 2 16 4.5c2-1.5 6-.5 7 3 .4 1.2-.2 1.5-1 1.5H6c-.6 0-1 0-1 0z" fill="url(#linen)"/>',
    'wine': '<path d="M8 2h5v7c0 1 3 2.5 3 5.5V29c0 .8-.6 1.2-1.2 1.2H6.2C5.6 30.2 5 29.8 5 29V14.5C5 11.5 8 10 8 9z" fill="url(#claret)"/>'
            '<rect x="5" y="17" width="11" height="7.5" fill="url(#parch)" stroke-width=".8"/>'
            '<path d="M18.5 10h11c0 7-2 10.5-5.5 10.5S18.5 17 18.5 10z" fill="#ffffff" fill-opacity=".55"/>'
            '<path d="M19 13.5h10c-.5 4.5-2.4 6.6-5 6.6s-4.5-2.1-5-6.6z" fill="url(#claret)" stroke="none"/>'
            '<path d="M24 20.5v7.5M20 28.5h8" stroke-width="2.4" stroke-linecap="round" fill="none"/><path d="M24 20.5v7.5M20 28.5h8" stroke="#ffffff" stroke-width="1" stroke-linecap="round" fill="none"/>'
            '<path d="M7.4 11.5v4" stroke="#ffc0d0" stroke-width="1.2" stroke-linecap="round" opacity=".7"/>',
    'silk': '<path d="M2 8c6-6 10 4 16-2s10.5 0 12 2v11c-1.5-2-6-4-12 2S8 13 2 19z" fill="url(#rose)"/>'
            '<path d="M4 10.5c5-3.6 9 3.6 14-.5s8-1.6 10 0" stroke="#ffe0ec" stroke-width="1.2" fill="none" stroke-linecap="round" opacity=".8"/>'
            '<ellipse cx="20" cy="24" rx="8.6" ry="5.6" fill="url(#linen)" transform="rotate(-15 20 24)"/>'
            '<path d="M13 22.5c4 2 9.5 2.5 14 .5M14 26.5c4 1.5 8 1.5 12-.5" stroke="#a89c86" stroke-width=".8" fill="none"/>',
    'spices': '<path d="M10.5 8c-4.5 6-4 14.5 3 19.5 5 3.4 12 3.5 16.5 1.5-6-2-11-6-13-12-1-3-1.5-6-1.5-9z" fill="url(#spice)"/>'
              '<path d="M9.5 8.5c.5-2 2-3.5 6.5-3l-.5 3z" fill="url(#green)"/><path d="M12.5 5.5c0-2 1-3.6 3-4.4" stroke-width="2.6" stroke-linecap="round" fill="none"/>'
              '<path d="M12.5 5.5c0-2 1-3.6 3-4.4" stroke="#52ac32" stroke-width="1.2" stroke-linecap="round" fill="none"/>'
              '<path d="M10.5 13c-.5 4 1 8 4.5 11" stroke="#ffe0a0" stroke-width="1.3" fill="none" stroke-linecap="round" opacity=".85"/>',
    'porcelain': '<path d="M11.5 2.5h9v3c0 2.5 6.5 5 6.5 12.5S22 29.5 16 29.5 5 25.5 5 18s6.5-10 6.5-12.5z" fill="url(#linen)"/>'
                 '<path d="M6.6 13.5h18.8M5.4 23.5h21.2" stroke="#2a5aa8" stroke-width="1.8"/>'
                 '<path d="M16 15.5c1.6 1.6 1.6 4.4 0 6-1.6-1.6-1.6-4.4 0-6zM12.2 18.5h7.6" stroke="#2a5aa8" stroke-width="1.3" fill="none"/>'
                 '<path d="M8.4 17c0-2 .8-3.6 2-4.6" stroke="#ffffff" stroke-width="1.3" stroke-linecap="round"/>',
    'finefurniture': cabinet(),
    'bicycles': ''.join(f'<circle cx="{x}" cy="21" r="6.4" fill="none" stroke-width="3.8"/><circle cx="{x}" cy="21" r="6.4" fill="none" stroke="#c6ced6" stroke-width="2"/>'
                        f'<circle cx="{x}" cy="21" r="1.4" fill="url(#gold)" stroke-width=".7"/>' for x in (7.5, 24.5))
                + '<path d="M7.5 21l6-9h9.5L16 21H7.5M13.5 12l-1.4-3.6M10 8.4h5M24.5 21 21.5 7.6h4" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round" fill="none"/>'
                '<path d="M7.5 21l6-9h9.5L16 21H7.5M13.5 12l-1.4-3.6M10 8.4h5M24.5 21 21.5 7.6h4" stroke="#3aa0b0" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" fill="none"/>',
    'appliances': '<g transform="translate(-1.5 -1) scale(.82)">' + ICONS['bulb'] + '</g>'
                  '<path d="M14.5 23.5c0 5 4 6 8 4s4.5-6 1.5-8" stroke-width="3" fill="none" stroke-linecap="round"/>'
                  '<path d="M14.5 23.5c0 5 4 6 8 4s4.5-6 1.5-8" stroke="#6a4418" stroke-width="1.4" fill="none" stroke-linecap="round"/>'
                  '<rect x="21" y="13" width="8" height="7" rx="1.5" fill="url(#ironD)"/><path d="M23.5 13V9.5M26.5 13V9.5" stroke-width="2.4" stroke-linecap="round"/>'
                  '<path d="M23.5 13V9.5M26.5 13V9.5" stroke="#ffd65a" stroke-width="1"/>',
    'autos': '<path d="M1.5 22.5v-5.5l4.5-1.5 3.5-6.5h11l5.5 6.5 4.5 1.5v5.5z" fill="url(#coal)"/>'
             '<path d="M11 10.5h4v5H7.6zM17 10.5h3l4 5h-7z" fill="url(#aqua)" stroke-width=".8"/>'
             '<path d="M2.5 19h27" stroke="#d03a24" stroke-width="1.6"/>'
             + ''.join(f'<circle cx="{x}" cy="23" r="4.5" fill="url(#coal)"/><circle cx="{x}" cy="23" r="1.8" fill="url(#iron)"/>' for x in (8, 24)),
    'arms': '<g transform="rotate(-35 16 16)"><rect x="12" y="13" width="19.5" height="4" rx="1.2" fill="url(#iron)"/>'
            '<path d="M.5 14.5c3-1.4 6-2 9.5-2h7.5v6h-7L2.5 23c-1.2.5-2.4-.2-2.4-1.6z" fill="url(#wood)"/>'
            '<path d="M11.5 18.5v2a2.2 2.2 0 0 0 4.2 0v-2" stroke-width="1.4" fill="none"/><path d="M14 14.4h15.5" stroke="#ffffff" stroke-width="1" opacity=".75"/></g>',
    'ordnance': '<path d="M5 15 26.5 7.5l2.2 5.6L7.5 21z" fill="url(#ironD)"/><circle cx="5.5" cy="18.4" r="3.4" fill="url(#ironD)"/>'
                '<path d="M8 15.5 25.5 9.4" stroke="#b8c2cc" stroke-width="1.2" stroke-linecap="round"/>'
                '<path d="M3 29.5l8-8h6l3 8z" fill="url(#wood)"/>'
                '<circle cx="13" cy="24" r="6" fill="url(#woodS)"/><circle cx="13" cy="24" r="1.8" fill="url(#iron)"/>'
                '<path d="M13 18v12M7 24h12" stroke-width=".9"/>',
    'munitions': ''.join(f'<path d="M{x} 13c0-5 1.6-9 3.3-11 1.7 2 3.3 6 3.3 11z" fill="url(#copper)"/>'
                         f'<rect x="{x}" y="13" width="6.6" height="16" rx="1" fill="url(#gold)"/><path d="M{x} 26h6.6" stroke-width=".9"/>'
                         f'<path d="M{x + 1.6} 15v8" stroke="#fffbe6" stroke-width="1.1" opacity=".75" stroke-linecap="round"/>' for x in (3.5, 12.7, 21.9)),
    'warships': '<rect x="20.5" y="6" width="4.5" height="8" fill="url(#ironD)"/><circle cx="24" cy="3.8" r="2.4" fill="#c8ccd2" stroke="none" opacity=".9"/>'
                '<path d="M6 14h21v5H6z" fill="url(#iron)"/><path d="M13 14 3.5 11.5" stroke-width="2.4" stroke-linecap="round"/>'
                '<ellipse cx="13" cy="14" rx="4.5" ry="3" fill="url(#ironD)"/>'
                '<path d="M1.5 19h29L26 26.5H6z" fill="url(#ironD)"/><path d="M8 22.5h1.5M13 22.5h1.5M18 22.5h1.5M23 22.5h1.5" stroke="#c6ced6" stroke-width="1.4"/>'
                '<path d="M1 29.5c2.5-1.6 4.5-1.6 7 0s4.5 1.6 7 0 4.5-1.6 7 0 4.5 1.6 7 0" stroke="#3a86b8" stroke-width="2" fill="none" stroke-linecap="round"/>',
    'groceries': '<path d="M2.5 21.5c0-7.5 6-12.5 13.5-12.5s13.5 5 13.5 12.5c0 3-3.5 5-13.5 5S2.5 24.5 2.5 21.5z" fill="url(#wicker)"/>'
                 '<path d="M9 15.5l2.6 5M14.5 13l2.6 6M20.5 13l2.6 6" stroke="#8a5a20" stroke-width="1.6" stroke-linecap="round" fill="none"/>'
                 '<path d="M6.5 16c2-2.6 5-4 8-4.4" stroke="#fff4d0" stroke-width="1.3" stroke-linecap="round" fill="none" opacity=".85"/>',
    'telephones': '<path d="M3.5 29l3.5-11h18l3.5 11z" fill="url(#coal)"/>'
                  '<circle cx="16" cy="23.2" r="4.4" fill="url(#gold)"/><circle cx="16" cy="23.2" r="1.4" fill="#2a1a06" stroke="none"/>'
                  '<path d="M6 13.5C6 6 26 6 26 13.5" stroke-width="5.4" fill="none" stroke-linecap="round"/>'
                  '<path d="M6 13.5C6 6 26 6 26 13.5" stroke="#3a3e46" stroke-width="3.2" fill="none" stroke-linecap="round"/>'
                  '<rect x="2.5" y="11.5" width="8" height="5" rx="2" fill="url(#coal)"/><rect x="21.5" y="11.5" width="8" height="5" rx="2" fill="url(#coal)"/>'
                  '<path d="M10 8.6c3-1.6 8-1.8 11.4-.6" stroke="#9aa0aa" stroke-width="1.1" fill="none" stroke-linecap="round"/>',
    'steamers': ICONS['ship'],
}
GOODS['fabric'] = GOODS['cloth']
GOODS['clippers'] = GOODS['ships']
GOODS['luxury_furniture'] = GOODS['finefurniture']


def write():
    os.makedirs(OUT, exist_ok=True)
    for name, body in [*ICONS.items(), *((f'g-{g}', b) for g, b in GOODS.items())]:
        used = sorted(set(re.findall(r'url\(#(\w+)\)', body)))
        defs = ''.join(GRAD[g].replace('{id}', g) for g in used)
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><!-- generated by tools/art/vector_icons.py -->'
               f'<defs>{defs}</defs><g stroke="{INK}" stroke-width="1" stroke-linejoin="round">{body}</g></svg>\n')
        with open(os.path.join(OUT, name + '.svg'), 'w', encoding='utf-8', newline='\n') as f:
            f.write(svg)
    print(len(ICONS), 'icons and', len(GOODS), 'goods written')


if __name__ == '__main__':
    write()
