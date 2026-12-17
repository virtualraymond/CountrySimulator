"""Add a masters-manifest entry for every pmicons master that has none (same shape as the first batch)."""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gen_pmicons as g
import pmsvg
from PIL import Image

MAN = os.path.join(g.MASTERS, "manifest.json")
raw = open(MAN, "rb").read()
crlf = b"\r\n" in raw
man = json.loads(raw.decode("utf-8"))
have = {e["name"] for e in man}
added = []
for f in sorted(os.listdir(g.OUT)):
    name = f[:-4]
    if not f.endswith(".png") or name in have:
        continue
    im = Image.open(os.path.join(g.OUT, f))
    man.append({"name": name, "category": "pmicons", "master": f"pmicons/{f}", "size": list(im.size),
                "alpha": im.mode == "RGBA",
                **({"source": "Hand-drawn SVG by Claude (tools/art/pmsvg.py), Victoria 3 method-icon style"} if name[3:] in pmsvg.ICONS else
                   {"source": "Codex image generation (Victoria 3 production-method icon style, vibrant; reference crop attached)",
                    "prompt": f"SUBJECT: {g.S[name[3:]]}. {g.STYLE}"})})
    added.append(name)
text = json.dumps(man, indent=2, ensure_ascii=False) + "\n"
if crlf:
    text = text.replace("\n", "\r\n")
open(MAN, "wb").write(text.encode("utf-8"))
print("added", len(added))
