"""Build the optional Unity elevation package. Run with --help for modes."""
import argparse
import os
import concurrent.futures
import datetime
import hashlib
import json
import struct
from pathlib import Path
import shutil
import time
import urllib.request
import zlib

import numpy as np
from PIL import Image

URL = 'https://www.ngdc.noaa.gov/mgg/global/relief/ETOPO2022/data/15s/15s_surface_elev_gtif/'
VERSION = 'etopo2022-v1'
SIDE = 3600
BORDER = 4
SIZE = 256
LAST = 7
EDGE = SIZE + 1 + BORDER*2


def filename(north, west):
    return f'ETOPO_2022_v1_15s_{"N" if north >= 0 else "S"}{abs(north):02}{"E" if west >= 0 else "W"}{abs(west):03}_surface.tif'


def digest(file):
    with file.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def read(file, north, west):
    with Image.open(file) as im:
        if (im.size != (SIDE, SIDE) or im.mode != 'F' or
                tuple(im.tag_v2[33922][3:5]) != (west, north) or
                not np.allclose(im.tag_v2[33550][:2], 1/240)):
            raise ValueError(f'Invalid ETOPO grid {file}')
        data = np.array(im)
    if not (-12000 <= data.min() and data.max() <= 9200):
        raise ValueError(f'Void or invalid elevation {file}')
    return data


def acquire(directory, coords):
    directory.mkdir(parents=True, exist_ok=True)

    def fetch(pair):
        north, west = pair
        name = filename(north, west)
        file = directory / name
        partial = file.with_suffix('.part')
        for attempt in range(5):
            try:
                if not file.exists():
                    with urllib.request.urlopen(URL+name, timeout=90) as response, partial.open('wb') as f:
                        shutil.copyfileobj(response, f, length=1024*1024)
                    read(partial, north, west)
                    partial.replace(file)
                else:
                    read(file, north, west)
                return name
            except Exception as exc:
                if file.exists() or attempt == 4:
                    raise RuntimeError(f'{name}: {exc}') from exc
                time.sleep(2**attempt)

    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        for i, name in enumerate(pool.map(fetch, coords)):
            print(f'{i+1}/{len(coords)} {name}', flush=True)


def sources(local):
    if local:
        return [(45, -90)]
    return sorted(((n, w) for n in range(90, -76, -15) for w in range(-180, 180, 15)),
                  key=lambda p: abs(p[0]-45)+abs(p[1]+90))


def extent(level, local):
    nx, ny = 2 << level, 1 << level
    if not local:
        return range(nx), range(ny)
    # Only tiles whose entire gutter falls in the Indiana source.
    return (range(int(np.ceil((90*nx/360)+.02)), int(105*nx/360-.02)),
            range(int(np.ceil((40*ny/170)+.02)), int(55*ny/170-.02)))


def tile(data, level, x, y, local):
    def indices(i, count, span, offset):
        p = (i*SIZE + np.arange(-BORDER, SIZE+BORDER+1)) * (span*240/(SIZE*count)) + offset*240 - .5
        k = np.floor(p).astype(int)
        return k, (p-k).astype('f')
    ix, fx = indices(x, 2 << level, 360, -90 if local else 0)
    iy, fy = indices(y, 1 << level, 170, -40 if local else 5)
    # Common absolute sample positions make edges and gutters identical.
    a = data[np.ix_(iy, ix % data.shape[1])]
    b = data[np.ix_(iy, (ix+1) % data.shape[1])]
    c = data[np.ix_(iy+1, ix % data.shape[1])]
    d = data[np.ix_(iy+1, (ix+1) % data.shape[1])]
    h = (a+(b-a)*fx)*(1-fy[:, None]) + (c+(d-c)*fx)*fy[:, None]
    return np.rint(h).astype('<i2')


def write_json(path, obj):
    path.write_text(json.dumps(obj, sort_keys=True, separators=(',', ':'))+'\n', encoding='utf8')


def compile_package(src, output, local):
    coords = sources(local)
    path = output / 'terrain'
    path.mkdir(parents=True, exist_ok=True)
    provenance = {}
    if local:
        data = read(src/filename(45, -90), 45, -90)
    else:
        # Scratch file, not part of the installed package. OS pages in the
        # current band. No complete world-sized in-memory array.
        data = np.memmap(src/'global.f32', mode='w+', dtype='<f4', shape=(43200, 86400))
    for n, w in coords:
        file = src/filename(n, w)
        provenance[file.name] = dict(sha256=digest(file), downloaded=datetime.datetime.fromtimestamp(
            file.stat().st_mtime, datetime.timezone.utc).date().isoformat())
        if not local:
            i, j = (90-n)*240, (w+180)*240
            data[i:i+SIDE, j:j+SIDE] = read(file, n, w)
    if not local:
        data.flush()
    write_json(output/'attribution.json', dict(provider='NOAA National Centers for Environmental Information',
        dataset='ETOPO 2022 15 Arc-Second Global Relief Model, ice surface', version='v1', license='CC0-1.0',
        url=URL, citation='NOAA National Centers for Environmental Information (2022). ETOPO 2022 15 Arc-Second Global Relief Model. NOAA National Centers for Environmental Information. https://doi.org/10.25921/fd45-gt74',
        terms='https://www.ncei.noaa.gov/access/metadata/landing-page/bin/iso?id=gov.noaa.ngdc.mgg.dem:etopo_2022',
        transformation='Bilinear pixel-centre interpolation, rounded to whole metres, signed little-endian, raw DEFLATE',
        sources=provenance, output='terrain/'))
    checks = {'attribution.json': digest(output/'attribution.json')}
    count = 0
    for level in range(LAST+1):
        xs, ys = extent(level, local)
        for y in ys:
            if not xs:
                continue
            name = f'terrain/{level}-{y}.bin'
            # Each row starts with a fixed-size byte-offset directory.
            with (output/name).open('wb') as out:
                offsets = [0]*((2 << level)+1)
                out.seek(4*len(offsets))
                for x in xs:
                    offsets[x] = out.tell()
                    values = tile(data, level, x, y, local)
                    compressor = zlib.compressobj(3, wbits=-15)
                    out.write(compressor.compress(values.tobytes()) + compressor.flush())
                    offsets[x+1] = out.tell()
                    count += 1
                out.seek(0)
                out.write(struct.pack(f'<{len(offsets)}I', *offsets))
            checks[name] = digest(output/name)
        print('level', level, 'cumulative tiles', count, flush=True)
    write_json(output/'checksums.json', checks)
    write_json(output/'manifest.json', dict(version=VERSION, area='indiana' if local else 'world',
        extent=[-180,-85,180,85], levels=LAST+1, samples=257, border=BORDER, tiles=count,
        metresPerUnit=1, offset=0, encoding='int16-le-deflate', sha256=digest(output/'checksums.json')))


def verify(output):
    manifest = json.loads((output/'manifest.json').read_text())
    expected = dict(extent=[-180,-85,180,85], levels=LAST+1, samples=SIZE+1,
                    border=BORDER, metresPerUnit=1, offset=0, encoding='int16-le-deflate')
    if any(manifest.get(k) != v for k,v in expected.items()):
        raise ValueError('Incompatible grid or height units')
    if (manifest['version'] != VERSION or manifest['area'] not in ('world', 'indiana') or
            manifest['sha256'] != digest(output/'checksums.json')):
        raise ValueError('Invalid package header')
    local = manifest['area'] == 'indiana'
    hashes = json.loads((output/'checksums.json').read_text())
    if hashes['attribution.json'] != digest(output/'attribution.json'):
        raise ValueError('Invalid attribution')
    expected_files = {'manifest.json','checksums.json','attribution.json'}
    checked = seams = 0
    width = 2*BORDER+1
    for level in range(LAST+1):
        xs, ys = extent(level, local)
        above = {}
        for y in ys:
            if not xs:
                continue
            name = f'terrain/{level}-{y}.bin'
            expected_files.add(name)
            if digest(output/name) != hashes[name]:
                raise ValueError('Checksum failure '+name)
            raw = (output/name).read_bytes()
            offsets = np.frombuffer(raw, '<u4', (2 << level)+1)
            prev = None
            for x in xs:
                here = f'{level}/{x}/{y}'
                buf = zlib.decompress(raw[offsets[x]:offsets[x+1]], -15)
                h = np.frombuffer(buf, '<i2').reshape(EDGE, EDGE)
                if h.min() < -12000 or h.max() > 9200:
                    raise ValueError('Invalid metres '+here)
                if prev is not None:
                    if not np.array_equal(prev, h[:, :width]):
                        raise ValueError('West seam '+here)
                    seams += 1
                else:
                    start = h[:, :width].copy()
                if x in above:
                    if not np.array_equal(above[x], h[:width]):
                        raise ValueError('North seam '+here)
                    seams += 1
                above[x] = h[-width:].copy()
                prev = h[:, -width:].copy()
                checked += 1
            if not local:
                if not np.array_equal(prev, start):
                    raise ValueError('Date line seam '+name)
                seams += 1
    if {f.relative_to(output).as_posix() for f in output.rglob('*') if f.is_file()} != expected_files:
        raise ValueError('Unexpected package contents')
    size = sum(f.stat().st_size for f in output.rglob('*') if f.is_file())
    if checked != manifest['tiles'] or not checked or size > 30_000_000_000:
        raise ValueError('Coverage or storage limit')
    print(output, checked, 'tiles', seams, 'matching seams', size, 'bytes')



def install(staging):
    verify(staging)
    if json.loads((staging/'manifest.json').read_text())['area'] != 'world':
        raise ValueError('Only verified worldwide packages may replace the global relief')
    root = Path(os.environ['LOCALAPPDATA'])/'Ledger of Nations'/'Graphics'/'Earth'
    target = root/VERSION
    if target.exists():
        verify(target)
        if digest(target/'manifest.json') == digest(staging/'manifest.json'):
            print('Already installed', target)
            return
        raise FileExistsError(f'Existing graphics package differs: {target}')
    root.mkdir(parents=True, exist_ok=True)
    temp = root/(VERSION+'.installing')
    shutil.copytree(staging, temp, dirs_exist_ok=True)
    verify(temp)
    temp.rename(target)
    print('Installed', target)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['fetch','build','verify','install'])
    parser.add_argument('directory', type=Path, help='Source cache for fetch/build or package directory for verify')
    parser.add_argument('--output', type=Path, help='New or resumable staging directory for build')
    parser.add_argument('--indiana', action='store_true')
    args = parser.parse_args()
    if args.action == 'fetch':
        acquire(args.directory, sources(args.indiana))
    elif args.action == 'build':
        if not args.output or args.directory.resolve() == args.output.resolve():
            parser.error('Specify a separate --output directory')
        compile_package(args.directory, args.output, args.indiana)
        verify(args.output)
    elif args.action == 'install':
        install(args.directory)
    else:
        verify(args.directory)
