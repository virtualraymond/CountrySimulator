"""Compile a private, render-only GSHHG overlay. Run from the game directory."""
import hashlib
import json
import struct
import sys
import zipfile
from pathlib import Path
import numpy as np
import shapely as geo
from shapely.affinity import scale

GRID = 8
W, H = 360 * GRID, 170 * GRID
SCALE = 65535
SOURCE = '8dbbe7e071e77e9e75f2d639239099ebca8d5c16d6a07df8169729d49f15cf41'


def read_shapes(path):
    """Read polygon parts without building millions of Python point objects."""
    with path.open('rb') as f:
        f.seek(100)
        while header := f.read(8):
            raw = f.read(struct.unpack('>II', header)[1] * 2)
            if struct.unpack_from('<I', raw)[0] != 5:
                raise ValueError('Expected Polygon')
            parts, count = struct.unpack_from('<II', raw, 36)
            start = np.frombuffer(raw, '<i4', parts, 44)
            xy = np.frombuffer(raw, '<f8', count * 2, 44 + parts * 4).reshape(-1, 2)
            for i, a in enumerate(start):
                yield xy[a:start[i+1] if i+1 < parts else count]


def lakes(folder, water):
    # Keep scenario membership. Accept connected groups only with strong joint overlap.
    lakes = [geo.make_valid(geo.Polygon(p)) for flag, _, p in water if flag]
    candidates = []
    for path in read_shapes(folder / 'GSHHS_f_L2.shp'):
        poly = geo.Polygon(path * (1, -1))
        if poly.area > .0001:
            candidates.append(poly)
    tree = geo.STRtree(candidates)
    used = set()
    result = []
    matched = set()
    source_tree = geo.STRtree(lakes)
    for i, other in enumerate(candidates):
        if other.area < .1 or not other.is_valid:
            continue
        members = [j for j in source_tree.query(other) if j not in matched and
                   lakes[j].intersection(other).area > .8*lakes[j].area]
        if len(members) < 2:
            continue
        group = geo.union_all([lakes[j] for j in members])
        if group.intersection(other).area > .88*group.union(other).area:
            matched.update(members)
            used.add(i)
            result.append(np.asarray(other.exterior.coords) * (1, -1))
    for j, lake in enumerate(lakes):
        if j in matched:
            continue
        best, score = None, .60
        for i in tree.query(lake):
            other = candidates[i]
            if i in used or other.area < lake.area * score or lake.area < other.area * score:
                continue
            if not other.is_valid:
                continue
            shared = lake.intersection(other).area
            overlap = shared / (lake.area + other.area - shared)
            if overlap > score:
                best, score = i, overlap
        if best is not None:
            matched.add(j)
            used.add(best)
            lake = candidates[best]
        for part in geo.get_parts(lake):
            if part.geom_type == 'Polygon':
                result.append(np.asarray(part.exterior.coords) * (1, -1))
    # The scenario includes the Caspian as an ocean cutout in state rings.
    # GSHHG instead puts it among inland polygons.
    caspian = geo.Point(51, -42)
    if not any(geo.Polygon(p).contains(geo.Point(51, 42)) for p in result):
        sea = next(p for p in candidates if p.contains(caspian))
        result.append(np.asarray(sea.exterior.coords) * (1, -1))
    # Avoid double toggles where the source includes both a lake and its bays.
    merged = geo.union_all([geo.make_valid(geo.Polygon(p)) for p in result])
    outlines = [np.asarray(p.exterior.coords) for p in geo.get_parts(merged) if p.geom_type == 'Polygon']
    geo.prepare(merged)
    for path in read_shapes(folder / 'GSHHS_f_L3.shp'):
        if geo.contains_properly(merged, geo.Polygon(path)):
            outlines.append(path)
    print(len(matched), 'matched of', len(lakes), 'scenario lakes', flush=True)
    return outlines


def segments(lines):
    # Shift corner coincidences by much less than a metre so vertices on
    # tile lines always have a unique owning cell, even on the date line.
    block = []
    count = 0
    for line in lines:
        if len(line) > 16:
            line = np.asarray(geo.LineString(line).simplify(.00035, preserve_topology=False).coords)
        if len(line) < 4:
            continue
        if not np.array_equal(line[0], line[-1]):
            raise ValueError("Open shoreline")
        pos = (line * (1, -1) + (180, 85)) * GRID
        pos += (.0000023, .0000037)
        pos[:, 0] = pos[:, 0].clip(.0000023, W-.0000023)
        if pos[:, 1].min() <= 0 or pos[:, 1].max() >= H:
            raise ValueError("Outside supported latitudes")
        block.append(np.column_stack((pos[:-1], pos[1:])))
        count += len(line)-1
        if count >= 120000:
            yield np.concatenate(block)
            block, count = [], 0
    if block:
        yield np.concatenate(block)


def clip(lines):
    # Subdivide long edges first to bound the number of candidate cells.
    for block in segments(lines):
        a, b = block[:, :2], block[:, 2:]
        v = b-a
        steps = np.maximum(1, np.ceil(np.abs(v).max(axis=1)).astype(np.int32))
        idx = np.repeat(np.arange(len(a)), steps)
        offset = np.arange(len(idx)) - np.repeat(np.cumsum(steps)-steps, steps)
        v = v[idx]/steps[idx, None]
        a = a[idx] + v*offset[:, None]
        lo = np.floor(np.minimum(a, a+v)).astype(int)
        hi = np.floor(np.maximum(a, a+v)).astype(int)
        for dx, dy in ((0, 0), (1, 0), (0, 1), (1, 1)):
            grid = lo + (dx, dy)
            ids = np.flatnonzero((grid <= hi).all(axis=1))
            g = grid[ids]
            start, delta = a[ids]-g, v[ids]
            inv = 1/np.where(delta == 0, 1e-30, delta)
            t, u = -start*inv, (1-start)*inv
            first = np.maximum(0, np.minimum(t, u).max(axis=1))
            last = np.minimum(1, np.maximum(t, u).min(axis=1))
            keep = last > first
            points = np.column_stack((start+delta*first[:, None], start+delta*last[:, None]))[keep]
            # Reserve 0 and 65535 for actual crossings. Both adjacent cells
            # must agree on the coordinate of a shared crossing.
            packed = np.rint(points*SCALE).clip(1, SCALE-1)
            packed[points < 1e-10] = 0
            packed[points > 1-1e-10] = SCALE
            yield (g[:, 1]*W+g[:, 0])[keep].astype('<u4'), packed.astype('<u2')

def compile_grid(oceans, inland):
    keys, edges = [], []
    counts = []
    flags = np.zeros((H, W), np.uint8)
    for bit, lines in enumerate((oceans, inland)):
        count = np.zeros(W*H, np.uint32)
        top = np.zeros(W*H, np.uint32)
        for key, edge in clip(lines):
            keys.append(key)
            edges.append(edge)
            np.add.at(count, key, 1)
            cross = (edge[:, 1] == 0) ^ (edge[:, 3] == 0)
            np.add.at(top, key[cross], 1)
        crossings = top.reshape(H, W).cumsum(axis=1)
        if np.any(crossings[:, -1] & 1):
            raise ValueError("Odd scanline parity at rows "+str(np.flatnonzero(crossings[:, -1]&1)[:10]))
        flags[:, 1:] |= ((crossings[:, :-1] & 1) << bit).astype(np.uint8)
        counts.append(count)
    keys, edges = np.concatenate(keys), np.concatenate(edges)
    total = counts[0]+counts[1]
    cells = np.flatnonzero(total)
    offsets = (1+total[cells]).cumsum() - total[cells] - 1
    if offsets[-1] >= 2**24 or total.max() > 65534:
        raise ValueError("Address space exceeded")
    records = np.zeros(((len(edges)+len(cells)+4095)//4096*4096, 4), '<u2')
    records[offsets, 0] = counts[0][cells]
    records[offsets, 1] = total[cells]
    records[offsets, 2] = flags.ravel()[cells]
    indices = np.arange(len(edges)) + np.repeat(np.arange(1, len(cells)+1), total[cells])
    records[indices] = edges[np.argsort(keys, kind='stable')]
    index = (flags.ravel() == 1).astype('<f4')
    index[cells] = -1-offsets.astype(np.int64)
    print(len(edges), 'edges;', len(cells), 'coastal cells; max', total.max(), 'edges', flush=True)
    return index, records


def verify(index, records):
    # Exercise every clipped cell with parity probes on both sides of each
    # shared edge. Reject malformed counts before using the record offsets.
    positions = np.flatnonzero(index < 0)
    headers = (-index[positions]).astype(np.int64)-1
    start, count, flags = records[headers, :3].astype(np.int64).T
    if (np.any(start > count) or np.any(flags > 3) or
            np.any(np.diff(headers) != count[:-1]+1) or headers[-1]+count[-1] >= len(records)):
        raise ValueError('Invalid cell header')
    # For each north/south pair, boundaries crossing a row division must agree
    # on the x coordinate. Match both crossing directions, including islands.
    owners = np.repeat(positions.astype(np.int64), count)
    vertices = np.arange(len(owners))+np.repeat(np.arange(1, len(count)+1), count)
    endpoints = records[vertices].reshape(-1, 2)
    cells = np.repeat(owners, 2)
    for axis, stride in ((0, 1), (1, W)):
        low = endpoints[:, axis] == 0
        high = endpoints[:, axis] == SCALE
        a = cells[low]*65536 + endpoints[low, 1-axis]
        b = (cells[high]+stride)*65536 + endpoints[high, 1-axis]
        if not np.array_equal(np.sort(a), np.sort(b)):
            raise ValueError('Unmatched cell crossings')
    def land(east, north):
        x, y = (east+180)*GRID, (85-north)*GRID
        entry = int(index[int(y)*W+int(x)])
        if entry >= 0:
            return bool(entry)
        first, total, bits = map(int, records[-entry-1, :3])
        u, v = x % 1, y % 1
        for j, (a, b, c, d) in enumerate(records[-entry:-entry+total].astype(float)/SCALE):
            top = (b == 0 and a < u) != (d == 0 and c < u)
            side = (a < u) != (c < u)
            cross = side and (((v-b)*(c-a) > (u-a)*(d-b)) == (c > a))
            if top != cross:
                bits ^= 1 if j < first else 2
        return bits == 1
    for x, y, expected in [(-86.16,39.77,1),(-87,43,0),(51,42,0),(8.638,45.949,0),
                           (6.256,46.359,0),(9,46,1),(179.99,0,0),(-179.99,0,0),
                           (-61,-3,1),(110.5,-7.5,1),(85,28,1),(0,-50,0),(5,0,0)]:
        if land(x, y) != expected:
            raise ValueError(f'Shoreline probe failed at {x} {y}')
    print(len(positions), 'cells validated, all crossings paired, 13 geographic probes passed')


def build(source, water, output):
    if hashlib.sha256(source.read_bytes()).hexdigest() != SOURCE:
        raise ValueError("Expected GSHHG 2.3.7 shapefile archive")
    output.mkdir(exist_ok=True)
    with zipfile.ZipFile(source) as archive:
        for name in ('LICENSE.TXT', 'README.TXT', 'COPYING.LESSERv3'):
            (output / name).write_bytes(archive.read(name))
        files = [archive.read(f'GSHHS_shp/f/GSHHS_f_L{i}.shp') for i in (1, 2, 3)]
    import tempfile
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        folder = Path(tmp)
        for i, data in enumerate(files, 1):
            (folder / f'GSHHS_f_L{i}.shp').write_bytes(data)
        inland = lakes(folder, json.loads(water.read_bytes()))
        index, records = compile_grid(read_shapes(folder / 'GSHHS_f_L1.shp'), inland)
    verify(index, records)
    data = index.tobytes() + records.tobytes()
    manifest = dict(version=1, source=SOURCE, water=hashlib.sha256(water.read_bytes()).hexdigest(),
                    attribution='GSHHG 2.3.7, P. Wessel and W. H. F. Smith. https://www.soest.hawaii.edu/pwessel/gshhg/',
                    changes='GSHHS full resolution land polygons and overlapping scenario lakes, simplified, clipped and quantized.',
                    sha256=hashlib.sha256(data).hexdigest(), bytes=len(data))
    (output / "coast.bin").write_bytes(data)
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding='utf8')
    print(manifest)


if __name__ == '__main__':
    build(Path(sys.argv[1]), Path('data/earth1836/water.json'), Path(sys.argv[2]))
