"""Install and validate the approved private Unity preview without changing campaign defaults."""
import argparse
import json
import os
from pathlib import Path
import shutil

import elevation

VERSION = "private-hydro-v1"
COMPONENTS = {
    "biomes": ("manifest.json", "climate.bin"),
    "coastlines": ("manifest.json", "coast.bin", "README.TXT", "LICENSE.TXT", "COPYING.LESSERv3"),
}
ROOT = Path(os.environ.get("LOCALAPPDATA", ".")) / "Ledger of Nations" / "Graphics" / "Earth"
WATER = Path(__file__).resolve().parents[2] / "data" / "earth1836" / "water.json"


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def metadata(path, value):
    data = (json.dumps(value, sort_keys=True, indent=2) + "\n").encode()
    if not path.exists() or path.read_bytes() != data:
        path.write_bytes(data)


def index(folder, terrain):
    climate = read(folder / "biomes/manifest.json")
    coast = read(folder / "coastlines/manifest.json")
    if (climate["version"], climate["width"], climate["height"], climate["member"]) != (
            1, 7200, 3600, "1901_1930/koppen_geiger_0p00833333.tif"):
        raise ValueError("Unexpected climate coverage")
    if coast["version"] != 1 or coast["water"] != elevation.digest(WATER):
        raise ValueError("Coastlines do not match the bundled lakes")
    if read(terrain / "manifest.json")["area"] != "world":
        raise ValueError("Global elevation required")
    hashes = {f"{part}/{name}": elevation.digest(folder / part / name)
              for part, names in COMPONENTS.items() for name in names}
    for name, info, size in (("biomes/climate.bin", climate, 7200*3600*4),
                             ("coastlines/coast.bin", coast, coast["bytes"])):
        if hashes[name] != info["sha256"] or (folder / name).stat().st_size != size:
            raise ValueError(f"Invalid worldwide data in {name}")
    credits = dict(elevation=read(terrain / "attribution.json")["citation"],
                   climate={key: climate[key] for key in ("attribution", "license", "source", "changes")},
                   shorelines=dict(source=coast["attribution"], changes=coast["changes"],
                                   notices="coastlines/LICENSE.TXT"))
    return hashes, credits


def header(folder, terrain):
    return dict(version=VERSION, private=True, relief=elevation.VERSION,
                reliefManifest=elevation.digest(terrain / "manifest.json"),
                checksums=elevation.digest(folder / "checksums.json"))


def verify(folder, terrain):
    if read(folder / "manifest.json") != header(folder, terrain):
        raise ValueError("Package header or elevation dependency changed")
    hashes, credits = index(folder, terrain)
    hashes["attribution.json"] = elevation.digest(folder / "attribution.json")
    if read(folder / "checksums.json") != hashes or read(folder / "attribution.json") != credits:
        raise ValueError("Package checksum or attribution mismatch")
    files = {f.relative_to(folder).as_posix() for f in folder.rglob("*") if f.is_file()}
    if files != set(hashes) | {"manifest.json", "checksums.json"}:
        raise ValueError("Unexpected files in private preview")
    elevation.verify(terrain)
    size = sum(f.stat().st_size for base in (folder, terrain) for f in base.rglob("*") if f.is_file())
    if size > 30_000_000_000:
        raise ValueError("Combined graphics exceed the local budget")
    print(VERSION, size, "installed bytes including shared terrain")


def install(root, terrain, biomes, coastlines):
    target = root / VERSION
    tmp = root / (VERSION + ".installing")
    if target.exists():
        verify(target, terrain)
        for part, src in (("biomes", biomes), ("coastlines", coastlines)):
            for name in COMPONENTS[part]:
                if elevation.digest(src / name) != elevation.digest(target / part / name):
                    raise ValueError("Existing version differs. Use a new package version.")
        return
    if tmp.is_symlink() or tmp.is_junction():
        raise ValueError("Staging directory cannot be linked")
    tmp.mkdir(exist_ok=True)
    if any(path.is_symlink() or path.is_junction() for path in tmp.rglob("*")):
        raise ValueError("Linked staging entries are unsupported")
    for part, src in (("biomes", biomes), ("coastlines", coastlines)):
        (tmp / part).mkdir(exist_ok=True)
        for name in COMPONENTS[part]:
            dest = tmp / part / name
            if not dest.exists() or elevation.digest(dest) != elevation.digest(src / name):
                shutil.copyfile(src / name, dest)
    hashes, credits = index(tmp, terrain)
    metadata(tmp / "attribution.json", credits)
    hashes["attribution.json"] = elevation.digest(tmp / "attribution.json")
    metadata(tmp / "checksums.json", hashes)
    metadata(tmp / "manifest.json", header(tmp, terrain))
    verify(tmp, terrain)
    tmp.rename(target)
    print("Installed private preview", target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--install", nargs=2, type=Path, metavar=("BIOMES", "COASTLINES"))
    args = parser.parse_args()
    dependency = args.root / elevation.VERSION
    if args.install:
        install(args.root, dependency, *args.install)
    else:
        verify(args.root / VERSION, dependency)
