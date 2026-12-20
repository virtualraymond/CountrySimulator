"""Compile the private Beck 1901–1930 visual tint. Requires Pillow, NumPy, SciPy."""
import hashlib
import io
import json
from pathlib import Path
import sys
import zipfile

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

SOURCE = "bb84453d4541f1a0bc5a804ead83f483c19ce70f16a5197f6d3a7b6a63e65562"
MEMBER = "1901_1930/koppen_geiger_0p00833333.tif"
# Display pigments in the source legend order. Zero is missing, including sea.
COLORS = """
000000 346749 50784b 999852
dca968 b19c77 bca15f a39c64
989457 849257 818969 75894a 62834f 798869 66824b 668456 647b5c
928154 888759 778462 818567 798453 688255 577661 577568
708550 578052 446c57 546e61 939078 e0e6e9
"""


def compile_tint(archive, destination):
    if hashlib.sha256(archive.read_bytes()).hexdigest() != SOURCE:
        raise ValueError("Expected Beck V2 Figshare file 61012822")
    with zipfile.ZipFile(archive) as z:
        data = z.read(MEMBER)
    # Only allow this pinned, full-world TIFF to exceed Pillow's normal size limit.
    limit = Image.MAX_IMAGE_PIXELS
    try:
        Image.MAX_IMAGE_PIXELS = 43200 * 21600
        src = Image.open(io.BytesIO(data))
        src.load()
    finally:
        Image.MAX_IMAGE_PIXELS = limit
    if (src.size != (43200, 21600) or src.mode != "P" or
            src.tag_v2[33922] != (0, 0, 0, -180, 90, 0) or
            src.tag_v2[33550] != (1/120, 1/120, 0)):
        raise ValueError("Unexpected climate grid")
    lut = np.frombuffer(bytes.fromhex(COLORS), np.uint8).reshape(31, 3)
    sums = np.empty((3600, 7200, 4), np.uint16)
    for j in range(0, 3600, 40):
        ids = np.asarray(src.crop((0, j*6, 43200, (j+40)*6)))
        def pool(values):
            return values.reshape(40, 6, 7200, 6).sum((1, 3), dtype=np.uint16)
        sums[j:j+40, :, 3] = pool(ids != 0)
        for channel in range(3):
            sums[j:j+40, :, channel] = pool(lut[:, channel][ids])
    src.close()

    # Blur colors and valid counts together. Normalize before storing so coasts
    # do not go black. Extend nearby pigments a few cells across shoreline offsets.
    def smooth(channel):
        return gaussian_filter(sums[:, :, channel].astype(np.float32), 2,
                               mode=("nearest", "wrap"))
    count = smooth(3)
    out = np.empty(sums.shape, np.uint8)
    out[:, :, 3] = np.rint(np.minimum(count / 2, 1) * 255)
    for channel in range(3):
        out[:, :, channel] = np.rint(smooth(channel) / np.maximum(count, .001))
    for lon, lat, expected in [(-61, -3, 1), (10, 23, 4), (-140, 0, 0)]:
        pixel = out[(90-lat)*20, (lon+180)*20]
        if not np.allclose(pixel[:3], lut[expected], atol=4) or pixel[3] != (255 if expected else 0):
            raise ValueError((lon, lat, pixel))
    destination.mkdir(parents=True, exist_ok=True)
    out.tofile(destination / "climate.bin")
    meta = dict(version=1, width=7200, height=3600, sha256=hashlib.sha256(out).hexdigest(),
                attribution="Beck et al. (2023) https://doi.org/10.1038/s41597-023-02549-6",
                license="https://creativecommons.org/licenses/by/4.0/",
                source="https://ndownloader.figshare.com/files/61012822", archiveSHA256=SOURCE,
                member=MEMBER, changes="Recolored, pooled 6x6, smoothed, north-first RGBA8")
    (destination / "manifest.json").write_text(json.dumps(meta, indent=2), encoding="utf8")
    print(meta)


if __name__ == "__main__":
    compile_tint(*map(Path, sys.argv[1:]))
