#!/usr/bin/env python3
"""Ledger of Nations v2: make web art from the full-resolution masters.

Reads   <masters>/manifest.json and <masters>/<category>/<name>.png   (READ ONLY)
Writes  game/art/<category>/<name>-<width>.webp  at 1x and 2x per use
        game/art/manifest.json  (id, category, sizes, source master, hashes)

Re-runnable: a picture is only re-encoded when its master hash, the size
profile or the encoder settings changed, or an output file is missing.
The masters are opened read-only and never written, moved or deleted.

Sizes follow build_plan.md section 6.6. A size wider than its master is
capped at the master width (never upscaled) and marked "capped" in the manifest.

Usage:  python tools/art/make_web.py [--masters DIR] [--out DIR] [--force] [--check]
        --check  re-hash every output against the manifest and exit 1 on a mismatch
"""
import argparse
import hashlib
import io
import json
import os
import sys

try:
    from PIL import Image, features
    import PIL
except ImportError:  # pragma: no cover
    sys.exit("make_web: Pillow is not installed (python -m pip install Pillow)")

HERE = os.path.dirname(os.path.abspath(__file__))
GAME = os.path.normpath(os.path.join(HERE, "..", ".."))
DEFAULT_MASTERS = os.path.join(
    os.path.expanduser("~"), "OneDrive", "Desktop", "Kingdom Simulator", "assets", "masters")
DEFAULT_OUT = os.path.join(GAME, "art")

# Use -> (1x width, 2x width). build_plan.md 6.6.
USES = {
    "queueSymbol": (36, 72),
    "queueFitting": (64, 128),
    # Unity stages the first width >=96 and the largest. The two coincide here.
    "nativeHud": (48, 96),
    "hudFrame": (64, 128),
    "queueEdge": (49, 98),
    "queueIcon": (48, 96),  # Lossless centered queue controls, independent of Registry actions.
    "queueProgress": (1015, 2030),  # Queue tracks are exported at half and full native width.
    "nativeAction": (48, 96),  # Complete button surfaces, loaded on demand by building panels.
    "registryPanel": (192, 352),  # Preserve the authored native bevel at full panel size.
    "registryHint": (96, 192),    # Matched cloth and nine-sliced frame.
    "registryPanorama": (384,),  # One texture serves both Registry densities.
    "nativeProfession": (48, 96),  # On-demand profession detail panels.
    "nativeStratum": (32, 64),  # Class emblems loaded only in Population.
    "nativeBuilding": (176, 236),  # Physical widths for building lists and state panels, lossless WebP.
    "icon":    (48, 96),      # goods, buildings, emblems in lists and tooltips
    "card":    (320, 640),    # building / good pictures on pages and cards, nation vignettes
    "emblem":  (128, 256),    # interest-group and tech-category emblems
    "picture": (640, 1280),   # event pictures
    "title":   (1280, 1920),  # title screen (1280 window, 1920 full HD); also full-panel background paintings
    "flag":    (64, 128),     # small flat nation flags on rows, labels and trade partners
    "populationGilt": (64, 128),
    "populationStrip": (600, 1200),
}
# Category folder in the masters -> uses made for it.
PROFILES = {
    "hud": ["nativeHud"],
    "construction": ["queueProgress"],
    "buildingactions": ["nativeAction"],
    "registry": ["registryPanel"],
    "goods":     ["icon", "card"],
    "buildings": ["icon", "card"],
    "pmicons":   ["icon"],           # pm-<building>.<method>: production-method icons (Codex), shown at 24-30 px
    "bicons":    ["icon", "card"],   # bi-<type>: one painted still-life per building type (Codex), used for b-<type> icons
    "emblems":   ["icon", "emblem"],
    "nations":   ["card"],
    "politics":  ["card"],          # Independent panel layers, never loaded as first-screen icons.
    "events":    ["picture"],
    "title":     ["title"],
    # v3-UI set (art/gen_v3ui.py): law figurines, profession figures, IG leader portraits, wide banners.
    # IG medallions (ig-<id>) live in "emblems" above.
    "laws":        ["icon", "emblem"],   # 48/96 in lists, 128/256 in law rows
    "professions": ["icon", "emblem"],
    "portraits":   ["emblem", "picture"],  # 128/256 round avatars, 640/1280 large portrait
    "banners":     ["picture"],            # faint 3:1 backgrounds behind panel rows
    # v3-UI set 2 (art/gen_v3art.py): nation flags, rulers, painted top-bar / rail / dock icons, panel backgrounds.
    "flagsflat":   ["flag"],               # fl-<nation>-flat: flat 3:2 flag, 64/128 wide
    "flags":       ["emblem"],             # fl-<nation>: painted cloth 3:2 flag for the top-left corner, 128/256 wide
    "rulers":      ["emblem", "card"],     # ru-<nation>: 3:4 half-figure, 128/256 and 320/640 for the large card
    "avatars":     ["icon", "emblem"],     # ru-<nation>-av: round ruler avatar
    "uiicons":     ["icon"],               # ui-<stat>, ui-rail-<screen>: painted top-bar and rail icons
    "population": ["nativeProfession"],
    "nativeprofessions": ["nativeProfession"],
    "strata":      ["nativeStratum"],
    "uiic":        ["icon"],               # ui-ic-<id>: painted small interface icons, shown at text size (14-40 px)
    "dock":        ["icon", "emblem"],     # ui-dock-<name>: four large dock buttons
    "backgrounds": ["title"],              # bg-<panel>: dim 16:9 paintings behind full panels, 1280/1920
}
# Folder-specific sizes: method and small interface icons show at text size, so 32/64 keeps the first-screen load small.
# Market goods are cut from square sheets with a minimum crop width of 305 px.
SIZE_OVERRIDE = {("goods", "card"): (150, 300), ("pmicons", "icon"): (32, 64), ("uiic", "icon"): (32, 64)}


def sizes(cat, use):
    return SIZE_OVERRIDE.get((cat, use), USES[use])


# Encoder settings. Part of each picture's settings key: changing them re-encodes.
ENCODER = {"format": "WEBP", "quality": 82, "alpha_quality": 100, "method": 6, "resample": "LANCZOS"}
FIRST_SCREEN_USES = {"icon", "emblem"}          # all small art; a screen fetches only the icons it draws (first screen measured 1.0 MB, 19 Dec 2026)
BUDGET_FIRST_SCREEN = 6 * 1024 * 1024
BUDGET_ALL = 40 * 1024 * 1024


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def settings_key(cat, uses):
    blob = json.dumps({"uses": {u: sizes(cat, u) for u in uses}, "encoder": ENCODER,
                       "pillow": PIL.__version__}, sort_keys=True)
    return sha256_bytes(blob.encode())[:16]


def centred_square(img, width, action=False):
    # Re-evaluate the visible silhouette after resampling. Both its dimensions
    # must be even to fit the centre of an even-sized export exactly.
    alpha = img.getchannel("A")
    visible = alpha.point([0]*128 + [255]*128).getbbox()
    if not visible:
        raise ValueError("Empty square artwork")
    left, top, right, bottom = visible
    footprint = max(right-left, bottom-top)
    # Preserve the authored padding on button masters. Goods use a common visual footprint.
    scale = min(1, width / max(img.size) if action else width * .88 / footprint)
    for delta in range(16):
        for dx, dy in ((delta, delta), (delta, delta-1), (delta-1, delta), (delta, delta-2), (delta-2, delta)):
            w, h = round(img.width * scale)-dx, round(img.height * scale)-dy
            scaled = img.resize((w, h), Image.LANCZOS)
            a = scaled.getchannel("A")
            x, y, r, b = a.point([0]*128 + [255]*128).getbbox()
            if (r-x)%2 or (b-y)%2:
                continue
            ox, oy = (width-x-r)//2, (width-y-b)//2
            if min(x+ox, y+oy, width-r-ox, width-b-oy) < (0 if action else 1):
                continue
            result = Image.new("RGBA", (width, width))
            result.paste(scaled, (ox, oy))
            return result
    raise ValueError("Cannot centre square artwork at width " + str(width))


PANORAMA_QUALITY = 84


def encode(img, width, has_alpha, lossless=False, market=False, action=False, building_use=None, panorama=False):
    w0, h0 = img.size
    height = max(1, round(h0 * width / w0))
    if market or action:
        small = centred_square(img, width, action)
        height = width
    else:
        small = img if (width, height) == img.size else img.resize(
            (width, height), Image.LANCZOS, reducing_gap=None if lossless else 3.0)
    buf = io.BytesIO()
    opts = dict(quality=ENCODER["quality"], method=ENCODER["method"])
    if panorama:
        opts["quality"] = PANORAMA_QUALITY
    elif lossless:
        opts = dict(lossless=True, method=6)
    if has_alpha:
        opts["alpha_quality"] = ENCODER["alpha_quality"]
    if building_use == "nativeBuilding":
        opts = dict(lossless=True, method=4, quality=80)
    elif building_use:
        # Painted interiors contain near-opaque atlas noise. Keep the bevel's
        # soft transition while avoiding a second detailed plane on small art.
        small = small.copy()
        small.putalpha(small.getchannel("A").point(lambda a: 0 if a < 12 else 255 if a > 239 else a))
        opts.update(quality=40 if building_use == "icon" else 54, alpha_quality=50)
    small.save(buf, "WEBP", **opts)
    return buf.getvalue(), height


# The Registry crops retain their source sheet gutters. Trim only on export.
REGISTRY = {
    f"action-reg-{folder}-{name}": (f"_original/building-registry/{folder}/{name}.png", use)
    for folder, names, use in (
        ("buttons", "brass brass-hover pewter pewter-hover", "nativeAction"),
        ("symbols", "add open", "nativeAction"),
        ("methods", "ship planting", "nativeAction"),
        ("method-variants", "iron-frame fruit subsistence", "nativeAction"),
        ("surfaces", "employment reserves state state-hover", "registryPanel"),
        ("surfaces", "tooltip-cloth tooltip-rim", "registryHint"),
    )
    for name in names.split()
}


QUEUE_UI = {
    f"queue-ui-{name}": (
        f"construction/queue-atlases/{folder}-01/{name}.png",
        "registryPanel" if folder == "surfaces" else "queueIcon",
    )
    for folder, names in (
        ("controls", "move-up move-down add expand collapse all"),
        ("filters", "administration agriculture industry government bricks"),
        ("surfaces", "normal selected filters-header queue-header investment"),
        ("queue", "balance"),
    )
    for name in names.split()
}


def queue_crop(img, name):
    # Preserve the rectangular aspect of the background plates and a pixel
    # of antialiasing around the painted outline of each glyph.
    bounds = img.getchannel("A").point([0] * 100 + [255] * 156).getbbox()
    if not bounds:
        raise ValueError(f"Empty queue master: {name}")
    x, y, right, bottom = bounds
    return img.crop((x - 1, y - 1, right + 1, bottom + 1))


def building_source_box(img, name):
    # The thin brass frame is the edge of the painting. Ignore faint atlas
    # gutter noise when locating it, retaining two pixels for antialiasing.
    bounds = img.getchannel("A").point([0] * 64 + [255] * 192).getbbox()
    if not bounds:
        raise ValueError(f"Empty building master: {name}")
    left, top, right, bottom = bounds
    extent = max(right - left, bottom - top) + 4
    x, y = (left + right - extent) // 2, (top + bottom - extent) // 2
    return x, y, x + extent, y + extent


def registry_crop(img, name):
    bounds = img.getchannel("A").point([0] * 8 + [255] * 248).getbbox()
    if not bounds:
        raise ValueError(f"Empty Registry master: {name}")
    crop = img.crop(bounds)
    if name.startswith("action-reg-vignettes-"):
        return crop
    extent = max(crop.size) + 2
    square = Image.new("RGBA", (extent, extent))
    square.paste(crop, ((extent - crop.width) // 2, (extent - crop.height) // 2))
    return square


def load_previous(manifest_path):
    try:
        with open(manifest_path, "r", encoding="utf-8") as f:
            prev = json.load(f)
        return {e["id"]: e for e in prev.get("images", [])}
    except (OSError, ValueError, KeyError):
        return {}


def outputs_present(entry, out_dir):
    for f in entry.get("files", []):
        p = os.path.join(out_dir, f["file"])
        if not os.path.isfile(p) or os.path.getsize(p) != f["bytes"]:
            return False
    return True


def check(out_dir):
    manifest_path = os.path.join(out_dir, "manifest.json")
    with open(manifest_path, "r", encoding="utf-8") as f:
        man = json.load(f)
    bad = 0
    for e in man["images"]:
        for f in e["files"]:
            p = os.path.join(out_dir, f["file"])
            if not os.path.isfile(p):
                print("missing:", f["file"]); bad += 1; continue
            if sha256_file(p) != f["hash"]:
                print("hash mismatch:", f["file"]); bad += 1
    print(f"check: {sum(len(e['files']) for e in man['images'])} files, {bad} problems")
    return 1 if bad else 0


# Only include layers used by the Population, Census and Workforce screens.
POPULATION_LAYERS = (
    ("profession-symbols-01", "nativeProfession", "straw-hat spade pitchfork spectacles register inkwell prayer compass"),
    ("profession-symbols-02", "nativeProfession", "signet top-hat mortarboard medal cloche"),
    ("gilt-details-01", "populationGilt", "corner-left corner-right fold previous next"),
    ("panel-surfaces-01", "populationStrip", "wood-normal wood-hover wood-pressed wood-selected reset-disabled profession-heading filters-heading"),
    ("chart-rim-01", "card", "chart-rim"),
)


def population_crop(img, use):
    # The untouched rim surrounds the live tile area at its authored coordinates.
    if use == "card":
        return img
    # Ignore faint gutter noise when locating the silhouette, retaining the actual alpha.
    left, top, right, bottom = img.getchannel("A").point(lambda a: 255 if a > 5 else 0).getbbox()
    if use == "populationStrip":
        return img.crop((left-1, top-1, right+1, bottom+1))
    side = round(max(right-left, bottom-top) * 1.09)
    side += side % 2
    x, y = (left+right-side)//2, (top+bottom-side)//2
    return img.crop((x, y, x+side, y+side))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--masters", default=DEFAULT_MASTERS)
    ap.add_argument("--out", default=DEFAULT_OUT)
    ap.add_argument("--force", action="store_true", help="re-encode everything")
    scope = ap.add_mutually_exclusive_group()
    scope.add_argument("--queue-layers", action="store_true", help="refresh only Construction interface layers in an existing catalogue")
    scope.add_argument("--registry-panoramas", action="store_true", help="refresh only building row panoramas in an existing catalogue")
    ap.add_argument("--check", action="store_true", help="verify outputs against the manifest")
    args = ap.parse_args(argv)

    masters = os.path.abspath(args.masters)
    out_dir = os.path.abspath(args.out)
    if args.check:
        return check(out_dir)
    if os.path.commonpath([masters, out_dir]) == masters:
        sys.exit("make_web: refusing to write inside the masters folder")
    if not features.check("webp"):
        sys.exit("make_web: this Pillow has no WebP support; install a Pillow wheel with libwebp "
                 "(python -m pip install --upgrade Pillow). Nothing written.")

    with open(os.path.join(masters, "manifest.json"), "r", encoding="utf-8") as f:
        source = json.load(f)

    # The approved 1836 layers live alongside the catalogued masters. Read
    # their originals directly so a full export also retains them.
    layers = [
        {"category": "hud", "name": "hud-idle", "master": "_original/campaign-hud/navigation/left-navigation-idle-rim-01.png"},
        {"category": "hud", "name": "hud-government", "master": "_original/campaign-hud/navigation/left-navigation-government-02.png"},
        {"category": "politics", "name": "ru-usa-1836", "master": "_original/politics/usa-1836/president.png"},
        {"category": "politics", "name": "ui-politics-brass-bezel", "master": "_original/politics/sentiment/brass-bezel.png"},
        {"category": "uiic", "name": "ui-politics-negotiation", "master": "_original/politics/negotiation/glyph.png"},
        {"category": "banners", "name": "bn-temperate-woodland", "master": "banners/bn-temperate-woodland.png"},
        {"category": "banners", "name": "bn-usa-1836-office", "master": "_original/politics/usa-1836/office.png"},
    ]
    queue_layers = {}
    for folder, names, profile in (
        ("queue-controls", "queue-control-cancel-x-01 queue-control-navy-face-01 queue-control-rim-01", "queueSymbol"),
        ("header-buttons", "header-button-base-01 header-back-glyph-01 header-close-glyph-01", "queueFitting"),
        ("header-ornaments-01", "upper-left crest upper-right lower-left divider lower-right rail", "queueFitting"),
        ("picker-symbols-01", "measure productivity edit wheat check cross plus", "queueSymbol"),
        ("picker-buttons-01", "rim-normal rim-focus rim-disabled face-normal face-hover face-pressed face-disabled rim-selected", "queueSymbol"),
    ):
        for stem in names.split():
            name = "cq-" + stem
            queue_layers[name] = profile
            layers.append({"category": "construction", "name": name,
                           "master": f"_original/construction/{folder}/{stem}.png"})
    # Only mounted HUD art ships. Unused sheet crops stay in the master library.
    hud_layers = {
        "icons": ("alert authority briefcase budget bureaucracy construction-crane "
                  "diplomacy-lens gdp globe industry influence innovation journal "
                  "justice-lens literacy loyalists map-globe map-sign market pause play "
                  "population population-pair prestige production-lens radicals research "
                  "standard-of-living sun supply-ships treasury"),
        "frames": "disabled hover lens meter outliner-row rank selected tooltip utility",
    }
    for folder, names in hud_layers.items():
        for stem in names.split():
            layers.append({"category": "hud", "name": "hud-" + stem,
                           "master": f"campaign-hud/{folder}/{stem}.png"})
    population_uses = {}
    for folder, use, names in POPULATION_LAYERS:
        for stem in names.split():
            name = "bn-pop-" + stem
            population_uses[name] = use
            png = "original" if stem == "chart-rim" else stem
            layers.append({"category": "population", "name": name,
                           "master": f"_original/population-approval/{folder}/{png}.png"})
    catalogued = {rec["name"] for rec in source}
    for layer in layers:
        if layer["name"] not in catalogued and os.path.isfile(os.path.join(masters, layer["master"])):
            source.append(layer)

    manifest_path = os.path.join(out_dir, "manifest.json")
    previous = load_previous(manifest_path)
    # A checkout may carry the published WebPs without the local PNG archive.
    # Keep those entries through stale-file cleanup when no master is available.
    for name, (master, use) in QUEUE_UI.items():
        if name not in catalogued and (name in previous or os.path.isfile(os.path.join(masters, master))):
            source.append({"category": "construction", "name": name, "master": master})
    with open(os.path.join(GAME, "data", "tables", "buildings.json"), encoding="utf-8") as f:
        types = [row["id"] for row in json.load(f)["rows"]] + ["plots"]
    panoramas = {
        f"action-reg-vignettes-pan-{kind}":
            (f"_original/building-registry/vignettes/pan-{kind}.png", "registryPanorama")
        for kind in types
    }
    registry_art = REGISTRY | panoramas
    for name, (master, use) in registry_art.items():
        if name not in catalogued and (name in previous or os.path.isfile(os.path.join(masters, master))):
            category = "buildingactions" if use == "nativeAction" else "registry"
            source.append({"category": category, "name": name, "master": master})
    images, problems = [], []
    if args.queue_layers:
        source = [rec for rec in source if rec["name"] in queue_layers]
        if not previous or len(source) != len(queue_layers):
            sys.exit("Queue refresh requires an existing catalogue and all Construction layers")
        images.extend(entry for key, entry in previous.items() if key not in queue_layers)
    elif args.registry_panoramas:
        source = [rec for rec in source if rec["name"] in panoramas]
        if not previous or len(source) != len(panoramas):
            sys.exit("Registry refresh requires an existing catalogue and all building panoramas")
        retired = {f"action-reg-vignettes-{name}" for name in ("wheat", "food", "shipyard", "fishing", "subsistence")}
        images.extend(entry for key, entry in previous.items() if key not in panoramas and key not in retired)
    made = skipped = 0
    seen = set()

    for rec in sorted(source, key=lambda r: (r["category"], r["name"])):
        cat, name = rec["category"], rec["name"]
        if cat not in PROFILES:
            problems.append(f"{name}: unknown category '{cat}' (no size profile), skipped")
            continue
        if name in seen:
            problems.append(f"{name}: duplicate id, skipped")
            continue
        seen.add(name)
        prev = previous.get(name)
        framed = False
        if cat == "bicons":
            # Prefer the approved square paintings without replacing the
            # archived still lifes or reverting published art on another PC.
            painting = f"building-art/queue-style-01/{name}.png"
            if os.path.isfile(os.path.join(masters, painting)):
                rec = dict(rec, master=painting, nativeBuilding=True)
                framed = True
            elif prev and prev["source"] == painting:
                if not outputs_present(prev, out_dir):
                    sys.exit(f"{name}: missing {painting} and published artwork")
                images.append(prev)
                skipped += 1
                continue
        src_path = os.path.join(masters, rec["master"])
        registry = registry_art.get(name)
        panorama = name in panoramas
        queue = QUEUE_UI.get(name)
        if not os.path.isfile(src_path):
            if (registry or queue) and prev and outputs_present(prev, out_dir):
                images.append(previous[name])
                skipped += 1
                continue
            if (queue or panorama) and prev:
                sys.exit(f"{name}: missing {rec['master']} and published artwork")
            problems.append(f"{name}: master missing at {rec['master']}")
            continue
        uses = [population_uses[name]] if cat == "population" and name in population_uses else PROFILES[cat]
        # Opt in on the master record, retaining the profile on subsequent regenerations.
        if cat == "bicons" and rec.get("nativeBuilding", any(
                f["use"] == "nativeBuilding" for f in (prev or {}).get("files", []))):
            uses = [*uses, "nativeBuilding"]
        src_hash = sha256_file(src_path)
        market = rec.get("marketGood", (prev or {}).get("marketGood", False))
        if cat == "construction" and name == "queue-progress-leading-edge":
            uses = ["queueEdge"]
        if name in queue_layers:
            uses = [queue_layers[name]]
        if cat == "hud" and (name == "hud-idle" or rec["master"].startswith("campaign-hud/frames/")):
            uses = ["hudFrame"]
        key = settings_key(cat, uses) + ("-center1" if market else "-action2" if cat == "buildingactions" else "")
        if registry:
            uses = [registry[1]]
            key = settings_key(cat, uses) + "-registry-trim8-centered"
            if panorama:
                key = settings_key(cat, uses) + f"-panorama-q{PANORAMA_QUALITY}"
        if queue:
            uses = [queue[1]]
            key = settings_key(cat, uses) + "-trim100"
        if cat in ("hud", "population"):
            key += "-trim1-lossless"
        if framed:
            key += "-building-frame64-pad2-i40-c54-a50-native4-sourcebox"
        if name in queue_layers:
            key += "-trim16-rgb-alpha100"
        if not args.force and prev and prev.get("sourceHash") == src_hash and prev.get("settings") == key \
                and outputs_present(prev, out_dir):
            images.append(prev)
            skipped += 1
            continue

        with Image.open(src_path) as im:  # read only
            im.load()
            has_alpha = im.mode in ("RGBA", "LA", "PA") or "transparency" in im.info
            img = im.convert("RGBA" if has_alpha else "RGB")
        mw, mh = img.size
        if name in queue_layers:
            # Bound visible art without letting isolated transparent fringe pixels
            # shrink the painted control. Preserve the master and its native dimensions.
            bounds = img.getchannel("A").point(lambda a: 255 if a >= 16 else 0).getbbox()
            if not bounds:
                sys.exit(f"Empty queue layer: {name}")
            x, y, right, bottom = bounds
            img = img.crop((max(0, x-2), max(0, y-2), min(mw, right+2), min(mh, bottom+2)))
        if cat == "hud":
            # Grid cells have uneven transparent gutters and occasional faint
            # generation noise. Fit the visible shape, preserving wide frames.
            bounds = img.getchannel("A").point([0]*64 + [255]*192).getbbox()
            if not bounds:
                raise ValueError("Empty HUD master: " + name)
            img = img.crop(bounds)
        elif framed:
            source_box = building_source_box(img, name)
            img = img.crop(source_box)
        elif panorama:
            if mw < 384 or mw != mh * 4:
                sys.exit(f"{name}: expected a 4:1 panorama at least 384 pixels wide")
        elif registry:
            img = registry_crop(img, name)
        elif queue:
            img = queue_crop(img, name)
        elif cat == "population":
            img = population_crop(img, uses[0])
        files = []
        os.makedirs(os.path.join(out_dir, cat), exist_ok=True)
        for use in uses:
            for scale, want in enumerate(sizes(cat, use), 1):
                width = min(want, img.width if framed or name in queue_layers else mw)
                action = use in ("nativeAction", "queueIcon")
                lossless = action or cat in ("hud", "population", "registry") or use in ("nativeBuilding", "queueProgress", "queueEdge")
                data, height = encode(img, width, has_alpha, lossless, market, action, use if framed else None, panorama)
                rel = f"{cat}/{name}-{width}.webp"
                # The same width can serve two uses (never happens with today's table,
                # but a capped size could collide): write once, list under both.
                with open(os.path.join(out_dir, rel), "wb") as f:
                    f.write(data)
                entry = {"use": use, "scale": scale, "width": width, "height": height,
                         "file": rel, "bytes": len(data), "hash": sha256_bytes(data)}
                if width < want:
                    entry["capped"] = want
                    problems.append(f"{name}: {use} {scale}x wants {want}px, available width is {width}px; capped")
                files.append(entry)
        images.append({
            "id": name, "category": cat, "alpha": has_alpha,
            "source": rec["master"], "sourceSize": list(img.size) if framed else [mw, mh], "sourceHash": src_hash,
            "settings": key, "files": files,
        })
        if framed:
            # Cards cap at the painted square. Keep the PNG's original
            # dimensions and its exact (left, top, right, bottom) crop too.
            images[-1].update(masterSize=[mw, mh], sourceBox=list(source_box))
        if market:
            images[-1]["marketGood"] = True
        made += 1
        print(f"made {name} ({len(files)} files)")

    # Drop stale outputs of ids that no longer exist, only inside our own category folders.
    keep = {f["file"].replace("\\", "/") for e in images for f in e["files"]}
    removed = 0
    for cat in (() if args.queue_layers or args.registry_panoramas else PROFILES):
        d = os.path.join(out_dir, cat)
        if not os.path.isdir(d):
            continue
        for fn in os.listdir(d):
            if fn.endswith(".webp") and f"{cat}/{fn}" not in keep:
                os.remove(os.path.join(d, fn)); removed += 1

    total = sum(f["bytes"] for e in images for f in e["files"])
    first = sum(f["bytes"] for e in images for f in e["files"] if f["use"] in FIRST_SCREEN_USES)
    manifest = {
        "format": "lon-art", "version": 1,
        "generator": "tools/art/make_web.py",
        "encoder": dict(ENCODER, pillow=PIL.__version__),
        "uses": {u: list(w) for u, w in USES.items()},
        "sizeOverrides": {f"{c}/{u}": list(w) for (c, u), w in SIZE_OVERRIDE.items()},
        "totals": {"images": len(images), "files": sum(len(e["files"]) for e in images),
                   "bytes": total, "firstScreenBytes": first},
        "images": images,
    }
    os.makedirs(out_dir, exist_ok=True)
    with open(manifest_path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(manifest, f, indent=1, sort_keys=False)
        f.write("\n")

    mb = lambda b: f"{b / 1048576:.2f} MB"
    print(f"images {len(images)} (made {made}, unchanged {skipped}), files {manifest['totals']['files']}, "
          f"removed stale {removed}")
    print(f"total {mb(total)} (budget {mb(BUDGET_ALL)}); icons+emblems loaded at start {mb(first)} "
          f"(budget {mb(BUDGET_FIRST_SCREEN)})")
    if total > BUDGET_ALL:
        problems.append(f"over the all-art budget: {mb(total)}")
    if first > BUDGET_FIRST_SCREEN:
        problems.append(f"over the first-screen budget: {mb(first)}")
    for p in problems:
        print("note:", p)
    return 0


if __name__ == "__main__":
    sys.exit(main())
