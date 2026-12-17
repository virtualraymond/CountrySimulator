"""Hand-drawn production-method icons (SVG), for methods Codex has not drawn yet.

Style matches the Codex set (Victoria 3 method icons): cream-ivory and brass-gold bodies, one or two
clean accent colours, soft cylinder shading, dark outline, drop shadow, transparent background.
Usage: python tools/art/pmsvg.py [method id ...]   (no args = every icon in ICONS)
Writes assets/masters/pmicons/pm-<id>.png (1254 px, rendered by headless Chrome) unless a master exists;
--force overwrites. Then run add_pm_manifest.py and make_web.py.
To swap one for a Codex icon later: delete its master and run gen_pmicons.py <id>.
"""
import os, subprocess, sys, tempfile

MASTERS = os.environ.get("PM_SVG_OUT", r"C:/Users/virtu.RAYMONDPC/OneDrive/Desktop/Kingdom Simulator/assets/masters/pmicons")
CHROME = r"C:/Program Files/Google/Chrome/Application/chrome.exe"
SIZE = 1254

def cyl(id_, stops):  # horizontal shading across a cylinder (light from upper left)
    s = "".join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in stops)
    return f'<linearGradient id="{id_}" x1="0" y1="0" x2="1" y2="0">{s}</linearGradient>'

def vert(id_, stops):
    s = "".join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in stops)
    return f'<linearGradient id="{id_}" x1="0" y1="0" x2="0" y2="1">{s}</linearGradient>'

DEFS = "".join([
    cyl("iv", [(0, "#b3a17f"), (.28, "#f4ebd7"), (.42, "#fffaf0"), (.78, "#d8c8a8"), (1, "#9f8d6c")]),
    vert("ivf", [(0, "#fffaf0"), (.55, "#efe3c8"), (1, "#c9b796")]),
    cyl("br", [(0, "#6f5015"), (.3, "#e3bd5c"), (.44, "#fff1b3"), (.72, "#c8952c"), (1, "#5e4210")]),
    vert("brf", [(0, "#fbe29a"), (.5, "#d9a940"), (1, "#8a6218")]),
    cyl("rd", [(0, "#5e0c0c"), (.3, "#d93427"), (.44, "#ff8f78"), (.78, "#b31d17"), (1, "#520a0a")]),
    vert("rdf", [(0, "#f0604c"), (.5, "#c92a20"), (1, "#7a1210")]),
    cyl("st", [(0, "#3b434b"), (.3, "#aab6bf"), (.44, "#eef3f6"), (.75, "#7b8791"), (1, "#323940")]),
    vert("stf", [(0, "#e8eef2"), (.5, "#a5b1ba"), (1, "#5d6872")]),
    cyl("wd", [(0, "#5a3416"), (.3, "#b9773d"), (.45, "#e0a76a"), (.78, "#9a5d2b"), (1, "#4a2a10")]),
    vert("wdf", [(0, "#e3aa6c"), (.5, "#b97a40"), (1, "#7a4a1f")]),
    vert("gnf", [(0, "#7fd08a"), (.5, "#3f9a52"), (1, "#20602f")]),
    vert("blf", [(0, "#8cc6f0"), (.5, "#3a7fc4"), (1, "#1d4a80")]),
    vert("crf", [(0, "#d9d6cf"), (.5, "#a9a59c"), (1, "#6f6c65")]),
    '<radialGradient id="fi" cx=".5" cy=".7" r=".6"><stop offset="0" stop-color="#fffbd0"/>'
    '<stop offset=".35" stop-color="#ffd03a"/><stop offset=".7" stop-color="#ff7a1a"/><stop offset="1" stop-color="#c2300e"/></radialGradient>',
    '<radialGradient id="glow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff3a0" stop-opacity=".95"/>'
    '<stop offset=".5" stop-color="#ffae3a" stop-opacity=".55"/><stop offset="1" stop-color="#ff7a1a" stop-opacity="0"/></radialGradient>',
    '<radialGradient id="steam" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#ffffff"/>'
    '<stop offset=".7" stop-color="#eef1f4"/><stop offset="1" stop-color="#b9c2cb"/></radialGradient>',
    '<filter id="sc" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur in="SourceAlpha" stdDeviation="2.4" result="b"/>'
    '<feSpecularLighting in="b" surfaceScale="3.5" specularConstant=".6" specularExponent="16" lighting-color="#ffffff" result="s">'
    '<feDistantLight azimuth="225" elevation="42"/></feSpecularLighting><feComposite in="s" in2="SourceAlpha" operator="in" result="s2"/>'
    '<feComposite in="SourceGraphic" in2="s2" operator="arithmetic" k1="0" k2="1" k3=".8" k4="0"/></filter>',
    '<filter id="sh" x="-20%" y="-20%" width="140%" height="140%">'
    '<feDropShadow dx="0" dy="4" stdDeviation="3.5" flood-color="#1a1208" flood-opacity=".5"/></filter>',
])

def svg(body):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{SIZE}" height="{SIZE}" viewBox="0 0 256 256">'
            f'<defs>{DEFS}</defs><style>.k :not(g){{filter:url(#sc)}}</style><g class="k" filter="url(#sh)" stroke="#3a2a17" stroke-width="2.6" stroke-linejoin="round" '
            f'stroke-linecap="round">{body}</g></svg>')

def puff(cx, cy, r):  # a cloud of steam
    return "".join(f'<circle cx="{cx+dx*r}" cy="{cy+dy*r}" r="{rr*r}" fill="url(#steam)" stroke="#8a96a2" stroke-width="2"/>'
                   for dx, dy, rr in [(-.7, .25, .65), (.75, .3, .6), (0, 0, .85), (.2, -.55, .55)])

def sparks(pts):
    return "".join(f'<path d="M{x},{y-s} L{x+s*.3},{y-s*.3} L{x+s},{y} L{x+s*.3},{y+s*.3} L{x},{y+s} L{x-s*.3},{y+s*.3} '
                   f'L{x-s},{y} L{x-s*.3},{y-s*.3} Z" fill="#ffd84a" stroke="#c2580e" stroke-width="1.4"/>' for x, y, s in pts)

def bolt(x, y, s=1):  # a lightning spark (electric methods)
    return (f'<path transform="translate({x},{y}) scale({s})" d="M8,-26 L-12,4 L0,4 L-6,28 L16,-6 L3,-6 L12,-26 Z" '
            f'fill="#ffe14a" stroke="#b5650c" stroke-width="2.2"/>')

def wheel(cx, cy, r, rim="url(#rd)", spokes=8):
    sp = "".join(f'<line x1="{cx}" y1="{cy}" x2="{cx + (r-6)*c:.1f}" y2="{cy + (r-6)*s:.1f}" stroke="#7a1210" stroke-width="3.2"/>'
                 for c, s in [(__import__("math").cos(a), __import__("math").sin(a))
                              for a in [i * 6.2832 / spokes for i in range(spokes)]])
    return (f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="#f2e6cc"/><circle cx="{cx}" cy="{cy}" r="{r}" fill="none" stroke="{rim}" '
            f'stroke-width="8"/><circle cx="{cx}" cy="{cy}" r="{r+4}" fill="none"/>{sp}'
            f'<circle cx="{cx}" cy="{cy}" r="{max(5, r*.22):.1f}" fill="url(#brf)"/>')

ICONS = {}

# Bessemer converter: tilted pear-shaped vessel on brass trunnions, blowing flame and sparks.
ICONS["steelworks.bessemer_converters"] = (
    '<g transform="translate(18,34) scale(.8)">'
    '<rect x="70" y="196" width="116" height="22" rx="5" fill="url(#brf)"/>'
    '<rect x="88" y="150" width="20" height="50" fill="url(#iv)"/><rect x="148" y="150" width="20" height="50" fill="url(#iv)"/>'
    '<g transform="rotate(38 128 140)">'
    '<path d="M92,206 Q70,206 70,178 L70,138 Q70,108 98,90 L106,64 L150,64 L158,90 Q186,108 186,138 L186,178 Q186,206 164,206 Z" fill="url(#iv)"/>'
    '<rect x="68" y="132" width="120" height="18" rx="4" fill="url(#br)"/>'
    '<rect x="100" y="56" width="56" height="14" rx="4" fill="url(#br)"/>'
    '<rect x="72" y="182" width="112" height="12" rx="4" fill="url(#br)"/>'
    '<path d="M108,56 Q102,30 120,14 Q118,34 132,26 Q128,40 146,30 Q152,46 148,56 Z" fill="url(#fi)" stroke="#b5420c"/>'
    '</g>'
    '<circle cx="128" cy="141" r="13" fill="url(#brf)"/><circle cx="128" cy="141" r="5" fill="#6e4f16" stroke="none"/>'
    '<circle cx="206" cy="60" r="44" fill="url(#glow)" stroke="none"/>'
    + sparks([(222, 38, 9), (236, 70, 7), (196, 26, 6), (240, 46, 5), (214, 92, 5)]) + '</g>'
)

# Timber and brick: a stack of red bricks, a timber beam behind, a mason's trowel.
def _bricks():
    out = ['<rect x="38" y="120" width="190" height="20" rx="4" transform="rotate(-8 133 130)" fill="url(#wdf)"/>',
           '<line x1="60" y1="128" x2="206" y2="108" stroke="#7a4a1f" stroke-width="1.6" fill="none"/>']
    rows = [(150, [40, 92, 144]), (174, [66, 118, 170]), (198, [40, 92, 144])]
    for y, xs in rows:
        for x in xs:
            out.append(f'<rect x="{x}" y="{y}" width="50" height="22" rx="3" fill="url(#rdf)"/>'
                       f'<rect x="{x+4}" y="{y+3}" width="42" height="4" rx="2" fill="#ff9a86" stroke="none" opacity=".55"/>')
    return "".join(out)

ICONS["construction.timber_and_brick"] = (
    _bricks() +
    '<path d="M150,118 L214,70 L236,92 L176,132 Z" fill="url(#stf)"/>'
    '<path d="M154,120 L212,78" stroke="#ffffff" stroke-width="2" opacity=".7" fill="none"/>'
    '<rect x="196" y="40" width="12" height="40" rx="3" transform="rotate(46 202 60)" fill="url(#br)"/>'
    '<rect x="206" y="14" width="16" height="44" rx="7" transform="rotate(46 214 36)" fill="url(#wd)"/>'
)

# Compound locomotive: big two-cylinder engine with large driving wheels, puffing steam.
ICONS["railway.compound_locomotives"] = (
    puff(70, 52, 30) +
    '<rect x="58" y="70" width="24" height="44" rx="3" fill="#3b3b40"/>'
    '<rect x="52" y="64" width="36" height="12" rx="4" fill="url(#brf)"/>'
    '<rect x="40" y="104" width="150" height="56" rx="26" fill="url(#ivf)"/>'
    '<rect x="78" y="104" width="10" height="56" fill="url(#br)"/><rect x="128" y="104" width="10" height="56" fill="url(#br)"/>'
    '<ellipse cx="114" cy="98" rx="14" ry="12" fill="url(#brf)"/>'
    '<rect x="176" y="80" width="56" height="92" rx="5" fill="url(#ivf)"/>'
    '<rect x="170" y="72" width="68" height="14" rx="5" fill="url(#rdf)"/>'
    '<rect x="188" y="94" width="32" height="28" rx="4" fill="#3a5f86"/>'
    '<rect x="26" y="158" width="214" height="16" rx="5" fill="url(#rdf)"/>'
    '<rect x="18" y="146" width="16" height="28" rx="4" fill="url(#brf)"/>'
    + wheel(48, 196, 18, spokes=6) + wheel(108, 186, 32) + wheel(184, 186, 32) +
    '<rect x="100" y="180" width="94" height="10" rx="5" fill="url(#stf)"/>'
)

def box(x, y, w, h, d, top="url(#ivf)", front="url(#ivf)", side="url(#iv)"):  # a block seen from slightly above-right
    return (f'<path d="M{x},{y} L{x+d},{y-d*.6} L{x+w+d},{y-d*.6} L{x+w},{y} Z" fill="{top}"/>'
            f'<path d="M{x+w},{y} L{x+w+d},{y-d*.6} L{x+w+d},{y+h-d*.6} L{x+w},{y+h} Z" fill="{side}"/>'
            f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{front}"/>')

def gear(cx, cy, r, fill="url(#brf)", teeth=10):
    import math
    pts = []
    for i in range(teeth * 2):
        a = i * math.pi / teeth
        rr = r if i % 2 == 0 else r * .8
        for da in (-.13, .13):
            pts.append(f"{cx + rr*math.cos(a+da):.1f},{cy + rr*math.sin(a+da):.1f}")
    return (f'<polygon points="{" ".join(pts)}" fill="{fill}"/>'
            f'<circle cx="{cx}" cy="{cy}" r="{r*.32:.1f}" fill="#f4ead2"/>')

def can(x, y, w=30, h=36):
    return (f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="3" fill="url(#st)"/>'
            f'<rect x="{x}" y="{y+9}" width="{w}" height="{h-18}" fill="url(#rd)"/>'
            f'<ellipse cx="{x+w/2}" cy="{y}" rx="{w/2}" ry="4" fill="url(#stf)"/>')

def rivets(x1, y, x2, step=12, r=2.2):
    return "".join(f'<circle cx="{x}" cy="{y}" r="{r}" fill="#f6d77a" stroke="#6e4f16" stroke-width="1"/>' for x in range(int(x1), int(x2)+1, step))

# Jigger machine: a potter's wheel head carrying a white plate, a brass profile arm pressed on it.
ICONS["pottery.jigger_machines"] = (
    '<rect x="108" y="150" width="40" height="56" fill="url(#iv)"/>'
    + box(60, 204, 136, 18, 0, front="url(#brf)") +
    '<ellipse cx="128" cy="150" rx="74" ry="18" fill="url(#brf)"/>'
    '<ellipse cx="128" cy="130" rx="66" ry="24" fill="#fbf7ee"/>'
    '<ellipse cx="128" cy="126" rx="40" ry="13" fill="#e9e1cf"/>'
    '<path d="M74,130 Q128,150 182,130" fill="none" stroke="#3d72b8" stroke-width="4"/>'
    '<rect x="186" y="40" width="16" height="96" rx="5" fill="url(#br)"/>'
    '<path d="M194,52 L140,70 L136,98 L150,100 L156,80 L198,68 Z" fill="url(#stf)"/>'
    '<circle cx="194" cy="46" r="10" fill="url(#rdf)"/>'
)

# Steam mash house: a copper mash tun with a stirring paddle and a steam pipe.
ICONS["brewery.steam_mash_house"] = (
    puff(200, 46, 26) +
    '<path d="M150,112 L150,74 Q150,60 166,60 L196,60" fill="none" stroke="url(#st)" stroke-width="12"/>'
    '<path d="M150,112 L150,74 Q150,60 166,60 L196,60" fill="none" stroke="#3a2a17" stroke-width="1.5"/>'
    '<rect x="170" y="20" width="12" height="110" rx="5" transform="rotate(24 176 75)" fill="url(#wd)"/>'
    '<path d="M44,110 L212,110 L200,206 Q128,224 56,206 Z" fill="url(#br)"/>'
    '<ellipse cx="128" cy="110" rx="84" ry="18" fill="#a86a1e"/>'
    '<ellipse cx="128" cy="112" rx="72" ry="12" fill="#e8c27a"/>'
    '<rect x="48" y="138" width="160" height="12" rx="4" fill="url(#rd)"/>'
    '<rect x="54" y="176" width="148" height="12" rx="4" fill="url(#rd)"/>'
    + rivets(64, 144, 196, 22) +
    '<rect x="70" y="206" width="16" height="24" rx="3" fill="url(#iv)"/><rect x="170" y="206" width="16" height="24" rx="3" fill="url(#iv)"/>'
)

# Retort lines: a steel pressure retort with a gauge, tin cans lined up in front.
ICONS["cannery.retort_lines"] = (
    '<rect x="70" y="40" width="116" height="140" rx="22" fill="url(#st)"/>'
    '<ellipse cx="128" cy="44" rx="58" ry="16" fill="url(#stf)"/>'
    '<rect x="66" y="74" width="124" height="12" rx="4" fill="url(#br)"/><rect x="66" y="140" width="124" height="12" rx="4" fill="url(#br)"/>'
    '<circle cx="128" cy="113" r="20" fill="#fbf6ea"/><circle cx="128" cy="113" r="20" fill="none" stroke="url(#br)" stroke-width="6"/>'
    '<line x1="128" y1="113" x2="140" y2="102" stroke="#c0261c" stroke-width="3.5"/>'
    '<path d="M128,28 L128,14 L152,14" fill="none" stroke="url(#br)" stroke-width="8"/>'
    + can(34, 184) + can(70, 184) + can(106, 184) + can(142, 184) + can(178, 184)
)

# Open-hearth furnace: a long arched furnace with glowing doors, a steel ingot in front.
ICONS["steelworks.open_hearth_furnaces"] = (
    '<rect x="170" y="24" width="24" height="70" fill="url(#iv)"/><rect x="166" y="20" width="32" height="10" rx="3" fill="url(#br)"/>'
    '<path d="M30,180 L30,110 Q128,62 226,110 L226,180 Z" fill="url(#ivf)"/>'
    '<path d="M30,110 Q128,62 226,110" fill="none" stroke="url(#br)" stroke-width="10"/>'
    + "".join(f'<path d="M{x},170 L{x},140 Q{x+19},118 {x+38},140 L{x+38},170 Z" fill="url(#fi)" stroke="#8a3a10"/>'
              f'<rect x="{x-3}" y="170" width="44" height="8" rx="2" fill="url(#br)"/>' for x in (46, 109, 172)) +
    '<rect x="24" y="178" width="208" height="14" rx="4" fill="url(#brf)"/>'
    '<path d="M76,214 L92,198 L176,198 L160,214 Z" fill="url(#stf)"/>'
    '<path d="M160,214 L176,198 L176,226 L160,240 Z" fill="#5d6872"/>'
    '<rect x="76" y="214" width="84" height="26" fill="url(#st)"/>'
)

# Machine tool shop: a metal lathe turning a steel shaft, a spanner in front.
ICONS["toolworks.machine_tool_shop"] = (
    box(24, 150, 200, 22, 10, front="url(#ivf)", top="url(#ivf)") +
    '<rect x="40" y="172" width="22" height="46" fill="url(#iv)"/><rect x="186" y="172" width="22" height="46" fill="url(#iv)"/>'
    + box(30, 82, 56, 68, 10, front="url(#rdf)", top="#f0604c", side="url(#rd)") +
    '<rect x="86" y="100" width="16" height="36" rx="3" fill="url(#br)"/>'
    '<rect x="102" y="110" width="96" height="16" rx="3" fill="url(#st)"/>'
    + box(198, 96, 26, 54, 8, front="url(#ivf)") +
    '<path d="M146,148 L146,130 L156,126 L160,148 Z" fill="url(#brf)"/>'
    + sparks([(152, 122, 6), (138, 100, 5)]) +
    '<g transform="rotate(-28 128 214)"><rect x="70" y="206" width="120" height="16" rx="8" fill="url(#stf)"/>'
    '<path d="M190,214 m-20,0 a22,22 0 1 0 44,0 a22,22 0 1 0 -44,0 Z M196,206 L222,206 L222,222 L196,222 Z" fill="url(#stf)" fill-rule="evenodd"/></g>'
)

# Electric machine shop: an electric motor driving a gear, a lightning spark.
ICONS["machineworks.electric_machine_shop"] = (
    gear(178, 158, 52, teeth=11) +
    '<rect x="34" y="112" width="110" height="82" rx="14" fill="url(#ivf)"/>'
    + "".join(f'<rect x="{x}" y="108" width="10" height="90" rx="4" fill="url(#br)"/>' for x in (52, 74, 96, 118)) +
    '<ellipse cx="34" cy="153" rx="12" ry="41" fill="url(#iv)"/>'
    '<rect x="144" y="146" width="36" height="14" rx="4" fill="url(#st)"/>'
    '<rect x="40" y="194" width="98" height="14" rx="4" fill="url(#brf)"/>'
    + bolt(88, 60, 1.5)
)

# Electrolytic works: a glass cell with two electrodes, bubbles and a spark.
ICONS["chemworks.electrolytic_works"] = (
    '<rect x="50" y="98" width="156" height="118" rx="10" fill="#cfe8f5" opacity=".55"/>'
    '<rect x="54" y="130" width="148" height="82" rx="6" fill="url(#blf)" opacity=".9"/>'
    '<rect x="50" y="98" width="156" height="118" rx="10" fill="none"/>'
    '<rect x="88" y="60" width="16" height="132" rx="3" fill="url(#br)"/><rect x="152" y="60" width="16" height="132" rx="3" fill="url(#st)"/>'
    '<path d="M96,60 L96,40 L160,40 L160,60" fill="none" stroke="url(#rd)" stroke-width="7"/>'
    + "".join(f'<circle cx="{x}" cy="{y}" r="{r}" fill="#ffffff" stroke="#3a7fc4" stroke-width="1.5"/>'
              for x, y, r in [(114, 180, 5), (118, 160, 4), (112, 142, 3.5), (142, 172, 5), (138, 150, 4)]) +
    bolt(128, 30, 1)
)

# Compound steam sets: two linked steam cylinders driving a big flywheel.
ICONS["powerstation.compound_steam_sets"] = (
    wheel(178, 132, 62, spokes=8) +
    box(22, 92, 46, 70, 8) + box(78, 100, 40, 62, 8) +
    '<rect x="22" y="104" width="46" height="10" fill="url(#br)"/><rect x="78" y="112" width="40" height="10" fill="url(#br)"/>'
    '<rect x="118" y="124" width="62" height="12" rx="4" fill="url(#st)"/>'
    '<rect x="16" y="162" width="114" height="16" rx="4" fill="url(#brf)"/>'
    + puff(52, 56, 22)
)

# Standard-parts line: identical brass gears riding a conveyor belt.
ICONS["motorworks.standard_parts_line"] = (
    '<rect x="20" y="160" width="216" height="26" rx="13" fill="#3e3a36"/>'
    + "".join(f'<circle cx="{x}" cy="173" r="9" fill="url(#stf)"/>' for x in (36, 82, 128, 174, 220)) +
    '<rect x="44" y="186" width="14" height="34" fill="url(#iv)"/><rect x="198" y="186" width="14" height="34" fill="url(#iv)"/>'
    + gear(58, 126, 32) + gear(128, 126, 32) + gear(198, 126, 32) +
    '<path d="M100,62 L156,62 L156,50 L180,74 L156,98 L156,86 L100,86 Z" fill="url(#rdf)"/>'
)

# Steel hulls: a riveted steel hull on a slipway of timber.
ICONS["shipyard.steel_hulls"] = (
    '<path d="M20,214 L236,170" stroke="url(#wd)" stroke-width="12" fill="none"/>'
    + "".join(f'<rect x="{x}" y="{y}" width="12" height="40" fill="url(#wd)"/>' for x, y in [(60, 176), (120, 164), (180, 152)]) +
    '<path d="M24,96 L232,96 L214,146 Q200,170 160,170 L72,170 Q40,170 32,140 Z" fill="url(#stf)"/>'
    '<path d="M38,150 L222,124 L214,146 Q200,170 160,170 L72,170 Q44,170 38,150 Z" fill="url(#rdf)"/>'
    '<rect x="18" y="86" width="220" height="12" rx="3" fill="url(#brf)"/>'
    + rivets(40, 112, 216, 16) + rivets(44, 130, 212, 16) +
    '<rect x="106" y="40" width="26" height="48" rx="3" fill="url(#ivf)"/><rect x="104" y="34" width="30" height="10" rx="3" fill="url(#rdf)"/>'
)

# Steam crane: a dockside crane lifting a crate, puffing steam.
ICONS["port.steam_cranes"] = (
    puff(70, 50, 22) +
    '<path d="M92,118 L214,40" stroke="url(#br)" stroke-width="14" fill="none"/>'
    '<path d="M92,118 L214,40" stroke="#3a2a17" stroke-width="1.5" fill="none"/>'
    '<line x1="210" y1="44" x2="210" y2="146" stroke="#3a3a3a" stroke-width="3"/>'
    '<path d="M204,146 Q210,158 216,146" fill="none" stroke="url(#st)" stroke-width="5"/>'
    + box(178, 158, 56, 46, 10, front="url(#wdf)", top="#e3aa6c", side="url(#wd)") +
    '<line x1="178" y1="158" x2="234" y2="204" stroke="#7a4a1f" stroke-width="3"/>'
    + box(36, 108, 84, 62, 12) +
    '<rect x="62" y="68" width="16" height="42" fill="#3b3b40"/><rect x="58" y="64" width="24" height="10" rx="3" fill="url(#brf)"/>'
    '<rect x="50" y="122" width="24" height="22" rx="3" fill="#3a5f86"/>'
    '<rect x="26" y="170" width="112" height="16" rx="4" fill="url(#rdf)"/>'
    + wheel(48, 200, 14, spokes=6) + wheel(114, 200, 14, spokes=6)
)

# Co-operative stores: the co-operative beehive on a shop counter with a balance scale.
ICONS["shops.co_operative_stores"] = (
    box(28, 172, 200, 46, 10, front="url(#wdf)", top="#e3aa6c", side="url(#wd)") +
    '<rect x="40" y="186" width="176" height="6" fill="#7a4a1f" stroke="none"/>'
    '<path d="M70,170 Q70,70 128,62 Q186,70 186,170 Z" fill="url(#brf)"/>'
    + "".join(f'<path d="M{128-w},{y} Q128,{y-10} {128+w},{y}" fill="none" stroke="#8a6218" stroke-width="3"/>'
              for w, y in [(57, 150), (54, 128), (46, 106), (32, 86)]) +
    '<path d="M112,170 L112,150 Q128,134 144,150 L144,170 Z" fill="#4a2a10"/>'
    + "".join(f'<g transform="translate({x},{y})"><ellipse cx="0" cy="0" rx="8" ry="6" fill="#ffd23a"/>'
              f'<line x1="-3" y1="-6" x2="-3" y2="6" stroke="#2b2b2e" stroke-width="2"/><line x1="2" y1="-6" x2="2" y2="6" stroke="#2b2b2e" stroke-width="2"/>'
              f'<ellipse cx="0" cy="-8" rx="6" ry="4" fill="#ffffff" opacity=".8" stroke-width="1"/></g>' for x, y in [(206, 92), (46, 112), (196, 138)])
)

# Iron framing: a cast-iron column carrying a riveted iron beam.
ICONS["construction.iron_framing"] = (
    '<rect x="22" y="56" width="212" height="30" rx="3" fill="url(#stf)"/>'
    '<rect x="22" y="50" width="212" height="10" rx="2" fill="url(#st)"/><rect x="22" y="84" width="212" height="10" rx="2" fill="url(#st)"/>'
    + rivets(34, 71, 226, 16, 2.6) +
    '<rect x="104" y="94" width="48" height="12" rx="3" fill="url(#brf)"/>'
    '<path d="M110,106 L146,106 L140,118 L116,118 Z" fill="url(#br)"/>'
    '<rect x="114" y="118" width="28" height="88" fill="url(#st)"/>'
    + "".join(f'<line x1="{x}" y1="122" x2="{x}" y2="202" stroke="#5d6872" stroke-width="2"/>' for x in (122, 134)) +
    '<path d="M108,206 L148,206 L158,222 L98,222 Z" fill="url(#br)"/>'
    '<rect x="88" y="222" width="80" height="12" rx="3" fill="url(#brf)"/>'
)

# Steel frame: the girder skeleton of a tall building.
ICONS["construction.steel_frame"] = (
    "".join(f'<rect x="{x}" y="34" width="14" height="196" fill="url(#st)"/>' for x in (46, 121, 196)) +
    "".join(f'<rect x="38" y="{y}" width="180" height="12" fill="url(#stf)"/>' + rivets(52, y + 6, 208, 15, 2)
            for y in (40, 92, 144, 196)) +
    "".join(f'<line x1="{a}" y1="{b}" x2="{c}" y2="{d}" stroke="#7b8791" stroke-width="5"/>'
            for a, b, c, d in [(60, 52, 121, 92), (135, 104, 196, 144), (60, 156, 121, 196)]) +
    '<rect x="30" y="226" width="196" height="12" rx="3" fill="url(#brf)"/>'
    '<path d="M150,18 L224,18 L224,26 L150,26 Z" fill="url(#rdf)"/>'
    '<line x1="220" y1="26" x2="220" y2="56" stroke="#3a3a3a" stroke-width="2.5"/>'
    '<rect x="208" y="56" width="26" height="8" fill="url(#stf)"/>'
)

# Reinforced concrete: a grey concrete block with steel bars sticking out.
ICONS["construction.reinforced_concrete"] = (
    "".join(f'<path d="M{x},{y} L{x},{y-70} Q{x},{y-84} {x+12},{y-84}" fill="none" stroke="#a24e1e" stroke-width="7"/>'
            f'<path d="M{x},{y} L{x},{y-70} Q{x},{y-84} {x+12},{y-84}" fill="none" stroke="#e08a4c" stroke-width="2.5"/>'
            for x, y in [(68, 140), (108, 128), (148, 140), (188, 128)]) +
    box(30, 128, 160, 96, 36, top="#e4e1da", front="url(#crf)", side="#8d8a82") +
    "".join(f'<circle cx="{x}" cy="{y}" r="2.5" fill="#6f6c65" stroke="none"/>' for x, y in
            [(56, 160), (92, 190), (140, 170), (166, 204), (74, 210), (118, 150)]) +
    '<path d="M196,210 L228,196 L236,212 Z" fill="url(#brf)"/>'
)

def render(t, force=False):
    dest = os.path.join(MASTERS, f"pm-{t}.png")
    if os.path.exists(dest) and not force:
        return "exists"
    with tempfile.TemporaryDirectory() as d:
        src = os.path.join(d, "i.svg")
        open(src, "w", encoding="utf-8").write(svg(ICONS[t]))
        out = os.path.join(d, "i.png")
        subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", f"--window-size={SIZE},{SIZE}",
                        "--default-background-color=00000000", f"--screenshot={out}", "file:///" + src.replace("\\", "/")],
                       capture_output=True, timeout=120)
        from PIL import Image
        Image.open(out).convert("RGBA").save(dest)
    return "ok"

if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    for t in args or list(ICONS):
        print(t, render(t, "--force" in sys.argv), flush=True)
