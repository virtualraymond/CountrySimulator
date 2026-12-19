"""Paint the rail and dock navigation symbols (ui-nav-<screen>) with Codex, in the gold filter-icon style
of the Buildings panel (ui-ic-bg-*, ui-ic-own-*, ui-ic-st-*), which are attached as the style sheet.
Usage: python tools/art/gen_nav.py [id ...]   (no args = every symbol without a master yet)
       python tools/art/gen_nav.py --manifest (add masters-manifest rows; then run make_web.py)
"""
import concurrent.futures as cf, glob, json, os, re, shutil, subprocess, sys

MASTERS = r"C:/Users/virtu.RAYMONDPC/OneDrive/Desktop/Kingdom Simulator/assets/masters"
OUT = os.path.join(MASTERS, "uiicons")
GEN = os.path.expanduser("~/.codex/generated_images")
CODEX = r"C:/Users/virtu.RAYMONDPC/AppData/Roaming/npm/codex.cmd"
REF = os.path.join(os.environ.get("TEMP", "."), "navref.png")
SHEET = ["ui-ic-bg-development", "ui-ic-bg-rural", "ui-ic-bg-urban", "ui-ic-own-private",
         "ui-ic-own-state", "ui-ic-own-foreign", "ui-ic-st-running", "ui-ic-st-mothballed"]

STYLE = ("Use your image generation tool to make ONE game interface icon at the highest quality it supports, with a TRANSPARENT "
         "background. Do not write any files; just generate it. Original artwork for an original 19th-century economic strategy "
         "game. STYLE: match the attached sheet of filter icons exactly in style: a flat embossed symbol in polished warm GOLD "
         "(pale cream-gold face, darker amber-gold edges, subtle bevel, soft inner highlight), simple bold silhouette, almost no "
         "fine detail, readable at 16 pixels, centred and filling about 85% of the square frame, FULLY TRANSPARENT background, "
         "no text, no letters, no numbers, no frame, no disc behind it, no drop shadow. Paint only the new subject. Subject: ")

S = {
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
}


def dest(t):
    return os.path.join(OUT, f"ui-nav-{t}.png")


def make_ref():
    from PIL import Image
    sheet = Image.new("RGBA", (4 * 320, 2 * 320), (28, 36, 52, 255))
    for i, n in enumerate(SHEET):
        im = Image.open(os.path.join(OUT, f"{n}.png")).convert("RGBA").resize((320, 320))
        sheet.alpha_composite(im, ((i % 4) * 320, (i // 4) * 320))
    sheet.convert("RGB").save(REF)


def run(t):
    if os.path.exists(dest(t)):
        return t, "exists"
    try:
        p = subprocess.run([CODEX, "exec", "-s", "read-only", "--skip-git-repo-check", "-C", MASTERS, "-i", REF, "-"],
                           input=STYLE + S[t], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=900)
    except subprocess.TimeoutExpired:
        return t, "timeout"
    out = p.stdout + p.stderr
    m = re.search(r"session id:\s*([0-9a-f-]{36})", out)
    paths = sorted(glob.glob(os.path.join(GEN, m.group(1), "*.png")), key=os.path.getmtime) if m else []
    if not paths:
        return t, "no image: " + out[-300:].replace("\n", " ")
    shutil.copyfile(paths[-1], dest(t))
    return t, "ok"


def add_manifest():
    from PIL import Image
    path = os.path.join(MASTERS, "manifest.json")
    with open(path, encoding="utf-8") as f:
        m = json.load(f)
    rows = m["images"] if isinstance(m, dict) else m
    have = {r["name"] for r in rows}
    n = 0
    for t in S:
        name = f"ui-nav-{t}"
        if name in have or not os.path.exists(dest(t)):
            continue
        im = Image.open(dest(t))
        rows.append({"name": name, "category": "uiicons", "master": f"uiicons/{name}.png", "size": list(im.size),
                     "alpha": im.mode == "RGBA", "source": "Codex image generation (original art)", "prompt": STYLE + S[t]})
        n += 1
    with open(path, "w", encoding="utf-8") as f:
        json.dump(m, f, indent=2, ensure_ascii=False)
    print("manifest +", n)


if __name__ == "__main__":
    if sys.argv[1:] == ["--manifest"]:
        add_manifest(); sys.exit()
    todo = sys.argv[1:] or [t for t in S if not os.path.exists(dest(t))]
    make_ref()
    print("todo", len(todo), flush=True)
    with cf.ThreadPoolExecutor(6) as ex:
        for t, r in ex.map(run, todo):
            print(t, r, flush=True)
