"""Paint the remaining icons with Codex image generation, in the style of each family's existing paintings.
Families: ui (small interface icons, ui-ic-<id>, category uiic at 32/64 px; nav, the rail and dock buttons ui-nav-<screen>, replacing the vector drawings, line drawings and glyphs),
ig (interest-group emblems), pf (profession figures). Each family reuses the prompt that painted its existing
members (masters manifest) and attaches a sheet of eight of them as the style reference.
Usage: python tools/art/gen_icons.py [family:id ...]   (no args = every icon without a master yet)
       python tools/art/gen_icons.py --manifest      (add masters-manifest entries; then run make_web.py)
"""
import concurrent.futures as cf, glob, json, os, re, shutil, subprocess, sys

MASTERS = r"C:/Users/virtu.RAYMONDPC/OneDrive/Desktop/Kingdom Simulator/assets/masters"
GEN = os.path.expanduser("~/.codex/generated_images")
CODEX = r"C:/Users/virtu.RAYMONDPC/AppData/Roaming/npm/codex.cmd"
TMP = os.environ.get("TEMP", ".")

HEAD = ("Use your image generation tool to make ONE game icon at the highest quality it supports, with a TRANSPARENT background. "
        "Do not write any files; just generate it. This is original artwork for an original game (not based on any existing game). ")

# family -> (prefix, masters folder / category, reference member names, style text that ends just before the subject)
FAM = {
    "ui": ("ui-ic-", "uiic", ["ui-treasury", "ui-food", "ui-literacy", "ui-research", "ui-rail-laws", "ui-rail-trade", "ui-rail-map", "ui-unrest"],
           "a painted interface icon for an original 19th-century grand-strategy game, in the manner of a richly rendered painted resource "
           "icon: ONE small object rendered like a miniature oil illustration, semi-realistic, with warm soft light from the upper left, "
           "gentle form shading, small crisp highlights and a faint darker edge so it reads on a dark blue interface, VIBRANT saturated "
           "Victorian-era pigments (Prussian blue, emerald, crimson lake, mauveine, chrome yellow, vermilion, turquoise, viridian), rich and "
           "jewel-like, never muted, sepia or grimy, with brass only as trim; slight three-quarter "
           "view, the object large and centred filling about 85% of the frame, a bold simple silhouette readable at 16 pixels, on a FULLY "
           "TRANSPARENT background, square, no text, no letters, no numbers (except a symbol the object names as the only one allowed), no "
           "border, no frame, no plate or disc behind it, no drop shadow on the ground. Match the attached sheet of icons in rendering, "
           "lighting and detail only, NOT in colour, and paint only the new object. Object: "),
    "nav": None,   # filled below: the ui style, for the rail and dock buttons (ui-nav-<screen>, 48/96 px with the top-bar icons)
    "ig": ("ig-", "emblems", ["ig-ind", "ig-land", "ig-work", "ig-exchange", "ig-grange", "ig-leagues", "ig-millmasters", "ig-squires"],
           "a painted circular emblem medallion for an original 19th-century strategy game, oil-painting style, brass rim, centred, on a "
           "FULLY TRANSPARENT background, square, no text, no letters. Match the attached sheet of medallions in rim, rendering and "
           "lighting, but paint only the new subject. Subject: "),
    "pf": ("pf-", "professions", ["pf-bookkeepers", "pf-cottagers", "pf-farmhands", "pf-gentry", "pf-hands", "pf-mechanics", "pf-merchants", "pf-servants"],
           "a painted figure icon for an original 19th-century economic strategy game: one person shown half-length, rich oil-painting "
           "brushwork with soft warm rim light from the upper left, muted earthy period palette with one clear accent colour, the figure "
           "centred and filling the frame, readable as a silhouette at 48 pixels, holding a characteristic tool of the trade, on a FULLY "
           "TRANSPARENT background, square, no text, no letters, no border, no frame. Match the attached sheet of figures in rendering and "
           "lighting, but paint only the new person. Person: "),
}

# Rail and dock buttons follow Victoria 3's own rail and dock buttons (reference: crops of them from Raymond's screenshots);
# the game draws the slate enamel disc and brass rim, so the painting is the object alone, each in its own vibrant colour.
FAM["nav"] = ("ui-nav-", "uiicons", [],
              "a navigation button symbol for an original 19th-century grand-strategy game. STYLE: match the attached reference of "
              "Victoria 3's left-rail and dock buttons exactly in look: ONE small painted object, softly modelled like a miniature "
              "gouache illustration, matte surfaces, gentle light from the upper left, clean simple shapes, a bold readable silhouette "
              "at 24 pixels, slight three-quarter or front view, centred and filling about 80% of the frame. Paint ONLY the object: no "
              "disc, no circle, no rim, no button, no plate behind it, on a FULLY TRANSPARENT background, square, no text, no letters, "
              "no numbers. COLOUR: VIBRANT Victorian-era pigments, clear and jewel-like rather than muted; the object carries its own "
              "signature colour, so every button differs from its neighbours. Object: ")
NAV_REF = [r"C:/Users/virtu.RAYMONDPC/OneDrive/Desktop/Kingdom Simulator/design/v3-reference/crops/rail.png",
           r"C:/Users/virtu.RAYMONDPC/OneDrive/Desktop/Kingdom Simulator/design/v3-reference/crops/dock.png"]
REF_FOLDER = {"ui": "uiicons"}   # the ui family's reference paintings live with the top-bar icons

S = {"ui": {
 "alert": "a polished brass hand bell, ringing",
 "bandage": "a rolled white linen bandage beside a small brown glass medicine bottle",
 "bank": "a small stone bank building front with four columns and a pediment",
 "barred-gate": "a closed wrought-iron gate with a heavy wooden bar across it",
 "basket": "a wicker shopping basket holding a bread loaf, apples and a bottle",
 "book": "an open leather-bound book with cream pages",
 "broken-bank": "a stone bank front with columns, cracked down the middle and one column fallen",
 "bulb": "a glowing early incandescent light bulb with a brass base",
 "calendar": "a block calendar of blank cream pages on a brass stand, one page curling",
 "canal": "a stone canal lock with wooden lock gates and a narrowboat on blue water",
 "capitol": "a white domed government capitol building with columns",
 "cards": "a fan of three blank cream playing cards with gilt edges",
 "check": "a bold green enamel tick mark with a brass edge (the tick is the only symbol allowed)",
 "coin": "a short stack of gold coins with one coin standing upright in front",
 "cracked-coin": "a gold coin split by a jagged crack into two pieces",
 "crane": "a wooden construction crane lifting a stone block on a rope",
 "crate": "a sturdy wooden cargo crate with iron corners",
 "cross": "a bold red enamel X cross with a brass edge (the cross is the only symbol allowed)",
 "crossed-export": "a wooden cargo crate with a thick red diagonal bar across it",
 "crown": "a gold royal crown with red velvet and small jewels",
 "demand": "an open hand holding silver coins out toward a basket of goods",
 "factory": "a red-brick factory with tall chimneys and grey smoke",
 "flag": "a plain crimson pennant flag on a wooden pole with a brass finial, no symbols on it",
 "flame": "a bright orange-yellow fire flame",
 "gauge": "a round brass pressure gauge with a black needle and a cream dial without numbers",
 "gear-run": "a polished brass cogwheel turning, with a soft green glow and motion streaks",
 "globe": "a terrestrial globe of invented continents on a brass stand",
 "gold": "three gleaming gold bullion bars stacked",
 "hard-hat": "a brown leather miner's helmet with a small brass lamp on the front",
 "info": "a round blue enamel medallion with a brass rim showing a lowercase i (the only letter allowed)",
 "laurel": "a golden laurel wreath tied with a red ribbon",
 "life-ring": "a red-and-white cork life ring with a coiled rope",
 "lid": "a black cast-iron pot with its heavy lid clamped down",
 "lock": "a heavy brass padlock, closed",
 "migration": "a battered leather travelling suitcase with a bundle on a stick leaning on it",
 "moon": "a pale silver crescent moon",
 "newspaper": "a folded newspaper with grey columns of unreadable print and a small engraving",
 "padlocked-crate": "a wooden crate wrapped in an iron chain with a padlock",
 "pallet": "a wooden pallet stacked with grain sacks and a crate",
 "people": "three small 19th-century figures side by side: a worker in a cap, a woman in a shawl and a man in a top hat",
 "pin": "a brass map pin with a round red glass head, stuck at an angle",
 "plot": "a small family vegetable plot with green sprouting rows and a spade standing in the soil",
 "rail": "a short section of railway track on wooden sleepers in three-quarter view",
 "river": "a winding blue river between green banks with a small sailing barge",
 "road": "a cobbled road curving into the distance with a stone milestone",
 "scales": "polished brass balance scales, level",
 "scroll": "a rolled parchment scroll with a red wax seal and ribbon",
 "shield": "a heater-shaped steel shield with a brass rim, plain face",
 "ship": "a merchant sailing ship with cream sails on a little crest of sea",
 "shovel-rail": "a steel shovel crossed with an iron railway spike and a short length of rail",
 "signpost": "a wooden crossroads signpost with blank pointing arms",
 "sun": "a bright golden sun with soft rays",
 "supply": "a neat stack of wooden crates and burlap sacks",
 "tax": "an iron strongbox, lid open, full of coins, with a stamped paper receipt",
 "terrain": "green hills rising to grey snow-capped mountains",
 "timer": "a brass and wood hourglass with sand running",
 "trend": "a parchment chart with a line rising and a red arrow pointing up at the end",
 "wagon": "a wooden goods wagon with spoked wheels loaded with sacks",
 "warning": "a yellow triangular enamel warning sign with a black exclamation mark (the only symbol allowed)",
 "wheat": "a tied sheaf of golden wheat",
 "worker": "a factory worker in a flat cap and leather apron holding a hammer, half-length",
 "wrench": "a steel spanner wrench",
 "back": "a brass arrow pointing left",
 "close": "a brass X made of two crossed rods with round ends (the X is the only symbol allowed)",
 "down-arrow": "a red enamel arrow pointing straight down with a brass edge",
 "up-arrow": "a green enamel arrow pointing straight up with a brass edge",
 "push-arrow": "a curved brass arrow sweeping forward to the right",
 "g-raw": "a heap of raw materials: rough iron ore, a log and a lump of coal",
 "gdp": "a small brick factory standing beside a tall stack of gold coins",
 "gear-idle": "a dull grey cogwheel lying still with a cobweb across it",
 "gear-short": "a brass cogwheel with one tooth broken off and a red glow at the break",
 "grid": "four small square brass tiles arranged in a two-by-two grid",
 "help": "a round brass medallion with a raised question mark (the only symbol allowed)",
 "ig": "three hats side by side: a worker's flat cap, a farmer's straw hat and a gentleman's top hat",
 "level": "three ascending brass bars like steps, the tallest on the right",
 "menu": "three horizontal brass bars stacked",
 "pause": "two upright brass bars side by side",
 "play": "a brass triangle pointing right",
 "step": "a brass triangle pointing right followed by an upright brass bar",
 "search": "a brass magnifying glass with a polished lens",
 "why": "a brass magnifying glass held over an open ledger",
 "hire": "two hands in a firm handshake, one in a worker's sleeve, one in a frock-coat cuff",
 "layoff": "a worker's flat cap and a lunch tin left on a closed factory gate step",
 "margin": "a gold coin stack beside a smaller stack of copper coins on an open ledger",
 "reserve": "a glazed earthenware jar filled to the brim with gold coins",
 "hurdle": "a white wooden steeplechase hurdle with a gold coin balanced on top",
 "bg-development": "a civic clock tower of stone with a round clock face without numbers",
 "bg-rural": "a windmill beside a small farmhouse",
 "bg-urban": "a cluster of tall town houses with many lit windows",
 "own-foreign": "a globe behind a large coin bearing a pound sign (the only symbol allowed)",
 "own-private": "an open hand holding up a single coin",
 "own-state": "a flag on a pole with a small gold crown finial, no symbols on the cloth",
 "st-losing": "a coin with a red arrow pointing down beside it",
 "st-mothballed": "a cogwheel locked with a padlock",
 "st-running": "a cogwheel with a green tick mark (the only symbol allowed)",
 "st-short-inputs": "an empty open wooden crate",
 "st-short-staff": "a worker's flat cap hanging on an empty wooden chair",
 "filter-all": "three enamel tokens fanned out: a circle, a square and a diamond",
 "title": "a thick leather ledger book with brass corners and a ribbon bookmark, closed",
}, "nav": {
 "map": "a partly unfolded map with a small compass rose on it (meaning: the map)",
 "state": "a town hall with a central clock tower (meaning: one state and its towns)",
 "building": "a factory with a sawtooth roof and one tall smoking chimney (meaning: buildings)",
 "market": "a market stall with a striped awning over stacked crates (meaning: the market)",
 "trade": "balance scales with a crate on one pan and a coin on the other (meaning: trade)",
 "freight": "a horse-drawn covered freight wagon seen from the side (meaning: freight and transport)",
 "overseas": "a three-masted sailing ship on a small wave (meaning: overseas markets)",
 "money": "a stack of coins beside a closed ledger book (meaning: the budget)",
 "workforce": "a hammer crossed with a spade (meaning: workers and jobs)",
 "population": "three head-and-shoulder busts of people side by side, the middle one in front (meaning: population)",
 "radicals": "a raised clenched fist holding a burning torch (meaning: radicals and unrest)",
 "laws": "a judge's gavel lying across a rolled law scroll (meaning: laws and politics)",
 "diplomacy": "two hands clasped in a handshake (meaning: diplomacy)",
 "techtree": "a light bulb with a small gear wheel at its base (meaning: technology)",
 "verdict": "a laurel wreath tied with a ribbon (meaning: the final verdict and rank)",
 "paths": "a signpost with two arms pointing different ways (meaning: national paths)",
 "why": "a magnifying glass (meaning: why things happen)",
 "log": "an open ledger book with a quill pen resting on it (meaning: the log of decisions)",
 "gazette": "a folded newspaper (meaning: the gazette)",
 "saves": "a closed iron-bound strongbox chest (meaning: saved games)",
 "setup": "a pair of drafting compasses opened over a small sheet (meaning: a new game)",
 "settings": "a gear wheel with a small wrench across it (meaning: settings)",
}, "ig": {
 "petty_bourgeoisie": "a striped shop awning over a small shop front with a brass shop bell (petite bourgeoisie)",
 "armed_forces": "two crossed cavalry sabres over an officer's shako with a plume (armed forces)",
 "devout": "a stone church steeple with a bell above an open hymn book (devout)",
}, "pf": {
 "farmers": "a market farmer in a straw hat and linen smock carrying a sack of grain on one shoulder and a pitchfork",
 "bureaucrats": "a civil servant in a dark frock coat and high collar holding a folder of papers and a brass rubber stamp",
}}

# Each small icon's signature colour (a Victorian pigment), so icons side by side never blur into one brass tone.
COLOUR = {
 "alert": "scarlet", "bandage": "rose madder pink", "bank": "Prussian blue", "barred-gate": "viridian green", "basket": "chrome orange",
 "book": "crimson", "broken-bank": "mauveine purple", "bulb": "chrome yellow", "calendar": "cobalt blue", "canal": "turquoise",
 "capitol": "verdigris green", "cards": "magenta", "check": "emerald green", "coin": "rich gold", "cracked-coin": "vermilion",
 "crane": "burnt orange", "crate": "Prussian blue", "cross": "crimson", "crossed-export": "turquoise", "crown": "mauveine purple",
 "demand": "rose madder pink", "factory": "vermilion", "flag": "scarlet", "flame": "chrome orange", "gauge": "emerald green",
 "gear-run": "malachite green", "globe": "ultramarine", "gold": "chrome yellow", "hard-hat": "chrome orange", "info": "cobalt blue",
 "laurel": "emerald green", "lid": "viridian green", "life-ring": "scarlet", "lock": "cobalt blue", "migration": "turquoise",
 "moon": "lavender mauve", "newspaper": "magenta", "padlocked-crate": "crimson", "pallet": "teal", "people": "magenta",
 "pin": "ruby red", "plot": "emerald green", "rail": "Prussian blue", "river": "turquoise", "road": "chrome orange",
 "scales": "cobalt blue", "scroll": "vermilion", "shield": "Prussian blue", "ship": "ultramarine", "shovel-rail": "viridian green",
 "signpost": "malachite green", "sun": "chrome yellow", "supply": "burnt orange", "tax": "emerald green", "terrain": "emerald green",
 "timer": "crimson", "trend": "emerald green", "wagon": "vermilion", "warning": "chrome yellow", "wheat": "golden yellow",
 "worker": "cobalt blue", "wrench": "teal", "back": "cobalt blue", "close": "crimson", "down-arrow": "scarlet",
 "up-arrow": "emerald green", "push-arrow": "turquoise", "g-raw": "rust orange", "gdp": "magenta", "gear-idle": "slate lavender",
 "gear-short": "vermilion", "grid": "ultramarine", "help": "mauveine purple", "ig": "magenta", "level": "emerald green",
 "menu": "Prussian blue", "pause": "cobalt blue", "play": "emerald green", "step": "teal", "search": "turquoise",
 "why": "mauveine purple", "hire": "rose madder pink", "layoff": "slate grey with scarlet", "margin": "emerald green",
 "bg-development": "teal", "bg-rural": "emerald green", "bg-urban": "vermilion", "own-foreign": "ultramarine",
 "own-private": "chrome orange", "own-state": "mauveine purple", "st-losing": "scarlet", "st-mothballed": "slate lavender",
 "st-running": "emerald green", "st-short-inputs": "burnt orange", "st-short-staff": "cobalt blue",
 "filter-all": "three colours, one per token: crimson, emerald and cobalt",
 "reserve": "viridian green",
 "nav:map": "ultramarine", "nav:state": "teal", "nav:building": "vermilion", "nav:market": "chrome yellow",
 "nav:trade": "turquoise", "nav:freight": "burnt orange", "nav:overseas": "ultramarine", "nav:money": "emerald green",
 "nav:workforce": "chrome orange", "nav:population": "magenta", "nav:radicals": "scarlet", "nav:laws": "mauveine purple",
 "nav:diplomacy": "cerulean blue", "nav:techtree": "chrome yellow", "nav:verdict": "malachite green", "nav:paths": "viridian green",
 "nav:why": "indigo", "nav:log": "ruby red", "nav:gazette": "turquoise", "nav:saves": "amber",
 "nav:setup": "cobalt blue", "nav:settings": "slate violet",
 "hurdle": "scarlet", "title": "crimson",
}


def ref_path(fam):
    return os.path.join(TMP, f"iconref-{fam}.png")


def make_ref(fam):
    from PIL import Image
    if fam == "nav":   # the rail crop beside the dock crop on one sheet
        rail, dock = (Image.open(p).convert("RGB") for p in NAV_REF)
        rail = rail.resize((rail.width * 1100 // rail.height, 1100))
        sheet = Image.new("RGB", (rail.width + dock.width + 20, 1100), (40, 48, 60))
        sheet.paste(rail, (0, 0)); sheet.paste(dock, (rail.width + 20, 400))
        sheet.save(ref_path(fam)); return
    names = FAM[fam][2]
    sheet = Image.new("RGBA", (4 * 320, 2 * 320), (40, 48, 60, 255))
    for i, n in enumerate(names):
        im = Image.open(os.path.join(MASTERS, REF_FOLDER.get(fam, FAM[fam][1]), f"{n}.png")).convert("RGBA").resize((320, 320))
        sheet.alpha_composite(im, ((i % 4) * 320, (i // 4) * 320))
    sheet.convert("RGB").save(ref_path(fam))


def dest(fam, t):
    prefix, folder, _, _ = FAM[fam]
    return os.path.join(MASTERS, folder, f"{prefix}{t}.png")


def prompt(fam, t):
    c = COLOUR.get(t) if fam == "ui" else COLOUR.get(f"nav:{t}") if fam == "nav" else None
    tint = f". Signature colour: {c}, the dominant colour of the object (enamel, paint, glass or cloth where it is not naturally that colour)" if c else ""
    return HEAD + FAM[fam][3] + S[fam][t] + tint


def run(job):
    fam, t = job
    d = dest(fam, t)
    if os.path.exists(d):
        return job, "exists"
    try:
        p = subprocess.run([CODEX, "exec", "-s", "read-only", "--skip-git-repo-check", "-C", MASTERS, "-i", ref_path(fam), "-"],
                           input=prompt(fam, t), capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=900)
    except subprocess.TimeoutExpired:
        return job, "timeout"
    out = p.stdout + p.stderr
    m = re.search(r"session id:\s*([0-9a-f-]{36})", out)
    folder = os.path.join(GEN, m.group(1)) if m else None
    paths = sorted(glob.glob(os.path.join(folder, "*.png")), key=os.path.getmtime) if folder else []
    if not paths:
        return job, "no image: " + out[-300:].replace("\n", " ")
    shutil.copyfile(paths[-1], d)
    return job, "ok"


def add_manifest():
    from PIL import Image
    path = os.path.join(MASTERS, "manifest.json")
    with open(path, encoding="utf-8") as f:
        m = json.load(f)
    rows = m["images"] if isinstance(m, dict) else m
    have = {r["name"] for r in rows}
    n = 0
    for fam, subjects in S.items():
        prefix, folder, _, _ = FAM[fam]
        for t in subjects:
            name, file = f"{prefix}{t}", dest(fam, t)
            if name in have or not os.path.exists(file):
                continue
            im = Image.open(file)
            rows.append({"name": name, "category": folder, "master": f"{folder}/{name}.png", "size": list(im.size),
                         "alpha": im.mode == "RGBA", "source": "Codex image generation (original art)", "prompt": prompt(fam, t)})
            n += 1
    with open(path, "w", encoding="utf-8") as f:
        json.dump(m, f, indent=2, ensure_ascii=False)
    print("manifest +", n)


if __name__ == "__main__":
    if sys.argv[1:] == ["--manifest"]:
        add_manifest(); sys.exit()
    jobs = [tuple(a.split(":", 1)) for a in sys.argv[1:]] or [(f, t) for f in S for t in S[f] if not os.path.exists(dest(f, t))]
    for fam in {f for f, _ in jobs}:
        make_ref(fam)
    print("todo", len(jobs), flush=True)
    with cf.ThreadPoolExecutor(6) as ex:
        for (fam, t), r in ex.map(run, jobs):
            print(f"{fam}:{t}", r, flush=True)
