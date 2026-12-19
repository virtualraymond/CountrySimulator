"""Generate painted goods icons with Codex image generation, several at once, in the style of the first 19 (g-timber etc.).
Usage: python tools/art/gen_goods.py [id ...]   (no args = every id below without a master yet)
Writes assets/masters/goods/g-<id>.png; then run add_goods_manifest (below, --manifest) and make_web.py.
The style reference is a sheet of eight existing goods paintings, so new icons match them.
"""
import concurrent.futures as cf, glob, json, os, re, shutil, subprocess, sys

MASTERS = r"C:/Users/virtu.RAYMONDPC/OneDrive/Desktop/Kingdom Simulator/assets/masters"
OUT = os.path.join(MASTERS, "goods")
GAME = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
REF = os.path.join(os.environ.get("TEMP", "."), "goodsref.png")
GEN = os.path.expanduser("~/.codex/generated_images")
CODEX = r"C:/Users/virtu.RAYMONDPC/AppData/Roaming/npm/codex.cmd"

# The prompt that painted the first 19 goods (masters manifest, g-timber), plus the reference sheet.
STYLE = ("a painted icon for an original 19th-century economic strategy game: rich oil-painting brushwork, soft warm rim light from the "
         "upper left, muted brass, umber and slate palette with one clear accent colour, the subject large and centred, readable as a "
         "silhouette at 32 pixels, on a FULLY TRANSPARENT background, square, no text, no letters, no border, no frame, no drop shadow box. "
         "Match the attached sheet of eight icons exactly in rendering, lighting, detail and camera (semi-realistic painted objects in "
         "three-quarter view, NOT flat, NOT vector, NOT cartoon), but paint only the new subject. Subject: ")

S = {
 "potatoes": "a small heap of brown potatoes with earthy skins and a few eyes, one cut in half showing pale yellow flesh",
 "meat": "a haunch of raw red meat with white fat and a bone end, beside a string of sausages",
 "wool": "a thick fluffy bundle of raw cream-white sheep's fleece with a wound skein of wool yarn",
 "copper": "a stack of three reddish copper ingots with a faint green verdigris on their edges",
 "silver": "two bright silver ingots with a small stack of silver coins in front",
 "lampoil": "a brass oil lamp with a glass chimney and a small tin oil can beside it",
 "towngas": "an ornate cast-iron street gas lamp head with a blue-and-yellow gas flame burning inside its glass",
 "explosives": "a small wooden gunpowder keg bound with iron hoops, a brass powder flask and a coil of fuse cord beside it",
 "bricks": "a neat stack of fresh red clay bricks",
 "cement": "a burlap sack of grey cement, open at the top with powder spilling, and a steel mason's trowel leaning on it",
 "glass": "a pane of clear glass in a wooden window frame leaning beside a green glass bottle",
 "paper": "a ream of cream paper sheets with a rolled sheet on top tied with string",
 "ships": "a wooden merchant sailing ship with cream sails, seen bow-on in three-quarter view, on a little crest of sea",
 "clothes": "a dark blue wool frock coat on a wooden hanger with a folded white shirt",
 "sugar": "a white conical sugar loaf in blue paper wrapping beside a few white sugar cubes",
 "tea": "a porcelain teacup and saucer with tea, a sprig of fresh green tea leaves beside it",
 "coffee": "a small burlap sack of roasted brown coffee beans spilling onto the ground",
 "tobacco": "a curved briar tobacco pipe resting on a bundle of dried golden-brown tobacco leaves",
 "liquor": "a wooden beer tankard with foam beside a dark glass spirits bottle",
 "wine": "a dark green wine bottle and a glass of red wine with a small bunch of purple grapes",
 "silk": "a lustrous folded bolt of crimson silk cloth with a few white silk cocoons",
 "spices": "three small heaps of colourful spices, red chilli, yellow turmeric and black pepper, with a red pepper pod",
 "porcelain": "a blue-and-white porcelain vase with a matching small lidded jar",
 "finefurniture": "an elegant polished mahogany chair with a carved back and upholstered seat",
 "bicycles": "a black Victorian safety bicycle with spoked wheels, in three-quarter view",
 "appliances": "an early electric fan of brass with a glowing light bulb beside it",
 "arms": "an antique 19th-century hunting musket with a polished walnut stock resting on a wooden display rack, a museum piece",
 "ordnance": "a bronze field cannon on a wooden spoked-wheel carriage",
 "munitions": "an open wooden crate of brass rifle cartridges with a few loose rounds and an artillery shell",
 "warships": "a steel ironclad warship with a gun turret and a smoking funnel, bow-on in three-quarter view, on a little crest of sea",
 "engines": "a compact steam engine with a flywheel, brass fittings and pistons",
 "luxury_furniture": "an ornate gilded rococo armchair with red velvet upholstery",
 "groceries": "a wicker basket with a bread loaf, a round cheese, a jar of jam and a few apples",
 "telephones": "an antique brass-and-black candlestick telephone with its earpiece on a cord",
 "fabric": "a stack of folded bolts of cloth in muted blue, ochre and green",
 "clippers": "a sleek clipper sailing ship with many white sails billowing, bow-on in three-quarter view, on a little crest of sea",
 "steamers": "a steamship with a black hull, a red-and-black funnel with smoke and paddle wheel, on a little crest of sea",
 "haulage": "a wooden goods wagon with a large spoked wheel, loaded with sacks and a crate",
 "railfreight": "a small black steam locomotive with red wheels and a puff of steam, three-quarter view",
 "shipping": "a heavy iron ship's anchor with a coil of thick rope and a wooden cargo crate",
 "shoptrade": "a shop counter with a striped awning above, brass scales and jars of goods",
 "lodging": "a brick townhouse front with a green door, lit windows and a hanging inn sign without text",
 "service": "a brass hand bell beside a folded white butler's napkin and a silver serving tray",
 "construction": "a wooden builder's crane lifting a stone block, with a pile of timber and bricks",
}


def make_ref():
    from PIL import Image
    ids = ["timber", "iron", "tools", "steel", "cloth", "gold", "coal", "fish"]
    sheet = Image.new("RGBA", (4 * 320, 2 * 320), (40, 48, 60, 255))
    for i, g in enumerate(ids):
        im = Image.open(os.path.join(GAME, "art", "goods", f"g-{g}-320.webp")).convert("RGBA")
        sheet.alpha_composite(im, ((i % 4) * 320, (i // 4) * 320))
    sheet.convert("RGB").save(REF)


def prompt(t):
    return ("Use your image generation tool to make ONE game icon at the highest quality it supports, with a TRANSPARENT background. "
            "Do not write any files; just generate it. This is original artwork for an original game. " + STYLE + S[t])


def run(t):
    dest = os.path.join(OUT, f"g-{t}.png")
    if os.path.exists(dest):
        return t, "exists"
    try:
        p = subprocess.run([CODEX, "exec", "-s", "read-only", "--skip-git-repo-check", "-C", MASTERS, "-i", REF, "-"], input=prompt(t),
                           capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=900)
    except subprocess.TimeoutExpired:
        return t, "timeout"
    out = p.stdout + p.stderr
    m = re.search(r"session id:\s*([0-9a-f-]{36})", out)
    folder = os.path.join(GEN, m.group(1)) if m else None
    paths = sorted(glob.glob(os.path.join(folder, "*.png")), key=os.path.getmtime) if folder else []
    if not paths:
        return t, "no image: " + out[-300:].replace("\n", " ")
    shutil.copyfile(paths[-1], dest)
    return t, "ok"


def add_manifest():
    """Add a masters-manifest entry for each new goods master (same shape as g-timber's)."""
    from PIL import Image
    path = os.path.join(MASTERS, "manifest.json")
    with open(path, encoding="utf-8") as f:
        m = json.load(f)
    rows = m["images"] if isinstance(m, dict) else m
    have = {r["name"] for r in rows}
    n = 0
    for t in S:
        name, file = f"g-{t}", os.path.join(OUT, f"g-{t}.png")
        if name in have or not os.path.exists(file):
            continue
        im = Image.open(file)
        rows.append({"name": name, "category": "goods", "master": f"goods/g-{t}.png", "size": list(im.size),
                     "alpha": im.mode == "RGBA", "source": "Codex image generation (original art)", "prompt": prompt(t)})
        n += 1
    with open(path, "w", encoding="utf-8") as f:
        json.dump(m, f, indent=2, ensure_ascii=False)
    print("manifest +", n)


if __name__ == "__main__":
    if sys.argv[1:] == ["--manifest"]:
        add_manifest(); sys.exit()
    todo = sys.argv[1:] or [t for t in S if not os.path.exists(os.path.join(OUT, f"g-{t}.png"))]
    make_ref()
    print("todo", len(todo), flush=True)
    with cf.ThreadPoolExecutor(6) as ex:
        for t, r in ex.map(run, todo):
            print(t, r, flush=True)
