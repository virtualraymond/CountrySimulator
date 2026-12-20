"""Build separate editor-only GSHHG coastline and lake overlays. Run from game."""
import hashlib
import json
from pathlib import Path
import sys
import zipfile
import shapefile
import shapely as geo
from shapely.geometry import shape
from shapely.affinity import scale

source, output = map(Path, sys.argv[1:])
if hashlib.sha256(source.read_bytes()).hexdigest() != "8dbbe7e071e77e9e75f2d639239099ebca8d5c16d6a07df8169729d49f15cf41":
    raise ValueError("Expected GSHHG 2.3.7 shapefile archive")
output.mkdir(exist_ok=True)
with zipfile.ZipFile(source) as archive:
    for name in ("LICENSE.TXT", "README.TXT", "COPYING.LESSERv3"):
        (output / name).write_bytes(archive.read(name))
    for level in (1, 2):
        for suffix in ("shp", "shx", "dbf"):
            name = f"GSHHS_shp/f/GSHHS_f_L{level}.{suffix}"
            archive.extract(name, output)


def shapes(level, bbox):
    with shapefile.Reader(str(output / f"GSHHS_shp/f/GSHHS_f_L{level}.shp")) as src:
        for obj in src.iterShapes(bbox=bbox):
            yield geo.make_valid(shape(obj.__geo_interface__))


def rings(poly):
    return [[[round(x, 6), round(-y, 6)] for x, y in line.coords]
            for part in geo.get_parts(poly) if part.geom_type == "Polygon"
            for line in [part.exterior, *part.interiors]]


def north(path):
    return geo.make_valid(scale(geo.Polygon(path), yfact=-1, origin=(0, 0)))


states = json.loads(Path("data/earth1836/states.json").read_bytes())["rows"]
water = json.loads(Path("data/earth1836/water.json").read_bytes())
region = geo.box(2, 59, 10, 64)
owners = {r["id"] for r in states for path in r["rings"] if north(path).intersects(region)}
if owners != {"nor"}:
    raise ValueError("Preview must affect only the Norwegian coastline")
nor = next(r for r in states if r["id"] == "nor")
original = geo.symmetric_difference_all([north(p) for p in nor["rings"]])
coast = geo.union_all([geo.make_valid(geo.clip_by_rect(g, *region.bounds)) for g in shapes(1, region.bounds)
                       if g.area > .000025])
coast = geo.make_valid(coast).simplify(.00065)
outline = original.difference(region).union(coast)
# Replace only a strongly overlapping scenario lake with a one-to-one match.
alps = geo.box(6, 45, 10, 48)
candidates = list(shapes(2, alps.bounds))
updates = {}
for i, (flag, rank, points) in enumerate(water):
    if not flag:
        continue
    old = north(points)
    if not old.intersects(alps):
        continue
    match = max(candidates, key=lambda p: p.intersection(old).area)
    score = match.intersection(old).area / match.union(old).area
    if score > .6 and match.geom_type == "Polygon":
        updates[str(i)] = rings(match.simplify(.0004))[0]
        candidates.remove(match)
        print("Lake", i, "overlap", round(score, 3), "vertices", len(points), len(updates[str(i)]))
if not updates:
    raise ValueError("No matching scenario lakes")
preview = {"source": "GSHHG 2.3.7, P. Wessel and W. H. F. Smith, LGPL, https://www.soest.hawaii.edu/pwessel/gshhg/",
           "nor": rings(outline), "lakes": updates}
(output / "preview.json").write_text(json.dumps(preview, separators=(",", ":")), encoding="utf8")
print(len(preview["nor"]), "coastal rings", sum(map(len, preview["nor"])), "points")
