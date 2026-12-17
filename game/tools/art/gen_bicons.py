"""Generate painted building icons with Codex image generation, several at once.
Usage: python tools/art/gen_bicons.py [type ...]   (no args = every type without a master yet)
Writes assets/masters/bicons/bi-<type>.png; then add them to the masters manifest and run make_web.py.
"""
import concurrent.futures as cf, glob, os, re, shutil, subprocess, sys

MASTERS = r"C:/Users/virtu.RAYMONDPC/OneDrive/Desktop/Kingdom Simulator/assets/masters"
OUT = os.path.join(MASTERS, os.environ.get("BICONS_OUT", "bicons"))
REF = os.path.join(os.environ.get("TEMP", "."), "v3ref.png")   # style reference: six V3 building tiles, cropped from Raymond's screenshot


def make_ref():
    from PIL import Image
    shot = r"C:/Users/virtu.RAYMONDPC/OneDrive/Desktop/Kingdom Simulator/design/v3-reference/1.webp"
    Image.open(shot).crop((55, 505, 160, 1065)).resize((210, 1120), Image.LANCZOS).save(REF)
GEN = os.path.expanduser("~/.codex/generated_images")
CODEX = r"C:/Users/virtu.RAYMONDPC/AppData/Roaming/npm/codex.cmd"

STYLE = ("STYLE (follow exactly): Victoria 3 style: make it look like the building icons in the Buildings panel of the game Victoria 3 by Paradox "
         "(the attached image shows six of them; match their camera, composition and render quality, but paint new content and leave out the numbers). "
         "A realistic 3D-rendered building tile, NOT a cartoon, NOT stylised, NOT a painting, no outlines. Square, full-bleed, opaque background, "
         "no frame, no border, no text. BACKGROUND (fills the whole tile): a high-angle aerial view, about 45 degrees from above, of the actual "
         "19th-century workplace described below, photoreal miniature-diorama look, lit by bright warm daylight, clean colourful materials "
         "(fresh red brick, blue-grey slate, green grass, sunlit timber). ZOOMED IN CLOSE: show only part of the main building (a large section of "
         "its roof and one wall, maybe a chimney or the one defining structure), cropped by the tile edges, slightly soft and out of focus, a little "
         "less bright and detailed than the foreground. FOREGROUND: large, filling the lower-right 60% of the tile, the product objects described "
         "below, rendered as crisp photoreal 3D objects with bright studio light and gentle shadow, in their true clean bright colours (white cloth, "
         "blue tins, yellow cheese, orange wood, shiny steel), large enough to read at 48 px. Keep the bottom-left corner a little darker and empty "
         "for a number. COLOUR: VIBRANT and full of life, rich clean saturated colours, bright and cheerful, crisp; no sepia, no brown or grey colour "
         "cast, no grime, no heavy vignette, no gloom. Victorian era 1836-1900.")

S = {
 "farm": "Grain farm: a big golden wheat sheaf leaning on a wooden hay rake and a scythe, with a small sack of grain.",
 "potfarm": "Potato farm: a woven basket overflowing with brown potatoes, a garden fork stuck beside it, a potato plant with green leaves.",
 "stock": "Stock run (cattle ranch): the head and shoulders of a brown-and-white longhorn cow beside a wooden fence post with a coiled lasso.",
 "cottonp": "Cotton plantation: a tall branch of open white cotton bolls and a large cloth picking sack spilling raw cotton.",
 "sugarp": "Sugar plantation: a bundle of cut green-and-yellow sugar cane stalks with a machete and a small pile of white sugar loaf.",
 "tobaccop": "Tobacco plantation: large golden-brown drying tobacco leaves hanging from a wooden stick, a few fresh green leaves below.",
 "vineyard": "Vineyard: a big bunch of purple grapes with vine leaves resting on a small oak wine barrel, pruning shears beside it.",
 "rubberp": "Rubber grove: a section of rubber tree trunk with diagonal tapping cuts dripping white latex into a cup, a ball of raw rubber.",
 "timbercamp": "Timber camp: a stack of cut logs with visible end rings and a woodcutter's axe stuck in the top log.",
 "fishery": "Fishing harbour: a wooden crate of silver herring with a fishing net and a cork float, a small anchor beside.",
 "plots": "Subsistence farming: a simple peasant hoe, a small sprouting green seedling in a mound of dark soil, a wicker basket of turnips.",
 "coalmine": "Coal mine: background a colliery with a timber pithead headframe, winding wheel, brick engine house and spoil heaps; products: a small iron mine cart heaped with black coal and a miner's pickaxe.",
 "ironmine": "Iron mine: large rust-red iron ore rocks with a miner's pickaxe and a sledgehammer crossed beside them.",
 "coppermine": "Copper mine: chunks of copper ore with green malachite patina and a few shiny copper nuggets, a miner's pick beside.",
 "goldmine": "Gold diggings: a prospector's gold pan full of gravel and bright gold nuggets, a shovel and a small leather pouch.",
 "silvermine": "Silver mine: a lump of silver ore with bright metallic veins and two stacked silver ingots, a miner's helmet with candle.",
 "sulfurpit": "Sulphur pit: a heap of bright yellow sulphur crystals with faint fumes and a long-handled iron shovel.",
 "derrick": "Oil derrick: a small wooden oil derrick tower with a black crude oil barrel and a puddle of oil at its foot.",
 "brickworks": "Brickfield: a neat stack of red bricks with a wooden brick mould and a bricklayer's trowel.",
 "cementworks": "Cement works: a burlap sack of grey cement powder, a bucket of wet mortar and a mason's trowel.",
 "textile": "Cotton mill: background a long multi-storey brick cotton mill with rows of windows and a chimney; products: a wooden spool of white cotton thread and folded bolts of cotton cloth.",
 "woolmill": "Woollen mill: a big ball of thick wool yarn with knitting needles, a skein of raw sheep's wool and a wooden carding comb.",
 "garment": "Clothing works: a tailored Victorian frock coat on a tailor's dummy with a pair of scissors and a tape measure.",
 "furniture": "Furniture works: an elegant carved wooden chair with a carpenter's plane and a mallet beside it.",
 "glasshouse": "Glass house: a glassblower's iron blowpipe with a glowing orange molten glass blob, two clear blue-green glass bottles.",
 "pottery": "Pottery: a terracotta vase and a glazed blue-and-white jug on a wooden potter's wheel.",
 "brewery": "Brewery and distillery: a wooden beer barrel with a tap, a frothy beer mug and a bundle of green hops.",
 "cannery": "Cannery: three tin cans with red labels, one open showing fish, a can opener and a crate.",
 "steelworks": "Iron and steel works: a steel I-beam girder and a crucible ladle pouring glowing molten orange steel.",
 "toolworks": "Tool works: background a brick forge workshop with sawtooth roofs and a chimney; products: a claw hammer crossed with blacksmith pincers and a wrench.",
 "machineworks": "Engine and machine works: large interlocking brass and iron gears with a small steam engine piston.",
 "chemworks": "Chemical works: glass laboratory flasks with bright green and blue liquids, a retort and a stoppered bottle.",
 "explosives": "Explosives works: a bundle of red dynamite sticks with a lit sparking fuse and a small powder keg.",
 "papermill": "Paper mill: a big roll of paper and a stack of cream paper sheets with a quill pen.",
 "refinery": "Oil refinery: a copper distillation still with pipes and a glass lamp-oil bottle, a small flame at a burner.",
 "powerstation": "Power station: a large dynamo generator with copper coils and a crackling blue electric spark.",
 "electrical": "Electrical works: a glowing incandescent light bulb, a coil of copper wire and a porcelain insulator.",
 "motorworks": "Motor and cycle works: an early penny-farthing bicycle beside a car wheel with wooden spokes and a spanner.",
 "shipyard": "Shipyard: the wooden hull ribs of a ship under construction on a slipway with a shipwright's adze.",
 "wagonyard": "Wagon yard: a red wooden railway freight wagon on a short piece of track with a large spoked wheel leaning against it.",
 "railway": "Railway: a small black-and-red steam locomotive on rails, puffing white steam.",
 "port": "Port: a large iron ship's anchor with a coiled thick rope and a wooden cargo crate.",
 "tramway": "Tramway: a yellow horse-drawn or early electric city tram car on rails.",
 "cable_station": "Cable station: a large wooden drum wound with thick black submarine telegraph cable beside small sea waves.",
 "shops": "Shops and markets: a market stall with a red-and-white striped awning, baskets of produce and a brass shop bell.",
 "tenements": "Tenements: a tall narrow brick tenement block with many windows and laundry hanging on a line.",
 "gasworks": "Gasworks: a cylindrical gasometer tank in an iron frame and a gas street lamp burning with a bright flame.",
 "school": "School: a brass hand-bell, a slate board with chalk and a stack of school books with an apple.",
 "trade_school": "Trade school: a technical drawing with a brass drafting compass, a set square and a small hammer.",
 "university": "University: a black graduation mortarboard cap on a pile of leather-bound books with a rolled diploma.",
 "research_laboratory": "Research laboratory: a brass microscope beside test tubes in a rack and an open notebook.",
 "hospital": "Hospital: a doctor's black leather bag, a stethoscope and a white armband with a red cross.",
 "sanitation_works": "Sanitation works: a cast-iron water pipe with a brass tap pouring clear water and a manhole cover.",
 "tax_offices": "Tax offices: a stack of gold coins, an open ledger book and a rubber stamp.",
 "government_offices": "Government offices: a classical marble building facade with columns and a pediment, a red wax seal and papers.",
 "telegraph_office": "Telegraph office: a brass Morse telegraph key with a strip of paper tape and a wooden telegraph pole insulator.",
 "telephone_exchange": "Telephone exchange: an antique candlestick telephone with its earpiece and a switchboard plug cable.",
 "trade_centre": "Trade centre: a brass merchant's balance scale with sacks of goods and a wooden shipping crate.",
 "stock_exchange": "Stock exchange: a ticker-tape machine under a glass dome with curling paper tape and share certificates.",
 "grain_elevator": "Grain elevator: a tall wooden grain silo tower with a chute pouring golden grain into a wagon.",
}

def run(t):
    dest = os.path.join(OUT, f"bi-{t}.png")
    if os.path.exists(dest):
        return t, "exists"
    prompt = (f"Use your image generation tool to make ONE game icon. Do not write any files; just generate it. Icon: building tile for a 19th-century strategy game. SUBJECT: {S[t]} {STYLE}")
    try:
        p = subprocess.run([CODEX, "exec", "-s", "read-only", "--skip-git-repo-check", "-C", MASTERS, "-i", REF, "-"], input=prompt,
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

if __name__ == "__main__":
    todo = sys.argv[1:] or [t for t in S if not os.path.exists(os.path.join(OUT, f"bi-{t}.png"))]
    make_ref()
    print("todo", len(todo), flush=True)
    with cf.ThreadPoolExecutor(6) as ex:
        for t, r in ex.map(run, todo):
            print(t, r, flush=True)
